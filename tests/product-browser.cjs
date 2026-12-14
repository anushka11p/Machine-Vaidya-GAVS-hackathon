const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),folder=path.join(root,'test-results','product-'+Date.now());fs.mkdirSync(folder,{recursive:true});
const base='http://localhost:8771';
function wav(seconds,frequency){
  const rate=48000,count=rate*seconds,buf=Buffer.alloc(44+count*2);
  buf.write('RIFF');buf.writeUInt32LE(buf.length-8,4);buf.write('WAVEfmt ',8);buf.writeUInt32LE(16,16);buf.writeUInt16LE(1,20);buf.writeUInt16LE(1,22);buf.writeUInt32LE(rate,24);buf.writeUInt32LE(rate*2,28);buf.writeUInt16LE(2,32);buf.writeUInt16LE(16,34);buf.write('data',36);buf.writeUInt32LE(count*2,40);
  let phase=0;
  for(let i=0;i<count;i++){phase+=2*Math.PI*(typeof frequency==='function'?frequency(i/rate):frequency)/rate;buf.writeInt16LE(Math.round(Math.sin(phase)*.12*32767),44+i*2);}
  return buf;
}
const normal=path.join(folder,'normal.wav'),changed=path.join(folder,'changed.wav'),microphone=path.join(folder,'microphone.wav');
fs.writeFileSync(normal,wav(4,220));fs.writeFileSync(changed,wav(4,1800));fs.writeFileSync(microphone,wav(45,t=>t<8?220:1800));
const server=spawn('C:/Python313/python.exe',['server.py','--port','8771'],{cwd:root,env:{...process.env,MV_DATABASE:path.join(folder,'workshop.sqlite3'),MV_CONFIG_FILE:path.join(folder,'.env'),MV_ENV:'development',MV_STORAGE:'sqlite',AI_PROVIDER:'local',MV_DISABLE_MOBILE:'1'},stdio:['ignore','pipe','pipe']});
let serverLog='';server.stdout.on('data',b=>serverLog+=b);server.stderr.on('data',b=>serverLog+=b);
let browser,guidedBrowser;
(async()=>{
  for(let n=0;n<50;n++){try {if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,200));}
  browser=await chromium.launch({headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-audio-capture=${microphone}`]});
  const context=await browser.newContext({permissions:['microphone'],viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const state=async()=>await (await context.request.get(base+'/api/workshop')).json();
  await page.goto(base);await page.getByRole('heading',{name:'Workshop overview',exact:true}).waitFor();
  assert.equal((await state()).machines.length,0,'a new backend must not silently create synthetic machines');
  await page.getByRole('button',{name:'Add machine',exact:true}).first().click();
  await page.getByLabel('Machine name',{exact:true}).fill('Workshop test motor');
  await page.getByLabel('Machine type',{exact:true}).selectOption('Fan');
  await page.getByLabel('Location',{exact:true}).fill('Test bench');
  await page.getByRole('button',{name:'Add machine',exact:true}).last().click();
  await page.getByRole('heading',{name:'Workshop test motor',exact:true}).waitFor();
  const machine=(await state()).machines[0];assert.equal(machine.demo,false);
  async function upload(kind,file){
    const button=kind==='baseline'?page.getByRole('button',{name:'Add normal pulse',exact:true}):page.getByRole('button',{name:'Take a pulse',exact:true});
    await button.click();await page.getByLabel('Upload audio recording',{exact:true}).setInputFiles(file);
    await page.getByRole('button',{name:'Analyze & save',exact:true}).waitFor({state:'visible'});
    await page.waitForFunction(()=>!document.querySelector('#save-pulse').disabled);
    if(kind==='baseline')await page.locator('#normal-confirm').check();
    if(await page.locator('#verification-confirm').count())await page.locator('#verification-confirm').check();
    await page.getByRole('button',{name:'Analyze & save',exact:true}).click();await page.locator('#dialog').waitFor({state:'hidden'});
  }
  for(let i=0;i<3;i++)await upload('baseline',normal);
  assert.equal((await state()).recordings.length,3);
  assert.equal((await state()).recordings[0].analysisSource,'server');
  await page.getByRole('link',{name:'Machines',exact:true}).click();
  await page.locator('.machine-table tbody tr').first().waitFor();
  assert.equal(await page.locator('.machine-table tbody tr').count(),1);
  assert.equal(await page.locator('.nav-group .nav-item').count(),5);
  await page.getByRole('link',{name:'Workshop test motor',exact:true}).click();
  const observer=await browser.newContext({viewport:{width:1024,height:800}}),other=await observer.newPage();await other.goto(base+'/#machines');
  await other.getByRole('heading',{name:'Machines',exact:true}).waitFor();await other.getByRole('link',{name:'Workshop test motor',exact:true}).waitFor();
  await page.getByText('Write a note',{exact:true}).click();await page.getByLabel('Operator observation',{exact:true}).fill('A new knocking sound at standard load');
  await page.getByRole('button',{name:'Save observation',exact:true}).click();
  await page.waitForFunction(()=>document.body.innerText.includes('Observation saved to the shared machine timeline'));
  assert((await state()).events.some(e=>e.detail.includes('knocking')));
  await other.goto(base+'/#machine/'+machine.id);await other.getByText('Timeline',{exact:true}).click();await other.getByText('A new knocking sound at standard load',{exact:true}).waitFor();
  // A real AudioWorklet reads controlled microphone PCM. API and model are never mocked.
  await page.getByRole('link',{name:'Start listening',exact:true}).click();await page.getByRole('button',{name:'Start live listening',exact:true}).click();
  await page.getByRole('button',{name:'Stop listening',exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector('.live-result')?.textContent==='Within learned range',{timeout:12000});
  assert.equal((await state()).recordings.filter(r=>r.sessionId)[0].result.abnormal,false,'unchanged startup microphone sound must stay normal');
  await page.waitForFunction(()=>document.querySelector('.live-result')?.textContent==='Change detected',{timeout:45000});
  await page.getByRole('link',{name:'Review inspection plan',exact:true}).waitFor({timeout:25000});
  await page.getByRole('button',{name:'Stop listening',exact:true}).click();
  await page.getByRole('button',{name:'Start live listening',exact:true}).waitFor();
  let workshop=await state();assert.equal(workshop.incidents.length,1);assert(workshop.recordings.some(r=>r.sessionId));
  assert.equal(workshop.incidents[0].diagnosis.confirmedFault,false);
  await page.screenshot({path:path.join(folder,'live-desktop.png'),fullPage:true});
  const incident=workshop.incidents[0];await page.goto(base+'/#plans/'+incident.id);
  const proposal=page.locator('form[data-form="plan"]');await proposal.locator('[name="window"]').fill('After evening shift');await proposal.locator('[name="mechanic"]').fill('Suresh');
  await proposal.locator('[type="submit"]').click();await page.waitForFunction(()=>document.body.innerText.includes('Inspection proposal saved'));
  await page.locator('[data-action="approve"]').click();
  await page.waitForFunction(()=>document.body.innerText.includes('Plan approved'));
  await page.getByText('Not requested by app',{exact:true}).waitFor();
  await page.evaluate(()=>{window.writeClipboard=navigator.clipboard.writeText.bind(navigator.clipboard);navigator.clipboard.writeText=()=>Promise.reject(new Error('Use manual copy for this isolated test'));});
  await page.locator('.plan-more > summary').click();await page.locator('[data-action="copy-plan"]').click();await page.getByRole('heading',{name:'Copy your inspection plan',exact:true}).waitFor();assert((await page.locator('#dialog textarea').inputValue()).includes('Suresh'));await page.getByRole('button',{name:'Close dialog',exact:true}).click();await page.evaluate(()=>{navigator.clipboard.writeText=window.writeClipboard;});
  await page.locator('[data-action="repair"]').click();await page.locator('[name="notes"]').fill('Loose mounting bolts found and tightened');await page.getByRole('button',{name:'Save repair notes',exact:true}).click();await page.locator('#dialog').waitFor({state:'hidden'});
  await page.goto(base+'/#machine/'+machine.id);await upload('monitor',normal);assert.equal((await state()).incidents[0].status,'resolved');
  // Offline pulse is persisted as a Blob and replayed exactly once after reconnect.
  await context.setOffline(true);await upload('monitor',normal);assert.equal(await page.getByRole('button',{name:'Sync 1 pending recordings',exact:true}).count(),1);
  const before=(await (await observer.request.get(base+'/api/workshop')).json()).recordings.length;
  await context.setOffline(false);await page.waitForFunction(()=>!document.body.innerText.includes('Sync 1 pending recordings'),{timeout:20000});
  assert.equal((await state()).recordings.length,before+1);
  await page.goto(base+'/#devices');await page.getByRole('button',{name:'Generate pairing code',exact:true}).click();assert.match(await page.locator('.pair-code').innerText(),/^\d{6}$/);await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  // SSE still updates other screens after the navigation cleanup.
  await page.goto(base+'/#machines');
  const remote=await observer.request.post(base+'/api/commands',{data:{id:'remote-sse-change',kind:'machine.create',payload:{name:'Remote SSE motor',type:'Fan',mode:'standard'}}});assert(remote.ok());
  await page.getByRole('link',{name:'Remote SSE motor',exact:true}).waitFor({timeout:10000});
  // Worker voice is stored as original audio, separate from machine-scoring sessions.
  await page.goto(base+'/#machine/'+machine.id);await page.getByRole('button',{name:'Record worker report',exact:true}).click();await page.getByLabel('Upload audio recording',{exact:true}).setInputFiles(normal);await page.waitForFunction(()=>!document.querySelector('#save-pulse').disabled);await page.getByRole('button',{name:'Save voice report',exact:true}).click();await page.locator('#dialog').waitFor({state:'hidden'});
  const voice=(await state()).events.find(e=>e.title==='Worker voice report');assert(voice.audioId);assert((await context.request.get(base+'/api/audio/'+voice.audioId)).ok());
  // Voice survives storage outages and offline reloads as the same original Blob and command.
  for(const failure of ['503','offline']) {
    await page.goto(base+'/#machine/'+machine.id);
    const beforeVoice=await state(),recordingIds=beforeVoice.recordings.map(row=>row.id).sort(),voiceIds=beforeVoice.events.filter(row=>row.title==='Worker voice report').map(row=>row.id);
    if(failure==='503')await page.route('**/api/machines/*/voice-notes',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Workshop storage is temporarily unavailable.'})}));
    else await context.setOffline(true);
    await page.getByRole('button',{name:'Record worker report',exact:true}).click();await page.getByLabel('Upload audio recording',{exact:true}).setInputFiles(normal);await page.waitForFunction(()=>!document.querySelector('#save-pulse').disabled);await page.getByRole('button',{name:'Save voice report',exact:true}).click();await page.locator('#dialog').waitFor({state:'hidden'});
    await page.getByText('Voice report saved offline. Use Send again in Pending audio when the server returns.',{exact:true}).waitFor();
    const snapshot=()=>page.evaluate(async()=>{
      const api=await import('/client.js'),rows=await api.pendingPulses();
      return Promise.all(rows.map(async pulse=>({id:pulse.id,machineId:pulse.machineId,kind:pulse.kind,capturedAt:pulse.capturedAt,size:pulse.blob.size,type:pulse.blob.type,digest:[...new Uint8Array(await crypto.subtle.digest('SHA-256',await pulse.blob.arrayBuffer()))].map(byte=>byte.toString(16).padStart(2,'0')).join('')})));
    });
    const queued=await snapshot();assert.equal(queued.length,1);assert.equal(queued[0].kind,'voice');assert.equal(queued[0].machineId,machine.id);assert(queued[0].size>44);assert.equal(queued[0].type,'audio/wav');assert(Number.isFinite(Date.parse(queued[0].capturedAt)));
    await page.reload();await page.getByRole('heading',{name:'Workshop test motor',exact:true}).waitFor();assert.deepEqual(await snapshot(),queued,'reload must preserve the command, original WAV and original capture time');
    await page.evaluate(()=>{location.hash='#outbox';});await page.locator('.outbox-entry').getByText('Worker voice report',{exact:false}).waitFor();
    await page.evaluate(async()=>{window.voiceQueuedForReplay=(await(await import('/client.js')).pendingPulses())[0];});
    const replaySaved=page.waitForResponse(response=>response.url().endsWith(`/api/machines/${machine.id}/voice-notes`)&&response.status()===200);
    if(failure==='503')await page.unroute('**/api/machines/*/voice-notes');
    else await context.setOffline(false);
    await page.getByRole('button',{name:'Send again',exact:true}).click();
    await replaySaved;
    await page.waitForFunction(async()=>(await(await import('/client.js')).pendingPulses()).length===0);
    const afterVoice=await state(),addedVoice=afterVoice.events.filter(row=>row.title==='Worker voice report'&&!voiceIds.includes(row.id));
    assert.equal(addedVoice.length,1,JSON.stringify({failure,queued,voiceIds,events:afterVoice.events.filter(row=>row.title==='Worker voice report'),recordings:afterVoice.recordings.length}));assert.equal(addedVoice[0].capturedAt,queued[0].capturedAt);assert.deepEqual(afterVoice.recordings.map(row=>row.id).sort(),recordingIds,'worker voice must not create acoustic measurements');
    const savedVoice=await context.request.get(base+'/api/audio/'+addedVoice[0].audioId);assert(savedVoice.ok());assert.equal(createHash('sha256').update(await savedVoice.body()).digest('hex'),queued[0].digest);
    await page.evaluate(async()=>{await(await import('/client.js')).sendPulse(window.voiceQueuedForReplay);delete window.voiceQueuedForReplay;});
    assert.equal((await state()).events.filter(row=>row.title==='Worker voice report'&&!voiceIds.includes(row.id)).length,1,'replaying the same voice command must not duplicate its timeline event');
  }
  // One permanently rejected outbox entry cannot prevent a later valid entry from syncing.
  const savedCount=(await state()).totals.recordings;
  await page.evaluate(async({machineId,bytes})=>{const api=await import('/client.js'),capturedAt=new Date().toISOString(),blob=new Blob([new Uint8Array(bytes)],{type:'audio/wav'});await api.queuePulse({id:'outbox-bad',machineId,kind:'monitor',mode:'high',source:'upload',blob,capturedAt});await api.queuePulse({id:'outbox-valid',machineId,kind:'monitor',mode:'standard',source:'upload',blob,capturedAt});},{machineId:machine.id,bytes:[...fs.readFileSync(normal)]});
  await page.goto(base+'/#outbox');await page.getByRole('button',{name:'Send again',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.outbox-entry').length===1);
  assert.equal((await state()).totals.recordings,savedCount+1);await page.locator('.outbox-entry .form-error').waitFor();
  const downloaded=page.waitForEvent('download');await page.getByRole('button',{name:'Download WAV',exact:true}).click();assert((await downloaded).suggestedFilename().endsWith('.wav'));
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Remove pending copy',exact:true}).click();await page.getByText('All recordings have been sent.',{exact:false}).waitFor();
  // Continuous offline listening keeps real audio, then recovers an expired backend session.
  await page.getByRole('link',{name:'Listen',exact:true}).click();await page.getByRole('button',{name:'Start live listening',exact:true}).click();await page.getByRole('button',{name:'Stop listening',exact:true}).waitFor();
  await page.getByText('MICROPHONE LIVE',{exact:true}).waitFor();
  const originalSession=(await (await context.request.get(base+'/api/devices')).json()).sessions.find(s=>s.status==='listening');assert(originalSession);
  await context.setOffline(true);await page.waitForFunction(()=>document.body.innerText.includes('1 pending recordings'),{timeout:18000});
  assert(await page.getByText('Offline: scoring on this device.',{exact:false}).isVisible());
  const aged=spawnSync('C:/Python313/python.exe',['-c','import sqlite3,time,sys; db=sqlite3.connect(sys.argv[1]); db.execute("UPDATE live_sessions SET last_seen=? WHERE id=?",(time.time()-60,sys.argv[2])); db.commit();db.close()',path.join(folder,'workshop.sqlite3'),originalSession.id]);assert.equal(aged.status,0);
  await context.setOffline(false);
  await page.waitForFunction(()=>!document.body.innerText.includes('pending recordings'),{timeout:25000});
  await page.getByRole('button',{name:'Stop listening',exact:true}).waitFor();
  const restored=(await (await context.request.get(base+'/api/devices')).json()).sessions.find(s=>s.status==='listening');assert(restored&&restored.id!==originalSession.id,'reconnect must create a fresh machine/device session');
  await page.getByRole('button',{name:'Stop listening',exact:true}).click();
  // Cancelling a pending microphone prompt must not create a phantom session later.
  await page.evaluate(()=>{window.realGetUserMedia=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{window.releaseMicrophone=async()=>{window.lateStream=await window.realGetUserMedia({audio:true});resolve(window.lateStream);};});});
  await page.getByRole('button',{name:'Start live listening',exact:true}).click();await page.getByRole('button',{name:'Stop listening',exact:true}).click();await page.evaluate(()=>window.releaseMicrophone());
  await page.waitForFunction(()=>window.lateStream?.getTracks().every(track=>track.readyState==='ended'));
  assert(!(await (await context.request.get(base+'/api/devices')).json()).sessions.some(s=>s.status==='listening'));
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=window.realGetUserMedia;});
  // A cached workshop can begin a new microphone session with no server connection.
  await context.setOffline(true);await page.getByRole('button',{name:'Start live listening',exact:true}).click();await page.getByText('MICROPHONE LIVE',{exact:true}).waitFor();
  await page.waitForFunction(()=>document.body.innerText.includes('1 pending recordings'),{timeout:18000});await page.getByRole('button',{name:'Stop listening',exact:true}).click();
  await context.setOffline(false);await page.waitForFunction(()=>!document.body.innerText.includes('pending recordings'),{timeout:20000});
  assert((await state()).recordings.some(r=>r.sessionId?.startsWith('local-')),'an offline-created session must reach authoritative server analysis');
  for(const language of ['hi','kn','en']){await page.locator('#header-language').selectOption(language);await page.waitForFunction(language=>document.documentElement.lang===language,language);await page.waitForFunction(()=>!document.querySelector('#header-language').disabled);}
  for(const width of [390,768,1024,1440]){
    await page.setViewportSize({width,height:900});
    for(const route of ['machines','machine/'+machine.id,'listen','plans','devices','outbox']){
      await page.goto(base+'/#'+route);await page.locator('main h1').waitFor();
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2);assert.equal(overflow,false,`overflow: ${route} at ${width}`);
      if(['machines','listen','devices','plans'].includes(route))await page.screenshot({path:path.join(folder,route+'-'+width+'.png'),fullPage:true});
    }
  }
  assert.deepEqual(errors,[]);
  // Reproduce the real phone issue: two saved rounds must offer a guided final round, not a disabled start button.
  const createGuided=await context.request.post(base+'/api/commands',{data:{id:'guided-machine',kind:'machine.create',payload:{name:'Guided fan',type:'Fan',mode:'standard'}}});const guidedMachine=(await createGuided.json()).machine;
  for(let i=0;i<2;i++){const response=await context.request.post(base+'/api/machines/'+guidedMachine.id+'/pulses',{headers:{'Content-Type':'audio/wav','X-Pulse-Kind':'baseline','X-Profile':'standard','X-Normal-Confirmed':'true','X-Command-Id':'guided-baseline-'+i},data:fs.readFileSync(normal)});assert(response.ok());}
  guidedBrowser=await chromium.launch({headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-audio-capture=${normal}`]});
  const guidedContext=await guidedBrowser.newContext({permissions:['microphone'],viewport:{width:390,height:900}}),guidedPage=await guidedContext.newPage();guidedPage.on('pageerror',error=>errors.push(error.message));
  await guidedPage.goto(base+'/#listen/'+guidedMachine.id);await guidedPage.getByRole('button',{name:'Finish setup & monitor',exact:true}).waitFor();
  await guidedPage.getByRole('button',{name:'Finish setup & monitor',exact:true}).click();await guidedPage.getByText('Confirm the machine is operating normally before starting guided setup.',{exact:true}).waitFor();
  await guidedPage.locator('#live-normal-confirm').check();await guidedPage.getByRole('button',{name:'Finish setup & monitor',exact:true}).click();await guidedPage.getByText('LEARNING NORMAL',{exact:true}).waitFor();
  await guidedPage.screenshot({path:path.join(folder,'guided-setup-phone.png'),fullPage:true});
  await guidedPage.getByText('MICROPHONE LIVE',{exact:true}).waitFor({timeout:45000});
  await guidedPage.waitForFunction(()=>document.querySelector('.live-result')?.textContent==='Within learned range',{timeout:12000});
  await guidedPage.getByRole('button',{name:'Stop listening',exact:true}).click();
  const guidedState=(await (await context.request.get(base+'/api/workshop')).json());assert.equal(guidedState.recordings.filter(r=>r.machineId===guidedMachine.id&&r.kind==='baseline').length,3);assert(guidedState.recordings.some(r=>r.machineId===guidedMachine.id&&r.kind==='monitor'));
  assert.deepEqual(errors,[]);
  console.log('PASS: real backend journey and AudioWorklet normal/change detection; repair lifecycle; voice reports retained through 503/offline reload and idempotent replay; offline live scoring/replay and expired-session recovery; delayed permission cancellation; rejected outbox recovery; cross-screen updates; pairing UI; 24 responsive layouts; zero browser errors.');
  console.log('Evidence: '+folder);
})().catch(error=>{console.error(error);console.error(serverLog);process.exitCode=1;}).finally(async()=>{await guidedBrowser?.close();await browser?.close();server.kill();});
