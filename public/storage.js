let dbPromise;
function database() {
  if(!dbPromise) dbPromise=new Promise((resolve,reject)=>{
    const request=indexedDB.open('machine-vaidya',1);
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('state');
      request.result.createObjectStore('audio');
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(new Error('Local storage is unavailable. Allow site storage to save machine history.'));
    request.onblocked=()=>reject(new Error('Close other Machine Vaidya tabs, then reload.'));
  });
  return dbPromise;
}
export async function loadState() {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const request=db.transaction('state').objectStore('state').get('workshop');
    request.onsuccess=()=>resolve(request.result??null);
    request.onerror=()=>reject(new Error('Machine history could not be read. Reload before continuing.'));
  });
}
export async function saveState(state,audio=null) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction(['state','audio'],'readwrite');
    const store=transaction.objectStore('state'),expectedRevision=state.revision??0;
    let stale=false;
    const current=store.get('workshop');
    current.onsuccess=()=>{
      if((current.result?.revision??0)!==expectedRevision) {stale=true;transaction.abort();return;}
      store.put({...state,revision:expectedRevision+1},'workshop');
      if(audio) transaction.objectStore('audio').put(audio.blob,audio.id);
    };
    transaction.oncomplete=()=>{state.revision=expectedRevision+1;resolve();};
    transaction.onerror=()=>reject(new Error('Could not save. Storage may be full; export a backup and free space before retrying.'));
    transaction.onabort=()=>reject(new Error(stale?'Another tab saved newer workshop data. Reload before saving; your current input has not been cleared.':'Save interrupted. Your previous machine history is unchanged.'));
  });
}
export async function getAudio(id) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const request=db.transaction('audio').objectStore('audio').get(id);
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(new Error('Recording could not be loaded.'));
  });
}
