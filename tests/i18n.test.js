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
  const html=renderWorkshop(state,{route:'plans',search:'',connected:true,connection:{ai:{ready:true}}});
  assert.match(html,/name="window"[^>]*value="Fan"/);
  assert.match(html,/name="parts"[^>]*>Pump<\/textarea>/);
  assert.match(html,/translate="no"[^>]*>Fan<\/a>/);
  setLanguage('en');
});

test('saved advice remains readable after approval in another interface language',()=>{
  setLanguage('hi');
  const state={machines:[{id:'m',name:'Fan',type:'Fan',mode:'standard'}],recordings:[],events:[],settings:{language:'hi'},incidents:[{id:'i',machineId:'m',status:'approved',evidence:{mode:'standard',score:4,band:'high'},plan:{window:'Fan',mechanic:'Suresh',parts:'Pump',advisory:'Check mounting before replacing parts.',localAdvice:{language:'en',model:'Lyzr',advisories:{watch:'Check mounting before replacing parts.',planner:'Arrange an inspection.',parts:'Confirm part specifications.',manager:'Owner approval required.'}}}}]};
  const html=renderWorkshop(state,{route:'plans',search:'',connected:true});
  assert.match(html,/Check mounting before replacing parts\./);assert.match(html,/English/);assert.doesNotMatch(html,/data-action="agent"/);
  setLanguage('en');
});
