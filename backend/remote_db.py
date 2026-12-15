"""SQLite-compatible Turso connection; writes commit on the remote primary."""
import threading
from urllib.parse import urlsplit


class StorageUnavailable(Exception):
    pass


class Row:
    def __init__(self,columns,values):self.columns=columns;self.values=values
    def keys(self):return self.columns
    def __getitem__(self,key):return self.values[self.columns.index(key) if isinstance(key,str) else key]
    def __iter__(self):return iter(self.values)
    def __len__(self):return len(self.values)


class Cursor:
    def __init__(self,cursor,connection):self.cursor=cursor;self.connection=connection
    def row(self,value):return None if value is None else Row([column[0] for column in self.cursor.description],value)
    def fetch(self,method):
        try:return getattr(self.cursor,method)()
        except self.connection.owner.errors:
            self.connection.failed=True
            raise StorageUnavailable('Workshop storage is temporarily unavailable. Keep the recording and retry when connected.') from None
    def fetchone(self):return self.row(self.fetch('fetchone'))
    def fetchall(self):return [self.row(row) for row in self.fetch('fetchall')]
    def __iter__(self):
        while True:
            row=self.fetchone()
            if row is None:return
            yield row


class Connection:
    def __init__(self,owner):self.owner=owner;self.closed=False;self.failed=False;self.snapshot={}
    def call(self,method,*args):
        try:return getattr(self.owner.db,method)(*args)
        except self.owner.errors:
            self.failed=True
            raise StorageUnavailable('Workshop storage is temporarily unavailable. Keep the recording and retry when connected.') from None
    def execute(self,sql,args=()):return Cursor(self.call('execute',sql,args),self)
    def executescript(self,sql):return self.call('executescript',sql)
    def commit(self):return self.call('commit')
    def rollback(self):return self.call('rollback')
    def close(self):
        if not self.closed:
            self.closed=True
            # A remote stream must not survive into another request/worker.
            if self.owner.db is not None:
                try:self.owner.db.close()
                except self.owner.errors:pass
                self.owner.db=None
            self.owner.lock.release()
    def __enter__(self):return self
    def __exit__(self,kind,error,traceback):
        try:self.rollback() if kind else self.commit()
        finally:self.close()


class RemoteDatabase:
    def __init__(self,path,url,token):
        parsed=urlsplit(url)
        if parsed.scheme not in ['libsql','https'] or not parsed.hostname or not parsed.hostname.endswith(('.turso.io','.turso.tech')) or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ['','/']:
            raise ValueError('Use the HTTPS/libSQL database URL supplied by Turso.')
        if not token:raise ValueError('Set TURSO_AUTH_TOKEN for durable free hosting.')
        import libsql
        self.driver=libsql;self.errors=(libsql.Error,RuntimeError,OSError)
        self.path=str(path);self.url=url;self.token=token;self.db=None;self.lock=threading.RLock()

    def connect(self):
        if not self.lock.acquire(timeout=3):
            raise StorageUnavailable('Workshop storage is busy. Keep the recording and retry shortly.')
        try:
            if self.db is None:
                self.db=self.driver.connect(self.url,auth_token=self.token,_check_same_thread=False,timeout=15)
            self.db.execute('PRAGMA foreign_keys=ON')
            return Connection(self)
        except self.errors:
            if self.db is not None:
                try:self.db.close()
                except self.errors:pass
                self.db=None
            self.lock.release()
            raise StorageUnavailable('Workshop storage could not connect. Check the database configuration and retry.') from None
