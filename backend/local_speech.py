"""Offline speech: packaged eSpeak NG voices and locally installed Whisper weights."""
import io
import math
import os
import shutil
import subprocess
import tempfile
import threading
import wave
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
LANGUAGES={'en':'english','hi':'hindi','kn':'kannada'}
ASR_LOCK=threading.Lock()
_loaded=None


class SpeechError(Exception):pass


def paths(config):
    return (Path(config.get('LOCAL_TTS_PATH') or shutil.which('espeak-ng') or ROOT/'data/models/espeak/eSpeak NG/espeak-ng.exe'),
            Path(config.get('LOCAL_ASR_PATH') or ROOT/'data/models/whisper-base'))


def status(config):
    tts,asr=paths(config)
    return {'provider':'local','configured':tts.is_file(),'tts':{'engine':'eSpeak NG','ready':tts.is_file()},
            'stt':{'engine':'Whisper base','ready':(asr/'model.safetensors').is_file() and (asr/'preprocessor_config.json').is_file()},
            'message':'Synthetic offline voices; machine transcripts require review.'}


def synthesize(text,language,config):
    if language not in LANGUAGES or not isinstance(text,str) or not 1<=len(text.strip())<=2500:raise ValueError('Speech requires 1–2500 characters in English, Hindi or Kannada.')
    executable,_=paths(config)
    if not executable.is_file():raise SpeechError('Local speech voice is not installed. Run scripts/setup_local_speech.py and extract eSpeak NG as described in the setup guide.')
    with tempfile.TemporaryDirectory(prefix='mv-speech-') as folder:
        output=Path(folder)/'speech.wav'
        try:
            command=[str(executable)]+(['--path='+str(executable.parent)] if os.name=='nt' else [])
            result=subprocess.run(command+['--stdin','-b','1','-v',language,'-s','145','-w',str(output)],input=text.encode('utf-8'),capture_output=True,timeout=30,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            if result.returncode or not output.is_file():raise SpeechError('Local voice generation failed. The saved incident is unchanged.')
            raw=output.read_bytes()
            with wave.open(io.BytesIO(raw),'rb') as audio:
                if not audio.getnframes() or len(raw)>8*1024*1024:raise SpeechError('Local voice output was invalid.')
            return raw
        except (OSError,subprocess.TimeoutExpired,wave.Error):raise SpeechError('Local voice generation failed. Check the installed eSpeak NG files.') from None


def transcribe(raw,language,config):
    if language not in LANGUAGES:raise ValueError('Choose English, Hindi or Kannada.')
    import numpy as np
    from scipy.signal import resample_poly
    try:
        with wave.open(io.BytesIO(raw),'rb') as audio:
            rate=audio.getframerate();channels=audio.getnchannels();width=audio.getsampwidth();duration=audio.getnframes()/rate
            if width!=2 or channels not in [1,2] or not 0<duration<=30.05 or len(raw)>20*1024*1024:raise ValueError('Transcription requires PCM16 WAV audio of up to 30 seconds.')
            samples=np.frombuffer(audio.readframes(audio.getnframes()),dtype='<i2').astype(np.float32).reshape(-1,channels).mean(axis=1)/32768
    except (wave.Error,EOFError):raise ValueError('Transcription requires a valid WAV voice report.') from None
    _,directory=paths(config)
    if not status(config)['stt']['ready']:raise SpeechError('Whisper base is not installed locally. Run scripts/setup_local_speech.py first.')
    if rate!=16000:
        divisor=math.gcd(rate,16000);samples=resample_poly(samples,16000//divisor,rate//divisor)
    global _loaded
    # CPU recognition leaves the GPU available for the maintenance model.
    with ASR_LOCK:
        try:
            os.environ.setdefault('USE_TF','0')
            os.environ.setdefault('HF_HUB_OFFLINE','1')
            os.environ.setdefault('HF_HUB_DISABLE_TELEMETRY','1')
            import torch
            from transformers import AutoProcessor,AutoModelForSpeechSeq2Seq
            torch.set_num_threads(4)
            if _loaded is None or _loaded[0]!=str(directory):
                processor=AutoProcessor.from_pretrained(str(directory),local_files_only=True)
                model=AutoModelForSpeechSeq2Seq.from_pretrained(str(directory),local_files_only=True,use_safetensors=True).to('cpu').eval()
                _loaded=(str(directory),processor,model)
            _,processor,model=_loaded
            inputs=processor(samples,sampling_rate=16000,return_tensors='pt',return_attention_mask=True)
            with torch.inference_mode():tokens=model.generate(**inputs,language=LANGUAGES[language],task='transcribe',max_new_tokens=256)
            text=processor.batch_decode(tokens,skip_special_tokens=True)[0].strip()
        except Exception:raise SpeechError('Local transcription failed. The original report is retained; try again or enter an operator note.') from None
    if not text:raise SpeechError('No usable speech was recognized. Listen to the original report.')
    return {'text':text,'language':language,'provider':'local_whisper','model':'whisper-base'}
