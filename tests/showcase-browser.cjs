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
  await page.goto(base);
  await page.getByRole('heading',{name:'Workshop overview'}).waitFor();
  assert.equal(new URL(page.url()).search,'');
  assert.equal(await page.locator('.floor-tile').count(),1);
  assert.match(await page.locator('.floor-tile').innerText(),/Production loom/);
  assert.doesNotMatch(await page.locator('main').innerText(),/Private address|sample workshop/i);
  for(const width of [360,768,1440]) {
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false,'Overflow at '+width);
  }
  await page.getByRole('link',{name:'Listen',exact:true}).click();
  await page.getByRole('button',{name:'Sign in to listen'}).click();
  const dialog=page.getByRole('dialog',{name:'Owner sign in'});
  const password=dialog.locator('input[name="password"]');
  assert.equal(await password.inputValue(),'');
  await password.fill('typed-only');
  await dialog.getByLabel('Show password').check();
  assert.equal(await password.getAttribute('type'),'text');
  await dialog.getByLabel('Show password').uncheck();
  assert.equal(await password.getAttribute('type'),'password');
  await dialog.getByRole('button',{name:'Close dialog'}).click();
  await page.getByRole('link',{name:'Phones',exact:true}).click();
  await page.getByRole('link',{name:'Pair this device',exact:true}).click();
  await page.getByLabel('Pairing code',{exact:true}).waitFor();
  await page.getByRole('link',{name:'Back to workshop'}).click();
  await page.getByRole('heading',{name:'Workshop overview'}).waitFor();
  assert.equal(await page.locator('.floor-tile').count(),1);
  assert.equal((await page.request.get(base+'/api/workshop')).status(),401);
  assert.equal((await page.request.post(base+'/api/commands',{data:{id:'test-denied',kind:'settings.language',payload:{language:'en'}}})).status(),401);
  const direct=await browser.newPage({ignoreHTTPSErrors:true});
  direct.on('pageerror',error=>errors.push(error.message));
  let overviewAttempts=0;
  await direct.route('**/api/overview',route=>{overviewAttempts++;return route.abort();});
  await direct.goto(base+'/?view=owner');
  const directPassword=direct.getByLabel('Owner password',{exact:true});
  await directPassword.waitFor({timeout:5000});
  assert.equal(new URL(direct.url()).searchParams.get('view'),'owner');
  assert.equal(overviewAttempts,0);
  await directPassword.fill('local-test-password-only');
  const signedIn=direct.waitForResponse(r=>r.url().endsWith('/api/login'));
  await direct.getByRole('button',{name:'Sign in',exact:true}).click();
  assert.equal((await signedIn).status(),200);
  await direct.getByRole('button',{name:'Log out',exact:true}).waitFor({timeout:5000});
  assert.equal(new URL(direct.url()).search,'');
  assert.equal(overviewAttempts,0);
  await direct.close();
  assert.deepEqual(errors,[]);
  console.log('PASS: HTTPS owner sign-in without an overview request, live landing, responsive layout, and phone pairing.');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
