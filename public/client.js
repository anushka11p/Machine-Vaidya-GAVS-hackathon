// The API owns mutations; this database is an offline cache and durable audio outbox.
export const hosted = typeof document !== 'undefined' && document.documentElement.hasAttribute('data-hosted');
export const entryView = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('view');
export const demoMode = hosted && !['owner','workshop','pair'].includes(entryView);
export const apiPath = path => demoMode ? '/demo'+path : path;

let dbPromise;
function database() {
  return dbPromise??=new Promise((resolve,reject)=>{
    const request=indexedDB.open(demoMode?'machine-vaidya-demo':'machine-vaidya-sync',1);
    request.onupgradeneeded=()=>{request.result.createObjectStore('cache');request.result.createObjectStore('pulses',{keyPath:'id'});};
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(new Error('Offline storage is unavailable.'));
  });
}
async function storeValue(store,method,...args) {
  const db=await database();return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,method==='get'||method==='getAll'?'readonly':'readwrite');
    const request=tx.objectStore(store)[method](...args);let result;
    request.onsuccess=()=>{result=request.result;};tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(new Error('Offline data could not be saved. Free storage before recording again.'));
  });
}
export const cacheState=state=>storeValue('cache','put',state,'workshop');
export const cachedState=()=>storeValue('cache','get','workshop');
export const clearCachedState=()=>storeValue('cache','delete','workshop');
export const pendingPulses=async()=>(await storeValue('pulses','getAll')).sort((a,b)=>(a.capturedAt||a.queuedAt||'').localeCompare(b.capturedAt||b.queuedAt||''));
export async function queuePulse(pulse) {
  const existing=await pendingPulses();
  if(existing.length>=300&&!existing.some(p=>p.id===pulse.id)) throw new Error('300 audio windows are waiting to sync. Listening stopped to protect device storage. Reconnect and sync before recording more.');
  return storeValue('pulses','put',{...pulse,queuedAt:pulse.queuedAt||new Date().toISOString()});
}
export const removePending=id=>storeValue('pulses','delete',id);
export const clearPending=()=>storeValue('pulses','clear');

export async function request(path,options={},retried=false) {
  let response;
  try {response=await fetch(apiPath(path),{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(30000),...options});}
  catch {const error=new Error('Workshop server is unreachable. Check Wi-Fi and keep the desktop server running.');error.network=true;throw error;}
  if(!response.ok) {
    if(response.status===401&&!demoMode&&!retried&&path!=='/api/workshop'&&['localhost','127.0.0.1','[::1]'].includes(location.hostname)) {
      const session=await fetch('/api/workshop',{cache:'no-store',credentials:'same-origin'}).catch(()=>null);
      if(session?.ok) return request(path,options,true);
    }
    const data=await response.json().catch(()=>({}));
    const error=new Error(data.error|| (typeof data.detail==='string'?data.detail:'The request could not be completed.'));
    error.status=response.status;if([502,503,504].includes(response.status))error.network=true;throw error;
  }
  return response;
}
export async function workshop() {return (await request('/api/workshop')).json();}
export async function command(kind,payload={},id=crypto.randomUUID()) {
  return (await request('/api/commands',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,kind,payload})})).json();
}
export async function sendPulse(pulse) {
  if(pulse.kind==='voice') {
    const headers={'Content-Type':'audio/wav','X-Command-Id':pulse.id};
    if(pulse.capturedAt) headers['X-Captured-At']=pulse.capturedAt;
    return (await request(`/api/machines/${encodeURIComponent(pulse.machineId)}/voice-notes`,{method:'POST',headers,body:pulse.blob})).json();
  }
  const headers={'Content-Type':'audio/wav','X-Command-Id':pulse.id,'X-Pulse-Kind':pulse.kind,'X-Profile':pulse.mode,'X-Pulse-Source':pulse.source,'X-Normal-Confirmed':String(!!pulse.normalConfirmed)};
  if(pulse.sessionId) headers['X-Live-Session']=pulse.sessionId;
  if(pulse.offlineSession) headers['X-Offline-Session']=pulse.offlineSession;
  if(pulse.capturedAt) headers['X-Captured-At']=pulse.capturedAt;
  if(pulse.qualityEpoch) headers['X-Quality-Epoch']=String(pulse.qualityEpoch);
  if(pulse.verificationConfirmed) headers['X-Verification-Confirmed']='true';
  return (await request(`/api/machines/${encodeURIComponent(pulse.machineId)}/pulses`,{method:'POST',headers,body:pulse.blob})).json();
}
export async function serverAudio(id) {return (await request('/api/audio/'+encodeURIComponent(id))).blob();}
