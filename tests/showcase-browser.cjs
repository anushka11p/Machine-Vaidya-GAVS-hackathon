const assert = require('node:assert/strict');
const {spawn,spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-public-workshop-'));
const database = path.join(folder, 'workshop.sqlite3');
const python = process.env.PYTHON || (process.platform==='win32' ? 'C:/Python313/python.exe' : 'python3');
const seed = spawnSync(python, ['-c', `
import sys
from backend.store import Store
from backend.domain import execute
store = Store(sys.argv[1])
execute(store, {'id':'seed','kind':'machine.create','payload':{'name':'Production loom','type':'Powerloom','mode':'standard','location':'Private address'}}, {'id':'owner','role':'owner'})
with store.transaction() as db:
    state=store.state(db)
    state['incidents'].append({'id':'fixture-incident','machineId':state['machines'][0]['id'],'status':'detected','evidence':{},'plan':None})
    store.save(db,state)
`, database], {cwd:root,encoding:'utf8'});
assert.equal(seed.status,0,seed.stderr);
const base = 'https://localhost:8786';
const tlsKey=path.join(folder,'test.key'),tlsCertificate=path.join(folder,'test.crt');
const cert=spawnSync(process.env.OPENSSL || 'openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',tlsKey,'-out',tlsCertificate],{encoding:'utf8'});
assert.equal(cert.status,0,cert.error?.message || cert.stderr);
const server = spawn(python, ['-c',`import sys, uvicorn
from backend.api import create_app
uvicorn.run(create_app(),host='127.0.0.1',port=8786,ssl_keyfile=sys.argv[1],ssl_certfile=sys.argv[2],log_level='warning')`,tlsKey,tlsCertificate], {
  cwd:root,env:{...process.env,MV_ENV:'production',MV_STORAGE:'sqlite',
    MV_CONFIG_FILE:path.join(folder,'unused.env'),MV_DATABASE:database,
    MV_PUBLIC_URL:'https://workshop.example',MV_OWNER_PASSWORD:'local-test-password-only',AI_PROVIDER:'local'},
  stdio:'ignore',
});
let browser;

async function run() {
  for (let attempt=0;attempt<80;attempt++) {
    if(await new Promise(resolve=>https.get(base+'/api/health',{rejectUnauthorized:false},response=>{response.resume();resolve(response.statusCode===200);}).on('error',()=>resolve(false))))break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{});
  const page=await browser.newPage({ignoreHTTPSErrors:true});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/#overview');
  await page.getByRole('heading',{name:'Workshop overview'}).waitFor();
  assert.equal(new URL(page.url()).search,'');
  const noPrompts = async (tab=page)=>{
    assert.equal(await tab.locator('[data-action=owner-sign-in], a[href="/?view=owner"], input[type=password], dialog[open]').count(),0);
    assert.doesNotMatch(await tab.locator('body').innerText(),/Owner sign in|Sign in to listen/);
  };
  await noPrompts();
  assert.equal(await page.locator('.floor-tile').count(),1);
  assert.match(await page.locator('.floor-tile').innerText(),/Machine 1/);
  assert.doesNotMatch(await page.locator('main').innerText(),/Private address|Production loom|sample workshop/i);
  for(const width of [360,768,1440]) {
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false,'Overflow at '+width);
  }
  for(const [hash,heading] of [['machines','Machines'],['machine/machine-1','Machine 1'],['plans','Repair plans'],['plans/repair-1','Repair plans'],['listen','Listening station'],['devices','Phones & sensors']]){
    await page.evaluate(value=>{location.hash=value;},hash);
    await page.locator('#app[data-route="'+hash+'"]').waitFor();
    await page.getByRole('heading',{name:heading,exact:true}).waitFor();
    await noPrompts();
    if(hash==='plans/repair-1')assert.equal(await page.locator('.repair-brief p').count(),2);
  }
  const guidance='Ask the workshop owner to open Phones and select Generate pairing code.';
  await page.getByRole('link',{name:'Phones',exact:true}).click();
  await page.getByText(guidance,{exact:true}).waitFor({timeout:5000});
  assert.equal(await page.getByRole('button',{name:'Generate pairing code',exact:true}).count(),0);
  await page.getByRole('link',{name:'Pair this device',exact:true}).click();
  await page.getByLabel('Pairing code',{exact:true}).waitFor();
  await page.getByText(guidance,{exact:true}).waitFor({timeout:5000});
  await noPrompts();
  await page.getByRole('link',{name:'Back to workshop'}).click();
  await page.getByRole('heading',{name:'Workshop overview'}).waitFor();
  assert.equal(await page.locator('.floor-tile').count(),1);
  assert.equal((await page.request.get(base+'/api/workshop')).status(),401);
  assert.equal((await page.request.post(base+'/api/commands',{data:{id:'test-denied',kind:'settings.language',payload:{language:'en'}}})).status(),401);
  for(const endpoint of ['overview','workshop','access']) {
    const retry=await browser.newPage({ignoreHTTPSErrors:true});
    retry.on('pageerror',error=>errors.push(error.message));
    let failures=0;
    await retry.route('**/api/'+endpoint,route=>{if(failures++===0)return route.fulfill({status:503,json:{error:'Temporary outage'}});return route.continue();});
    await retry.goto(base);
    await retry.getByRole('heading',{name:'Workshop overview is unavailable'}).waitFor({timeout:5000});
    await retry.getByRole('link',{name:'Pair this device',exact:true}).waitFor();
    await noPrompts(retry);
    await retry.getByRole('button',{name:'Try again',exact:true}).click();
    await retry.getByRole('heading',{name:'Workshop overview',exact:true}).waitFor({timeout:5000});
    assert.equal(await retry.locator('dialog[open]').count(),0);
    await retry.close();
  }
  const restricted=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:360,height:780},isMobile:true,hasTouch:true});
  await restricted.addInitScript(()=>Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('Test blocks browser storage','SecurityError');}}));
  await restricted.goto(base);
  await restricted.getByRole('heading',{name:'Workshop overview',exact:true}).waitFor({timeout:5000});
  assert.equal(await restricted.locator('dialog[open]').count(),0);
  await restricted.close();
  const draft=await browser.newPage({ignoreHTTPSErrors:true});
  let resolveMetadata;
  const delayedMetadata=new Promise(resolve=>{resolveMetadata=resolve;});
  await draft.route('**/api/access',async route=>{await delayedMetadata;return route.fulfill({status:200,json:{hosted:false}});});
  const draftName=draft.getByLabel('Name this device',{exact:true});
  try {
    await draft.goto(base+'/?view=pair');
    await draftName.fill('Name typed before metadata',{timeout:3000});
    await draftName.focus();
  } finally {resolveMetadata();}
  await draft.getByRole('link',{name:'Android setup guide',exact:true}).waitFor({timeout:5000});
  assert.equal(await draftName.inputValue(),'Name typed before metadata');
  assert.equal(await draftName.evaluate(element=>element===document.activeElement),true);
  await draft.close();
  const direct=await browser.newPage({ignoreHTTPSErrors:true});
  direct.on('pageerror',error=>errors.push(error.message));
  let overviewAttempts=0;
  await direct.route('**/api/overview',route=>{overviewAttempts++;return route.abort();});
  await direct.goto(base+'/?view=owner#devices');
  const directPassword=direct.getByLabel('Owner password',{exact:true});
  await directPassword.waitFor({timeout:5000});
  assert.equal(new URL(direct.url()).searchParams.get('view'),'owner');
  assert.equal(overviewAttempts,0);
  assert.equal(await directPassword.inputValue(),'');
  await direct.getByLabel('Show password').check();
  assert.equal(await directPassword.getAttribute('type'),'text');
  await direct.getByLabel('Show password').uncheck();
  assert.equal(await directPassword.getAttribute('type'),'password');
  await directPassword.fill('local-test-password-only');
  const signedIn=direct.waitForResponse(r=>r.url().endsWith('/api/login'));
  await direct.getByRole('button',{name:'Sign in',exact:true}).click();
  assert.equal((await signedIn).status(),200);
  await direct.getByRole('button',{name:'Log out',exact:true}).waitFor({timeout:5000});
  assert.equal(new URL(direct.url()).search,'');
  assert.equal(new URL(direct.url()).hash,'#devices');
  assert.equal(overviewAttempts,0);
  const expectedLink='https://workshop.example/?view=pair';
  await direct.locator('.phone-address a[href="'+expectedLink+'"]').waitFor({timeout:5000});
  await direct.getByLabel('Phone access',{exact:true}).selectOption('operator');
  const pairedCodeResponse=direct.waitForResponse(response=>response.url().endsWith('/api/commands')&&response.request().postDataJSON()?.kind==='device.pair');
  await direct.getByRole('button',{name:'Generate pairing code',exact:true}).click();
  const pairedCode=await pairedCodeResponse;
  assert.equal(pairedCode.status(),200);
  const {pairing}=await pairedCode.json();
  const codeDialog=direct.getByRole('dialog',{name:'Pair your phone'});
  await codeDialog.locator('a[href="'+expectedLink+'"]').waitFor({timeout:5000});
  assert.ok((await codeDialog.locator('.pair-code').innerText())===pairing.code,'Code shown to owner');
  assert.equal(pairing.role,'operator');
  const phone=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:390,height:840},isMobile:true,hasTouch:true});
  phone.on('pageerror',error=>errors.push(error.message));
  let releaseAccess;
  const pendingAccess=new Promise(resolve=>{releaseAccess=resolve;});
  let requestedAccess=false;
  await phone.route('**/api/access',async route=>{
    requestedAccess=true;
    await pendingAccess;
    return route.fulfill({status:503,json:{error:'Access metadata temporarily unavailable'}});
  });
  try {
    await phone.goto(base+'/?view=pair');
    await phone.getByLabel('Pairing code',{exact:true}).fill(pairing.code,{timeout:3000});
    await phone.getByLabel('Name this device',{exact:true}).fill('Fixture phone');
    assert.ok(requestedAccess,'The noncritical request remains pending while the form is usable');
  } finally {releaseAccess();}
  assert.equal(await phone.getByLabel('Name this device',{exact:true}).inputValue(),'Fixture phone');
  const paired=phone.waitForResponse(response=>response.url().endsWith('/api/pair'));
  await phone.getByRole('button',{name:'Pair this device',exact:true}).click();
  assert.equal((await paired).status(),200);
  assert.equal((await (await phone.request.get(base+'/api/workshop')).json()).access.role,'operator');
  await phone.waitForURL(base+'/#overview',{waitUntil:'domcontentloaded'});
  await phone.getByRole('heading',{name:'Workshop overview',exact:true}).waitFor({timeout:5000});
  await phone.reload({waitUntil:'domcontentloaded'});
  assert.equal((await (await phone.request.get(base+'/api/workshop')).json()).access.role,'operator');
  await phone.getByRole('heading',{name:'Workshop overview',exact:true}).waitFor({timeout:5000});
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
  await phone.close();
  await direct.close();
  assert.deepEqual(errors,[]);
  console.log('PASS: public landing with blocked storage and recovery, HTTPS owner sign-in, and mobile pairing with session persistence.');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
