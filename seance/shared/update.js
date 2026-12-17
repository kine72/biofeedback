/* Bouton « ⟳ » de mise à jour pour les applis installées (pas de barre d'adresse).
   - Au démarrage : demande au navigateur s'il y a une nouvelle version ; si oui, le bouton passe en vert « Nouvelle version ».
   - Au clic : vérifie la connexion, vide le cache de CETTE appli, désinstalle son service worker et recharge depuis le réseau.
   ES5 volontairement. */
(function(){
  var pathParts=location.pathname.split("/").filter(Boolean);
  if(pathParts.length&&/^index\.html$/i.test(pathParts[pathParts.length-1]))pathParts.pop();
  var app=pathParts.length?pathParts[pathParts.length-1].replace(/\.html$/i,""):"";
  var btn=null;
  /* 17/12 : deux versions en ligne. /seance/ = version figée validée au cabinet (celle des séances) ; le reste = version d'essai, marquée « ESSAI ». */
  var SEANCE=/\/seance\//.test(location.pathname), pre=(SEANCE?"seance-":"")+app;
  if(!SEANCE&&app){var showB=function(){if(document.getElementById("bfEssai"))return;var b=document.createElement("div");b.id="bfEssai";b.textContent="ESSAI";b.title="Version d'essai : pour les séances, utilisez la version « séance »";
    b.setAttribute("style","position:fixed;top:4px;left:50%;transform:translateX(-50%);z-index:2147483000;background:#f59e0b;color:#111;font:800 11px system-ui,sans-serif;letter-spacing:1px;padding:2px 10px;border-radius:0 0 8px 8px;pointer-events:none;opacity:.9");document.body.appendChild(b)};
    if(document.body)showB();else document.addEventListener("DOMContentLoaded",showB)}
  function css(){
    var s=document.createElement("style");
    s.textContent="#bfUpd{flex:0 0 auto;align-self:center;height:auto;min-height:0;border:1px solid rgba(255,255,255,.25);background:transparent;color:inherit;border-radius:9px;padding:4px 9px;font-size:16px;line-height:1.2;cursor:pointer;opacity:.75}"+
      "#bfUpd.new{background:#16a34a;border-color:#16a34a;color:#fff;opacity:1;font-size:13px;font-weight:600}"+
      "#bfUpd.busy{opacity:.5;pointer-events:none}"+
      "#bfQuitBtn{flex:0 0 auto;align-self:center;height:auto;min-height:0;border:1px solid rgba(244,63,94,.6);background:transparent;color:#fda4af;border-radius:9px;padding:4px 9px;font-size:16px;line-height:1.2;cursor:pointer}"+
      "#bfBye{position:fixed;inset:0;z-index:2147483646;background:#0F172A;color:#e8eef4;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font:18px/1.5 system-ui,sans-serif}#bfBye button{margin-top:18px;padding:12px 20px;border-radius:12px;border:1px solid #2C3A52;background:#1F2B40;color:inherit;font:inherit}";
    document.head.appendChild(s);
  }
  function place(){
    var h=document.querySelector("header");
    if(!h){setTimeout(place,300);return}
    css();
    btn=document.createElement("button");btn.id="bfUpd";btn.type="button";btn.textContent="⟳";
    btn.title="Mettre à jour / recharger l'appli";
    var logo=h.querySelector(".bpLogo");
    if(logo&&logo.nextSibling)h.insertBefore(btn,logo.nextSibling);else h.appendChild(btn);
    btn.onclick=run;
    var q=document.createElement("button");q.id="bfQuitBtn";q.type="button";q.textContent="⏻";q.title="Quitter l'appli proprement";
    h.insertBefore(q,btn.nextSibling);q.onclick=quit;
    check();
  }
  function flagNew(){if(btn){btn.className="new";btn.textContent="⟳ Nouvelle version";}}
  function check(){
    if(!("serviceWorker" in navigator))return;
    navigator.serviceWorker.getRegistration().then(function(r){
      if(!r)return;
      r.addEventListener("updatefound",function(){
        var w=r.installing;if(!w)return;
        w.addEventListener("statechange",function(){if((w.state==="installed"||w.state==="activated")&&navigator.serviceWorker.controller)flagNew();});
      });
      r.update().catch(function(){});
    }).catch(function(){});
  }
  function reload(){location.replace(location.pathname+"?r="+Date.now()+location.hash);}
  function run(){
    btn.className="busy";btn.textContent="⟳ …";
    /* 1. on vérifie que le réseau répond AVANT de vider quoi que ce soit (sinon l'appli ne s'ouvrirait plus hors ligne) */
    (navigator.onLine===false?Promise.reject(0):fetch(location.pathname+"?probe="+Date.now(),{cache:"no-store"})).then(function(res){
      if(!res.ok)throw 0;
      var jobs=[];
      if(window.caches)jobs.push(caches.keys().then(function(k){return Promise.all(k.filter(function(x){return !app||x.indexOf(pre)===0}).map(function(x){return caches.delete(x)}))}));
      if(navigator.serviceWorker)jobs.push(navigator.serviceWorker.getRegistrations().then(function(rs){
        return Promise.all(rs.filter(function(r){return location.href.indexOf(r.scope)===0}).map(function(r){return r.unregister()}));
      }));
      return Promise.all(jobs);
    }).then(reload).catch(function(){
      btn.className="";btn.textContent="⟳";
      alert("Pas de connexion : impossible de télécharger la nouvelle version. L'appli continue avec la version actuelle.");
    });
  }
  /* Quitter : chaque appli peut définir window.bfQuit (arrêter l'exercice, libérer le capteur) */
  function wait(p,ms){return Promise.race([Promise.resolve(p).then(function(){return true},function(){return false}),new Promise(function(r){setTimeout(function(){r(false)},ms)})])}
  function quit(){
    if(!confirm(typeof window.bfQuit==="function"?"Quitter l'appli ?\nL'exercice en cours est arrêté (ce qui est déjà mesuré est gardé), le capteur est libéré pour l'autre tablette et tout est enregistré.":"Quitter l'appli ?"))return;
    var bye=document.createElement("div");bye.id="bfBye";bye.innerHTML="<div>Fermeture…</div>";document.body.appendChild(bye);
    var hook=typeof window.bfQuit==="function";
    var hookOk=true;
    wait(Promise.resolve().then(function(){return hook?window.bfQuit():null}),4000).then(function(ok){hookOk=ok;return wait(Promise.resolve().then(function(){return window.BFStore&&window.BFStore.flush?window.BFStore.flush():null}),4000)}).then(function(storeOk){
      var saved=hookOk&&storeOk;
      if(saved){try{window.close()}catch(e){}}
      setTimeout(function(){
        bye.innerHTML="<div><div style='font-size:46px'>"+(saved?"✓":"⚠")+"</div><b>"+(saved?(hook?"Capteur libéré, données enregistrées.":"Réglages enregistrés."):"Enregistrement non confirmé.")+"</b><br>"+(saved?"Vous pouvez fermer l'appli : bouton carré d'Android, puis glisser l'appli vers le haut.":"Gardez l'application ouverte et vérifiez la sauvegarde avant de quitter. Les dernières modifications ne sont pas garanties.")+"<br><button id='bfBack'>Revenir à l'appli</button></div>";
        document.getElementById("bfBack").onclick=function(){location.reload()};
      },400);
    });
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",place);else place();
})();
