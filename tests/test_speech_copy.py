import unittest
from backend.speech import explanation

class SpeechConditionTests(unittest.TestCase):
    def test_spoken_next_step_matches_approved_and_repaired_stages(self):
        machine={'name':'Fan 1'}
        self.assertIn('plan is approved',explanation(machine,{'status':'approved'},'en'))
        pending=explanation(machine,{'status':'awaiting_verification'},'en')
        self.assertIn('not verified yet',pending)
        self.assertNotIn('Ask a mechanic',pending)

    def test_review_closure_does_not_claim_a_repair_and_verified_text_is_historical(self):
        machine={'name':'Fan 1'}
        self.assertIn('has not been verified',explanation(machine,{'status':'resolved','resolution':'owner_review'},'en'))
        verified=explanation(machine,{'status':'resolved','verificationId':'fresh-check'},'en')
        self.assertIn('check after the repair',verified)
        self.assertNotIn('currently healthy',verified)
