import os,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from backend.api import create_app

class StorageConfigurationTests(unittest.TestCase):
    def test_unknown_storage_cannot_silently_fall_back_to_ephemeral_sqlite(self):
        with tempfile.TemporaryDirectory() as folder,patch.dict(os.environ,{'MV_STORAGE':'misspelled-driver'}):
            with self.assertRaisesRegex(ValueError,'MV_STORAGE'):
                create_app(Path(folder)/'workshop.sqlite3',config_path=Path(folder)/'missing.env')

    def test_remote_storage_requires_url_before_startup(self):
        with tempfile.TemporaryDirectory() as folder,patch.dict(os.environ,{'MV_STORAGE':'libsql','TURSO_DATABASE_URL':''}):
            with self.assertRaisesRegex(ValueError,'TURSO_DATABASE_URL'):
                create_app(Path(folder)/'workshop.sqlite3',config_path=Path(folder)/'missing.env')
