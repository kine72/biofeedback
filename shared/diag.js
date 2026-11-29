/* Diagnostic au démarrage (ES5 volontairement, pour s'afficher même sur un vieux Chrome).
   Affiche toute erreur à l'écran et propose un démarrage de secours si l'appli ne répond pas. */
(function(){
  var errs=[],bar=null,t0=Date.now();
  function txt(){return "Diagnostic "+document.title+"\n"+navigator.userAgent+"\nURL : "+location.href+"\nDémarrée : "+(window.__appReady?"oui":"NON")+" ("+Math.round((Date.now()-t0)/1000)+" s)\nModules : diag 10 · stockage "+(window.BF?(window.BF.version||"ANCIEN"):"absent")+" · BFStore "+(window.BFStore?"oui":"non")+" · SW "+(navigator.serviceWorker&&navigator.serviceWorker.controller?"actif":"non")+"\nÉtapes : "+(window.__bootSteps||[]).join(" > ")+"\nAu centre de l'écran : "+top()+"\nErreurs :\n"+(errs.join("\n")||"aucune");}
  function top(){try{var o=[];[[.5,.5],[.5,.2],[.5,.8]].forEach(function(q){var el=document.elementFromPoint(innerWidth*q[0],innerHeight*q[1]);var a=[];while(el&&a.length<3){a.push(el.tagName.toLowerCase()+(el.id?"#"+el.id:"")+(el.className&&typeof el.className=="string"?"."+el.className.split(" ")[0]:""));el=el.parentElement}o.push(a.join("<"))});return o.join(" | ")+" · écran "+innerWidth+"×"+innerHeight}catch(e){return "?"}}
  function show(title){
    if(!document.body){setTimeout(function(){show(title)},300);return}
    if(!bar){bar=document.createElement("div");bar.id="bfDiag";bar.style.cssText="position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#7f1d1d;color:#fff;font:14px/1.35 system-ui,sans-serif;padding:12px 14px;max-height:45vh;overflow:auto;box-shadow:0 -4px 20px rgba(0,0,0,.5)";document.body.appendChild(bar)}
    var b="padding:10px 14px;margin:8px 8px 0 0;border:0;border-radius:10px;font:600 14px system-ui;";
    bar.innerHTML="<b>"+title+"</b><pre style='white-space:pre-wrap;font-size:12px;margin:6px 0;opacity:.9'></pre>"+
      "<button id='bfDc' style='"+b+"background:#fff;color:#7f1d1d'>Copier le diagnostic</button>"+
      "<button id='bfDs' style='"+b+"background:#fca5a5;color:#450a0a'>Démarrer sans le dossier</button>"+
      "<button id='bfDr' style='"+b+"background:#450a0a;color:#fff'>Recharger</button>"+
      "<button id='bfDx' style='"+b+"background:transparent;color:#fff;border:1px solid #fff'>Masquer</button>";
    bar.querySelector("pre").textContent=txt();
    document.getElementById("bfDc").onclick=function(){var s=txt();if(navigator.clipboard)navigator.clipboard.writeText(s).then(function(){alert("Copié : colle-le dans la conversation.")},function(){prompt("Copie ce texte :",s)});else prompt("Copie ce texte :",s)};
    document.getElementById("bfDs").onclick=function(){location.href=location.pathname+"?safe=1"};
    document.getElementById("bfDr").onclick=function(){location.reload()};
    document.getElementById("bfDx").onclick=function(){bar.style.display="none"};
    bar.style.display="block";
  }
  window.addEventListener("error",function(e){errs.push((e.message||"erreur")+" @ "+(e.filename||"").split("/").pop()+":"+(e.lineno||"?"));show("⚠ Erreur dans l'appli")});
  window.addEventListener("unhandledrejection",function(e){var r=e.reason;errs.push("promesse : "+(r&&(r.name+" "+r.message)||r));if(!window.__appReady)show("⚠ Erreur au démarrage")});
  window.__bootSteps=[];window.__step=function(s){window.__bootSteps.push(s+" "+Math.round((Date.now()-t0)/100)/10+"s")};
  setTimeout(function(){if(!window.__appReady)show("⚠ L'appli ne démarre pas (rien ne répond ?)")},12000);
  window.bfDiagShow=show;
})();
