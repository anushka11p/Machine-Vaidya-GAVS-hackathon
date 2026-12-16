"""Remote SQL and WAV processing must never monopolize the ASGI event loop."""
import asyncio
import os
import tempfile
import threading
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import httpx
from starlette.requests import Request

from backend.api import create_app, recording_time
from backend.store import fingerprint
from test_product import audio


class AsyncStorageTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        self.env = patch.dict(os.environ, {'MV_ENV':'development', 'MV_STORAGE':'sqlite', 'AI_PROVIDER':'local'})
        self.env.start()
        self.app = create_app(self.root/'workshop.sqlite3', self.root/'missing.env')
        self.loop_thread = threading.get_ident()
        connect = self.app.state.store.connect
        def guarded_connect():
            self.assertNotEqual(threading.get_ident(), self.loop_thread, 'Synchronous SQL ran on the event loop')
            return connect()
        self.guard = patch.object(self.app.state.store, 'connect', guarded_connect)
        self.guard.start()
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app, client=('127.0.0.1',1234)), base_url='http://localhost')
        self.assertEqual((await self.client.get('/api/workshop')).status_code,200)
        response = await self.client.post('/api/commands', json={'id':'create','kind':'machine.create','payload':{'name':'Pump A','type':'Pump','mode':'standard'}})
        self.assertEqual(response.status_code,200,response.text)
        self.machine = response.json()['state']['machines'][0]['id']

    async def asyncTearDown(self):
        await self.client.aclose()
        self.guard.stop()
        self.env.stop()
        self.folder.cleanup()

    async def test_liveness_remains_responsive_while_storage_is_busy(self):
        entered=threading.Event();release=threading.Event();connect=self.app.state.store.connect
        def busy_connect():
            entered.set();release.wait(3);return connect()
        with patch.object(self.app.state.store,'connect',busy_connect):
            pending=asyncio.create_task(self.client.get('/api/status'))
            await asyncio.to_thread(entered.wait,1)
            try:
                response=await asyncio.wait_for(self.client.get('/api/health'),timeout=.5)
                self.assertEqual(response.status_code,200)
            finally:
                release.set();await pending

    async def test_audio_upload_and_voice_retry_run_sql_in_workers(self):
        raw = audio()
        headers = {'Content-Type':'audio/wav','X-Command-Id':'pulse','X-Pulse-Kind':'baseline','X-Normal-Confirmed':'true'}
        response = await self.client.post(f'/api/machines/{self.machine}/pulses',content=raw,headers=headers)
        self.assertEqual(response.status_code,200,response.text)
        captured = datetime.now(timezone.utc).isoformat()
        headers = {'Content-Type':'audio/wav','X-Command-Id':'voice','X-Captured-At':captured}
        for _ in range(2):
            response = await self.client.post(f'/api/machines/{self.machine}/voice-notes',content=raw,headers=headers)
            self.assertEqual(response.status_code,200,response.text)
        state = (await self.client.get('/api/workshop')).json()
        reports = [row for row in state['events'] if row['title']=='Worker voice report']
        self.assertEqual(len(reports),1)
        self.assertEqual(reports[0]['capturedAt'],captured)
        self.assertEqual(len(state['recordings']),1,'Worker speech must not become a machine measurement')
        self.assertEqual((await self.client.get('/api/audio/'+reports[0]['audioId'])).content,raw)

    async def test_old_voice_request_fingerprint_remains_replayable(self):
        raw=audio();request_id='legacy-voice'
        def seed():
            with self.app.state.store.transaction() as db:
                self.app.state.store.remember(db,request_id,fingerprint(raw+self.machine.encode()+b'desktop'),{'legacy':True})
        await asyncio.to_thread(seed)
        response=await self.client.post(f'/api/machines/{self.machine}/voice-notes',content=raw,headers={'X-Command-Id':request_id})
        self.assertEqual(response.status_code,200,response.text)
        self.assertTrue(response.json()['legacy'])
        self.assertFalse(any(row['title']=='Worker voice report' for row in response.json()['state']['events']))

    async def test_provider_routes_and_legacy_import_keep_sql_off_loop(self):
        for route in ['/api/incidents/missing/advice','/api/incidents/missing/speech','/api/voice-notes/missing/transcription']:
            response=await self.client.post(route,json={'language':'en'})
            self.assertEqual(response.status_code,409,response.text)
        with patch('backend.api.verify_connection', return_value={'status':'verified'}):
            response=await self.client.post('/api/connections/local/verify')
            self.assertEqual(response.status_code,200,response.text)
        response=await self.client.post('/api/legacy-audio/missing',content=audio())
        self.assertEqual(response.status_code,409,response.text)

    async def test_sse_revision_fetch_runs_sql_in_worker(self):
        route=next(route for route in self.app.routes if getattr(route,'path',None)=='/api/events')
        async def receive():return {'type':'http.request','body':b'','more_body':False}
        scope={'type':'http','method':'GET','path':'/api/events','query_string':b'','scheme':'http','server':('localhost',80),'client':('127.0.0.1',1234),'headers':[(b'host',b'localhost'),(b'cookie',('mv_device='+self.client.cookies.get('mv_device')).encode())]}
        response=await route.endpoint(Request(scope,receive))
        try:self.assertIn('event: workshop',await response.body_iterator.__anext__())
        finally:await response.body_iterator.aclose()

    async def test_hosted_owner_signin_inserts_session_off_loop(self):
        with patch.dict(os.environ,{'MV_ENV':'production','MV_PUBLIC_URL':'https://workshop.example','MV_OWNER_PASSWORD':'a-long-test-only-password'}):
            app=create_app(self.root/'production.sqlite3',self.root/'missing.env')
            connect=app.state.store.connect
            def guarded():
                self.assertNotEqual(threading.get_ident(),self.loop_thread)
                return connect()
            with patch.object(app.state.store,'connect',guarded):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='https://workshop.example') as client:
                    response=await client.post('/api/login',json={'password':'a-long-test-only-password'})
                    self.assertEqual(response.status_code,200,response.text)
                    self.assertEqual((await client.get('/api/workshop')).status_code,200)


class RecordingTimeTests(unittest.TestCase):
    def test_missing_optional_time_and_required_offline_time(self):
        self.assertEqual(recording_time(None),(None,None))
        with self.assertRaises(ValueError):recording_time(None,required=True)

    def test_time_requires_timezone_and_is_limited_to_seven_days(self):
        now=float(int(time.time()))
        with patch('backend.api.time.time',return_value=now):
            for delta in [-7*86400,0,60]:
                value=datetime.fromtimestamp(now+delta,timezone.utc).isoformat()
                self.assertAlmostEqual(recording_time(value)[1],now+delta,places=5)
            for value in ['bad','2026-12-07T10:00:00',datetime.fromtimestamp(now-7*86400-1,timezone.utc).isoformat(),datetime.fromtimestamp(now+61,timezone.utc).isoformat()]:
                with self.assertRaises(ValueError):recording_time(value)
