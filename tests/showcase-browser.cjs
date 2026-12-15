const assert = require('node:assert/strict');
const {spawn,spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const folder = fs.mkdtempSync(path.join(root, 'test-results', 'public-workshop-'));
const database = path.join(folder, 'workshop.sqlite3');
const python = 'C:/Python313/python.exe';
const seed = spawnSync(python, ['-c', `
import sys
from pathlib import Path
from scripts.prepare_submission import sample
Path(sys.argv[1]).with_name('normal.wav').write_bytes(sample())
from backend.store import Store
from backend.domain import execute
store = Store(sys.argv[1])
execute(store, {'id':'seed','kind':'machine.create','payload':{'name':'Production loom','type':'Powerloom','mode':'standard','location':'Private address'}}, {'id':'owner','role':'owner'})
`, database], {cwd:root,encoding:'utf8'});
assert.equal(seed.status,0,seed.stderr);
const base = 'http://localhost:8786';
const server = spawn(python, ['server.py','--port','8786'], {
  cwd:root,env:{...process.env,MV_ENV:'production',MV_STORAGE:'sqlite',
    MV_CONFIG_FILE:path.join(folder,'unused.env'),MV_DATABASE:database,
    MV_PUBLIC_URL:'https://workshop.example',MV_OWNER_PASSWORD:'local-test-password-only',AI_PROVIDER:'local'},
  stdio:'ignore',
});
let browser;

async function run() {
  for (let attempt=0;attempt<80;attempt++) {
    try {if ((await fetch(base+'/api/health')).ok)break;}catch {}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  browser=await chromium.launch();
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base);
  await page.getByRole('heading',{name:'Workshop overview'}).waitFor();
  assert.equal(new URL(page.url()).search,'');
  assert.equal(await page.locator('.floor-tile').count(),5);
  await page.getByRole('heading',{name:"Today's checks"}).waitFor();
  assert.match(await page.locator('main').innerText(),/Demo workshop · Simulated audio/);
  assert.doesNotMatch(await page.locator('body').innerText(),/Production loom|Private address|Owner sign in/i);
  for(const width of [360,768,1440]) {
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false,'Overflow at '+width);
  }
  await page.getByRole('link',{name:'Repairs',exact:true}).click();
  assert.equal(await page.locator('.repair-row').count(),3);
  await page.locator('.repair-row').filter({hasText:'Workshop motor'}).click();
  await page.getByRole('button',{name:'Verify with a pulse',exact:true}).click();
  await page.getByLabel('Upload audio recording',{exact:true}).setInputFiles(path.join(folder,'normal.wav'));
  await page.locator('#verification-confirm').check();
  await page.getByRole('button',{name:'Analyze & save',exact:true}).click();
  await page.locator('#dialog').waitFor({state:'hidden'});
  const checked=await(await page.request.get(base+'/demo/api/workshop')).json();
  const motor=checked.machines.find(machine=>machine.name==='Workshop motor');
  assert.equal(checked.incidents.find(incident=>incident.machineId===motor.id).status,'resolved');
  await page.getByRole('link',{name:'Listen',exact:true}).click();
  await page.getByRole('button',{name:'Start live listening',exact:true}).waitFor();
  await page.getByRole('link',{name:'Machines',exact:true}).click();
  await page.getByRole('button',{name:'Add machine',exact:true}).click();
  await page.getByLabel('Machine name').fill('Demo test motor');
  await page.locator('form[data-form="machine"] [type="submit"]').click();
  await page.getByRole('heading',{name:'Demo test motor',exact:true}).waitFor();
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'Delete machine',exact:true}).click();
  await page.waitForURL('**/#machines');
  assert.equal(await page.getByText('Demo test motor',{exact:true}).count(),0);
  await page.goto(base+'/?view=owner');
  await page.getByRole('heading',{name:'Owner sign in',exact:true}).waitFor();
  const password=page.locator('input[name="password"]');
  assert.equal(await password.inputValue(),'');
  await password.fill('typed-only');
  await page.getByLabel('Show password').check();
  assert.equal(await password.getAttribute('type'),'text');
  await page.getByRole('link',{name:'Back to workshop'}).click();
  await page.getByRole('heading',{name:'Workshop overview'}).waitFor();
  assert.equal(await page.locator('.floor-tile').count(),5);
  assert.equal((await page.request.get(base+'/api/workshop')).status(),401);
  assert.equal((await page.request.post(base+'/api/commands',{data:{id:'test-denied',kind:'settings.language',payload:{language:'en'}}})).status(),401);
  assert.deepEqual(errors,[]);
  console.log('PASS: no-sign-in showcase, five machines and daily checks, repair verification with audio, live controls, add/delete, responsive layout and private owner access.');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
