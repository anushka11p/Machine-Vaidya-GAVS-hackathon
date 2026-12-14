import json
import math
import secrets
import time
from datetime import datetime,timezone
from uuid import uuid4

from .signals import baseline,score,diagnosis
from .store import Conflict,fingerprint
from .cases import FAULTS,REVIEW_REASONS,alert_pause_active,signature,related_repairs

MODES={'low','standard','high'}
TYPES={'Powerloom','Flour mill','Pump','Machine shop','Fan','Vehicle engine','Other'}
# Setup questions asked before trusting a learned normal sound. 'unknown' is always a valid answer.
SETUP={'service':{'recent','months','long','unknown'},'secondHand':{'no','yes','unknown'},'symptoms':{'no','yes','unknown'}}
stamp=lambda:datetime.now(timezone.utc).isoformat().replace('+00:00','Z')
uid=lambda:str(uuid4())


def text(payload,key,minimum=1,maximum=2000,default=''):
    value=payload.get(key,default)
    if not isinstance(value,str) or not minimum<=len(value.strip())<=maximum: raise ValueError(f'{key}: enter {minimum}–{maximum} characters.')
    return value.strip()


def setup_answers(payload,previous=None):
    previous=previous or {}
    answers={key:payload.get(key,previous.get(key,'unknown')) for key in SETUP}
    for key,allowed in SETUP.items():
        if answers[key] not in allowed: raise ValueError(f'{key}: choose one of the listed answers.')
    mechanic=payload.get('mechanicChecked',previous.get('mechanicChecked',False))
    if not isinstance(mechanic,bool): raise ValueError('mechanicChecked must be true or false.')
    return {**answers,'mechanicChecked':mechanic,'updatedAt':stamp()}


def event(state,machine_id,title,detail='',**extra):
    state['events'].append({'id':uid(),'machineId':machine_id,'title':title,'detail':detail,'createdAt':stamp(),**extra})


def find(state,table,record_id):
    row=next((row for row in state[table] if row['id']==record_id),None)
    if row is None: raise Conflict(f'{table}: record not found. Refresh the workshop.')
    return row


def active(state,machine_id): return next((i for i in state['incidents'] if i['machineId']==machine_id and i['status']!='resolved'),None)


def normal_rows(state,machine_id,mode): return [r for r in state['recordings'] if r['machineId']==machine_id and r['mode']==mode and r['kind']=='baseline']


def add_pulse(state,machine_id,features,kind,mode,source,audio_id,session_id=None,device_id=None,captured_at=None,quality_gap=None,verification_confirmed=False,quality_epoch=0):
    machine=find(state,'machines',machine_id)
    if mode not in MODES or mode!=machine['mode']: raise Conflict('The machine load changed. Stop listening and select its current load before retrying.')
    if kind not in ['monitor','baseline']: raise ValueError('Choose baseline or monitor.')
    if machine.get('demo') and source!='synthetic': raise Conflict('Add a real machine for microphone or uploaded recordings. Demo signals stay separate.')
    if source=='synthetic' and not machine.get('demo'): raise Conflict('Generated sound cannot be added to a real machine.')
    incident=active(state,machine_id); normals=normal_rows(state,machine_id,mode); normal=baseline(normals)
    if kind=='baseline' and incident: raise Conflict('Resolve the incident before changing normal calibration.')
    if kind=='monitor' and not normal: raise Conflict('Collect three operator-confirmed normal sessions for this machine and load first.')
    recording={'id':uid(),'machineId':machine_id,'mode':mode,'kind':kind,'source':source,'audioId':audio_id,'features':features,'createdAt':stamp(),
               'result':score(features,normal) if kind=='monitor' else None,'analysisSource':'server','sessionId':session_id,'deviceId':device_id,'capturedAt':captured_at or stamp(),'qualityEpoch':quality_epoch}
    state['recordings'].append(recording)
    if kind=='baseline': event(state,machine_id,'Normal pulse saved','Operator-confirmed normal operation.')
    elif not session_id: event(state,machine_id,'Pulse check saved',f"Deviation {recording['result']['score']:.2f} · {recording['result']['band']}")
    if kind=='monitor':
        fresh=not incident or datetime.fromisoformat(recording['capturedAt'].replace('Z','+00:00'))>datetime.fromisoformat(incident.get('repairedAt',incident['createdAt']).replace('Z','+00:00'))
        if incident and incident['status']=='awaiting_verification' and incident['evidence']['mode']==mode and not recording['result']['abnormal'] and fresh and (source=='microphone' or verification_confirmed):
            incident.update(status='resolved',resolution='repair_verified',resolvedAt=stamp(),verificationId=recording['id']); event(state,machine_id,'Repair verified','Normal follow-up recorded at the same load.')
        elif not incident and recording['result']['abnormal'] and not alert_pause_active(machine,mode):
            cutoff=machine.get('alertEvidenceAfter',{}).get(mode)
            tail=[r for r in state['recordings'] if r['machineId']==machine_id and r['kind']=='monitor' and (not cutoff or datetime.fromisoformat(r.get('capturedAt',r['createdAt']).replace('Z','+00:00'))>datetime.fromisoformat(cutoff.replace('Z','+00:00')))][-3:]
            # A session change or a gap cannot turn disconnected snippets into sustained live evidence.
            compatible=len(tail)==3 and all(r['mode']==mode and r['result']['abnormal'] and r.get('sessionId')==session_id and r.get('qualityEpoch',0)==quality_epoch for r in tail)
            if compatible and quality_gap: compatible=all(datetime.fromisoformat(r.get('capturedAt',r['createdAt']).replace('Z','+00:00'))>datetime.fromisoformat(quality_gap.replace('Z','+00:00')) for r in tail)
            if compatible and session_id:
                times=[datetime.fromisoformat(r.get('capturedAt',r['createdAt']).replace('Z','+00:00')).timestamp() for r in tail]
                compatible=max(times)-min(times)<=45
            if compatible:
                acoustic_signature=signature(tail,normal)
                assessment=diagnosis(recording,normals);assessment['relatedRepairs']=[] if machine.get('demo') else related_repairs(state['incidents'],machine_id,mode,acoustic_signature)
                incident={'id':uid(),'machineId':machine_id,'status':'detected','createdAt':stamp(),'plan':None,
                          'evidence':{'score':recording['result']['score'],'band':recording['result']['band'],'mode':mode,'recordingIds':[r['id'] for r in tail]},'diagnosis':assessment,
                          'acousticSignature':acoustic_signature,'analysisSource':'server','demo':bool(machine.get('demo'))}
                state['incidents'].append(incident); event(state,machine_id,'Persistent change detected','Three compatible anomalous windows. Review evidence and arrange an inspection.')
    return recording


def execute(store,command,actor):
    command_id=text(command,'id',1,100); kind=text(command,'kind',1,80); payload=command.get('payload',{})
    if not isinstance(payload,dict): raise ValueError('Command payload must be an object.')
    if actor['role']!='owner' and kind not in {'machine.observe','live.start','live.stop','live.quality'}: raise PermissionError('An owner must perform this action.')
    digest=fingerprint({'actor':actor['id'],'kind':kind,'payload':payload})
    with store.transaction() as db:
        cached=store.cached(db,command_id,digest)
        if cached: return cached
        state=store.state(db); result={}
        if kind=='machine.create':
            if payload.get('type') not in TYPES or payload.get('mode') not in MODES: raise ValueError('Choose a supported machine type and load.')
            machine={'id':uid(),'name':text(payload,'name',1,80),'type':payload['type'],'mode':payload['mode'],'location':text(payload,'location',0,80),
                     'window':text(payload,'window',0,120) or 'After shift; time to be confirmed','demo':False,'createdAt':stamp()}
            if any(key in payload for key in SETUP): machine['setup']=setup_answers(payload)
            state['machines'].append(machine); event(state,machine['id'],'Machine registered','Collect confirmed normal pulse rounds.'); result['machine']=machine
        elif kind=='machine.delete':
            machine=find(state,'machines',payload.get('id'));machine_id=machine['id']
            if payload.get('confirmed') is not True:raise ValueError('Confirm deletion of this machine and its history.')
            if db.execute("SELECT 1 FROM live_sessions WHERE machine_id=? AND status IN ('listening','calibrating') AND last_seen>?",(machine_id,time.time()-45)).fetchone():raise Conflict('Stop listening on this machine before deleting it.')
            audio_ids=[row['audio_id'] for row in db.execute("SELECT json_extract(body,'$.audioId') AS audio_id FROM recordings WHERE machine_id=? UNION SELECT json_extract(body,'$.audioId') FROM events WHERE machine_id=?",(machine_id,machine_id)) if row['audio_id']]
            for table in ['recordings','incidents','events','daily_checks','live_sessions']:
                db.execute(f'DELETE FROM {table} WHERE machine_id=?',(machine_id,))
            for table in ['quotes','services']:
                db.execute(f"DELETE FROM {table} WHERE json_extract(body,'$.machineId')=?",(machine_id,))
            db.execute('DELETE FROM machines WHERE id=?',(machine_id,))
            for audio_id in audio_ids:
                db.execute('DELETE FROM speech_cache WHERE audio_id=?',(audio_id,))
                db.execute('DELETE FROM audio WHERE id=?',(audio_id,))
            for table in ['machines','recordings','incidents','events','quotes','services']:
                state[table]=[row for row in state[table] if (row['id'] if table=='machines' else row.get('machineId'))!=machine_id]
            event(state,None,'Machine deleted',machine['name']);result['deletedMachineId']=machine_id
        elif kind=='machine.mode':
            machine=find(state,'machines',payload.get('id'))
            if active(state,machine['id']): raise Conflict('Keep the incident load profile until the repair is verified.')
            if payload.get('mode') not in MODES: raise ValueError('Unsupported operating load.')
            if db.execute("SELECT 1 FROM live_sessions WHERE machine_id=? AND status IN ('listening','calibrating') AND last_seen>?",(machine['id'],time.time()-45)).fetchone(): raise Conflict('Stop the live session before changing load.')
            machine['mode']=payload['mode']; event(state,machine['id'],'Operating profile changed',machine['mode'])
        elif kind=='machine.setup':
            machine=find(state,'machines',payload.get('id'));previous=machine.get('setup')
            machine['setup']=setup_answers(payload,previous)
            if machine['setup']['mechanicChecked'] and not (previous or {}).get('mechanicChecked'):event(state,machine['id'],'Mechanic confirmed normal sound','The owner recorded that a mechanic inspected the machine at setup.')
            else:event(state,machine['id'],'Setup answers updated','Health questions saved for this machine.')
        elif kind=='settings.language':
            if payload.get('language') not in ['en','hi','kn']: raise ValueError('Choose English, Hindi or Kannada.')
            state['settings']['language']=payload['language']
        elif kind=='machine.observe':
            machine=find(state,'machines',payload.get('id')); event(state,machine['id'],'Operator observation',text(payload,'note',3,2000))
        elif kind=='incident.review':
            incident=find(state,'incidents',payload.get('id'));machine=find(state,'machines',incident['machineId'])
            if incident['status'] not in ['detected','draft','deferred']:raise Conflict('Only an unapproved alert can be closed through owner review.')
            reason=payload.get('reason')
            if reason not in REVIEW_REASONS or payload.get('confirmed') is not True:raise ValueError('Choose a review reason and confirm that you reviewed the evidence.')
            notes=text(payload,'notes',10,1000);closed_at=stamp();mode=incident['evidence']['mode']
            incident.update(status='resolved',resolution='owner_review',resolvedAt=closed_at,review={'reason':reason,'label':REVIEW_REASONS[reason],'notes':notes,'reviewedBy':actor['id'],'reviewedAt':closed_at})
            machine['alertPause']={'mode':mode,'until':datetime.fromtimestamp(time.time()+300,timezone.utc).isoformat().replace('+00:00','Z'),'reason':REVIEW_REASONS[reason],'incidentId':incident['id']}
            machine.setdefault('alertEvidenceAfter',{})[mode]=closed_at
            event(state,machine['id'],'Alert closed by owner review',f'{REVIEW_REASONS[reason]}. {notes} Measurements remain unchanged; repeated alerts paused for five minutes.')
        elif kind=='machine.resume_alerts':
            machine=find(state,'machines',payload.get('id'));machine.pop('alertPause',None);machine.setdefault('alertEvidenceAfter',{})[machine['mode']]=stamp()
            event(state,machine['id'],'Repeated alerts resumed','Three fresh compatible abnormal readings are required. Normal calibration is unchanged.')
        elif kind=='plan.draft':
            incident=find(state,'incidents',payload.get('id')); machine=find(state,'machines',incident['machineId'])
            if incident['status'] not in ['detected','draft','deferred']: raise Conflict('This incident cannot receive a new plan.')
            incident['plan']={'window':text(payload,'window',1,120,default=machine['window']), 'mechanic':text(payload,'mechanic',0,100) or 'Owner to assign',
                              'parts':text(payload,'parts',0,200) or 'Confirm part requirements after inspection','source':'local','bookingStatus':'not_requested','advisory':None}
            incident['status']='draft'; event(state,machine['id'],'Inspection plan drafted','Owner approval required.')
        elif kind=='plan.decide':
            incident=find(state,'incidents',payload.get('id')); decision=payload.get('decision')
            if decision not in ['approve','defer']: raise ValueError('Choose approve or defer.')
            if not incident.get('plan') or incident['status'] not in ['draft','deferred']: raise Conflict('Draft a current inspection proposal first.')
            incident.update(status='approved' if decision=='approve' else 'deferred',decidedAt=stamp()); event(state,incident['machineId'],f'Owner {incident["status"]} the plan','No external booking has been sent.')
        elif kind=='repair.complete':
            incident=find(state,'incidents',payload.get('id'))
            if incident['status']!='approved': raise Conflict('Approve the inspection plan before logging a repair.')
            fault=payload.get('faultCode','unknown')
            if fault not in FAULTS:raise ValueError('Choose a supported mechanic-confirmed cause, or leave it unknown.')
            if fault!='unknown':incident['confirmedFault']={'code':fault,'label':FAULTS[fault],'confirmedBy':text(payload,'confirmedBy',2,80),'source':'mechanic_report','recordedAt':stamp()}
            incident.update(status='awaiting_verification',repairNotes=text(payload,'notes',5,2000),repairedAt=stamp()); event(state,incident['machineId'],'Repair logged; verification needed',incident['repairNotes'])
        elif kind=='contact.create':
            if payload.get('type') not in ['mechanic','dealer']: raise ValueError('Choose mechanic or dealer.')
            contact={'id':uid(),'type':payload['type'],'name':text(payload,'name',1,80),'phone':text(payload,'phone',0,30),'specialty':text(payload,'specialty',0,120),'createdAt':stamp()}
            state['contacts'].append(contact); result['contact']=contact
        elif kind=='quote.create':
            machine=find(state,'machines',payload.get('machineId')); price=payload.get('price'); stock=payload.get('stock')
            if isinstance(price,bool) or not isinstance(price,(int,float)) or not math.isfinite(price) or not 0<price<=10000000: raise ValueError('Enter a positive quote price.')
            if isinstance(stock,bool) or not isinstance(stock,int) or not 0<=stock<=1000000: raise ValueError('Enter an available quantity, zero if out of stock.')
            quote={'id':uid(),'machineId':machine['id'],'dealer':text(payload,'dealer',1,100),'part':text(payload,'part',1,120),'price':price,'stock':stock,'createdAt':stamp(),'source':'owner-entered','currency':'INR'}
            state['quotes'].append(quote); result['quote']=quote; event(state,machine['id'],'Parts quote recorded',f"{quote['part']} · ₹{price} · {quote['dealer']}; stock reported at entry time.")
        elif kind=='service.confirm':
            incident=find(state,'incidents',payload.get('incidentId')); contact=find(state,'contacts',payload.get('contactId'))
            if incident['status']!='approved' or contact['type']!='mechanic': raise Conflict('An approved plan and a saved mechanic are required.')
            when=text(payload,'when',10,80)
            try: datetime.fromisoformat(when)
            except ValueError: raise ValueError('Enter an actual service date and time.')
            if any(s['incidentId']==incident['id'] for s in state['services']): raise Conflict('A confirmed service already exists for this incident.')
            service={'id':uid(),'incidentId':incident['id'],'machineId':incident['machineId'],'contactId':contact['id'],'when':when,'confirmation':text(payload,'confirmation',5,500),'status':'confirmed','createdAt':stamp()}
            state['services'].append(service); incident['plan']['bookingStatus']='confirmed_manually'; result['service']=service; event(state,incident['machineId'],'Service confirmed by owner',f'{contact["name"]} · {when}. {service["confirmation"]}')
        elif kind=='device.pair':
            role=payload.get('role','owner')
            if role not in ['owner','operator']: raise ValueError('Choose owner or operator access.')
            code=f'{secrets.randbelow(1000000):06d}'; expires=time.time()+300
            db.execute('DELETE FROM pair_codes WHERE expires<?',(time.time(),)); db.execute('INSERT INTO pair_codes VALUES (?,?,?)',(fingerprint(code.encode()),expires,role))
            result['pairing']={'code':code,'expiresAt':expires,'role':role}
        elif kind=='device.revoke':
            device_id=text(payload,'id',1,100); db.execute('UPDATE devices SET revoked=1 WHERE id=?',(device_id,)); db.execute("UPDATE live_sessions SET status='revoked' WHERE device_id=?",(device_id,))
        elif kind=='live.start':
            machine=find(state,'machines',payload.get('machineId')); mode=payload.get('mode')
            if machine.get('demo'): raise Conflict('Select a real machine for live listening.')
            if mode!=machine['mode']: raise Conflict('Select the current machine load before starting.')
            ready=bool(baseline(normal_rows(state,machine['id'],mode)))
            if not ready:
                if payload.get('learnNormal') is not True: raise Conflict('Finish normal calibration at the current load first.')
                if payload.get('confirmedNormal') is not True: raise ValueError('Confirm the machine is operating normally before guided learning.')
            db.execute("UPDATE live_sessions SET status='interrupted' WHERE last_seen<? AND status IN ('listening','calibrating')",(time.time()-45,))
            if db.execute("SELECT 1 FROM live_sessions WHERE status IN ('listening','calibrating') AND (device_id=? OR machine_id=?)",(actor['id'],machine['id'])).fetchone(): raise Conflict('Stop the existing device or machine session first.')
            phase='listening' if ready else 'calibrating'
            now=time.time(); session={'id':uid(),'machineId':machine['id'],'deviceId':actor['id'],'mode':mode,'status':phase,'createdAt':now,'lastSeen':now}
            db.execute('INSERT INTO live_sessions (id,machine_id,device_id,mode,status,created_at,last_seen) VALUES (?,?,?,?,?,?,?)',(session['id'],machine['id'],actor['id'],mode,phase,now,now))
            event(state,machine['id'],'Live listening started' if ready else 'Guided normal learning started',f'{actor["name"]} · {mode}'); result['session']=session
        elif kind=='live.stop':
            session=db.execute('SELECT * FROM live_sessions WHERE id=?',(payload.get('id'),)).fetchone()
            if not session or session['device_id']!=actor['id']: raise Conflict('Live session is not owned by this device.')
            db.execute("UPDATE live_sessions SET status='stopped',last_seen=? WHERE id=?",(time.time(),session['id'])); event(state,session['machine_id'],'Live listening stopped','Microphone monitoring session ended.')
        elif kind=='live.quality':
            session=db.execute('SELECT * FROM live_sessions WHERE id=?',(payload.get('id'),)).fetchone()
            if not session or session['device_id']!=actor['id'] or session['status'] not in ['listening','calibrating']: raise Conflict('This listening session is no longer active.')
            reason=text(payload,'reason',1,300)
            db.execute('UPDATE live_sessions SET quality_gap=?,last_seen=? WHERE id=?',(stamp(),time.time(),session['id']))
            result['quality']={'accepted':False,'reason':reason}
        elif kind in ['legacy.import','demo.load']:
            incoming=payload.get('state')
            if not isinstance(incoming,dict): raise ValueError('Choose a valid workshop export.')
            if kind=='legacy.import' and (state['machines'] or state['recordings']): raise Conflict('Server already contains a workshop. Local history remains in this browser.')
            ids={m['id'] for m in state['machines']}
            for machine in incoming.get('machines',[]):
                if machine.get('id') in ids or machine.get('type') not in TYPES or machine.get('mode') not in MODES: raise ValueError('Invalid or duplicate imported machine.')
                text(machine,'name',1,80); text(machine,'id',1,100)
                if kind=='demo.load' and machine.get('demo') is not True: raise ValueError('Example imports must be marked synthetic.')
                state['machines'].append(machine); ids.add(machine['id'])
            for table in ['recordings','incidents','events']:
                rows=incoming.get(table,[])
                if not isinstance(rows,list) or len(rows)>10000: raise ValueError('Import is too large.')
                for row in rows:
                    text(row,'id',1,100)
                    if row.get('machineId') is not None and row['machineId'] not in ids: raise ValueError('Imported history references an unknown machine.')
                    if table=='recordings':
                        if row.get('mode') not in MODES or row.get('kind') not in ['monitor','baseline']: raise ValueError('Invalid imported pulse.')
                        features=row.get('features',{}); vector=features.get('vector',[])
                        if len(vector)!=8 or not all(isinstance(v,(int,float)) and math.isfinite(v) for v in vector): raise ValueError('Invalid legacy features.')
                        row={**row,'analysisSource':'legacy-import'}
                    state[table].append(row)
            event(state,None,'Workshop history imported','Legacy records retain their provenance. New microphone audio is analyzed by the backend.')
        else: raise ValueError('Unknown command.')
        store.save(db,state); result['state']={**store.state(db),'access':actor}; store.remember(db,command_id,digest,result)
        return result
