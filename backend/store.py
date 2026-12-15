import hashlib
import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path

TABLES=('machines','recordings','incidents','events','contacts','quotes','services')


class ClosingConnection(sqlite3.Connection):
    def __exit__(self,*args):
        try: return super().__exit__(*args)
        finally: self.close()


class Store:
    def __init__(self,path,remote_url=None,auth_token=None,max_bytes=None):
        self.path=Path(path); self.path.parent.mkdir(parents=True,exist_ok=True)
        self.max_bytes=max_bytes
        self.remote=None
        if remote_url:
            from .remote_db import RemoteDatabase
            self.remote=RemoteDatabase(self.path,remote_url,auth_token)
        with self.connect() as db:
            if not self.remote:db.execute('PRAGMA journal_mode=WAL')
            db.executescript('''
                CREATE TABLE IF NOT EXISTS metadata (id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,settings TEXT NOT NULL);
                INSERT OR IGNORE INTO metadata VALUES (1,0,'{"language":"en"}');
                CREATE TABLE IF NOT EXISTS machines (id TEXT PRIMARY KEY,body TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS recordings (id TEXT PRIMARY KEY,machine_id TEXT NOT NULL REFERENCES machines(id),mode TEXT NOT NULL,kind TEXT NOT NULL,created_at TEXT NOT NULL,body TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS recording_machine_mode ON recordings(machine_id,mode,kind,created_at);
                CREATE TABLE IF NOT EXISTS incidents (id TEXT PRIMARY KEY,machine_id TEXT NOT NULL REFERENCES machines(id),status TEXT NOT NULL,body TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS incident_machine_status ON incidents(machine_id,status);
                CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY,machine_id TEXT,created_at TEXT NOT NULL,body TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS event_machine_time ON events(machine_id,created_at);
                CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY,body TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS quotes (id TEXT PRIMARY KEY,body TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS services (id TEXT PRIMARY KEY,body TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS audio (id TEXT PRIMARY KEY,content BLOB NOT NULL,content_type TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS commands (id TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,result TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL,token_hash TEXT UNIQUE NOT NULL,created_at REAL NOT NULL,expires REAL NOT NULL,revoked INTEGER NOT NULL DEFAULT 0,last_seen REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS pair_codes (hash TEXT PRIMARY KEY,expires REAL NOT NULL,role TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS live_sessions (id TEXT PRIMARY KEY,machine_id TEXT NOT NULL,device_id TEXT NOT NULL,mode TEXT NOT NULL,status TEXT NOT NULL,created_at REAL NOT NULL,last_seen REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS connections (provider TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,body TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS speech_cache (cache_key TEXT PRIMARY KEY,audio_id TEXT NOT NULL REFERENCES audio(id));
                CREATE TABLE IF NOT EXISTS daily_checks (machine_id TEXT NOT NULL REFERENCES machines(id),mode TEXT NOT NULL,day TEXT NOT NULL,check_id TEXT NOT NULL,PRIMARY KEY(machine_id,mode,day,check_id));
                CREATE INDEX IF NOT EXISTS daily_check_day ON daily_checks(day);
                CREATE TRIGGER IF NOT EXISTS record_daily_check AFTER INSERT ON recordings
                WHEN NEW.kind='monitor' AND date(COALESCE(json_extract(NEW.body,'$.capturedAt'),NEW.created_at),'+330 minutes') IS NOT NULL
                BEGIN
                    INSERT OR IGNORE INTO daily_checks VALUES (NEW.machine_id,NEW.mode,date(COALESCE(json_extract(NEW.body,'$.capturedAt'),NEW.created_at),'+330 minutes'),COALESCE(NULLIF(json_extract(NEW.body,'$.sessionId'),''),NEW.id));
                END;
            ''')
            if 'quality_gap' not in {row['name'] for row in db.execute('PRAGMA table_info(live_sessions)')}:
                db.execute('ALTER TABLE live_sessions ADD COLUMN quality_gap TEXT')
            db.execute('CREATE TABLE IF NOT EXISTS app_schema (id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL)')
            version=db.execute('SELECT version FROM app_schema WHERE id=1').fetchone()
            if not version or version[0]<4:
                # Preserve completed checks when individual audio windows leave the bounded UI snapshot.
                db.execute("INSERT OR IGNORE INTO daily_checks SELECT machine_id,mode,date(COALESCE(json_extract(body,'$.capturedAt'),created_at),'+330 minutes'),COALESCE(NULLIF(json_extract(body,'$.sessionId'),''),id) FROM recordings WHERE kind='monitor' AND date(COALESCE(json_extract(body,'$.capturedAt'),created_at),'+330 minutes') IS NOT NULL")
            db.execute('INSERT INTO app_schema VALUES (1,4) ON CONFLICT(id) DO UPDATE SET version=excluded.version')
            if not self.remote:db.execute('PRAGMA user_version=4')

    def connect(self):
        if self.remote:return self.remote.connect()
        db=sqlite3.connect(self.path,timeout=15,factory=ClosingConnection)
        if self.max_bytes:
            page_size=db.execute('PRAGMA page_size').fetchone()[0]
            db.execute(f'PRAGMA max_page_count={self.max_bytes // page_size}')
        db.snapshot={};db.row_factory=sqlite3.Row;db.execute('PRAGMA foreign_keys=ON')
        return db

    @contextmanager
    def transaction(self):
        db=self.connect()
        try:
            db.execute('BEGIN IMMEDIATE'); yield db; db.commit()
        except Exception:
            db.rollback(); raise
        finally: db.close()

    def state(self,db=None,full=False):
        if db is None:
            with self.connect() as connection:
                if self.remote:connection.execute('BEGIN')
                return self.state(connection,full)
        if self.remote:
            counts=','.join(f'(SELECT COUNT(*) FROM {table}) AS total_{table}' for table in TABLES)
            meta=db.execute(f'SELECT metadata.*,{counts},(SELECT COALESCE(SUM(length(content)),0) FROM audio) AS audio_bytes FROM metadata WHERE id=1').fetchone()
            queries=[f"SELECT '{table}' AS collection,body,rowid AS position FROM ({self.rows_query(table,full)})" for table in TABLES]
            grouped={table:[] for table in TABLES}
            for row in db.execute('SELECT collection,body FROM ('+' UNION ALL '.join(queries)+') ORDER BY collection,position'):
                grouped[row['collection']].append(row['body'])
        else:meta=db.execute('SELECT * FROM metadata WHERE id=1').fetchone()
        state={'version':2,'revision':meta['revision'],'settings':json.loads(meta['settings']),'backend':'sqlite'}
        state['dailyChecks']=[{'machineId':row['machine_id'],'mode':row['mode'],'day':row['day'],'count':row['checks']} for row in db.execute("SELECT machine_id,mode,day,COUNT(*) AS checks FROM daily_checks WHERE day>=date('now','+330 minutes','-60 days') AND day<=date('now','+330 minutes') GROUP BY machine_id,mode,day ORDER BY day,machine_id,mode")]
        for table in TABLES:
            bodies=grouped[table] if self.remote else [row['body'] for row in db.execute(self.rows_query(table,full))]
            state[table]=[json.loads(body) for body in bodies]
            db.snapshot[table]={row['id']:body for row,body in zip(state[table],bodies)}
        state['totals']={table:meta['total_'+table] if self.remote else db.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0] for table in TABLES}
        used=meta['audio_bytes'] if self.remote else db.execute('SELECT COALESCE(SUM(length(content)),0) FROM audio').fetchone()[0]
        state['storage']={'audioBytes':used,'audioLimitBytes':int(__import__('os').environ.get('MV_AUDIO_LIMIT_MB','1024'))*1024*1024,'monitorHistoryPerProfile':120,'baselineSessionsPerProfile':300}
        from .cases import evaluation_counts
        state['evaluation']=evaluation_counts(state)
        return state

    def rows_query(self,table,full):
        if table=='recordings' and not full:
            return "SELECT body,rowid FROM (SELECT body,rowid,kind,ROW_NUMBER() OVER(PARTITION BY machine_id,mode,kind ORDER BY created_at DESC,rowid DESC) AS position FROM recordings) WHERE position<=CASE WHEN kind='baseline' THEN 300 ELSE 120 END ORDER BY rowid"
        if table=='events' and not full:return 'SELECT body,rowid FROM (SELECT body,rowid FROM events ORDER BY rowid DESC LIMIT 300) ORDER BY rowid'
        return f'SELECT body,rowid FROM {table} ORDER BY rowid'

    def save(self,db,state):
        for table in TABLES:
            for row in state[table]:
                body=json.dumps(row,ensure_ascii=False,allow_nan=False)
                if table in db.snapshot:
                    if db.snapshot[table].get(row['id'])==body:continue
                else:
                    current=db.execute(f'SELECT body FROM {table} WHERE id=?',(row['id'],)).fetchone()
                    if current and current['body']==body:continue
                if table=='recordings':
                    db.execute('INSERT INTO recordings VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',(row['id'],row['machineId'],row['mode'],row['kind'],row['createdAt'],body))
                elif table=='incidents':
                    db.execute('INSERT INTO incidents VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,body=excluded.body',(row['id'],row['machineId'],row['status'],body))
                elif table=='events':
                    db.execute('INSERT OR IGNORE INTO events VALUES (?,?,?,?)',(row['id'],row.get('machineId'),row['createdAt'],body))
                else: db.execute(f'INSERT INTO {table} VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',(row['id'],body))
        db.execute('UPDATE metadata SET revision=revision+1,settings=? WHERE id=1',(json.dumps(state['settings']),))

    def cached(self,db,command_id,fingerprint):
        row=db.execute('SELECT * FROM commands WHERE id=?',(command_id,)).fetchone()
        if row:
            if row['fingerprint']!=fingerprint: raise Conflict('This request ID was already used for different data.')
            return {**json.loads(row['result']),'state':self.state(db),'replayed':True}

    def remember(self,db,command_id,fingerprint,result):
        db.execute('INSERT INTO commands VALUES (?,?,?)',(command_id,fingerprint,json.dumps({key:value for key,value in result.items() if key!='state'})))

    def put_audio(self,db,audio_id,raw):
        used=db.execute('SELECT COALESCE(SUM(length(content)),0) FROM audio').fetchone()[0]
        limit=int(__import__('os').environ.get('MV_AUDIO_LIMIT_MB','1024'))*1024*1024
        if used+len(raw)>limit: raise Conflict('The workshop audio storage budget is full. Export a backup and ask the owner to increase MV_AUDIO_LIMIT_MB before recording more. No recordings were deleted.')
        db.execute('INSERT INTO audio VALUES (?,?,?)',(audio_id,raw,'audio/wav'))


class Conflict(ValueError): pass


def fingerprint(value):
    raw=value if isinstance(value,bytes) else json.dumps(value,sort_keys=True,allow_nan=False).encode()
    return hashlib.sha256(raw).hexdigest()
