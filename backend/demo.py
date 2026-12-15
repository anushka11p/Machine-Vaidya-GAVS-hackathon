"""Serve the submission workshop in a separate temporary database per browser."""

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
SESSION_TTL = 3600
SESSION_LIMIT = 16
MAX_ACTIVE_REQUESTS = 6
INDIA = timezone(timedelta(hours=5, minutes=30))
ROUTES = {
    'GET': re.compile(r'/api/(?:workshop|status|devices|export|audio/[^/]+)'),
    'POST': re.compile(r'/api/(?:commands|machines/[^/]+/(?:pulses|voice-notes)|incidents/[^/]+/speech|voice-notes/[^/]+/transcription)'),
}


@dataclass
class Session:
    folder: TemporaryDirectory
    app: object
    last_request: float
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
                fixture = prepare(folder)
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
        return Session(folder, app, monotonic())

    async def __call__(self, scope, receive, send):
        request = Request(scope)
        path = get_route_path(scope)
        method = request.method
        first_request = method == 'GET' and path == '/api/workshop'
        reset = method == 'POST' and path == '/api/logout'
        transcription = path.endswith('/transcription')
        pattern = ROUTES.get(method)
        if not reset and (not pattern or not pattern.fullmatch(path)):
            return await JSONResponse({'error': 'This action is available in the private workshop.'}, 404)(scope, receive, send)

        token = request.cookies.get(COOKIE)
        new_token = None
        async with self.lock:
            now = monotonic()
            for key, candidate in list(self.sessions.items()):
                if not candidate.active and now - candidate.last_request > SESSION_TTL:
                    candidate.folder.cleanup()
                    del self.sessions[key]
            session = self.sessions.get(token)
            if reset:
                if session and session.active:
                    return await JSONResponse({'error': 'Wait for the current demo request to finish.'}, 409)(scope, receive, send)
                if session:
                    session.folder.cleanup()
                    del self.sessions[token]
                response = JSONResponse({'signedOut': True})
                response.delete_cookie(COOKIE, path='/demo')
                return await response(scope, receive, send)
            if session is None and not first_request:
                return await JSONResponse({'error': 'The demo expired. Reload to open a new demo.'}, 401)(scope, receive, send)
            if (session is None and len(self.sessions) >= SESSION_LIMIT) or self.active >= MAX_ACTIVE_REQUESTS or (transcription and self.transcribing):
                return await JSONResponse({'error': 'The demo is busy. Try again shortly.'}, 503)(scope, receive, send)
            if session is None:
                new_token = secrets.token_urlsafe(32)
                session = await asyncio.to_thread(self._build_session)
                self.sessions[new_token] = session
            session.active += 1
            self.active += 1
            if transcription:
                self.transcribing = True

        async def send_session(message):
            if new_token and message['type'] == 'http.response.start':
                cookie = JSONResponse({})
                cookie.set_cookie(COOKIE, new_token, httponly=True, samesite='strict',
                                  secure=request.url.scheme == 'https', path='/demo', max_age=SESSION_TTL)
                message['headers'].append(cookie.raw_headers[-1])
            await send(message)

        try:
            await session.app(scope, receive, send_session)
        finally:
            session.active -= 1
            self.active -= 1
            if transcription:
                self.transcribing = False
            session.last_request = monotonic()
