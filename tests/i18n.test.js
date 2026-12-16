import test from 'node:test';
import assert from 'node:assert/strict';
import {t,setLanguage} from '../public/i18n.js';
import {renderWorkshop} from '../public/ui.js';

test('submission workshops are visibly labelled in every language and ordinary workshops stay clean',()=>{
  const state={machines:[],incidents:[],recordings:[],events:[],settings:{language:'en',presentation:'submission-demo'}};
  for(const lang of ['en','hi','kn']){
    state.settings.language=lang;setLanguage(lang);
    const html=renderWorkshop(state,{route:'overview',search:'',connected:true});
    assert.match(html,/submission-demo/);assert(html.includes(t('Demo workshop · Simulated audio')));
  }
  delete state.settings.presentation;setLanguage('en');state.settings.language='en';
  assert.doesNotMatch(renderWorkshop(state,{route:'overview',search:'',connected:true}),/submission-demo/);
});

test('translated templates preserve supplied values and unknown placeholders',()=>{
  setLanguage('hi');
  assert.equal(t('Take a pulse · {name}',{name:'Fan'}),'आवाज़ की जाँच · Fan');
  assert.equal(t('Take a pulse · Fan'),'आवाज़ की जाँच · Fan');
  assert.equal(t('custom {note}'),'custom {note}');
  setLanguage('en');
});

test('changing interface language preserves literal owner plan fields',()=>{
  const machine={id:'machine-1',name:'Fan',type:'Fan',location:'Other',mode:'standard',window:'After shift; time to be confirmed'};
  const incident={id:'incident-1',machineId:machine.id,status:'draft',evidence:{mode:'standard',score:4,band:'high'},plan:{window:'Fan',mechanic:'Suresh',parts:'Pump'}};
  const state={machines:[machine],incidents:[incident],recordings:[],events:[],settings:{language:'hi'}};
  setLanguage('hi');
  const html=renderWorkshop(state,{route:'plans/incident-1',search:'',connected:true,connection:{ai:{ready:true}}});
  assert.match(html,/name="window"[^>]*value="Fan"/);
  assert.match(html,/name="parts"[^>]*>Pump<\/textarea>/);
  assert.match(html,/translate="no"[^>]*>Fan<\/a>/);
  setLanguage('en');
});

test('saved advice remains readable after approval in another interface language',()=>{
  setLanguage('hi');
  const state={machines:[{id:'m',name:'Fan',type:'Fan',mode:'standard'}],recordings:[],events:[],settings:{language:'hi'},incidents:[{id:'i',machineId:'m',status:'approved',evidence:{mode:'standard',score:4,band:'high'},plan:{window:'Fan',mechanic:'Suresh',parts:'Pump',advisory:'Check mounting before replacing parts.',localAdvice:{language:'en',model:'Lyzr',advisories:{watch:'Check mounting before replacing parts.',planner:'Arrange an inspection.',parts:'Confirm part specifications.',manager:'Owner approval required.'}}}}]};
  const html=renderWorkshop(state,{route:'plans/i',search:'',connected:true});
  assert.match(html,/Check mounting before replacing parts\./);assert.match(html,/English/);assert.doesNotMatch(html,/data-action="agent"/);
  setLanguage('en');
});

test('selected repairs exclude other machines and the list does not expand every plan',()=>{
 setLanguage('en');const state={machines:[{id:'m1',name:'Selected pump',type:'Pump',mode:'standard'},{id:'m2',name:'Other loom',type:'Powerloom',mode:'standard'}],recordings:[],events:[],settings:{language:'en'},incidents:[{id:'i1',machineId:'m1',status:'approved',evidence:{mode:'standard'},plan:{window:'After shift',mechanic:'A',parts:'Inspect first'}},{id:'i2',machineId:'m2',status:'detected',evidence:{mode:'standard'}}]};
 const html=renderWorkshop(state,{route:'plans/i1',search:'',connected:true});assert.match(html,/Selected pump/);assert.doesNotMatch(html,/Other loom/);assert.equal((html.match(/class="plan-card /g)||[]).length,1);assert.doesNotMatch(html,/<details class="plan-proposal" open/);assert.doesNotMatch(html,/plan-lifecycle/);assert.match(html,/data-action="repair"/);
 const list=renderWorkshop(state,{route:'plans',search:'',connected:true});assert.equal((list.match(/class="repair-row"/g)||[]).length,2);assert.doesNotMatch(list,/class="plan-card /);
});

test('daily checks stay visible before calibration without showing false completion',()=>{
 const state={machines:[{id:'m',name:'Fan',type:'Fan',mode:'standard'}],recordings:[],incidents:[],events:[],settings:{language:'en'}};
 for(const lang of ['en','hi','kn']){setLanguage(lang);state.settings.language=lang;const html=renderWorkshop(state,{route:'overview',search:'',connected:true});assert.match(html,/round-card/);assert(html.includes(t('Daily checks start after three normal recordings.')));assert(!html.includes(t('Every machine checked today')));assert.doesNotMatch(html,/NaN|0\/0/);}
 setLanguage('en');
});
