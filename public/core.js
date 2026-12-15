import { buildBaseline, scoreFeatures, validFeatures } from './signal.js';

export const MODES = {low:'Low load', standard:'Standard load', high:'High load'};
export const TYPES = ['Powerloom','Flour mill','Pump','Machine shop','Fan','Vehicle engine','Other'];
const stamp=()=>new Date().toISOString();
const id=()=>crypto.randomUUID();
const clone=state=>structuredClone(state);
export const emptyState=()=>({version:1,machines:[],recordings:[],incidents:[],events:[],settings:{language:'en'}});
export function createMachine(input) {
  const name=String(input.name??'').trim();
  if(!name || name.length>80) throw new Error('Machine name must contain 1–80 characters.');
  if(!Object.hasOwn(MODES,input.mode)) throw new Error('Choose a valid operating profile.');
  if(!TYPES.includes(input.type)) throw new Error('Choose a machine type.');
  return {id:id(),name,type:input.type,location:String(input.location??'').trim().slice(0,80),mode:input.mode,window:String(input.window||'After shift; time to be confirmed').slice(0,120),demo:!!input.demo,createdAt:stamp()};
}
export function addEvent(state,machineId,title,detail='') {
  state.events.push({id:id(),machineId,title,detail,createdAt:stamp()});
}
export function baselineFor(state,machine) {
  const rows=state.recordings.filter(r=>r.machineId===machine.id && r.mode===machine.mode && r.kind==='baseline');
  return rows.length>=3 ? buildBaseline(rows.map(r=>r.features)) : null;
}
export function activeIncident(state,machineId) {
  return state.incidents.find(i=>i.machineId===machineId && i.status!=='resolved');
}
export function statusFor(state,machineId) {
  const machine=state.machines.find(m=>m.id===machineId);
  if(!machine) throw new Error('Machine not found.');
  const incident=activeIncident(state,machineId);
  if(incident) {
    const key=incident.status==='awaiting_verification'?'verify':incident.status==='approved'?'planned':'attention';
    return {key,label:{verify:'Verify repair',planned:'Plan approved',attention:'Needs attention'}[key]};
  }
  if(machine.alertPause?.mode===machine.mode&&new Date(machine.alertPause.until)>new Date())return {key:'watch',label:'Repeated alerts paused'};
  const ready=state.access?.role==='viewer'
    ? state.recordings.filter(r=>r.machineId===machineId&&r.mode===machine.mode&&r.kind==='baseline').length>=3
    : !!baselineFor(state,machine);
  if(!ready) return {key:'learning',label:'Learning normal'};
  const last=state.recordings.filter(r=>r.machineId===machineId && r.mode===machine.mode && r.kind==='monitor').at(-1);
  if(last&&!machine.demo&&(!Number.isFinite(Date.parse(last.capturedAt||last.createdAt))||Date.now()-Date.parse(last.capturedAt||last.createdAt)>30*60*1000))return {key:'watch',label:'Check again'};
  return last ? {key:last.result.abnormal?'watch':'normal',label:last.result.abnormal?'Recheck needed':'No unusual change'} : {key:'ready',label:'Ready for pulse check'};
}
export function addMeasurement(state,input) {
  validFeatures(input.features);
  if(!['baseline','monitor'].includes(input.kind)) throw new Error('Choose a baseline or monitoring pulse.');
  if(!['upload','microphone','synthetic'].includes(input.source)) throw new Error('Unknown recording source.');
  const next=clone(state),machine=next.machines.find(m=>m.id===input.machineId);
  if(!machine) throw new Error('Machine not found.');
  if(input.source==='synthetic' && !machine.demo) throw new Error('Synthetic pulses are available only for demo machines.');
  if(input.kind==='baseline' && activeIncident(next,machine.id)) throw new Error('Resolve the current incident before changing the baseline.');
  const baseline=baselineFor(next,machine);
  if(input.kind==='monitor' && !baseline) throw new Error('Collect three normal baseline sessions for this operating profile first.');
  const recording={id:id(),machineId:machine.id,mode:machine.mode,features:input.features,kind:input.kind,source:input.source,createdAt:stamp(),audioId:input.audioId||null,result:input.kind==='monitor'?scoreFeatures(input.features,baseline):null};
  next.recordings.push(recording);
  addEvent(next,machine.id,input.kind==='baseline'?'Normal pulse saved':'Pulse check saved',recording.result?`Deviation ${recording.result.score.toFixed(2)} · ${recording.result.band}`:'Operator-confirmed normal operation');
  if(input.kind==='monitor') {
    const active=activeIncident(next,machine.id);
    if(active?.status==='awaiting_verification' && active.evidence.mode===machine.mode && !recording.result.abnormal) {
      active.status='resolved';active.resolvedAt=stamp();active.verificationId=recording.id;
      addEvent(next,machine.id,'Repair verified','A follow-up pulse returned below the demo warning threshold.');
    } else if(!active && recording.result.abnormal) {
      const resolved=next.incidents.filter(i=>i.machineId===machine.id && i.status==='resolved').at(-1);
      const start=resolved?next.recordings.findIndex(r=>r.id===resolved.verificationId)+1:0;
      const tail=next.recordings.slice(start).filter(r=>r.machineId===machine.id && r.kind==='monitor').slice(-3);
      if(tail.length===3 && tail.every(r=>r.mode===machine.mode && r.result?.abnormal)) {
        next.incidents.push({id:id(),machineId:machine.id,status:'detected',createdAt:stamp(),evidence:{score:recording.result.score,band:recording.result.band,mode:machine.mode,recordingIds:tail.map(r=>r.id)},plan:null});
        addEvent(next,machine.id,'Persistent change detected','Three consecutive compatible pulse checks crossed the demo threshold.');
      }
    }
  }
  return next;
}
export function draftPlan(state,incidentId,input={}) {
  const next=clone(state),incident=next.incidents.find(i=>i.id===incidentId);
  if(!incident || !['detected','draft','deferred'].includes(incident.status)) throw new Error('This incident cannot receive a new plan.');
  const machine=next.machines.find(m=>m.id===incident.machineId);
  const window=String(input.window||machine.window).trim().slice(0,120);
  if(!window) throw new Error('Add an inspection window before saving the proposal.');
  incident.plan={mechanic:String(input.mechanic||'Owner to assign').trim().slice(0,100)||'Owner to assign',window,parts:String(input.parts||'Confirm part requirement after inspection').trim().slice(0,200),bookingStatus:'not_requested',source:'local',advisory:null};
  incident.status='draft';
  addEvent(next,machine.id,'Inspection plan drafted','Availability and part requirements need confirmation.');
  return next;
}
export function decidePlan(state,incidentId,decision) {
  const next=clone(state),incident=next.incidents.find(i=>i.id===incidentId);
  if(!incident?.plan) throw new Error('Draft an inspection plan before approval.');
  if(!['approve','defer'].includes(decision)) throw new Error('Unknown owner decision.');
  if(incident.status==='approved' && decision==='approve') return next;
  if(!['draft','deferred'].includes(incident.status)) throw new Error('This plan has already moved to another stage.');
  incident.status=decision==='approve'?'approved':'deferred';incident.decidedAt=stamp();
  addEvent(next,incident.machineId,decision==='approve'?'Owner approved the plan':'Owner deferred the plan','No mechanic or parts dealer has been contacted by this app.');
  return next;
}
export function completeRepair(state,incidentId,notes) {
  if(typeof notes!=='string' || notes.trim().length<5 || notes.length>2000) throw new Error('Add repair notes with 5–2000 characters.');
  const next=clone(state),incident=next.incidents.find(i=>i.id===incidentId);
  if(incident?.status!=='approved') throw new Error('An approved plan is required to log the repair.');
  incident.status='awaiting_verification';incident.repairNotes=notes.trim();incident.repairedAt=stamp();
  addEvent(next,incident.machineId,'Repair logged; verification needed',notes.trim());
  return next;
}

export function explanation(machine,incident,language='en') {
  const messages={
  "changed": {
    "en": "Its sound changed in three checks at the same load. Ask a mechanic to inspect it. This does not confirm a specific fault. You decide whether to stop the machine.",
    "hi": "एक ही लोड पर लगातार तीन जाँचों में आवाज़ बदली है। मैकेनिक से जाँच करवाएँ। इससे किसी खास खराबी की पुष्टि नहीं होती। मशीन रोकने का निर्णय आपका है।",
    "kn": "ಅದೇ ಲೋಡ್‌ನಲ್ಲಿ ಸತತ ಮೂರು ಪರೀಕ್ಷೆಗಳಲ್ಲಿ ಶಬ್ದ ಬದಲಾಗಿದೆ. ಮೆಕ್ಯಾನಿಕ್ ಮೂಲಕ ಪರಿಶೀಲಿಸಿ. ಇದು ನಿರ್ದಿಷ್ಟ ದೋಷವನ್ನು ದೃಢಪಡಿಸುವುದಿಲ್ಲ. ಯಂತ್ರ ನಿಲ್ಲಿಸುವ ನಿರ್ಧಾರ ನಿಮ್ಮದು."
  },
  "approved": {
    "en": "The inspection plan is approved. Confirm the visit with your mechanic. After the repair, save what was found and fixed.",
    "hi": "जाँच की योजना मंज़ूर है। मैकेनिक से आने का समय तय करें। मरम्मत के बाद क्या पाया और ठीक किया, वह सेव करें।",
    "kn": "ಪರಿಶೀಲನೆ ಯೋಜನೆ ಅನುಮೋದಿಸಲಾಗಿದೆ. ಮೆಕ್ಯಾನಿಕ್ ಭೇಟಿ ಸಮಯ ದೃಢಪಡಿಸಿ. ದುರಸ್ತಿ ನಂತರ ಕಂಡುಬಂದ ಸಮಸ್ಯೆ ಮತ್ತು ಮಾಡಿದ ಕೆಲಸ ದಾಖಲಿಸಿ."
  },
  "verification": {
    "en": "Repair notes are saved. Record a fresh sound check at the same load to verify recovery. The repair is not verified yet.",
    "hi": "मरम्मत की जानकारी सेव है। पुष्टि के लिए उसी लोड पर नई आवाज़ रिकॉर्ड करें। मरम्मत की पुष्टि अभी बाकी है।",
    "kn": "ದುರಸ್ತಿ ಮಾಹಿತಿ ಉಳಿದಿದೆ. ದೃಢಪಡಿಸಲು ಅದೇ ಲೋಡ್‌ನಲ್ಲಿ ಹೊಸ ಶಬ್ದ ರೆಕಾರ್ಡ್ ಮಾಡಿ. ದುರಸ್ತಿ ಇನ್ನೂ ದೃಢಪಟ್ಟಿಲ್ಲ."
  },
  "verified": {
    "en": "The check after the repair was within the learned normal range. Continue regular sound checks.",
    "hi": "मरम्मत के बाद की जाँच में आवाज़ सीखी हुई सामान्य सीमा में थी। आगे भी नियमित जाँच करें।",
    "kn": "ದುರಸ್ತಿ ನಂತರದ ಪರೀಕ್ಷೆಯಲ್ಲಿ ಶಬ್ದ ಕಲಿತ ಸಾಮಾನ್ಯ ಮಿತಿಯಲ್ಲಿತ್ತು. ನಿಯಮಿತ ಶಬ್ದ ಪರೀಕ್ಷೆ ಮುಂದುವರಿಸಿ."
  },
  "reviewed": {
    "en": "This alert was closed after owner review. A repair has not been verified.",
    "hi": "मालिक की जाँच के बाद चेतावनी बंद हुई। मरम्मत की पुष्टि नहीं हुई है।",
    "kn": "ಮಾಲೀಕರ ಪರಿಶೀಲನೆ ನಂತರ ಎಚ್ಚರಿಕೆ ಮುಚ್ಚಲಾಗಿದೆ. ದುರಸ್ತಿ ದೃಢಪಟ್ಟಿಲ್ಲ."
  }
};
  const phase=incident.resolution==='owner_review'?'reviewed':incident.status==='resolved'&&incident.verificationId?'verified':incident.status==='awaiting_verification'?'verification':incident.status==='approved'?'approved':'changed';
  return `${machine.name}: ${messages[phase][language]||messages[phase].en}`;
}
