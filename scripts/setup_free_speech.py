"""Fetch pinned multilingual CTranslate2 speech assets at build time, never runtime."""
import os
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
MODEL='Systran/faster-whisper-base'
REVISION='ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66'
FILES=['config.json','model.bin','tokenizer.json','vocabulary.txt']


def setup():
    os.environ.setdefault('HF_HUB_DISABLE_TELEMETRY','1')
    os.environ.setdefault('HF_HUB_DISABLE_XET','1')
    from huggingface_hub import snapshot_download
    destination=Path(os.environ.get('LOCAL_ASR_PATH',str(ROOT/'data/models/whisper-base-ct2')))
    snapshot_download(MODEL,revision=REVISION,local_dir=destination,allow_patterns=FILES)
    if not all((destination/name).is_file() and (destination/name).stat().st_size for name in FILES):
        raise RuntimeError('The offline speech model is incomplete.')
    print('Pinned multilingual Whisper base speech assets are ready.',flush=True)


if __name__=='__main__':setup()
