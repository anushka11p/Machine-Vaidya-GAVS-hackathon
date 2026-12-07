"""Human-reviewed alert outcomes and retrieval of verified repairs; not a classifier."""
import math
import time
from datetime import datetime

from .signals import SPECTRAL_FLOOR

FAULTS={'unknown':'Cause not confirmed','bearing':'Bearing defect','belt':'Belt / drive problem','alignment':'Alignment problem','mounting':'Mounting / looseness','lubrication':'Lubrication problem','electrical':'Electrical problem','other':'Other confirmed cause'}
REVIEW_REASONS={'environmental_noise':'Environmental or nearby-machine noise','changed_load':'Load or speed changed','changed_position':'Listening position changed','other':'Other reviewed explanation'}


def alert_pause_active(machine,mode,now=None):
    pause=machine.get('alertPause')
    if not pause or pause.get('mode')!=mode:return False
    try:return datetime.fromisoformat(pause['until'].replace('Z','+00:00')).timestamp()>(time.time() if now is None else now)
    except (KeyError,ValueError,TypeError):return False


def signature(recordings,normal):
    result=[]
    for index in range(8):
        values=[]
        for recording in recordings:
            value=recording['features']['vector'][index]
            if index:value=max(value,math.log(SPECTRAL_FLOOR))
            values.append(max(-20,min(20,(value-normal['center'][index])/normal['scale'][index])))
        result.append(sum(values)/len(values))
    return result


def related_repairs(incidents,machine_id,mode,current_signature):
    matches=[];current_norm=math.sqrt(sum(v*v for v in current_signature))
    if current_norm<1e-8:return matches
    for incident in incidents:
        fault=incident.get('confirmedFault');past=incident.get('acousticSignature')
        if incident['machineId']!=machine_id or incident.get('evidence',{}).get('mode')!=mode or incident.get('status')!='resolved' or incident.get('resolution')!='repair_verified' or not incident.get('verificationId') or incident.get('analysisSource')!='server' or incident.get('demo') is not False:continue
        if not fault or fault.get('code') not in FAULTS or fault.get('code')=='unknown' or not fault.get('confirmedBy'):continue
        if not isinstance(past,list) or len(past)!=8 or not all(isinstance(v,(int,float)) and math.isfinite(v) for v in past):continue
        past_norm=math.sqrt(sum(v*v for v in past))
        if past_norm<1e-8:continue
        similarity=max(-1,min(1,sum(a*b for a,b in zip(past,current_signature))/(past_norm*current_norm)))
        if similarity<.85:continue
        matches.append({'incidentId':incident['id'],'faultCode':fault['code'],'label':FAULTS[fault['code']],'confirmedBy':fault['confirmedBy'],
                        'verifiedAt':incident.get('resolvedAt'),'similarity':round(similarity,3),'source':'verified_mechanic_report','method':'signed_feature_cosine'})
    return sorted(matches,key=lambda row:(row['similarity'],row.get('verifiedAt') or ''),reverse=True)[:3]


def evaluation_counts(state):
    real_ids={machine['id'] for machine in state['machines'] if not machine.get('demo')}
    incidents=[incident for incident in state['incidents'] if incident['machineId'] in real_ids]
    return {'ownerReviewedNoiseAlerts':sum(incident.get('resolution')=='owner_review' for incident in incidents),
            'verifiedRepairs':sum(incident.get('status')=='resolved' and bool(incident.get('verificationId')) for incident in incidents),
            'confirmedCauseReports':sum(bool(incident.get('confirmedFault')) for incident in incidents),
            'fieldAccuracyMeasured':False}
