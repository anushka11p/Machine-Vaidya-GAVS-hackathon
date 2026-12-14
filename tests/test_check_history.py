import json
import tempfile
import unittest
from datetime import datetime,timezone,timedelta
from pathlib import Path
from backend.store import Store


class CheckHistoryTests(unittest.TestCase):
    def test_check_totals_survive_the_monitor_snapshot_limit_and_schema_upgrade(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'workshop.sqlite3';store=Store(path)
            today=datetime.now(timezone.utc).replace(hour=8,minute=0,second=0,microsecond=0)
            with store.connect() as db:
                db.execute('INSERT INTO machines VALUES (?,?)',('m',json.dumps({'id':'m','mode':'standard'})))
                for index in range(130):
                    captured=(today-timedelta(days=1) if index<2 else today).isoformat()
                    row={'id':str(index),'machineId':'m','mode':'standard','kind':'monitor','createdAt':captured,'capturedAt':captured,'sessionId':None if index<2 else 'one-live-session'}
                    db.execute('INSERT INTO recordings VALUES (?,?,?,?,?,?)',(row['id'],'m','standard','monitor',captured,json.dumps(row)))
            state=store.state();self.assertEqual(len(state['recordings']),120)
            totals={row['day']:row['count'] for row in state.get('dailyChecks',[])}
            self.assertEqual(totals,{(today-timedelta(days=1)).date().isoformat():2,today.date().isoformat():1})
            with store.connect() as db:
                db.execute('DROP TRIGGER record_daily_check');db.execute('DROP TABLE daily_checks');db.execute('UPDATE app_schema SET version=3')
            migrated=Store(path).state()
            self.assertEqual(migrated['dailyChecks'],state['dailyChecks'])
            self.assertEqual(Store(path).state()['dailyChecks'],state['dailyChecks'],'Restart must not duplicate checks')
