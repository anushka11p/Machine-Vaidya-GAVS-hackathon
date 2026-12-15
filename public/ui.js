import { t,locale } from './i18n.js';
import { statusFor, baselineFor, activeIncident, explanation, MODES } from './core.js';
import { DAILY_TARGET, dailyRound, weeklyQuality, checksOnDay, setupHealth, normalRows, dayKey } from './insights.js';

export const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const shapes={
  pulse:'M2 12h5l3-8 4 16 3-8h5',grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  machine:'M4 4h16v16H4z M8 8h8v5H8z M8 17h1 M12 17h4',tool:'M14 6a5 5 0 0 0-6 6L3 17a3 3 0 0 0 4 4l5-5a5 5 0 0 0 6-6l-3 3-4-4 3-3z',
  history:'M3 11a9 9 0 1 1 2.6 7 M3 4v7h7 M12 7v5l3 2',settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z',
  plus:'M12 5v14 M5 12h14',arrow:'M5 12h14 M14 7l5 5-5 5',back:'M19 12H5 M10 7l-5 5 5 5',chevron:'M9 5l7 7-7 7',
  check:'M5 12l4 4L19 6',shield:'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3z M8 12l3 3 5-6',alert:'M12 3L2 21h20L12 3z M12 9v5 M12 17h.01',
  mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 10v2a7 7 0 0 0 14 0v-2 M12 19v3 M8 22h8',
  upload:'M12 16V3 M7 8l5-5 5 5 M4 15v6h16v-6',download:'M12 3v13 M7 11l5 5 5-5 M4 16v5h16v-5',close:'M6 6l12 12 M18 6L6 18',
  sound:'M4 9h4l5-4v14l-5-4H4z M17 8a6 6 0 0 1 0 8 M20 5a10 10 0 0 1 0 14',cloud:'M7 18a5 5 0 0 1-1-10 6 6 0 0 1 11-2 6 6 0 0 1 1 12 M9 14l3-3 3 3 M12 11v10',
  search:'M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16 M17 17l5 5',leaf:'M20 3C8 2 2 7 5 15c8 8 15 1 15-12z M4 21l11-12',
  clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l3 2',note:'M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h6',
  play:'M8 4l13 8-13 8z',info:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 11v6 M12 7h.01',users:'M9 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M3 21v-4a6 6 0 0 1 12 0v4 M16 5a3 3 0 0 1 0 6 M18 15a5 5 0 0 1 3 6',
  wifi:'M3 8a15 15 0 0 1 18 0 M6 12a10 10 0 0 1 12 0 M9 16a5 5 0 0 1 6 0 M12 20h.01',box:'M3 7l9-4 9 4v11l-9 4-9-4z M3 7l9 4 9-4 M12 11v11',
  list:'M8 6h13 M8 12h13 M8 18h13 M3 6h.01 M3 12h.01 M3 18h.01',refresh:'M20 7v5h-5 M4 17v-5h5 M6 7a7 7 0 0 1 13 2 M18 17a7 7 0 0 1-13-2',
  globe:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M3 12h18 M12 3c-5 5-5 13 0 18 M12 3c5 5 5 13 0 18',help:'M9 9a3 3 0 1 1 4 3c-1 1-1 2-1 3 M12 18h.01 M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20',truck:'M2 6h12v10H2z M14 9h4l3 4v3h-7 M5 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M15 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
};
export const icon=name=>`<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${shapes[name]||shapes.pulse}"/></svg>`;
const e=escapeHtml;
const date=value=>new Intl.DateTimeFormat(locale(),{day:'numeric',month:'short',hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'}).format(new Date(value));
const ago=value=>{const hours=Math.max(0,(Date.now()-new Date(value))/3600000);if(!Number.isFinite(hours))return t('Unknown date');return hours<1?t('Just now'):new Intl.RelativeTimeFormat(locale(),{numeric:'auto'}).format(-Math.floor(hours<24?hours:hours/24),hours<24?'hour':'day');};
const demoTag=machine=>machine.demo?'<span class="sample-tag">Demo</span>':'';
const langNames={en:'English',hi:'हिन्दी',kn:'ಕನ್ನಡ'};
const incidentLabels={detected:'Review needed',draft:'Awaiting your approval',deferred:'Deferred by owner',approved:'Owner approved',awaiting_verification:'Verify repair',resolved:'Recovery verified'};

export function renderWorkshop(state,ui) {
  const lang=state.settings.language||'en',machineById=id=>state.machines.find(m=>m.id===id);
  const rowsFor=(m,kind=null)=>state.recordings.filter(r=>r.machineId===m.id&&r.mode===m.mode&&(!kind||r.kind===kind));
  const readyFor=machine=>ui.readOnly?rowsFor(machine,'baseline').length>=3:!!baselineFor(state,machine);
  const selected=(value,current)=>value===current?'selected':'';
  const badge=machine=>{const s=statusFor(state,machine.id);return `<span class="status ${s.key}">${icon(['attention','watch'].includes(s.key)?'alert':s.key==='learning'?'pulse':s.key==='verify'?'tool':'check')}${e(s.label)}</span>`;};
  const machineIcon=machine=>`<span class="machine-icon ${machine.type==='Pump'?'pump':machine.type==='Flour mill'?'mill':''}">${icon(machine.type==='Pump'?'box':machine.type==='Vehicle engine'?'truck':'machine')}</span>`;
  const todayKey=dayKey(Date.now());
  const weekday=day=>new Intl.DateTimeFormat(locale(),{weekday:'short',timeZone:'Asia/Kolkata'}).format(new Date(day+'T12:00:00+05:30'));
  // A ring that fills as today's checks are done. Presentation attributes only: the CSP blocks inline styles.
  function ring(done,target,size='small') {
    const r=size==='large'?26:14,c=2*Math.PI*r,box=(r+5)*2;
    return `<span class="check-ring ${size} ${done>=target?'full':''}" role="img" aria-label="${e(t('{done} of {target} checks today',{done,target}))}"><svg viewBox="0 0 ${box} ${box}" aria-hidden="true"><circle class="ring-track" cx="${box/2}" cy="${box/2}" r="${r}"/><circle class="ring-fill" cx="${box/2}" cy="${box/2}" r="${r}" stroke-dasharray="${(Math.min(done/target,1)*c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${box/2} ${box/2})"/></svg><span>${done}/${target}</span></span>`;
  }
  function roundCard() {
    const round=dailyRound(state),quality=ui.readOnly?null:weeklyQuality(state);
    if(!round.machines)return `<section class="panel round-card"><div class="panel-body"><div class="round-top"><span class="round-icon">${icon('clock')}</span><div><h2>${t("Today's checks")}</h2><p>${t('Daily checks start after three normal recordings.')}</p></div></div></div></section>`;
    return `<section class="panel round-card"><div class="panel-body"><div class="round-top">${ring(round.done,round.target,'large')}<div><h2>${t("Today's checks")}</h2><p>${round.remaining?e(t('{n} more to finish today',{n:round.remaining})):t('Every machine checked today')}</p></div></div>
      <div class="streak"><strong>${round.streak}</strong><span>${t(round.streak===1?'day in a row':'days in a row')}</span></div>
      <ol class="week" aria-label="${t('Last 7 days')}">${round.week.map(d=>`<li class="${d.complete?'complete':''} ${d.today?'today':''}"><i>${d.complete?icon('check'):''}</i><span>${e(weekday(d.day))}</span></li>`).join('')}</ol>
      <p class="round-note">${t('Check each machine {n} times a day, at the same spot and load.',{n:DAILY_TARGET})}${quality?.total?` ${e(t('Clear recordings this week: {clear} of {total}.',quality))}`:''}</p></div></section>`;
  }
  // The shed as owners see it: machines grouped by where they stand, one glance per machine.
  function floor(machines) {
    const zones=new Map();
    for(const m of machines){const place=m.location||t('Other');if(!zones.has(place))zones.set(place,[]);zones.get(place).push(m);}
    return [...zones].map(([place,list])=>`<div class="floor-zone ${list.length>=3?'wide':list.length===2?'pair':''}"><h3 translate="no">${e(place)}</h3><div class="floor-grid">${list.map(floorTile).join('')}</div></div>`).join('');
  }
  function floorTile(m) {
    const s=statusFor(state,m.id),ready=readyFor(m),health=ui.readOnly?null:setupHealth(state,m),done=Math.min(checksOnDay(state,m,todayKey),DAILY_TARGET);
    const tone=['attention','watch','verify'].includes(s.key)?'alert':['learning','ready'].includes(s.key)?'learning':s.key==='planned'?'planned':'ok';
    const symbol=tone==='alert'?'alert':tone==='learning'?'pulse':tone==='planned'?'tool':'check';
    return `<article class="floor-tile ${tone}"><a class="floor-main" href="#machine/${m.id}"><span class="floor-symbol">${icon(symbol)}</span><span class="floor-text"><strong translate="no">${e(m.name)}</strong><span>${t(s.label)}</span></span>${machineIcon(m)}</a>
      ${health?.status==='suspect'?`<p class="floor-flag">${icon('shield')}${t('Check its normal sound')}</p>`:''}
      <div class="floor-foot">${ready?`${ring(done,DAILY_TARGET)}<span class="floor-today">${t('today')}</span>`:`<span class="floor-today">${e(t('{n} / 3 normal rounds saved',{n:Math.min(normalRows(state,m).length,3)}))}</span>`}<button class="btn small" data-action="capture" data-id="${m.id}" ${ready?'':'data-kind="baseline"'}>${icon('mic')}${t(ready?'Check now':'Learn normal')}</button></div></article>`;
  }
  // Answers the mentor's question: what if the machine was already faulty when we learned its normal sound?
  function healthPanel(m) {
    const h=setupHealth(state,m),sib=h.siblings;
    const label={checked:'Mechanic confirmed',suspect:'Check before trusting',caution:'Trusted with care',trusted:'Normal sound trusted',pending:'Finish learning normal',unanswered:'Answer 3 setup questions'}[h.status];
    const tone={checked:'normal',suspect:'attention',caution:'learning',trusted:'normal',pending:'neutral',unanswered:'neutral'}[h.status];
    const reasons=[...h.signs.map(r=>({...r,sign:true})),...h.risks];
    const compare=sib.status==='few'?t('Similar machines compared: {n}. Learn normal on 2 or more of the same type to compare.',{n:sib.count}):t(sib.status==='odd'?'Compared with {n} similar machines: sounds different':'Compared with {n} similar machines: sounds alike',{n:sib.count});
    return `<section class="panel health-panel"><div class="panel-head"><h2>${t('Is its normal sound healthy?')}</h2>${icon('shield')}</div><div class="panel-body"><span class="status ${tone}">${icon(tone==='attention'?'alert':tone==='normal'?'check':'info')}${t(label)}</span>
      ${reasons.length?`<ul class="health-reasons">${reasons.map(r=>`<li class="${r.sign?'sign':''}">${e(t(r.text,{n:r.n}))}${r.band?` · ${e(t(r.band))}`:''}</li>`).join('')}</ul>`:''}
      <p class="health-compare">${e(compare)}</p>
      <div class="health-actions"><button class="btn small" data-action="setup-questions" data-id="${m.id}">${icon('note')}${t(h.answered?'Edit setup answers':'Answer setup questions')}</button>${['suspect','caution'].includes(h.status)?`<button class="btn small" data-action="mechanic-checked" data-id="${m.id}">${icon('check')}${t('Mechanic checked it')}</button>`:''}</div></div></section>`;
  }
  const route=ui.route||'machines',page=route.split('/')[0];
  const presentationNote=state.settings.presentation==='submission-demo'?`<div class="callout submission-demo" role="note">${icon('info')}<span>${t('Demo workshop · Simulated audio')}</span></div>`:'';
  const alerts=state.incidents.filter(i=>i.status!=='resolved'&&!machineById(i.machineId)?.demo);
  const nav=[['overview','grid','Overview'],['machines','machine','Machines'],['listen','mic','Listen'],['plans','tool','Repairs'],['devices','users','Phones']];

  function heading(title,description,actions='') {
    return `<div class="page-heading"><div><h1>${e(title)}</h1><p>${e(description)}</p></div>${actions?`<div class="page-actions">${actions}</div>`:''}</div>`;
  }
  const addButton=()=>ui.readOnly?'':`<button class="btn primary" data-action="add-machine">${icon('plus')}Add machine</button>`;
  const pulseButton=(id=null)=>`<button class="btn" data-action="${id?'capture':'choose-machine'}" ${id?`data-id="${e(id)}"`:''}>${icon('mic')}Take a pulse</button>`;
  function empty(title,description,action='') {return `<div class="empty"><span class="empty-icon">${icon('machine')}</span><h3>${e(title)}</h3><p>${e(description)}</p>${action}</div>`;}
  function table(machines) {
    if(!machines.length)return empty('No machines yet','Add your first machine.',addButton());
    return `<div class="table-scroll machine-row-table"><table class="machine-table"><thead><tr><th>${t('Machine')}</th><th>${t('Condition')}</th><th class="hide-tablet">${t('Last checked')}</th><th><span class="visually-hidden">${t('Actions')}</span></th></tr></thead><tbody>${machines.map(m=>{
      const last=rowsFor(m,'monitor').at(-1),ready=readyFor(m);
      return `<tr><td><div class="machine-label">${machineIcon(m)}<div><a class="machine-name" translate="no" href="#machine/${m.id}">${e(m.name)}</a><span class="machine-meta">${t(m.type)}${m.location?` · <span translate="no">${e(m.location)}</span>`:''}</span></div></div></td><td>${badge(m)}</td><td class="hide-tablet"><span class="row-last-check">${last?e(date(last.capturedAt||last.createdAt)):t('Not checked yet')}</span></td><td class="table-action"><a class="btn primary row-listen" href="#listen/${m.id}">${icon('mic')}<span>${t(ui.readOnly?'View status':ready?'Start listening':'Learn normal')}</span></a></td></tr>`;
    }).join('')}</tbody></table></div>`;
  }
  function machineCard(m) {
    const baseline=readyFor(m),last=rowsFor(m,'monitor').at(-1),normalCount=rowsFor(m,'baseline').length,s=statusFor(state,m.id);
    return `<article class="machine-card ${s.key}"><div class="row between">${machineIcon(m)}${badge(m)}</div><div class="card-machine-title"><h2><a translate="no" href="#machine/${m.id}">${e(m.name)}</a></h2>${demoTag(m)}</div><p class="muted small"><span>${t(m.type)}</span>${m.location?` · <span translate="no">${e(m.location)}</span>`:''}</p><div class="condition-summary">${!baseline?`<div class="calibration-progress" aria-label="${t('Learning normal')}">${[1,2,3].map(index=>`<span class="${index<=normalCount?'complete':''}">${index<=normalCount?icon('check'):index}</span>`).join('')}</div><p>${t('Learn normal')} · ${Math.min(normalCount,3)} / 3</p>`:`<p>${last?`${t('Last checked')} · ${e(date(last.capturedAt||last.createdAt))}`:t('Not checked yet')}</p>`}</div><div class="card-actions"><a class="btn primary" href="${m.demo?'#machine/':'#listen/'}${m.id}">${icon('mic')}${t(ui.readOnly?'View status':baseline?'Start listening':'Learn normal')}</a><a class="icon-btn" href="#machine/${m.id}" aria-label="${t('View machine')}">${icon('arrow')}</a></div></article>`;
  }
  const reportTranscript=event=>event.transcriptions?.[lang]||event.transcription;
  function eventsList(events,limit=Infinity) {
    if(!events.length) return empty('Nothing recorded yet','Your pulse checks, observations and maintenance decisions will appear here.');
    return `<ol class="events">${events.slice(0,limit).map(event=>`<li class="event"><span class="event-marker ${event.title.includes('change')?'amber':''}">${icon(event.title.includes('Repair')||event.title.includes('repair')?'tool':event.title.includes('change')?'alert':event.title.includes('observation')?'note':'pulse')}</span><div class="event-content"><strong>${e(t(event.title))}</strong><span class="event-machine" translate="no">${e(machineById(event.machineId)?.name||'Workshop')}</span><p translate="no">${e(['Operator observation','Worker voice report','Repair logged; verification needed'].includes(event.title)?event.detail:t(event.detail))}</p>${event.audioId?`<button class="text-link" data-action="play-audio" data-id="${e(event.audioId)}">${icon('play')}Play voice report</button>`:''}${reportTranscript(event)?`<div class="transcript"><span class="eyebrow">${t('Voice transcript')}</span><p translate="no">${e(reportTranscript(event).text)}</p><small>${t('Check against the original voice recording.')}</small></div>${reportTranscript(event).language.split('-')[0]!==lang&&ui.connection?.speech?.stt?.ready?`<button class="text-link" data-action="transcribe-report" data-id="${e(event.id)}">${t('Transcribe in the selected language')}</button>`:''}`:event.audioId&&ui.connection?.speech?.stt?.ready?`<button class="text-link" data-action="transcribe-report" data-id="${e(event.id)}">${icon('note')}Transcribe locally</button>`:''}</div><time datetime="${e(event.createdAt)}" title="${e(date(event.createdAt))}">${e(ago(event.createdAt))}</time></li>`).join('')}</ol>`;
  }
  function machinesPage() {
    const owned=state.machines.filter(machine=>!machine.demo),machines=owned.filter(machine=>(machine.name+' '+machine.location+' '+machine.type).toLowerCase().includes(ui.search.toLowerCase()));
    return `${heading('Machines','',`<button class="btn" data-action="import-workshop">${t('Import history')}</button>${addButton()}`)}${owned.length>5?`<label class="search machine-search">${icon('search')}<span class="visually-hidden">${t('Search machines')}</span><input id="machine-search" placeholder="${t('Search machines')}" value="${e(ui.search)}"></label>`:''}${!machines.length?`<section class="panel">${owned.length?empty('No matching machines','Try another name.',`<button class="btn" data-action="clear-filters">${t('Clear filters')}</button>`):empty('Add your first machine','',addButton())}</section>`:ui.machineView==='table'?`<section class="machine-table-panel">${table(machines)}</section>`:`<div class="machine-grid">${machines.map(machineCard).join('')}</div>`}`;
  }
  function overview() {
    const machines=state.machines.filter(machine=>!machine.demo);
    const learning=machines.filter(machine=>!readyFor(machine));
    const normal=machines.filter(machine=>statusFor(state,machine.id).key==='normal');
    const next=machines.find(machine=>activeIncident(state,machine.id))||learning[0]||machines[0];
    const nextIncident=next&&activeIncident(state,next.id),learnNext=next&&!nextIncident&&!readyFor(next);
    const nextCount=next?rowsFor(next,'baseline').length:0;
    const steps=[['machine','Machines','Add and check your machines.','#machines'],['mic','Listen','Learn normal sound, then listen for changes.',next?'#listen/'+next.id:'#listen'],['tool','Repairs','Review a change and plan the next step.','#plans']];
    return `${heading('Workshop overview','Check machines and plan repairs.',addButton())}
      <div class="overview-stats">${[['machine','Total machines',machines.length],['alert','Need attention',alerts.length],['pulse','Learning normal',learning.length],['check','No unusual change',normal.length]].map(([symbol,label,count])=>`<div class="overview-stat"><span class="round-icon">${icon(symbol)}</span><div><strong>${count}</strong><span>${t(label)}</span></div></div>`).join('')}</div>
      <div class="overview-grid"><section class="panel"><div class="panel-head"><h2>${t('Workshop floor')}</h2><a class="text-link" href="#machines">${t('All machines')} ${icon('arrow')}</a></div><div class="overview-machines floor">${machines.length?floor(machines):empty('Add your first machine','Start with three normal recordings at a consistent speed and load.',addButton())}</div></section>
      <div class="overview-side">${roundCard()}<aside class="panel next-step"><div class="panel-body"><span class="round-icon">${icon(nextIncident?'tool':learnNext?'mic':'check')}</span><h2 class="mt-20">${t('Your next step')}</h2>${next?`<h3 class="mt-16" translate="no">${e(next.name)}</h3><p class="mt-12">${learnNext?t('{n} / 3 normal rounds saved',{n:Math.min(nextCount,3)}):nextIncident?t('A machine needs your attention.'):t('Take a fresh sound check.')}</p><a class="btn primary wide mt-20" href="${learnNext?'#listen/'+next.id:nextIncident?'#plans/'+nextIncident.id:'#listen/'+next.id}">${icon(nextIncident?'tool':'mic')}${t(ui.readOnly?(nextIncident?'View repair status':'View status'):learnNext?'Finish setup & monitor':nextIncident?'Review inspection plan':'Start listening')}</a>`:`<p class="mt-16">${t('Add your first machine.')}</p>${addButton()}`}</div></aside></div></div>
      <div class="feature-shortcuts">${steps.map(([symbol,label,description,href])=>`<a class="feature-shortcut" href="${href}"><span class="round-icon">${icon(symbol)}</span><div><h3>${t(label)}</h3><p>${t(description)}</p></div>${icon('arrow')}</a>`).join('')}</div>`;
  }
  function machinePage(id) {
    const m=machineById(id);
    if(!m||m.demo)return `${heading('Machine not found','')}<a class="btn" href="#machines">${t('Back')} ${icon('back')}</a>`;
    if(ui.readOnly) {
      const condition=statusFor(state,id);
      const count=Math.min(rowsFor(m,'baseline').length,3);
      const history=rowsFor(m);
      const incident=activeIncident(state,id);
      return `<a class="detail-back" href="#machines">${icon('back')}${t('All machines')}</a>
        ${heading(m.name,t(m.type))}
        <section class="panel"><div class="panel-body stack">
          <h2>${t(condition.label)}</h2>
          <p>${t('{n} / 3 normal rounds saved',{n:count})}</p>
          <p>${t('Previous recordings')} · ${history.length}</p>
          ${history.some(row=>row.simulation)?`<p class="small muted">${t('Includes generated audio.')}</p>`:''}
          ${incident?`<a class="btn" href="#plans/${incident.id}">${t('View repair status')}</a>`:''}
          <button class="btn primary" data-action="owner-sign-in">${t('Owner sign in')}</button>
        </div></section>`;
    }
    const normal=rowsFor(m,'baseline'),baseline=baselineFor(state,m),last=rowsFor(m,'monitor').at(-1),incident=activeIncident(state,id),condition=statusFor(state,id);
    return `<a class="detail-back" href="#machines">${icon('back')}${t('All machines')}</a><div class="page-heading"><div><h1 translate="no">${e(m.name)}</h1><p>${t(m.type)}${m.location?` · <span translate="no">${e(m.location)}</span>`:''}</p></div><div class="page-actions">${pulseButton(id)}<a class="btn primary" href="#listen/${m.id}">${icon('mic')}${t(baseline?'Start listening':'Learn normal')}</a></div></div><div class="detail-grid"><div class="stack"><section class="panel"><div class="panel-body"><div class="condition-hero ${condition.key}"><span class="condition-symbol">${icon(['attention','watch','verify'].includes(condition.key)?'alert':condition.key==='learning'?'pulse':'check')}</span><div><h2>${t(condition.label)}</h2><p>${last?`${t('Last checked')} · ${e(date(last.capturedAt||last.createdAt))}`:t('Not checked yet')}${baseline?` · ${e(t('{done} of {target} checks today',{done:Math.min(checksOnDay(state,m,todayKey),DAILY_TARGET),target:DAILY_TARGET}))}`:''}</p></div></div></div></section>
    ${!incident&&setupHealth(state,m).status==='suspect'?`<section class="notice-panel health-notice"><div class="notice-icon">${icon('shield')}</div><div><h2>${t('Its normal sound may already include a fault')}</h2><p>${t('Machine Vaidya compares every check with this machine’s normal sound. If that sound was learned while a fault was present, the fault can look normal. Ask a mechanic to look once, then mark it checked.')}</p><button class="btn" data-action="mechanic-checked" data-id="${m.id}">${icon('check')}${t('Mechanic checked it')}</button></div></section>`:''}${incident?`<section class="notice-panel"><div class="notice-icon">${icon('alert')}</div><div><h2>${t('Need attention')}</h2><p>${e(explanation(m,incident,lang))}</p><div class="row wrap mt-20"><a class="btn primary" href="#plans/${incident.id}">${t('Review inspection plan')} ${icon('arrow')}</a><button class="btn" data-action="speak" data-id="${incident.id}">${icon('sound')}${t('Play')}</button></div></div></section>`:''}
    <section class="panel"><div class="panel-head"><h2>${t('Operator observation')}</h2>${icon('mic')}</div><div class="panel-body"><button class="btn primary wide" data-action="voice-report" data-id="${m.id}">${icon('mic')}${t('Record worker report')}</button><details class="mt-20"><summary>${t('Write a note')}</summary><form class="note-form mt-16" data-form="observation" data-id="${id}"><label class="field" for="observation">${t('What did you notice?')}</label><textarea class="note-input" id="observation" name="note" aria-label="${t('Operator observation')}" required minlength="3" maxlength="2000"></textarea><button class="btn wide" type="submit">${icon('note')}${t('Save observation')}</button></form></details></div></section>
    <section class="panel"><div class="panel-body"><details><summary>${t('Previous recordings')} · ${rowsFor(m).length}</summary><div class="record-list mt-20">${rowsFor(m).slice(-8).reverse().map(r=>`<div class="record-item"><span class="record-icon">${icon('sound')}</span><div class="record-info"><strong>${t(r.kind==='baseline'?'Normal recording':'Sound check')}</strong><small>${e(date(r.createdAt))} · ${r.features.duration.toFixed(1)} s${r.simulation?` · ${t('Generated audio')}`:''}</small></div>${r.audioId?`<button class="btn" data-action="play-audio" data-id="${r.audioId}">${icon('play')}${t('Play')}</button>`:''}</div>`).join('')||`<p>${t('Not checked yet')}</p>`}</div></details><details class="mt-20"><summary>${t('Timeline')}</summary>${eventsList(state.events.filter(event=>event.machineId===id).slice().reverse(),5)}</details></div></section></div>
    <aside class="stack"><section class="panel baseline-panel"><div class="panel-head"><h2>${t('Learn normal')}</h2>${icon('pulse')}</div><div class="panel-body"><div class="baseline-dots" aria-label="${t('Learning normal')}">${[0,1,2].map(index=>`<span class="${normal.length>index?'filled':''}">${normal.length>index?icon('check'):index+1}</span>`).join('')}</div><h3>${Math.min(normal.length,3)} / 3 · ${t('Normal recordings')}</h3><p>${t('Use the same position and load.')}</p><button class="btn wide mt-20" data-action="capture" data-id="${id}" data-kind="baseline" ${incident?'disabled':''}>${icon('plus')}${t('Add normal pulse')}</button></div></section>${healthPanel(m)}<section class="panel"><div class="panel-head"><h2>${t('Machine settings')}</h2></div><div class="panel-body"><label class="field" for="operating-mode">${t('Current load')}</label><select class="input" id="operating-mode" data-id="${id}" ${incident?'disabled':''}>${Object.entries(MODES).map(([key,label])=>`<option value="${key}" ${selected(key,m.mode)}>${t(label)}</option>`).join('')}</select><button class="btn danger wide mt-20" data-action="delete-machine" data-id="${id}">${t('Delete machine')}</button></div></section>${m.demo?`<section class="panel demo-controls"><div class="panel-head"><h2>${t('Examples')}</h2></div><div class="panel-body demo-toolbar"><button class="btn" data-action="demo-pulse" data-id="${id}" data-changed="false">${icon('check')}Normal pulse</button><button class="btn" data-action="demo-pulse" data-id="${id}" data-changed="true" ${!baseline?'disabled':''}>${icon('pulse')}Changed pulse</button></div></section>`:''}</aside></div>`;
  }
  function planCard(incident) {
    const m=machineById(incident.machineId),plan=incident.plan,editable=['detected','draft','deferred'].includes(incident.status);
    const service=(state.services||[]).find(row=>row.incidentId===incident.id),mechanic=service&&(state.contacts||[]).find(row=>row.id===service.contactId);
    const advice=plan?.localAdvice;
    const sections=advice?.advisories||plan?.advisories;
    const firstSentence=text=>String(text||'').trim().split(/(?<=[.!?।])\s+/u)[0];
    const aiBrief=sections?[sections.watch,sections.planner].map(firstSentence).filter(Boolean).join(' '):firstSentence(plan?.advisory);
    const brief=incident.resolution==='owner_review'?['Alert closed after owner review.','No repair has been verified.']:incident.status==='resolved'?['Repair verified.','Continue regular sound checks.']:incident.status==='approved'?["Inspection plan approved.","Confirm the mechanic's visit."]:incident.status==='awaiting_verification'?['Repair saved. Check its sound.','Recovery is not verified yet.']:['Sound changed. Inspection needed.','Review and approve the plan.'];
    if(ui.readOnly) {
      return `<article class="plan-card compact-plan">
        <div class="plan-top"><h2 translate="no">${e(m.name)}</h2><span class="status">${t(incidentLabels[incident.status])}</span></div>
        <div class="panel-body stack"><div class="repair-brief">${brief.map(line=>`<p>${e(t(line))}</p>`).join('')}</div>
        <button class="btn primary" data-action="owner-sign-in">${t('Owner sign in')}</button></div>
      </article>`;
    }
    return `<article id="plan-${incident.id}" class="plan-card compact-plan ${route.split('/')[1]===incident.id?'selected':''}"><div class="plan-top"><div class="machine-label">${machineIcon(m)}<div><h2><a translate="no" href="#machine/${m.id}">${e(m.name)}</a>${demoTag(m)}</h2><span class="machine-meta">${t(m.type)} · ${t(MODES[incident.evidence.mode])}</span></div></div><span class="status ${incident.status==='resolved'?'normal':incident.status==='approved'?'planned':'attention'}">${icon(incident.status==='resolved'?'check':'clock')}${t(incident.resolution==='owner_review'?'Closed after owner review':incidentLabels[incident.status])}</span></div>${incident.review?`<div class="callout mt-16"><strong>${t(incident.review.label)}</strong><p translate="no">${e(incident.review.notes)}</p></div>`:''}
    <div class="plan-body"><div class="plan-evidence"><div class="explanation mt-16"><div class="repair-brief">${brief.map(line=>`<p>${e(t(line))}</p>`).join('')}</div><button class="btn" data-action="speak" data-id="${incident.id}">${icon('sound')}${t('Listen to explanation')}</button></div>
    ${editable&&!plan?.advisory?(ui.connection?.ai?.ready?`<button class="btn mt-20" data-action="agent" data-id="${incident.id}">${icon('users')}${t('Generate AI proposal')}</button>`:`<a class="text-link mt-16" href="#plans">${t('AI advice is unavailable. Write your inspection plan below.')}</a>`):''}
    ${plan?.advisory?`<details class="agent-advisory mt-20"><summary>${t('AI proposal')} · ${t('Review before approval')}</summary>${advice&&advice.language!==lang?`<p class="field-hint">${e(t('Saved advice is in {language}.',{language:langNames[advice.language]||advice.language}))}</p>`:''}<p class="repair-ai-brief" translate="no">${e(aiBrief)}</p></details>`:''}
</div>
    <details class="plan-proposal" ${editable&&!plan?'open':''}><summary>${t(editable?'Inspection proposal':'Your inspection plan')}</summary>${editable?`<form class="plan-editor mt-20" data-form="plan" data-id="${incident.id}"><label class="field" for="window-${incident.id}">${t('Preferred inspection window')}</label><input class="input" id="window-${incident.id}" name="window" placeholder="${t('Choose a suitable time')}" value="${e(plan?.window??(m.window==='After shift; time to be confirmed'?'':m.window))}" required maxlength="120"><label class="field" for="mechanic-${incident.id}">${t('Mechanic')}</label><input class="input" id="mechanic-${incident.id}" name="mechanic" value="${e(plan?.mechanic==='Owner to assign'?'':plan?.mechanic||'')}" maxlength="100"><label class="field" for="parts-${incident.id}">${t('Parts / inspection notes')}</label><textarea class="input" id="parts-${incident.id}" name="parts" placeholder="${t('Confirm part requirement after inspection')}" maxlength="200">${e(plan?.parts||'')}</textarea><button class="btn primary" type="submit">${icon('note')}${t(plan?'Update proposal':'Draft inspection plan')}</button></form>`:`<dl class="definition mt-20"><div><dt>${t('Proposed window')}</dt><dd translate="no">${e(plan?.window)}</dd></div><div><dt>${t('Mechanic')}</dt><dd translate="no">${e(mechanic?.name||(plan?.mechanic==='Owner to assign'?t('Owner to assign'):plan?.mechanic))}</dd></div><div><dt>${t('Booking')}</dt><dd><span class="pill">${t(service?'Confirmed by owner':'Not requested by app')}</span></dd></div><div><dt>${t('Parts / notes')}</dt><dd translate="no">${e(plan?.parts)}</dd></div></dl>${service?`<p translate="no">${e(mechanic?.name||plan?.mechanic)} · ${e(date(service.when))}</p><p translate="no">${e(service.confirmation)}</p>`:''}${incident.repairNotes?`<div class="voice-note mt-20"><strong>${t('Mechanic findings')}</strong><p translate="no">${e(incident.repairNotes)}</p>${incident.confirmedFault?`<small>${t(incident.confirmedFault.label)} · <span translate="no">${e(incident.confirmedFault.confirmedBy)}</span></small>`:''}</div>`:''}${incident.status==='awaiting_verification'?`<div class="callout amber mt-20">${t('Record a fresh sound check after the repair, at the same load.')}</div>`:''}${incident.status==='resolved'&&incident.resolution!=='owner_review'?`<div class="callout success mt-20">${t('Repair verified')}</div>`:''}`}</details></div>
    <div class="plan-actions">${plan&&editable?`<button class="btn primary" data-action="approve" data-id="${incident.id}">${icon('check')}${t('Approve inspection plan')}</button>`:''}${incident.status==='approved'?`<button class="btn primary" data-action="repair" data-id="${incident.id}">${icon('tool')}${t('Log completed repair')}</button>`:''}${incident.status==='awaiting_verification'?`<button class="btn primary" data-action="capture" data-id="${m.id}">${icon('mic')}${t('Verify with a pulse')}</button>`:''}
    ${editable||incident.status==='approved'?`<details class="plan-more"><summary>${t('More options')}</summary><div class="row wrap mt-12">${editable?`<button class="btn" data-action="review-alert" data-id="${incident.id}">${t('Review noise / load explanation')}</button>${plan?`<button class="btn" data-action="defer" data-id="${incident.id}" ${incident.status==='deferred'?'disabled':''}>${t('Decide later')}</button>`:''}${ui.connection?.ai?.ready&&plan?.advisory?`<button class="btn" data-action="agent" data-id="${incident.id}">${t('Generate AI proposal')}</button>`:''}`:`<button class="btn" data-action="copy-plan" data-id="${incident.id}">${t('Copy plan to share')}</button>`}</div></details>`:''}</div></article>`;
  }
  function plansPage() {
    const incidents=state.incidents.filter(incident=>!machineById(incident.machineId)?.demo).slice().sort((a,b)=>(a.status==='resolved')-(b.status==='resolved'));
    const selectedId=route.split('/')[1];
    if(selectedId){
      const incident=incidents.find(item=>item.id===selectedId);
      return `${heading('Repair plans','')}<a class="text-link repair-back" href="#plans">${icon('back')}${t('All repairs')}</a>${incident?planCard(incident):empty('No inspection plans yet','')}`;
    }
    return `${heading('Repair plans','')}${incidents.length?`<div class="repair-list">${incidents.map(incident=>{const machine=machineById(incident.machineId);return `<a class="repair-row" href="#plans/${incident.id}">${machineIcon(machine)}<div><strong translate="no">${e(machine.name)}</strong><span>${t(incident.resolution==='owner_review'?'Closed after owner review':incidentLabels[incident.status])}</span></div>${icon('chevron')}</a>`;}).join('')}</div>`:`<section class="panel">${empty('No inspection plans yet','Three repeated sound changes create an alert here.',`<a class="btn primary" href="#listen">${t('Start listening')} ${icon('arrow')}</a>`)}</section>`}`;
  }

  const titles={overview:'Overview',machines:'Machines',machine:'Machine',plans:'Repairs',listen:'Listen',devices:'Phones',outbox:'Pending audio'};
  const content=ui.productContent??(page==='overview'?overview():page==='machine'?machinePage(route.split('/')[1]):page==='plans'?plansPage():machinesPage());
  
  return `<div class="shell"><aside class="sidebar"><a class="brand" href="#overview"><img src="/icon.svg" alt="" width="38" height="38"><div><strong>Machine Vaidya</strong></div></a><nav class="nav-group" aria-label="Main navigation">${nav.map(([key,img,label])=>`<a class="nav-item ${page===key||(page==='machine'&&key==='machines')?'active':''}" href="#${key}" aria-label="${label}" title="${label}" ${page===key||(page==='machine'&&key==='machines')?'aria-current="page"':''}>${icon(img)}<span>${label}</span>${key==='plans'&&alerts.length?`<span class="nav-count">${alerts.length}</span>`:''}</a>`).join('')}</nav></aside><div class="workspace"><header class="topbar"><div class="breadcrumb"><span>My workshop</span>${icon('chevron')}<strong>${e(titles[page]||'Overview')}</strong></div><a class="mobile-brand" href="#overview"><img src="/icon.svg" alt="" width="30" height="30"><strong>Machine Vaidya</strong></a><div class="top-actions">${ui.readOnly?`<button class="btn logout-button" data-action="owner-sign-in">${t('Owner sign in')}</button>`:`<button class="btn logout-button" data-action="logout">${t('Log out')}</button><span class="connection ${!ui.connected?'offline':''}"><span class="dot"></span><span>${ui.connected?'Server connected':'Offline cache'}</span></span>`}<div class="language-control">${icon('globe')}<label class="visually-hidden" for="header-language">Alert language</label><select id="header-language">${Object.entries(langNames).map(([key,label])=>`<option value="${key}" ${selected(key,lang)}>${label}</option>`).join('')}</select></div></div></header><main id="main" tabindex="-1">${ui.pendingCount?`<div class="sync-strip"><button class="btn" data-action="sync-pulses">${e(t('Sync {n} pending recordings',{n:ui.pendingCount}))}</button><a class="text-link" href="#outbox">${t('Review pending audio')}</a></div>`:''}${presentationNote}${content}</main></div></div>`;
}
