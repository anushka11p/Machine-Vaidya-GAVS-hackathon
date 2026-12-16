import io
import json
import tempfile
import unittest
import wave
import time
from datetime import datetime,timezone,timedelta
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient as StarletteClient

try:
    from backend.api import create_app
except ImportError:
    create_app = None


def TestClient(app,base_url,client):
    async def with_peer(scope,receive,send):
        await app({**scope,'client':client},receive,send)
    return StarletteClient(with_peer,base_url=base_url)


def audio(hz=220, amplitude=.12, seconds=4, rate=16000):
    samples=(np.sin(2*np.pi*hz*np.arange(int(seconds*rate))/rate)*amplitude*32767).astype('<i2')
    output=io.BytesIO()
    with wave.open(output,'wb') as wav:
        wav.setnchannels(1); wav.setsampwidth(2); wav.setframerate(rate); wav.writeframes(samples.tobytes())
    return output.getvalue()


class ProductTests(unittest.TestCase):
    def setUp(self):
        self.assertIsNotNone(create_app, 'A persistent product API must exist')
        self.folder=tempfile.TemporaryDirectory()
        self.db=Path(self.folder.name)/'workshop.sqlite3'
        self.app=create_app(self.db,config_path=Path(self.folder.name)/'.env')
        self.client=TestClient(self.app, base_url='http://localhost', client=('127.0.0.1',1234))
        self.assertEqual(self.client.get('/api/workshop').status_code,200)
        self.sequence=0

    def tearDown(self):
        if hasattr(self,'client'): self.client.close()
        if hasattr(self,'folder'): self.folder.cleanup()

    def command(self,kind,payload,command_id=None):
        self.sequence+=1
        return self.client.post('/api/commands',json={'id':command_id or f'test-{self.sequence}', 'kind':kind,'payload':payload})

    def machine(self,name='Pump A'):
        response=self.command('machine.create',{'name':name,'type':'Pump','mode':'standard','location':'Floor 1'})
        self.assertEqual(response.status_code,200,response.text)
        return response.json()['state']['machines'][-1]['id']

    def pulse(self,machine,kind='baseline',hz=220,command_id=None,session=None,mode='standard',seconds=4):
        self.sequence+=1
        headers={'Content-Type':'audio/wav','X-Pulse-Kind':kind,'X-Profile':mode,'X-Command-Id':command_id or f'audio-{self.sequence}', 'X-Normal-Confirmed':'true','X-Verification-Confirmed':'true'}
        if session: headers['X-Live-Session']=session
        return self.client.post(f'/api/machines/{machine}/pulses',content=audio(hz,seconds=seconds),headers=headers)

    def calibrate(self,machine):
        for _ in range(3): self.assertEqual(self.pulse(machine).status_code,200)

    def test_setup_answers_are_saved_validated_and_updated_by_the_owner(self):
        response=self.command('machine.create',{'name':'Cab KA-05','type':'Vehicle engine','mode':'standard','service':'long','secondHand':'yes','symptoms':'no'})
        self.assertEqual(response.status_code,200,response.text)
        machine=response.json()['state']['machines'][-1]
        self.assertEqual(machine['type'],'Vehicle engine')
        self.assertEqual({k:machine['setup'][k] for k in ['service','secondHand','symptoms','mechanicChecked']},{'service':'long','secondHand':'yes','symptoms':'no','mechanicChecked':False})
        self.assertEqual(self.command('machine.setup',{'id':machine['id'],'service':'yesterday'}).status_code,422)
        self.assertEqual(self.command('machine.setup',{'id':machine['id'],'mechanicChecked':'yes'}).status_code,422)
        updated=self.command('machine.setup',{'id':machine['id'],'mechanicChecked':True}).json()['state']
        saved=next(m for m in updated['machines'] if m['id']==machine['id'])['setup']
        self.assertEqual((saved['service'],saved['secondHand'],saved['mechanicChecked']),('long','yes',True))
        self.assertEqual(updated['events'][-1]['title'],'Mechanic confirmed normal sound')
        plain=self.command('machine.create',{'name':'Pump B','type':'Pump','mode':'standard'}).json()['state']['machines'][-1]
        self.assertNotIn('setup',plain)

    def test_database_survives_application_restart(self):
        machine=self.machine()
        other=TestClient(create_app(self.db),base_url='http://localhost',client=('127.0.0.1',1235))
        self.assertEqual(other.get('/api/workshop').json()['machines'][0]['id'],machine)
        other.close()

    def test_commands_are_idempotent_and_key_reuse_cannot_change_payload(self):
        payload={'name':'Loom','type':'Powerloom','mode':'standard'}
        self.assertEqual(self.command('machine.create',payload,'same-command').status_code,200)
        self.assertEqual(self.command('machine.create',payload,'same-command').status_code,200)
        self.assertEqual(len(self.client.get('/api/workshop').json()['machines']),1)
        self.assertEqual(self.command('machine.create',{**payload,'name':'Changed'},'same-command').status_code,409)

    def test_server_analyzes_original_audio_and_requires_normal_confirmation(self):
        machine=self.machine()
        response=self.client.post(f'/api/machines/{machine}/pulses',content=audio(),headers={'Content-Type':'audio/wav','X-Pulse-Kind':'baseline','X-Profile':'standard','X-Command-Id':'unconfirmed'})
        self.assertEqual(response.status_code,422)
        recording=self.pulse(machine).json()['recording']
        self.assertLess(abs(recording['features']['dominantHz']-220),16)
        self.assertEqual(recording['analysisSource'],'server')
        self.assertTrue(self.client.get('/api/audio/'+recording['audioId']).content.startswith(b'RIFF'))

    def test_silence_clipping_and_malformed_audio_cannot_create_measurements(self):
        machine=self.machine()
        for body in [audio(amplitude=0),audio(amplitude=1.5),b'bad wav']:
            response=self.client.post(f'/api/machines/{machine}/pulses',content=body,headers={'Content-Type':'audio/wav','X-Pulse-Kind':'baseline','X-Normal-Confirmed':'true','X-Profile':'standard','X-Command-Id':'bad-'+str(len(body))})
            self.assertEqual(response.status_code,422,response.text)
        self.assertEqual(self.client.get('/api/workshop').json()['recordings'],[])

    def test_persistent_change_creates_one_evidence_backed_incident(self):
        machine=self.machine(); self.calibrate(machine)
        for index in range(4):
            result=self.pulse(machine,'monitor',hz=1800).json()
            self.assertTrue(result['recording']['result']['abnormal'])
            self.assertEqual(len(result['state']['incidents']),0 if index<2 else 1)
        incident=result['state']['incidents'][0]
        self.assertIn('inspectionChecks',incident['diagnosis'])
        self.assertFalse(incident['diagnosis']['confirmedFault'])
        self.assertEqual(len(incident['evidence']['recordingIds']),3)

    def test_different_machine_or_load_cannot_borrow_a_baseline(self):
        first=self.machine(); self.calibrate(first)
        second=self.machine('Pump B')
        self.assertEqual(self.pulse(second,'monitor').status_code,409)
        self.assertEqual(self.pulse(first,'monitor',mode='high').status_code,409)

    def test_normal_window_resets_persistence_and_pulse_retry_is_idempotent(self):
        machine=self.machine(); self.calibrate(machine)
        self.pulse(machine,'monitor',1800,'retry')
        self.pulse(machine,'monitor',1800,'retry')
        self.pulse(machine,'monitor',220)
        state=self.pulse(machine,'monitor',1800).json()['state']
        self.assertEqual(len(state['recordings']),6)
        self.assertEqual(len(state['incidents']),0)

    def test_pairing_expiry_authentication_and_revocation(self):
        pairing=self.command('device.pair',{'role':'owner'}).json()['pairing']
        phone=TestClient(self.app,base_url='https://192.168.1.9:5443',client=('192.168.1.20',1234))
        self.assertEqual(phone.get('/api/workshop').status_code,401)
        self.assertEqual(phone.post('/api/pair',json={'code':'000000','name':'Android'}).status_code,401)
        response=phone.post('/api/pair',json={'code':pairing['code'],'name':'Android'})
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(phone.get('/api/workshop').status_code,200)
        self.assertEqual(phone.post('/api/pair',json={'code':pairing['code'],'name':'Second'}).status_code,401)
        self.command('device.revoke',{'id':response.json()['device']['id']})
        self.assertEqual(phone.get('/api/workshop').status_code,401)
        phone.close()

    def test_live_session_is_bound_to_machine_and_profile_and_stops(self):
        machine=self.machine(); self.calibrate(machine)
        session=self.command('live.start',{'machineId':machine,'mode':'standard'}).json()['session']
        self.assertEqual(self.pulse(machine,'monitor',session=session['id']).status_code,200)
        second=self.machine('Other')
        self.assertEqual(self.pulse(second,'monitor',session=session['id']).status_code,409)
        self.command('live.stop',{'id':session['id']})
        self.assertEqual(self.pulse(machine,'monitor',session=session['id']).status_code,409)

    def test_cross_origin_and_untrusted_hosts_are_rejected(self):
        self.assertEqual(self.client.post('/api/commands',json={},headers={'Origin':'https://evil.example'}).status_code,403)
        self.assertEqual(self.client.get('/api/workshop',headers={'Host':'attacker.example'}).status_code,403)
        for path in ['/server.py','/.env','/data/workshop.sqlite3','/../server.py']:
            self.assertEqual(self.client.get(path).status_code,404)

    def test_repair_lifecycle_requires_approval_and_normal_followup(self):
        machine=self.machine(); self.calibrate(machine)
        for _ in range(3): state=self.pulse(machine,'monitor',1800).json()['state']
        incident=state['incidents'][0]['id']
        self.assertEqual(self.command('repair.complete',{'id':incident,'notes':'Aligned motor'}).status_code,409)
        self.assertEqual(self.command('plan.draft',{'id':incident,'window':'After shift','mechanic':'Suresh'}).status_code,200)
        self.assertEqual(self.command('plan.decide',{'id':incident,'decision':'approve'}).status_code,200)
        self.assertEqual(self.command('repair.complete',{'id':incident,'notes':'Aligned motor'}).status_code,200)
        state=self.pulse(machine,'monitor').json()['state']
        self.assertEqual(state['incidents'][0]['status'],'resolved')

    def test_contacts_quotes_and_service_confirmation_are_actual_saved_records(self):
        machine=self.machine(); self.calibrate(machine)
        for _ in range(3): state=self.pulse(machine,'monitor',1800).json()['state']
        incident=state['incidents'][0]['id']
        mechanic=self.command('contact.create',{'name':'Suresh','type':'mechanic','phone':'9000000000','specialty':'Pumps'}).json()['contact']
        quote=self.command('quote.create',{'machineId':machine,'dealer':'Local dealer','part':'6204 bearing','price':380,'stock':2}).json()['quote']
        self.assertEqual(quote['price'],380)
        self.assertEqual(self.command('service.confirm',{'incidentId':incident,'contactId':mechanic['id'],'when':'2026-12-10T09:00','confirmation':'Confirmed by phone'}).status_code,409)
        self.command('plan.draft',{'id':incident,'window':'After shift'})
        self.command('plan.decide',{'id':incident,'decision':'approve'})
        response=self.command('service.confirm',{'incidentId':incident,'contactId':mechanic['id'],'when':'2026-12-10T09:00','confirmation':'Confirmed by phone'})
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json()['state']['services'][0]['status'],'confirmed')

    def test_response_lost_live_pulse_can_replay_from_offline_outbox(self):
        machine=self.machine();self.calibrate(machine)
        session=self.command('live.start',{'machineId':machine,'mode':'standard'}).json()['session']
        captured=datetime.now(timezone.utc).isoformat()
        headers={'Content-Type':'audio/wav','X-Pulse-Kind':'monitor','X-Profile':'standard','X-Pulse-Source':'microphone','X-Command-Id':'response-lost','X-Live-Session':session['id'],'X-Captured-At':captured}
        response=self.client.post(f'/api/machines/{machine}/pulses',content=audio(),headers=headers)
        self.assertEqual(response.status_code,200)
        del headers['X-Live-Session'];headers['X-Offline-Session']=session['id']
        response=self.client.post(f'/api/machines/{machine}/pulses',content=audio(),headers=headers)
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(len(response.json()['state']['recordings']),4)

    def test_old_queued_normal_audio_cannot_verify_a_new_repair(self):
        machine=self.machine();self.calibrate(machine)
        old=(datetime.now(timezone.utc)-timedelta(hours=1)).isoformat()
        for _ in range(3):state=self.pulse(machine,'monitor',1800).json()['state']
        incident=state['incidents'][0]['id']
        self.command('plan.draft',{'id':incident,'window':'After shift'});self.command('plan.decide',{'id':incident,'decision':'approve'});self.command('repair.complete',{'id':incident,'notes':'Mounting aligned'})
        response=self.client.post(f'/api/machines/{machine}/pulses',content=audio(),headers={'Content-Type':'audio/wav','X-Pulse-Kind':'monitor','X-Profile':'standard','X-Command-Id':'old-normal','X-Captured-At':old,'X-Queued-Pulse':'true'})
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json()['state']['incidents'][0]['status'],'awaiting_verification')

    def test_rejected_live_window_breaks_anomaly_persistence(self):
        machine=self.machine();self.calibrate(machine)
        session=self.command('live.start',{'machineId':machine,'mode':'standard'}).json()['session']
        self.pulse(machine,'monitor',1800,session=session['id']);self.pulse(machine,'monitor',1800,session=session['id'])
        self.assertEqual(self.command('live.quality',{'id':session['id'],'reason':'too quiet'}).status_code,200)
        state=self.pulse(machine,'monitor',1800,session=session['id']).json()['state']
        self.assertEqual(state['incidents'],[])

    def test_summary_is_bounded_while_export_preserves_history(self):
        machine=self.machine();self.calibrate(machine)
        for _ in range(125):self.pulse(machine,'monitor')
        state=self.client.get('/api/workshop').json()
        self.assertLessEqual(len([r for r in state['recordings'] if r['kind']=='monitor']),120)
        self.assertEqual(state['totals']['recordings'],128)
        self.assertEqual(len(self.client.get('/api/export').json()['state']['recordings']),128)

    def test_inaudible_band_leakage_does_not_become_a_false_alarm(self):
        from backend.signals import analyze_wav,baseline,score
        features=analyze_wav(audio())
        normal=baseline([{'features':features} for _ in range(3)])
        observed={**features,'vector':[-2.470,-7.336,-.012,-4.469,-9.532,-10.707,-11.548,-12.230]}
        self.assertFalse(score(observed,normal)['abnormal'])

    def test_operator_can_record_but_cannot_approve_or_pair_more_devices(self):
        pairing=self.command('device.pair',{'role':'operator'}).json()['pairing']
        phone=TestClient(self.app,base_url='https://192.168.1.9:5443',client=('192.168.1.22',1234))
        self.assertEqual(phone.post('/api/pair',json={'code':pairing['code'],'name':'Worker phone'}).status_code,200)
        self.assertEqual(phone.get('/api/workshop').json()['access']['role'],'operator')
        for kind in ['plan.decide','device.pair','contact.create']:
            self.assertEqual(phone.post('/api/commands',json={'id':'forbidden-'+kind,'kind':kind,'payload':{}}).status_code,403)
        self.assertEqual(phone.post('/api/incidents/nonexistent/advice',json={}).status_code,403)
        phone.close()

    def test_legacy_audio_restore_is_bound_to_an_imported_record(self):
        from backend.signals import analyze_wav
        machine={'id':'legacy-machine','name':'Legacy pump','type':'Pump','mode':'standard','location':'Floor','window':'After shift','demo':False,'createdAt':'2026-12-01T00:00:00Z'}
        recording={'id':'legacy-record','machineId':machine['id'],'mode':'standard','kind':'baseline','source':'microphone','audioId':'legacy-audio','features':analyze_wav(audio()),'createdAt':'2026-12-01T00:00:00Z','result':None}
        response=self.command('legacy.import',{'state':{'machines':[machine],'recordings':[recording],'events':[],'incidents':[]}})
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(self.client.post('/api/legacy-audio/legacy-audio',content=audio()).status_code,200)
        self.assertEqual(self.client.get('/api/audio/legacy-audio').content,audio())
        self.assertEqual(self.client.post('/api/legacy-audio/not-a-record',content=audio()).status_code,409)

    def test_session_started_entirely_offline_is_verified_on_reconnect(self):
        machine=self.machine();self.calibrate(machine)
        from uuid import uuid4
        offline_session='local-'+str(uuid4())
        for index in range(3):
            captured=(datetime.now(timezone.utc)-timedelta(seconds=12-index*4)).isoformat()
            response=self.client.post(f'/api/machines/{machine}/pulses',content=audio(1800),headers={'Content-Type':'audio/wav','X-Pulse-Kind':'monitor','X-Profile':'standard','X-Pulse-Source':'microphone','X-Command-Id':f'offline-only-{index}','X-Offline-Session':offline_session,'X-Captured-At':captured})
            self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(len(response.json()['state']['incidents']),1)
        sessions=self.client.get('/api/devices').json()['sessions']
        self.assertEqual(sessions[0]['status'],'offline_import')

    def test_guided_setup_collects_remaining_rounds_then_monitors_same_session(self):
        machine=self.machine();self.pulse(machine)
        self.assertEqual(self.command('live.start',{'machineId':machine,'mode':'standard','learnNormal':True}).status_code,422)
        response=self.command('live.start',{'machineId':machine,'mode':'standard','learnNormal':True,'confirmedNormal':True})
        self.assertEqual(response.status_code,200,response.text)
        session=response.json()['session'];self.assertEqual(session['status'],'calibrating')
        self.assertEqual(self.pulse(machine,'monitor',session=session['id']).status_code,409)
        self.assertEqual(self.pulse(machine,'baseline',session=session['id']).status_code,422)
        self.assertEqual(self.pulse(machine,'baseline',session=session['id'],seconds=30).status_code,200)
        response=self.pulse(machine,'baseline',session=session['id'],seconds=30)
        self.assertEqual(response.status_code,200,response.text)
        sessions=self.client.get('/api/devices').json()['sessions'];self.assertEqual(sessions[0]['status'],'listening')
        self.assertEqual(self.pulse(machine,'monitor',session=session['id']).status_code,200)
        self.assertEqual(len(self.client.get('/api/workshop').json()['recordings']),4)


    def test_machine_delete_removes_its_history_and_audio_only(self):
        machine=self.machine('Delete me');other=self.machine('Keep me')
        self.calibrate(machine);self.calibrate(other)
        for _ in range(3):self.pulse(machine,'monitor',1800)
        self.command('quote.create',{'machineId':machine,'dealer':'Dealer','part':'Bearing','price':100,'stock':1})
        response=self.command('machine.delete',{'id':machine,'confirmed':True},'delete-once')
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(self.command('machine.delete',{'id':machine,'confirmed':True},'delete-once').status_code,200)
        state=self.client.get('/api/workshop').json()
        self.assertEqual([m['id'] for m in state['machines']],[other])
        for table in ['recordings','incidents','events','quotes','services','dailyChecks']:
            self.assertFalse(any(row.get('machineId')==machine for row in state[table]),table)
        with self.app.state.store.connect() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM recordings WHERE machine_id=?',(machine,)).fetchone()[0],0)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM audio').fetchone()[0],3)
        self.assertEqual(self.pulse(machine).status_code,409)

    def test_delete_requires_owner_confirmation_and_stopped_monitoring(self):
        machine=self.machine()
        self.assertEqual(self.command('machine.delete',{'id':machine}).status_code,422)
        started=self.command('live.start',{'machineId':machine,'mode':'standard','learnNormal':True,'confirmedNormal':True}).json()['session']
        self.assertEqual(self.command('machine.delete',{'id':machine,'confirmed':True}).status_code,409)
        pairing=self.command('device.pair',{'role':'operator'}).json()['pairing']
        phone=TestClient(self.app,base_url='http://localhost',client=('192.168.1.4',1234))
        phone.post('/api/pair',json={'code':pairing['code'],'name':'Operator'})
        denied=phone.post('/api/commands',json={'id':'operator-delete','kind':'machine.delete','payload':{'id':machine,'confirmed':True}})
        self.assertEqual(denied.status_code,403);phone.close()
        self.command('live.stop',{'id':started['id']})
        self.assertEqual(self.command('machine.delete',{'id':machine,'confirmed':True}).status_code,200)

    def test_local_logout_stays_signed_out_until_explicit_reentry(self):
        machine=self.machine()
        self.assertEqual(self.client.post('/api/logout').status_code,200)
        self.assertEqual(self.client.get('/api/workshop').status_code,401)
        self.assertEqual(self.command('machine.observe',{'id':machine,'note':'Blocked after logout'}).status_code,401)
        self.assertEqual(self.client.post('/api/local-login').status_code,200)
        self.assertEqual(self.client.get('/api/workshop').status_code,200)

    def test_archive_merge_preserves_existing_history_audio_and_provenance(self):
        from scripts.export_workshop import export_archive
        source=self.machine('Local recording machine');self.calibrate(source)
        self.pulse(source,'monitor')
        with self.app.state.store.transaction() as db:
            state=self.app.state.store.state(db)
            for row in state['recordings']:row['simulation']=True
            state['settings']['presentation']='submission-demo';self.app.state.store.save(db,state)
        archive=Path(self.folder.name)/'transfer.zip';export_archive(self.app.state.store,archive)
        if hasattr(self,'local_path'):self.local_path=str(Path(self.folder.name)/'destination.sqlite3')
        destination=create_app(Path(self.folder.name)/'destination.sqlite3',config_path=Path(self.folder.name)/'.env')
        target=TestClient(destination,base_url='http://localhost',client=('127.0.0.1',1234));target.get('/api/workshop')
        target.post('/api/commands',json={'id':'keep','kind':'machine.create','payload':{'name':'Existing machine','type':'Fan','mode':'standard'}})
        response=target.post('/api/workshop/import',content=archive.read_bytes())
        self.assertEqual(response.status_code,200,response.text);state=response.json()['state']
        self.assertEqual(len(state['machines']),2);self.assertEqual(len(state['recordings']),4)
        self.assertTrue(all(r['simulation'] for r in state['recordings']))
        self.assertNotIn('presentation',state['settings'])
        self.assertEqual(sum(r['count'] for r in state['dailyChecks']),1)
        audio_id=state['recordings'][0]['audioId']
        self.assertEqual(target.get('/api/audio/'+audio_id).content,self.client.get('/api/audio/'+audio_id).content)
        response=target.post('/api/workshop/import',content=archive.read_bytes())
        self.assertEqual(response.status_code,200,response.text);self.assertEqual(len(response.json()['state']['machines']),2)
        target.close()

    def test_archive_requires_owner_and_invalid_archive_does_not_change_history(self):
        machine=self.machine();before=self.client.get('/api/workshop').json()
        self.assertEqual(self.client.post('/api/workshop/import',content=b'not-an-archive').status_code,422)
        self.assertEqual(self.client.get('/api/workshop').json()['revision'],before['revision'])
        pairing=self.command('device.pair',{'role':'operator'}).json()['pairing']
        phone=TestClient(self.app,base_url='http://localhost',client=('192.168.1.4',1234))
        phone.post('/api/pair',json={'code':pairing['code'],'name':'Operator'})
        self.assertEqual(phone.post('/api/workshop/import',content=b'not-an-archive').status_code,403);phone.close()

if __name__=='__main__': unittest.main()
