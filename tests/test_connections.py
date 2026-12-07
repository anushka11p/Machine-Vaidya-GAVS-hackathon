import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from backend.connections import read_config,configuration_status,verify_connection
from backend.api import create_app
from test_product import TestClient,audio

class ConnectionTests(unittest.TestCase):
    def setUp(self):
        self.folder=tempfile.TemporaryDirectory();self.file=Path(self.folder.name)/'.env'
    def tearDown(self):self.folder.cleanup()
    def test_server_credentials_are_loaded_without_exposing_them(self):
        self.file.write_text('LYZR_API_KEY=private-key\nSARVAM_API_KEY=speech-key\nLOCAL_MODEL=hermes3:8b\n')
        config=read_config(self.file)
        self.assertEqual(config['LYZR_API_KEY'],'private-key');self.assertNotIn('SARVAM_API_KEY',config)
        with patch('backend.connections.runtime_status',return_value={'ready':True}):public=configuration_status(config)
        self.assertFalse(public['cloudEnabled']);self.assertNotIn('private-key',json.dumps(public))
    def client(self):
        app=create_app(Path(self.folder.name)/'test.sqlite3',config_path=self.file)
        client=TestClient(app,base_url='http://localhost',client=('127.0.0.1',1234));client.get('/api/workshop');self.addCleanup(client.close);return client
    def test_cloud_routes_and_direct_advisory_injection_are_unavailable(self):
        client=self.client()
        self.assertEqual(client.post('/api/agents',json={}).status_code,405)
        self.assertEqual(client.post('/api/connections/lyzr/verify').json()['status'],'failed')
        for provider in ['sarvam','whatsapp']:self.assertEqual(client.post('/api/connections/'+provider+'/verify').status_code,422)
        self.assertEqual(client.post('/api/commands',json={'id':'inject','kind':'plan.advisory','payload':{}}).status_code,422)
    def test_voice_transcription_preserves_audio_and_is_cached(self):
        client=self.client();machine=client.post('/api/commands',json={'id':'m','kind':'machine.create','payload':{'name':'Loom','mode':'standard','type':'Powerloom'}}).json()['machine']
        result=client.post('/api/machines/'+machine['id']+'/voice-notes',content=audio(),headers={'X-Command-Id':'voice-note'}).json();report=next(e for e in result['state']['events'] if e['title']=='Worker voice report')
        with patch('backend.connections.transcribe',return_value={'text':'A different sound','language':'en','provider':'local_whisper','model':'whisper-base'}) as recognize:
            for _ in range(2):
                response=client.post('/api/voice-notes/'+report['id']+'/transcription',json={'language':'en'});self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(recognize.call_count,1)
        with patch('backend.connections.transcribe',return_value={'text':'Hindi test transcript','language':'hi','provider':'local_whisper','model':'whisper-base'}) as recognize:
            hindi=client.post('/api/voice-notes/'+report['id']+'/transcription',json={'language':'hi'})
        self.assertEqual(recognize.call_count,1);self.assertEqual(hindi.json()['transcription']['language'],'hi')
        saved=next(e for e in hindi.json()['state']['events'] if e['id']==report['id'])
        self.assertEqual(set(saved['transcriptions']),{'en','hi'})
        self.assertEqual(client.get('/api/audio/'+report['audioId']).content,audio())
        self.assertEqual(response.json()['transcription']['reviewStatus'],'machine_generated')
    def test_local_check_reports_actual_runtime_failure(self):
        with patch('backend.connections.runtime_status',return_value={'ready':False,'message':'Runtime unavailable'}):result=verify_connection('local',{})
        self.assertEqual(result['status'],'failed')
    def test_speech_rejects_unsupported_language_and_invalid_audio(self):
        from backend.local_speech import synthesize,transcribe
        with self.assertRaises(ValueError):synthesize('hello','fr',{})
        with self.assertRaises(ValueError):transcribe(b'invalid','en',{})
