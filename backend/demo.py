"""Serve isolated submission workshops that can be shared with paired phones."""

import asyncio
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import secrets
from tempfile import TemporaryDirectory
from time import monotonic

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import get_route_path


COOKIE = 'mv_demo'
PHONE_WORKSHOP_COOKIE = 'mv_demo_workshop'
PHONE_DEVICE_COOKIE = 'mv_demo_device'
SESSION_TTL = 3600
SESSION_LIMIT = 16
MAX_ACTIVE_REQUESTS = 6
INDIA = timezone(timedelta(hours=5, minutes=30))
ROUTES = {
    'GET': re.compile(r'/api/(?:workshop|status|devices|export|audio/[^/]+)'),
    'POST': re.compile(r'/api/(?:commands|pair|machines/[^/]+/(?:pulses|voice-notes)|incidents/[^/]+/speech|voice-notes/[^/]+/transcription)'),
}


@dataclass
class Session:
    folder: TemporaryDirectory
    app: object
    last_request: float
    pairing_id: str
    active: int = 0


class PublicDemo:
    def __init__(self, build_app):
        self.build_app = build_app
        self.sessions = {}
        self.template = None
        self.day = None
        self.lock = asyncio.Lock()
        self.active = 0
        self.transcribing = False

    def _build_session(self):
        from scripts.prepare_submission import prepare

        day = datetime.now(INDIA).date()
        if self.day != day:
            with TemporaryDirectory(prefix='mv-demo-template-') as folder:
                fixture = prepare(folder, hosted_showcase=True)
                self.template = Path(fixture['database']).read_bytes()
            self.day = day
        folder = TemporaryDirectory(prefix='mv-demo-')
        try:
            database = Path(folder.name) / 'workshop.sqlite3'
            database.write_bytes(self.template)
            app = self.build_app(database)
            store = app.state.store
            with store.transaction() as connection:
                state = store.state(connection)
                state['settings']['demoSession'] = secrets.token_hex(16)
                store.save(connection, state)
        except Exception:
            folder.cleanup()
            raise
        return Session(folder, app, monotonic(), secrets.token_urlsafe(16))

    async def __call__(self, scope, receive, send):
        request = Request(scope)
        path = get_route_path(scope)
        method = request.method
        first_request = method == 'GET' and path == '/api/workshop'
        pairing = method == 'POST' and path == '/api/pair'
        transcription = path.endswith('/transcription')
        pattern = ROUTES.get(method)
        if not pattern or not pattern.fullmatch(path):
            return await JSONResponse({'error': 'This action is available in the private workshop.'}, 404)(scope, receive, send)

        owner_token = request.cookies.get(COOKIE)
        phone_workshop = request.cookies.get(PHONE_WORKSHOP_COOKIE)
        pairing_id = request.query_params.get('workshop') if pairing else phone_workshop
        new_token = None
        async with self.lock:
            now = monotonic()
            for key, candidate in list(self.sessions.items()):
                if not candidate.active and now - candidate.last_request > SESSION_TTL:
                    candidate.folder.cleanup()
                    del self.sessions[key]
            session = self.sessions.get(owner_token) if not pairing and not phone_workshop else None
            owner = session is not None
            if pairing_id:
                session = next((item for item in self.sessions.values() if item.pairing_id==pairing_id), None)
            if session is None and (pairing or phone_workshop):
                return await JSONResponse({'error': 'This pairing link is no longer active. Ask the workshop to send a new link.'}, 401)(scope, receive, send)
            if session is None and not first_request:
                return await JSONResponse({'error': 'The demo expired. Reload to open a new demo.'}, 401)(scope, receive, send)
            if (session is None and len(self.sessions) >= SESSION_LIMIT) or self.active >= MAX_ACTIVE_REQUESTS or (transcription and self.transcribing):
                return await JSONResponse({'error': 'The demo is busy. Try again shortly.'}, 503)(scope, receive, send)
            if session is None:
                new_token = secrets.token_urlsafe(32)
                session = await asyncio.to_thread(self._build_session)
                self.sessions[new_token] = session
                owner = True
            session.active += 1
            self.active += 1
            if transcription:
                self.transcribing = True

        async def send_session(message):
            if message['type'] == 'http.response.start':
                cookie = JSONResponse({})
                options = dict(httponly=True, samesite='strict', secure=request.url.scheme=='https', path='/demo', max_age=SESSION_TTL)
                if pairing and message['status']==200:
                    cookie.set_cookie(PHONE_WORKSHOP_COOKIE,session.pairing_id,**options)
                    cookie.delete_cookie(COOKIE,path='/demo')
                elif owner and first_request:
                    cookie.set_cookie(COOKIE,new_token or owner_token,**options)
                message['headers'].extend((key,value) for key,value in cookie.raw_headers if key==b'set-cookie')
            await send(message)

        try:
            await session.app({**scope,'demo_owner':owner,'demo_pairing_id':session.pairing_id}, receive, send_session)
        finally:
            session.active -= 1
            self.active -= 1
            if transcription:
                self.transcribing = False
            session.last_request = monotonic()
