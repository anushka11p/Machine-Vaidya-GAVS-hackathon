"""Download official speech assets into the workspace; runtime inference stays offline."""
import argparse
import json
import os
import subprocess
import shutil
from pathlib import Path
from urllib.request import Request,urlopen,urlretrieve

ROOT=Path(__file__).resolve().parents[1]
TARGET=ROOT/'data'/'models'


def setup():
    TARGET.mkdir(parents=True,exist_ok=True)
    os.environ['HF_HOME']=str(TARGET/'cache');os.environ['HF_HUB_DISABLE_TELEMETRY']='1';os.environ['HF_HUB_DISABLE_XET']='1'
    from huggingface_hub import snapshot_download
    from huggingface_hub.utils import disable_progress_bars
    disable_progress_bars()
    destination=Path(os.environ.get('LOCAL_ASR_PATH',str(TARGET/'whisper-base')))
    print('Preparing local Whisper base speech recognition weights.',flush=True)
    snapshot_download('openai/whisper-base',local_dir=destination,allow_patterns=['config.json','generation_config.json','preprocessor_config.json','tokenizer.json','tokenizer_config.json','vocab.json','merges.txt','normalizer.json','added_tokens.json','special_tokens_map.json','model.safetensors'])
    assert (destination/'model.safetensors').is_file(),'Speech weights are missing.'
    if os.name!='nt':
        executable=shutil.which('espeak-ng')
        assert executable,'Install the espeak-ng package first.'
        print(json.dumps({'whisper':str(destination),'espeak':executable,'ready':True}),flush=True)
        return
    installer=TARGET/'espeak-ng.msi'
    if not installer.exists():
        print('Downloading the official eSpeak NG Windows package.',flush=True)
        request=Request('https://api.github.com/repos/espeak-ng/espeak-ng/releases/tags/1.52.0',headers={'User-Agent':'Machine-Vaidya-Local-Setup'})
        with urlopen(request,timeout=30) as response:release=json.load(response)
        asset=next(asset for asset in release['assets'] if asset['name']=='espeak-ng.msi')
        assert asset['browser_download_url'].startswith('https://github.com/espeak-ng/espeak-ng/releases/download/')
        urlretrieve(asset['browser_download_url'],installer)
        assert installer.stat().st_size==asset['size'],'Speech package is incomplete.'
    speech=TARGET/'espeak'
    executable=speech/'eSpeak NG'/'espeak-ng.exe'
    if not executable.is_file():
        subprocess.run(['msiexec.exe','/a',str(installer),'/qn','TARGETDIR='+str(speech)],check=True,timeout=120)
    assert executable.is_file(),'Offline voice extraction did not complete.'
    print(json.dumps({'whisper':str(destination),'espeak':str(executable),'ready':True}),flush=True)


if __name__=='__main__':setup()
