"""Merge a workshop archive without replacing existing machines or sessions."""
import hashlib
import io
import json
import math
from datetime import date
import wave
import zipfile

from .domain import MODES,TYPES,event,stamp,text
from .store import Conflict,TABLES,fingerprint


def import_archive(store,raw,actor,*,allow_simulated=True):
    if actor['role']!='owner':raise PermissionError('An owner must import workshop history.')
    archive_id='archive-'+hashlib.sha256(raw).hexdigest()
    digest=fingerprint({'actor':actor['id'],'archive':archive_id})
    try:
        archive=zipfile.ZipFile(io.BytesIO(raw))
        entries=archive.infolist()
        if len(entries)>1000 or sum(entry.file_size for entry in entries)>100*1024*1024:raise ValueError('Workshop archive is too large.')
        if len({entry.filename for entry in entries})!=len(entries):raise ValueError('Duplicate files in workshop archive.')
        document=json.loads(archive.read('workshop.json'))
        if document.get('format')!='machine-vaidya-transfer-v1':raise ValueError('Choose a Machine Vaidya workshop archive.')
        incoming=document['state']
        if not allow_simulated and incoming.get('settings',{}).get('presentation')=='submission-demo':
            raise ValueError('Import a real workshop archive. Simulated history is for local testing.')
        for table in TABLES:
            rows=incoming.get(table,[])
            if not isinstance(rows,list) or len(rows)>10000:raise ValueError('Invalid workshop history.')
            ids=[text(row,'id',1,100) for row in rows]
            if not allow_simulated and any(row.get('demo') or row.get('simulation') or row.get('source')=='synthetic' for row in rows):
                raise ValueError('Import a real workshop archive. Simulated history is for local testing.')
            if len(ids)!=len(set(ids)):raise ValueError('Duplicate history IDs in archive.')
        machines={m['id']:m for m in incoming.get('machines',[])}
        for machine in machines.values():
            text(machine,'name',1,80)
            if machine.get('type') not in TYPES or machine.get('mode') not in MODES:raise ValueError('Unsupported imported machine type or load.')
        audio_ids=set()
        for table in ['recordings','incidents','events','quotes','services']:
            for row in incoming.get(table,[]):
                if (table!='events' or row.get('machineId') is not None) and row.get('machineId') not in machines:raise ValueError('Imported history references an unknown machine.')
                if table=='recordings':
                    features=row.get('features',{});vector=features.get('vector',[])
                    if row.get('mode') not in MODES or row.get('kind') not in ['baseline','monitor'] or len(vector)!=8 or not all(isinstance(v,(int,float)) and math.isfinite(v) for v in vector):raise ValueError('Invalid imported recording.')
                    json.dumps(features,allow_nan=False)
                if row.get('audioId'):audio_ids.add(text(row,'audioId',1,100))
        # Only named members are read; archive paths are never extracted to disk.
        for audio_id in audio_ids:
            blob=archive.read('audio/'+audio_id+'.wav')
            if len(blob)>20*1024*1024:raise ValueError('Imported audio exceeds 20 MB.')
            with wave.open(io.BytesIO(blob),'rb') as wav:
                if wav.getnchannels()!=1 or wav.getsampwidth()!=2 or not 8000<=wav.getframerate()<=192000:raise ValueError('Unsupported imported WAV format.')
    except (zipfile.BadZipFile,KeyError,TypeError,AttributeError,json.JSONDecodeError,wave.Error,EOFError,UnicodeDecodeError):
        raise ValueError('Choose a valid workshop archive including its original WAV recordings.') from None
    with store.transaction() as db:
        cached=store.cached(db,archive_id,digest)
        if cached:return cached
        state=store.state(db)
        for table in TABLES:
            for row in incoming.get(table,[]):
                if db.execute(f'SELECT 1 FROM {table} WHERE id=?',(row['id'],)).fetchone():raise Conflict('This archive contains history already in the workshop. Existing records were kept.')
        for audio_id in audio_ids:
            if db.execute('SELECT 1 FROM audio WHERE id=?',(audio_id,)).fetchone():raise Conflict('Imported audio already exists. Existing recordings were kept.')
            store.put_audio(db,audio_id,archive.read('audio/'+audio_id+'.wav'))
        imported_at=stamp()
        for table in TABLES:
            for row in incoming.get(table,[]):state[table].append({**row,'importedAt':imported_at})
        event(state,None,'Workshop history imported','Machines and original recordings added without replacing existing history.')
        store.save(db,state)
        for row in incoming.get('dailyChecks',[]):
            if row.get('machineId') not in machines or row.get('mode') not in MODES:raise ValueError('Invalid imported daily check.')
            count=row.get('count',0)
            if isinstance(count,bool) or not isinstance(count,int) or not 0<=count<=1000:raise ValueError('Invalid imported daily check count.')
            date.fromisoformat(row['day'])
            existing=db.execute('SELECT COUNT(*) FROM daily_checks WHERE machine_id=? AND mode=? AND day=?',(row['machineId'],row['mode'],row['day'])).fetchone()[0]
            for index in range(max(0,count-existing)):db.execute('INSERT OR IGNORE INTO daily_checks VALUES (?,?,?,?)',(row['machineId'],row['mode'],row['day'],f'import-{archive_id}-{index}'))
        result={'importedMachines':len(machines),'importedRecordings':len(incoming.get('recordings',[])),'state':{**store.state(db),'access':actor}}
        store.remember(db,archive_id,digest,result)
        return result
