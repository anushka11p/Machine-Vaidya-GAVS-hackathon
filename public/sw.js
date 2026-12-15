const CACHE='machine-vaidya-product-v25';
const SHELL=['/','/index.html','/i18n-guides.js','/i18n-workflows.js','/i18n-extra.js','/i18n.js','/design.css','/workshop.css','/product.css','/app.js','/demo.js','/ui.js','/product-ui.js','/client.js','/live.js','/core.js','/insights.js','/signal.js','/storage.js','/audio.js','/recorder-worklet.js','/agents.js','/icon.svg','/manifest.webmanifest','/guide.js','/phone-setup.html','/provider-setup.html'];
self.addEventListener('install',event=>{event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('machine-vaidya-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET' || url.origin!==self.location.origin || url.pathname.startsWith('/api/')) return;
  if(!SHELL.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).then(response=>{
    if(response.ok) {const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(url.pathname,copy));}
    return response;
  }).catch(()=>caches.match(url.pathname)));
});
