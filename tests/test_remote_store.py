"""Run product contracts against libSQL's actual SQL engine, without a cloud account.

The sync transport is stubbed here; cloud durability is a separate deployment gate.
"""
import importlib.util
import os
from unittest.mock import patch
import unittest
import test_product as product

AVAILABLE=importlib.util.find_spec('libsql') is not None

@unittest.skipUnless(AVAILABLE,'libsql is installed in the free deployment image')
class LibsqlProductTests(product.ProductTests):
    def setUp(self):
        import libsql
        original=libsql.connect
        self.local_path=None
        class LocalReplica:
            def __init__(self,path):self.connection=original(path,_check_same_thread=False)
            def sync(self):pass
            def __getattr__(self,name):return getattr(self.connection,name)
        def connect(database,**kwargs):
            return LocalReplica(self.local_path or str(self.db))
        self.driver_patch=patch.object(libsql,'connect',connect)
        self.driver_patch.start();self.addCleanup(self.driver_patch.stop)
        self.config_patch=patch.dict(os.environ,{'MV_STORAGE':'libsql','TURSO_DATABASE_URL':'libsql://contract.turso.io','TURSO_AUTH_TOKEN':'contract-only'})
        self.config_patch.start();self.addCleanup(self.config_patch.stop)
        super().setUp()

    def test_remote_transaction_rolls_back_and_named_rows_preserve_blob_values(self):
        store=self.app.state.store
        with self.assertRaisesRegex(ValueError,'cancel transaction'):
            with store.transaction() as db:
                db.execute('INSERT INTO audio VALUES (?,?,?)',('rollback',b'unchanged-original','audio/wav'))
                raise ValueError('cancel transaction')
        with store.connect() as db:
            self.assertIsNone(db.execute('SELECT * FROM audio WHERE id=?',('rollback',)).fetchone())
            db.execute('INSERT INTO audio VALUES (?,?,?)',('original',b'original-wav','audio/wav'))
        with store.connect() as db:
            row=db.execute('SELECT * FROM audio WHERE id=?',('original',)).fetchone()
            self.assertEqual(row[1],b'original-wav');self.assertEqual(dict(row)['content'],b'original-wav')

    def test_storage_errors_do_not_expose_credentials(self):
        import libsql
        store=self.app.state.store
        with patch.object(store.remote.driver,'connect',side_effect=libsql.Error('private-database-token')):
            response=self.client.get('/api/ready')
        self.assertEqual(response.status_code,503)
        self.assertNotIn('private-database-token',response.text)

    def test_remote_connections_do_not_survive_into_another_request(self):
        remote=self.app.state.store.remote
        with patch.object(remote.driver,'connect',wraps=remote.driver.connect) as connect:
            for _ in range(2):
                with remote.connect() as db:self.assertEqual(db.execute('SELECT 1').fetchone()[0],1)
                self.assertIsNone(remote.db)
            self.assertEqual(connect.call_count,2)

    def test_busy_storage_returns_retryable_error_without_blocking_liveness(self):
        from unittest.mock import Mock
        lock=Mock();lock.acquire.return_value=False
        with patch.object(self.app.state.store.remote,'lock',lock):
            self.assertEqual(self.client.get('/api/ready').status_code,503)
            self.assertEqual(self.client.get('/api/health').status_code,200)
        lock.acquire.assert_called_once_with(timeout=3);lock.release.assert_not_called()
