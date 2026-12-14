import tempfile
import unittest
from pathlib import Path
from scripts.prepare_submission import prepare
from backend.store import Store


class SubmissionTests(unittest.TestCase):
    def test_demo_has_real_analyzed_audio_clear_provenance_and_reviewable_stages(self):
        with tempfile.TemporaryDirectory() as folder:
            report=prepare(folder);store=Store(report['database']);state=store.state()
            self.assertEqual(state['settings']['presentation'],'submission-demo')
            self.assertEqual(len(state['machines']),5)
            self.assertTrue(all(m['simulation'] for m in state['machines']))
            self.assertTrue(all(r['simulation'] and r['analysisSource']=='server' for r in state['recordings']))
            self.assertEqual({i['status'] for i in state['incidents']},{'detected','approved','awaiting_verification'})
            self.assertTrue(all(not i['diagnosis']['confirmedFault'] for i in state['incidents']))
            with store.connect() as db:
                self.assertEqual(db.execute('select count(*) from audio').fetchone()[0],len(state['recordings']))
                self.assertTrue(db.execute('select content from audio limit 1').fetchone()[0].startswith(b'RIFF'))
            original=Path(report['database']).read_bytes()
            with self.assertRaises(ValueError):prepare(folder)
            self.assertEqual(Path(report['database']).read_bytes(),original)
