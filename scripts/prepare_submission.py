"""Prepare a separate, explicitly simulated workshop for a submission recording."""
import argparse
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.request
import wave

import numpy as np

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from backend.store import Store
from backend.domain import execute,add_pulse,stamp,uid
from backend.signals import analyze_wav
from backend.connections import read_config


def sample(changed=False):
    rate=16000;t=np.arange(30*rate)/rate
    pcm=.12*np.sin(2*np.pi*220*t)+.035*np.sin(2*np.pi*440*t)
    if changed:pcm+=.13*np.sin(2*np.pi*1800*t)
    output=io.BytesIO()
    with wave.open(output,'wb') as wav:
        wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(rate)
        wav.writeframes((pcm*32767).astype('<i2').tobytes())
    return output.getvalue()


def prepare(folder, *, hosted_showcase=False):
    folder=Path(folder).resolve();folder.mkdir(parents=True,exist_ok=True)
    database=folder/'workshop.sqlite3'
    if database.exists():raise ValueError('This demo already exists. Choose a new folder; existing recordings are never overwritten.')
    store=Store(database);owner={'id':'desktop','name':'Submission demonstrator','role':'owner'}
    normal,changed=sample(),sample(True)
    (folder/'normal.wav').write_bytes(normal);(folder/'changed.wav').write_bytes(changed)
    def command(kind,payload):return execute(store,{'id':uid(),'kind':kind,'payload':payload},owner)
    def pulse(machine,kind,abnormal=False):
        raw=changed if abnormal else normal;features=analyze_wav(raw)
        with store.transaction() as db:
            state=store.state(db);audio_id=uid()
            row=add_pulse(state,machine['id'],features,kind,'standard','upload',audio_id,device_id='desktop',captured_at=stamp())
            row['simulation']=True;store.put_audio(db,audio_id,raw);store.save(db,state)
    definitions=[('Loom 07','Powerloom','Weaving shed','attention'),('Loom 08','Powerloom','Weaving shed','learning'),('Flour mill 02','Flour mill','Processing floor','normal'),('Pump 01','Pump','Water station','approved'),('Workshop motor','Machine shop','Machine shop','verification')]
    machines={}
    for name,kind,location,phase in definitions:
        machine=command('machine.create',{'name':name,'type':kind,'location':location,'mode':'standard','service':'recent','secondHand':'no','symptoms':'no','window':'After this shift; confirm with mechanic'})['machine']
        machines[phase]=machine['id']
        for _ in range(1 if phase=='learning' else 3):pulse(machine,'baseline')
        if phase=='learning':continue
        for _ in range(3 if phase!='normal' else 2):pulse(machine,'monitor',phase!='normal')
        showcased_loom=hosted_showcase and phase=='attention'
        if phase in ['approved','verification'] or showcased_loom:
            incident=next(i for i in store.state()['incidents'] if i['machineId']==machine['id'])
            command('plan.draft',{'id':incident['id'],'window':'After this shift; confirm with mechanic','mechanic':'Owner to confirm availability','parts':'Inspect first; no parts ordered'})
            command('plan.decide',{'id':incident['id'],'decision':'approve'})
            if phase=='verification' or showcased_loom:
                command('repair.complete',{'id':incident['id'],'notes':'Simulated walkthrough: mounting inspected and tightened. A fresh normal check is still required.','faultCode':'unknown'})
    with store.transaction() as db:
        state=store.state(db);state['settings'].update(language='en',presentation='submission-demo')
        for machine in state['machines']:machine['simulation']=True
        for incident in state['incidents']:
            incident['simulation']=True
            if hosted_showcase and incident['machineId']==machines['attention']:
                plan=incident['plan']
                plan['source']='simulation'
                plan['advisories']={
                    'watch':'The simulated Loom 07 recordings show increased energy in the 1–2 kHz band at standard load.',
                    'planner':'Schedule an inspection after the current shift, then record a follow-up check at the same load.',
                }
                plan['advisory']=' '.join(plan['advisories'].values())
        store.save(db,state)
    report={'database':str(database),'folder':str(folder),'simulatedAudio':True,'machines':machines,'normalAudio':str(folder/'normal.wav'),'changedAudio':str(folder/'changed.wav')}
    (folder/'demo.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory',type=Path,default=ROOT/'data'/'submission-demo'/str(int(time.time())))
    parser.add_argument('--serve',action='store_true');parser.add_argument('--port',type=int,default=51874)
    args=parser.parse_args()
    if args.serve:
        try:
            with urllib.request.urlopen(f'http://localhost:{args.port}/api/workshop',timeout=2) as response:existing=json.load(response)
        except Exception:existing=None
        if existing:
            if existing.get('settings',{}).get('presentation')!='submission-demo':parser.error('That port belongs to another workshop. Choose a different --port.')
            print(f'Submission dashboard is already running: http://localhost:{args.port}/#overview')
            print('For a fresh rehearsal, choose another port, for example --port 51875.')
            sys.exit(0)
    report=prepare(args.directory);print(json.dumps(report),flush=True)
    if args.serve:
        # Copy provider fields only: production/storage settings must never redirect this demo to the real workshop.
        provider=read_config(ROOT/'.env');keys=['AI_PROVIDER','LYZR_API_KEY','LYZR_AGENT_ID','LYZR_USER_ID','LOCAL_TTS_PATH','LOCAL_ASR_PATH','LOCAL_ASR_ENGINE','LOCAL_MODEL','OLLAMA_BASE_URL']
        private=Path(report['folder'])/'provider.env'
        private.write_text('\n'.join(key+'='+provider[key] for key in keys if provider.get(key)),encoding='utf-8')
        env={**os.environ,'MV_ENV':'development','MV_STORAGE':'sqlite','MV_DATABASE':report['database'],'MV_CONFIG_FILE':str(private),'MV_DISABLE_MOBILE':'1'}
        print(f"Submission dashboard: http://localhost:{args.port}/#overview",flush=True)
        sys.exit(subprocess.call([sys.executable,str(ROOT/'server.py'),'--port',str(args.port)],cwd=ROOT,env=env))
