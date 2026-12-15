import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from backend.api import JUDGE_PASSWORD, create_app
from test_product import TestClient


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.folder=tempfile.TemporaryDirectory();self.db=Path(self.folder.name)/'hosted.sqlite3'
        self.env=patch.dict('os.environ',{'MV_ENV':'production','MV_PUBLIC_URL':'https://factory.example','MV_OWNER_PASSWORD':'a-test-owner-password-with-32-characters'})
        self.env.start();self.app=create_app(self.db,config_path=Path(self.folder.name)/'.env')
        self.client=TestClient(self.app,base_url='https://factory.example',client=('203.0.113.8',1234))
    def tearDown(self):self.client.close();self.env.stop();self.folder.cleanup()
    def login(self):return self.client.post('/api/login',json={'password':'a-test-owner-password-with-32-characters'})

    def test_hosted_workshop_requires_owner_signin_and_rejects_unknown_hosts(self):
        self.assertEqual(self.client.get('/api/workshop').status_code,401)
        self.assertEqual(self.client.get('/api/health').status_code,200)
        other=TestClient(self.app,base_url='https://unrecognized.example',client=('203.0.113.9',1234))
        self.assertEqual(other.get('/api/health').status_code,403);other.close()
        loopback=TestClient(self.app,base_url='http://localhost',client=('127.0.0.1',1234))
        self.assertEqual(loopback.get('/api/workshop').status_code,401);loopback.close()

    def test_owner_signin_sets_secure_session_and_survives_server_restart(self):
        response=self.login();self.assertEqual(response.status_code,200,response.text)
        self.assertIn('Secure',response.headers['set-cookie']);self.assertIn('HttpOnly',response.headers['set-cookie'])
        self.assertEqual(self.client.get('/api/workshop').json()['access']['role'],'owner')
        other=TestClient(create_app(self.db,config_path=Path(self.folder.name)/'.env'),base_url='https://factory.example',client=('203.0.113.8',1234));other.cookies.update(self.client.cookies)
        self.assertEqual(other.get('/api/workshop').status_code,200);other.close()
        with self.app.state.store.connect() as db:stored=' '.join(str(tuple(row)) for row in db.execute('SELECT * FROM devices'))
        self.assertNotIn('a-test-owner-password',stored);self.assertNotIn(self.client.cookies.get('mv_device'),stored)

    def test_bad_password_and_cross_origin_signin_do_not_authorize(self):
        self.assertEqual(self.client.post('/api/login',json={'password':'wrong'}).status_code,401)
        self.assertEqual(self.client.post('/api/login',json={'password':'a-test-owner-password-with-32-characters'},headers={'Origin':'https://other.example'}).status_code,403)
        self.assertEqual(self.client.get('/api/workshop').status_code,401)

    def test_production_requires_https_and_nontrivial_owner_password(self):
        for override in [{'MV_PUBLIC_URL':'http://factory.example'},{'MV_OWNER_PASSWORD':'short'}]:
            with patch.dict('os.environ',override):
                with self.assertRaises(ValueError):create_app(Path(self.folder.name)/'bad.sqlite3',config_path=Path(self.folder.name)/'.env')

    def test_pairing_and_revocation_work_for_hosted_owner(self):
        self.assertEqual(self.login().status_code,200)
        result=self.client.post('/api/commands',json={'id':'pair','kind':'device.pair','payload':{'role':'operator'}});self.assertEqual(result.status_code,200,result.text)
        phone=TestClient(self.app,base_url='https://factory.example',client=('203.0.113.10',1234))
        paired=phone.post('/api/pair',json={'code':result.json()['pairing']['code'],'name':'Hosted phone'});self.assertEqual(paired.status_code,200,paired.text)
        self.assertEqual(phone.get('/api/workshop').json()['access']['role'],'operator')
        revoked=self.client.post('/api/commands',json={'id':'revoke','kind':'device.revoke','payload':{'id':paired.json()['device']['id']}});self.assertEqual(revoked.status_code,200,revoked.text)
        self.assertEqual(phone.get('/api/workshop').status_code,401);phone.close()

    def test_logout_revokes_copied_session_and_allows_new_login(self):
        self.assertEqual(self.login().status_code,200)
        copied=TestClient(self.app,base_url='https://factory.example',client=('203.0.113.9',1234));copied.cookies.update(self.client.cookies)
        self.assertEqual(self.client.post('/api/logout').status_code,200)
        self.assertEqual(self.client.get('/api/workshop').status_code,401)
        self.assertEqual(copied.get('/api/workshop').status_code,401)
        self.assertEqual(self.client.post('/api/local-login').status_code,403)
        self.assertEqual(self.login().status_code,200)
        self.assertEqual(self.client.get('/api/workshop').status_code,200);copied.close()


    def test_hosted_workshop_has_no_public_demo_or_public_dashboard(self):
        response=self.client.get('/')
        self.assertEqual(response.status_code,200)
        self.assertIn('data-hosted',response.text)
        for route in ['/demo/api/workshop','/api/overview']:
            self.assertEqual(self.client.get(route).status_code,404)
        self.assertEqual(self.client.get('/api/workshop').status_code,401)
        self.assertEqual(self.login().status_code,200)
        result=self.client.post('/api/commands',json={'id':'real','kind':'machine.create','payload':{
            'name':'Workshop loom','type':'Powerloom','mode':'standard'}})
        self.assertEqual(result.status_code,200,result.text)
        state=self.client.get('/api/workshop').json()
        self.assertEqual([m['name'] for m in state['machines']],['Workshop loom'])
        self.assertNotIn('presentation',state['settings'])

    def test_judge_login_can_only_read_anonymized_workshop_status(self):
        self.assertEqual(self.login().status_code,200)
        self.client.post('/api/commands',json={'id':'machine','kind':'machine.create','payload':{
            'name':'Private production loom','location':'Private address','type':'Powerloom','mode':'standard'}})
        with TestClient(self.app,base_url='https://factory.example',client=('203.0.113.13',1234)) as judge:
            self.assertIn(JUDGE_PASSWORD,judge.get('/').text)
            self.assertNotIn('a-test-owner-password',judge.get('/').text)
            self.assertEqual(judge.get('/api/workshop').status_code,401)
            response=judge.post('/api/login',json={'password':JUDGE_PASSWORD})
            self.assertEqual(response.status_code,200,response.text)
            self.assertEqual(response.json()['device']['role'],'viewer')
            self.assertNotIn('mv_device',judge.cookies)
            response=judge.get('/api/workshop')
            self.assertEqual(response.json()['machines'][0]['name'],'Machine 1')
            self.assertNotIn('Private',response.text)
            for path in ['/api/devices','/api/export','/api/status','/api/audio/unknown','/api/events']:
                self.assertEqual(judge.get(path).status_code,401,path)
            self.assertEqual(judge.post('/api/commands',json={'id':'try','kind':'device.pair','payload':{}}).status_code,401)
            self.assertEqual(judge.post('/api/logout').status_code,200)
            self.assertEqual(judge.get('/api/workshop').status_code,401)
        self.assertEqual(self.client.get('/api/workshop').json()['machines'][0]['name'],'Private production loom')

    def test_pair_roles_expiry_single_use_and_generation_permissions(self):
        guest=TestClient(self.app,base_url='https://factory.example',client=('203.0.113.12',1234))
        operator=TestClient(self.app,base_url='https://factory.example',client=('203.0.113.13',1234))
        paired_owner=TestClient(self.app,base_url='https://factory.example',client=('203.0.113.14',1234))
        clients=[guest,operator,paired_owner]
        def command(client, command_id, kind, payload):
            return client.post('/api/commands',json={'id':command_id,'kind':kind,'payload':payload})
        def redeem(client,code):
            return client.post('/api/pair',json={'code':code,'name':'Fixture phone'})
        try:
            self.assertEqual(command(guest,'guest-pair','device.pair',{'role':'operator'}).status_code,401)
            self.assertEqual(self.login().status_code,200)
            start=time.time()
            with patch('backend.domain.time.time',return_value=start), patch('backend.domain.secrets.randbelow',side_effect=[10012,12345,23456]):
                created=[command(self.client,'issue-'+tag,'device.pair',{'role':role})
                         for tag,role in [('operator','operator'),('owner','owner'),('expire','operator')]]
            self.assertEqual([r.status_code for r in created],[200,200,200])
            op,owner,expired=[r.json()['pairing'] for r in created]
            self.assertEqual(len({row['code'] for row in (op,owner,expired)}),3)
            self.assertTrue(op['code'].startswith('0'))
            self.assertEqual(expired['expiresAt']-start,300)
            with patch('backend.api.time.time',return_value=start+299):
                self.assertEqual(redeem(operator,op['code']).status_code,200)
                self.assertEqual(redeem(guest,op['code']).status_code,401)
                self.assertEqual(redeem(paired_owner,owner['code']).status_code,200)
            with patch('backend.api.time.time',return_value=start+300):
                self.assertEqual(redeem(guest,expired['code']).status_code,401)
            self.assertEqual(operator.get('/api/workshop').json()['access']['role'],'operator')
            self.assertEqual(paired_owner.get('/api/workshop').json()['access']['role'],'owner')
            self.assertEqual(command(operator,'operator-pair','device.pair',{'role':'owner'}).status_code,403)
            self.assertEqual(operator.get('/api/devices').status_code,403)
            uid=operator.get('/api/workshop').json()['access']['id']
            self.assertEqual(command(self.client,'revoke-op','device.revoke',{'id':uid}).status_code,200)
            self.assertEqual(operator.get('/api/workshop').status_code,401)
        finally:
            for client in clients:client.close()
