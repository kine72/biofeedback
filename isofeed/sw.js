const C="isofeed-v11";const F=["./","./index.html","./manifest.json","./icon-192.png","./icon-512.png","./jspdf.umd.min.js","./app.js","../shared/bfstore.js","../shared/brand.js","../shared/brand.css","../shared/logo.png","../shared/diag.js"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F)));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener("fetch",e=>{e.respondWith(fetch(e.request,{cache:"no-cache"}).then(r=>{const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp));return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})))});
