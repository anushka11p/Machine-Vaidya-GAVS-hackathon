import { createMachine, emptyState, addMeasurement, addEvent, draftPlan, decidePlan, completeRepair } from './core.js';
import { extractFeatures } from './signal.js';

export function syntheticPulse(changed=false,variation=0) {
  const rate=16000,pcm=new Float32Array(rate*3);
  for(let i=0;i<pcm.length;i++) {
    const t=i/rate;
    pcm[i]=0.12*Math.sin(2*Math.PI*(250+variation)*t)+0.045*Math.sin(2*Math.PI*500*t)+(changed?0.12*Math.sin(2*Math.PI*1800*t):0.002*Math.sin(2*Math.PI*1800*t));
  }
  return {pcm,sampleRate:rate};
}
export function demoState() {
  let state=emptyState();
  const inputs=[['Loom 07','Powerloom','Weaving shed'],['Flour mill 02','Flour mill','Processing floor'],['Pump 01','Pump','Water station'],['Loom 08','Powerloom','Weaving shed']];
  const normal=[-1,0,1].map(v=>{const pulse=syntheticPulse(false,v);return extractFeatures(pulse.pcm,pulse.sampleRate);});
  const changed=syntheticPulse(true),abnormal=extractFeatures(changed.pcm,changed.sampleRate);
  for(let index=0;index<inputs.length;index++) {
    const [name,type,location]=inputs[index];
    const machine=createMachine({name,type,location,mode:'standard',window:'After the evening shift · confirm with owner',demo:true});
    state.machines.push(machine);
    for(let i=0;i<(index===3?1:3);i++) state=addMeasurement(state,{machineId:machine.id,features:normal[i],kind:'baseline',source:'synthetic'});
    if(index<3) for(let i=0;i<6;i++) state=addMeasurement(state,{machineId:machine.id,features:index===0 && i>=3?abnormal:normal[i%3],kind:'monitor',source:'synthetic'});
  }
  // Synthetic session dates illustrate history; they are not field observations or evidence of warning lead time.
  state.recordings.forEach((r,index)=>r.createdAt=new Date(Date.now()-(state.recordings.length-index)*3600000).toISOString());
  state.events.forEach((event,index)=>event.createdAt=new Date(Date.now()-(state.events.length-index)*3600000).toISOString());
  addEvent(state,null,'Demo workshop loaded','All four example machines use synthetic sound. Add your own machine to collect real recordings.');
  return state;
}

export function showcaseState() {
  let state=emptyState();
  const machines=[
    ['loom-07','Loom 07','Powerloom','Weaving shed','attention'],
    ['loom-08','Loom 08','Powerloom','Weaving shed','learning'],
    ['mill-02','Flour mill 02','Flour mill','Processing floor','normal'],
    ['pump-01','Pump 01','Pump','Water station','approved'],
    ['motor','Workshop motor','Machine shop','Machine shop','verification'],
  ];
  const features=changed=>{
    const {pcm,sampleRate}=syntheticPulse(changed);
    return extractFeatures(pcm,sampleRate);
  };
  const normal=features(false),changed=features(true);
  const yesterday=new Date(Date.now()-86400000).toISOString();
  for(const [id,name,type,location,stage] of machines) {
    state.machines.push({...createMachine({name,type,location,mode:'standard',demo:true}),id,
      setup:{service:'recent',secondHand:'no',symptoms:'no'}});
    for(let i=0;i<(stage==='learning'?1:3);i++) {
      state=addMeasurement(state,{machineId:id,features:normal,kind:'baseline',source:'synthetic'});
      state.recordings.at(-1).createdAt=yesterday;
    }
    if(stage==='learning')continue;
    for(let i=0;i<3;i++) {
      state=addMeasurement(state,{machineId:id,features:stage==='normal'?normal:changed,kind:'monitor',source:'synthetic'});
      if(i<2)state.recordings.at(-1).createdAt=yesterday;
    }
    const incident=state.incidents.find(row=>row.machineId===id);
    if(!incident)continue;
    incident.id='repair-'+id;
    state=draftPlan(state,incident.id,{window:'After the evening shift',parts:'Inspect mounting and alignment first'});
    if(stage==='approved'||stage==='verification')state=decidePlan(state,incident.id,'approve');
    if(stage==='verification')state=completeRepair(state,incident.id,'Mounting tightened. Recheck at the same load.');
  }
  for(const machine of state.machines)machine.demo=false;
  for(const recording of state.recordings)recording.simulation=true;
  return state;
}
