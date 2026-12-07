"""Pipe into the free image's Python with --network none --memory 512m --memory-swap 512m.

Use --env MV_ENV=development --env MV_STORAGE=sqlite and --entrypoint python IMAGE -; no real configuration
or recordings are read. Run with --cpus 1 or --cpus 0.1 to compare CPU limits.
"""
import importlib.util
import io
import json
import os
import sys
import time
import wave
from pathlib import Path

started=time.monotonic()
assert importlib.util.find_spec('torch') is None
assert importlib.util.find_spec('transformers') is None
assert os.getuid()==10001
assert os.environ['MV_ENV']=='development'
assert os.environ.get('MV_STORAGE')=='sqlite'  # Isolated benchmark; remote durability is a separate gate.
assert os.environ['HF_HUB_OFFLINE']=='1'
import libsql
from backend.api import create_app
from backend.local_speech import SpeechError,synthesize,transcribe,status

app=create_app(Path('/tmp/synthetic-speech.sqlite3'),config_path=Path('/tmp/no-config'))
config={key:os.environ[key] for key in ['LOCAL_ASR_ENGINE','LOCAL_ASR_PATH','LOCAL_TTS_PATH']}
assert status(config)['stt']['ready']


def peak():return round(int(Path('/sys/fs/cgroup/memory.peak').read_text())/1048576,2)


for language,text in [('en','The motor needs inspection. Please check the bearing.'),
                      ('hi','मशीन की आवाज बदल गई है। कृपया जाँच करें।'),
                      ('kn','ಯಂತ್ರದ ಶಬ್ದ ಬದಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಪರಿಶೀಲಿಸಿ.')]:
    begin=time.monotonic()
    raw=synthesize(text,language,config)
    original=bytes(raw)
    with wave.open(io.BytesIO(raw),'rb') as audio:duration=audio.getnframes()/audio.getframerate()
    try:result=transcribe(raw,language,config)
    except SpeechError as error:
        if language=='en':raise
        result={'text':None,'error':str(error)}
    assert raw==original
    print(json.dumps({'synthetic_language':language,'audio_seconds':round(duration,2),'transcript':result['text'],'error':result.get('error'),
                      'elapsed_seconds':round(time.monotonic()-begin,2),'peak_MiB':peak()},ensure_ascii=False),flush=True)

assert 'torch' not in sys.modules
print(json.dumps({'total_seconds':round(time.monotonic()-started,2),'peak_MiB':peak()}),flush=True)
