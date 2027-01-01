const CACHE='chv-remote-pwa-original-r48.16';
const STATIC=['./','./index.html','./app.css?v=48.16','./app.js?v=48.16','./manifest.webmanifest?v=11','./icon.svg?v=11','./icon-180.png?v=11','./chv-logo-preto.png?v=48.2','./chv-logo-branco.png?v=48.2'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(STATIC)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('chv-remote-pwa-original-r')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(u.origin!==self.location.origin)return;
  if(u.pathname.endsWith('/relay.json')){e.respondWith(fetch(e.request,{cache:'no-store'}));return}
  e.respondWith(fetch(e.request,{cache:'no-cache'}).then(resp=>{
    if(e.request.method==='GET'&&resp.ok){const copy=resp.clone();caches.open(CACHE).then(c=>c.put(e.request,copy))}
    return resp;
  }).catch(()=>caches.match(e.request)));
});





