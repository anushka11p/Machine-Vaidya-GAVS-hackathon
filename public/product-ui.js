import { t,languages,locale } from './i18n.js';
import {escapeHtml as e,icon} from './ui.js';
import {baselineFor,statusFor,MODES} from './core.js';

const heading=(label,title,description,action='')=>`<div class="page-heading"><div><span class="eyebrow">${label}</span><h1>${title}</h1><p>${description}</p></div><div class="page-actions">${action}</div></div>`;
const options=(rows,key='name')=>rows.map(row=>`<option value="${e(row.id)}">${e(row[key])}</option>`).join('');
const date=value=>new Date(typeof value==='number'?value*1000:value).toLocaleString(locale());
const panel=(title,body,subtitle='')=>`<section class="panel"><div class="panel-head"><div><h2>${title}</h2>${subtitle?`<p>${subtitle}</p>`:''}</div></div><div class="panel-body">${body}</div></section>`;

export function livePage(state,ui) {
  const machines=state.machines.filter(m=>!m.demo),selected=machines.find(m=>m.id===ui.selected)||machines[0];
  if(ui.readOnly) {
    const title=t('Listening station');
    const choices=machines.map(machine=>`<option value="${e(machine.id)}" ${machine.id===selected?.id?'selected':''}>${e(machine.name)}</option>`).join('');
    const picker=selected?`<label class="field">${t('Machine')}<select id="live-machine">${choices}</select></label><p>${t(statusFor(state,selected.id).label)}</p>`:'';
    return heading('',title,'')+panel(t('Machine status'),`<div class="stack">${picker}</div>`);
  }
  const ready=selected&&!!baselineFor(state,selected),features=ui.latest?.features,result=ui.latest?.result,learning=ui.running&&ui.phase==='calibrate';
  const normalCount=selected?state.recordings.filter(r=>r.machineId===selected.id&&r.mode===selected.mode&&r.kind==='baseline').length:0;
  const path=features?.waveform?.map((value,index)=>`${index?'L':'M'}${index*8},${80-Math.min(65,value*220)}`).join(' ')||'';
  
  const incident=selected&&state.incidents.find(i=>i.machineId===selected.id&&i.status!=='resolved');
  return `${heading('',t('Listening station'),'',`<a class="btn" href="#devices">${icon('users')}${t('Connect a phone')}</a>`)}
  ${selected?.alertPause&&new Date(selected.alertPause.until)>new Date()?`<div class="callout amber mb-20"><strong>${e(t('Repeated alerts paused until {time}',{time:date(selected.alertPause.until)}))}</strong><p>${e(t(selected.alertPause.reason))}. ${t('Audio and scores are still recorded.')}</p><button class="btn mt-12" data-action="resume-alerts" data-id="${selected.id}">${t('Resume alerts now')}</button></div>`:''}
  <div class="listening-layout"><div class="stack"><section class="listening-console"><div class="console-top"><span class="sensor-state ${ui.running?'is-live':''}"><i></i>${t(learning?'LEARNING NORMAL':ui.running?'MICROPHONE LIVE':ui.starting?'CONNECTING':'STATION READY')}</span><span class="console-device">${t(ui.connected?'Workshop server online':'Offline cache')}</span></div><div class="console-select"><label for="live-machine">${t('Machine at this listening position')}</label><select id="live-machine" ${ui.running||ui.starting?'disabled':''}>${machines.length?machines.map(m=>`<option value="${m.id}" translate="no" ${m.id===selected?.id?'selected':''}>${e(m.name)}${m.location?' · '+e(m.location):''}</option>`).join(''):`<option value="">${t('Add your first machine')}</option>`}</select><div class="row between"><span>${selected?t(MODES[selected.mode]):t('Choose a machine')}</span><span>${ready?t('Provisional baseline ready'):e(t('{n} / 3 normal rounds saved',{n:normalCount}))}</span></div></div>
  <div class="guided-learning">${!ready&&!ui.running&&!ui.starting&&selected?`<p><strong>${e(t('{n} normal round(s) remaining.',{n:3-normalCount}))}</strong> ${t('We will finish learning, then start monitoring automatically.')}</p><label class="checkbox mt-16"><input id="live-normal-confirm" data-profile="${e(selected.mode)}" type="checkbox">${t('I confirm this machine is operating normally at the selected load and marked listening position.')}</label>`:''}</div>
  <div class="console-actions">${ui.running||ui.starting?`<button class="btn stop-listening" data-action="live-stop">${icon('close')}${t('Stop listening')}</button>`:`<button class="btn primary" data-action="live-start" ${!selected||(!ready&&!ui.connected)?'disabled':''}>${icon('mic')}${t(ready?'Start live listening':'Finish setup & monitor')}</button>`}</div>
  <div class="live-display"><div class="live-condition"><span class="round-icon">${icon(learning?'pulse':result?.abnormal?'alert':'mic')}</span><strong class="live-result ${result?.abnormal?'warn':''}">${learning?e(t('Learning round {n} of 3',{n:normalCount+1})):t(result?result.abnormal?'Change detected':'Within learned range':'Awaiting sound')}</strong></div><svg class="live-waveform" viewBox="0 0 632 100" role="img" aria-label="${t('Recent live evidence')}"><path class="wave-grid" d="M0 20H632 M0 50H632 M0 80H632"/>${path?`<path class="wave-signal" d="${path}"/>`:''}</svg><div class="level-row"><span id="live-signal">${t(ui.running?'Waiting for next audio window':'Microphone is off')}</span><strong id="live-elapsed">${ui.running?t('Listening'):'00:00'}</strong></div><meter id="live-level" min="0" max="1" value="0" aria-label="${t('Live microphone level')}"></meter></div><p class="console-message" role="status">${e(t(ui.message))}</p></section>
  ${!ready&&selected?`<button class="btn" data-action="capture" data-id="${selected.id}" data-kind="baseline">${icon('plus')}${t('Record normal pulse')}</button>`:!selected?`<button class="btn primary" data-action="add-machine">${icon('plus')}${t('Add machine')}</button>`:''}
  ${incident?panel(t('Need attention'),`<p>${t('A change needs an inspection; it does not confirm a fault.')}</p><a class="btn primary wide mt-16" href="#plans/${incident.id}">${t('Review inspection plan')} ${icon('arrow')}</a>`):''}
  </div><aside class="stack">${panel(t('Listening position'),`<ol class="setup-steps"><li>${t('Place the phone safely at the same marked spot.')}</li><li>${t('Use the same speed and load as normal calibration.')}</li><li>${t('Keep this browser tab and the screen open.')}</li></ol>`)}

  </aside></div>`;
}

export function phonePairAddress(info) {
  return info?.publicUrl?new URL('/?view=pair',info.publicUrl).href:info?.mobile?.url;
}

export function devicesPage(info,connected) {
  const hosted=!!info?.publicUrl,address=phonePairAddress(info);
  const setup=hosted?`<p>${t('Open this address on the phone, then enter a pairing code.')}</p>`:`<ol class="setup-steps"><li>${t('Connect to the same Wi-Fi as this computer.')}</li><li><a class="text-link" href="/phone-setup.html" target="_blank" rel="noopener">${t('Android setup guide')}</a></li></ol>`;
  const guide=hosted?`<details class="mt-20"><summary>${t('Android setup guide')}</summary><ol class="setup-steps"><li>${t('Open the HTTPS pairing link in Chrome on your phone.')}</li><li>${t('Enter the code, give the phone a name, and select Pair this device.')}</li><li>${t('Open Listen, select a machine, and allow microphone access.')}</li></ol></details>`:'';
  const certificate=hosted?`<details class="mt-20"><summary>${t('Certificate details')}</summary><p>${t('Your browser verifies the certificate for the hosted HTTPS address automatically.')}</p><code translate="no">${e(new URL(info.publicUrl).hostname)}</code></details>`:info?.mobile?`<details class="mt-20"><summary>${t('Certificate details')}</summary><a class="text-link" href="${e(info.mobile.certificateUrl)}" target="_blank" rel="noopener">${t('Download certificate')}</a><p class="fingerprint small" translate="no">SHA-256: ${e(info.mobile.fingerprintSha256)}</p></details>`:'';
  const devices=info?.devices||[],sessions=info?.sessions||[];
  const stateNames={listening:'Listening',calibrating:'Learning normal',stopped:'Stopped',interrupted:'Disconnected',offline_import:'Offline recording',revoked:'Revoked'};
  const deviceCards=`${panel(t('Connect your phone'),`${setup}${address?`<div class="phone-address"><a translate="no" href="${e(address)}" target="_blank" rel="noopener">${e(address)}</a></div>`:`<p class="form-error">${t('Phone HTTPS setup is needed.')}</p>`}<label class="field mt-20" for="pair-role">${t('Phone access')}</label><select id="pair-role"><option value="owner">${t('Owner · recordings and approvals')}</option><option value="operator">${t('Operator · recordings only')}</option></select><button class="btn primary wide mt-20" data-action="pair-code" ${!connected||info?.error?'disabled':''}>${icon('plus')}${t('Generate pairing code')}</button><p class="field-hint">${t('The code works once and expires in five minutes.')}</p>${guide}${certificate}`)}
  ${panel(t('Paired devices'),info?.error?`<p class="form-error">${e(t(info.error))}</p>`:devices.length?devices.map(device=>{const online=!device.revoked&&device.expires>Date.now()/1000&&Date.now()/1000-device.last_seen<45;return `<div class="device-entry"><span class="round-icon">${icon('users')}</span><div><strong translate="no">${e(device.name)}</strong><small>${t(device.role==='owner'?'Owner':'Operator')} · ${t(device.revoked?'Revoked':online?'Online':'Offline')}</small><small>${t('Last seen')} · ${e(date(device.last_seen))}</small></div><button class="btn" data-action="revoke-device" data-id="${device.id}" ${device.revoked?'disabled':''}>${t(device.revoked?'Revoked':'Revoke access')}</button></div>`;}).join(''):`<p class="muted">${t('No phone is paired yet.')}</p>`)}`;
  return `${heading('',t('Phones & sensors'),'',`<button class="btn" data-action="refresh-devices">${icon('refresh')}${t('Refresh devices')}</button>`)}<div class="settings-grid"><div class="stack">${deviceCards}</div><div class="stack">${panel(t('Listening sessions'),sessions.length?sessions.map(session=>`<div class="integration"><div><strong translate="no">${e(session.machine_name||session.machine_id)}</strong><small translate="no">${e(session.device_name||session.device_id)}</small><small>${t(MODES[session.mode]||session.mode)} · ${e(date(session.last_seen))}</small></div><span class="status ${['listening','calibrating'].includes(session.status)?'normal':'neutral'}">${t(stateNames[session.status]||session.status)}</span></div>`).join(''):`<p class="muted">${t('No listening sessions yet.')}</p>`)}<a class="btn primary" href="#listen">${icon('mic')}${t('Start listening')}</a></div></div>`;
}

export function ownerSignInForm(judgePassword='') {
  return `<form class="stack mt-16" data-form="owner-login">
    <label class="field">${t(judgePassword?'Password':'Owner password')}<input name="password" type="password" autocomplete="current-password" required maxlength="256" autofocus></label>
    <label class="checkbox"><input type="checkbox" id="show-owner-password">${t('Show password')}</label>
    <button class="btn primary" type="submit">${t('Sign in')} ${icon('arrow')}</button>
    ${judgePassword?`<p class="callout">${t('Judge password')} <code translate="no">${e(judgePassword)}</code><br>${t('Opens a read-only workshop view.')}</p>`:''}
  </form>`;
}

export function pairGuidance(hosted) {
  if(hosted!==false)return `<div class="row wrap mt-20"><a class="text-link" href="/#overview">${icon('back')}${t('Back to workshop')}</a></div>`;
  const loopback=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  return `${loopback?`<button class="btn wide mt-20" data-action="local-login">${t('Open workshop')}</button>`:''}<a class="text-link mt-16" href="/phone-setup.html">${t('Android setup guide')} ${icon('arrow')}</a>`;
}

export function pairPage(language='en',hosted=false) {
  return `<main class="pair-screen"><div class="row between"><img src="/icon.svg" width="48" height="48" alt=""><label class="visually-hidden" for="entry-language">${t('Language')}</label><select id="entry-language">${Object.entries(languages).map(([key,label])=>`<option value="${key}" ${key===language?'selected':''}>${label}</option>`).join('')}</select></div><h1 class="mt-20">${t('Connect your phone')}</h1><p>${t('Ask the workshop owner to open Phones and select Generate pairing code.')}</p><form class="stack mt-20" data-form="pair"><label class="field">${t('Pairing code')}<input name="code" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" required autocomplete="one-time-code"></label><label class="field">${t('Name this device')}<input name="name" maxlength="80" required></label><button class="btn primary" type="submit">${t('Pair this device')} ${icon('arrow')}</button></form><div data-pair-guidance>${pairGuidance(hosted)}</div><p class="form-error" id="auth-error" role="alert" tabindex="-1"></p></main>`;
}

export function outboxPage(pulses,state) {
  return `${heading('',t('Pending audio'),t('Recordings stay on this phone until they are sent.'),`<button class="btn primary" data-action="sync-pulses">${icon('refresh')}${t('Send again')}</button>`)}${panel(t('Recordings to send'),pulses.length?pulses.map(pulse=>`<div class="outbox-entry"><div><strong translate="no">${e(state.machines.find(m=>m.id===pulse.machineId)?.name||t('Unknown machine'))}</strong><p class="small muted">${t(pulse.kind==='voice'?'Worker voice report':pulse.kind==='baseline'?'Normal recording':'Sound check')} · ${t(MODES[pulse.mode])} · ${e(date(pulse.capturedAt||pulse.queuedAt))}</p>${pulse.error?`<p class="form-error">${e(t(pulse.error))}</p>`:`<p class="small muted">${t('Waiting to send')}</p>`}</div><div class="row wrap"><button class="btn" data-action="download-pending" data-id="${pulse.id}">${icon('download')}${t('Download WAV')}</button><button class="btn" data-action="remove-pending" data-id="${pulse.id}">${t('Remove pending copy')}</button></div></div>`).join(''):`<p class="muted">${t('All recordings have been sent.')}</p>`)}${pulses.length?`<p class="field-hint mt-20">${t('Download any recording you need before removing it.')}</p>`:''}`;
}
