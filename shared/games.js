/* Jeux communs Isofeed + Myofeed (BP PHYSIO).
   Chaque appli fournit seulement le signal en % de CMV ; le module gère le déroulé, le dessin et les mesures.
   API : const G = BFGames.create(id, {thr, amp, dur, lvl, endW, beep, say, word})
         G.tick(p)            à chaque image, p = % CMV (le moins lissé possible)
         G.draw(ctx, W, H)    dessin plein cadre (pixels CSS)
         G.done               vrai quand le jeu est fini (utile pour l'explosivité, sans durée fixe)
         G.result()           {label, score, metrics}
         G.demo()             % conseillé pour le mode démo */
(function(){
  "use strict";
  var C={ok:"#22c55e",bad:"#f43f5e",warn:"#f59e0b",tx:"#e8eef4",mu:"#94A3B8",bg:"#0b1220",bg3:"#1F2B40",hid:"#a78bfa",ac:"#2FB3A2",grass:"#14361f",road:"#2b3443"};
  function clamp(v,a,b){return Math.min(b,Math.max(a,v))}
  function now(){return performance.now()/1000}
  function mean(a){return a.length?a.reduce(function(s,x){return s+x},0)/a.length:0}
  function sd(a){if(a.length<2)return 0;var m=mean(a);return Math.sqrt(a.reduce(function(s,x){return s+(x-m)*(x-m)},0)/(a.length-1))}
  function fit(ctx,t,maxW,size,weight){var fs=size;ctx.font=(weight||700)+" "+fs+"px system-ui,sans-serif";while(fs>11&&ctx.measureText(t).width>maxW){fs--;ctx.font=(weight||700)+" "+fs+"px system-ui,sans-serif"}return fs}
  function text(ctx,t,x,y,size,col,align,weight,maxW){ctx.textAlign=align||"center";ctx.textBaseline="middle";if(maxW)fit(ctx,t,maxW,size,weight);else ctx.font=(weight||700)+" "+size+"px system-ui,sans-serif";ctx.fillStyle=col||C.tx;ctx.fillText(t,x,y)}
  function fmtS(s){s=Math.max(0,s);return s>=10?String(Math.ceil(s)):s.toFixed(1)}

  var INFO={
    car:{e:"🚗",n:"Voiture",d:"La voiture roule à la hauteur de la contraction. La route se décale autour du seuil (± 5 % par défaut) : monter ou relâcher un peu pour éviter les obstacles. Obstacles visibles 3 s à l'avance."},
    rfd:{e:"💥",n:"Explosivité",d:"5 essais : partir du repos et monter à 80 % le plus vite possible, puis relâcher complètement. Temps mesuré du début de la contraction jusqu'à 80 % (en ms)."},
    stab:{e:"📏",n:"Zone qui rétrécit",d:"Ligne blanche = seuil, lignes grises = zone autorisée qui se resserre au fil du temps. Rester dans la zone : stabilité de la contraction."},
    hold:{e:"⏱",n:"Record de maintien",d:"Tenir au-dessus du seuil le plus longtemps possible. L'essai s'arrête après 1 s sous le seuil ; le temps passé sous le seuil n'est pas compté. Le record du patient est la ligne à battre."},
    sense:{e:"🙈",n:"Sens de la force",d:"La répétition est coupée en 3 tiers : avec retour visuel, sans retour (enregistré quand même), puis retour avec la courbe cachée révélée. Le patient a-t-il tenu sans voir ?"}
  };

  /* bandeau commun : nom à gauche, temps restant (ou essai) à droite */
  function header(ctx,W,H,name,right,sub){var h=Math.round(clamp(H*0.11,44,110)),m=Math.round(W*0.03);
    ctx.fillStyle="rgba(11,18,32,.78)";ctx.fillRect(0,0,W,h);
    text(ctx,name,m,h*0.5,Math.round(h*0.42),C.tx,"left",800,W*0.5);
    if(right!=null)text(ctx,right,W-m,h*0.5,Math.round(h*0.78),C.tx,"right",800,W*0.42);
    if(sub)text(ctx,sub,m,h+Math.round(h*0.28),Math.round(Math.max(12,h*0.24)),C.mu,"left",600,W*0.9);
    return h}

  function base(id,o){return{id:id,o:o,t:0,last:null,done:false,samples:[],
    step:function(p){var t=now();var dt=this.last==null?0:Math.min(0.2,t-this.last);this.last=t;this.t+=dt;this.samples.push([this.t,p]);return dt}}}

  /* ---------------- 🚗 Voiture ---------------- */
  function car(o){var G=base("car",o),thr=o.thr||70,amp=o.amp||5,dur=o.dur||45,hw=amp/2,segLen=[0,4,3,2.2][o.lvl||2]||3;
    var levels=[thr-hw,thr,thr+hw],segs=[],t=0,prev=1;
    segs.push({t0:0,L:thr});t=3;
    while(t<dur+6){var k;do{k=Math.floor(Math.random()*3)}while(k===prev);prev=k;segs.push({t0:t,L:levels[k]});t+=segLen*(0.8+Math.random()*0.5)}
    function center(tt){var i=0;while(i+1<segs.length&&segs[i+1].t0<=tt)i++;var s=segs[i];if(i===0)return s.L;var a=segs[i-1].L,r=0.8,f=clamp((tt-s.t0)/r,0,1);return a+(s.L-a)*(0.5-0.5*Math.cos(Math.PI*f))}
    G.dur=dur;G.inT=0;G.tot=0;G.hits=0;G.out=false;G.shake=0;
    /* un obstacle touché = sortie de voie de plus de 0,25 s ; réarmé après 0,5 s de retour dans la voie (évite de compter le tremblement du signal) */
    G.outT=0;G.inRun=1;G.armed=true;
    G.tick=function(p){var dt=this.step(p);this.p=p;if(this.t<0.5)return;var c=center(this.t),ok=Math.abs(p-c)<=hw;this.tot+=dt;if(ok)this.inT+=dt;
      if(ok){this.outT=0;this.inRun+=dt;if(this.inRun>0.5)this.armed=true}else{this.inRun=0;this.outT+=dt;if(this.armed&&this.outT>0.25){this.hits++;this.armed=false;this.shake=0.35;o.beep&&o.beep(220,0.12)}}
      this.out=!ok;this.shake=Math.max(0,this.shake-dt);if(this.t>=dur)this.done=true};
    G.demo=function(){return center(this.t+0.25)+(Math.random()-0.5)*1.5};
    G.draw=function(ctx,W,H){var hh=header(ctx,W,H,"🚗 Voiture",fmtS(dur-this.t)+" s","seuil "+thr+" % · voie ± "+hw+" %"),top=hh+Math.round(H*0.06),bot=H-Math.round(H*0.04);
      var lo=thr-amp-10,hi=thr+amp+10,Y=function(v){return bot-(clamp(v,lo,hi)-lo)/(hi-lo)*(bot-top)};
      var carX=W*0.22,pxs=(W-carX)/3.5,tt=this.t,sx=this.shake?(Math.random()-0.5)*8:0;
      ctx.fillStyle=C.grass;ctx.fillRect(0,top,W,bot-top);
      ctx.beginPath();var x,first=true;for(x=0;x<=W;x+=6){var c=center(tt+(x-carX)/pxs);var y=Y(c+hw);if(first){ctx.moveTo(x+sx,y);first=false}else ctx.lineTo(x+sx,y)}
      for(x=W;x>=0;x-=6){c=center(tt+(x-carX)/pxs);ctx.lineTo(x+sx,Y(c-hw))}ctx.closePath();ctx.fillStyle=C.road;ctx.fill();ctx.strokeStyle="#e8eef4";ctx.lineWidth=3;ctx.stroke();
      ctx.setLineDash([18,16]);ctx.lineDashOffset=(tt*pxs)%34;ctx.strokeStyle="rgba(255,255,255,.55)";ctx.lineWidth=3;ctx.beginPath();first=true;for(x=0;x<=W;x+=6){c=center(tt+(x-carX)/pxs);if(first){ctx.moveTo(x+sx,Y(c));first=false}else ctx.lineTo(x+sx,Y(c))}ctx.stroke();ctx.setLineDash([]);
      /* plots aux changements de voie */
      for(var i=1;i<segs.length;i++){var xs=carX+(segs[i].t0-tt)*pxs;if(xs<-20||xs>W+20)continue;var up=segs[i].L<segs[i-1].L;var yb=up?Y(segs[i].L+hw):Y(segs[i].L-hw),ye=up?top:bot;
        for(var q=0;q<4;q++){var yy=yb+(ye-yb)*(q+0.5)/4;ctx.fillStyle=C.warn;ctx.beginPath();ctx.moveTo(xs+sx,yy-12);ctx.lineTo(xs+sx-9,yy+10);ctx.lineTo(xs+sx+9,yy+10);ctx.closePath();ctx.fill()}}
      ctx.strokeStyle="rgba(255,255,255,.25)";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,Y(thr));ctx.lineTo(W,Y(thr));ctx.stroke();
      text(ctx,(thr+amp)+" %",8,Y(thr+amp),12,C.mu,"left",600);text(ctx,(thr-amp)+" %",8,Y(thr-amp),12,C.mu,"left",600);
      var p=this.p==null?0:this.p,cy=Y(p),ok=!this.out;ctx.save();ctx.translate(carX+sx,cy);ctx.fillStyle=ok?C.ok:C.bad;var w=Math.max(64,W*0.09),h2=w*0.42;
      ctx.beginPath();ctx.roundRect?ctx.roundRect(-w/2,-h2/2,w,h2,8):ctx.rect(-w/2,-h2/2,w,h2);ctx.fill();ctx.fillStyle="#0b1220";ctx.fillRect(w*0.05,-h2*0.35,w*0.22,h2*0.7);
      ctx.fillStyle="#111";[[-w*0.3,-h2/2],[w*0.25,-h2/2],[-w*0.3,h2/2],[w*0.25,h2/2]].forEach(function(r){ctx.fillRect(r[0]-6,r[1]-3,12,6)});ctx.restore();
      if(p<lo||p>hi)text(ctx,p<lo?"▼ trop bas":"▲ trop haut",carX,p<lo?bot-18:top+18,16,C.bad,"center",800);
      var pc=this.tot?Math.round(this.inT/this.tot*100):100;text(ctx,pc+" % dans la voie · "+this.hits+" obstacle"+(this.hits>1?"s":""),W-12,bot-16,Math.round(Math.max(14,H*0.032)),"#fff","right",700)};
    G.result=function(){var pc=this.tot?Math.round(this.inT/this.tot*100):0;return{score:pc,label:pc+" % dans la voie · "+this.hits+" obstacle"+(this.hits>1?"s":"")+" touché"+(this.hits>1?"s":"")+" (seuil "+thr+" % ± "+amp+")",metrics:{dans_voie_pct:pc,obstacles:this.hits,seuil:thr,ecart:amp}}};
    return G}

  /* ---------------- 💥 Explosivité ---------------- */
  function rfd(o){var G=base("rfd",o),tgt=o.rfdTgt||80,low=10,n=o.n||5,word=o.word||"Contractez";
    G.dur=null;G.k=0;G.st="relax";G.stT=0;G.res=[];G.prev=null;G.on=null;G.reach=null;G.pk=0;
    function set(st){G.st=st;G.stT=0}
    G.tick=function(p){var dt=this.step(p),t=this.t,pv=this.prev;this.prev=[t,p];this.p=p;this.stT+=dt;
      if(this.st==="relax"){if(p<low){if(this.stT>1.0){set("ready");this.cd=3}}else this.stT=0}
      else if(this.st==="ready"){var c=Math.ceil(3-this.stT);if(c!==this.lastC&&c>=1){this.lastC=c;o.beep&&o.beep(660,0.1)}if(p>=low*1.5){set("relax");this.fault=(this.fault||0)+1;return}if(this.stT>=3){set("go");this.on=null;this.reach=null;this.pk=0;o.beep&&o.beep(1046,0.25);o.say&&o.say("À fond !")}}
      else if(this.st==="go"){this.pk=Math.max(this.pk,p);
        if(this.on==null&&pv&&pv[1]<low&&p>=low)this.on=pv[0]+(low-pv[1])/(p-pv[1])*(t-pv[0]);
        if(this.on==null&&p>=low&&!pv)this.on=t;
        if(this.on!=null&&this.reach==null&&pv&&pv[1]<tgt&&p>=tgt)this.reach=pv[0]+(tgt-pv[1])/(p-pv[1])*(t-pv[0]);
        if(this.reach!=null||this.stT>3){var ms=this.reach!=null&&this.on!=null?Math.round((this.reach-this.on)*1000):null;this.res.push({ms:ms,pk:Math.round(this.pk)});this.k++;set("res");o.beep&&o.beep(ms!=null?1320:300,0.15)}}
      else if(this.st==="res"){if(this.stT>1.6){if(this.k>=n){this.done=true;set("end")}else{set("relax");this.lastC=null}}}};
    G.demo=function(){if(this.st==="go")return clamp((this.stT-0.25)*420,0,105);if(this.st==="res")return Math.max(0,90-this.stT*200);return 2};
    G.draw=function(ctx,W,H){var hh=header(ctx,W,H,"💥 Explosivité","Essai "+Math.min(this.k+1,n)+" / "+n,"objectif : "+tgt+" % le plus vite possible, depuis le repos"),top=hh+Math.round(H*0.08),bot=H-Math.round(H*0.2);
      var gx=W*0.06,gw=Math.max(36,W*0.05),maxP=110,Y=function(v){return bot-clamp(v,0,maxP)/maxP*(bot-top)},p=this.p||0;
      ctx.fillStyle=C.bg3;ctx.fillRect(gx,top,gw,bot-top);ctx.fillStyle=p>=tgt?C.ok:p<low?C.mu:C.warn;ctx.fillRect(gx,Y(p),gw,bot-Y(p));
      ctx.fillStyle="#fff";ctx.fillRect(gx-6,Y(tgt)-2,gw+12,4);text(ctx,tgt+" %",gx+gw+10,Y(tgt),14,C.mu,"left",700);ctx.fillStyle=C.mu;ctx.fillRect(gx-4,Y(low)-1,gw+8,2);text(ctx,"repos",gx+gw+10,Y(low),12,C.mu,"left",600);
      var cx=gx+gw+(W-gx-gw)/2,big=Math.round(Math.min(H*0.16,W*0.12)),msg,col=C.tx;
      if(this.st==="relax"){msg="Relâchez complètement";col=C.mu}else if(this.st==="ready"){msg=String(Math.max(1,Math.ceil(3-this.stT)));col=C.warn}else if(this.st==="go"){msg=word.toUpperCase()+" À FOND !";col=C.ok}
      else{var r=this.res[this.res.length-1];msg=r&&r.ms!=null?r.ms+" ms":tgt+" % non atteint";col=r&&r.ms!=null?C.ok:C.bad}
      text(ctx,msg,cx,top+(bot-top)*0.4,this.st==="ready"?big*1.6:big,col,"center",800,W*0.8);
      if(this.fault&&this.st!=="go")text(ctx,"Départ anticipé : relâchez avant le top",cx,top+(bot-top)*0.7,16,C.warn,"center",600,W*0.7);
      var by=H-Math.round(H*0.16),bw=(W-gx*2)/n;for(var i=0;i<n;i++){var rr=this.res[i],x=gx+i*bw+4;ctx.fillStyle=rr?(rr.ms!=null?"rgba(34,197,94,.25)":"rgba(244,63,94,.25)"):C.bg3;ctx.fillRect(x,by,bw-8,Math.round(H*0.11));
        text(ctx,rr?(rr.ms!=null?rr.ms+" ms":"—"):String(i+1),x+(bw-8)/2,by+H*0.055,Math.round(Math.max(14,H*0.035)),rr?C.tx:C.mu,"center",800,bw-14)}};
    G.result=function(){var v=this.res.filter(function(r){return r.ms!=null}).map(function(r){return r.ms});var best=v.length?Math.min.apply(null,v):null,m=v.length?Math.round(mean(v)):null;
      return{score:best?Math.max(1,5000-best):0,label:best?("meilleur "+best+" ms · moyenne "+m+" ms pour "+tgt+" % ("+v.length+"/"+this.res.length+" réussis)"):tgt+" % jamais atteint",metrics:{essais_ms:this.res.map(function(r){return r.ms}),meilleur_ms:best,moyenne_ms:m,cible:tgt}}};
    return G}

  /* ---------------- 📏 Zone qui rétrécit ---------------- */
  function stab(o){var G=base("stab",o),thr=o.thr||70,dur=o.dur||45,w0=o.w0||5,w1=o.endW||2;
    function hwAt(t){return w0+(w1-w0)*clamp(t/dur,0,1)}
    G.dur=dur;G.inT=0;G.tot=0;
    G.tick=function(p){var dt=this.step(p);this.p=p;if(this.t<0.5)return;this.tot+=dt;if(Math.abs(p-thr)<=hwAt(this.t))this.inT+=dt;if(this.t>=dur)this.done=true};
    G.demo=function(){return thr+Math.sin(this.t*1.7)*hwAt(this.t)*0.7+(Math.random()-0.5)};
    G.draw=function(ctx,W,H){var hh=header(ctx,W,H,"📏 Zone qui rétrécit",fmtS(dur-this.t)+" s","seuil "+thr+" % · zone ± "+hwAt(this.t).toFixed(1)+" % → ± "+w1+" %"),top=hh+Math.round(H*0.07),bot=H-Math.round(H*0.06);
      var lo=thr-w0-8,hi=thr+w0+8,Y=function(v){return bot-(clamp(v,lo,hi)-lo)/(hi-lo)*(bot-top)},L=W*0.04,R=W*0.97,nowX=L+(R-L)*0.7,pxs=(nowX-L)/8,tt=this.t;
      ctx.fillStyle=C.bg;ctx.fillRect(0,top,W,bot-top);
      ctx.beginPath();var x,first=true;for(x=L;x<=R;x+=6){var t2=tt+(x-nowX)/pxs;var y=Y(thr+hwAt(Math.max(0,t2)));if(first){ctx.moveTo(x,y);first=false}else ctx.lineTo(x,y)}for(x=R;x>=L;x-=6){t2=tt+(x-nowX)/pxs;ctx.lineTo(x,Y(thr-hwAt(Math.max(0,t2))))}ctx.closePath();ctx.fillStyle="rgba(34,197,94,.12)";ctx.fill();
      ctx.strokeStyle="#9aa6b8";ctx.lineWidth=3;[1,-1].forEach(function(sg){ctx.beginPath();var f=true;for(var xx=L;xx<=R;xx+=6){var tq=tt+(xx-nowX)/pxs;var yq=Y(thr+sg*hwAt(Math.max(0,tq)));if(f){ctx.moveTo(xx,yq);f=false}else ctx.lineTo(xx,yq)}ctx.stroke()});
      ctx.strokeStyle="#fff";ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(L,Y(thr));ctx.lineTo(R,Y(thr));ctx.stroke();text(ctx,thr+" %",R-4,Y(thr)-14,14,"#fff","right",700);
      ctx.lineWidth=4;ctx.lineJoin="round";var pv=null,col=null;for(var i=0;i<this.samples.length;i++){var s=this.samples[i];x=nowX-(tt-s[0])*pxs;if(x<L)continue;var yv=Y(s[1]),c=Math.abs(s[1]-thr)<=hwAt(s[0])?C.ok:C.bad;if(pv){if(c!==col){if(col)ctx.stroke();ctx.beginPath();ctx.strokeStyle=c;ctx.moveTo(pv[0],pv[1]);col=c}ctx.lineTo(x,yv)}pv=[x,yv]}if(col)ctx.stroke();
      var p=this.p==null?0:this.p,ok=Math.abs(p-thr)<=hwAt(tt);ctx.fillStyle=ok?C.ok:C.bad;ctx.beginPath();ctx.arc(nowX,Y(p),11,0,7);ctx.fill();
      var pc=this.tot?Math.round(this.inT/this.tot*100):100;text(ctx,pc+" % dans la zone",W-12,bot-16,Math.round(Math.max(14,H*0.032)),"#fff","right",700)};
    G.result=function(){var pc=this.tot?Math.round(this.inT/this.tot*100):0;var v=this.samples.filter(function(s){return s[0]>2}).map(function(s){return s[1]});var cv=mean(v)?sd(v)/mean(v)*100:0;
      return{score:pc,label:pc+" % dans la zone · variabilité "+cv.toFixed(1)+" % · zone finale ± "+w1+" % (seuil "+thr+" %)",metrics:{dans_zone_pct:pc,variabilite_cv_pct:+cv.toFixed(1),zone_finale:w1,seuil:thr}}};
    return G}

  /* ---------------- 🙈 Sens de la force ---------------- */
  function sense(o){var G=base("sense",o),thr=o.thr||70,dur=o.dur||45,T1=dur/3,T2=dur*2/3;
    G.dur=dur;
    function third(t){return t<T1?0:t<T2?1:2}
    G.tick=function(p){this.step(p);this.p=p;var ph=third(this.t);if(ph!==this.ph){if(this.ph!=null){o.beep&&o.beep(ph===1?440:1046,0.2);o.say&&o.say(ph===1?"Sans retour, continuez":"Retour visuel")}this.ph=ph}if(this.t>=dur)this.done=true};
    G.demo=function(){var t=this.t;return t<T1?thr+5+(Math.random()-0.5)*2:t<T2?thr+5-(t-T1)*0.6+(Math.random()-0.5)*2:thr+4+(Math.random()-0.5)*2};
    G.draw=function(ctx,W,H){var ph=third(this.t),lbl=ph===0?"1/3 · avec retour":ph===1?"2/3 · SANS retour visuel":"3/3 · retour (courbe cachée révélée)";
      var hh=header(ctx,W,H,"🙈 Sens de la force",fmtS(dur-this.t)+" s",lbl+" · seuil "+thr+" %"),top=hh+Math.round(H*0.08),bot=H-Math.round(H*0.06);
      var maxP=Math.max(110,thr+30),L=W*0.06,R=W*0.97,X=function(t){return L+(R-L)*t/dur},Y=function(v){return bot-clamp(v,0,maxP)/maxP*(bot-top)};
      ctx.fillStyle=C.bg;ctx.fillRect(0,top,W,bot-top);
      ctx.fillStyle="rgba(167,139,250,.08)";ctx.fillRect(X(T1),top,X(T2)-X(T1),bot-top);ctx.strokeStyle="rgba(255,255,255,.15)";ctx.lineWidth=1;[T1,T2].forEach(function(t){ctx.beginPath();ctx.moveTo(X(t),top);ctx.lineTo(X(t),bot);ctx.stroke()});
      ctx.fillStyle="rgba(34,197,94,.10)";ctx.fillRect(L,top,R-L,Y(thr)-top);
      ctx.strokeStyle="#fff";ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(L,Y(thr));ctx.lineTo(R,Y(thr));ctx.stroke();text(ctx,"seuil "+thr+" %",L+6,Y(thr)-14,14,"#fff","left",700);
      ctx.lineWidth=4;ctx.lineJoin="round";var pv=null,col=null;
      for(var i=0;i<this.samples.length;i++){var s=this.samples[i],th=third(s[0]);if(th===1&&ph===1){pv=null;continue}
        var x=X(s[0]),y=Y(s[1]),c=th===1?C.hid:(s[1]>=thr?C.ok:C.bad);if(pv){if(c!==col){if(col)ctx.stroke();ctx.beginPath();ctx.strokeStyle=c;ctx.moveTo(pv[0],pv[1]);col=c}ctx.lineTo(x,y)}pv=[x,y]}if(col)ctx.stroke();
      if(ph===1){text(ctx,"🙈 Sans retour visuel",W/2,top+(bot-top)*0.35,Math.round(Math.min(H*0.09,W*0.07)),C.hid,"center",800,W*0.9);text(ctx,"Tenez au-dessus de "+thr+" % sans regarder la courbe",W/2,top+(bot-top)*0.52,Math.round(Math.max(15,H*0.04)),C.tx,"center",600,W*0.9)}
      else{var p=this.p||0;ctx.fillStyle=p>=thr?C.ok:C.bad;ctx.beginPath();ctx.arc(X(Math.min(this.t,dur)),Y(p),11,0,7);ctx.fill()}
      if(ph===2){var a=this.part(1);text(ctx,"Sans retour : "+a.above+" % du temps au-dessus du seuil",W/2,top+18,Math.round(Math.max(15,H*0.036)),C.hid,"center",800,W*0.9)}};
    G.part=function(k){var a=k*T1,b=(k+1)*T1,v=this.samples.filter(function(s){return s[0]>=a+(k===0?0.8:0)&&s[0]<b}).map(function(s){return s[1]});return{above:v.length?Math.round(v.filter(function(x){return x>=thr}).length/v.length*100):0,err:v.length?+(mean(v)-thr).toFixed(1):0}};
    G.result=function(){var a=this.part(0),b=this.part(1),c=this.part(2);
      return{score:b.above,label:"sans retour : "+b.above+" % au-dessus du seuil (avec retour : "+a.above+" %) · écart moyen sans retour "+(b.err>0?"+":"")+b.err+" %",metrics:{avec_retour_pct:a.above,sans_retour_pct:b.above,retour_final_pct:c.above,ecart_sans_retour:b.err,seuil:thr}}};
    return G}

  /* ---------------- ⏱ Record de maintien ---------------- */
  function hold(o){var G=base("hold",o),thr=o.thr||70,best=o.best||0,grace=o.grace||1;G.hT=0;G.below=0;G.on=false;G.p=0;
    G.tick=function(p){var dt=this.step(p);this.p=p;if(this.done)return;
      if(p>=thr){this.on=true;this.hT+=dt;this.below=0;if(best&&this.hT>best&&!this.cel){this.cel=true;o.beep&&o.beep(1320,0.25);o.say&&o.say("Record battu")}}
      else if(this.on){this.below+=dt;if(this.below>grace){this.done=true;o.beep&&o.beep(440,0.3)}}
      if(this.hT>=600)this.done=true};
    G.demo=function(){return this.t<3?5:this.t<26?thr+6+Math.sin(this.t*2)*3:thr-20};
    G.draw=function(ctx,W,H){var ok=this.p>=thr,col=ok?C.ok:this.on?C.warn:C.mu;
      var hh=header(ctx,W,H,"⏱ Record de maintien",this.hT.toFixed(1)+" s","seuil "+thr+" %"+(best?" · record "+best.toFixed(1)+" s":"")+" · arrêt après "+grace+" s sous le seuil");
      var top=hh+Math.round(H*0.08);
      text(ctx,this.hT.toFixed(1)+" s",W/2,top+H*0.16,Math.round(Math.min(H*0.24,W*0.18)),col,"center",800,W*0.7);
      var m=!this.on?"Montez au-dessus de "+thr+" % et tenez !":ok?"TENEZ !":"Remontez ! ("+Math.max(0,grace-this.below).toFixed(1)+" s)";
      text(ctx,m,W/2,top+H*0.32,Math.round(Math.max(18,H*0.05)),C.tx,"center",700,W*0.9);
      var maxT=Math.max(30,best*1.25,this.hT*1.1),x0=W*0.08,x1=W*0.92,X=function(t){return x0+(x1-x0)*clamp(t/maxT,0,1)},bh=Math.max(26,H*0.07),by=top+H*0.44;
      ctx.fillStyle=C.bg3;ctx.fillRect(x0,by,x1-x0,bh);ctx.fillStyle=col;ctx.fillRect(x0,by,Math.max(4,X(this.hT)-x0),bh);
      if(best){ctx.strokeStyle="#fff";ctx.lineWidth=3;ctx.setLineDash([8,6]);ctx.beginPath();ctx.moveTo(X(best),by-14);ctx.lineTo(X(best),by+bh+14);ctx.stroke();ctx.setLineDash([]);text(ctx,"Record "+best.toFixed(1)+" s",X(best),by-26,Math.round(Math.max(13,H*0.03)),"#fff","center",700)}
      text(ctx,Math.round(this.p)+" % (seuil "+thr+" %)",W/2,Math.min(H-24,by+bh+H*0.1),Math.round(Math.max(14,H*0.04)),ok?C.ok:C.bad,"center",700)};
    G.result=function(){var nb=best&&this.hT>best;return{score:Math.round(this.hT*10),label:this.hT.toFixed(1)+" s au-dessus de "+thr+" %"+(nb?" 🏆 record battu (ancien "+best.toFixed(1)+" s)":""),metrics:{temps_s:+this.hT.toFixed(1),seuil:thr,record_avant:best||null}}};
    return G}

  window.BFGames={INFO:INFO,create:function(id,o){o=o||{};return id==="car"?car(o):id==="rfd"?rfd(o):id==="stab"?stab(o):id==="hold"?hold(o):sense(o)}};
})();
