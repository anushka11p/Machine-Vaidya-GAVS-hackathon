"""Export workshop history and original WAV files, excluding access credentials."""
import argparse
import json
from pathlib import Path
import sys
import zipfile

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from backend.store import Store,TABLES


def export_archive(store,output):
    with store.connect() as db:
        db.execute('BEGIN')
        state=store.state(db,full=True)
        history={key:state[key] for key in [*TABLES,'dailyChecks']}
        audio_ids={row['audioId'] for table in ['recordings','events'] for row in state[table] if row.get('audioId')}
        with zipfile.ZipFile(output,'w',compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr('workshop.json',json.dumps({'format':'machine-vaidya-transfer-v1','state':history},ensure_ascii=False,allow_nan=False))
            for audio_id in sorted(audio_ids):
                row=db.execute('SELECT content FROM audio WHERE id=?',(audio_id,)).fetchone()
                if not row:raise ValueError('An original recording is missing; archive was not completed.')
                archive.writestr('audio/'+audio_id+'.wav',row['content'])
    return {'machines':len(state['machines']),'recordings':len(state['recordings']),'audioFiles':len(audio_ids)}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    if not args.database.is_file():parser.error('Workshop database does not exist.')
    if args.output.exists():parser.error('Choose a new output file; existing archives are never overwritten.')
    args.output.parent.mkdir(parents=True,exist_ok=True)
    print(json.dumps(export_archive(Store(args.database),args.output)),flush=True)
