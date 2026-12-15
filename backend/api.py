import asyncio
import ipaddress
import json
import os
import secrets
import sqlite3
import time
from datetime import date,datetime,timezone
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import FastAPI,Request
from fastapi.responses import JSONResponse,Response,FileResponse,StreamingResponse
from pydantic import BaseModel,Field,ConfigDict

from .store import Store,Conflict,fingerprint
from .domain import execute,add_pulse,uid,stamp,find,event,MODES,TYPES
from .signals import analyze_wav
from .connections import read_config,configuration_status,verify_connection,config_fingerprint,ProviderFailure

ROOT=Path(__file__).resolve().parents[1]
PUBLIC=ROOT/'public'
MAX_AUDIO=20*1024*1024


async def bounded_body(request,limit):
    from fastapi import HTTPException
    raw=bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw)>limit: raise HTTPException(413,'The request exceeds the allowed size.')
    return bytes(raw)


def recording_time(value,required=False):
    if not value:
        if required:raise ValueError('Offline live windows must include their original capture time.')
        return None,None
    try:
        parsed=datetime.fromisoformat(value.replace('Z','+00:00'))
        if parsed.tzinfo is None:raise ValueError()
        captured=parsed.timestamp()
    except (ValueError,OverflowError,OSError):raise ValueError('Invalid recording capture time.')
    if not time.time()-7*86400<=captured<=time.time()+60:raise ValueError('Offline recordings must have a capture time within the last seven days.')
    return value,captured


class Command(BaseModel):
    model_config=ConfigDict(extra='forbid')
    id:str=Field(min_length=1,max_length=100)
    kind:str=Field(min_length=1,max_length=80)
    payload:dict=Field(default_factory=dict)


class Pair(BaseModel):
    code:str=Field(pattern=r'^\d{6}$')
    name:str=Field(min_length=1,max_length=80)


def create_app(db_path=None,config_path=None,*,demo_config=None):
    demo=demo_config is not None
    app=FastAPI(title='Machine Vaidya',version='0.2.0',docs_url='/api/docs',redoc_url=None,openapi_url='/api/openapi.json')
    config_file=Path(config_path or os.environ.get('MV_CONFIG_FILE',str(ROOT/'.env')))
    def provider_config():return demo_config if demo else read_config(config_file)
    deployment=provider_config();production=deployment.get('MV_ENV')=='production'
    storage=deployment.get('MV_STORAGE','sqlite')
    if storage not in ['sqlite','libsql']:raise ValueError('Choose sqlite or libsql for MV_STORAGE.')
    remote=storage=='libsql'
    if remote and not deployment.get('TURSO_DATABASE_URL'):raise ValueError('Set TURSO_DATABASE_URL for durable free hosting.')
    public_url=deployment.get('MV_PUBLIC_URL') or deployment.get('RENDER_EXTERNAL_URL','')
    public=urlsplit(public_url)
    if production and (public.scheme!='https' or not public.hostname or public.username or public.password or public.path not in ['','/'] or public.query or public.fragment):raise ValueError('Production requires MV_PUBLIC_URL (or RENDER_EXTERNAL_URL) with the public HTTPS origin.')
    if production and len(deployment.get('MV_OWNER_PASSWORD',''))<16:raise ValueError('Production requires an owner password of at least 16 characters.')
    store=Store(db_path or os.environ.get('MV_DATABASE',str(ROOT/'data'/'workshop.sqlite3')),remote_url=deployment.get('TURSO_DATABASE_URL') if remote else None,auth_token=deployment.get('TURSO_AUTH_TOKEN'),max_bytes=40*1024*1024 if demo else None)
    app.state.store=store
    login_attempts={}
    provider_attempts={}

    def provider_rate(who,key):
        from fastapi import HTTPException
        now=time.time();identity=(who['id'],key)
        attempts=[t for t in provider_attempts.get(identity,[]) if now-t<60]
        if len(attempts)>=10:raise HTTPException(429,'Please wait a minute before making more provider requests.')
        attempts.append(now);provider_attempts[identity]=attempts

    def current_status():
        config=provider_config();public=configuration_status(config);checks={}
        with store.connect() as db:
            for row in db.execute("SELECT * FROM connections WHERE provider IN ('local','speech','lyzr')"):
                checked=json.loads(row['body'])
                if row['fingerprint']!=config_fingerprint(row['provider'],config):checked={**checked,'status':'configuration_changed','message':'Local configuration changed. Verify this connection again.'}
                checks[row['provider']]=checked
        return {**public,'verification':checks,'storage':storage,'realtime':True,'model':'normal-audio-v2'}
    local_token=secrets.token_urlsafe(32); pair_attempts={}

    @app.middleware('http')
    async def boundaries(request,call_next):
        host=request.url.hostname or ''
        allowed=host in ['localhost','127.0.0.1','::1','testserver'] or bool((production or demo) and host==public.hostname)
        if not allowed:
            try: allowed=ipaddress.ip_address(host).is_private
            except ValueError: pass
        if not allowed: return JSONResponse({'error':'Unrecognized host.'},403)
        origin=request.headers.get('origin')
        if request.url.path in ('/api/commands','/demo/api/commands') and request.method=='POST':
            try: size=int(request.headers.get('content-length','0'))
            except ValueError: size=0
            limit=128*1024 if demo else 8*1024*1024
            if not 0<size<=limit: return JSONResponse({'error':'The command exceeds the allowed size.'},413)
        if request.method not in ['GET','HEAD','OPTIONS'] and origin and origin!=str(request.base_url).rstrip('/'):
            return JSONResponse({'error':'Cross-origin requests are not allowed.'},403)
        response=await call_next(request)
        response.headers['X-Content-Type-Options']='nosniff'
        response.headers['Referrer-Policy']='same-origin'
        if production:response.headers['Strict-Transport-Security']='max-age=15768000'
        response.headers['Content-Security-Policy']="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
        response.headers['Cache-Control']='no-store' if demo or request.url.path.startswith(('/api/','/demo/')) else 'no-cache'
        return response

    from .remote_db import StorageUnavailable
    @app.exception_handler(StorageUnavailable)
    async def storage_failed(request,error):return JSONResponse({'error':str(error)},503)

    @app.exception_handler(ValueError)
    async def invalid(request,error): return JSONResponse({'error':str(error)},409 if isinstance(error,Conflict) else 422)

    @app.exception_handler(PermissionError)
    async def forbidden(request,error): return JSONResponse({'error':str(error)},403)

    from .local_ai import LocalModelError

    @app.exception_handler(LocalModelError)
    async def model_failed(request,error):return JSONResponse({'error':str(error)},503)

    from .lyzr import LyzrError
    @app.exception_handler(LyzrError)
    async def lyzr_failed(request,error):return JSONResponse({'error':str(error)},502)

    @app.exception_handler(ProviderFailure)
    async def provider_failed(request,error):return JSONResponse({'error':str(error)},502)

    def is_local(request): return not (production or demo) and request.client and request.client.host in ['127.0.0.1','::1'] and request.url.hostname in ['127.0.0.1','localhost','::1']

    def actor(request):
        if demo:
            if request.scope.get('demo_owner'):
                return {'id':'desktop','name':'Demo browser','role':'owner'}
            from .demo import PHONE_DEVICE_COOKIE
            token=request.cookies.get(PHONE_DEVICE_COOKIE,'')
        else:
            if request.cookies.get('mv_signed_out')=='1':return None
            token=request.cookies.get('mv_device','')
            if token and secrets.compare_digest(token,local_token) and is_local(request): return {'id':'desktop','name':'Workshop desktop','role':'owner'}
            if request.headers.get('Authorization','').startswith('Bearer '): token=request.headers['Authorization'][7:]
        with store.connect() as db:
            row=db.execute('SELECT * FROM devices WHERE token_hash=? AND revoked=0 AND expires>?',(fingerprint(token.encode()),time.time())).fetchone() if token else None
            if row:
                db.execute('UPDATE devices SET last_seen=? WHERE id=?',(time.time(),row['id']))
                return {'id':row['id'],'name':row['name'],'role':row['role']}
        return None

    def require(request):
        who=actor(request)
        if not who: from fastapi import HTTPException; raise HTTPException(401,'Pair this device from the workshop desktop before continuing.')
        return who

    @app.get('/api/health')
    async def health():
        # Render's liveness probe must not queue behind a remote SQL transaction.
        return {'status':'ok','storage':storage,'version':'0.2.0','time':stamp()}

    @app.get('/api/ready')
    def ready():
        with store.connect() as db: db.execute('SELECT 1').fetchone()
        return {'status':'ok','storage':storage,'version':'0.2.0','time':stamp()}

    @app.get('/api/access')
    def access_info():return {'hosted':production,'publicUrl':public_url.rstrip('/') if production else None}

    @app.get('/api/overview')
    def public_overview():
        if not production:
            return JSONResponse({'error':'Public overview is available on the hosted workshop.'},404)
        state=store.state()
        # This projection is public. Keep private IDs and free-form names out of it.
        def public_timestamp(value):
            if not isinstance(value,str):return None
            try:
                dt=datetime.fromisoformat(value.replace('Z','+00:00'))
                return dt.astimezone(timezone.utc).isoformat(timespec='seconds').replace('+00:00','Z') if dt.tzinfo else None
            except (ValueError,OverflowError):
                return None
        public_ids={}
        machines=[]
        for row in sorted(state['machines'],key=lambda item:str(item.get('id',''))):
            if row.get('demo') or row.get('simulation') or not isinstance(row.get('id'),str):
                continue
            number=len(machines)+1
            public_id=public_ids[row['id']]=f'machine-{number}'
            category,mode=row.get('type'),row.get('mode')
            machines.append({'id':public_id,'name':f'Machine {number}',
                             'type':category if isinstance(category,str) and category in TYPES else 'Other',
                             'mode':mode if isinstance(mode,str) and mode in MODES else 'standard'})
        recordings=[]
        for row in state['recordings']:
            original,mode,kind=row.get('machineId'),row.get('mode'),row.get('kind')
            machine=public_ids.get(original) if isinstance(original,str) else None
            if not machine or row.get('demo') or row.get('simulation') or row.get('source') in ('synthetic','demo'):
                continue
            if not isinstance(mode,str) or mode not in MODES or kind not in ('baseline','monitor'):
                continue
            created=public_timestamp(row.get('createdAt'))
            if not created:continue
            readings={'mode':mode,'kind':kind,'createdAt':created,
                      'machineId':machine,'capturedAt':public_timestamp(row.get('capturedAt'))}
            if kind=='monitor':
                result=row.get('result')
                readings['result']={'abnormal':isinstance(result,dict) and result.get('abnormal') is True}
            recordings.append(readings)
        incidents=[]
        for row in state['incidents']:
            original,status=row.get('machineId'),row.get('status')
            if isinstance(original,str) and original in public_ids and not (row.get('demo') or row.get('simulation')) and status in (
                'detected','draft','deferred','approved','awaiting_verification','resolved'
            ):
                incidents.append({'id':f'repair-{len(incidents)+1}','machineId':public_ids[original],'status':status})
        daily_checks=[]
        for row in state['dailyChecks']:
            original,mode,count=row.get('machineId'),row.get('mode'),row.get('count')
            if not isinstance(original,str) or original not in public_ids or not isinstance(mode,str) or mode not in MODES or type(count) is not int or count<0:
                continue
            try:day=date.fromisoformat(row['day']).isoformat()
            except (KeyError,TypeError,ValueError):continue
            daily_checks.append({'machineId':public_ids[original],'day':day,'mode':mode,'count':count})
        return {'machines':machines,'recordings':recordings,'incidents':incidents,
                'dailyChecks':daily_checks,'events':[],'settings':{'language':'en'},'access':{'role':'viewer'}}

    @app.get('/api/status')
    def status(request:Request):require(request);return current_status()

    @app.post('/api/login')
    async def login(request:Request):
        if not production:return JSONResponse({'error':'Hosted owner sign-in is not enabled on this workshop desktop.'},404)
        if request.url.scheme!='https':return JSONResponse({'error':'Use the public HTTPS address to sign in.'},400)
        address=request.client.host;now=time.time();attempts=[t for t in login_attempts.get(address,[]) if now-t<300]
        if len(attempts)>=10:return JSONResponse({'error':'Too many sign-in attempts. Wait five minutes before retrying.'},429)
        attempts.append(now);login_attempts[address]=attempts
        payload=json.loads(await bounded_body(request,2048));password=payload.get('password') if isinstance(payload,dict) else None
        expected=provider_config().get('MV_OWNER_PASSWORD','')
        if not isinstance(password,str) or len(password)>256 or not expected or not secrets.compare_digest(password.encode(),expected.encode()):return JSONResponse({'error':'The owner password was not accepted.'},401)
        return await asyncio.to_thread(create_owner_session,now)

    def create_owner_session(now):
        token=secrets.token_urlsafe(32);device_id=uid()
        with store.transaction() as db:db.execute('INSERT INTO devices VALUES (?,?,?,?,?,?,?,?)',(device_id,'Workshop owner','owner',fingerprint(token.encode()),now,now+30*86400,0,now))
        response=JSONResponse({'device':{'id':device_id,'name':'Workshop owner','role':'owner'}})
        response.set_cookie('mv_device',token,httponly=True,samesite='strict',secure=True,max_age=30*86400)
        response.delete_cookie('mv_signed_out')
        return response

    @app.post('/api/logout')
    def logout(request:Request):
        who=actor(request)
        if who:
            with store.transaction() as db:
                db.execute('UPDATE devices SET revoked=1 WHERE id=?',(who['id'],))
                db.execute("UPDATE live_sessions SET status='stopped' WHERE device_id=? AND status IN ('listening','calibrating')",(who['id'],))
        response=JSONResponse({'signedOut':True})
        response.delete_cookie('mv_device')
        response.set_cookie('mv_signed_out','1',httponly=True,samesite='strict',secure=request.url.scheme=='https',max_age=30*86400)
        return response

    @app.post('/api/local-login')
    def local_login(request:Request):
        if not is_local(request):raise PermissionError('Open the workshop on this desktop to sign in locally.')
        response=JSONResponse({'signedIn':True})
        response.delete_cookie('mv_signed_out')
        response.set_cookie('mv_device',local_token,httponly=True,samesite='strict')
        return response

    @app.post('/api/connections/{provider}/verify')
    async def verify(provider:str,request:Request):
        who=await asyncio.to_thread(require,request)
        if who['role']!='owner':raise PermissionError('Owner access is required to check local processing.')
        if provider not in ['local','speech','lyzr']:raise ValueError('Unknown provider.')
        provider_rate(who,'verify');config=provider_config()
        result=await asyncio.to_thread(verify_connection,provider,config)
        result['checkedAt']=stamp()
        await asyncio.to_thread(save_verification,provider,config,result)
        return result

    def save_verification(provider,config,result):
        with store.transaction() as db:db.execute('INSERT INTO connections VALUES (?,?,?) ON CONFLICT(provider) DO UPDATE SET fingerprint=excluded.fingerprint,body=excluded.body',(provider,config_fingerprint(provider,config),json.dumps(result,ensure_ascii=False)))

    @app.post('/api/incidents/{incident_id}/speech')
    async def speech(incident_id:str,request:Request):
        who=await asyncio.to_thread(require,request);provider_rate(who,'speech')
        payload=json.loads(await bounded_body(request,1000));language=payload.get('language','en')
        from .speech import incident_speech
        raw,cached=await asyncio.to_thread(incident_speech,store,incident_id,language,provider_config())
        return Response(raw,media_type='audio/wav',headers={'X-Speech-Provider':'local_espeak','X-Speech-Cached':str(cached).lower()})

    @app.post('/api/voice-notes/{event_id}/transcription')
    async def transcription(event_id:str,request:Request):
        who=await asyncio.to_thread(require,request);provider_rate(who,'transcription')
        payload=json.loads(await bounded_body(request,1000))
        from .speech import voice_transcription
        return await asyncio.to_thread(voice_transcription,store,event_id,payload.get('language','en'),provider_config(),who)

    @app.get('/api/workshop')
    def workshop(request:Request):
        if is_local(request) and not actor(request) and request.cookies.get('mv_signed_out')!='1':
            response=JSONResponse({**store.state(),'access':{'id':'desktop','name':'Workshop desktop','role':'owner'}}); response.set_cookie('mv_device',local_token,httponly=True,samesite='strict',secure=request.url.scheme=='https'); return response
        who=require(request)
        return {**store.state(),'access':who}

    @app.post('/api/commands')
    def command(command:Command,request:Request):
        if demo and command.kind in {'legacy.import','demo.load'}:
            raise PermissionError('This action is available in the private workshop.')
        return execute(store,command.model_dump(),require(request))

    @app.post('/api/pair')
    def pair(pair:Pair,request:Request):
        address=request.client.host; now=time.time(); attempts=[t for t in pair_attempts.get(address,[]) if now-t<300]
        if len(attempts)>=10: return JSONResponse({'error':'Too many attempts. Wait five minutes before trying again.'},429)
        attempts.append(now); pair_attempts[address]=attempts
        with store.transaction() as db:
            code=db.execute('SELECT * FROM pair_codes WHERE hash=? AND expires>?',(fingerprint(pair.code.encode()),now)).fetchone()
            if not code: return JSONResponse({'error':'Pairing code is invalid, expired or already used.'},401)
            token=secrets.token_urlsafe(32); device={'id':uid(),'name':pair.name.strip(),'role':code['role']}
            if not device['name']: raise ValueError('Enter a device name.')
            db.execute('INSERT INTO devices VALUES (?,?,?,?,?,?,?,?)',(device['id'],device['name'],device['role'],fingerprint(token.encode()),now,now+30*86400,0,now))
            db.execute('DELETE FROM pair_codes WHERE hash=?',(code['hash'],))
        response=JSONResponse({'device':device,'expiresAt':now+30*86400})
        if demo:
            from .demo import PHONE_DEVICE_COOKIE, SESSION_TTL
            response.set_cookie(PHONE_DEVICE_COOKIE,token,httponly=True,samesite='strict',secure=request.url.scheme=='https',path='/demo',max_age=SESSION_TTL)
        else:
            response.delete_cookie('mv_signed_out')
            response.set_cookie('mv_device',token,httponly=True,samesite='strict',secure=request.url.scheme=='https',max_age=30*86400)
        return response

    @app.get('/api/devices')
    def devices(request:Request):
        who=require(request)
        if who['role']!='owner': raise PermissionError('Owner access required.')
        with store.connect() as db:
            rows=[dict(row) for row in db.execute('SELECT id,name,role,created_at,expires,revoked,last_seen FROM devices ORDER BY created_at DESC')]
            sessions=[dict(row) for row in db.execute("SELECT s.*,json_extract(m.body,'$.name') AS machine_name,COALESCE(d.name,'Workshop desktop') AS device_name FROM live_sessions s LEFT JOIN machines m ON m.id=s.machine_id LEFT JOIN devices d ON d.id=s.device_id ORDER BY s.created_at DESC LIMIT 20")]
            for session in sessions:
                if session['status'] in ['listening','calibrating'] and time.time()-session['last_seen']>45: session['status']='interrupted'
        config=ROOT/'data'/'mobile-access.json'
        return {'devices':rows,'sessions':sessions,'current':who,'mobile':json.loads(config.read_text()) if config.exists() and not (production or demo) else None,'publicUrl':public_url.rstrip('/') if production or demo else None,'demoPairingId':request.scope.get('demo_pairing_id')}

    @app.post('/api/machines/{machine_id}/pulses')
    async def pulse(machine_id:str,request:Request):
        who=await asyncio.to_thread(require,request); raw=bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw)>MAX_AUDIO: return JSONResponse({'error':'Recording exceeds 20 MB.'},413)
        return await asyncio.to_thread(process_pulse,machine_id,request,who,bytes(raw))

    def process_pulse(machine_id,request,who,raw):
        command_id=request.headers.get('x-command-id','')
        if not 1<=len(command_id)<=100: raise ValueError('A unique pulse request ID is required.')
        kind=request.headers.get('x-pulse-kind','monitor'); mode=request.headers.get('x-profile','standard'); session_id=request.headers.get('x-live-session')
        offline_session=request.headers.get('x-offline-session'); captured_at=request.headers.get('x-captured-at')
        captured_at,captured_time=recording_time(captured_at,required=bool(offline_session))
        try: quality_epoch=int(request.headers.get('x-quality-epoch','0'))
        except ValueError: raise ValueError('Invalid audio continuity marker.')
        if not 0<=quality_epoch<=100000: raise ValueError('Invalid audio continuity marker.')
        if kind=='baseline' and request.headers.get('x-normal-confirmed')!='true': raise ValueError('Confirm normal operation before learning a baseline.')
        digest=fingerprint({'body':fingerprint(bytes(raw)),'machine':machine_id,'kind':kind,'mode':mode,'actor':who['id'],'session':session_id or offline_session,'capturedAt':captured_at,'qualityEpoch':quality_epoch})
        with store.connect() as db:
            cached=store.cached(db,command_id,digest)
            if cached: return cached
        try: features=analyze_wav(bytes(raw))
        except ValueError:
            if session_id:
                with store.transaction() as db: db.execute('UPDATE live_sessions SET quality_gap=?,last_seen=? WHERE id=? AND device_id=?',(stamp(),time.time(),session_id,who['id']))
            raise
        with store.transaction() as db:
            cached=store.cached(db,command_id,digest)
            if cached: return cached
            state=store.state(db)
            quality_gap=None
            if session_id:
                session=db.execute('SELECT * FROM live_sessions WHERE id=?',(session_id,)).fetchone()
                expected_status='calibrating' if kind=='baseline' else 'listening'
                if not session or session['device_id']!=who['id'] or session['machine_id']!=machine_id or session['mode']!=mode or session['status']!=expected_status or time.time()-session['last_seen']>45:
                    raise Conflict('This live session ended or belongs to another machine/device. Start listening again.')
                if kind=='baseline' and features['duration']<29.9: raise ValueError('Guided normal learning requires a complete 30-second round.')
                db.execute('UPDATE live_sessions SET last_seen=? WHERE id=?',(time.time(),session_id))
                quality_gap=session['quality_gap']
            if offline_session:
                session=db.execute('SELECT * FROM live_sessions WHERE id=?',(offline_session,)).fetchone()
                if not session and offline_session.startswith('local-'):
                    try: UUID(offline_session[6:])
                    except ValueError: raise ValueError('Invalid offline device session ID.')
                    db.execute('INSERT INTO live_sessions (id,machine_id,device_id,mode,status,created_at,last_seen) VALUES (?,?,?,?,?,?,?)',(offline_session,machine_id,who['id'],mode,'offline_import',captured_time-features['duration'],time.time()))
                    session=db.execute('SELECT * FROM live_sessions WHERE id=?',(offline_session,)).fetchone()
                if session_id or not session or session['device_id']!=who['id'] or session['machine_id']!=machine_id or session['mode']!=mode or (captured_time<session['created_at'] and session['status']!='offline_import'):
                    raise Conflict('Queued audio does not match its original device and machine session.')
                if session['status']=='offline_import': db.execute('UPDATE live_sessions SET created_at=MIN(created_at,?),last_seen=? WHERE id=?',(captured_time-features['duration'],time.time(),offline_session))
                quality_gap=session['quality_gap']
            source=request.headers.get('x-pulse-source','upload')
            if source not in ['microphone','upload','synthetic']: raise ValueError('Invalid pulse source.')
            if source=='synthetic' and who['role']!='owner': raise PermissionError('Owner access required for examples.')
            audio_id=uid(); recording=add_pulse(state,machine_id,features,kind,mode,source,audio_id,session_id or offline_session,who['id'],captured_at,quality_gap,request.headers.get('x-verification-confirmed')=='true',quality_epoch)
            if session_id and kind=='baseline':
                from .domain import normal_rows
                if len(normal_rows(state,machine_id,mode))>=3:
                    db.execute("UPDATE live_sessions SET status='listening' WHERE id=?",(session_id,));event(state,machine_id,'Guided learning complete','Three confirmed normal rounds saved. Live monitoring started automatically.')
            store.put_audio(db,audio_id,bytes(raw))
            store.save(db,state); result={'state':store.state(db),'recording':recording}; store.remember(db,command_id,digest,result)
            return result

    @app.post('/api/machines/{machine_id}/voice-notes')
    async def voice_note(machine_id:str,request:Request):
        who=await asyncio.to_thread(require,request); raw=await bounded_body(request,MAX_AUDIO)
        return await asyncio.to_thread(process_voice_note,machine_id,request,who,raw)

    def process_voice_note(machine_id,request,who,raw):
        if not 0<len(raw)<=MAX_AUDIO: raise ValueError('Choose a voice note smaller than 20 MB.')
        # Decode through the same bounded WAV validator; silence is rejected, speech is not diagnosed as machine audio.
        analyze_wav(raw)
        command_id=request.headers.get('x-command-id',''); note=request.headers.get('x-note','Voice observation').strip()[:1000]
        if not command_id or len(command_id)>100: raise ValueError('A voice-note request ID is required.')
        captured_at,captured_time=recording_time(request.headers.get('x-captured-at'))
        digest=fingerprint({'audio':fingerprint(raw),'machine':machine_id,'actor':who['id'],'capturedAt':captured_at}) if captured_at else fingerprint(raw+machine_id.encode()+who['id'].encode())
        with store.transaction() as db:
            cached=store.cached(db,command_id,digest)
            if cached: return cached
            state=store.state(db); find(state,'machines',machine_id); audio_id=uid()
            store.put_audio(db,audio_id,raw)
            event(state,machine_id,'Worker voice report',note,audioId=audio_id,deviceId=who['id'],capturedAt=captured_at)
            store.save(db,state); result={'state':store.state(db),'audioId':audio_id}; store.remember(db,command_id,digest,result); return result

    @app.get('/api/audio/{audio_id}')
    def audio(audio_id:str,request:Request):
        require(request)
        with store.connect() as db: row=db.execute('SELECT * FROM audio WHERE id=?',(audio_id,)).fetchone()
        return Response(row['content'],media_type=row['content_type']) if row else JSONResponse({'error':'Audio not found on the server. Legacy audio may still be in the original browser.'},404)

    @app.post('/api/legacy-audio/{audio_id}')
    async def legacy_audio(audio_id:str,request:Request):
        who=await asyncio.to_thread(require,request)
        if who['role']!='owner': raise PermissionError('Owner access is required to import original audio.')
        raw=await bounded_body(request,MAX_AUDIO)
        return await asyncio.to_thread(process_legacy_audio,audio_id,raw)

    def process_legacy_audio(audio_id,raw):
        analyze_wav(raw)
        with store.transaction() as db:
            record=db.execute("SELECT 1 FROM recordings WHERE json_extract(body,'$.audioId')=? AND json_extract(body,'$.analysisSource')='legacy-import'",(audio_id,)).fetchone()
            if not record: raise Conflict('Only original audio referenced by imported history can be restored here.')
            existing=db.execute('SELECT content FROM audio WHERE id=?',(audio_id,)).fetchone()
            if existing and existing['content']!=raw: raise Conflict('Different original audio already exists for this recording.')
            if not existing: store.put_audio(db,audio_id,raw)
        return {'restored':True,'audioId':audio_id}

    def current_event_revision(request):
        if not actor(request):return None
        with store.connect() as db:return db.execute('SELECT revision FROM metadata WHERE id=1').fetchone()[0]

    @app.get('/api/events')
    async def events(request:Request):
        await asyncio.to_thread(require,request)
        async def stream():
            revision=-1
            while not await request.is_disconnected():
                try:current=await asyncio.to_thread(current_event_revision,request)
                except StorageUnavailable:return
                if current is None:return
                if current!=revision:
                    revision=current; yield f'event: workshop\ndata: {json.dumps({"revision":current})}\n\n'
                else: yield ': heartbeat\n\n'
                await asyncio.sleep(2)
        return StreamingResponse(stream(),media_type='text/event-stream',headers={'X-Accel-Buffering':'no'})

    @app.post('/api/incidents/{incident_id}/advice')
    async def advice(incident_id:str,request:Request):
        who=await asyncio.to_thread(require,request);provider_rate(who,'advice')
        payload=json.loads(await bounded_body(request,1000))
        from .connections import incident_advice
        return await asyncio.to_thread(incident_advice,store,incident_id,payload.get('language','en'),provider_config(),who)

    @app.get('/api/export')
    def export(request:Request):
        require(request)
        return JSONResponse({'format':'machine-vaidya-history-v2','exportedAt':stamp(),'includesAudio':False,'state':store.state(full=True)},headers={'Content-Disposition':'attachment; filename="machine-vaidya-history.json"'})

    @app.post('/api/workshop/import')
    async def import_workshop(request:Request):
        who=await asyncio.to_thread(require,request)
        if who['role']!='owner':raise PermissionError('An owner must import workshop history.')
        raw=await bounded_body(request,30*1024*1024)
        from .transfer import import_archive
        return await asyncio.to_thread(import_archive,store,raw,who)

    @app.get('/mobile-ca.crt')
    def certificate():
        file=ROOT/'data'/'tls'/'machine-vaidya-ca.crt'
        return FileResponse(file,media_type='application/x-x509-ca-cert',filename=file.name) if file.exists() else JSONResponse({'error':'Mobile HTTPS has not been configured.'},404)

    if production:
        from .demo import PublicDemo
        speech_keys={'LOCAL_ASR_ENGINE','LOCAL_ASR_PATH','LOCAL_TTS_PATH'}
        guest_config={k:v for k,v in deployment.items() if k in speech_keys}
        guest_config.update(MV_STORAGE='sqlite',MV_PUBLIC_URL=public_url,AI_PROVIDER='local')
        app.mount('/demo',PublicDemo(lambda database:create_app(database,demo_config=guest_config)))

    if demo:
        @app.exception_handler(sqlite3.OperationalError)
        async def demo_storage_error(request,error):
            if getattr(error,'sqlite_errorcode',None)==sqlite3.SQLITE_FULL:
                return JSONResponse({'error':'This demo is full. Remove a demo machine you no longer need to free space.'},507)
            return JSONResponse({'error':'Demo storage is busy. Try again shortly.'},503)

    @app.get('/{path:path}',include_in_schema=False)
    def static(path:str):
        file=PUBLIC/('index.html' if not path else path)
        if file.resolve().parent!=PUBLIC or not file.is_file() or file.name.startswith('.'): return JSONResponse({'error':'File not found.'},404)
        if production and file.name=='index.html':
            return Response(file.read_text(encoding='utf-8').replace('<html lang="en">','<html lang="en" data-hosted>'),media_type='text/html')
        return FileResponse(file,media_type={'.js':'text/javascript','.webmanifest':'application/manifest+json','.svg':'image/svg+xml'}.get(file.suffix))

    return app
