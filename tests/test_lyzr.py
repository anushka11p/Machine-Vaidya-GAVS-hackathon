import io
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from backend.lyzr import generate_advice,verify_connection,LyzrError


class LyzrTests(unittest.TestCase):
    config={'LYZR_API_KEY':'private-test-key','LYZR_AGENT_ID':'test-agent','LYZR_USER_ID':'test-owner'}
    facts={'machine':{'name':'Test motor'},'evidence':{'score':7,'band':'1–2k Hz'},'quotes':[]}
    advice={'watch':'Sound changed; inspect it.','planner':'Confirm the inspection window.','parts':'Confirm specifications after inspection.','manager':'Owner approval is required.','checks':['consult_mechanic'],'quote_ids':[],'approval_required':True}

    def test_fixed_endpoint_auth_and_unique_sessions_use_canonical_facts(self):
        seen=[]
        def upstream(request,timeout):
            seen.append(request)
            return io.BytesIO(json.dumps({'response':json.dumps(self.advice)}).encode())
        with patch('backend.lyzr.urlopen',side_effect=upstream):
            for _ in range(2):result=generate_advice(self.facts,'en',self.config)
        self.assertEqual(result['source'],'lyzr');self.assertTrue(result['approvalRequired'])
        self.assertEqual(seen[0].full_url,'https://agent-prod.studio.lyzr.ai/v3/inference/chat/')
        self.assertEqual(seen[0].get_header('X-api-key'),'private-test-key')
        bodies=[json.loads(request.data) for request in seen]
        self.assertNotEqual(bodies[0]['session_id'],bodies[1]['session_id'])
        self.assertIn('Test motor',bodies[0]['message']);self.assertNotIn('audio',bodies[0])

    def test_missing_credentials_never_call_provider(self):
        with patch('backend.lyzr.urlopen') as upstream:
            with self.assertRaises(LyzrError):generate_advice(self.facts,'en',{})
        upstream.assert_not_called()

    def test_bad_api_key_has_actionable_sanitized_error(self):
        error=HTTPError('https://agent-prod.studio.lyzr.ai',403,'Forbidden',{},io.BytesIO(b'{"detail":"Invalid API key: private-test-key"}'))
        with patch('backend.lyzr.urlopen',side_effect=error):result=verify_connection(self.config)
        self.assertEqual(result['status'],'failed');self.assertIn('API key',result['message']);self.assertNotIn('private-test-key',json.dumps(result))

    def test_malformed_response_and_invented_quotes_cannot_be_saved(self):
        for response in ['Done; I booked the mechanic.','```json```',json.dumps({**self.advice,'quote_ids':['invented']}),json.dumps({**self.advice,'approval_required':False})]:
            with patch('backend.lyzr.urlopen',return_value=io.BytesIO(json.dumps({'response':response}).encode())):
                with self.assertRaises(LyzrError):generate_advice(self.facts,'en',self.config)

    def test_connection_check_is_read_only(self):
        with patch('backend.lyzr.urlopen',return_value=io.BytesIO(b'{"id":"test-agent"}')) as upstream:result=verify_connection(self.config)
        self.assertEqual(result['status'],'verified');self.assertEqual(upstream.call_args.args[0].get_method(),'GET')
