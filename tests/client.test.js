import test from 'node:test';
import assert from 'node:assert/strict';
import {request,sendPulse} from '../public/client.js';

test('a storage outage is retryable so original audio can enter the offline queue',async()=>{
  const original=globalThis.fetch;
  try{
    globalThis.fetch=async()=>new Response(JSON.stringify({error:'Workshop storage is temporarily unavailable.'}),{status:503,headers:{'Content-Type':'application/json'}});
    await assert.rejects(request('/api/machines/test/pulses',{method:'POST'}),error=>error.status===503&&error.network===true);
    globalThis.fetch=async()=>new Response(JSON.stringify({error:'The machine load changed.'}),{status:409,headers:{'Content-Type':'application/json'}});
    await assert.rejects(request('/api/machines/test/pulses',{method:'POST'}),error=>error.status===409&&!error.network);
  }finally{globalThis.fetch=original;}
});

test('voice outbox replay sends its original Blob, command ID and capture time to voice notes',async()=>{
  const original=globalThis.fetch,blob=new Blob(['synthetic voice'],{type:'audio/wav'}),pulse={id:'stable-voice-id',machineId:'machine / 1',kind:'voice',mode:'standard',source:'upload',capturedAt:'2026-12-07T10:00:00.000Z',blob};
  const calls=[];
  try {
    globalThis.fetch=async(path,options)=>{calls.push({path,options});return new Response(JSON.stringify({state:{revision:7},event:{kind:'voice'}}),{status:200});};
    for(let attempt=0;attempt<2;attempt++)assert.equal((await sendPulse(pulse)).state.revision,7);
    for(const {path,options} of calls) {
      assert.equal(path,'/api/machines/machine%20%2F%201/voice-notes');assert.equal(options.method,'POST');assert.equal(options.body,blob);
      assert.deepEqual(options.headers,{'Content-Type':'audio/wav','X-Command-Id':'stable-voice-id','X-Captured-At':pulse.capturedAt});
    }
  } finally {globalThis.fetch=original;}
});

test('machine pulse outbox replay retains its analysis endpoint and profile headers',async()=>{
  const original=globalThis.fetch,blob=new Blob(['synthetic pulse']);
  try {
    globalThis.fetch=async(path,options)=>{
      assert.equal(path,'/api/machines/motor/pulses');assert.equal(options.body,blob);assert.equal(options.headers['X-Pulse-Kind'],'monitor');assert.equal(options.headers['X-Profile'],'standard');
      return new Response(JSON.stringify({state:{revision:8}}),{status:200});
    };
    assert.equal((await sendPulse({id:'pulse-id',machineId:'motor',kind:'monitor',mode:'standard',source:'upload',blob})).state.revision,8);
  } finally {globalThis.fetch=original;}
});
