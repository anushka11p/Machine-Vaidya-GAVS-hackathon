const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const folder = fs.mkdtempSync(path.join(root, 'test-results', 'showcase-'));
const base = 'http://localhost:8786';
const server = spawn('C:/Python313/python.exe', ['server.py', '--port', '8786'], {
  cwd: root,
  env: {...process.env, MV_ENV:'production', MV_STORAGE:'sqlite',
    MV_CONFIG_FILE:path.join(folder, 'unused.env'), MV_DATABASE:path.join(folder, 'workshop.sqlite3'),
    MV_PUBLIC_URL:'https://workshop.example', MV_OWNER_PASSWORD:'local-test-password-only', AI_PROVIDER:'local'},
  stdio:'inherit',
});
let browser;

async function run() {
  for (let attempt=0; attempt<60; attempt++) {
    try { if ((await fetch(base+'/api/health')).ok) break; } catch {}
    await new Promise(resolve=>setTimeout(resolve, 100));
  }
  browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  const showcaseRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (new URL(page.url()).searchParams.get('view')==='showcase' && new URL(request.url()).pathname.startsWith('/api/')) {
      showcaseRequests.push(request.url());
    }
  });
  await page.goto(base);
  await page.waitForURL('**/?view=showcase#overview');
  await page.getByRole('heading', {name:'Workshop overview'}).waitFor();
  assert.equal(await page.locator('.floor-tile').count(), 5);
  assert.equal(await page.getByRole('heading', {name:"Today's checks"}).count(), 1);
  assert.equal(await page.locator('input[type=password]').count(), 0);
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2), false, 'Overflow at '+width);
  }
  await page.getByRole('link', {name:'Repairs',exact:true}).click();
  await page.locator('.repair-row').first().waitFor();
  assert.equal(await page.locator('.repair-row').count(), 3);
  await page.locator('.repair-row').first().click();
  await page.locator('.repair-brief').waitFor();
  assert.equal(await page.locator('main form').count(),0);
  await page.getByRole('link',{name:'Listen',exact:true}).click();
  await page.getByText('Sample audio',{exact:true}).waitFor();
  assert.equal(await page.locator('.wave-signal').count(),1);
  await page.locator('#live-machine').selectOption('mill-02');
  await page.getByText('Within learned range',{exact:true}).waitFor();
  for (const language of ['hi','kn','en']) {
    await page.locator('#header-language').selectOption(language);
    await page.waitForFunction(value=>document.documentElement.lang===value, language);
  }
  assert.deepEqual(showcaseRequests, []);
  await page.getByRole('link', {name:'Owner access',exact:true}).click();
  await page.getByRole('heading',{name:'Owner sign in'}).waitFor();
  assert.equal(await page.locator('input[type=password]').count(),1);
  await page.getByRole('link', {name:'Back to showcase',exact:true}).click();
  await page.getByRole('link',{name:'Phones',exact:true}).click();
  await page.getByRole('link',{name:'Pair this device',exact:true}).click();
  await page.getByLabel('Pairing code',{exact:true}).waitFor();
  assert.equal((await page.request.get(base+'/api/workshop')).status(),401);
  assert.equal((await page.request.get(base+'/api/export')).status(),401);
  assert.equal((await page.request.post(base+'/api/commands',{data:{id:'test-denied',kind:'settings.language',payload:{language:'en'}}})).status(),401);
  assert.deepEqual(errors, []);
  console.log('PASS: public Overview, daily checks, sample sound and repairs open without login. Owner access and pairing remain available. Guest data and write requests are denied.');
}

run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  await browser?.close();
  server.kill();
});
