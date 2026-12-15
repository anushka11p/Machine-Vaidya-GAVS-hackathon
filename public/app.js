import { t,setLanguage,localize } from './i18n.js';
import { createMachine, addMeasurement, baselineFor, activeIncident, draftPlan, decidePlan, completeRepair, explanation, addEvent, MODES, TYPES } from './core.js';
import { extractFeatures,scoreFeatures } from './signal.js';
import { loadState, getAudio } from './storage.js';
import * as api from './client.js';
import { listen } from './live.js';
import { requestLocalAdvice } from './agents.js';
import { livePage,devicesPage,pairPage,pairGuidance,outboxPage,ownerSignInForm,phonePairAddress } from './product-ui.js';
import { decodeFile, startCapture } from './audio.js';
import { renderWorkshop, escapeHtml as e, icon } from './ui.js';

const app=document.querySelector('#app'),dialog=document.querySelector('#dialog');
const {entryView,demoMode}=api;
const demoPair=demoMode&&entryView==='demo-pair';
const pairEntry=entryView==='pair'||demoPair;
const viewerMode=()=>state?.access?.role==='viewer';
let state,connection=null,search='',filter='all',machineView=matchMedia('(min-width:900px)').matches?'table':'cards',historyFilter='all',busy=false,saving=false,capture=null,captured=null,captureMachineId=null,captureUrl=null,stopTimer=null,toastTimer=null,swReady=false,captureGeneration=0,modalOpener=null;
let hostedAccess=api.hosted,devicesRefreshing=false;
let deviceLanguage='';
try {deviceLanguage=localStorage.getItem('mv-language')||'';}catch {}
const language=()=>deviceLanguage||state?.settings?.language||'en';
const langLabel=()=>({en:'English',hi:'हिन्दी',kn:'ಕನ್ನಡ'}[language()]);
const machineById=id=>state.machines.find(m=>m.id===id);
let compactLayout=matchMedia('(max-width:650px)').matches;
let connected=false,deviceInfo=null,pendingCount=0,syncing=false,eventSource=null,liveCapture=null,liveSession=null,liveGeneration=0,liveSelected='',liveBusy=false,liveMessage='Choose a machine. Finish guided setup or start listening.',liveLatest=null,liveCount=0,liveStarted=0,voiceReport=false;
let outbox=[],pendingRevision=0,refreshTimer=null,cacheWarned=false,qualityEpoch=0;
let liveRecovery=null;
let liveNeedsRecovery=false;
let livePhase='monitor';
// Re-evaluate stale readings even when no new workshop event arrives.
setInterval(()=>{if(state&&!document.hidden&&!busy&&!saving&&!syncing&&!liveSession&&!liveBusy&&!dialog.open)render();},60000);
const pendingCommandIds=new Map();
const formDrafts=new Map();
const formKey=form=>`${form.dataset.form}/${form.dataset.id||''}`;
function rememberDraft(form) {
  if(form.dataset.form==='owner-login')return;
  const values={};
  for(const field of form.elements) if(field.name) values[field.name]=field.type==='checkbox'?field.checked:field.value;
  formDrafts.set(formKey(form),values);
}
function toast(message) {
  const element=document.querySelector('#toast');element.textContent=t(message);element.classList.add('visible');
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>element.classList.remove('visible'),6500);
}
function render() {
  if(!state)return;
  setLanguage(language());
  const previousConsent=app.querySelector('#live-normal-confirm');
  const consent=previousConsent?.checked?{machine:app.querySelector('#live-machine')?.value,profile:previousConsent.dataset.profile}:null;
  const focused=document.activeElement,focusForm=focused?.closest?.('form[data-form]');
  const focus=focusForm&&app.contains(focusForm)?{key:formKey(focusForm),name:focused.name,submit:focused.type==='submit',start:focused.selectionStart,end:focused.selectionEnd}:null;
  const control=!focus&&app.contains(focused)?{id:focused.id,action:focused.dataset?.action,recordId:focused.dataset?.id,href:focused.getAttribute('href')}:null;
  let route=location.hash.slice(1)||'overview';
  if(['service','history','settings'].includes(route.split('/')[0]))route='machines';
  if(!['overview','machines','machine','listen','plans','devices','outbox'].includes(route.split('/')[0]))route='machines';
  if(location.hash!=='#'+route)history.replaceState(null,'','#'+route);
  const openDetails=app.dataset.route===route?[...app.querySelectorAll('details')].map(detail=>detail.open):[];
  const selected=liveSelected||route.split('/')[1]||state.machines[0]?.id;
  const readOnly=viewerMode();
  const pairRole=app.querySelector('#pair-role')?.value;
  app.innerHTML=renderWorkshop({...state,settings:{...state.settings,language:language()}},{route,connection,search,filter,machineView:matchMedia('(min-width:900px)').matches?'table':'cards',historyFilter,swReady,connected,pendingCount,readOnly,demoMode,
    productContent:route.startsWith('listen')?livePage(state,{selected,running:!!liveSession,starting:liveBusy,message:liveMessage,latest:liveLatest,count:liveCount,started:liveStarted,connected,phase:livePhase,readOnly}):route==='devices'?readOnly?`<div class="page-heading"><div><h1>${t('Phones & sensors')}</h1><p>${t('Get a pairing code from the workshop owner.')}</p></div><a class="btn primary" href="/?view=pair">${t('Pair this device')}</a></div>`:devicesPage(deviceInfo,connected):route==='outbox'&&!readOnly?outboxPage(outbox,state):null});
  const pairRoleSelect=app.querySelector('#pair-role');
  if(pairRoleSelect&&pairRole)pairRoleSelect.value=pairRole;
  if(readOnly) {
    for(const control of app.querySelectorAll('[data-action], form, .plan-actions')) {
      if(!['owner-sign-in','clear-filters'].includes(control.dataset.action))control.remove();
    }
  }
  if((liveSession||liveBusy)&&!route.startsWith('listen')) app.querySelector('main').insertAdjacentHTML('afterbegin',`<div class="sync-strip live-banner"><a class="text-link" href="#listen/${liveSelected}">${t(!liveSession?'Requesting microphone access…':livePhase==='calibrate'?'Learning normal':'Listening continues.')}</a><button class="btn" data-action="live-stop">${icon('close')}${t('Stop listening')}</button></div>`);
  if(!liveSession&&!liveBusy&&route.startsWith('listen')) {
    const station=app.querySelector('.listening-console'),anchor=station?.querySelector('.console-select');
    if(anchor)anchor.after(station.querySelector('.guided-learning'),station.querySelector('.console-actions'));
  }
  const nextConsent=app.querySelector('#live-normal-confirm');
  if(nextConsent&&consent?.machine===app.querySelector('#live-machine')?.value&&consent.profile===nextConsent.dataset.profile)nextConsent.checked=true;
  if(state.access?.role==='operator') {
    app.querySelector('.sync-strip')?.insertAdjacentHTML('beforeend','<p class="small muted">Operator access · record audio and observations. An owner approves changes.</p>');
    const ownerActions=['import-workshop','delete-machine','add-machine','setup-questions','mechanic-checked','approve','defer','repair','agent','agent-team','pair-code','revoke-device','load-demo','demo-pulse','verify-provider','review-alert','resume-alerts'];
    for(const button of app.querySelectorAll('[data-action]')) if(ownerActions.includes(button.dataset.action)){button.disabled=true;button.title='Owner access required';}
    for(const form of app.querySelectorAll('form[data-form]')) if(['import-workshop','machine','setup','plan','repair','contact','quote','service','review-alert'].includes(form.dataset.form)) for(const control of form.elements){control.disabled=true;control.title='Owner access required';}
    for(const control of app.querySelectorAll('#operating-mode,#pair-role')){control.disabled=true;control.title='Owner access required';}
  }
  if(compactLayout) {
    const overview=app.querySelector('.overview-grid');
    const priority=overview?.querySelector('.attention-card');
    if(priority) overview.firstElementChild.prepend(priority);
    const detail=app.querySelector('.detail-grid');
    if(detail) {
      const mainColumn=detail.firstElementChild,sidebar=detail.querySelector('aside');
      const controls=[...sidebar.children].filter(panel=>!panel.classList.contains('demo-controls'));
      const anchor=mainColumn.querySelector('.notice-panel')||mainColumn.firstElementChild;
      anchor.after(...controls);
    }
  }
  for(const form of app.querySelectorAll('form[data-form]')) {
    const draft=formDrafts.get(formKey(form));
    if(draft) for(const [name,value] of Object.entries(draft)) {
      const field=form.elements.namedItem(name);
      if(field) {if(field.type==='checkbox') field.checked=value;else field.value=value;}
    }
    if(focus?.key===formKey(form)) {
      const field=focus.name?form.elements.namedItem(focus.name):focus.submit?form.querySelector('[type="submit"]'):null;field?.focus({preventScroll:true});
      if(typeof focus.start==='number'&&field?.setSelectionRange) field.setSelectionRange(focus.start,focus.end);
    }
  }
  if(control) {
    let replacement=control.id?document.getElementById(control.id):null;
    if(!replacement&&control.action) {
      const action=control.action==='live-start'&&(liveSession||liveBusy)?'live-stop':control.action==='live-stop'&&!liveSession&&!liveBusy?'live-start':control.action;
      replacement=app.querySelector(`[data-action="${CSS.escape(action)}"]${control.recordId?`[data-id="${CSS.escape(control.recordId)}"]`:''}`);
    }
    if(!replacement&&control.href)replacement=app.querySelector(`a[href="${CSS.escape(control.href)}"]`);
    replacement?.focus({preventScroll:true});
  }
  app.dataset.route=route;
  app.querySelectorAll('details').forEach((detail,index)=>{if(openDetails[index]!==undefined)detail.open=openDetails[index];});
  localize(app);
  const skipLink=document.querySelector('.skip-link');if(skipLink)skipLink.textContent=t('Skip to content');
  document.title=t(({overview:'Overview',machines:'Machines',machine:'Machine',plans:'Repairs',listen:'Listen',devices:'Phones',outbox:'Pending audio'}[route.split('/')[0]]||'Machines'))+' · Machine Vaidya';
}
async function adopt(next,submittedForm=null) {
  if(state?.revision>next.revision&&state.backend==='sqlite') return;
  state={...next,access:next.access||state?.access};connected=true;
  try {await api.cacheState(next);}catch {if(!cacheWarned){cacheWarned=true;toast('Saved to the server. This browser could not update its offline cache; free browser storage before relying on offline recording.');}}
  if(submittedForm) formDrafts.delete(formKey(submittedForm));
  render();
}
async function mutate(kind,payload={},submittedForm=null) {
  saving=true;
  const key=kind+JSON.stringify(payload),requestId=pendingCommandIds.get(key)||crypto.randomUUID();pendingCommandIds.set(key,requestId);
  try {const result=await api.command(kind,payload,requestId);pendingCommandIds.delete(key);await adopt(result.state,submittedForm);return result;}
  catch(error){if(!error.network)pendingCommandIds.delete(key);throw error;}finally {saving=false;}
}
async function persistPulse(pulse) {
  const durableVoice=pulse.kind==='voice';
  if(durableVoice) {await api.queuePulse(pulse);pendingCount=(await api.pendingPulses()).length;render();}
  try {
    const result=await api.sendPulse(pulse);
    if(durableVoice) {await api.removePending(pulse.id);pendingCount=(await api.pendingPulses()).length;}
    await adopt(result.state);return result;
  }
  catch(error) {
    if(!error.network) {if(durableVoice)await api.queuePulse({...pulse,error:error.message});throw error;}
    connected=false;
    // Live transport stops on disconnect. Periodic pulses stay in a durable outbox for explicit reconnect replay.
    if(pulse.sessionId) throw error;
    if(!durableVoice)await api.queuePulse(pulse);pendingCount=(await api.pendingPulses()).length;render();
    return {queued:true};
  }
}
async function syncPending() {
  if(syncing) return;syncing=true;
  try {
    for(const pulse of await api.pendingPulses()) {
      try {const result=await api.sendPulse(pulse);await api.removePending(pulse.id);await adopt(result.state);}
      catch(error) {
        if(error.network) {connected=false;break;}
        await api.queuePulse({...pulse,error:error.message});
      }
    }
    outbox=await api.pendingPulses();pendingCount=outbox.length;render();
  } finally {syncing=false;}
}
function modal(title,body) {
  if(!dialog.open) {
    const active=document.activeElement;
    modalOpener={element:active,action:active?.dataset?.action,id:active?.dataset?.id};
  }
  dialog.innerHTML=`<div class="dialog-head"><h2 id="dialog-title" tabindex="-1">${e(title)}</h2><button class="icon-btn" data-action="close-dialog" aria-label="Close dialog">${icon('close')}</button></div><div class="dialog-body">${body}<p class="form-error" id="dialog-error" role="alert" tabindex="-1"></p></div>`;
  localize(dialog);
  if(!dialog.open) dialog.showModal();
  (dialog.querySelector('[autofocus]')||dialog.querySelector('#dialog-title')).focus();
}
async function closeDialog() {
  captureGeneration++;
  clearTimeout(stopTimer);
  if(capture) {const active=capture;capture=null;await active.stop();}
  captured=null;captureMachineId=null;
  if(captureUrl) {URL.revokeObjectURL(captureUrl);captureUrl=null;}
  dialog.close();dialog.innerHTML='';
  const opener=modalOpener;modalOpener=null;
  const replacement=opener?.action?document.querySelector(`[data-action="${CSS.escape(opener.action)}"]${opener.id?`[data-id="${CSS.escape(opener.id)}"]`:''}`):null;
  const focus=opener?.element?.isConnected?opener.element:replacement||document.querySelector('#main');
  focus?.focus({preventScroll:true});
}
const SETUP_OPTIONS={service:[['recent','Within the last month'],['months','1–6 months ago'],['long','More than 6 months ago'],['unknown',"Don't know"]],secondHand:[['no','No, bought new'],['yes','Yes, second-hand'],['unknown',"Don't know"]],symptoms:[['no','No'],['yes','Yes'],['unknown','Not sure']]};
const SETUP_LABELS={service:'When was it last serviced?',secondHand:'Was it bought second-hand?',symptoms:'Any odd noise, heat or shaking right now?'};
function setupFields(answers={}) {
  return Object.entries(SETUP_OPTIONS).map(([name,options])=>`<label class="field">${t(SETUP_LABELS[name])}<select name="${name}">${options.map(([value,label])=>`<option value="${value}" ${(answers[name]||'unknown')===value?'selected':''}>${t(label)}</option>`).join('')}</select></label>`).join('');
}
function openSetupForm(id) {
  const machine=machineById(id);if(!machine)throw new Error('Choose a machine first.');
  const answers=machine.setup||{};
  modal(`${t('Setup health questions')} · ${machine.name}`,`<form class="stack" data-form="setup" data-id="${e(id)}"><fieldset class="setup-questions"><legend>${t('3 quick health questions')}</legend><p class="muted small">${t('If the machine is already faulty when it learns its normal sound, the fault looks normal. These answers tell you when to get a mechanic to confirm first.')}</p>${setupFields(answers)}</fieldset><label class="checkbox"><input type="checkbox" name="mechanicChecked" ${answers.mechanicChecked?'checked':''}>${t('A mechanic inspected this machine at setup and found it OK')}</label><div class="dialog-actions"><button class="btn" type="button" data-action="close-dialog">Cancel</button><button class="btn primary" type="submit">${t('Save answers')}</button></div></form>`);
}
function openMachineForm() {
  const answers={};
  modal('Add a machine',`<p class="muted small">Give this machine a name.</p><form class="stack" data-form="machine"><label class="field">Machine name<input name="name" placeholder="e.g. Loom 09" required maxlength="80" autofocus></label><div class="field-row"><label class="field">Machine type<select name="type" aria-label="Machine type">${TYPES.map(type=>`<option value="${e(type)}">${e(type)}</option>`).join('')}</select></label><label class="field">Operating profile<select name="mode" aria-label="Operating profile">${Object.entries(MODES).map(([key,value])=>`<option value="${key}" ${key==='standard'?'selected':''}>${value}</option>`).join('')}</select></label></div><label class="field">Location<input name="location" placeholder="e.g. Weaving shed, row 2" maxlength="80"></label><fieldset class="setup-questions"><legend>${t('3 quick health questions')}</legend><p class="muted small">${t('If the machine is already faulty when it learns its normal sound, the fault looks normal. These answers tell you when to get a mechanic to confirm first.')}</p>${setupFields(answers)}</fieldset><div class="callout">Use the same position and load.</div><div class="dialog-actions"><button class="btn" type="button" data-action="close-dialog">Cancel</button><button class="btn primary" type="submit">Add machine ${icon('arrow')}</button></div></form>`);
}
function openCapture(id,kind) {
  voiceReport=false;
  const machine=machineById(id);if(!machine) throw new Error('Choose a machine first.');
  captureGeneration++;captureMachineId=id;captured=null;
  const baseline=baselineFor(state,machine),incident=activeIncident(state,id),selected=incident?'monitor':kind==='baseline'||!baseline?'baseline':'monitor';
  modal(`Take a pulse · ${machine.name}`,`<p class="muted small">${t(MODES[machine.mode])} · ${t('Use the same position and load. Record for 30 seconds.')}</p><div class="capture-choice" hidden role="group" aria-label="Pulse purpose"><label><input type="radio" name="capture-kind" value="monitor" ${selected==='monitor'?'checked':''} ${!baseline?'disabled':''}>Monitoring check</label><label><input type="radio" name="capture-kind" value="baseline" ${selected==='baseline'?'checked':''} ${incident?'disabled':''}>Learn normal</label></div><p id="capture-purpose" class="small muted"></p><div class="recording-area"><div class="mic-circle" id="mic-circle">${icon('mic')}</div><div class="timer" id="capture-timer">00:00</div><p class="small muted" id="capture-status" aria-live="polite">Your audio is analyzed on this device.</p><meter class="meter" id="capture-meter" min="0" max="1" value="0" aria-label="${t('Live microphone level')}"></meter><button class="btn primary" data-action="start-recording" id="record-button">${icon('mic')}Start recording</button><div id="capture-preview"></div></div><div class="divider">OR USE AN EXISTING RECORDING</div><label class="file-upload">${icon('upload')}<span>Upload audio<input id="audio-upload" type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac" aria-label="Upload audio recording"></span></label><label class="checkbox" id="normal-confirm-label"><input type="checkbox" id="normal-confirm">I confirm this machine is operating normally. Add only confirmed normal recordings to its baseline.</label><div class="callout">A sound change does not confirm a fault.</div><div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancel</button><button class="btn primary" id="save-pulse" data-action="save-pulse" disabled>Analyze & save ${icon('arrow')}</button></div>`);
  updateCapturePurpose();
  if(incident?.status==='awaiting_verification') dialog.querySelector('#normal-confirm-label').insertAdjacentHTML('afterend','<label class="checkbox"><input type="checkbox" id="verification-confirm">I confirm this follow-up audio was recorded after the repair, at the same load and marked position.</label>');
  localize(dialog);
}
function updateCapturePurpose() {
  const purpose=dialog.querySelector('input[name="capture-kind"]:checked')?.value;
  if(!purpose) return;
  dialog.querySelector('#normal-confirm-label').hidden=purpose!=='baseline';
  dialog.querySelector('#capture-purpose').textContent=t(purpose==='baseline'?'This pulse teaches the machine’s normal sound. Confirm normal operation before saving.':'This pulse will be compared with the saved baseline for this operating profile.');
}
function chooseMachine() {
  modal('Choose a machine',`<p class="muted small">Choose a machine</p><div class="machine-picker">${state.machines.map(m=>`<button class="picker-machine" data-action="capture" data-id="${m.id}" aria-label="Record pulse for ${e(m.name)}"><span class="machine-icon">${icon('machine')}</span><div><strong>${e(m.name)} ${m.demo?'<span class="sample-tag">Demo</span>':''}</strong><small>${e(m.location||m.type)} · ${e(MODES[m.mode])}</small></div>${icon('arrow')}</button>`).join('')||'<div class="callout">Add your first machine before taking a pulse.</div>'}</div><button class="btn" data-action="add-machine">${icon('plus')}Add machine</button>`);
}
function capturePreview(data,source) {
  const features=extractFeatures(data.pcm,data.sampleRate);
  captured={...data,features,source,capturedAt:new Date().toISOString()};
  if(captureUrl) URL.revokeObjectURL(captureUrl);
  captureUrl=URL.createObjectURL(data.blob);
  document.querySelector('#capture-preview').innerHTML=`<audio controls class="audio-preview" src="${captureUrl}"></audio><p class="small muted">${e(t('{seconds} seconds · Ready to save',{seconds:features.duration.toFixed(1),frequency:features.dominantHz}))}</p>`;
  document.querySelector('#save-pulse').disabled=false;
  document.querySelector('#capture-status').textContent=t('Recording ready. Replay it or save this pulse.');
}
async function finishRecording() {
  if(!capture) return;
  const generation=captureGeneration,machineId=captureMachineId;
  clearTimeout(stopTimer);
  const active=capture;capture=null;
  const data=await active.stop();
  if(generation!==captureGeneration||machineId!==captureMachineId||!dialog.open) return;
  const button=document.querySelector('#record-button');
  if(button) {button.dataset.action='start-recording';button.innerHTML=icon('mic')+t('Record again');document.querySelector('#mic-circle').classList.remove('recording');document.querySelector('#capture-meter').classList.remove('active');}
  if(data && dialog.open) capturePreview(data,'microphone');
}
async function speak(incidentId) {
  if(liveCapture||liveBusy)await stopLive('Monitoring paused for audio playback. Restart listening after playback.');
  let speechError='';
  if(connected&&connection?.speech?.configured) {
    try {
      const response=await api.request('/api/incidents/'+encodeURIComponent(incidentId)+'/speech',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({language:language()}),signal:AbortSignal.timeout(180000)});
      if(captureUrl)URL.revokeObjectURL(captureUrl);captureUrl=URL.createObjectURL(await response.blob());
      modal('Spoken explanation',`<audio class="audio-preview" controls src="${captureUrl}"></audio><p class="small muted">Tap Play if playback does not start automatically.</p>`);
      dialog.querySelector('audio').play().catch(()=>toast('Tap Play to hear the explanation.'));return;
    } catch(error){speechError=error.message;}
  }
  if(!('speechSynthesis' in window)) throw new Error('Speech is unavailable in this browser. The full explanation is displayed as text.');
  const incident=state.incidents.find(i=>i.id===incidentId),machine=machineById(incident.machineId),lang=language();
  const voices=speechSynthesis.getVoices(),voice=voices.find(v=>v.localService===true&&v.lang.toLowerCase().startsWith(lang));
  if(!voice) throw new Error('No voice is available in this language. Read the explanation on this page.');
  const utterance=new SpeechSynthesisUtterance(explanation(machine,incident,lang));utterance.voice=voice;utterance.lang=voice.lang;utterance.rate=.9;
  utterance.onerror=()=>toast('Voice playback could not complete. The text explanation is still available.');
  speechSynthesis.cancel();speechSynthesis.speak(utterance);
  toast('Playing the explanation. The text remains available on this page.');
}
function download(blob,filename) {
  const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=filename;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function refreshConnection() {
  try {const response=await api.request('/api/status',{signal:AbortSignal.timeout(4000)});connection=await response.json();}
  catch {connection=null;}
}

async function refreshDevices() {
  if(devicesRefreshing)return;devicesRefreshing=true;
  try {deviceInfo=await (await api.request('/api/devices')).json();} catch(error) {deviceInfo={error:error.message};}finally{devicesRefreshing=false;}
}
setInterval(async()=>{
  if(!state||!connected||document.hidden||location.hash!=='#devices'||busy||saving||devicesRefreshing)return;
  await refreshDevices();if(location.hash==='#devices')render();
},10000);
async function startLive() {
  if(liveSession||liveBusy) return;
  const select=document.querySelector('#live-machine'),machine=machineById(select?.value||liveSelected);
  if(!machine||machine.demo) throw new Error('Choose a real machine for live listening.');
  const ready=!!baselineFor(state,machine);
  if(!ready&&!connected)throw new Error('Reconnect to the workshop server to finish guided normal learning.');
  if(!ready&&!document.querySelector('#live-normal-confirm')?.checked){document.querySelector('#live-normal-confirm')?.focus();throw new Error('Confirm the machine is operating normally before starting guided setup.');}
  livePhase=ready?'monitor':'calibrate';
  liveSelected=machine.id;liveBusy=true;liveMessage='Requesting microphone access…';liveLatest=null;liveCount=0;qualityEpoch=0;render();
  const generation=++liveGeneration;
  try {
    // Get permission first; an ungranted prompt must not create an active backend session.
    const capture=await listen({
      seconds:()=>livePhase==='calibrate'?30:4,
      onLevel:level=>{
        if(generation!==liveGeneration) return;
        const meter=document.querySelector('#live-level'),status=document.querySelector('#live-signal'),timer=document.querySelector('#live-elapsed');
        if(meter) meter.value=Math.min(1,level.rms*6);
        if(status) status.textContent=t(level.peak>.99?'Clipping · move farther away':level.rms<.0005?'Too quiet · move closer':'Microphone receiving sound');
        if(timer) timer.textContent=`${Math.floor(level.elapsed/60).toString().padStart(2,'0')}:${Math.floor(level.elapsed%60).toString().padStart(2,'0')}`;
      },
      onWindow:async data=>{
        if(generation!==liveGeneration||!liveSession) return;
        let features;
        try {features=extractFeatures(data.pcm,data.sampleRate);} catch(error) {
          qualityEpoch++;liveMessage=error.message;
          if(connected) try {await api.command('live.quality',{id:liveSession.id,reason:error.message});}catch{}
          render();return;
        }
        const learning=livePhase==='calibrate';
        const pulse={id:crypto.randomUUID(),machineId:machine.id,kind:learning?'baseline':'monitor',normalConfirmed:learning,mode:machine.mode,source:'microphone',blob:data.blob,sessionId:liveSession.id,capturedAt:new Date().toISOString(),qualityEpoch};
        let result;
        try {
          if(!connected||liveNeedsRecovery) throw Object.assign(new Error('Offline'),{network:true});
          result=await api.sendPulse(pulse);
          if(generation!==liveGeneration) return;
          liveLatest=result.recording;liveCount++;
          if(learning) {
            const count=result.state.recordings.filter(r=>r.machineId===machine.id&&r.mode===machine.mode&&r.kind==='baseline').length;
            if(count>=3){livePhase='monitor';liveSession.status='listening';liveMessage='Normal learning complete. Live monitoring is now active; results arrive every four seconds.';}
            else liveMessage=`${count} of 3 normal rounds saved. Keep the machine at the same load and listening position; the next 30-second round is recording.`;
          } else liveMessage='Server analysis received. Listening continues.';
          await adopt(result.state);
        } catch(error) {
          const recoveryRace=error.status===409&&(liveNeedsRecovery||liveSession?.id!==pulse.sessionId);
          if(!error.network&&!recoveryRace) throw error;
          if(error.network)connected=false;
          await api.queuePulse({...pulse,sessionId:null,offlineSession:pulse.sessionId});
          if(generation!==liveGeneration) return;
          pendingCount=(await api.pendingPulses()).length;
          if(learning){await stopLive('The normal round is saved offline. Reconnect and sync it, then continue guided setup.');return;}
          liveLatest={features,result:scoreFeatures(features,baselineFor(state,machine)),analysisSource:'on-device provisional'};liveCount++;
          liveMessage=recoveryRace?'Connection recovered. The last window is queued for server verification.':'Offline: scoring on this device. Audio is queued securely in this browser for server analysis on reconnect.';render();
          if(recoveryRace){if(liveRecovery)await liveRecovery;if(connected)await syncPending();}
        }
      },
      onError:error=>{if(generation===liveGeneration) stopLive(error.message).catch(reportError);}
    });
    if(generation!==liveGeneration){await capture.stop();return;}
    liveCapture=capture;
    let result;
    try {
      if(!connected)throw Object.assign(new Error('Offline'),{network:true});
      result=await api.command('live.start',{machineId:machine.id,mode:machine.mode,learnNormal:!ready,confirmedNormal:!ready});
    } catch(error) {
      if(!error.network||!ready)throw error;
      connected=false;result={session:{id:'local-'+crypto.randomUUID(),machineId:machine.id,mode:machine.mode,localOnly:true}};
    }
    if(generation!==liveGeneration){await capture.stop();if(!result.session.localOnly)await api.command('live.stop',{id:result.session.id});return;}
    liveSession=result.session;liveNeedsRecovery=false;liveStarted=Date.now();liveMessage=livePhase==='calibrate'?'Learning normal. Each remaining 30-second round is saved automatically, then monitoring starts without another tap.':liveSession.localOnly?'Listening offline. On-device results are provisional; original audio will be verified on the server when you reconnect.':'Listening. Each four-second window is analyzed on the server.';
    if(result.state)await adopt(result.state);else render();
  } catch(error) {
    await liveCapture?.stop();liveCapture=null;liveSession=null;liveMessage=error.message;throw error;
  } finally {liveBusy=false;render();}
}
async function stopLive(message='Listening stopped. Saved readings remain in your workshop.') {
  ++liveGeneration;const capture=liveCapture,session=liveSession;liveCapture=null;liveSession=null;liveBusy=false;liveNeedsRecovery=false;
  await capture?.stop();
  liveMessage=message;render();
  if(session&&!session.localOnly) try {await mutate('live.stop',{id:session.id});} catch(error) {toast('Microphone stopped. The server will mark the session interrupted if it cannot be reached.');}
}

async function handleAction(button) {
  const action=button.dataset.action,id=button.dataset.id;
  if(action==='import-workshop') {
    modal('Import history',`<form class="stack" data-form="import-workshop"><p>${t('Add machines and their recordings. Existing history stays unchanged.')}</p><label class="field">${t('Workshop archive')}<input name="archive" type="file" accept=".zip,application/zip"></label><details><summary>${t('Or paste a transfer code')}</summary><label class="field mt-16">${t('Transfer code')}<textarea name="transferCode" rows="3" maxlength="4194304" autocomplete="off" spellcheck="false"></textarea></label></details><div class="dialog-actions"><button class="btn" type="button" data-action="close-dialog">${t('Cancel')}</button><button class="btn primary" type="submit">${t('Import history')}</button></div></form>`);return;
  }
  if(action==='local-login') {await api.request('/api/local-login',{method:'POST'});location.reload();return;}
  if(action==='logout') {
    if((await api.pendingPulses()).length)throw new Error('Send or remove pending recordings before logging out.');
    if(!confirm(t('Log out of this device?')))return;
    if(liveSession||liveBusy)await stopLive();
    await closeDialog();
    await api.request('/api/logout',{method:'POST'});
    eventSource?.close();clearTimeout(refreshTimer);state=null;connected=false;
    formDrafts.clear();pendingCommandIds.clear();
    await api.clearCachedState();
    if(hostedAccess){location.replace('/#overview');location.reload();return;}
    location.reload();return;
  }
  if(action==='delete-machine') {
    const machine=machineById(id);if(!machine)return;
    if((await api.pendingPulses()).some(p=>p.machineId===id))throw new Error('Send or remove this machine’s pending recordings before deleting it.');
    if(!confirm(t('Delete {name} and all its recordings and repair history? This cannot be undone.',{name:machine.name})))return;
    if((liveSession||liveBusy)&&liveSelected===id)await stopLive();
    await mutate('machine.delete',{id,confirmed:true});
    if(liveSelected===id)liveSelected='';
    location.hash='machines';render();toast('Machine deleted.');return;
  }
  if(action==='verify-provider') {
    const result=await (await api.request('/api/connections/'+encodeURIComponent(button.dataset.provider)+'/verify',{method:'POST',signal:AbortSignal.timeout(180000)})).json();
    await refreshConnection();render();toast(result.status==='verified'?'Local processing check succeeded.':result.message||'Local processing needs attention.');return;
  }
  if(action==='transcribe-report') {
    const result=await (await api.request('/api/voice-notes/'+encodeURIComponent(id)+'/transcription',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({language:language()}),signal:AbortSignal.timeout(180000)})).json();
    await adopt(result.state);toast('Speech transcript saved. Check it against the original voice report.');return;
  }
  if(action==='live-start') return startLive();
  if(action==='live-stop') return stopLive();
  if(action==='sync-pulses') {await syncPending();toast(pendingCount?`${pendingCount} pulse(s) still need sync.`:'All pending pulses are synchronized.');return;}
  if(action==='download-pending') {
    const pulse=(await api.pendingPulses()).find(p=>p.id===id);if(!pulse) throw new Error('This pulse has already synchronized.');download(pulse.blob,`pending-pulse-${pulse.id}.wav`);return;
  }
  if(action==='remove-pending') {
    if(!confirm(t('Remove this unsynchronized pulse from this browser? Download its WAV first if you need to keep it. This cannot be undone.')))return;
    await api.removePending(id);outbox=await api.pendingPulses();pendingCount=outbox.length;render();return;
  }
  if(action==='refresh-devices') {await refreshDevices();render();return;}
  if(action==='pair-code') {
    const result=await mutate('device.pair',{role:document.querySelector('#pair-role')?.value||'owner'});
    const address=phonePairAddress(deviceInfo);
    modal('Pair your phone',`<p>Enter this single-use code on your phone within five minutes.</p><div class="pair-code">${e(result.pairing.code)}</div><p class="muted">${t(result.pairing.role==='owner'?'Owner':'Operator')} · ${t('Open the phone address shown under Phones.')}</p>${address?`<p><a class="text-link" translate="no" href="${e(address)}" target="_blank" rel="noopener">${e(address)}</a></p>`:''}<button class="btn primary" data-action="close-dialog">Done</button>`);return;
  }
  if(action==='revoke-device') {await mutate('device.revoke',{id});await refreshDevices();render();toast('Device access revoked. Its live sessions have ended.');return;}
  if(action==='voice-report') {
    openCapture(id);voiceReport=true;
    dialog.querySelector('#dialog-title').textContent=t('Record a worker voice report');
    dialog.querySelector('.capture-choice').hidden=true;dialog.querySelector('#normal-confirm-label').hidden=true;
    dialog.querySelector('#capture-purpose').textContent=t('Speak for 3–30 seconds. The original voice report is saved.');
    dialog.querySelector('#save-pulse').textContent=t('Save voice report');localize(dialog);return;
  }
  if(action==='add-machine') return openMachineForm();
  if(action==='setup-questions') return openSetupForm(id);
  if(action==='mechanic-checked') {await mutate('machine.setup',{id,mechanicChecked:true});toast('Saved: a mechanic confirmed this machine at setup.');return;}
  if(action==='choose-machine') return chooseMachine();
  if(action==='machine-view') {machineView=button.dataset.view;render();document.querySelector(`[data-action="machine-view"][data-view="${CSS.escape(machineView)}"]`)?.focus();return;}
  if(action==='clear-filters') {search='';filter='all';render();document.querySelector('#machine-search')?.focus();return;}
  if(action==='filter-machines') {filter=button.dataset.value;search='';if(location.hash==='#machines') render();else location.hash='machines';return;}
  if(action==='connection-help') return modal('Local maintenance AI',`<p>Ollama runs the installed maintenance model on this computer. Whisper base transcribes voice reports and eSpeak NG speaks explanations locally.</p><p class="muted small">The acoustic model detects deviations; the language model proposes checks and a plan. Review all model output. Availability, quotes and visits must be entered from real confirmations.</p><a class="btn" href="/provider-setup.html" target="_blank" rel="noopener">Local setup guide</a>`);
  if(action==='reload') {location.reload();return;}
  if(action==='close-dialog') return closeDialog();
  if(action==='capture') return openCapture(id,button.dataset.kind);
  if(action==='start-recording') {
    const generation=++captureGeneration;
    captured=null;document.querySelector('#capture-preview').innerHTML='';document.querySelector('#save-pulse').disabled=true;button.disabled=true;
    document.querySelector('#capture-status').textContent=t('Waiting for microphone permission…');
    try {
      const started=await startCapture((seconds,level)=>{
        if(generation!==captureGeneration) return;
        const timer=document.querySelector('#capture-timer');if(!timer) return;
        timer.textContent='00:'+Math.floor(seconds).toString().padStart(2,'0');
        const levelMeter=document.querySelector('#capture-meter');if(levelMeter)levelMeter.value=Math.min(1,level*6);
        document.querySelector('#capture-status').textContent=t(level<.0005?'Too quiet · move to your marked spot':'Listening · keep the position and load steady');
      });
      if(generation!==captureGeneration||!dialog.open) {await started.stop();return;}
      capture=started;
      button.dataset.action='stop-recording';button.innerHTML=icon('check')+t('Finish recording');
      document.querySelector('#mic-circle').classList.add('recording');document.querySelector('#capture-meter').classList.add('active');
      document.querySelector('#capture-status').textContent=t('Listening · keep the position and load steady');
      stopTimer=setTimeout(()=>finishRecording().catch(reportError),30500);
    } finally {button.disabled=false;}
    return;
  }
  if(action==='stop-recording') return finishRecording();
  if(action==='save-pulse') {
    if(!captured) throw new Error('Record or upload a pulse first.');
    if(voiceReport) {
      const result=await persistPulse({id:crypto.randomUUID(),machineId:captureMachineId,kind:'voice',mode:machineById(captureMachineId).mode,source:captured.source,blob:captured.blob,capturedAt:captured.capturedAt});
      await closeDialog();toast(result.queued?'Voice report saved offline. Use Send again in Pending audio when the server returns.':'Voice report saved to the shared machine timeline.');return;
    }
    const kind=document.querySelector('input[name="capture-kind"]:checked').value;
    if(kind==='baseline'&&!document.querySelector('#normal-confirm').checked) throw new Error('Confirm that the machine is operating normally before adding a baseline pulse.');
    if(document.querySelector('#verification-confirm')&&!document.querySelector('#verification-confirm').checked) throw new Error('Confirm that this follow-up was recorded after the repair.');
    const result=await persistPulse({id:crypto.randomUUID(),machineId:captureMachineId,kind,mode:machineById(captureMachineId).mode,source:captured.source,blob:captured.blob,normalConfirmed:kind==='baseline',capturedAt:captured.capturedAt,verificationConfirmed:!!document.querySelector('#verification-confirm')?.checked});
    await closeDialog();toast(result.queued?'Pulse saved offline. Use Sync pending pulses when the server returns.':'Pulse analyzed by the server and saved to the shared workshop.');return;
  }
  if(action==='approve'||action==='defer') {await mutate('plan.decide',{id,decision:action});toast(action==='approve'?'Plan approved. Arrange the visit with your mechanic.':'Plan deferred. The incident remains open.');return;}
  if(action==='resume-alerts') {await mutate('machine.resume_alerts',{id});toast('Repeated alerts resumed. Three fresh changed windows are required.');return;}
  if(action==='review-alert') {
    modal('Review this alert',`<p class="muted">Use this only after checking the machine and the recording context. Sound measurements and the normal baseline are preserved. Repeated alerts pause for five minutes; monitoring keeps recording.</p><form class="stack" data-form="review-alert" data-id="${id}"><label class="field">Reviewed explanation<select name="reason" required><option value="environmental_noise">Environmental / nearby machine noise</option><option value="changed_load">Load or speed changed</option><option value="changed_position">Listening position changed</option><option value="other">Other reviewed explanation</option></select></label><label class="field">What did you check?<textarea name="notes" minlength="10" maxlength="1000" required></textarea></label><label class="checkbox"><input name="confirmed" type="checkbox" required>I reviewed the evidence and machine context. This does not verify a repair.</label><button class="btn primary" type="submit">Close after owner review</button></form>`);return;
  }
  if(action==='repair') {
    const incident=state.incidents.find(i=>i.id===id);
    modal('Log the completed repair',`<p class="muted small"><span translate="no">${e(machineById(incident.machineId).name)}</span> · ${t('Record what the mechanic found and repaired.')}</p><form class="stack" data-form="repair" data-id="${id}"><label class="field">Mechanic’s findings and work completed<textarea name="notes" required minlength="5" maxlength="2000" placeholder="e.g. Loose motor mounting found; bolts tightened and alignment checked."></textarea></label><label class="field">Mechanic-confirmed cause<select name="faultCode"><option value="unknown">Cause not confirmed</option><option value="bearing">Bearing defect</option><option value="belt">Belt / drive problem</option><option value="alignment">Alignment problem</option><option value="mounting">Mounting / looseness</option><option value="lubrication">Lubrication problem</option><option value="electrical">Electrical problem</option><option value="other">Other confirmed cause</option></select></label><label class="field">Confirmed by (required for a known cause)<input name="confirmedBy" maxlength="80" placeholder="Mechanic name"></label><div class="callout">After saving, take another pulse at the same load. The repair stays unverified until a normal follow-up is recorded.</div><button class="btn primary" type="submit">Save repair notes ${icon('arrow')}</button></form>`);return;
  }
  if(action==='speak') return speak(id);
  if(action==='play-audio') {
    if(liveCapture||liveBusy)await stopLive('Monitoring paused for audio playback. Restart listening after playback.');
    let blob;try {blob=await api.serverAudio(id);} catch(error) {blob=await getAudio(id);if(!blob) throw error;}
    captureUrl=URL.createObjectURL(blob);
    modal('Your pulse recording',`<p class="muted small">Your saved recording.</p><audio controls autoplay class="audio-preview" src="${captureUrl}"></audio><a class="btn" href="${captureUrl}" download="machine-pulse.wav">${icon('download')}Download WAV</a>`);return;
  }
  if(action==='export') {
    let blob;try {blob=await (await api.request('/api/export')).blob();}catch(error){if(!error.network)throw error;blob=new Blob([JSON.stringify({exportedAt:new Date().toISOString(),format:'machine-vaidya-cache-v2',state})],{type:'application/json'});}
    download(blob,'machine-vaidya-history.json');
    toast('History exported. Raw audio is available separately in each recording.');return;
  }
  if(action==='request-storage') {const granted=await navigator.storage?.persist?.();toast(granted?'Browser granted persistent storage. Keep a separate export too.':'Persistent storage was not granted. Export history regularly.');return;}
  if(action==='refresh-connection') {await refreshConnection();render();toast(connection?'Connection configuration checked.':'Local server unavailable. On-device analysis still works.');return;}
  if(action==='copy-plan') {
    const incident=state.incidents.find(i=>i.id===id),machine=machineById(incident.machineId);
    const service=(state.services||[]).find(s=>s.incidentId===id),mechanic=service&&(state.contacts||[]).find(c=>c.id===service.contactId);
    const text=`Machine Vaidya · ${t('Inspection proposal')}\n${t('Machine')}: ${machine.name}\n${t('Proposed window')}: ${service?.when||incident.plan.window}\n${t('Mechanic')}: ${mechanic?.name||incident.plan.mechanic}\n${t('Parts / notes')}: ${incident.plan.parts}\n${service?service.confirmation:t('Contact the mechanic to confirm the visit.')}`;
    try {await navigator.clipboard.writeText(text);toast('Plan copied. Review it before sharing.');}
    catch {modal('Copy your inspection plan',`<textarea class="note-input" readonly>${e(text)}</textarea>`);}
    return;
  }
  if(action==='agent'||action==='agent-team') {
    button.disabled=true;button.textContent=t('Preparing advice…');
    try {
      const result=await requestLocalAdvice(id,language(),(url,options)=>api.request(url,options));
      await adopt(result.state);toast(result.cached?'Saved AI proposal reopened.':'AI proposal saved. Review before approval.');
    } finally {button.disabled=false;render();}
    return;
  }

}
function reportError(error) {
  const message=error?.message||'Something went wrong. Your last saved history is unchanged.';
  const target=(dialog.open&&document.querySelector('#dialog-error'))||document.querySelector('#auth-error');
  if(target) {target.textContent=t(message);target.focus();target.scrollIntoView({block:'nearest'});} else toast(message);
}
document.addEventListener('click',async event=>{
  if(event.target.closest('.skip-link')) {event.preventDefault();document.querySelector('#main')?.focus();return;}
  const button=event.target.closest('[data-action]');if(!button || button.disabled) return;
  event.preventDefault();
  if(button.dataset.action==='close-dialog') {if(saving) toast('Finishing this save. Please wait a moment.');else await closeDialog().catch(reportError);return;}
  if(button.dataset.action==='live-stop') {await stopLive().catch(reportError);return;}
  if(busy) {toast('Please wait for the current save or request to finish.');return;}busy=true;
  const previousError=dialog.open&&dialog.querySelector('#dialog-error');if(previousError) previousError.textContent='';
  const original=button.innerHTML,wasDisabled=button.disabled;
  const pending=['save-pulse','export','request-storage','refresh-connection','approve','defer','demo-pulse','agent','agent-team','play-audio','verify-provider','transcribe-report','speak'].includes(button.dataset.action);
  if(pending) {button.disabled=true;button.setAttribute('aria-busy','true');}
  try {await handleAction(button);}catch(error){reportError(error);}finally{busy=false;if(button.isConnected&&pending){button.disabled=wasDisabled;button.removeAttribute('aria-busy');if(!['agent','agent-team'].includes(button.dataset.action)) button.innerHTML=original;}}
});
document.addEventListener('submit',async event=>{
  const form=event.target.closest('[data-form]');if(!form) return;event.preventDefault();if(busy) return;
  if(!form.reportValidity()) return;
  if(form.dataset.form==='owner-login'){const error=document.querySelector('#auth-error');if(error)error.textContent='';}
  busy=true;const submit=form.querySelector('[type="submit"]');if(submit) submit.disabled=true;
  const fields=Object.fromEntries(new FormData(form));
  try {
    if(form.dataset.form==='import-workshop') {
      let archive=form.elements.archive.files[0];
      if(!archive&&fields.transferCode?.trim()) {
        try {archive=new Blob([Uint8Array.from(atob(fields.transferCode.replace(/\s/g,'')),char=>char.charCodeAt(0))],{type:'application/zip'});}
        catch {throw new Error('The transfer code is invalid. Copy it again or choose the archive file.');}
      }
      if(!archive)throw new Error('Choose a workshop archive.');
      if(submit)submit.textContent=t('Importing history…');
      const result=await(await api.request('/api/workshop/import',{method:'POST',headers:{'Content-Type':'application/zip'},body:archive,signal:AbortSignal.timeout(180000)})).json();
      await adopt(result.state);await closeDialog();location.hash='overview';render();toast('Workshop history imported.');return;
    } else if(form.dataset.form==='owner-login') {
      await api.request('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:fields.password})});form.reset();await closeDialog();location.replace('/?view=workshop'+(location.hash||'#overview'));return;
    } else if(form.dataset.form==='pair') {
      const workshop=new URLSearchParams(location.search).get('workshop');
      const pairPath=demoPair?'/api/pair?'+new URLSearchParams({workshop:workshop||''}):'/api/pair';
      await api.request(pairPath,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(fields)});
      location.replace(hostedAccess&&!demoPair?'/?view=workshop#overview':'/#overview');return;
    } else if(form.dataset.form==='machine') {
      const result=await mutate('machine.create',fields);
      await closeDialog();location.hash='machine/'+result.machine.id;toast('Machine added to the server. Start with confirmed normal recordings.');
    } else if(form.dataset.form==='setup') {
      await mutate('machine.setup',{id:form.dataset.id,service:fields.service,secondHand:fields.secondHand,symptoms:fields.symptoms,mechanicChecked:fields.mechanicChecked==='on'});await closeDialog();toast('Setup answers saved.');
    } else if(form.dataset.form==='observation') {
      await mutate('machine.observe',{id:form.dataset.id,note:fields.note},form);toast('Observation saved to the shared machine timeline.');
    } else if(form.dataset.form==='plan') {
      await mutate('plan.draft',{id:form.dataset.id,...fields},form);toast('Inspection proposal saved. Review it before approval.');
    } else if(form.dataset.form==='review-alert') {
      await mutate('incident.review',{id:form.dataset.id,reason:fields.reason,notes:fields.notes,confirmed:fields.confirmed==='on'});await closeDialog();toast('Alert closed after owner review. Repeated alerts pause for five minutes.');
    } else if(form.dataset.form==='repair') {
      await mutate('repair.complete',{id:form.dataset.id,notes:fields.notes,faultCode:fields.faultCode,confirmedBy:fields.confirmedBy});await closeDialog();toast('Repair notes saved. Take a follow-up pulse to verify the change.');
    } else if(form.dataset.form==='contact') {
      await mutate('contact.create',fields,form);toast('Contact saved to the maintenance desk.');
    } else if(form.dataset.form==='quote') {
      await mutate('quote.create',{...fields,price:Number(fields.price),stock:Number(fields.stock)},form);toast('Dealer quote saved with its entry time.');
    } else if(form.dataset.form==='service') {
      await mutate('service.confirm',fields,form);toast('Confirmed service recorded. No external message was sent.');
    }
  } catch(error) {reportError(error);} finally {busy=false;if(submit){submit.disabled=false;if(form.dataset.form==='import-workshop')submit.textContent=t('Import history');}}
});
document.addEventListener('change',async event=>{
  const target=event.target;
  try {
    const form=target.closest('form[data-form]');if(form&&app.contains(form)) rememberDraft(form);
    if(target.id==='show-owner-password') {
      target.form.elements.password.type=target.checked?'text':'password';
      return;
    }
    if(target.name==='capture-kind') {updateCapturePurpose();return;}
    if(target.id==='history-filter') {historyFilter=target.value;render();document.querySelector('#history-filter')?.focus();return;}
    if(target.id==='live-machine') {liveSelected=target.value;liveLatest=null;const consent=app.querySelector('#live-normal-confirm');if(consent)consent.checked=false;render();return;}
    if(['header-language','settings-language','entry-language'].includes(target.id)) {
      deviceLanguage=target.value;try {localStorage.setItem('mv-language',deviceLanguage);}catch {}
      setLanguage(deviceLanguage);
      if(!state){renderEntry();return;}
      render();
      if(!viewerMode()&&connected&&state.access?.role!=='operator')await mutate('settings.language',{language:deviceLanguage});
      document.querySelector(`#${target.id}`)?.focus();return;
    }
    if(target.id==='machine-filter') {filter=target.value;render();document.querySelector('#machine-filter')?.focus();return;}
    if(target.id==='operating-mode') {await mutate('machine.mode',{id:target.dataset.id,mode:target.value});document.querySelector('#operating-mode')?.focus();return;}
    if(target.id==='audio-upload' && target.files[0]) {
      const generation=++captureGeneration,file=target.files[0];
      try {
        const error=document.querySelector('#dialog-error');if(error) error.textContent='';
        if(capture) await finishRecording();
        if(generation!==captureGeneration || !dialog.open) return;
        document.querySelector('#capture-status').textContent=t('Preparing your recording…');
        captured=null;document.querySelector('#capture-preview').innerHTML='';document.querySelector('#save-pulse').disabled=true;
        const data=await decodeFile(file);
        if(generation===captureGeneration && dialog.open) capturePreview(data,'upload');
      } catch(error) {if(generation===captureGeneration && dialog.open) reportError(error);}
    }
  } catch(error) {reportError(error);}
});
document.addEventListener('input',event=>{
  const form=event.target.closest('form[data-form]');if(form&&app.contains(form)) rememberDraft(form);
  if(event.target.id==='machine-search') {
    const cursor=event.target.selectionStart;search=event.target.value;render();
    const input=document.querySelector('#machine-search');input.focus();input.setSelectionRange(cursor,cursor);
  }
});
dialog.addEventListener('cancel',event=>{event.preventDefault();if(saving) toast('Finishing this save. Please wait a moment.');else closeDialog().catch(reportError);});
window.addEventListener('hashchange',async()=>{
  if(location.hash==='#main') {document.querySelector('#main')?.focus();return;}
  if(dialog.open) await closeDialog();
  if(!viewerMode()&&location.hash==='#devices') await refreshDevices();
  if(!viewerMode()&&location.hash==='#outbox') outbox=await api.pendingPulses();
  if(location.hash.startsWith('#listen/')&&!liveSession) liveSelected=location.hash.split('/')[1];
  render();window.scrollTo(0,0);
  const incidentId=location.hash.startsWith('#plans/')?location.hash.split('/')[1]:null;
  if(incidentId) document.getElementById('plan-'+incidentId)?.scrollIntoView({block:'start'});
  document.querySelector('#main')?.focus({preventScroll:true});
});
window.addEventListener('online',()=>{reconnect().catch(reportError);});
window.addEventListener('offline',()=>{connected=false;liveNeedsRecovery=!!liveSession;connection=null;render();});
window.addEventListener('resize',()=>{
  const compact=matchMedia('(max-width:650px)').matches;
  if(compact!==compactLayout) {compactLayout=compact;if(state) render();}
});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&capture) finishRecording().catch(reportError);
  if(document.hidden&&(liveCapture||liveBusy)) stopLive('Monitoring paused because this page moved to the background. Keep the screen open and restart listening.').catch(reportError);
});
window.addEventListener('pagehide',()=>{
    if(liveSession&&!liveSession.localOnly) {
    navigator.sendBeacon(api.apiPath('/api/commands'),new Blob([JSON.stringify({id:crypto.randomUUID(),kind:'live.stop',payload:{id:liveSession.id}})],{type:'application/json'}));
    liveCapture?.stop();
  }
});

function watchWorkshop() {
  if(demoMode)return;
  if(eventSource) eventSource.close();
  eventSource=new EventSource(api.apiPath('/api/events'));
  eventSource.addEventListener('workshop',async event=>{
    const revision=JSON.parse(event.data).revision;
    pendingRevision=Math.max(pendingRevision,revision);scheduleRefresh();
  });
  eventSource.onerror=()=>{liveNeedsRecovery=!!liveSession;scheduleRefresh(true);};
  eventSource.onopen=async()=>{
    const wasOffline=!connected;
    try {
      if((wasOffline||liveNeedsRecovery)&&liveSession) await restoreLiveSession();
      connected=true;if(pendingCount)await syncPending();scheduleRefresh(true);if(state)render();
    } catch(error){if(liveCapture)await stopLive(error.message);else toast(error.message);}
  };
}
async function restoreLiveSession() {
  if(liveRecovery)return liveRecovery;
  liveRecovery=(async()=>{
    const old=liveSession,generation=liveGeneration;if(!old)return;
    if(!old.localOnly)await api.command('live.stop',{id:old.id});
    const learning=livePhase==='calibrate';
    const result=await api.command('live.start',{machineId:old.machineId,mode:old.mode,learnNormal:learning,confirmedNormal:learning});
    if(generation!==liveGeneration){await api.command('live.stop',{id:result.session.id});return;}
    liveSession=result.session;livePhase=result.session.status==='calibrating'?'calibrate':'monitor';liveNeedsRecovery=false;qualityEpoch++;liveMessage='Reconnected. A new listening session is active; queued windows are being verified.';
  })();
  try{return await liveRecovery;}finally{liveRecovery=null;}
}
function scheduleRefresh(force=false) {
  clearTimeout(refreshTimer);
  if(!force&&pendingRevision<=(state?.revision??0)) return;
  refreshTimer=setTimeout(async()=>{
    if(busy||saving||syncing){scheduleRefresh(force);return;}
    try {await adopt(await api.workshop());if(pendingRevision<=(state?.revision??0))pendingRevision=0;else scheduleRefresh();}
    catch(error){if(error.status===401){eventSource?.close();if(liveCapture)await stopLive('Device access ended.');state=null;connected=false;await api.clearCachedState();if(demoMode)showDemoUnavailable(error.message);else await openEntry();}else{connected=false;render();}}
  },300);
}
// Some hosting proxies interrupt event streams while ordinary requests still work.
// Confirm reachability with HTTP and poll at a bounded rate until streaming returns.
setInterval(()=>{if(state&&!document.hidden&&(demoMode||eventSource&&eventSource.readyState!==EventSource.OPEN))scheduleRefresh(true);},10000);
async function reconnect() {
  const shared=await api.workshop();
  if(demoMode&&state?.settings?.demoSession!==shared.settings.demoSession) {
    await api.clearPending();
    await api.cacheState(shared);
    location.reload();
    return;
  }
  if((!connected||liveNeedsRecovery)&&liveSession)await restoreLiveSession();
  await adopt(shared);await refreshConnection();await syncPending().catch(()=>{});watchWorkshop();
  if(location.hash==='#devices') await refreshDevices();render();
}
async function restoreLegacyAudio(shared) {
  for(const recording of shared.recordings) {
    if(recording.analysisSource!=='legacy-import'||!recording.audioId)continue;
    const blob=await getAudio(recording.audioId);if(!blob)continue;
    await api.request('/api/legacy-audio/'+encodeURIComponent(recording.audioId),{method:'POST',headers:{'Content-Type':'audio/wav'},body:blob});
  }
}

function renderEntry() {
  setLanguage(language());
  app.innerHTML=hostedAccess&&!pairEntry?
    `<main class="pair-screen"><img src="/icon.svg" width="48" height="48" alt=""><h1 class="mt-20">${t('Owner sign in')}</h1>${ownerSignInForm()}<p class="form-error" id="auth-error" role="alert" tabindex="-1"></p><a class="text-link mt-16" href="/#overview">${t('Back to workshop')}</a></main>`:
    pairPage(language(),hostedAccess,entryView);
  localize(app);
  if(hostedAccess&&!pairEntry)app.querySelector('[autofocus]')?.focus();
}

async function openEntry() {
  renderEntry();
}

function showDemoUnavailable(message='') {
  app.innerHTML=`<main class="pair-screen"><h1>${t('Workshop overview is unavailable')}</h1>${message?`<p>${e(t(message))}</p>`:''}<button class="btn primary" data-action="reload">${t('Try again')}</button></main>`;
}

async function boot() {
  try {
    if(pairEntry) {
      // Connection metadata controls help links, not whether a phone can enter its code.
      if(!demoPair)hostedAccess=null;
      renderEntry();
      if(demoPair)return;
      api.request('/api/access').then(response=>response.json()).then(access=>{
        if(typeof access?.hosted!=='boolean')return;
        hostedAccess=access.hosted;
        const guidance=app.querySelector('[data-pair-guidance]');
        if(guidance){guidance.innerHTML=pairGuidance(hostedAccess);localize(guidance);}
      }).catch(()=>{});
      return;
    }
    if(entryView&&!['owner','workshop'].includes(entryView)) {
      const url=new URL(location.href);
      url.searchParams.delete('view');
      history.replaceState(null,'',url);
    }
    let cache;
    try {
      let shared=await api.workshop();
      try {pendingCount=(await api.pendingPulses()).length;cache=await api.cachedState();}catch {}
      if(demoMode&&cache?.settings?.demoSession!==shared.settings.demoSession) {
        await api.clearPending().catch(()=>{});
        pendingCount=0;
      }
      if(!demoMode&&!shared.machines.length) {
        const legacy=await loadState();
        if(legacy?.machines?.length) {const imported=await api.command('legacy.import',{state:legacy});shared=imported.state;}
      }
      await adopt(shared);await refreshConnection();await syncPending().catch(()=>{});watchWorkshop();
      if(!demoMode)restoreLegacyAudio(shared).catch(error=>toast('History is available. Some legacy audio still needs transfer from this browser: '+error.message));
      if(location.hash==='#devices') await refreshDevices();render();
    } catch(error) {
      if(error.status===401) {
        state=null;
        if(demoMode){await api.clearCachedState().catch(()=>{});showDemoUnavailable(error.message);}
        else await openEntry();
        return;
      }
      if(!cache) {try {cache=await api.cachedState();pendingCount=(await api.pendingPulses()).length;}catch {}}
      if(!cache) throw error;
      state=cache;connected=false;toast('Server unavailable. Showing the last synchronized workshop. Saved pulse rounds can be queued offline.');render();
    }
    if('serviceWorker' in navigator) {
      try {await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;swReady=true;render();}
      catch {toast('Offline app caching is unavailable. Keep the local server running.');}
    }
  } catch(error) {
    if(demoMode) {
      showDemoUnavailable(error.message);
      return;
    }
    app.innerHTML=`<div class="boot"><img src="/icon.svg" width="60" height="60" alt=""><h1>Let’s reopen your workshop.</h1><p>${e(error.message)}</p><p class="small">Allow browser storage, then reload. Existing data has not been reset.</p><button class="btn primary" data-action="reload">Reload app</button></div>`;
  }
}
matchMedia('(min-width:900px)').addEventListener('change',()=>{if(state)render();});
boot();
