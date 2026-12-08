const {chromium}=require('playwright');
const {spawn,spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),results=path.join(root,'test-results');
const latest=fs.readdirSync(results).filter(name=>/^product-\d+$/.test(name)).sort().at(-1),folder=path.join(results,'audit-'+Date.now());fs.mkdirSync(folder,{recursive:true});
const copied=spawnSync('C:/Python313/python.exe',['-c','import sqlite3,sys;source=sqlite3.connect(sys.argv[1]);target=sqlite3.connect(sys.argv[2]);source.backup(target);target.close();source.close()',path.join(results,latest,'workshop.sqlite3'),path.join(folder,'workshop.sqlite3')]);if(copied.status!==0)throw new Error(copied.stderr.toString());
const server=spawn('C:/Python313/python.exe',['server.py','--port','8774'],{cwd:root,env:{...process.env,MV_ENV:'development',MV_STORAGE:'sqlite',AI_PROVIDER:'local',MV_CONFIG_FILE:path.join(folder,'missing-test.env'),MV_DATABASE:path.join(folder,'workshop.sqlite3'),MV_DISABLE_MOBILE:'1'},stdio:'ignore'});
let browser;
(async()=>{
 for(let n=0;n<60;n++){try{if((await fetch('http://localhost:8774/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,200));}
 browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:390,height:900}});
 await page.goto('http://localhost:8774/#machines');await page.locator('main h1').waitFor();
 const state=await(await page.request.get('http://localhost:8774/api/workshop')).json(),machine=state.machines.find(m=>!m.demo);
 let failures=[];
 for(const width of [360,390,700,768,1024,1440]){
  await page.setViewportSize({width,height:900});
  for(const route of ['overview','machines','machine/'+machine.id,'listen','plans','devices','outbox']){
   await page.goto('http://localhost:8774/#'+route);await page.locator('main h1').waitFor();await page.waitForFunction(route=>document.querySelector('#app')?.dataset.route===route,route);
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2);
   if(overflow)failures.push({width,route,elements:await page.evaluate(()=>[...document.querySelectorAll('body *')].map(element=>({tag:element.tagName,classes:element.className,left:element.getBoundingClientRect().left,right:element.getBoundingClientRect().right,width:element.getBoundingClientRect().width})).filter(row=>row.right>innerWidth+2||row.left< -2))});
   if(['overview','machines','listen','plans','devices'].includes(route))await page.screenshot({path:path.join(folder,'redesign-'+route+'-'+width+'.png'),fullPage:true});
  }
 }
 console.log(JSON.stringify({failures,evidence:folder},null,2));if(failures.length)process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
