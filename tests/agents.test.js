import test from 'node:test';
import assert from 'node:assert/strict';
import {requestLocalAdvice} from '../public/agents.js';
test('local advice sends only an incident ID and language; server supplies evidence',async()=>{
  const result=await requestLocalAdvice('incident/1','kn',async(url,options)=>{
    assert.equal(url,'/api/incidents/incident%2F1/advice');assert.deepEqual(JSON.parse(options.body),{language:'kn'});
    return {ok:true,json:async()=>({advice:{source:'local_model'},state:{}})};
  });assert.equal(result.advice.source,'local_model');
});
test('local inference failure cannot become a saved proposal',async()=>{
  await assert.rejects(()=>requestLocalAdvice('i','en',async()=>({ok:false,json:async()=>({error:'Local model unavailable'})})),/unavailable/);
});
