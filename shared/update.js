/* Bouton « ⟳ » de mise à jour pour les applis installées (pas de barre d'adresse).
   - Au démarrage : demande au navigateur s'il y a une nouvelle version ; si oui, le bouton passe en vert « Nouvelle version ».
   - Au clic : vérifie la connexion, vide le cache de CETTE appli, désinstalle son service worker et recharge depuis le réseau.
   ES5 volontairement. */
(function(){
  var app=(location.pathname.split("/").filter(Boolean).slice(-2)[0]||"").replace(/\.html$/,"");
  var btn=null;
  function css(){
    var s=document.createElement("style");
    s.textContent="#bfUpd{flex:0 0 auto;align-self:center;height:auto;min-height:0;border:1px solid rgba(255,255,255,.25);background:transparent;color:inherit;border-radius:9px;padding:4px 9px;font-size:16px;line-height:1.2;cursor:pointer;opacity:.75}"+
      "#bfUpd.new{background:#16a34a;border-color:#16a34a;color:#fff;opacity:1;font-size:13px;font-weight:600}"+
      "#bfUpd.busy{opacity:.5;pointer-events:none}";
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
      if(window.caches)jobs.push(caches.keys().then(function(k){return Promise.all(k.filter(function(x){return !app||x.indexOf(app)===0}).map(function(x){return caches.delete(x)}))}));
      if(navigator.serviceWorker)jobs.push(navigator.serviceWorker.getRegistrations().then(function(rs){
        return Promise.all(rs.filter(function(r){return location.href.indexOf(r.scope)===0}).map(function(r){return r.unregister()}));
      }));
      return Promise.all(jobs);
    }).then(reload).catch(function(){
      btn.className="";btn.textContent="⟳";
      alert("Pas de connexion : impossible de télécharger la nouvelle version. L'appli continue avec la version actuelle.");
    });
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",place);else place();
})();
