import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from backend.api import create_app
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


    def test_public_demo_matches_submission_and_isolates_browser_changes(self):
        self.assertEqual(self.login().status_code,200)
        self.client.post('/api/commands',json={'id':'create','kind':'machine.create','payload':{
            'name':'Production loom','type':'Powerloom','mode':'standard','location':'Private workshop address'}})
        peer=('203.0.113.11',1234)
        with TestClient(self.app,base_url='https://factory.example',client=peer) as guest, TestClient(self.app,base_url='https://factory.example',client=peer) as second:
            self.assertIn('data-hosted',guest.get('/').text)
            response=guest.get('/demo/api/workshop')
            self.assertEqual(response.status_code,200,response.text)
            demo=response.json()
            self.assertEqual(demo['settings']['presentation'],'submission-demo')
            self.assertEqual(len(demo['machines']),5)
            self.assertEqual(len(demo['incidents']),3)
            self.assertNotIn('Production loom',response.text)
            self.assertIn('Path=/demo',response.headers['set-cookie'])
            first=demo['machines'][0]['id']
            command={'id':'delete','kind':'machine.delete','payload':{'id':first,'confirmed':True}}
            self.assertEqual(second.post('/demo/api/commands',json=command).status_code,401)
            self.assertEqual(guest.post('/demo/api/commands',json=command,headers={'Origin':'https://elsewhere.example'}).status_code,403)
            before=second.get('/demo/api/workshop').json()
            self.assertNotEqual(before['settings']['demoSession'],demo['settings']['demoSession'])
            removed=guest.post('/demo/api/commands',json=command,headers={'Origin':'https://factory.example'})
            self.assertEqual(removed.status_code,200,removed.text)
            self.assertEqual(len(removed.json()['state']['machines']),4)
            self.assertEqual(len(second.get('/demo/api/workshop').json()['machines']),5)
            self.assertEqual(guest.post('/demo/api/workshop/import',content=b'test').status_code,404)
            for route in ['/api/workshop','/api/export','/api/devices','/api/audio/private']:
                self.assertEqual(guest.get(route).status_code,401)
            self.assertEqual(guest.post('/demo/api/logout').status_code,404)
            self.assertEqual(len(guest.get('/demo/api/workshop').json()['machines']),4)
        self.assertEqual([m['name'] for m in self.client.get('/api/workshop').json()['machines']],['Production loom'])

    def test_demo_pairing_requires_a_code_and_survives_refresh_until_revoked(self):
        base='https://factory.example'
        peer=('203.0.113.12',1234)
        with TestClient(self.app,base_url=base,client=peer) as desktop, TestClient(self.app,base_url=base,client=peer) as phone, TestClient(self.app,base_url=base,client=peer) as second:
            demo=desktop.get('/demo/api/workshop').json()
            info=desktop.get('/demo/api/devices').json()
            share=info['demoPairingId']
            second.get('/demo/api/workshop')
            other=second.get('/demo/api/devices').json()['demoPairingId']
            command=lambda client,id,kind,payload: client.post('/demo/api/commands',json={'id':id,'kind':kind,'payload':payload})
            pairing=command(desktop,'issue','device.pair',{'role':'operator'}).json()['pairing']
            body={'code':pairing['code'],'name':'Recording phone'}
            self.assertEqual(phone.post(f'/demo/api/pair?workshop={other}',json=body).status_code,401)
            response=phone.post(f'/demo/api/pair?workshop={share}',json=body)
            self.assertEqual(response.status_code,200,response.text)
            self.assertIn('mv_demo_device=',response.headers['set-cookie'])
            self.assertIn('mv_demo_workshop=',response.headers['set-cookie'])
            self.assertEqual(second.post(f'/demo/api/pair?workshop={share}',json=body).status_code,401)
            shared=phone.get('/demo/api/workshop').json()
            self.assertEqual(shared['settings']['demoSession'],demo['settings']['demoSession'])
            self.assertEqual(shared['access']['role'],'operator')
            self.assertEqual(phone.get('/api/workshop').status_code,401)
            self.assertEqual(command(phone,'denied','device.pair',{'role':'owner'}).status_code,403)
            device=desktop.get('/demo/api/devices').json()['devices'][0]
            self.assertEqual(device['name'],'Recording phone')
            self.assertEqual(command(desktop,'revoke','device.revoke',{'id':device['id']}).status_code,200)
            self.assertEqual(phone.get('/demo/api/workshop').status_code,401)
            self.assertEqual(desktop.get('/demo/api/workshop').status_code,200)

    def test_public_overview_reads_live_status_without_private_workshop_data(self):
        self.assertEqual(self.login().status_code,200)
        self.client.post('/api/commands',json={'id':'create','kind':'machine.create','payload':{
            'name':'Production loom','type':'Powerloom','mode':'standard','location':'Private workshop address'}})
        store=self.app.state.store
        with store.transaction() as db:
            state=store.state(db)
            machine_id=state['machines'][0]['id']
            state['machines'].append({**state['machines'][0],'id':'simulated-private-id',
                'name':'Private rehearsal machine','simulation':True})
            state['events'].append({'id':'private-event','machineId':machine_id,'createdAt':'2026-12-15T00:00:00Z','detail':'Private operator notes'})
            store.save(db,state)
        guest=TestClient(self.app,base_url='https://factory.example',client=('203.0.113.11',1234))
        try:
            response=guest.get('/api/overview')
            self.assertEqual(response.status_code,200)
            self.assertEqual(response.json()['access'],{'role':'viewer'})
            self.assertEqual(response.json()['machines'],[{
                'id':'machine-1','name':'Machine 1','type':'Powerloom','mode':'standard'}])
            self.assertNotIn(machine_id,response.text)
            self.assertNotIn('Production loom',response.text)
            self.assertNotIn('Private rehearsal machine',response.text)
            self.assertEqual(self.client.get('/api/workshop').json()['machines'][0]['name'],'Production loom')
            self.assertNotIn('Private workshop address',response.text)
            self.assertNotIn('Private operator notes',response.text)
            for route in ['/api/workshop','/api/export','/api/devices','/api/audio/private']:
                self.assertEqual(guest.get(route).status_code,401)
            self.assertEqual(guest.post('/api/commands',json={'id':'denied','kind':'machine.delete','payload':{'id':machine_id}}).status_code,401)
        finally:guest.close()

    def test_public_projection_relabels_records_and_excludes_simulation(self):
        stamp='2026-12-15T10:30:00Z'
        machine={'id':'fixture-private-id','name':'Private fixture label','type':'Pump','mode':'standard'}
        monitor={'machineId':machine['id'],'mode':'standard','kind':'monitor','createdAt':stamp,
                 'result':{'abnormal':True,'message':'Private diagnostic text'},'audioId':'private-audio-key','capturedAt':'Private capture'}
        state={'machines':[machine,{**machine,'id':'rehearsal','demo':True}],
               'recordings':[monitor,{**monitor,'simulation':True},{**monitor,'source':'demo'},
                             {**monitor,'machineId':'rehearsal'},{**monitor,'createdAt':'Private timestamp'},
                             {**monitor,'createdAt':None}],
               'incidents':[{'id':'fixture-private-incident','machineId':machine['id'],'status':'detected',
                             'plan':{'notes':'Private mechanic notes'}},
                            {'id':'simulated-incident','machineId':machine['id'],'status':'detected','simulation':True},
                            {'id':'legacy-incident','machineId':machine['id'],'status':'Private note'}],
               'dailyChecks':[{'machineId':machine['id'],'mode':'standard','day':'2026-12-15','count':1,
                               'notes':'Private daily note'}]}
        with patch.object(self.app.state.store,'state',return_value=state):
            response=self.client.get('/api/overview')
        self.assertEqual(response.status_code,200)
        public=response.json()
        self.assertEqual(len(public['machines']),1)
        self.assertEqual(public['recordings'],[{'machineId':'machine-1','mode':'standard','kind':'monitor',
                                                'createdAt':stamp,'capturedAt':None,'result':{'abnormal':True}}])
        self.assertEqual(public['incidents'],[{'id':'repair-1','machineId':'machine-1','status':'detected'}])
        self.assertEqual(public['dailyChecks'],[{'machineId':'machine-1','mode':'standard','day':'2026-12-15','count':1}])
        for token in ['fixture-private-id','Private','fixture-private-incident','private-audio-key','rehearsal']:
            self.assertNotIn(token,response.text)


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
