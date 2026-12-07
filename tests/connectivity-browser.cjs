const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),folder=path.join(root,'test-results','connectivity-'+Date.now());fs.mkdirSync(folder,{recursive:true});
const base='http://localhost:8777';
const server=spawn('C:/Python313/python.exe',['server.py','--port','8777'],{cwd:root,env:{...process.env,MV_CONFIG_FILE:path.join(folder,'missing.env'),MV_DATABASE:path.join(folder,'workshop.sqlite3'),MV_ENV:'development',MV_STORAGE:'sqlite',AI_PROVIDER:'local',MV_DISABLE_MOBILE:'1'},stdio:'ignore'});
let browser;
(async()=>{
 for(let n=0;n<50;n++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true});const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();let refreshes=0;
 page.on('request',request=>{if(request.url()===base+'/api/workshop')refreshes++;});
 await page.route('**/api/events',route=>route.abort());
 await page.goto(base+'/#devices');
 const pair=page.getByRole('button',{name:'Generate pairing code',exact:true});await pair.waitFor();
 await page.waitForFunction(()=>!document.querySelector('[data-action="pair-code"]').disabled);
 const before=refreshes;await page.waitForTimeout(10000);assert(refreshes-before<=8,'A disconnected event stream must not cause an unbounded refresh loop');assert(await pair.isEnabled(),'Successful HTTP access must keep pairing available');
 await pair.click();await page.locator('.pair-code').waitFor();await page.getByRole('button',{name:'Close dialog',exact:true}).click();
 await page.route('**/api/workshop',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Storage unavailable'})}));
 await page.getByText('Offline cache',{exact:true}).waitFor({timeout:20000});assert(!(await pair.isEnabled()));
 await page.unroute('**/api/workshop');await page.waitForFunction(()=>!document.querySelector('[data-action="pair-code"]').disabled,{timeout:20000});
 console.log('PASS: interrupted event streams retain HTTP pairing, refreshes stay bounded, a real HTTP outage disables pairing, and HTTP recovery restores it.');
 console.log('Evidence: '+folder);
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{if(browser)await browser.close();server.kill();});
