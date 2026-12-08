import json
import unittest
from datetime import datetime,timedelta,timezone
from unittest.mock import patch

import test_product as product


class ReviewTests(unittest.TestCase):
    setUp=product.ProductTests.setUp
    tearDown=product.ProductTests.tearDown
    command=product.ProductTests.command
    machine=product.ProductTests.machine
    pulse=product.ProductTests.pulse
    calibrate=product.ProductTests.calibrate

    def incident(self,machine):
        self.calibrate(machine)
        for _ in range(3):result=self.pulse(machine,'monitor',1800).json()
        return result['state']['incidents'][-1]

    def review(self,incident,**extra):
        return self.command('incident.review',{'id':incident['id'],'reason':'environmental_noise','notes':'A nearby grinder started during these recordings.','confirmed':True,**extra})

    def test_review_closes_an_alert_without_changing_measurements_or_claiming_repair(self):
        machine=self.machine();incident=self.incident(machine)
        before=self.client.get('/api/workshop').json()
        response=self.review(incident);self.assertEqual(response.status_code,200,response.text)
        state=response.json()['state'];closed=state['incidents'][0]
        self.assertEqual(closed['status'],'resolved');self.assertEqual(closed['resolution'],'owner_review')
        self.assertNotIn('verificationId',closed);self.assertNotIn('repairNotes',closed)
        self.assertEqual(state['recordings'],before['recordings'])
        self.assertEqual(state['evaluation']['ownerReviewedNoiseAlerts'],1)
        self.assertEqual(state['evaluation']['verifiedRepairs'],0)
        self.assertIn('alertPause',state['machines'][0])

    def test_review_requires_reason_confirmation_and_unapproved_stage(self):
        machine=self.machine();incident=self.incident(machine)
        for extra in [{'confirmed':False},{'reason':'made_up'},{'notes':'short'}]:
            self.assertEqual(self.review(incident,**extra).status_code,422)
        self.command('plan.draft',{'id':incident['id'],'window':'After shift'})
        self.command('plan.decide',{'id':incident['id'],'decision':'approve'})
        self.assertEqual(self.review(incident).status_code,409)

    def test_pause_is_finite_and_resume_requires_three_new_windows(self):
        machine=self.machine();incident=self.incident(machine);self.review(incident)
        for _ in range(3):state=self.pulse(machine,'monitor',1800).json()['state']
        self.assertEqual(len(state['incidents']),1)
        response=self.command('machine.resume_alerts',{'id':machine});self.assertEqual(response.status_code,200,response.text)
        for _ in range(2):state=self.pulse(machine,'monitor',1800).json()['state']
        self.assertEqual(len(state['incidents']),1)
        state=self.pulse(machine,'monitor',1800).json()['state'];self.assertEqual(len(state['incidents']),2)

    def test_old_queued_audio_does_not_reopen_a_reviewed_alert(self):
        machine=self.machine();incident=self.incident(machine);old=(datetime.now(timezone.utc)-timedelta(seconds=20)).isoformat();self.review(incident);self.command('machine.resume_alerts',{'id':machine})
        for index in range(3):
            result=self.client.post('/api/machines/'+machine+'/pulses',content=product.audio(1800),headers={'Content-Type':'audio/wav','X-Pulse-Kind':'monitor','X-Profile':'standard','X-Command-Id':'old-review-'+str(index),'X-Captured-At':old})
            self.assertEqual(result.status_code,200,result.text)
        self.assertEqual(len(result.json()['state']['incidents']),1)

    def test_pause_expires_without_resuming_explicitly(self):
        machine=self.machine();incident=self.incident(machine);self.review(incident)
        import time
        future=time.time()+301
        with patch('backend.domain.time.time',return_value=future):
            for _ in range(3):result=self.pulse(machine,'monitor',1800).json()
        self.assertEqual(len(result['state']['incidents']),2)

    def verified_case(self,machine,fault='mounting'):
        incident=self.incident(machine)
        self.command('plan.draft',{'id':incident['id'],'window':'After shift'});self.command('plan.decide',{'id':incident['id'],'decision':'approve'})
        result=self.command('repair.complete',{'id':incident['id'],'notes':'Loose mounting confirmed and corrected.','faultCode':fault,'confirmedBy':'Mechanic Suresh'})
        self.assertEqual(result.status_code,200,result.text)
        self.assertEqual(self.pulse(machine,'monitor',220).json()['state']['incidents'][0]['status'],'resolved')
        return incident

    def test_verified_same_machine_case_is_retrieved_without_claiming_current_diagnosis(self):
        machine=self.machine();old=self.verified_case(machine)
        for _ in range(3):state=self.pulse(machine,'monitor',1800).json()['state']
        current=state['incidents'][-1];matches=current['diagnosis']['relatedRepairs']
        self.assertEqual(len(matches),1);self.assertEqual(matches[0]['incidentId'],old['id']);self.assertEqual(matches[0]['faultCode'],'mounting')
        self.assertFalse(current['diagnosis']['confirmedFault']);self.assertEqual(matches[0]['source'],'verified_mechanic_report')
        other=self.machine('Other pump');self.calibrate(other)
        for _ in range(3):state=self.pulse(other,'monitor',1800).json()['state']
        self.assertEqual(state['incidents'][-1]['diagnosis']['relatedRepairs'],[])

    def test_unverified_repair_and_unknown_labels_are_not_fault_memory(self):
        machine=self.machine();incident=self.incident(machine)
        self.command('plan.draft',{'id':incident['id'],'window':'After shift'});self.command('plan.decide',{'id':incident['id'],'decision':'approve'})
        self.assertEqual(self.command('repair.complete',{'id':incident['id'],'notes':'Mechanic checked mounting.','faultCode':'invented','confirmedBy':'Suresh'}).status_code,422)
        self.assertEqual(self.command('repair.complete',{'id':incident['id'],'notes':'Mechanic checked mounting.','faultCode':'mounting'}).status_code,422)
        result=self.command('repair.complete',{'id':incident['id'],'notes':'Inspected without a confirmed component cause.'})
        self.assertEqual(result.status_code,200);self.assertNotIn('confirmedFault',result.json()['state']['incidents'][0])


if __name__=='__main__':unittest.main()
