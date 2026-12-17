const C="seance-myofeed-v41";
const PREFIX="seance-myofeed-";
const FILES=["./","./index.html","./manifest.json","./icon.svg","./icon-192.png","./icon-512.png","./icon-maskable-512.png","./app.js","../shared/bfstore.js","../shared/brand.js","../shared/brand.css","../shared/logo.png","../shared/diag.js","../shared/update.js","../shared/games.js","../shared/sound.js","../isofeed/jspdf.umd.min.js"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(C).then(c=>Promise.all(FILES.map(f=>c.add(f).catch(()=>{})))));self.skipWaiting();});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith(PREFIX)&&x!==C).map(x=>caches.delete(x)))));self.clients.claim();});
self.addEventListener("fetch",e=>{if(e.request.method!=="GET")return;if(e.request.url.indexOf("probe=")>0)return;
  e.respondWith(fetch(e.request,{cache:"no-cache"}).then(r=>{if(r.ok&&new URL(e.request.url).origin===self.location.origin){const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp).catch(()=>{}));}return r;})
   .catch(()=>caches.match(e.request,{ignoreSearch:true}).then(m=>m||(e.request.mode==="navigate"?caches.match("./index.html"):undefined))));});
