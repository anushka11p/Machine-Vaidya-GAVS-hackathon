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
const tlsConfig=path.join(folder,'openssl.cnf');
fs.writeFileSync(tlsConfig,'[req]\ndistinguished_name=dn\n[dn]\n');
const cert=spawnSync(process.env.OPENSSL || 'openssl',['req','-config',tlsConfig,'-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',tlsKey,'-out',tlsCertificate],{encoding:'utf8'});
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
  const overview=page.getByRole('heading',{name:'Workshop overview',exact:true});
  await page.goto(base+'/#overview');
  await page.getByRole('heading',{name:'Workshop sign in',exact:true}).waitFor();
  assert.equal(await page.getByText('Production loom',{exact:true}).count(),0);
  assert.equal((await page.request.get(base+'/demo/api/workshop')).status(),404);
  assert.equal((await page.request.get(base+'/api/workshop')).status(),401);
  const password=page.getByLabel('Password',{exact:true});
  await password.fill('local-test-password-only');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await overview.waitFor();
  await page.getByRole('link',{name:/Production loom/}).waitFor();
  assert.equal(await page.locator('.submission-demo').count(),0);
  await page.reload();
  await overview.waitFor();
  const nav=page.getByRole('navigation',{name:'Main navigation'});
  await nav.getByRole('link',{name:'Phones',exact:true}).click();
  await page.locator('.phone-address a[href="https://workshop.example/?view=pair"]').waitFor();
  await page.getByLabel('Phone access').selectOption('operator');
  await page.getByRole('button',{name:'Generate pairing code',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Pair your phone',exact:true});
  const code=(await dialog.locator('.pair-code').innerText()).trim();
  const phone=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:390,height:844}});
  await phone.goto(base+'/?view=pair');
  await phone.getByLabel('Pairing code',{exact:true}).fill(code);
  await phone.getByLabel('Name this device',{exact:true}).fill('Workshop phone');
  await phone.getByRole('button',{name:'Pair this device',exact:true}).click();
  await phone.getByRole('heading',{name:'Workshop overview',exact:true}).waitFor();
  assert.equal((await(await phone.request.get(base+'/api/workshop')).json()).access.role,'operator');
  await phone.getByRole('link',{name:/Production loom/}).waitFor();
  await dialog.getByRole('button',{name:'Done',exact:true}).click();
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'Log out',exact:true}).click();
  await page.getByRole('heading',{name:'Workshop sign in',exact:true}).waitFor();
  assert.equal((await page.request.get(base+'/api/workshop')).status(),401);
  const published=await page.locator('form[data-form="owner-login"] code').innerText();
  assert.equal(published,'MV-JUDGE-2026');
  await page.getByLabel('Password',{exact:true}).fill(published);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByText('Judge access · Read-only',{exact:true}).waitFor();
  await page.getByRole('link',{name:/Machine 1/}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Add machine',exact:true}).count(),0);
  await page.reload();
  await page.getByText('Judge access · Read-only',{exact:true}).waitFor();
  await nav.getByRole('link',{name:'Phones',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Generate pairing code',exact:true}).count(),0);
  await nav.getByRole('link',{name:'Listen',exact:true}).click();
  await page.getByRole('heading',{name:'Machine status',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Start live listening',exact:true}).count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: default owner sign-in, real workshop after sign-in and reload, hosted phone pairing, logout, and published judge code opening a read-only live overview.');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
