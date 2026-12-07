import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

try:
    from backend.local_ai import runtime_status,generate_advice,LocalModelError
except ImportError:
    runtime_status=generate_advice=LocalModelError=None


class LocalAITests(unittest.TestCase):
    def setUp(self):self.assertIsNotNone(runtime_status,'Local inference must replace the cloud agent workflow')

    def test_remote_runtime_and_cloud_models_are_rejected_without_request(self):
        for config in [{'OLLAMA_BASE_URL':'https://example.com','LOCAL_MODEL':'hermes3:8b'},{'OLLAMA_BASE_URL':'http://127.0.0.1:11434','LOCAL_MODEL':'gpt-oss:cloud'}]:
            with patch('backend.local_ai.urlopen') as upstream:
                result=runtime_status(config)
            self.assertFalse(result['ready']);upstream.assert_not_called()

    def test_model_is_verified_as_locally_installed(self):
        with patch('backend.local_ai.urlopen',return_value=io.BytesIO(b'{"models":[{"name":"hermes3:8b","size":4661227243}]}')) as upstream:
            result=runtime_status({'LOCAL_MODEL':'hermes3:8b'})
        self.assertTrue(result['ready']);self.assertEqual(result['execution'],'local');self.assertTrue(upstream.call_args.args[0].full_url.startswith('http://127.0.0.1:11434/'))

    def test_generation_is_structured_and_does_not_offer_tools_or_change_measurements(self):
        facts={'machine':{'name':'Fan','mode':'low'},'evidence':{'score':7,'band':'1–2k Hz'},'quotes':[{'id':'real-quote','part':'Inspection'}]}
        advice={'watch':'A measured change needs inspection.','planner':'Use the owner’s confirmed idle window.','parts':'Confirm specifications before buying.','manager':'Owner approval is required.','checks':['check_position','check_load','consult_mechanic'],'quote_ids':['real-quote'],'approval_required':True}
        def upstream(request,timeout):
            if request.full_url.endswith('/api/tags'):return io.BytesIO(b'{"models":[{"name":"hermes3:8b"}]}')
            body=json.loads(request.data);self.assertFalse(body['stream']);self.assertNotIn('tools',body);self.assertIn('format',body)
            return io.BytesIO(json.dumps({'done':True,'model':'hermes3:8b','message':{'content':json.dumps(advice)},'eval_count':42}).encode())
        before=json.dumps(facts,sort_keys=True)
        with patch('backend.local_ai.urlopen',side_effect=upstream):result=generate_advice(facts,'en',{'LOCAL_MODEL':'hermes3:8b'})
        self.assertEqual(result['source'],'local_model');self.assertEqual(result['model'],'hermes3:8b');self.assertEqual(json.dumps(facts,sort_keys=True),before)
        self.assertEqual(result['advisories']['watch'],advice['watch'])

    def test_hallucinated_quote_ids_and_approval_bypass_are_rejected(self):
        base={'watch':'Change recorded.','planner':'Inspect later.','parts':'Ask a mechanic.','manager':'Review first.','checks':['consult_mechanic'],'quote_ids':[],'approval_required':True}
        for change in [{'quote_ids':['invented']},{'approval_required':False},{'score':0}]:
            def upstream(request,timeout):
                if request.full_url.endswith('/api/tags'):return io.BytesIO(b'{"models":[{"name":"hermes3:8b"}]}')
                return io.BytesIO(json.dumps({'done':True,'message':{'content':json.dumps({**base,**change})}}).encode())
            with patch('backend.local_ai.urlopen',side_effect=upstream):
                with self.assertRaises(LocalModelError):generate_advice({'quotes':[]},'en',{'LOCAL_MODEL':'hermes3:8b'})

    def test_busy_model_rejects_immediately_and_does_not_wait_for_gpu(self):
        import backend.local_ai as ai
        ai.INFERENCE_LOCK.acquire()
        try:
            with patch('backend.local_ai.runtime_status',return_value={'ready':True}),patch('backend.local_ai.local_json') as inference:
                with self.assertRaisesRegex(LocalModelError,'busy'):generate_advice({'quotes':[]},'en',{})
                inference.assert_not_called()
        finally:ai.INFERENCE_LOCK.release()

    def test_redirects_and_system_proxies_cannot_send_workshop_facts_remotely(self):
        from backend.local_ai import NoRedirect,urlopen
        from urllib.request import Request,ProxyHandler
        with self.assertRaises(LocalModelError):NoRedirect().redirect_request(Request('http://127.0.0.1:11434'),None,302,'Redirect',{},'https://example.com')
        self.assertFalse(any(isinstance(handler,ProxyHandler) and handler.proxies for handler in urlopen.__self__.handlers))

    def test_real_api_saves_local_proposal_once_without_approval_and_rejects_changed_context(self):
        import test_product as product
        from backend.api import create_app
        result={'source':'local_model','model':'test-local','execution':'local','language':'en','advisories':{'watch':'Inspect the measured change.','planner':'Confirm a window.','parts':'Confirm specifications.','manager':'Owner approval required.'},'checks':['consult_mechanic'],'quoteIds':[],'approvalRequired':True,'seconds':1}
        with tempfile.TemporaryDirectory() as folder:
            app=create_app(Path(folder)/'advice.sqlite3',config_path=Path(folder)/'.env')
            with product.TestClient(app,base_url='http://localhost',client=('127.0.0.1',1234)) as client:
                client.get('/api/workshop')
                def command(kind,payload):return client.post('/api/commands',json={'id':__import__('uuid').uuid4().hex,'kind':kind,'payload':payload})
                machine=command('machine.create',{'name':'Motor','type':'Fan','mode':'standard'}).json()['machine']
                for n in range(6):response=client.post('/api/machines/'+machine['id']+'/pulses',content=product.audio(220 if n<3 else 1800),headers={'X-Command-Id':str(n),'X-Pulse-Kind':'baseline' if n<3 else 'monitor','X-Profile':'standard','X-Normal-Confirmed':'true'})
                incident=response.json()['state']['incidents'][0];url='/api/incidents/'+incident['id']+'/advice'
                with patch('backend.local_ai.generate_advice',return_value=result) as inference:
                    first=client.post(url,json={'language':'en'});again=client.post(url,json={'language':'en'})
                self.assertEqual(first.status_code,200,first.text);self.assertEqual(inference.call_count,1);self.assertTrue(again.json()['cached'])
                self.assertEqual(first.json()['state']['incidents'][0]['status'],'draft');self.assertEqual(first.json()['state']['incidents'][0]['evidence'],incident['evidence'])
                self.assertEqual(client.get('/api/workshop').json()['services'],[])
                def changed(*args):
                    self.assertEqual(command('plan.decide',{'id':incident['id'],'decision':'approve'}).status_code,200)
                    return result
                with patch('backend.local_ai.generate_advice',side_effect=changed):response=client.post(url,json={'language':'hi'})
                self.assertEqual(response.status_code,409,response.text)


if __name__=='__main__':unittest.main()
