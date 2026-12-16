const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),folder=path.join(root,'test-results','language-'+Date.now());fs.mkdirSync(folder,{recursive:true});
const base='http://localhost:8775';
const server=spawn('C:/Python313/python.exe',['server.py','--port','8775'],{cwd:root,env:{...process.env,MV_ENV:'development',MV_STORAGE:'sqlite',AI_PROVIDER:'local',MV_CONFIG_FILE:path.join(folder,'missing-test.env'),MV_DATABASE:path.join(folder,'workshop.sqlite3'),MV_DISABLE_MOBILE:'1'},stdio:'ignore'});
function wav(frequency){const rate=16000,count=rate*4,b=Buffer.alloc(44+count*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(count*2,40);for(let n=0;n<count;n++)b.writeInt16LE(Math.round(Math.sin(2*Math.PI*frequency*n/rate)*4000),44+n*2);return b;}
let browser;
(async()=>{
 for(let n=0;n<60;n++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,200));}
 const {t,setLanguage}=await import(pathToFileURL(path.join(root,'public/i18n.js')));
 browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:390,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const state=async()=>await(await page.request.get(base+'/api/workshop')).json();
 const navigate=async route=>{await page.goto(base+'/#'+route);await page.waitForFunction(route=>document.querySelector('#app')?.dataset.route===route,route);};
 const english=async(selector)=>page.locator(selector).evaluate(root=>{const texts=[],walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);while(walk.nextNode()){const n=walk.currentNode,e=n.parentElement;if(!e?.checkVisibility()||e.closest('[translate="no"],script,style,textarea,code'))continue;const text=n.nodeValue.trim().replace(/Android|WAV|HTTPS|Wi-Fi|Chrome|Agent Studio|API Keys|\benv\b|\bAPI\b|\bFan\b/g,'');if(/[A-Za-z]{3,}/.test(text))texts.push(text);}return [...new Set(texts)];});
 await navigate('overview');
 for(const lang of ['en','hi','kn']){
  setLanguage(lang);await page.locator('#header-language').selectOption(lang);await page.waitForFunction(lang=>document.documentElement.lang===lang,lang);
  await page.locator('[data-action="add-machine"]').first().click();
  if(lang!=='en')assert.deepEqual(await english('#dialog'),[],lang+' registration copy');
  await page.locator('input[name="name"]').fill('Fan');await page.locator('select[name="type"]').selectOption('Fan');await page.locator('input[name="location"]').fill('Other');
  await page.locator('form[data-form="machine"] [type="submit"]').click();await page.locator('#dialog').waitFor({state:'hidden'});await page.waitForFunction(()=>document.querySelector('#app')?.dataset.route.startsWith('machine/'));
  const id=(await page.url()).split('#machine/')[1],machine=(await state()).machines.find(m=>m.id===id);assert.equal(machine.name,'Fan');assert.equal(machine.type,'Fan');assert.equal(machine.location,'Other');
  await page.getByRole('heading',{name:'Fan',exact:true}).waitFor();
  for(let n=0;n<3;n++){const r=await page.request.post(base+'/api/machines/'+id+'/pulses',{headers:{'Content-Type':'audio/wav','X-Pulse-Kind':'baseline','X-Profile':'standard','X-Normal-Confirmed':'true','X-Command-Id':lang+'-normal-'+n},data:wav(220)});assert(r.ok());}
  await navigate('listen/'+id);await page.reload();await page.locator('[data-action="live-start"]').waitFor();
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('denied','NotAllowedError'));});
  await page.locator('[data-action="live-start"]').click();await page.getByText(t('Microphone access was denied. Allow microphone access for this site, then start listening again.'),{exact:true}).first().waitFor();
  for(let n=0;n<3;n++){const r=await page.request.post(base+'/api/machines/'+id+'/pulses',{headers:{'Content-Type':'audio/wav','X-Pulse-Kind':'monitor','X-Profile':'standard','X-Command-Id':lang+'-changed-'+n},data:wav(1800)});assert(r.ok());}
  const incident=(await state()).incidents.find(i=>i.machineId===id);assert(incident);
  await navigate('plans/'+incident.id);await page.reload();const card=page.locator('#plan-'+incident.id),form=card.locator('form[data-form="plan"]');
  await form.locator('[name="window"]').fill('Fan');await form.locator('[name="mechanic"]').fill('Suresh');await form.locator('[name="parts"]').fill('Pump');await form.locator('[type="submit"]').click();await card.locator('[data-action="approve"]').waitFor();
  assert.equal(await form.locator('[name="window"]').inputValue(),'Fan');assert.equal(await form.locator('[name="parts"]').inputValue(),'Pump');
  await card.locator('.plan-more > summary').click();await card.locator('[data-action="review-alert"]').click();if(lang!=='en')assert.deepEqual(await english('#dialog'),[],lang+' review copy');await page.locator('[data-action="close-dialog"]').first().click();
  await card.locator('[data-action="defer"]').click();await card.getByText(t('Deferred by owner'),{exact:true}).waitFor();
  await card.locator('[data-action="approve"]').click();await card.locator('[data-action="repair"]').waitFor();
  await page.evaluate(()=>{navigator.clipboard.writeText=text=>{window.copiedPlan=text;return Promise.resolve();};});await card.locator('[data-action="copy-plan"]').click();assert((await page.evaluate(()=>window.copiedPlan)).includes('Fan'));assert((await page.evaluate(()=>window.copiedPlan)).includes('Pump'));
  await card.locator('[data-action="repair"]').click();if(lang!=='en')assert.deepEqual(await english('#dialog'),[],lang+' repair copy');
  await page.locator('[name="notes"]').fill('Motor bolts tightened and alignment checked.');await page.locator('form[data-form="repair"] [type="submit"]').click();await page.locator('#dialog').waitFor({state:'hidden'});
  await card.locator('[data-action="capture"]').click();if(lang!=='en')assert.deepEqual(await english('#dialog'),[],lang+' capture copy');
  await page.locator('#audio-upload').setInputFiles({name:'normal.wav',mimeType:'audio/wav',buffer:wav(220)});await page.waitForFunction(()=>!document.querySelector('#save-pulse')?.disabled);await page.locator('#verification-confirm').check();await page.locator('#save-pulse').click();await page.locator('#dialog').waitFor({state:'hidden'});assert.equal((await state()).incidents.find(i=>i.id===incident.id).status,'resolved');
  await navigate('devices');await page.locator('[data-action="pair-code"]').click();if(lang!=='en')assert.deepEqual(await english('#dialog'),[],lang+' pairing copy');assert.match(await page.locator('.pair-code').innerText(),/^\d{6}$/);await page.locator('[data-action="close-dialog"]').first().click();
  for(const route of ['overview','machines','listen','plans','devices','outbox']){await navigate(route);if(lang!=='en')assert.deepEqual(await english('main'),[],lang+' '+route+' copy');}
  for(const guide of ['phone-setup','provider-setup']){await page.goto(base+'/'+guide+'.html');await page.locator('#guide-language').waitFor();await page.waitForFunction(lang=>document.documentElement.lang===lang,lang);if(lang!=='en')assert.deepEqual(await english('#guide-content'),[],lang+' '+guide+' copy');await page.locator('#guide-language').selectOption('en');await page.waitForFunction(()=>document.documentElement.lang==='en');assert.equal(await page.locator('label[for="guide-language"]').textContent(),'Language');await page.locator('#guide-language').selectOption(lang);}
  await navigate('overview');await page.screenshot({path:path.join(folder,'overview-'+lang+'.png'),fullPage:true});
 }
 await page.locator('#header-language').selectOption('en');await page.waitForFunction(()=>document.documentElement.lang==='en');assert.equal(await page.locator('.skip-link').innerText(),'Skip to content');assert.deepEqual(errors,[]);
 console.log('PASS: English/Hindi/Kannada registration, canonical machine values, microphone errors, plan draft/defer/approval, repair dialogs/verification, pairing, navigation, and literal shared plan data.');console.log('Evidence: '+folder);
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
