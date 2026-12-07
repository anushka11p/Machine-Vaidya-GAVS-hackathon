import test from 'node:test';
import assert from 'node:assert/strict';
import { createMachine, emptyState, addMeasurement, statusFor, draftPlan, decidePlan, completeRepair, explanation } from '../public/core.js';

test('condition explanations follow repair stage and preserve original evidence',()=>{
  const machine={name:'Fan 1'},evidence={score:12.345,mode:'standard',band:'high'};
  const detected={status:'detected',evidence};
  assert.match(explanation(machine,detected),/three checks/);
  assert.doesNotMatch(explanation(machine,detected),/12\.345|deviation score|strongest/);
  assert.match(explanation(machine,{...detected,status:'approved'}),/plan is approved/);
  assert.match(explanation(machine,{...detected,status:'awaiting_verification'}),/not verified yet/);
  assert.doesNotMatch(explanation(machine,{...detected,status:'awaiting_verification'}),/Ask a mechanic/);
  assert.match(explanation(machine,{...detected,status:'resolved',verificationId:'fresh-check'}),/check after the repair/);
  for(const language of ['hi','kn'])assert(!/[A-Za-z]{3,}/.test(explanation({name:'7'},detected,language)));
  assert.deepEqual(detected.evidence,evidence);
});

const feature = (changed = false) => ({ vector: [ -2, -3, -3, changed ? 2 : -3, -3, -3, -3, -3 ], rms:0.12, peak:0.2, clipping:0, duration:30, dominantHz:changed ? 900 : 250, waveform:[0,0.1,-0.1] });
function setup() {
  let state = emptyState();
  const machine = createMachine({ name:'Loom 7', type:'Powerloom', location:'Shed A', mode:'standard' });
  state.machines.push(machine);
  for (let i=0; i<3; i++) state = addMeasurement(state, {machineId:machine.id, features:feature(), kind:'baseline', source:'upload'});
  return {state, machine};
}
const check = (state, machine, changed=true, kind='monitor') => addMeasurement(state, { machineId:machine.id, features:feature(changed), kind, source:'upload' });

test('registration rejects empty names and unsupported operating profiles', () => {
  assert.throws(() => createMachine({name:'  ',type:'Powerloom',mode:'standard'}), /name/i);
  assert.throws(() => createMachine({name:'Loom',type:'Powerloom',mode:'unknown'}), /profile/i);
});
test('learning and persistence use distinct pulse sessions and do not duplicate incidents', () => {
  let {state,machine} = setup();
  assert.equal(statusFor(state,machine.id).key, 'ready');
  state = check(state,machine);
  assert.equal(state.incidents.length,0);
  assert.equal(statusFor(state,machine.id).key,'watch');
  state = check(state,machine); state = check(state,machine);
  assert.equal(state.incidents.length,1);
  state = check(state,machine);
  assert.equal(state.incidents.length,1);
  assert.equal(statusFor(state,machine.id).key,'attention');
});
test('a normal check breaks the anomaly streak', () => {
  let {state,machine} = setup();
  state = check(state,machine); state = check(state,machine);
  state = check(state,machine,false); state = check(state,machine);
  assert.equal(state.incidents.length,0);
});
test('another operating profile cannot borrow a baseline', () => {
  const {state,machine} = setup();
  state.machines[0].mode='high';
  assert.equal(statusFor(state,machine.id).key,'learning');
  assert.throws(() => check(state,machine), /baseline/i);
});
test('approval is idempotent, never equals booking and requires a draft', () => {
  let {state,machine} = setup();
  for(let i=0;i<3;i++) state = check(state,machine);
  const id = state.incidents[0].id;
  assert.throws(() => decidePlan(state,id,'approve'), /plan/i);
  state = draftPlan(state,id,{mechanic:'Suresh',window:'After shift'});
  state = decidePlan(state,id,'approve');
  assert.equal(state.incidents[0].status,'approved');
  assert.equal(state.incidents[0].plan.bookingStatus,'not_requested');
  const count=state.events.length;
  state = decidePlan(state,id,'approve');
  assert.equal(state.events.length,count);
});
test('repair needs notes and a later normal measurement to close the incident', () => {
  let {state,machine} = setup();
  for(let i=0;i<3;i++) state=check(state,machine);
  const id=state.incidents[0].id;
  state=draftPlan(state,id,{}); state=decidePlan(state,id,'approve');
  assert.throws(()=>completeRepair(state,id,''),/notes/i);
  state=completeRepair(state,id,'Mechanic tightened loose mounting.');
  assert.equal(state.incidents[0].status,'awaiting_verification');
  state=check(state,machine);
  assert.equal(state.incidents[0].status,'awaiting_verification');
  state=check(state,machine,false);
  assert.equal(state.incidents[0].status,'resolved');
  assert.equal(statusFor(state,machine.id).key,'normal');
});
test('monitoring never updates normal calibration', () => {
  let {state,machine} = setup();
  for(let i=0;i<4;i++) state=check(state,machine);
  assert.equal(state.recordings.filter(r=>r.kind==='baseline').length,3);
});
test('inspection proposal rejects a whitespace-only maintenance window',()=>{
  let {state,machine}=setup();
  for(let i=0;i<3;i++) state=check(state,machine);
  assert.throws(()=>draftPlan(state,state.incidents[0].id,{window:'   '}),/window/i);
});

test('an old or undated normal sound check never appears current',()=>{
  let {state,machine}=setup();state=check(state,machine,false);
  assert.equal(statusFor(state,machine.id).key,'normal');
  const reading=state.recordings.at(-1);reading.createdAt=new Date(Date.now()-31*60*1000).toISOString();
  assert.deepEqual(statusFor(state,machine.id),{key:'watch',label:'Check again'});
  reading.createdAt='invalid';assert.equal(statusFor(state,machine.id).key,'watch');
});
