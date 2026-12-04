const C="isofeed-v23";
const PREFIX="isofeed-";const F=["./","./index.html","./manifest.json","./icon-192.png","./icon-512.png","./jspdf.umd.min.js","./app.js","../shared/bfstore.js","../shared/brand.js","../shared/brand.css","../shared/logo.png","../shared/diag.js","../shared/update.js","../shared/games.js","../shared/sound.js"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F)));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith(PREFIX)&&x!==C).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener("fetch",e=>{if(e.request.method!=="GET"||e.request.url.indexOf("probe=")>0)return;e.respondWith(fetch(e.request,{cache:"no-cache"}).then(r=>{if(r.ok&&new URL(e.request.url).origin===self.location.origin){const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp).catch(()=>{}))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})))});
