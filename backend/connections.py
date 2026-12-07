"""Server-only processing configuration; credentials never enter public status."""
import hashlib
import json
import os
from pathlib import Path
from .local_ai import runtime_status
from .local_speech import LANGUAGES,SpeechError as ProviderFailure,synthesize,transcribe,status as speech_status

CONFIG_KEYS={'MV_STORAGE','TURSO_DATABASE_URL','TURSO_AUTH_TOKEN','LOCAL_ASR_ENGINE','AI_PROVIDER','LYZR_API_KEY','LYZR_AGENT_ID','LYZR_USER_ID','LOCAL_MODEL','OLLAMA_BASE_URL','LOCAL_TTS_PATH','LOCAL_ASR_PATH','MV_AUDIO_LIMIT_MB','MV_ENV','MV_PUBLIC_URL','MV_OWNER_PASSWORD','RENDER_EXTERNAL_URL'}

def read_config(path):
    config={key:os.environ[key].strip() for key in CONFIG_KEYS if key in os.environ}
    file=Path(path)
    if file.is_file():
        for line in file.read_text(encoding='utf-8-sig').splitlines():
            if line.lstrip().startswith('#') or '=' not in line:continue
            name,value=line.split('=',1);name=name.strip()
            if name in CONFIG_KEYS:config[name]=value.strip().strip(chr(34)+chr(39))
    return config

def config_fingerprint(provider,config):
    if provider not in ['local','speech','lyzr']:raise ValueError('Only local processing is supported.')
    return hashlib.sha256(json.dumps(config,sort_keys=True).encode()).hexdigest()

def configuration_status(config):
    from .lyzr import configured
    cloud=config.get('AI_PROVIDER','local')=='lyzr'
    local=runtime_status(config) if not cloud else {'ready':False,'status':'not_selected'}
    ai={'provider':'lyzr','ready':configured(config),'configured':configured(config),'model':'Lyzr Agent Studio','status':'configured' if configured(config) else 'not_configured'} if cloud else {**local,'provider':'local','configured':local['ready']}
    return {'execution':'cloud' if cloud else 'local','ai':ai,'localAI':local,'speech':speech_status(config),'whatsapp':False,'cloudEnabled':cloud}


def verify_connection(provider,config):
    if provider=='lyzr':
        from .lyzr import verify_connection as verify
        return verify(config)
    if provider=='local':
        result=runtime_status(config)
        return {**result,'provider':'local','status':'verified' if result['ready'] else 'failed'}
    if provider!='speech':raise ValueError('Only local processing is supported.')
    try:
        raw=synthesize('This is Machine Vaidya speaking locally.','en',config)
        transcript=transcribe(raw,'en',config)
        return {'provider':'speech','status':'verified','tts':True,'stt':True,'message':'Offline voice generation and Whisper transcription completed.','testTranscript':transcript['text']}
    except (ProviderFailure,ValueError) as error:return {'provider':'speech','status':'failed','message':str(error)}


def incident_advice(store,incident_id,language,config,actor):
    from .local_ai import advice_for_incident
    if config.get('AI_PROVIDER','local')=='lyzr':
        from .lyzr import generate_advice
        return advice_for_incident(store,incident_id,language,config,actor,generator=generate_advice,identity=['lyzr',config_fingerprint('lyzr',config)])
    return advice_for_incident(store,incident_id,language,config,actor)
