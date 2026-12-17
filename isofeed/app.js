"use strict";
/* ============ Constantes ============ */
const SVC="7e4e1701-1ea6-40c9-9dcc-13d34ffead57", DATA_CH="7e4e1702-1ea6-40c9-9dcc-13d34ffead57", CTRL_CH="7e4e1703-1ea6-40c9-9dcc-13d34ffead57";
const CMD={TARE:0x64,START:0x65,STOP:0x66,VERSION:0x6b,SLEEP:0x6e,BATT:0x6f};
const G=9.80665;
const ZONES=["Quadriceps","Ischio-jambiers","Triceps sural","Tibial antérieur","Fléchisseurs de hanche","Extenseurs de hanche","Abducteurs de hanche","Adducteurs de hanche","Rotateurs externes d'épaule","Rotateurs internes d'épaule","Abducteurs d'épaule","Fléchisseurs du coude","Extenseurs du coude","Préhension","Fléchisseurs des doigts","Tirage dorsal"];
const PATTERNS={plateau:"Plateau",vagues:"Vagues",escalier:"Escalier",echelle:"Échelle",rampe:"Rampe",explosif:"Explosif"};
const ECH_LV=[0.25,0.5,0.75,1]; /* Échelle : 4 paliers égaux à 25, 50, 75 et 100 % de l'intensité (80 % → 20-40-60-80) */
const BASE_PROTOCOLS=[
 {id:"b-rio",base:true,name:"Rio — isométrique antalgique",desc:"Tendinopathie : 5 × 45 s à 70 % CMV, 90 s de repos.",sets:1,reps:5,work:45,rest:90,setRest:0,intensity:70,tol:7,pattern:"plateau",prep:5},
 {id:"b-iso-force",base:true,name:"Isométrique force",desc:"Charge lourde : 5 × 6 s à 85 % CMV, 60 s de repos.",sets:1,reps:5,work:6,rest:60,setRest:0,intensity:85,tol:7,pattern:"plateau",prep:5},
 {id:"b-repeaters",base:true,name:"Repeaters 7/3",desc:"Endurance de force : 3 séries × 6 répétitions (7 s / 3 s) à 60 %, 3 min entre les séries.",sets:3,reps:6,work:7,rest:3,setRest:180,intensity:60,tol:8,pattern:"plateau",prep:5},
 {id:"b-endurance",base:true,name:"Endurance isométrique",desc:"3 × 30 s à 40 % CMV, 60 s de repos.",sets:1,reps:3,work:30,rest:60,setRest:0,intensity:40,tol:6,pattern:"plateau",prep:5},
 {id:"b-explosif",base:true,name:"Explosif / RFD",desc:"8 × 3 s : atteindre 80 % le plus vite possible, 30 s de repos.",sets:1,reps:8,work:3,rest:30,setRest:0,intensity:80,tol:10,pattern:"explosif",prep:5},
 {id:"b-controle",base:true,name:"Contrôle moteur",desc:"Suivi de cible en vagues autour de 30 %, zone étroite : 4 × 30 s.",sets:1,reps:4,work:30,rest:30,setRest:0,intensity:30,tol:4,pattern:"vagues",prep:5},
 {id:"b-escalier",base:true,name:"Escalier progressif",desc:"Paliers 40-60-80-60 % : 4 × 20 s, 60 s de repos.",sets:1,reps:4,work:20,rest:60,setRest:0,intensity:80,tol:6,pattern:"escalier",prep:5},
 {id:"b-echelle",base:true,name:"Échelle 20-40-60-80 %",desc:"Gradation de la force : 4 paliers de 5 s à 20, 40, 60 et 80 % (zone ± 5 %), 4 × 20 s, 60 s de repos.",sets:1,reps:4,work:20,rest:60,setRest:0,intensity:80,tol:5,pattern:"echelle",prep:5}
];
const BASE_MODES={"b-rio":"seuil","b-iso-force":"seuil","b-repeaters":"seuil","b-endurance":"seuil","b-explosif":"seuil","b-controle":"zone","b-escalier":"zone","b-echelle":"zone"};
BASE_PROTOCOLS.forEach(p=>p.mode=BASE_MODES[p.id]);
BASE_PROTOCOLS[0].desc="Tendinopathie, levée d'inhibition : 5 × 45 s au-dessus de 70 % CMV, 90 s de repos.";
const modeOf=p=>(p&&p.mode)||"seuil";
const PARAM_DEFS=[["reps","Répétitions",1,50,1],["sets","Séries",1,10,1],["work","Travail (s)",1,300,1],["rest","Repos (s)",0,600,1],["setRest","Repos entre séries (s)",0,900,5],["intensity","Intensité (% CMV)",5,100,1],["tol","Tolérance ± (mode zone)",1,30,1],["prep","Préparation (s)",0,30,1]];

/* ============ Stockage ============ */
const KEY="isofeed_v1";
const DEF_SETTINGS={unit:"N",postRest:120,idleMin:5,lockMin:5,pinHash:"",cons:"Poussez le plus fort et le plus vite possible, et maintenez jusqu'à mon signal.",smooth:0.5,invert:false,demo:false,demoAuto:true,trials:1,trialDur:5,trialRest:30,autoTare:true,beep:true,voice:true,zoneSnd:false,debug:false,view:"curve",lastProto:"b-rio",gameLvl:2,allDevices:false,ctrl:"0",ctrlDrop:15,ctrlRise:10};
let DB;
function load(){try{DB=JSON.parse(BFStore.getItem(KEY))}catch(e){DB=null}
 DB=Object.assign({patients:[],protocols:[],sessions:[],games:[],evals:[],current:null,settings:{}},DB||{});
 DB.settings=Object.assign({},DEF_SETTINGS,DB.settings);
 if(!DB.settings.v2){DB.settings.trials=1;DB.settings.v2=true}
 if(!DB.settings.v3){DB.settings.unit="N";DB.settings.v3=true};if(!DB.settings.v4){DB.settings.view="big";DB.settings.v4=true}
 if(!DB.patients.length){DB.patients.push({id:uid(),name:"Patient test",weight:""});}
 if(!DB.patients.find(p=>p.id===DB.current))DB.current=DB.patients[0].id;}
function save(){try{BFStore.setItem(KEY,JSON.stringify(DB))}catch(e){toast("⚠ Stockage plein : faites une sauvegarde puis supprimez d'anciennes séances.")}}
function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7)}
const S=()=>DB.settings;
const patient=()=>DB.patients.find(p=>p.id===DB.current);
const allProtocols=()=>BASE_PROTOCOLS.concat(DB.protocols);

/* ============ Utilitaires ============ */
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmtF=kg=>{if(Math.abs(kg)<(S().unit==="N"?0.15:0.05))kg=0;return S().unit==="N"?(kg*G).toFixed(0):kg.toFixed(1)};
const uF=()=>S().unit;
const fmtDate=ts=>new Date(ts).toLocaleDateString("fr-FR",{day:"2-digit",month:"2-digit",year:"2-digit"});
const fmtDT=ts=>new Date(ts).toLocaleString("fr-FR",{day:"2-digit",month:"2-digit",year:"2-digit",hour:"2-digit",minute:"2-digit"});
const pct=(a,b)=>b?((a-b)/b*100):0;
const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0;
const sd=a=>{if(a.length<2)return 0;const m=mean(a);return Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/(a.length-1))};
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const now=()=>performance.now()/1000;
function toast(t,ms=2600){const e=$("#toast");e.textContent=t;e.style.display="block";clearTimeout(toast.t);toast.t=setTimeout(()=>e.style.display="none",ms)}
const LOG=[];function log(...a){const l=new Date().toLocaleTimeString()+" "+a.join(" ");LOG.push(l);if(LOG.length>400)LOG.shift();const e=$("#log");if(e){e.textContent=LOG.slice(-80).join("\n");e.scrollTop=1e9}}
function modal(html){$("#modalBody").innerHTML=html;$("#modal").classList.add("on")}
function closeModal(){$("#modal").classList.remove("on")}
function download(name,txt,type="text/plain"){const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([txt],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)}

/* ============ Son et voix ============ */
let AC=null;
function beep(f=880,d=0.12,v=0.25){if(!S().beep)return;try{AC=AC||new (window.AudioContext||window.webkitAudioContext)();const o=AC.createOscillator(),g=AC.createGain();o.frequency.value=f;o.type="sine";g.gain.setValueAtTime(v,AC.currentTime);g.gain.exponentialRampToValueAtTime(0.001,AC.currentTime+d);o.connect(g).connect(AC.destination);o.start();o.stop(AC.currentTime+d)}catch(e){}}
/* 09/12 : consigne rigolote si cochée dans 🔔 Sons (BFSound.line), sinon la consigne sérieuse */
function funL(k,t){return window.BFSound&&BFSound.line?BFSound.line(k,t):t}
/* 17/12 : version de l'appli, enregistrée dans chaque séance et évaluation, imprimée sur les PDF. Doit suivre le numéro du cache de sw.js (test de régression). */
const APPV="Isofeed v31 (17/12/2026)";
const appvOf=r=>r&&r.appv?r.appv:"Isofeed, version antérieure au 17/12/2026";
function say(t){if(!S().voice||!window.speechSynthesis)return;if(window.BFSound)return BFSound.say(t);try{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(t);u.lang="fr-FR";u.rate=1.05;speechSynthesis.speak(u)}catch(e){}}
function buzz(p){try{navigator.vibrate&&navigator.vibrate(p)}catch(e){}}

/* ============ Signal ============ */
const SIG={buf:[],offset:0,disp:0,cur:0,lastRx:0,rate:0,rateCount:0,rateT:0,recs:new Set()};
function onSample(tdev,kg){
  const v=(S().invert?-kg:kg);
  const f=v-SIG.offset;
  SIG.cur=f;
  SIG.disp=SIG.disp*S().smooth+f*(1-S().smooth);
  SIG.buf.push([tdev,v]);if(SIG.buf.length>6000)SIG.buf.splice(0,1000);
  SIG.lastRx=now();SIG.rateCount++;
  for(const r of SIG.recs)r.push([tdev,f]);
}
setInterval(()=>{const t=now();if(SIG.rateT){SIG.rate=SIG.rateCount/(t-SIG.rateT)}SIG.rateT=t;SIG.rateCount=0},1000);
function tare(quiet){const n=Math.min(SIG.buf.length,30);if(!n){toast("Pas de données pour la tare");return}
  const m=mean(SIG.buf.slice(-n).map(x=>x[1]));SIG.offset=m;SIG.disp=0;log("Tare logicielle",m.toFixed(2),"kg");if(quiet!==true)toast("Tare faite");}
function recStart(){const r=[];SIG.recs.add(r);return r}
function recStop(r){SIG.recs.delete(r);return r}

/* Analyse d'un essai : pic, RFD */
function analyzePull(s){
  if(s.length<5)return{peak:0,rfd100:0,rfd200:0,rfd2080:0,ttp:0,n:s.length};
  const t0=s[0][0];const t=s.map(x=>x[0]-t0),f=s.map(x=>x[1]);
  let pk=-1e9,ipk=0;f.forEach((v,i)=>{if(v>pk){pk=v;ipk=i}});
  const base=mean(f.slice(0,Math.min(8,f.length)).filter((_,i)=>i<ipk))||0;
  const thr=base+Math.max(0.5,0.025*(pk-base));
  let ion=0;for(let i=0;i<=ipk;i++){if(f[i]>thr){ion=Math.max(0,i-1);break}}
  const at=tt=>{const target=t[ion]+tt;for(let i=ion;i<t.length;i++){if(t[i]>=target){const a=i?i-1:0;const w=t[i]===t[a]?0:(target-t[a])/(t[i]-t[a]);return f[a]+(f[i]-f[a])*w}}return f[f.length-1]};
  const F0=f[ion];
  const rfd100=Math.max(0,(at(0.1)-F0)/0.1*G), rfd200=Math.max(0,(at(0.2)-F0)/0.2*G);
  let i20=-1,i80=-1;for(let i=ion;i<=ipk;i++){if(i20<0&&f[i]>=base+0.2*(pk-base))i20=i;if(i80<0&&f[i]>=base+0.8*(pk-base)){i80=i;break}}
  const rfd2080=(i20>=0&&i80>i20&&t[i80]>t[i20])?(f[i80]-f[i20])/(t[i80]-t[i20])*G:0;
  return{peak:pk,rfd100,rfd200,rfd2080,ttp:t[ipk]-t[ion],n:s.length};
}
/* Analyse d'une répétition d'exercice */
function analyzeRep(s,targetFn,ref,tol,pattern,work,mode){
  if(s.length<3)return{mean:0,meanPct:0,inZone:0,peak:0,cv:0,tReach:null};
  const t0=s[0][0];let inz=0,cnt=0,vals=[],pk=0,tReach=null;
  for(const [t,f] of s){const tt=t-t0;const p=f/ref*100;pk=Math.max(pk,f);
    if(pattern==="explosif"){if(tReach===null&&p>=targetFn(tt)-tol)tReach=tt;continue}
    if(tt<1||tt>work)continue;cnt++;vals.push(f);{const tg=targetFn(tt);if(mode==="zone"?Math.abs(p-tg)<=tol:p>=tg)inz++}}
  const m=mean(vals);
  let steps=null;if(pattern==="echelle"){steps=[0,1,2,3].map(k=>{const a=k*work/4+0.8,b=(k+1)*work/4;let n=0,iz=0;const v=[];for(const [t,f] of s){const tt=t-t0;if(tt<a||tt>=b)continue;const p=f/ref*100,tg=targetFn(tt);n++;v.push(p);if(Math.abs(p-tg)<=tol)iz++}return{cible:Math.round(targetFn(k*work/4+work/8)),moy:+mean(v).toFixed(1),inZone:n?Math.round(iz/n*100):0}})}
  return{mean:m,meanPct:m/ref*100,inZone:cnt?inz/cnt*100:0,peak:pk,peakPct:pk/ref*100,cv:m?sd(vals)/m*100:0,tReach,steps};
}
function inZ(p,ct){return ct!=null&&(RUN.fbMode==="zone"?Math.abs(p-ct)<=(RUN.tol||8):p>=ct)}
function targetFn(p){const I=p.intensity,W=p.work;
  const ramp=modeOf(p)==="zone"?(tt=>Math.min(1,tt/0.8)):(tt=>1);
  switch(p.pattern){
   case"vagues":return tt=>ramp(tt)*(I+Math.min(15,I*0.4)*Math.sin(2*Math.PI*tt/Math.max(4,Math.min(10,W/3))));
   case"escalier":return tt=>{const lv=[0.5,0.75,1,0.75];return ramp(tt)*I*lv[Math.min(3,Math.floor(tt/W*4))]};
   case"echelle":return tt=>ramp(tt)*I*ECH_LV[Math.min(3,Math.floor(tt/W*4))];
   case"rampe":return tt=>I*Math.min(1,0.25+0.75*tt/(W*0.7));
   case"explosif":return tt=>I;
   default:return tt=>ramp(tt)*I;}
}

/* ============ Bluetooth Progressor ============ */
const DEV={mode:"off",dev:null,ctrl:null,data:null,lastCmd:0,batt:null,ver:"",tWrap:0,tPrev:0,demoTimer:null,demoF:0,demoHold:false,demoT:0};
function setStatus(){const d=$("#dot");d.className="dot"+(DEV.mode==="ble"?" on":DEV.mode==="demo"||DEV.mode==="reconnecting"?" demo":"");
  $("#stTxt").textContent=DEV.mode==="ble"?(DEV.dev?.name||"Progressor"):DEV.mode==="demo"?"Démo":DEV.mode==="reconnecting"?"Reconnexion…":"Déconnecté";
  $("#battTxt").textContent=DEV.batt?`🔋${(DEV.batt/1000).toFixed(2)} V`:"";
  $("#btnConnect").textContent=DEV.mode==="off"?"Connecter":"Déconnecter";
  $("#demoBtn").style.display=(DEV.mode==="demo"&&!S().demoAuto)?"block":"none";}
async function sendCmd(op){if(!DEV.ctrl)return;DEV.lastCmd=op;const b=new Uint8Array([op,0]);
  try{if(DEV.ctrl.writeValueWithResponse)await DEV.ctrl.writeValueWithResponse(b);else await DEV.ctrl.writeValue(b);if(S().debug)log("→ cmd 0x"+op.toString(16))}catch(e){log("Erreur écriture",e.message)}}
function parsePacket(dv){
  const tag=dv.getUint8(0),len=dv.byteLength>1?dv.getUint8(1):0;
  if(S().debug){let h=[];for(let i=0;i<Math.min(dv.byteLength,20);i++)h.push(dv.getUint8(i).toString(16).padStart(2,"0"));log("← tag",tag,"len",len,h.join(" "))}
  if(tag===1){for(let i=2;i+8<=dv.byteLength&&i+8<=2+len;i+=8){const w=dv.getFloat32(i,true);let ts=dv.getUint32(i+4,true);
      if(ts<DEV.tPrev-1e9)DEV.tWrap+=4294967296;DEV.tPrev=ts;onSample((ts+DEV.tWrap)/1e6,w)}}
  else if(tag===0){if(DEV.lastCmd===CMD.BATT&&dv.byteLength>=6){DEV.batt=dv.getUint32(2,true);log("Batterie",DEV.batt,"mV");setStatus()}
    else if(DEV.lastCmd===CMD.VERSION){let s="";for(let i=2;i<dv.byteLength;i++)s+=String.fromCharCode(dv.getUint8(i));DEV.ver=s;log("Firmware",s)}}
  else if(tag===4){toast("⚠ Batterie faible du Progressor");log("Alerte batterie faible")}
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function gattSetup(dev){
  const srv=await dev.gatt.connect();const svc=await srv.getPrimaryService(SVC);
  DEV.data=await svc.getCharacteristic(DATA_CH);DEV.ctrl=await svc.getCharacteristic(CTRL_CH);
  if(!DEV.data._h){DEV.data.addEventListener("characteristicvaluechanged",e=>parsePacket(e.target.value));DEV.data._h=1}
  await DEV.data.startNotifications();
  DEV.mode="ble";DEV.tWrap=0;DEV.tPrev=0;DEV.released=null;setStatus();
  try{BFStore.setItem(KEY+"_lastdev",dev.name||"Progressor")}catch(e){}
  await sendCmd(CMD.VERSION);await sleep(200);await sendCmd(CMD.BATT);await sleep(200);await sendCmd(CMD.START);
  log("Mesure lancée");hideStart();
  setTimeout(()=>{if(SIG.rate<5&&DEV.mode==="ble")log("⚠ Peu ou pas de données reçues : vérifiez le journal")},3000)}
function attachDev(dev){if(DEV.dev===dev&&dev._h)return;DEV.dev=dev;if(!dev._h){dev.addEventListener("gattserverdisconnected",onGattDisc);dev._h=1}}
async function connectBLE(){
  if(!navigator.bluetooth){modal(`<h3>Bluetooth indisponible</h3><p>Ouvrez l'appli dans <b>Chrome</b> sur Android, depuis son adresse <b>https://</b> (pas depuis un fichier). Vous pouvez activer le mode démo pour essayer sans capteur.</p><button onclick="closeModal()">OK</button>`);return}
  try{
    if(DEV.mode==="demo")disconnect();
    log("Recherche du Progressor…");
    const dev=await navigator.bluetooth.requestDevice(S().allDevices?{acceptAllDevices:true,optionalServices:[SVC]}:{filters:[{namePrefix:"Progressor"},{services:[SVC]}],optionalServices:[SVC]});
    attachDev(dev);log("Connexion à",dev.name);
    await gattSetup(dev);hideBanner();toast("Progressor connecté ✓");
  }catch(e){log("Échec connexion :",e.name,e.message);if(e.name!=="NotFoundError")toast("Échec : "+e.message+(String(e.message).match(/connect|GATT/i)?" (le capteur est peut-être connecté à une autre tablette)":""))}
}
async function knownDevice(){if(DEV.dev)return DEV.dev;if(!navigator.bluetooth?.getDevices)return null;try{const ds=await navigator.bluetooth.getDevices();const nm=BFStore.getItem(KEY+"_lastdev");return ds.find(d=>d.name&&nm&&d.name===nm)||ds.find(d=>(d.name||"").startsWith("Progressor"))||null}catch(e){return null}}
async function reconnectLast(){const dev=await knownDevice();if(!dev){connectBLE();return}
  attachDev(dev);showBanner("Connexion à "+(dev.name||"Progressor")+"…");
  try{await gattSetup(dev);showBanner("Reconnecté ✓","ok",[],2500)}catch(e){log("Reconnexion directe impossible",e.message);showBanner("Le capteur ne répond pas : allumé ? libre (pas connecté à l'autre tablette) ?","err",[["Réessayer",reconnectLast],["Choisir le capteur",connectBLE]])}}
function onGattDisc(){log("Déconnexion Bluetooth");DEV.ctrl=null;
  if(DEV.intentional){DEV.intentional=false;if(DEV.mode!=="demo")DEV.mode="off";setStatus();return}
  if(DEV.mode!=="ble")return;DEV.mode="reconnecting";setStatus();
  // met en pause ce qui tourne
  if(RUN.active){if(!RUN.paused){RUN.paused=true;RUN.pauseT=now();$("#rPause").textContent="▶ Reprendre"}RUN.dropped=true;RUN.dropPhase=RUN.phase;if(RUN.sess){RUN.sess.interruptions=(RUN.sess.interruptions||0)+1}}
  if(EV.rec){recStop(EV.rec);EV.rec=null;evResetUi();toast("Prise interrompue par la coupure : refaites-la après reconnexion",5000)}
  autoReconnect()}
async function autoReconnect(){const delays=[400,1000,2000,3000,4000,5000,7000,9000];
  for(let i=0;i<delays.length;i++){if(DEV.mode!=="reconnecting")return;
    showBanner(`⚠ Bluetooth coupé : reconnexion… (essai ${i+1}/${delays.length})${RUN.active?" · séance en pause":""}`,"",[["Annuler",()=>{DEV.mode="off";setStatus();hideBanner()}]]);
    await sleep(delays[i]);if(DEV.mode!=="reconnecting")return;
    try{await gattSetup(DEV.dev);log("Reconnecté à l'essai",i+1);afterReconnect();return}catch(e){log("Essai",i+1,"échoué :",e.message)}}
  DEV.mode="off";setStatus();
  showBanner("Le Progressor ne répond plus. Vérifiez qu'il est allumé, puis :","err",[["Réessayer",()=>{DEV.mode="reconnecting";autoReconnect()}],["Choisir le capteur",connectBLE]])}
function afterReconnect(){if(RUN.active&&RUN.dropped){const work=["work","pull"].includes(RUN.dropPhase);
    showBanner(work?"Reconnecté ✓ La répétition coupée va recommencer.":"Reconnecté ✓","ok",[["▶ Reprendre",()=>{resumeAfterDrop(work);hideBanner()}]])}
  else showBanner("Reconnecté ✓","ok",[],2500)}
function resumeAfterDrop(restart){RUN.dropped=false;if(restart&&RUN.phase===RUN.dropPhase){for(const r of SIG.recs)r.length=0;if(RUN.intLog)RUN.intLog=[[0,RUN.intensity]];RUN.t0=now();RUN.paused=false;RUN.lastSec=null}
  else if(RUN.paused){RUN.t0+=now()-RUN.pauseT;RUN.paused=false}$("#rPause").textContent="⏸ Pause"}
async function releaseSensor(reason){if(DEV.mode!=="ble")return;log("Libération du capteur :",reason);DEV.intentional=true;try{await sendCmd(CMD.STOP)}catch(e){}try{DEV.dev.gatt.disconnect()}catch(e){}
  DEV.mode="off";DEV.ctrl=null;DEV.released=reason;setStatus();showBanner(`Capteur libéré (${reason}) : disponible pour l'autre tablette.`,"",[["↻ Reconnecter",reconnectLast]])}
async function disconnect(){
  if(DEV.mode==="ble"||DEV.mode==="reconnecting"){DEV.intentional=true;try{await sendCmd(CMD.STOP);DEV.dev.gatt.disconnect()}catch(e){}}
  if(DEV.mode==="demo"){clearInterval(DEV.demoTimer);S().demo=false;save();$("#stDemo").checked=false}
  DEV.mode="off";DEV.ctrl=null;setStatus();
}
/* bannière d'état de connexion */
function showBanner(txt,cls="",btns=[],autoHide=0){const b=$("#conBanner");b.className=cls;$("#cbTxt").textContent=txt;const w=$("#cbBtns");w.innerHTML="";
  btns.forEach(([l,fn])=>{const x=document.createElement("button");x.className="sm";x.textContent=l;x.onclick=fn;w.appendChild(x)});
  const c=document.createElement("button");c.className="sm ghost";c.textContent="✕";c.onclick=hideBanner;w.appendChild(c);b.style.display="flex";clearTimeout(showBanner.t);if(autoHide)showBanner.t=setTimeout(hideBanner,autoHide)}
function hideBanner(){$("#conBanner").style.display="none"}
/* libération automatique : arrière-plan, fermeture, inactivité */
let lastAct=Date.now(),hiddenAt=0,hideTimer=null;
["pointerdown","keydown"].forEach(ev=>addEventListener(ev,()=>lastAct=Date.now(),true));
document.addEventListener("visibilitychange",()=>{
  if(document.hidden){hiddenAt=Date.now();const busy=RUN.active||EV.rec;clearTimeout(hideTimer);hideTimer=setTimeout(()=>releaseSensor("appli en arrière-plan"),busy?300000:5000)}
  else{clearTimeout(hideTimer);if(S().pinHash&&hiddenAt&&Date.now()-hiddenAt>S().lockMin*60000)lockApp();hiddenAt=0;
    if(DEV.mode==="off"&&DEV.released&&!$("#lockScr").classList.contains("on"))showBanner(`Capteur libéré (${DEV.released}).`,"",[["↻ Reconnecter",reconnectLast]])}});
addEventListener("pagehide",()=>{if(DEV.mode==="ble"){DEV.intentional=true;try{DEV.ctrl&&DEV.ctrl.writeValue(new Uint8Array([CMD.STOP,0]))}catch(e){}try{DEV.dev.gatt.disconnect()}catch(e){}}});
setInterval(()=>{if(DEV.mode==="ble"&&!RUN.active&&!EV.rec&&Date.now()-lastAct>S().idleMin*60000)releaseSensor(`${S().idleMin} min sans activité`)},20000);
/* écran de démarrage */
async function showStart(){const dev=await knownDevice();const nm=dev?.name||BFStore.getItem(KEY+"_lastdev");
  const r=$("#ssReco");if(dev&&nm){r.style.display="block";r.textContent="↻ Reconnecter "+nm}else r.style.display="none";
  $("#ssInfo").innerHTML=navigator.bluetooth?"":"⚠ Web Bluetooth indisponible : ouvrez l'appli dans Chrome, depuis son adresse https.";$("#startScr").classList.add("on")}
function hideStart(){$("#startScr").classList.remove("on")}
$("#ssConnect").onclick=connectBLE;$("#ssReco").onclick=()=>{hideStart();reconnectLast()};
$("#ssDemo").onclick=()=>{S().demo=true;save();startDemo();hideStart();renderSettings()};$("#ssSkip").onclick=hideStart;
/* code d'accès */
async function hashPin(pin){try{const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("isofeed:"+pin));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}catch(e){let h=5381;for(const c of "isofeed:"+pin)h=(h*33+c.charCodeAt(0))>>>0;return "d"+h}}
let pinBuf="",pinMode="unlock",pinNew="";
function renderPin(){$("#pinDots").textContent="●".repeat(pinBuf.length)+"○".repeat(Math.max(0,4-pinBuf.length))}
$("#pinPad").innerHTML=[1,2,3,4,5,6,7,8,9,"⌫",0,"✓"].map(k=>`<button data-k="${k}">${k}</button>`).join("");
$$("#pinPad button").forEach(b=>b.onclick=async()=>{const k=b.dataset.k;if(k==="⌫")pinBuf=pinBuf.slice(0,-1);else if(k==="✓")await pinSubmit();else if(pinBuf.length<8)pinBuf+=k;renderPin()});
async function pinSubmit(){if(pinBuf.length<4){$("#pinMsg").textContent="4 chiffres minimum";return}
  if(pinMode==="unlock"){if(await hashPin(pinBuf)===S().pinHash){$("#lockScr").classList.remove("on");pinBuf="";$("#pinMsg").textContent="";afterUnlock()}else{$("#pinMsg").textContent="Code incorrect";pinBuf="";buzz(200)}}
  else if(pinMode==="set1"){pinNew=pinBuf;pinBuf="";pinMode="set2";$("#lockScr p.muted").textContent="Confirmez le nouveau code"}
  else if(pinMode==="set2"){if(pinBuf===pinNew){S().pinHash=await hashPin(pinBuf);save();toast("Code enregistré");$("#lockScr").classList.remove("on");renderSettings()}else{$("#pinMsg").textContent="Les deux codes diffèrent";pinMode="set1";$("#lockScr p.muted").textContent="Nouveau code"}pinBuf=""}
  renderPin()}
function lockApp(){if(!S().pinHash)return;pinMode="unlock";pinBuf="";$("#lockScr p.muted").textContent="Code d'accès";$("#pinMsg").textContent="";renderPin();$("#lockScr").classList.add("on")}
function afterUnlock(){if(afterUnlock.done)return;afterUnlock.done=true;if(DEV.mode==="off")showStart();backupReminder()}
/* sauvegarde */
async function backupNow(){const name=`isofeed_sauvegarde_${new Date().toISOString().slice(0,10)}.json`;const blob=new Blob([JSON.stringify(DB)],{type:"application/json"});const file=new File([blob],name,{type:"application/json"});
  try{if(navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file],title:"Sauvegarde Isofeed"})}else download(name,JSON.stringify(DB),"application/json");DB.lastBackup=Date.now();save();hideBanner();renderSettings();toast("Sauvegarde faite")}
  catch(e){if(e.name!=="AbortError")toast("Sauvegarde : "+e.message)}}
function backupReminder(){if(window.BF&&BF.ok())return;const has=DB.sessions.length||(DB.evals||[]).length;if(!has)return;const d=DB.lastBackup?Math.floor((Date.now()-DB.lastBackup)/864e5):null;
  if(d===null||d>=7)setTimeout(()=>showBanner(d===null?"Aucune sauvegarde des données patients pour l'instant.":`Dernière sauvegarde il y a ${d} jours.`,"",[["💾 Sauvegarder (Drive, mail…)",backupNow]]),1200)}
function startDemo(){clearInterval(DEV.demoTimer);DEV.mode="demo";DEV.demoT=0;DEV.batt=null;
  let fat=1;
  DEV.demoTimer=setInterval(()=>{for(let k=0;k<2;k++){DEV.demoT+=0.0125;
    let goal=0;
    if(S().demoAuto){goal=demoGoal()}else goal=DEV.demoHold?32:0;
    const tau=goal>DEV.demoF?0.12:0.18;DEV.demoF+=(goal-DEV.demoF)*(0.0125/tau);
    const noise=(Math.random()-0.5)*0.5+0.6*Math.sin(DEV.demoT*7.3)*(goal>0?1:0)+0.9*Math.sin(DEV.demoT*1.1)*(goal>3?1:0);
    onSample(DEV.demoT,DEV.demoF+noise+0.15)}},25);
  setStatus();log("Mode démo actif");}
function demoGoal(){ // patient virtuel
  if(EV.rec)return evDemoGoal();
  const R=RUN;if(!R.active)return 0;
  const ph=R.phase;const base=R.demoMax||36;
  if(ph==="pull")return base*(R.demoFatigue||1)*(R.elapsed()<0.25?R.elapsed()/0.25:1);
  if(ph==="work"&&R.target){const p=R.target(R.elapsed())+(Math.sin(DEV.demoT*0.7)*3)+(R.fbMode==="zone"?0:6);return (R.ref||base)*p/100}
  if(ph==="game"&&R.gameGoal)return R.gameGoal();
  return 0;}

/* ============ Moteur de déroulé (runner) ============ */
const RUN={active:false,phase:"",t0:0,dur:0,paused:false,pauseT:0,resolve:null,aborted:false,view:"curve",trace:[],
  elapsed(){return (this.paused?this.pauseT:now())-this.t0},remaining(){return Math.max(0,this.dur-this.elapsed())}};
class Abort extends Error{}
function phase(name,dur,opts={}){clearTimeout(RUN.cwT);clearTimeout(RUN.encT);if(opts.enc&&dur>=8&&window.BFSound&&BFSound.fun&&BFSound.fun())RUN.encT=setTimeout(()=>{if(RUN.phase===name&&!RUN.paused&&!RUN.aborted)say(BFSound.line("dur",""))},Math.max(dur/2,dur-5)*1000);if(opts.cmvWarn&&window.BFSound)RUN.cwT=setTimeout(()=>{if(RUN.phase===name&&!RUN.aborted)BFSound.cue("cmv")},Math.max(0,dur-30)*1000);RUN.phase=name;RUN.t0=now();RUN.dur=dur;RUN.paused=false;RUN.skippable=!!opts.skippable;RUN.label=opts.label||name;RUN.info=opts.info||"";RUN.lastSec=null;$("#rPause").textContent="⏸ Pause";
  $("#rSkip").style.display=RUN.skippable?"":"none";$("#rSkip").textContent=/rest/.test(name)?"⏭ Passer le repos":"⏭ Passer";
  return new Promise(res=>{RUN.resolve=res}).then(v=>{if(RUN.aborted)throw new Abort();return v})}
function waitChoice(html){RUN.phase="choice";RUN.dur=0;RUN.info="";$("#rSkip").style.display="none";$("#rSide").innerHTML=html;$("#rSide").style.display="block";
  return new Promise(res=>{RUN.choice=v=>{RUN.choice=()=>{};res(v)};RUN.resolve=()=>res("abort")}).then(v=>{if(RUN.aborted)throw new Abort();return v})}
function hideSide(){const e=$("#rSide");e.style.display="none";e.innerHTML="";e.classList.remove("gate")}
function openRunner(views){RUN.sMax=0;RUN.bigPk=0;RUN.goodT=0;RUN.health=1;RUN.lastBroken=null;RUN.wallDone=false;RUN.gardenDone=false;FX.fall=[];FX.drops=[];RUN.adjustable=false;RUN.info="";showAdj();RUN.active=true;RUN.aborted=false;RUN.trace=[];$("#runner").classList.add("on");hideSide();$("#rMsg").textContent="";
  $("#rView").innerHTML=`<select id="rViewSel" aria-label="Affichage">${views.map(v=>`<option value="${v[0]}" ${v[0]===RUN.view?"selected":""}>Affichage : ${v[1]}</option>`).join("")}</select>`;
  $("#rViewSel").onchange=e=>{RUN.view=e.target.value;if(["big","simple","curve","gauge","balloon","river","wall","garden","car","stab","sense"].includes(RUN.view)){S().view=RUN.view;save()}warnShort()};
  $("#rView").style.display=views.length>1?"":"none";
  wakeLock(true);resizeCanvas();}
function closeRunner(){RUN.active=false;RUN.phase="";$("#runner").classList.remove("on");$("#flash").style.display="none";wakeLock(false);for(const r of [...SIG.recs])SIG.recs.delete(r)}
/* Règle : l'écran ne s'éteint jamais pendant un exercice ou une prise. Android relâche le verrou quand l'appli passe en arrière-plan : on le reprend au retour. */
let WL=null;async function wakeLock(on){try{if(on&&navigator.wakeLock){if(!WL){WL=await navigator.wakeLock.request("screen");WL.addEventListener("release",()=>WL=null)}}else if(!on&&WL){WL.release();WL=null}}catch(e){}}
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&(RUN.active||EV.rec))wakeLock(true)});
$("#rSkip").onclick=()=>{if(RUN.skippable&&RUN.resolve)RUN.resolve("skip")};
$("#rPause").onclick=()=>{if(RUN.phase==="choice")return;if(!RUN.paused){RUN.paused=true;RUN.pauseT=now();$("#rPause").textContent="▶ Reprendre"}else{RUN.t0+=now()-RUN.pauseT;RUN.paused=false;$("#rPause").textContent="⏸ Pause"}};
$("#rStop").onclick=()=>{if(confirmStop()){RUN.aborted=true;RUN.resolve&&RUN.resolve("abort")}};
$("#rTareBtn").onclick=tare;
function showAdj(){const e=$("#rAdj");if(!e)return;e.style.display=RUN.adjustable?"flex":"none";$("#rThr").textContent=(RUN.intensity||0)+" %"}
function setIntensity(v,init){v=clamp(Math.round(v),5,150);RUN.intensity=v;
  if(RUN.proto){RUN.target=targetFn({...RUN.proto,intensity:v})}
  if(!init){if(RUN.phase==="work"&&RUN.intLog)RUN.intLog.push([RUN.elapsed(),v]);if(RUN.sess){RUN.sess.intensityChanges=RUN.sess.intensityChanges||[];RUN.sess.intensityChanges.push(v)}buzz(15)}
  showAdj()}
$("#rMinus").onclick=()=>RUN.adjustable&&setIntensity(RUN.intensity-5);
$("#rPlus").onclick=()=>RUN.adjustable&&setIntensity(RUN.intensity+5);
$("#rCanvas").addEventListener("pointerdown",e=>{if(!RUN.active||!RUN.adjustable||!RUN.geo)return;const v=RUN.forceView||RUN.view;if(!["curve","gauge","balloon"].includes(v))return;
  const r=$("#rCanvas").getBoundingClientRect(),g=RUN.geo,y=e.clientY-r.top;if(y<g.top-10||y>g.bot+10)return;const pc=(g.bot-y)/(g.bot-g.top)*g.maxP;setIntensity(Math.round(pc/5)*5)});
function confirmStop(){return window.confirm?confirm("Arrêter ? Les mesures déjà faites seront conservées dans le bilan."):true}

/* ============ Rendu canvas ============ */
const CV=$("#rCanvas"),CX=CV.getContext("2d");let CW=0,CH=0;
function resizeCanvas(){const r=CV.getBoundingClientRect(),d=devicePixelRatio||1;CW=r.width;CH=r.height;CV.width=CW*d;CV.height=CH*d;CX.setTransform(d,0,0,d,0,0)}
addEventListener("resize",()=>{resizeCanvas();sizeLive();sizeEval&&sizeEval()});
const FX={stars:[],clouds:[],conf:[],score:0,lastZone:true};
function yOf(p,top,bot,maxP){return bot-(clamp(p,-5,maxP)/maxP)*(bot-top)}
function drawFrame(){
  requestAnimationFrame(drawFrame);
  drawLive();drawEvalLive();
  if(!RUN.active)return;
  const R=RUN, ref=R.ref||0, f=SIG.disp, p=ref?f/ref*100:0;
  // timer et phase
  if(R.phase&&R.phase!=="choice"&&R.dur){const rem=R.remaining();$("#rTimer").textContent=rem>=10?Math.ceil(rem):rem.toFixed(1);
    const sec=Math.ceil(rem);if(R.lastSec!==sec){R.lastSec=sec;if(["prep","rest","setrest","cd"].includes(R.phase)&&sec<=3&&sec>0)beep(660,0.1)}
    if(!R.paused&&R.elapsed()>=R.dur&&R.resolve){const r=R.resolve;R.resolve=null;r("time")}}
  else if(R.phase!=="game")$("#rTimer").textContent="";
  $("#rPhase").textContent=R.label||"";$("#rInfo").textContent=typeof R.info==="function"?R.info():(R.info||"");
  $("#rForce").innerHTML=fmtF(f)+`<span style="font-size:20px;color:var(--mu)"> ${uF()}</span>`;
  $("#rPct").textContent=ref?Math.round(p)+" % CMV":"";
  if(R.phase==="game"&&R.gameTick)R.gameTick(f,p);
  // trace pour la courbe
  const t=now();const ctNow=curTarget();R.trace.push([t,p,f,ctNow]);
  const dtF=R.lastF?Math.min(0.1,t-R.lastF):0;R.lastF=t;
  if(!R.paused&&ctNow!=null&&((R.phase==="work"&&R.elapsed()>0.8)||R.phase==="game")){const ok=inZ(p,ctNow);if(ok)R.goodT=(R.goodT||0)+dtF;R.health=clamp((R.health??1)+(ok?0.9:-0.35)*dtF,0,1)}
  R.curMax=scaleMax();while(R.trace.length&&R.trace[0][0]<t-12)R.trace.shift();
  CX.clearRect(0,0,CW,CH);
  const v=R.forceView||R.view;
  {const bv=v==="big"||v==="simple"||v==="zero"||v==="ext"||REP_FB.includes(v);$("#rHud").style.display=bv?"none":"";$("#rTimer").style.visibility=bv?"hidden":"";$("#runner").classList.toggle("bigv",bv)}
  if(v==="big")drawBig(p,f,ref);else if(v==="simple")drawSimple(p,f,ref);else if(v==="cmv")drawCmv(f);else if(v==="zero")drawZero(f);else if(v==="ext"){if(RUN.ext)RUN.ext.draw(CX,CW,CH)}else if(REP_FB.includes(v))drawRepFb(v);else if(v==="gauge")drawGauge(p);else if(v==="balloon")drawBalloon(p);else if(v==="river")drawCorridor(p,true);else if(v==="targets")drawTargets(p);else if(v==="reflex")drawReflex(p);else if(v==="wall")drawWall(p);else if(v==="garden")drawGarden(p);else drawCorridor(p,false);
  drawConfetti();
  // son hors zone
  if(R.phase==="work"&&R.target&&S().zoneSnd&&R.elapsed()>1.2&&R.pattern!=="explosif"){const inz=inZ(p,R.target(R.elapsed()));if(!inz&&FX.lastZone)beep(300,0.08,0.12);FX.lastZone=inz}
}
function curTarget(){const R=RUN;if(R.phase==="work"&&R.target)return R.target(R.elapsed());if(R.phase==="game"&&R.gameTarget)return R.gameTarget(0);return null}
function futureTarget(dt){const R=RUN;
  if(R.phase==="game"&&R.gameTarget)return R.gameTarget(dt);
  if(!R.target)return null;const el=R.elapsed()+dt;
  if(R.phase==="work")return el<=R.work?R.target(el):null;
  if((R.phase==="prep"||R.phase==="rest"||R.phase==="setrest")&&R.nextIsWork){const into=dt-R.remaining();return(into>=0&&into<=R.work)?R.target(into):null}
  return null}
function scaleMax(){const R=RUN;let pk=0;for(const q of R.trace)if(q[1]>pk)pk=q[1];const des=Math.max(50,(R.intensity||70)+(R.fbMode==="zone"?(R.tol||8):0)+25,pk*1.15);R.sMax=R.sMax?R.sMax+(des-R.sMax)*0.04:des;return R.sMax}
function drawCorridor(p,river){
  const top=40,bot=CH-30,L=50,Rr=CW-20,nowX=L+(Rr-L)*0.55,pxs=(nowX-L)/6,maxP=RUN.curMax||110,R=RUN,t=now(),zm=R.fbMode==="zone";R.geo={top,bot,maxP};
  if(river){const g=CX.createLinearGradient(0,0,0,CH);g.addColorStop(0,"#1d4d2a");g.addColorStop(1,"#14361d");CX.fillStyle=g;CX.fillRect(0,0,CW,CH)}
  // grille
  CX.strokeStyle=river?"rgba(255,255,255,.08)":"#223040";CX.fillStyle="#6b7c8c";CX.font="12px system-ui";CX.lineWidth=1;
  for(let q=0;q<=maxP;q+=20){const y=yOf(q,top,bot,maxP);CX.beginPath();CX.moveTo(L,y);CX.lineTo(Rr,y);CX.stroke();if(!river)CX.fillText(q+"%",8,y+4)}
  // couloir (passé + futur)
  const tol=R.tol||8;const up=[],dn=[];
  for(let x=L;x<=Rr;x+=4){const dt=(x-nowX)/pxs;let tg=null;
    if(dt>=0)tg=futureTarget(dt);else if(R.phase==="game"&&R.gameTarget)tg=R.gameTarget(dt);else{const h=R.tHist&&R.tHist.find(e=>e[0]>=t+dt);tg=h?h[1]:null}
    if(tg==null){if(up.length){drawBand(up,dn,river);up.length=0;dn.length=0}continue}
    up.push([x,zm?yOf(tg+tol,top,bot,maxP):top]);dn.push([x,yOf(zm?tg-tol:tg,top,bot,maxP)])}
  if(up.length)drawBand(up,dn,river);
  // historique cible
  R.tHist=R.tHist||[];const ct=curTarget();R.tHist.push([t,ct]);while(R.tHist.length&&R.tHist[0][0]<t-7)R.tHist.shift();
  // trace
  CX.lineWidth=3.5;CX.lineJoin="round";let prev=null,col=null;
  for(const q of R.trace){const x=nowX-(t-q[0])*pxs;if(x<L)continue;const y=yOf(q[1],top,bot,maxP);const c=q[3]==null?(river?"#fff":"#ffb020"):inZ(q[1],q[3])?"#3ddc84":"#ff5a5f";
    if(prev){if(c!==col){if(col)CX.stroke();CX.beginPath();CX.strokeStyle=c;CX.moveTo(prev[0],prev[1]);col=c}CX.lineTo(x,y)}prev=[x,y]}if(col)CX.stroke();
  if(ct!=null&&!zm){const yt=yOf(ct,top,bot,maxP);CX.strokeStyle="#fff";CX.lineWidth=2;CX.beginPath();CX.moveTo(nowX-30,yt);CX.lineTo(Rr,yt);CX.stroke();CX.fillStyle="#fff";CX.font="bold 15px system-ui";CX.fillText("seuil "+Math.round(ct)+" %",nowX+14,yt-8)}
  CX.strokeStyle="rgba(255,255,255,.35)";CX.setLineDash([4,6]);CX.beginPath();CX.moveTo(nowX,top);CX.lineTo(nowX,bot);CX.stroke();CX.setLineDash([]);
  const y=yOf(p,top,bot,maxP);const inz=inZ(p,ct);
  if(river){drawKayak(nowX,y,ct==null?null:inz)}else{CX.fillStyle=ct==null?"#ffb020":inz?"#3ddc84":"#ff5a5f";CX.beginPath();CX.arc(nowX,y,10,0,7);CX.fill()}
}
function drawBand(up,dn,river){CX.beginPath();up.forEach((q,i)=>i?CX.lineTo(q[0],q[1]):CX.moveTo(q[0],q[1]));for(let i=dn.length-1;i>=0;i--)CX.lineTo(dn[i][0],dn[i][1]);CX.closePath();
  if(river){CX.fillStyle="#2a7fd4";CX.fill();CX.strokeStyle="#c8a96b";CX.lineWidth=5;CX.stroke()}else{CX.fillStyle="rgba(61,220,132,.22)";CX.fill();CX.strokeStyle="rgba(61,220,132,.7)";CX.lineWidth=1.5;CX.stroke()}}
function drawKayak(x,y,ok){CX.save();CX.translate(x,y);CX.fillStyle=ok===null?"#ffb020":ok?"#3ddc84":"#ff5a5f";CX.beginPath();CX.ellipse(0,0,26,8,0,0,7);CX.fill();CX.fillStyle="#222";CX.beginPath();CX.arc(0,-6,6,0,7);CX.fill();
  CX.strokeStyle="#ddd";CX.lineWidth=3;const a=Math.sin(now()*6)*0.6;CX.beginPath();CX.moveTo(-18*Math.cos(a),-6-18*Math.sin(a));CX.lineTo(18*Math.cos(a),-6+18*Math.sin(a));CX.stroke();CX.restore()}
/* ---- Vues « lisibles à 3 m » : B chiffre + jauge fine, C barre simple ---- */
const OKC="#3ddc84",BADC="#ff5a5f";
function fitText(t,maxW,size,weight){let fs=size;CX.font=`${weight||400} ${fs}px system-ui`;while(fs>11&&CX.measureText(t).width>maxW){fs-=1;CX.font=`${weight||400} ${fs}px system-ui`}return fs}
function bigRest(R){const rem=Math.max(0,R.remaining());const t=rem>=60?Math.floor(rem/60)+":"+String(Math.ceil(rem%60)%60).padStart(2,"0"):String(Math.ceil(rem));
  CX.textAlign="center";CX.textBaseline="middle";CX.fillStyle="#94A3B8";fitText(R.label||"",CW*0.9,Math.round(CH*0.06),600);CX.fillText(R.label||"",CW/2,CH*0.3);
  CX.fillStyle="#e8eef4";CX.font=`800 ${Math.round(Math.min(CH*0.36,CW*0.28))}px system-ui`;CX.fillText(R.phase==="choice"?"":t,CW/2,CH*0.58);
  const inf=typeof R.info==="function"?R.info():(R.info||"");if(inf){CX.fillStyle="#94A3B8";fitText(inf,CW*0.92,Math.round(CH*0.04));CX.fillText(inf,CW/2,CH*0.86)}}
function bigNumber(p,f,ref,ct,x,y,size){const ok=ct==null?null:inZ(p,ct);CX.textAlign="center";CX.textBaseline="middle";CX.fillStyle=ok==null?"#e8eef4":ok?OKC:BADC;
  CX.font=`800 ${size}px system-ui`;const txt=ref?Math.round(p)+"":fmtF(f);CX.fillText(txt,x,y);const w=CX.measureText(txt).width;CX.font=`700 ${Math.round(size*0.36)}px system-ui`;CX.textAlign="left";CX.fillText(ref?" %":" "+uF(),x+w/2,y+size*0.12);CX.textAlign="center";return ok}
function bigSub(p,f,ref,ct,x,y,size){const R=RUN;const parts=[];if(ct!=null)parts.push((RUN.fbMode==="zone"?"cible ":"seuil ")+Math.round(ct)+" %");if(ref)parts.push(fmtF(f)+" "+uF());
  CX.fillStyle="#94A3B8";CX.font=`${size}px system-ui`;CX.textAlign="center";CX.fillText(parts.join(" · "),x,y);
}
/* Bandeau travail lisible à 3 m : fond teinté selon seuil, RÉP x/y à gauche, temps restant à droite, barre de temps qui se vide */
function workBand(R,ok){if(R.phase!=="work")return 0;
  if(ok!=null){CX.fillStyle=ok?"rgba(61,220,132,.15)":"rgba(255,90,95,.15)";CX.fillRect(0,0,CW,CH)}
  const h=Math.round(clamp(CH*0.12,46,120)),rem=Math.max(0,R.remaining()),m=Math.round(CW*0.03);
  CX.textBaseline="middle";CX.fillStyle="#e8eef4";
  const rep=R.repN?"RÉP "+R.repK+" / "+R.repN+(R.setN>1?" · S"+R.setK:""):"";
  CX.textAlign="left";fitText(rep,CW*0.5,Math.round(h*0.62),800);CX.fillText(rep,m,h*0.55);
  const t=rem>=10?String(Math.ceil(rem)):rem.toFixed(1);CX.textAlign="right";CX.font=`800 ${Math.round(h*0.9)}px system-ui`;const tw=CX.measureText(t).width;CX.fillText(t,CW-m-Math.round(h*0.32),h*0.55);
  CX.font=`700 ${Math.round(h*0.32)}px system-ui`;CX.fillStyle="#94A3B8";CX.fillText("s",CW-m,h*0.68);
  const by=h+2,bh=Math.round(clamp(CH*0.028,10,26)),fr=R.dur?rem/R.dur:0;CX.fillStyle="#1F2B40";CX.fillRect(m,by,CW-2*m,bh);
  CX.fillStyle=ok==null?"#2FB3A2":ok?OKC:BADC;CX.fillRect(m,by,(CW-2*m)*fr,bh);CX.textAlign="center";
  return by+bh+8}
function drawBig(p,f,ref){const R=RUN,ct=curTarget();
  if(R.phase!=="work"&&R.phase!=="game"&&!(R.phase==="cd")){bigRest(R);return}
  if(R.phase==="work"&&p>(R.bigPk||0))R.bigPk=p;
  const okB=ct==null?null:inZ(p,ct),off=workBand(R,okB),H2=CH-off;
  const maxP=Math.max(110,(R.curMax||110)),gw=Math.max(36,Math.round(CW*0.05)),gx=Math.round(CW*0.05),top=Math.round(off+H2*0.06),bot=Math.round(CH*0.95);
  CX.fillStyle="#1F2B40";CX.fillRect(gx,top,gw,bot-top);
  const ok=ct==null?null:inZ(p,ct);const y=yOf(p,top,bot,maxP);CX.fillStyle=ok==null?"#2FB3A2":ok?OKC:BADC;CX.fillRect(gx,y,gw,bot-y);
  if(ct!=null){const yt=yOf(ct,top,bot,maxP);CX.fillStyle="#fff";CX.fillRect(gx-6,yt-2,gw+12,4);CX.fillStyle="#94A3B8";CX.font=`${Math.round(CH*0.035)}px system-ui`;CX.textAlign="left";CX.textBaseline="middle";CX.fillText("seuil",gx+gw+10,yt)}
  if(R.bigPk){const yp=yOf(R.bigPk,top,bot,maxP);CX.strokeStyle="#94A3B8";CX.setLineDash([6,5]);CX.lineWidth=2;CX.beginPath();CX.moveTo(gx-4,yp);CX.lineTo(gx+gw+4,yp);CX.stroke();CX.setLineDash([]);CX.fillStyle="#94A3B8";CX.textAlign="left";CX.fillText("pic",gx+gw+10,yp)}
  const cx=gx+gw+(CW-gx-gw)/2,size=Math.round(Math.min(H2*0.5,CW*0.24));
  bigNumber(p,f,ref,ct,cx,off+H2*0.42,size);bigSub(p,f,ref,ct,cx,off+H2*0.82,Math.round(Math.max(14,CH*0.045)))}
function drawSimple(p,f,ref){const R=RUN,ct=curTarget();
  if(R.phase!=="work"&&R.phase!=="game"&&!(R.phase==="cd")){bigRest(R);return}
  const okS=ct==null?null:inZ(p,ct),off=workBand(R,okS),H2=CH-off;
  const maxP=Math.max(110,(R.curMax||110)),x0=Math.round(CW*0.05),x1=Math.round(CW*0.95),h=Math.round(H2*0.5),y0=Math.round(off+H2*0.12);
  CX.fillStyle="#1F2B40";CX.fillRect(x0,y0,x1-x0,h);const ok=ct==null?null:inZ(p,ct);const w=(x1-x0)*clamp(p,0,maxP)/maxP;
  CX.fillStyle=ok==null?"#2FB3A2":ok?OKC:BADC;CX.fillRect(x0,y0,w,h);
  if(ct!=null){const xt=x0+(x1-x0)*clamp(ct,0,maxP)/maxP;CX.fillStyle="#fff";CX.fillRect(xt-3,y0-12,6,h+24)}
  CX.textAlign="center";CX.textBaseline="middle";CX.font=`800 ${Math.round(Math.min(h*0.62,(x1-x0)*0.22))}px system-ui`;CX.fillStyle=ok?"#04201c":"#fff";CX.fillText(ref?Math.round(p)+" %":fmtF(f)+" "+uF(),CW/2,y0+h/2);
  bigSub(p,f,ref,ct,CW/2,y0+h+CH*0.07,Math.round(Math.max(14,CH*0.045)))}
function drawGauge(p){const maxP=RUN.curMax||110,top=40,bot=CH-30,w=Math.min(180,CW*0.25),x=CW/2-w/2,ct=curTarget(),tol=RUN.tol||8,zm=RUN.fbMode==="zone";RUN.geo={top,bot,maxP};
  CX.fillStyle="#171e26";CX.fillRect(x,top,w,bot-top);
  if(ct!=null){const y1=zm?yOf(ct+tol,top,bot,maxP):top,y2=yOf(zm?ct-tol:ct,top,bot,maxP);CX.fillStyle="rgba(61,220,132,.3)";CX.fillRect(x-30,y1,w+60,y2-y1);CX.strokeStyle="#3ddc84";CX.lineWidth=2;CX.strokeRect(x-30,y1,w+60,y2-y1)}
  const y=yOf(p,top,bot,maxP);const inz=inZ(p,ct);CX.fillStyle=ct==null?"#ffb020":inz?"#3ddc84":(zm&&p<ct?"#4aa8ff":"#ff5a5f");CX.fillRect(x+10,y,w-20,bot-y);
  CX.fillStyle="#6b7c8c";CX.font="13px system-ui";for(let q=0;q<=maxP;q+=20){const yy=yOf(q,top,bot,maxP);CX.fillText(q+"%",x-70,yy+4);CX.fillRect(x-8,yy,8,1)}
  if(ct!=null){CX.font="bold 22px system-ui";CX.fillStyle=inz?"#3ddc84":"#fff";CX.fillText(inz?(zm?"✓ Parfait":"✓ Au-dessus !"):(p<ct?"▲ Plus fort":"▼ Moins fort"),x+w+50,y+8);if(!zm){const yt=yOf(ct,top,bot,maxP);CX.fillStyle="#fff";CX.fillRect(x-30,yt-1.5,w+60,3);CX.font="bold 15px system-ui";CX.fillText("seuil "+Math.round(ct)+" %",x-120,yt+5)}}}
function drawBalloon(p){const R=RUN,maxP=RUN.curMax||110,top=40,bot=CH-30,t=now(),ct=curTarget(),tol=R.tol||8,zm=R.fbMode==="zone";R.geo={top,bot,maxP};
  const g=CX.createLinearGradient(0,0,0,CH);g.addColorStop(0,"#3a7bd5");g.addColorStop(1,"#a8d8ff");CX.fillStyle=g;CX.fillRect(0,0,CW,CH);
  if(FX.clouds.length<6)FX.clouds.push({x:CW+Math.random()*CW,y:Math.random()*CH*0.8,s:0.5+Math.random()});
  CX.fillStyle="rgba(255,255,255,.75)";FX.clouds.forEach(c=>{c.x-=c.s*1.2;CX.beginPath();CX.arc(c.x,c.y,28*c.s,0,7);CX.arc(c.x+30*c.s,c.y+6,22*c.s,0,7);CX.arc(c.x-28*c.s,c.y+8,20*c.s,0,7);CX.fill()});FX.clouds=FX.clouds.filter(c=>c.x>-120);
  const bx=CW*0.3,by=yOf(p,top,bot,maxP);
  if(ct!=null){const y1=zm?yOf(ct+tol,top,bot,maxP):top,y2=yOf(zm?ct-tol:ct,top,bot,maxP);CX.fillStyle="rgba(255,255,255,.18)";CX.fillRect(0,y1,CW,y2-y1);CX.strokeStyle="rgba(255,255,255,.6)";CX.setLineDash([8,8]);CX.strokeRect(-2,y1,CW+4,y2-y1);CX.setLineDash([]);
    if(R.phase==="work"||R.phase==="game"){if(Math.random()<0.04){const ft=futureTarget(2)??ct;FX.stars.push({x:CW+20,y:yOf(ft+(zm?0:8),top,bot,maxP),got:false});FX.spawned=(FX.spawned||0)+1}}}
  FX.stars.forEach(s=>{s.x-=(CW*0.7)/120;if(!s.got&&Math.abs(s.x-bx)<26&&Math.abs(s.y-by)<34){s.got=true;FX.score++;beep(1320,0.06,0.15)}
    if(!s.got)starShape(s.x,s.y,14)});FX.stars=FX.stars.filter(s=>s.x>-30&&!s.got);
  CX.strokeStyle="#555";CX.lineWidth=1.5;CX.beginPath();CX.moveTo(bx,by+34);CX.quadraticCurveTo(bx-8,by+60,bx,by+80);CX.stroke();
  const inz=inZ(p,ct);CX.fillStyle=ct==null?"#ff6f91":inz?"#ff1f5a":"#ffb3c6";CX.beginPath();CX.ellipse(bx,by,26,34,0,0,7);CX.fill();CX.fillStyle="rgba(255,255,255,.5)";CX.beginPath();CX.ellipse(bx-9,by-12,6,10,-.4,0,7);CX.fill();
  CX.fillStyle="rgba(11,18,32,.55)";CX.fillRect(14,CH-56,250,44);starShape(36,CH-34,14);CX.fillStyle="#fff";CX.font="bold 24px system-ui";CX.textAlign="left";CX.textBaseline="alphabetic";CX.fillText(FX.score+" attrapées / "+(FX.spawned||0),58,CH-25)}
function drawMini(p,ct){const maxP=RUN.curMax||110,top=60,bot=CH-60,x=14,w=26;CX.fillStyle="rgba(0,0,0,.35)";CX.fillRect(x,top,w,bot-top);const y=yOf(p,top,bot,maxP);CX.fillStyle=ct==null?"#ffb020":inZ(p,ct)?"#3ddc84":"#ff5a5f";CX.fillRect(x+3,y,w-6,bot-y);
  if(ct!=null){const yt=yOf(ct,top,bot,maxP);CX.fillStyle="#fff";CX.fillRect(x-4,yt-1.5,w+8,3);CX.font="bold 13px system-ui";CX.fillText(Math.round(ct)+"%",x+w+6,yt+5)}}
function drawWall(p){const R=RUN,ct=curTarget(),inz=inZ(p,ct);
  const g=CX.createLinearGradient(0,0,0,CH);g.addColorStop(0,"#1b2838");g.addColorStop(1,"#34495e");CX.fillStyle=g;CX.fillRect(0,0,CW,CH);CX.fillStyle="#3b4a3a";CX.fillRect(0,CH-40,CW,40);
  const cols=8,rows=6,nb=cols*rows,per=(R.goalTime||60)/nb,gt=R.goodT||0,broken=Math.min(nb,Math.floor(gt/per)),frac=broken>=nb?0:(gt%per)/per;
  const bw=Math.min(92,(CW-180)/(cols+0.5)),bh=bw*0.46,wx=(CW-bw*(cols+0.5))/2,wy=CH-40-bh*rows;
  const pos=i=>{const r=Math.floor(i/cols),c=i%cols;return[wx+c*bw+(r%2?bw/2:0),wy+r*bh]};
  if(R.lastBroken==null)R.lastBroken=broken;
  while(R.lastBroken<broken){const [x,y]=pos(R.lastBroken);FX.fall.push({x,y,vx:(Math.random()-.5)*5,vy:-4,r:0,vr:(Math.random()-.5)*.3,w:bw,h:bh});R.lastBroken++;beep(180,0.09,0.25);buzz(30)}
  for(let i=broken;i<nb;i++){let [x,y]=pos(i);if(i===broken&&inz){x+=(Math.random()-.5)*3;y+=(Math.random()-.5)*2}
    CX.fillStyle=i===broken?"#c8644a":"#a9472f";CX.fillRect(x+2,y+2,bw-4,bh-4);CX.strokeStyle="#5c2618";CX.lineWidth=2;CX.strokeRect(x+2,y+2,bw-4,bh-4);
    if(i===broken&&frac>0){CX.strokeStyle="#2b120b";CX.lineWidth=2;CX.beginPath();const n=1+Math.floor(frac*5);for(let k=0;k<n;k++){const cx=x+bw*(0.2+0.6*((k*37)%10)/10);CX.moveTo(cx,y+3);CX.lineTo(cx+(k%2?8:-8),y+bh/2);CX.lineTo(cx+(k%2?2:-3),y+bh-3)}CX.stroke()}}
  FX.fall.forEach(b=>{b.x+=b.vx;b.y+=b.vy;b.vy+=0.5;b.r+=b.vr;CX.save();CX.translate(b.x+b.w/2,b.y+b.h/2);CX.rotate(b.r);CX.fillStyle="#a9472f";CX.fillRect(-b.w/2+2,-b.h/2+2,b.w-4,b.h-4);CX.restore()});FX.fall=FX.fall.filter(b=>b.y<CH+60);
  if(broken>=nb&&!R.wallDone){R.wallDone=true;confetti();beep(1046,0.3)}
  CX.fillStyle="#fff";CX.font="bold 26px system-ui";CX.fillText(`🧱 ${broken}/${nb}`,60,CH-12);
  if(ct!=null){CX.font="bold 24px system-ui";CX.textAlign="center";CX.fillStyle=inz?"#3ddc84":"#ff5a5f";CX.fillText(R.wallDone?"Mur abattu ! 🎉":inz?"Ça cogne ! 💥":"Plus fort pour casser !",CW/2,34);CX.textAlign="left"}
  R.wallScore=broken;R.wallNb=nb;drawMini(p,ct)}
function drawGarden(p){const R=RUN,ct=curTarget(),inz=inZ(p,ct),gr=clamp((R.goodT||0)/(R.goalTime||60),0,1),h=R.health??1,t=now();
  const g=CX.createLinearGradient(0,0,0,CH);g.addColorStop(0,inz?"#7cc8ff":"#a9bccb");g.addColorStop(1,"#e8f4ff");CX.fillStyle=g;CX.fillRect(0,0,CW,CH);
  CX.fillStyle=inz?"#ffd23f":"#e6d9a3";CX.beginPath();CX.arc(CW*0.68,85,inz?44:38,0,7);CX.fill();
  // nuage + pluie
  const cx=CW*0.32,cy=70;CX.fillStyle=inz?"#fff":"#c9d3db";[[0,0,30],[34,6,24],[-32,8,22]].forEach(c=>{CX.beginPath();CX.arc(cx+c[0],cy+c[1],c[2],0,7);CX.fill()});
  if(inz&&Math.random()<0.6)FX.drops.push({x:cx-40+Math.random()*80,y:cy+20});
  CX.fillStyle="#4aa8ff";FX.drops.forEach(d=>{d.y+=7;d.x+=(CW/2-d.x)*0.01;CX.fillRect(d.x,d.y,2.5,9)});FX.drops=FX.drops.filter(d=>d.y<CH-60);
  CX.fillStyle="#6b4a2b";CX.fillRect(0,CH-60,CW,60);CX.fillStyle="#7d5a36";CX.beginPath();CX.ellipse(CW/2,CH-60,120,18,0,0,7);CX.fill();
  const bx=CW/2,by=CH-60,maxH=CH-190,H=18+gr*maxH,dr=1-h,tipX=bx+dr*80,tipY=by-H+dr*Math.min(60,H*0.3),c1x=bx,c1y=by-H*0.6;
  const mix=(a,b,k)=>a.map((v,i)=>Math.round(v+(b[i]-v)*k));const sc=mix([59,165,92],[139,107,61],dr);
  CX.strokeStyle=`rgb(${sc})`;CX.lineWidth=7;CX.lineCap="round";CX.beginPath();CX.moveTo(bx,by);CX.quadraticCurveTo(c1x,c1y,tipX,tipY);CX.stroke();
  const Q=k=>[(1-k)**2*bx+2*(1-k)*k*c1x+k*k*tipX,(1-k)**2*by+2*(1-k)*k*c1y+k*k*tipY];
  const nl=Math.floor(gr*12);const lc=mix([70,190,100],[150,130,70],dr);
  for(let i=0;i<nl;i++){const [x,y]=Q((i+1)/(nl+1.5));const sd=i%2?1:-1;CX.save();CX.translate(x,y);CX.rotate(sd*(1.1-0.3*h)+dr*0.9*sd+Math.sin(t*2+i)*0.05);CX.fillStyle=`rgb(${lc})`;CX.beginPath();CX.ellipse(sd*18,0,20,8,0,0,7);CX.fill();CX.restore()}
  if(gr>0.2){const fs=6+gr*26;const pc=mix([255,111,165],[190,150,140],dr);CX.fillStyle=`rgb(${pc})`;for(let k=0;k<6;k++){const a=k*Math.PI/3+t*0.2;CX.beginPath();CX.arc(tipX+Math.cos(a)*fs*0.8,tipY+Math.sin(a)*fs*0.8,fs*0.6,0,7);CX.fill()}CX.fillStyle="#ffd23f";CX.beginPath();CX.arc(tipX,tipY,fs*0.5,0,7);CX.fill()}
  if(gr>=1&&!R.gardenDone){R.gardenDone=true;confetti();beep(1046,0.3)}
  CX.fillStyle="#fff";CX.font="bold 26px system-ui";CX.fillText(`🌱 ${Math.round(gr*100)} %`,60,CH-18);
  if(ct!=null){CX.font="bold 24px system-ui";CX.textAlign="center";CX.fillStyle=inz?"#1e8f4e":"#c0392b";CX.fillText(R.gardenDone?"La fleur est épanouie ! 🌸":inz?"Elle pousse !":"Elle fane… plus fort !",CW/2,34);CX.textAlign="left"}
  R.gardenScore=gr;drawMini(p,ct)}
function starShape(x,y,r){CX.beginPath();for(let i=0;i<10;i++){const a=-Math.PI/2+i*Math.PI/5,rr=i%2?r*0.45:r;CX.lineTo(x+rr*Math.cos(a),y+rr*Math.sin(a))}CX.closePath();CX.fillStyle="#ffd23f";CX.fill();CX.strokeStyle="#b8860b";CX.lineWidth=1.5;CX.stroke()}
function drawCmv(f){const R=RUN,top=50,bot=CH-30;const rec=Math.max(R.cmvRecord||0,1);const maxF=Math.max(rec*1.3,f*1.1,10);const w=Math.min(200,CW*0.28),x=CW/2-w/2;
  const y=bot-(clamp(f,0,maxF)/maxF)*(bot-top);CX.fillStyle="#171e26";CX.fillRect(x,top,w,bot-top);
  const beat=R.cmvRecord&&f>R.cmvRecord;CX.fillStyle=beat?"#3ddc84":"#ffb020";CX.fillRect(x+10,y,w-20,bot-y);
  if(R.cmvRecord){const yr=bot-(R.cmvRecord/maxF)*(bot-top);CX.strokeStyle="#fff";CX.lineWidth=3;CX.setLineDash([10,6]);CX.beginPath();CX.moveTo(x-40,yr);CX.lineTo(x+w+40,yr);CX.stroke();CX.setLineDash([]);CX.fillStyle="#fff";CX.font="bold 16px system-ui";CX.fillText("Record "+fmtF(R.cmvRecord)+" "+uF(),x+w+48,yr+5)}
  if(R.cmvPrev){const yp=bot-(R.cmvPrev/maxF)*(bot-top);CX.strokeStyle="#4aa8ff";CX.lineWidth=2;CX.beginPath();CX.moveTo(x-20,yp);CX.lineTo(x+w+20,yp);CX.stroke();CX.fillStyle="#4aa8ff";CX.font="14px system-ui";CX.fillText(R.cmvPrevLbl+" "+fmtF(R.cmvPrev),x-170,yp+5)}
  if(R.phase==="pull"){R.pullPeak=Math.max(R.pullPeak||0,f);if(beat&&!R.celebrated){R.celebrated=true;confetti();beep(1046,0.15);}}}
function drawTargets(p){const R=RUN,maxP=110,top=40,bot=CH-30,w=Math.min(220,CW*0.3),x=CW/2-w/2,G1=R.gs;if(!G1)return;
  CX.fillStyle="#171e26";CX.fillRect(x,top,w,bot-top);const y1=yOf(G1.tg+G1.tol,top,bot,maxP),y2=yOf(G1.tg-G1.tol,top,bot,maxP);
  CX.fillStyle="rgba(74,168,255,.3)";CX.fillRect(x-40,y1,w+80,y2-y1);CX.strokeStyle="#4aa8ff";CX.lineWidth=3;CX.strokeRect(x-40,y1,w+80,y2-y1);
  CX.fillStyle="#4aa8ff";CX.fillRect(x-40,y2+4,(w+80)*G1.hold/G1.holdNeed,8);
  const y=yOf(p,top,bot,maxP);CX.fillStyle=G1.inz?"#3ddc84":"#ffb020";CX.fillRect(x+12,y-6,w-24,12);
  CX.fillStyle="#fff";CX.font="bold 28px system-ui";CX.fillText("🎯 "+G1.score,16,CH-20)}
function drawReflex(p){const G1=RUN.gs;if(!G1)return;CX.fillStyle="#fff";CX.font="bold 22px system-ui";CX.textAlign="center";
  CX.fillText(G1.msg||"",CW/2,CH*0.72);CX.font="16px system-ui";CX.fillStyle="#8b9bab";
  CX.fillText(G1.results.map((r,i)=>r.fault?`#${i+1} faux départ`:`#${i+1} ${Math.round(r.rt*1000)} ms`).join("   ·   "),CW/2,CH*0.82);CX.textAlign="left";
  const w=CW*0.6,x=CW*0.2,y=CH*0.88;CX.fillStyle="#171e26";CX.fillRect(x,y,w,14);CX.fillStyle="#ffb020";CX.fillRect(x,y,w*clamp(p,0,120)/120,14)}
function confetti(){for(let i=0;i<90;i++)FX.conf.push({x:CW/2,y:CH*0.4,vx:(Math.random()-0.5)*12,vy:-Math.random()*12-3,c:["#ffb020","#3ddc84","#4aa8ff","#ff5a5f","#fff"][i%5],l:90})}
function drawConfetti(){FX.conf.forEach(c=>{c.x+=c.vx;c.y+=c.vy;c.vy+=0.35;c.l--;CX.fillStyle=c.c;CX.fillRect(c.x,c.y,7,7)});FX.conf=FX.conf.filter(c=>c.l>0)}
function showMsg(t,ms=1200,col="#fff"){const e=$("#rMsg");e.textContent=t;e.style.color=col;clearTimeout(showMsg.t);if(ms)showMsg.t=setTimeout(()=>e.textContent="",ms)}

/* ============ Vue Direct ============ */
const LC=$("#lCanvas"),LX=LC.getContext("2d");let LW=0,LH=0,livePeak=0;const liveTr=[];
function sizeLive(){const r=LC.getBoundingClientRect(),d=devicePixelRatio||1;LW=r.width;LH=r.height;LC.width=LW*d;LC.height=LH*d;LX.setTransform(d,0,0,d,0,0)}
function drawLive(){if(!$("#vLive").classList.contains("on"))return;if(!LW)sizeLive();
  const f=SIG.disp,t=now();livePeak=Math.max(livePeak,SIG.cur);liveTr.push([t,f]);while(liveTr.length&&liveTr[0][0]<t-10)liveTr.shift();
  $("#lBig").innerHTML=fmtF(f)+`<span class="unit"> ${uF()}</span>`;$("#lPeak").textContent=fmtF(livePeak)+" "+uF();$("#lHz").textContent=SIG.rate?Math.round(SIG.rate)+" Hz":"—";
  const ref=currentRef();$("#lPct").textContent=ref?Math.round(f/ref*100)+" %":"—";
  LX.clearRect(0,0,LW,LH);const maxF=Math.max(10,livePeak*1.15);LX.strokeStyle="#223040";LX.fillStyle="#6b7c8c";LX.font="11px system-ui";
  for(let i=0;i<=4;i++){const y=LH-20-(LH-30)*i/4;LX.beginPath();LX.moveTo(40,y);LX.lineTo(LW,y);LX.stroke();LX.fillText(fmtF(maxF*i/4),4,y+4)}
  LX.strokeStyle="#ffb020";LX.lineWidth=2.5;LX.beginPath();liveTr.forEach(([tt,ff],i)=>{const x=40+(LW-40)*(1-(t-tt)/10),y=LH-20-(LH-30)*clamp(ff,0,maxF)/maxF;i?LX.lineTo(x,y):LX.moveTo(x,y)});LX.stroke()}
const liveRec={r:null,lastPeakT:0};
setInterval(()=>{ // RFD auto en direct : détecte un effort
  if(!$("#vLive").classList.contains("on"))return;const f=SIG.cur;
  if(!liveRec.r&&f>3){liveRec.r=recStart();const pre=SIG.buf.slice(-12).map(x=>[x[0],x[1]-SIG.offset]);liveRec.r.unshift(...pre)}
  else if(liveRec.r&&f<1.5){const a=analyzePull(recStop(liveRec.r));liveRec.r=null;if(a.peak>3)$("#lRfd").textContent=Math.round(a.rfd200)+" N/s"}},50);
$("#lReset").onclick=()=>{livePeak=0;$("#lRfd").textContent="—"};$("#lTare").onclick=tare;

/* ============ Séance : configuration ============ */
let SESS_P=null; // protocole modifié pour la séance
let SESS_BASE=null;
let sSide="G";
function selectProto(id){const p=allProtocols().find(x=>x.id===id)||BASE_PROTOCOLS[0];SESS_BASE=p;SESS_P=JSON.parse(JSON.stringify(p));S().lastProto=p.id;save();renderSessionSetup()}
function isModified(){if(!SESS_BASE)return false;return PARAM_DEFS.some(([k])=>+SESS_P[k]!==+SESS_BASE[k])||SESS_P.pattern!==SESS_BASE.pattern||modeOf(SESS_P)!==modeOf(SESS_BASE)}
function protoLine(p){const tot=p.sets*p.reps;return `${p.sets>1?p.sets+" × ":""}${p.reps} × ${p.work} s · repos ${p.rest} s · ${modeOf(p)==="zone"?(p.pattern==="echelle"?`paliers ${ECH_LV.map(f=>Math.round(p.intensity*f)).join("-")} % ±${p.tol}`:`zone ${p.intensity} % ±${p.tol}`):`seuil ${p.intensity} %`} · ${PATTERNS[p.pattern]}`}
function renderSessionSetup(){
  $("#sProtoList").innerHTML=allProtocols().map(p=>`<div class="proto ${SESS_BASE&&p.id===SESS_BASE.id?"sel":""}" data-id="${p.id}"><div><b>${esc(p.name)}</b>${p.base?'<span class="tag base">🔒 base</span>':'<span class="tag">perso</span>'}<div class="small muted">${protoLine(p)}</div></div><span>${SESS_BASE&&p.id===SESS_BASE.id?"✓":""}</span></div>`).join("");
  $$("#sProtoList .proto").forEach(e=>e.onclick=()=>selectProto(e.dataset.id));
  $("#sParams").innerHTML=`<div class="row">${PARAM_DEFS.map(([k,l,mi,ma,st])=>`<div style="min-width:110px"><label>${l}</label><input type="number" data-k="${k}" min="${mi}" max="${ma}" step="${st}" value="${SESS_P[k]}" style="${+SESS_P[k]!==+SESS_BASE[k]?"border-color:var(--ac)":""}"></div>`).join("")}</div>
   <label>Forme de la cible</label><div class="seg" id="sPat">${Object.entries(PATTERNS).map(([k,v])=>`<button data-p="${k}" class="${SESS_P.pattern===k?"on":""}">${v}</button>`).join("")}</div>
   <label>Feedback</label><div class="seg" id="sMode"><button data-md="seuil" class="${modeOf(SESS_P)==="seuil"?"on":""}">Seuil : vert au-dessus, rouge en dessous</button><button data-md="zone" class="${modeOf(SESS_P)==="zone"?"on":""}">Zone ± tolérance</button></div>`;
  $$("#sMode button").forEach(b=>b.onclick=()=>{SESS_P.mode=b.dataset.md;renderSessionSetup()});
  $$("#sTrials button").forEach(b=>{b.classList.toggle("on",+b.dataset.t===(S().trials>1?3:1));b.onclick=()=>{S().trials=+b.dataset.t;save();renderSessionSetup()}});
  $$("#sPostRest button").forEach(b=>{b.classList.toggle("on",+b.dataset.r===S().postRest);b.onclick=()=>{S().postRest=+b.dataset.r;save();renderSessionSetup()}});
  $("#sPostRestN").value=S().postRest;$("#sPostRestN").onchange=e=>{S().postRest=clamp(+e.target.value||120,10,600);save();renderSessionSetup()};
  $("#sCtrl").value=S().ctrl;$("#sCtrl").onchange=e=>{S().ctrl=e.target.value;save()};
  $("#sCtrlDrop").value=S().ctrlDrop;$("#sCtrlDrop").onchange=e=>{S().ctrlDrop=clamp(+e.target.value||15,5,50);save()};
  $("#sCtrlRise").value=S().ctrlRise;$("#sCtrlRise").onchange=e=>{S().ctrlRise=clamp(+e.target.value||10,3,50);save()};
  $$("#sParams input").forEach(i=>i.onchange=()=>{const d=PARAM_DEFS.find(x=>x[0]===i.dataset.k);SESS_P[i.dataset.k]=clamp(+i.value||d[2],d[2],d[3]);renderSessionSetup()});
  $$("#sPat button").forEach(b=>b.onclick=()=>{SESS_P.pattern=b.dataset.p;renderSessionSetup()});
  $("#sModified").textContent=isModified()?"· modifié pour cette séance (le protocole de base n'est pas changé)":"";
  $("#sReset").disabled=!isModified();
  const tot=SESS_P.sets*SESS_P.reps*SESS_P.work+(SESS_P.sets*(SESS_P.reps-1))*SESS_P.rest+(SESS_P.sets-1)*SESS_P.setRest;
  $("#sSummaryTxt").textContent=`${patient()?.name} · ${$("#sZone").value||"zone ?"} ${sSide!=="-"?sSide:""} · ${SESS_P.name}${isModified()?" (modifié)":""} · exercice ≈ ${Math.round(tot/60)} min ${tot%60?Math.round(tot%60)+" s":""}`;
  ["#sPre","#sPost","#sEva"].forEach(q=>{if(!$(q)._o){$(q).addEventListener("change",()=>renderSessionSetup());$(q)._o=1}});
  try{const ct={"0":"pas de contrôle","set":"contrôle après chaque série"}[String(S().ctrl)]||("contrôle toutes les "+S().ctrl+" rép.");$("#sOptsSum").textContent="· "+[($("#sPre").checked?"CMV avant":"")+($("#sPre").checked&&$("#sPost").checked?" et après":$("#sPost").checked?"CMV après":""),(S().trials||1)+" essai"+((S().trials||1)>1?"s":""),ct,($("#sEva").checked?"EVA":"")].filter(Boolean).join(" · ")}catch(e){}
  $$("#sSide button").forEach(b=>b.classList.toggle("on",b.dataset.s===sSide));
  $$("#sView button").forEach(b=>b.classList.toggle("on",b.dataset.m===S().view));
  const last=lastCmv(DB.current,$("#sZone").value,sSide);
  $("#sLastCmv").textContent=last?`Dernière CMV : ${fmtF(last.peak)} ${uF()} le ${fmtDate(last.date)}`:"Pas encore de CMV pour cette zone.";
}
$("#sReset").onclick=()=>{SESS_P=JSON.parse(JSON.stringify(SESS_BASE));renderSessionSetup()};
$("#sSaveAs").onclick=()=>{modal(`<h3>Nouveau protocole perso</h3><label>Nom</label><input id="mName" value="${esc(SESS_P.name)} (perso)"><label>Description</label><input id="mDesc" value="${esc(SESS_P.desc||"")}"><div class="row" style="margin-top:14px"><button onclick="closeModal()">Annuler</button><button class="pri" id="mOk">Enregistrer</button></div>`);
  $("#mOk").onclick=()=>{const p=Object.assign({},SESS_P,{id:uid(),base:false,name:$("#mName").value||"Protocole perso",desc:$("#mDesc").value});DB.protocols.push(p);save();closeModal();selectProto(p.id);toast("Protocole enregistré")}};
$$("#sSide button").forEach(b=>b.onclick=()=>{sSide=b.dataset.s;renderSessionSetup()});
$$("#sView button").forEach(b=>b.onclick=()=>{S().view=b.dataset.m;save();renderSessionSetup()});
$("#sZone").oninput=renderSessionSetup;
function applyPatientSetup(){const pt=patient();const L=pt&&pt.lastSetup;$("#sResume").textContent="";if(!L)return;
  const pr=allProtocols().find(x=>x.id===L.protoId);if(!pr)return;
  $("#sZone").value=L.zone||"";sSide=L.side||"G";SESS_BASE=pr;SESS_P=Object.assign(JSON.parse(JSON.stringify(pr)),L.params||{});if(L.view){S().view=L.view}
  renderSessionSetup();$("#sResume").textContent=`↺ Réglages repris de la séance du ${fmtDate(L.date)} (${pr.name}, seuil final ${SESS_P.intensity} %).`}
function cmvKey(pid,zone,side){return pid+"|"+(zone||"").trim().toLowerCase()+"|"+side}
function lastCmv(pid,zone,side){const ss=DB.sessions.filter(s=>s.pid===pid&&cmvKey(pid,s.zone,s.side)===cmvKey(pid,zone,side));
  for(let i=ss.length-1;i>=0;i--){const s=ss[i];if(s.refOverride)return{peak:s.refOverride,date:s.date};const c=s.pre||s.post;if(c&&c.best)return{peak:c.best.peak,date:s.date}}return null}
function currentRef(){const z=$("#sZone").value;const l=lastCmv(DB.current,z,sSide);return l?l.peak:null}

/* ============ Séance : déroulé ============ */
$("#sStart").onclick=startSession;
async function startSession(){
  if(DEV.mode==="off"){toast("Connectez le Progressor (ou activez le mode démo dans les réglages)");return}
  const zone=$("#sZone").value.trim()||"Zone non précisée";
  const p=JSON.parse(JSON.stringify(SESS_P));
  const sess={id:uid(),pid:DB.current,date:Date.now(),zone,side:sSide,protocol:p,protocolBaseId:SESS_BASE.id,modified:isModified(),pre:null,post:null,reps:[],eva:{},notes:"",complete:false};
  const last=lastCmv(DB.current,zone,sSide);
  {const pt0=patient();pt0.lastSetup={sid:sess.id,date:Date.now(),zone,side:sSide,protoId:SESS_BASE.id,params:JSON.parse(JSON.stringify(SESS_P)),view:S().view};save()}
  RUN.view=S().view;RUN.ref=0;RUN.tol=p.tol;RUN.intensity=p.intensity;RUN.target=null;RUN.demoMax=36;RUN.demoFatigue=1;
  RUN.fbMode=modeOf(p);RUN.proto={...p};RUN.sess=sess;
  openRunner([["big","🔢 Chiffre + jauge"],["simple","▬ Barre simple"],["curve","📈 Courbe"],["gauge","▮ Jauge"],["balloon","🎈 Ballon"],["river","🛶 Rivière"],["wall","🧱 Mur"],["garden","🌱 Jardin"],["car","🚗 Voiture"],["stab","📏 Zone qui rétrécit"],["sense","🙈 Sens de la force"]]);warnShort();
  try{
    if($("#sEva").checked)sess.eva.pre=await askEva("Douleur AVANT l'exercice");
    if($("#sPre").checked){sess.pre=await runCMV("CMV de départ",last?last.peak:0,last?"Dernière":"",{gate:true});persistSess(sess)}
    let ref=sess.pre?.best?.peak||last?.peak;
    if(!ref){const v=await waitChoice(`<b>Pas de CMV de référence.</b><br>Il faut une CMV pour calculer l'intensité.<br><br><button class="pri" onclick="RUN.choice('cmv')">Faire la CMV maintenant</button>`);sess.pre=await runCMV("CMV de départ",0,"",{gate:true});ref=sess.pre.best.peak}
    if(!sess.pre)sess.refFromLast=true;
    sess.ref=ref;RUN.ref=ref;
    await runExercise(p,ref,sess);
    if($("#sPost").checked){RUN.demoFatigue=0.88;sess.post=await runCMV("CMV de fin",sess.pre?.best?.peak||ref,sess.pre?"Départ":"Réf.",{gate:true,single:true});persistSess(sess)}
    if($("#sEva").checked)sess.eva.post=await askEva("Douleur APRÈS l'exercice");
    sess.complete=true;
  }catch(e){if(!(e instanceof Abort)){console.error(e);log("Erreur",e.message)}
    else if(sess.reps.length&&!sess.post&&(DEV.mode==="ble"||DEV.mode==="demo")){ /* séance interrompue : proposer la CMV de fin (03/12) */
      RUN.aborted=false;try{const v=await waitChoice(`<b>Séance interrompue</b><br>Mesurer la CMV de fin maintenant, pour comparer au départ ?<div class="row" style="margin-top:10px"><button class="pri" onclick="RUN.choice('cmv')">📏 Mesurer la CMV de fin</button><button onclick="RUN.choice('no')">Terminer sans</button></div>`);
        if(v==="cmv"){sess.post=await runCMV("CMV de fin",sess.pre?.best?.peak||sess.ref,sess.pre?"Départ":"Réf.",{gate:true,single:true});sess.post.afterStop=true;persistSess(sess)}}catch(e2){}}}
  closeRunner();
  const pt0=patient();if(pt0&&pt0.lastSetup&&pt0.lastSetup.sid===sess.id){pt0.lastSetup.params.intensity=RUN.intensity||p.intensity}
  if(sess.pre||sess.reps.length||sess.post){persistSess(sess);showReport(sess.id)}else{DB.sessions=DB.sessions.filter(x=>x!==sess);save()}
}
async function askEva(title){RUN.forceView="gauge";RUN.label=title;RUN.phase="choice";$("#rTimer").textContent="";
  const v=await waitChoice(`<b>${title}</b> (0 = aucune, 10 = maximale)<div class="seg" style="margin-top:10px">${[...Array(11).keys()].map(i=>`<button onclick="RUN.choice(${i})" style="min-width:42px">${i}</button>`).join("")}</div><button class="ghost sm" style="margin-top:8px" onclick="RUN.choice(null)">Passer</button>`);
  hideSide();RUN.forceView=null;return v}
/* 09/12 : CMV harmonisée (Isofeed et Myofeed, départ, contrôle, fin, après coup) : écran zéro + Tare → « Lancer la mesure » → 3 s de préparation → 4 s de mesure → Refaire / Valider */
const CMV_PREP=3,CMV_DUR=4;
async function runCMV(label,prevPeak,prevLbl,opt){
  opt=opt||{};const st=S();RUN.forceView="cmv";RUN.target=null;RUN.cmvPrev=prevPeak||0;RUN.cmvPrevLbl=prevLbl+" :";RUN.cmvRecord=0;
  const trials=[];let n=opt.single?1:st.trials;
  for(let i=0;i<n;i++){
    hideSide();
    if(!opt.nogate)await zeroGate(label+(n>1||i>0?` · essai ${i+1}`:""),prevPeak);
    await phase("cd",CMV_PREP,{label:`${label} · essai ${i+1}/${n}`,info:"Relâchez… préparez-vous"});
    if(st.autoTare)tare(true);
    say(funL("go","Tirez !"));beep(1046,0.25);showMsg("TIREZ !",900,"#3ddc84");RUN.celebrated=false;RUN.pullPeak=0;
    const pre=SIG.buf.slice(-10).map(x=>[x[0],x[1]-SIG.offset]);const r=recStart();r.push(...pre);
    await phase("pull",opt.nogate?st.trialDur:CMV_DUR,{label:`${label} · essai ${i+1}/${n}`,info:"Contraction maximale !"});
    recStop(r);beep(523,0.3);say("Relâchez");showMsg("Relâchez",900);
    const a=analyzePull(r);a.trace=downsample(r,100);trials.push(a);
    RUN.cmvRecord=Math.max(RUN.cmvRecord,a.peak);
    const cv=trials.length>1?sd(trials.map(x=>x.peak))/mean(trials.map(x=>x.peak))*100:0;
    $("#rSide").innerHTML=cmvTable(trials,cv);$("#rSide").style.display="block";
    if(i===n-1){
      const extra=cv>10?`<p style="color:var(--warn)">⚠ Écart entre essais ${cv.toFixed(0)} % (&gt;10 %) : un essai de plus est conseillé.</p>`:"";
      const ch=await waitChoice(cmvTable(trials,cv)+extra+`<div class="row" style="margin-top:8px"><button onclick="RUN.choice('more')">${opt.single?"↻ Refaire (meilleure gardée)":"+ Essai (meilleur gardé)"}</button><button class="ok" onclick="RUN.choice('ok')">Valider ✓</button></div>`);
      if(ch==="more"){n++;if(!opt.single)await phase("rest",st.trialRest,{skippable:true,label:"Repos",info:"Essai supplémentaire ensuite"});continue}
    } else await phase("rest",st.trialRest,{skippable:true,label:`Repos avant essai ${i+2}`,info:`Meilleur : ${fmtF(RUN.cmvRecord)} ${uF()}`});
  }
  hideSide();RUN.forceView=null;
  const best=trials.reduce((a,b)=>b.peak>a.peak?b:a);
  return{at:Date.now(),trials,best,cv:trials.length>1?sd(trials.map(x=>x.peak))/mean(trials.map(x=>x.peak))*100:0};
}
/* Écran de validation avant une CMV : force en direct en très gros, Tare, puis « Lancer la mesure » */
function zeroThr(prev){return Math.max(1,0.02*(prev||RUN.ref||0))}
async function zeroGate(label,prev,opt){opt=opt||{};showMsg("",0);RUN.forceView="zero";RUN.zeroLbl=label;RUN.zeroThr=zeroThr(prev);RUN.label=label;RUN.info="";
  const pr=waitChoice(`<b>${label}</b><br><span class="small">Patient relâché, même position qu'au départ. La force doit être à zéro.</span><div class="row" style="margin-top:10px"><button class="sm" onclick="tare(true)">Tare (remettre à 0)</button><button class="ok" style="font-size:18px;padding:12px 18px" onclick="RUN.choice('go')">▶ Mesurer la CMV</button>${opt.skip?`<button onclick="RUN.choice('skip')">Passer ce contrôle</button>`:""}</div><div class="small muted" style="margin-top:6px">3 s de préparation, puis 4 s de mesure.</div>`);
  $("#rSide").classList.add("gate");const g=await pr;hideSide();RUN.forceView="cmv";return g}
function drawZero(f){const ok=Math.abs(f)<(RUN.zeroThr||1);CX.textAlign="center";CX.textBaseline="middle";
    const t=fmtF(f)+" "+uF();CX.fillStyle=ok?OKC:"#ffb020";fitText(t,CW*0.9,Math.round(Math.min(CH*0.38,CW*0.22)),800);CX.fillText(t,CW/2,CH*0.34);
  const m=ok?"✓ À zéro : vous pouvez lancer":"Pas à zéro : relâchez ou faites la tare";CX.fillStyle=ok?OKC:"#ffb020";fitText(m,CW*0.9,Math.round(CH*0.05),700);CX.fillText(m,CW/2,CH*0.58)}
function cmvTable(trials,cv){const bi=trials.reduce((bi,t,i)=>t.peak>trials[bi].peak?i:bi,0);
  return `<table><tr><th>Essai</th><th>Pic (${uF()})</th><th>RFD 0-200</th></tr>${trials.map((t,i)=>`<tr style="${i===bi?"color:var(--ok);font-weight:700":""}"><td>${i+1}${i===bi?" ★":""}</td><td>${fmtF(t.peak)}</td><td>${Math.round(t.rfd200)}</td></tr>`).join("")}</table>${trials.length>1?`<div class="small muted">CV ${cv.toFixed(1)} %</div>`:""}`}
async function runExercise(p,ref,sess){
  RUN.forceView=null;RUN.ref=ref;RUN.tol=p.tol;RUN.fbMode=modeOf(p);RUN.pattern=p.pattern;RUN.work=p.work;RUN.proto={...p};RUN.sess=sess;RUN.repFb=null;warnShort();
  setIntensity(p.intensity,true);RUN.adjustable=p.pattern!=="explosif";showAdj();
  RUN.tHist=[];FX.score=0;FX.spawned=0;FX.stars=[];FX.fall=[];RUN.goodT=0;RUN.health=1;RUN.lastBroken=null;RUN.wallDone=false;RUN.gardenDone=false;
  RUN.goalTime=Math.max(10,p.sets*p.reps*Math.max(1,p.work-1)*0.85);
  sess.controls=sess.controls||[];sess.intensityChanges=[];
  const total=p.sets*p.reps,ctrl=S().ctrl;let k=0;
  const word=RUN.fbMode==="zone"?"dans la zone":"au-dessus du seuil";
  const exInfo=()=>p.pattern==="echelle"?`échelle ${ECH_LV.map(f=>Math.round(RUN.intensity*f)).join("-")} % ±${p.tol} % (paliers de ${(p.work/4).toFixed(p.work%4?1:0)} s)`:`${RUN.fbMode==="zone"?"zone":"seuil"} ${RUN.intensity} % = ${fmtF(RUN.ref*RUN.intensity/100)} ${uF()}${RUN.fbMode==="zone"?" ±"+p.tol+" %":""}`;
  RUN.nextIsWork=true;
  if(p.prep>0)await phase("prep",p.prep,{skippable:true,label:"Préparation",info:()=>p.name+" · "+exInfo()});
  outer: for(let s=0;s<p.sets;s++){for(let r=0;r<p.reps;r++){k++;
    say(p.pattern==="explosif"?"Explosez !":funL("go","Tirez"));beep(1046,0.2);
    RUN.intLog=[[0,RUN.intensity]];RUN.repK=k;RUN.repN=total;RUN.setK=s+1;RUN.setN=p.sets;
    const rec=recStart();const st0=[FX.score,FX.spawned||0];
    await phase("work",p.work,{enc:true,label:`Travail ${k}/${total}`,info:()=>(p.sets>1?`Série ${s+1}/${p.sets} · `:"")+exInfo()});
    recStop(rec);beep(523,0.25);
    const lg=RUN.intLog.slice();const tgtAt=tt=>{let I=lg[0][1];for(const e of lg)if(e[0]<=tt)I=e[1];return targetFn({...p,intensity:I})(tt)};
    const a=analyzeRep(rec,tgtAt,RUN.ref,p.tol,p.pattern,p.work,RUN.fbMode);a.set=s+1;a.rep=r+1;a.intensity=RUN.intensity;a.ref=RUN.ref;if(RUN.repFb&&RUN.repFb.key===k+"|"+RUN.repFb.view){try{a.fb={vue:RUN.repFb.view,...RUN.repFb.result().metrics}}catch(e){}}else if(RUN.view==="balloon"&&(FX.spawned||0)>st0[1])a.fb={vue:"ballon",etoiles:FX.score-st0[0],apparues:FX.spawned-st0[1]};a.trace=downsample(rec,20);sess.reps.push(a);persistSess(sess);
    const msg=p.pattern==="explosif"?(a.tReach!=null?`${Math.round(a.tReach*1000)} ms pour ${RUN.intensity} %`:`${RUN.intensity} % non atteint`):`${Math.round(a.inZone)} % ${word}`;
    showMsg(msg,2200,a.inZone>=70||a.tReach!=null?"#3ddc84":"#ffb020");
    const lastRep=r===p.reps-1,lastAll=lastRep&&s===p.sets-1;
    if(lastRep&&window.BFSound)setTimeout(()=>BFSound.cue("serie"),900);
    if(lastAll&&window.BFSound&&BFSound.fun&&BFSound.fun())setTimeout(()=>say(BFSound.line("fin","")),3600);
    RUN.nextIsWork=!lastAll;
    if(lastAll)break outer;
    let restLeft=lastRep?p.setRest:p.rest;
    const due=ctrl==="set"?lastRep:(+ctrl>0&&k%(+ctrl)===0);
    const cm=due?" · CMV de contrôle à la fin du repos":"";
    if(restLeft>0){if(lastRep){say("Repos");await phase("setrest",restLeft,{skippable:true,cmvWarn:due,label:"Repos entre séries",info:`Série ${s+2}/${p.sets} ensuite${cm}`})}
      else{say("Relâchez");await phase("rest",restLeft,{skippable:true,cmvWarn:due,label:"Repos",info:()=>`Prochaine : ${k+1}/${total} · ${exInfo()} · dernière : ${msg}${cm}`})}}
    if(due){const res=await controlCMV(sess,k);if(res==="stop"){RUN.nextIsWork=false;break outer}
      RUN.nextIsWork=true;await phase("prep",5,{skippable:true,label:"Préparation",info:()=>`Prochaine : ${k+1}/${total} · ${exInfo()}`})}
  }}
  RUN.target=null;RUN.adjustable=false;showAdj();
  if($("#sPost").checked){say("Repos");await phase("rest",S().postRest||120,{skippable:true,cmvWarn:true,label:"Pause avant la CMV de fin",info:"Capteur connecté · restez en place, même position · comparaison avec la CMV de départ ensuite"})}
}
async function controlCMV(sess,k){
  const st=S(),refPk=sess.pre?.best?.peak||RUN.ref,keep=RUN.forceView,adj=RUN.adjustable;
  RUN.adjustable=false;showAdj();let a=null;
  for(;;){if(await zeroGate(`CMV de contrôle · après la répétition ${k}`,refPk,{skip:!a})==="skip"){RUN.forceView=keep;RUN.adjustable=adj;showAdj();return "skip"}
  RUN.forceView="cmv";RUN.cmvRecord=a?a.peak:0;RUN.cmvPrev=refPk;RUN.cmvPrevLbl="Départ :";
  await phase("cd",CMV_PREP,{label:"CMV de contrôle",info:`après le repos qui suit la répétition ${k} · relâchez`});
  if(st.autoTare)tare(true);
  say(funL("go","Contrôle, tirez fort !"));beep(1046,0.25);showMsg("TIREZ !",900,"#3ddc84");RUN.celebrated=true;RUN.pullPeak=0;
  const pre=SIG.buf.slice(-10).map(x=>[x[0],x[1]-SIG.offset]);const r=recStart();r.push(...pre);
  await phase("pull",CMV_DUR,{label:"CMV de contrôle",info:"Contraction maximale !"});
  recStop(r);beep(523,0.3);say("Relâchez");
  const a1=analyzePull(r);if(!a||a1.peak>a.peak)a=a1;
  const rc=await waitChoice(`<b>CMV de contrôle</b><br>Cet essai : ${fmtF(a1.peak)} ${uF()} · meilleur : <b>${fmtF(a.peak)} ${uF()}</b> (départ ${fmtF(refPk)} ${uF()})<div class="row" style="margin-top:10px"><button onclick="RUN.choice('more')">↻ Refaire (meilleure gardée)</button><button class="ok" onclick="RUN.choice('ok')">Valider ✓</button></div>`);hideSide();if(rc!=="more")break}
  const d=pct(a.peak,refPk);
  const c={afterRep:k,peak:a.peak,rfd200:a.rfd200,delta:d,decision:"continuer",at:Date.now()};sess.controls.push(c);persistSess(sess);
  let res="continue";
  if(d<=-st.ctrlDrop){
    const ch=await waitChoice(`<b style="color:var(--bad);font-size:18px">Baisse de ${Math.abs(d).toFixed(0)} %</b><br>${fmtF(a.peak)} contre ${fmtF(refPk)} ${uF()} au départ : fatigue au-delà du seuil d'alerte (${st.ctrlDrop} %).<div class="row" style="margin-top:10px"><button onclick="RUN.choice('go')">Continuer</button><button onclick="RUN.choice('light')">Alléger (−10 %)</button><button class="bad" onclick="RUN.choice('stop')">Arrêter l'exercice</button></div>`);
    hideSide();if(ch==="light"){RUN.adjustable=true;setIntensity(RUN.intensity-10);c.decision="allégé −10 %"}else if(ch==="stop"){c.decision="arrêt";res="stop"}
  }else if(d>=st.ctrlRise){
    const ch=await waitChoice(`<b style="color:var(--ok);font-size:18px">Hausse de ${d.toFixed(0)} %</b><br>${fmtF(a.peak)} contre ${fmtF(refPk)} ${uF()} au départ : l'inhibition se lève ?<br>Avec la nouvelle référence, le seuil ${RUN.intensity} % passe de ${fmtF(RUN.ref*RUN.intensity/100)} à ${fmtF(a.peak*RUN.intensity/100)} ${uF()}.<div class="row" style="margin-top:10px"><button onclick="RUN.choice('keep')">Garder la référence</button><button class="ok" onclick="RUN.choice('new')">Nouvelle référence</button></div>`);
    hideSide();if(ch==="new"){RUN.ref=a.peak;sess.ref=a.peak;sess.refOverride=a.peak;c.decision="nouvelle réf."}
  }else showMsg(`Contrôle : ${d>0?"+":""}${d.toFixed(0)} %`,2400,"#fff");
  RUN.forceView=keep;RUN.adjustable=adj;showAdj();return res;
}
function downsample(s,hz){if(!s.length)return[];const t0=s[0][0],out=[];let next=0;for(const [t,f] of s){if(t-t0>=next){out.push([+(t-t0).toFixed(3),+f.toFixed(2)]);next+=1/hz}}return out}

/* ============ Bilan ============ */
function svgLines(series,{w=640,h=220,xl="s",yl=uF(),yMax=null}={}){
  const all=series.flatMap(s=>s.pts);if(!all.length)return"";
  const xm=Math.max(...all.map(p=>p[0]))||1,ym=yMax||Math.max(...all.map(p=>p[1]))*1.1||1;const L=44,B=h-24,T=10,R=w-10;
  const X=x=>L+(R-L)*x/xm,Y=y=>B-(B-T)*clamp(y,0,ym)/ym;
  let g="";for(let i=0;i<=4;i++){const y=B-(B-T)*i/4;g+=`<line x1="${L}" x2="${R}" y1="${y}" y2="${y}" stroke="#8884" /><text x="4" y="${y+4}" font-size="11" fill="#888">${(ym*i/4).toFixed(ym<20?1:0)}</text>`}
  g+=`<text x="${R}" y="${h-6}" font-size="11" fill="#888" text-anchor="end">${xl==="s"?xm.toFixed(1)+" s":xl}</text><text x="${L}" y="${h-6}" font-size="11" fill="#888">0</text><text x="${L}" y="${T+10}" font-size="11" fill="#888">${yl}</text>`;
  series.forEach(s=>{g+=`<polyline fill="none" stroke="${s.c}" stroke-width="${s.wd||2}" ${s.dash?'stroke-dasharray="6 4"':""} points="${s.pts.map(p=>X(p[0]).toFixed(1)+","+Y(p[1]).toFixed(1)).join(" ")}"/>`;
    if(s.dots)s.pts.forEach(p=>g+=`<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="4" fill="${s.c}"/>`)});
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px">${g}</svg><div class="small">${series.map(s=>`<span style="color:${s.c}">━ ${esc(s.n)}</span>`).join(" &nbsp; ")}</div>`}
function svgBars(vals,{w=640,h=180,yMax=100,col="#3ddc84",labels=[]}={}){if(!vals.length)return"";const L=34,B=h-22,T=8,R=w-6,bw=(R-L)/vals.length;
  let g="";for(let i=0;i<=4;i++){const y=B-(B-T)*i/4;g+=`<line x1="${L}" x2="${R}" y1="${y}" y2="${y}" stroke="#8884"/><text x="2" y="${y+4}" font-size="11" fill="#888">${Math.round(yMax*i/4)}</text>`}
  vals.forEach((v,i)=>{const hh=(B-T)*clamp(v,0,yMax)/yMax;g+=`<rect x="${L+i*bw+bw*0.15}" y="${B-hh}" width="${bw*0.7}" height="${hh}" rx="3" fill="${typeof col==="function"?col(v):col}"/><text x="${L+i*bw+bw/2}" y="${h-6}" font-size="11" fill="#888" text-anchor="middle">${labels[i]??i+1}</text>`});
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px">${g}</svg>`}
function dCls(d){return d<0?"delta-neg":"delta-pos"}
/* CMV au fil de la séance (03/12) : un point par prise (départ, contrôles, fin), verdict départ → dernière prise : monte > +5 %, baisse (fatigue) < −10 %, sinon stable */
function cmvEvoHTML(P,unit,fmt){ P=(P||[]).filter(p=>p&&p.v>0); if(P.length<2) return "";
  const b=P[0].v, pc=p=>(p.v/b-1)*100, last=P[P.length-1], d=pc(last), col=x=>x>5?"#22c55e":x<-10?"#f43f5e":"#94a3b8";
  const vd=d>5?["↗","Monte"]:d<-10?["↘","Baisse (fatigue)"]:["→","Stable"];
  const W=560,H=150,L=50,R=W-50,T=16,B=92,vs=P.map(p=>p.v),mx=Math.max(...vs)*1.05,mn=Math.min(...vs)*0.95,y=v=>(B-(v-mn)/Math.max(1e-9,mx-mn)*(B-T)).toFixed(1),x=i=>(L+i*(R-L)/(P.length-1)).toFixed(1);
  let s=`<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;display:block;margin:6px 0"><line x1="${L-30}" x2="${R+30}" y1="${y(b)}" y2="${y(b)}" stroke="#8c9bbd" stroke-dasharray="4 4"/><text x="${R+30}" y="${y(b)-5}" text-anchor="end" font-size="11" fill="#8c9bbd">niveau du départ</text><polyline fill="none" stroke="${col(d)}" stroke-width="2.5" points="${P.map((p,i)=>x(i)+","+y(p.v)).join(" ")}"/>`;
  P.forEach((p,i)=>{const q=pc(p); s+=`<circle cx="${x(i)}" cy="${y(p.v)}" r="5" fill="${i?col(q):"#e8eefc"}"/><text x="${x(i)}" y="${B+24}" text-anchor="middle" font-size="12" fill="#c7d2e6">${esc(p.l)}</text><text x="${x(i)}" y="${B+41}" text-anchor="middle" font-size="12" font-weight="700" fill="${i?col(q):"#c7d2e6"}">${fmt(p.v)}${i?" · "+(q>0?"+":"")+q.toFixed(0)+" %":" "+unit}</text>`});
  const tr=P.filter(p=>p.t&&p.t.length>1).map(p=>p.l+" "+p.t.map(fmt).join(" / ")).join(" · ");
  return `<div class="card cmvevo"><h3>CMV au fil de la séance</h3><div style="display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;font-weight:700;background:${col(d)}26;color:${col(d)}">${vd[0]} ${vd[1]} : ${(d>0?"+":"")+d.toFixed(0)} % entre ${esc(P[0].l.toLowerCase())} et ${esc(last.l.toLowerCase())}</div>${s}<div class="small muted">Meilleur essai de chaque prise, en ${unit}${tr?". Essais : "+tr:""}. Monte au-delà de +5 %, baisse (fatigue) sous −10 %.</div></div>`; }
/* CMV de fin mesurée après coup depuis l'historique, le jour même (03/12) : les essais s'ajoutent, la meilleure est gardée */
function sameDay(t){const a=new Date(t),b=new Date();return a.toDateString()===b.toDateString()}
async function lateCmv(id){const s=DB.sessions.find(x=>x.id===id);if(!s)return;if(!(DEV.mode==="ble"||DEV.mode==="demo")){toast("Connectez le Tindeq d'abord");return}
  openRunner([]);try{const r=await runCMV("CMV de fin (après coup)",s.pre?.best?.peak||s.ref,s.pre?"Départ":"Réf.",{gate:true,single:true});
    const lg=((s.post&&s.post.lateLog)||[]).concat([{at:Date.now(),peak:r.best.peak}]);if(s.post&&s.post.trials){const tr=s.post.trials.concat(r.trials);const best=tr.reduce((m,x)=>x.peak>m.peak?x:m,tr[0]);s.post={...s.post,trials:tr,best,late:true,lateLog:lg}}else s.post={...r,late:true,lateLog:lg,lateOnly:true};persistSess(s)}catch(e){if(!(e instanceof Abort))console.error(e)}
  closeRunner();showReport(id)}
function showReport(id){const s=DB.sessions.find(x=>x.id===id);if(!s)return;const pt=DB.patients.find(p=>p.id===s.pid)||{name:"?"};const p=s.protocol;
  const pre=s.pre?.best,post=s.post?.best;
  const row=(lbl,a,b,f,mode)=>`<tr><td>${lbl}</td><td>${a!=null?f(a):"—"}</td><td>${b!=null?f(b):"—"}</td><td>${a!=null&&b!=null&&a?(mode==="pts"?`${b-a>0?"+":""}${(b-a).toFixed(1)} pt`:`<span class="${dCls(mode==="inv"?a-b:b-a)}">${pct(b,a)>0?"+":""}${pct(b,a).toFixed(1)} %</span>`):"—"}</td></tr>`;
  const bw=+pt.weight;
  let h=`<div class="card"><div class="row" style="align-items:center"><div style="flex:3"><h2 style="margin:0">Bilan de séance</h2><div class="muted">${esc(pt.name)} · ${fmtDT(s.date)}</div></div>
    <div class="noprint" style="text-align:right;flex:2"><button class="sm" onclick="window.print()">🖨 Imprimer / PDF</button> <button class="sm" onclick="exportSessCsv('${s.id}')">⬇ CSV</button> <button class="sm bad" onclick="delSession('${s.id}')">Supprimer</button></div></div>
    <div class="kpi" style="margin-top:12px"><div><span class="muted small">Zone</span><b>${esc(s.zone)} ${s.side!=="-"?s.side:""}</b></div><div><span class="muted small">Protocole</span><b style="font-size:16px">${esc(p.name)}${s.modified?' <span class="tag">modifié</span>':""}</b><span class="small muted">${protoLine(p)}</span></div>
    <div><span class="muted small">Référence (100 %)</span><b>${s.ref?fmtF(s.ref)+" "+uF():"—"}</b><span class="small muted">${s.controls?.some(c=>c.decision==="nouvelle réf.")?"nouvelle référence prise en cours de séance":s.refFromLast?"dernière CMV enregistrée":"CMV de départ du jour"}</span></div>${s.complete?"":'<div><span class="muted small">Statut</span><b style="color:var(--warn)">Interrompue</b></div>'}${s.interruptions?`<div><span class="muted small">Coupures Bluetooth</span><b style="color:var(--ac)">${s.interruptions}</b></div>`:""}</div></div>`;
  {const P=[pre?{l:"Départ",v:pre.peak,t:(s.pre.trials||[]).map(t=>t.peak)}:s.ref?{l:"Référence",v:s.ref}:null].concat((s.controls||[]).map(c=>({l:"Après rép. "+c.afterRep,v:c.peak}))).concat(post?[{l:"Fin",v:post.peak,t:(s.post.trials||[]).map(t=>t.peak)}]:[]);h+=cmvEvoHTML(P,uF(),v=>fmtF(v));if(sameDay(s.date)&&(pre||s.ref))h+=`<div class="card"><button class="pri" onclick="lateCmv('${s.id}')">📏 ${post?"Remesurer":"Mesurer"} la CMV de fin maintenant</button><div class="small muted">Le jour même seulement : si la CMV de fin a été faite trop vite ou oubliée. Les essais s'ajoutent, la meilleure est gardée.${post&&s.post.late?" (déjà remesurée après coup)":""}</div></div>`}
  if(pre||post){h+=`<div class="card"><h3>CMV de départ / de fin</h3><table><tr><th></th><th>Départ</th><th>Fin</th><th>Écart</th></tr>
    ${row("Pic ("+uF()+")",pre?.peak,post?.peak,v=>fmtF(v))}
    ${bw?row("Pic (% poids corporel)",pre?.peak,post?.peak,v=>(v/bw*100).toFixed(0)+" %"):""}
    ${row("RFD 0–100 ms (N/s)",pre?.rfd100,post?.rfd100,v=>Math.round(v))}
    ${row("RFD 0–200 ms (N/s)",pre?.rfd200,post?.rfd200,v=>Math.round(v))}
    ${row("RFD 20–80 % (N/s)",pre?.rfd2080,post?.rfd2080,v=>Math.round(v))}
    ${row("Temps au pic (s)",pre?.ttp,post?.ttp,v=>v.toFixed(2),"inv")}
    ${(s.pre?.trials?.length>1||s.post?.trials?.length>1)?row("CV entre essais",s.pre?.cv,s.post?.cv,v=>v.toFixed(1)+" %","pts"):""}</table>
    ${pre&&post?`<p>${interpretFatigue(pct(post.peak,pre.peak))}</p>`:""}
    ${svgLines([pre&&{n:"Meilleur essai pré",c:"#4aa8ff",pts:pre.trace.map(q=>[q[0],q[1]*(uF()==="N"?G:1)])},post&&{n:"Meilleur essai post",c:"#ff5a5f",pts:post.trace.map(q=>[q[0],q[1]*(uF()==="N"?G:1)])}].filter(Boolean))}
    <div class="small muted" style="margin-top:6px">Essais pré : ${s.pre?s.pre.trials.map(t=>fmtF(t.peak)).join(" / "):"—"} · post : ${s.post?s.post.trials.map(t=>fmtF(t.peak)).join(" / "):"—"} ${uF()}</div></div>`}
  if(s.controls&&s.controls.length){
    h+=`<details class="card"><summary><b>Détail des CMV de contrôle</b> (décisions)</summary><table><tr><th>Contrôle</th><th>Après rép.</th><th>Pic (${uF()})</th><th>vs départ</th><th>Décision</th></tr>${s.controls.map((c,i)=>`<tr><td>C${i+1}</td><td>${c.afterRep}</td><td>${fmtF(c.peak)}</td><td class="${dCls(c.delta)}">${c.delta>0?"+":""}${c.delta.toFixed(1)} %</td><td>${esc(c.decision)}</td></tr>`).join("")}</table>
    <p class="small muted">Une hausse évoque la levée d'inhibition (AMI), une baisse la fatigue. Les deux peuvent coexister et se compenser.</p></details>`}
  if(pre&&post&&post.peak>pre.peak*1.05)h+=`<div class="card noprint">${s.refOverride?`✓ Référence pour la prochaine séance : <b>${fmtF(s.refOverride)} ${uF()}</b>`:`La CMV de fin dépasse celle de départ de ${pct(post.peak,pre.peak).toFixed(0)} %. <button class="ok sm" onclick="setRefPost('${s.id}')">Prendre ${fmtF(post.peak)} ${uF()} comme référence</button>`}</div>`;
  if(s.intensityChanges&&s.intensityChanges.length)h+=`<div class="card small">Seuil ajusté en cours de séance : ${s.protocol.intensity} % → ${s.intensityChanges.join(" → ")} %</div>`;
  if(s.eva&&(s.eva.pre!=null||s.eva.post!=null)){h+=`<div class="card"><h3>Douleur (EVA)</h3><div class="kpi"><div><span class="muted small">Avant</span><b>${s.eva.pre??"—"}/10</b></div><div><span class="muted small">Après</span><b>${s.eva.post??"—"}/10</b></div><div><span class="muted small">Écart</span><b class="${s.eva.pre!=null&&s.eva.post!=null?(s.eva.post<=s.eva.pre?"delta-pos":"delta-neg"):""}">${s.eva.pre!=null&&s.eva.post!=null?(s.eva.post-s.eva.pre>0?"+":"")+(s.eva.post-s.eva.pre):"—"}</b></div></div></div>`}
  if(s.reps.length){const ex=p.pattern==="explosif";
    h+=`<div class="card"><h3>Exercice : ${s.reps.length} répétition(s)</h3><div class="kpi">
      <div><span class="muted small">Force moyenne</span><b>${Math.round(mean(s.reps.map(r=>r.meanPct||r.peakPct||0)))} % CMV</b></div>
      ${ex?`<div><span class="muted small">Temps moyen pour ${p.intensity} %</span><b>${(()=>{const v=s.reps.filter(r=>r.tReach!=null).map(r=>r.tReach);return v.length?Math.round(mean(v)*1000)+" ms":"—"})()}</b></div>`:`<div><span class="muted small">${modeOf(p)==="zone"?"Temps dans la zone":"Temps au-dessus du seuil"}</span><b>${Math.round(mean(s.reps.map(r=>r.inZone)))} %</b></div><div><span class="muted small">Variabilité (CV moyen)</span><b>${mean(s.reps.map(r=>r.cv)).toFixed(1)} %</b></div>`}
      ${!ex&&s.reps.length>1?`<div><span class="muted small">Dernière vs première</span><b class="${dCls(s.reps.at(-1).mean-s.reps[0].mean)}">${pct(s.reps.at(-1).mean,s.reps[0].mean).toFixed(0)} %</b></div>`:""}</div>
      <p class="small muted" style="margin:10px 0 2px">${ex?"Pic de chaque répétition (% CMV)":(modeOf(p)==="zone"?"Temps dans la zone":"Temps au-dessus du seuil")+" par répétition (%)"}</p>
      ${svgBars(s.reps.map(r=>ex?r.peakPct:r.inZone),{yMax:ex?Math.max(100,...s.reps.map(r=>r.peakPct)):100,col:v=>ex?"#4aa8ff":v>=70?"#3ddc84":v>=40?"#ffb020":"#ff5a5f"})}
      <table style="margin-top:8px"><tr><th>Rép.</th><th>Seuil</th><th>Moy. (${uF()})</th><th>% CMV</th><th>Pic</th>${ex?"<th>Délai</th>":`<th>${modeOf(p)==="zone"?"Zone":"Au-dessus"}</th><th>CV</th>`}</tr>
      ${s.reps.map((r,i)=>`<tr><td>${p.sets>1?r.set+"·"+r.rep:i+1}</td><td>${r.intensity??p.intensity} %</td><td>${fmtF(r.mean)}</td><td>${Math.round(r.meanPct)}</td><td>${fmtF(r.peak)}</td>${ex?`<td>${r.tReach!=null?Math.round(r.tReach*1000)+" ms":"—"}</td>`:`<td>${Math.round(r.inZone)} %</td><td>${r.cv.toFixed(1)} %</td>`}</tr>`+(r.fb&&r.fb.vue==="ballon"?`<tr class="small muted"><td></td><td colspan="7">🎈 ★ ${r.fb.etoiles} attrapées / ${r.fb.apparues}</td></tr>`:"")+(r.steps?`<tr class="small muted"><td></td><td colspan="7">Paliers : ${r.steps.map(q=>q.cible+" % → moy. "+Math.round(q.moy)+" % ("+q.inZone+" % dans la zone)").join(" · ")}</td></tr>`:"")).join("")}</table>${s.reps.some(r=>r.steps)?(()=>{const n=s.reps.filter(r=>r.steps);return `<p class="small">Moyenne par palier : ${n[0].steps.map((q,k)=>q.cible+" % : <b>"+Math.round(mean(n.map(r=>r.steps[k].inZone)))+" %</b> dans la zone").join(" · ")}</p>`})():""}</div>`}
  h+=`<div class="card"><h3>Notes</h3><textarea id="rNotes" rows="3" placeholder="Remarques cliniques…">${esc(s.notes)}</textarea></div>
     <div class="noprint" style="text-align:center"><button onclick="go('vHistory')">← Historique</button> <button class="pri" onclick="go('vSession')">Nouvelle séance</button></div>`;
  $("#vReport").innerHTML=h;$("#rNotes").onchange=e=>{s.notes=e.target.value;save()};go("vReport");}
function setRefPost(id){const s=DB.sessions.find(x=>x.id===id);if(!s||!s.post)return;s.refOverride=s.post.best.peak;save();showReport(id);toast("Nouvelle référence enregistrée")}
function persistSess(sess){if(!sess.appv)sess.appv=APPV;if(!DB.sessions.includes(sess))DB.sessions.push(sess);save()}
function interpretFatigue(d){const a=Math.abs(d).toFixed(1);if(d<=-15)return `<b class="delta-neg">Baisse de ${a} %</b> de la CMV après l'exercice : fatigue neuromusculaire nette. Si ce n'est pas l'objectif, réduisez le volume ou l'intensité.`;
  if(d<=-5)return `<b class="delta-neg">Baisse de ${a} %</b> : fatigue modérée, cohérente avec une charge de travail réelle.`;
  if(d<5)return `<b>CMV stable (${d>0?"+":""}${d.toFixed(1)} %)</b> : pas de fatigue mesurable. La charge était peut-être légère, ou l'effet antalgique a compensé.`;
  return `<b class="delta-pos">Hausse de ${a} %</b> après l'exercice : effet de potentialisation ou d'inhibition douloureuse levée, ou CMV pré sous-maximale.`}
function delSession(id){if(!confirm("Supprimer cette séance ?"))return;DB.sessions=DB.sessions.filter(s=>s.id!==id);save();go("vHistory")}
function sessCsvRows(s){const pt=DB.patients.find(p=>p.id===s.pid)||{};const pre=s.pre?.best,post=s.post?.best;
  return [new Date(s.date).toISOString(),pt.name,s.zone,s.side,s.protocol.name,s.modified?"oui":"non",s.protocol.reps*s.protocol.sets,s.protocol.work,s.protocol.rest,s.protocol.intensity,s.ref?.toFixed(2),pre?.peak?.toFixed(2),post?.peak?.toFixed(2),pre&&post?pct(post.peak,pre.peak).toFixed(1):"",pre?.rfd200?.toFixed(0),post?.rfd200?.toFixed(0),s.reps.length?mean(s.reps.map(r=>r.inZone)).toFixed(1):"",s.reps.length?mean(s.reps.map(r=>r.meanPct)).toFixed(1):"",s.eva?.pre??"",s.eva?.post??"",(s.notes||"").replace(/[;\n]/g," ")].map(v=>v??"").join(";")}
const CSV_HEAD="date;patient;zone;cote;protocole;modifie;repetitions;travail_s;repos_s;intensite_pct;ref_kg;cmv_pre_kg;cmv_post_kg;ecart_pct;rfd200_pre_Ns;rfd200_post_Ns;zone_moy_pct;force_moy_pctcmv;eva_pre;eva_post;notes";
function exportSessCsv(id){const s=DB.sessions.find(x=>x.id===id);let t=CSV_HEAD+"\n"+sessCsvRows(s)+"\n\nrep;serie;moyenne_kg;pct_cmv;pic_kg;zone_pct;cv_pct;delai_s\n"+s.reps.map((r,i)=>[i+1,r.set,r.mean.toFixed(2),r.meanPct.toFixed(1),r.peak.toFixed(2),r.inZone.toFixed(1),r.cv.toFixed(1),r.tReach??""].join(";")).join("\n");
  download(`isofeed_${(DB.patients.find(p=>p.id===s.pid)||{}).name||"seance"}_${new Date(s.date).toISOString().slice(0,10)}.csv`,"﻿"+t,"text/csv")}

/* ============ Historique ============ */
function cmvTodayIso(){const rows=[],td=new Date().toDateString();
  DB.sessions.filter(s=>s.pid===DB.current&&new Date(s.date).toDateString()===td).forEach(s=>{const base=s.pre?.best?.peak||s.ref,q=esc(s.zone||"")+(s.side&&s.side!=="-"?" "+s.side:""),pc=v=>base?(v/base-1)*100:null,f=v=>fmtF(v);
    if(s.pre)rows.push({at:s.pre.at||s.date,approx:!s.pre.at,prise:"Départ"+(s.pre.trials&&s.pre.trials.length>1?" ("+s.pre.trials.length+" essais)":""),quoi:q,val:f(s.pre.best.peak),pct:null});
    (s.controls||[]).forEach(c=>rows.push({at:c.at||s.date,approx:!c.at,prise:"Contrôle après rép. "+c.afterRep,quoi:q,val:f(c.peak),pct:pc(c.peak)}));
    if(s.post&&!s.post.lateOnly){const p0=s.post.lateLog?s.post.trials.filter((t,i)=>i<s.post.trials.length-s.post.lateLog.length):s.post.trials;const pk=p0&&p0.length?Math.max(...p0.map(t=>t.peak)):s.post.best.peak;rows.push({at:s.post.at||s.date,approx:!s.post.at,prise:"Fin"+(s.post.afterStop?" (après arrêt)":""),quoi:q,val:f(pk),pct:pc(pk)})}
    (s.post&&s.post.lateLog||[]).forEach(l=>rows.push({at:l.at,prise:"Fin remesurée après coup",quoi:q,val:f(l.peak),pct:pc(l.peak)}))});
  return BFUI.cmvDayHTML(rows,uF())}
async function eraseHistory(){const pt=patient(),nP=DB.sessions.filter(s=>s.pid===DB.current).length+DB.evals.filter(e=>e.pid===DB.current).length,nA=DB.sessions.length+DB.evals.length;
  const r=await BFUI.erase({patient:pt?esc(pt.name):"",nPatient:nP,nAll:nA,canExport:true});if(!r)return;
  if(r.exp){try{await backupNow()}catch(e){}}
  if(r.scope==="patient"){DB.sessions=DB.sessions.filter(s=>s.pid!==DB.current);DB.evals=DB.evals.filter(e=>e.pid!==DB.current);DB.games=DB.games.filter(g=>g.pid!==DB.current)}else{DB.sessions=[];DB.evals=[];DB.games=[]}
  save();toast("Historique effacé");renderHistory()}
function renderHistory(){try{$("#hToday").innerHTML=cmvTodayIso()}catch(e){}const ss=DB.sessions.filter(s=>s.pid===DB.current);
  const zones=[...new Set(ss.map(s=>s.zone))];const cur=$("#hZone").value;
  $("#hZone").innerHTML=zones.length?zones.map(z=>`<option ${z===cur?"selected":""}>${esc(z)}</option>`).join(""):"<option>—</option>";
  const z=$("#hZone").value;const zs=ss.filter(s=>s.zone===z);
  const ser=[];[["G","#4aa8ff","Gauche"],["D","#ffb020","Droite"],["-","#3ddc84","—"]].forEach(([sd,c,n])=>{const pts=zs.filter(s=>s.side===sd&&(s.pre||s.post));if(!pts.length)return;
    ser.push({n:n+" (CMV pré)",c,dots:true,pts:pts.map((s,i)=>[i,(s.pre||s.post).best.peak*(uF()==="N"?G:1)])})});
  $("#hChart").innerHTML=ser.length?svgLines(ser.map(s=>({...s,pts:s.pts.length===1?[[0,s.pts[0][1]],[1,s.pts[0][1]]]:s.pts})),{xl:"séances",yl:uF()}):`<p class="muted">Pas encore de mesure pour ce patient.</p>`;
  const lg=lastCmv(DB.current,z,"G"),ld=lastCmv(DB.current,z,"D");
  $("#hLsi").innerHTML=lg&&ld?`Dernières CMV : G ${fmtF(lg.peak)} · D ${fmtF(ld.peak)} ${uF()} → <b>asymétrie ${(Math.abs(lg.peak-ld.peak)/Math.max(lg.peak,ld.peak)*100).toFixed(0)} %</b> (côté faible = ${(Math.min(lg.peak,ld.peak)/Math.max(lg.peak,ld.peak)*100).toFixed(0)} % du côté fort)`:"";
  $("#hList").innerHTML=ss.length?`<table><tr><th>Date</th><th>Zone</th><th>Protocole</th><th>CMV pré</th><th>Post</th><th>Écart</th><th>Zone</th></tr>${ss.slice().reverse().map(s=>{const a=s.pre?.best?.peak,b=s.post?.best?.peak;return `<tr style="cursor:pointer" onclick="showReport('${s.id}')"><td>${fmtDT(s.date)}</td><td>${esc(s.zone)} ${s.side!=="-"?s.side:""}</td><td>${esc(s.protocol.name)}${s.modified?"*":""}</td><td>${a?fmtF(a):"—"}</td><td>${b?fmtF(b):"—"}</td><td>${a&&b?`<span class="${dCls(b-a)}">${pct(b,a).toFixed(0)} %</span>`:"—"}</td><td>${s.reps.length&&s.protocol.pattern!=="explosif"?Math.round(mean(s.reps.map(r=>r.inZone)))+" %":"—"}</td></tr>`}).join("")}</table><p class="small muted">* protocole modifié pour la séance. Touchez une ligne pour ouvrir le bilan.</p>`:`<p class="muted">Aucune séance.</p>`}
$("#hZone").onchange=renderHistory;

/* ============ Protocoles ============ */
function renderProtocols(){$("#pList").innerHTML=allProtocols().map(p=>`<div class="proto"><div><b>${esc(p.name)}</b>${p.base?'<span class="tag base">🔒 base</span>':'<span class="tag">perso</span>'}<div class="small muted">${esc(p.desc||"")}</div><div class="small">${protoLine(p)}</div></div>
  <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><button class="sm" onclick="dupProto('${p.id}')">Dupliquer</button>${p.base?"":`<button class="sm" onclick="editProto('${p.id}')">Modifier</button><button class="sm bad" onclick="delProto('${p.id}')">✕</button>`}</div></div>`).join("")}
function dupProto(id){const p=allProtocols().find(x=>x.id===id);const n=Object.assign({},p,{id:uid(),base:false,name:p.name+" (copie)"});DB.protocols.push(n);save();editProto(n.id)}
function delProto(id){if(!confirm("Supprimer ce protocole perso ?"))return;DB.protocols=DB.protocols.filter(p=>p.id!==id);save();renderProtocols();if(SESS_BASE?.id===id)selectProto("b-rio")}
function editProto(id){const p=DB.protocols.find(x=>x.id===id);if(!p)return;
  modal(`<h3>Modifier le protocole</h3><label>Nom</label><input id="eName" value="${esc(p.name)}"><label>Description</label><input id="eDesc" value="${esc(p.desc||"")}">
   <div class="row">${PARAM_DEFS.map(([k,l,mi,ma,st])=>`<div style="min-width:120px"><label>${l}</label><input type="number" data-k="${k}" min="${mi}" max="${ma}" step="${st}" value="${p[k]}"></div>`).join("")}</div>
   <label>Feedback</label><select id="eMode"><option value="seuil" ${modeOf(p)==="seuil"?"selected":""}>Seuil (vert au-dessus)</option><option value="zone" ${modeOf(p)==="zone"?"selected":""}>Zone ± tolérance</option></select>
   <label>Forme de la cible</label><select id="ePat">${Object.entries(PATTERNS).map(([k,v])=>`<option value="${k}" ${p.pattern===k?"selected":""}>${v}</option>`).join("")}</select>
   <div class="row" style="margin-top:14px"><button onclick="closeModal()">Annuler</button><button class="pri" id="eOk">Enregistrer</button></div>`);
  $("#eOk").onclick=()=>{p.name=$("#eName").value||p.name;p.desc=$("#eDesc").value;$$("#modalBody input[data-k]").forEach(i=>{const d=PARAM_DEFS.find(x=>x[0]===i.dataset.k);p[i.dataset.k]=clamp(+i.value||d[2],d[2],d[3])});p.pattern=$("#ePat").value;p.mode=$("#eMode").value;save();closeModal();renderProtocols();if(SESS_BASE?.id===p.id)selectProto(p.id)}}
$("#pNew").onclick=()=>dupProto("b-rio");

/* ============ Jeux ============ */
const GAMES=[
 {id:"balloon",e:"🎈",n:"Ballon",d:"Garder le ballon dans la bande et attraper les étoiles. Cible stable à 30–60 % selon la difficulté."},
 {id:"river",e:"🛶",n:"Rivière",d:"Piloter le kayak dans une rivière qui serpente (vagues). Contrôle moteur fin."},
 {id:"targets",e:"🎯",n:"Cibles",d:"Une cible apparaît à un niveau au hasard : l'atteindre et tenir 1 s. Le plus de cibles possible."},
 {id:"reflex",e:"⚡",n:"Réflexe",d:"Écran vert = tirez le plus vite possible. Temps de réaction et RFD, 5 essais, faux départs détectés."},
 {id:"wall",e:"🧱",n:"Mur de briques",d:"Tenir au-dessus du seuil fait tomber les briques une à une. Abattre le mur avant la fin."},
 {id:"garden",e:"🌱",n:"Jardin",d:"La plante pousse tant que le patient tient au-dessus du seuil, et fane quand il décroche. Idéal pour les enfants."},
 {id:"tug",e:"🏆",n:"Battre son record",d:"3 essais de force maximale avec la ligne du record : le patient doit la dépasser."},
 {id:"hold",e:"⏱",n:"Record de maintien",d:"Tenir au-dessus du seuil le plus longtemps possible (arrêt après 1 s sous le seuil). Record par patient et par référence."}];
function renderGames(){
  const zs=[...new Set(DB.sessions.filter(s=>s.pid===DB.current).map(s=>s.zone+"|"+s.side))];
  $("#gRef").innerHTML=`<option value="manual">Manuelle (ci-contre)</option>`+zs.map(k=>{const [z,sd]=k.split("|");const l=lastCmv(DB.current,z,sd);return l?`<option value="${esc(k)}">${esc(z)} ${sd!=="-"?sd:""} · ${fmtF(l.peak)} ${uF()}</option>`:""}).join("");
  if(zs.length)$("#gRef").selectedIndex=1;
  $$("#gLvl button").forEach(b=>b.classList.toggle("on",+b.dataset.l===S().gameLvl));
  $("#gList").innerHTML=GAMES.map(g=>`<button class="card gamecard" data-g="${g.id}"><div class="e">${g.e}</div><b>${g.n}</b><div class="small muted">${g.d}</div></button>`).join("");
  $$("#gList [data-g]").forEach(b=>b.onclick=()=>startGame(b.dataset.g));
  const sc=DB.games.filter(g=>g.pid===DB.current);const best={};sc.forEach(g=>{if(!best[g.game]||g.score>best[g.game].score)best[g.game]=g});
  $("#gScores").innerHTML=Object.keys(best).length?Object.values(best).map(g=>`${(GAMES.find(x=>x.id===g.game)||{}).e} ${(GAMES.find(x=>x.id===g.game)||{}).n} : <b>${g.label}</b> (${fmtDate(g.date)})`).join("<br>"):"Pas encore de partie.";}
$$("#gLvl button").forEach(b=>b.onclick=()=>{S().gameLvl=+b.dataset.l;save();renderGames()});
function gameRef(){const v=$("#gRef").value;if(v==="manual")return +$("#gRefKg").value||30;const [z,sd]=v.split("|");return lastCmv(DB.current,z,sd)?.peak||30}
/* Jeux communs (shared/games.js) : voiture, explosivité, zone qui rétrécit, sens de la force */
/* Feedbacks par répétition issus de shared/games.js (voiture, zone qui rétrécit, sens de la force) */
const REP_FB=["car","stab","sense"];
function warnShort(){const v=RUN.view;if((v==="stab"||v==="sense")&&RUN.work&&RUN.work<20)toast(`⚠ ${v==="sense"?"Sens de la force":"Zone qui rétrécit"} : avec ${RUN.work} s de travail, chaque tiers est très court. Prévoir au moins 20 s.`,5000)}
function drawRepFb(v){const R=RUN;
  if(R.phase!=="work"||!window.BFGames){bigRest(R);return}
  if(!R.repFb||R.repFb.key!==R.repK+"|"+v){const G=BFGames.create(v,{thr:R.intensity||70,amp:5,dur:R.work||R.dur,lvl:2,endW:2,word:"Tirez",beep:(f,d)=>beep(f,d),say});G.t=R.elapsed();G.key=R.repK+"|"+v;G.view=v;R.repFb=G}
  if(!R.paused)R.repFb.tick(pRawIso());R.repFb.draw(CX,CW,CH)}
function pRawIso(){const b=SIG.buf[SIG.buf.length-1];return b&&RUN.ref?(b[1]-SIG.offset)/RUN.ref*100:0}
async function gameExt(id,ref,lvl,dur){const thr=clamp(+$("#gThr").value||70,10,100);
  const G=BFGames.create(id,{thr,amp:5,dur,lvl,endW:2,word:"Tirez",beep:(f,d)=>beep(f,d),say});
  RUN.ext=G;RUN.view="ext";RUN.gameGoal=()=>ref*G.demo()/100;
  RUN.gameTick=()=>{G.tick(pRawIso());if(G.done&&RUN.resolve){const r=RUN.resolve;RUN.resolve=null;r("done")}};
  await phase("cd",3,{label:BFGames.INFO[id].n,info:"Préparez-vous…"});beep(1046,0.2);
  await phase("game",G.dur||3600,{label:BFGames.INFO[id].n,info:""});
  const r=G.result();RUN.extMetrics=r.metrics;confetti();showMsg("",0);
  await waitChoice(`<b>${BFGames.INFO[id].e} ${BFGames.INFO[id].n}</b><br>${r.label}<div class="row" style="margin-top:10px"><button class="ok" onclick="RUN.choice('ok')">OK</button></div>`);
  RUN.ext=null;return{score:r.score,label:r.label,metrics:r.metrics}}
function renderEvalRecord(){evCfgInit();try{renderGames();$("#eRecRef").innerHTML=$("#gRef").innerHTML;$("#eRecRef").selectedIndex=$("#gRef").selectedIndex;$("#eHoldRef").innerHTML=$("#gRef").innerHTML;$("#eHoldRef").selectedIndex=$("#gRef").selectedIndex;const h=holdBest($("#eHoldRef").value);$("#eHoldBest").textContent=h?"Record : "+h.toFixed(1)+" s":"Pas encore de record pour cette référence."}catch(e){}}
function holdBest(key){return Math.max(0,...DB.games.filter(g=>g.pid===DB.current&&g.game==="hold"&&g.metrics&&g.metrics.refKey===key).map(g=>g.metrics.temps_s||0))}
$("#eHoldRef").onchange=()=>{const h=holdBest($("#eHoldRef").value);$("#eHoldBest").textContent=h?"Record : "+h.toFixed(1)+" s":"Pas encore de record pour cette référence."};
$("#eHoldGo").onclick=()=>{renderGames();$("#gRef").value=$("#eHoldRef").value;startGame("hold")};
$("#eRecGo").onclick=()=>{renderGames();$("#gRef").value=$("#eRecRef").value;startGame("tug")};
async function startGame(id){
  if(DEV.mode==="off"){toast("Connectez le Progressor (ou activez le mode démo)");return}
  const lvl=S().gameLvl,dur=clamp(+$("#gDur").value||60,10,600),ref=gameRef();
  RUN.ref=ref;RUN.target=null;RUN.forceView=null;RUN.view=id==="tug"?"cmv":id;RUN.gs=null;RUN.gameTick=null;RUN.gameTarget=null;RUN.gameGoal=null;RUN.tHist=[];FX.score=0;FX.stars=[];
  openRunner([]);let result=null;
  try{
    RUN.view=id==="tug"?"cmv":id;
    if(id==="tug"){const prev=gameRef();const st=S();const o={t:st.trials,a:st.autoTare};st.trials=3;
      const r=await runCMV("Battre son record",$("#gRef").value==="manual"?0:prev,"CMV",{nogate:true});st.trials=o.t;
      result={score:r.best.peak,label:fmtF(r.best.peak)+" "+uF()+(prev&&r.best.peak>prev&&$("#gRef").value!=="manual"?" 🏆 record battu":"")};}
    else if(id==="reflex"){result=await gameReflex(ref,lvl)}
    else if(id==="hold"){const key=$("#gRef").value,thr=clamp(+$("#eHoldThr").value||70,10,100),best=holdBest(key);
      const G=BFGames.create("hold",{thr,best,beep:(f,d)=>beep(f,d),say});RUN.ext=G;RUN.view="ext";RUN.gameGoal=()=>ref*G.demo()/100;
      RUN.gameTick=()=>{G.tick(pRawIso());if(G.done&&RUN.resolve){const r=RUN.resolve;RUN.resolve=null;r("done")}};
      await phase("cd",3,{label:"Record de maintien",info:"Préparez-vous…"});beep(1046,0.2);
      await phase("game",3600,{label:"Record de maintien",info:""});
      const r=G.result();r.metrics.refKey=key;r.metrics.ref=+ref.toFixed(2);if(G.hT>best&&best)confetti();showMsg("",0);
      await waitChoice(`<b>⏱ Record de maintien</b><br>${r.label}<div class="row" style="margin-top:10px"><button class="ok" onclick="RUN.choice('ok')">OK</button></div>`);
      RUN.ext=null;result=G.hT>0?{score:r.score,label:r.label,metrics:r.metrics}:null}
    else if(GAMES.find(g=>g.id===id).ext){result=await gameExt(id,ref,lvl,dur)}
    else{
      const thr=id==="wall"||id==="garden";
      const I=thr?[0,40,55,70][lvl]:[0,30,45,60][lvl],tol=[0,12,8,5][lvl];RUN.tol=tol;RUN.fbMode=thr?"seuil":"zone";RUN.proto={pattern:"plateau",intensity:I,work:1e6,tol,mode:thr?"seuil":"zone"};setIntensity(I,true);RUN.target=null;
      RUN.goalTime=dur*0.8;RUN.goodT=0;RUN.health=1;
      let inz=0,cnt=0;
      if(id==="balloon"||thr){RUN.gameTarget=dt=>RUN.intensity;RUN.adjustable=true;showAdj()}
      if(id==="river"){const t0=now();const amp=[0,12,18,22][lvl],per=[0,8,6,4.5][lvl];RUN.gameTarget=dt=>{const t=now()-t0+dt;return I+amp*Math.sin(2*Math.PI*t/per)+amp*0.4*Math.sin(2*Math.PI*t/(per*2.7))}}
      if(id==="targets"){const G1=RUN.gs={tg:0,tol,hold:0,holdNeed:1,score:0,inz:false,lt:now()};const nt=()=>{let n;do{n=15+Math.random()*(lvl===3?70:55)}while(Math.abs(n-G1.tg)<12);G1.tg=n;G1.hold=0};nt();
        RUN.gameTarget=dt=>G1.tg;RUN.gameTick=(f,p)=>{const t=now(),dt=t-G1.lt;G1.lt=t;G1.inz=Math.abs(p-G1.tg)<=G1.tol;G1.hold=G1.inz?G1.hold+dt:Math.max(0,G1.hold-dt*2);if(G1.hold>=G1.holdNeed){G1.score++;beep(1320,0.1);buzz(40);nt()}}}
      else RUN.gameTick=(f,p)=>{cnt++;if(inZ(p,RUN.gameTarget(0)))inz++};
      RUN.gameGoal=()=>ref*(RUN.gameTarget(0.15)+(thr?6:0)+(Math.random()-0.5)*4)/100;
      await phase("cd",3,{label:GAMES.find(g=>g.id===id).n,info:"Préparez-vous…"});beep(1046,0.2);
      await phase("game",dur,{label:GAMES.find(g=>g.id===id).n,info:`Référence ${fmtF(ref)} ${uF()} · niveau ${lvl}`});
      if(id==="targets")result={score:RUN.gs.score,label:RUN.gs.score+" cibles en "+dur+" s"};
      else if(id==="wall")result={score:RUN.wallScore||0,label:`${RUN.wallScore||0}/${RUN.wallNb||48} briques (seuil ${RUN.intensity} %)`};
      else if(id==="garden")result={score:Math.round((RUN.gardenScore||0)*100),label:`plante à ${Math.round((RUN.gardenScore||0)*100)} % (seuil ${RUN.intensity} %)`};
      else{const z=cnt?Math.round(inz/cnt*100):0;result={score:z*100+FX.score,label:`${z} % dans la zone${id==="balloon"?" · ⭐ "+FX.score:""} (niv. ${lvl})`}}
      confetti();showMsg(result.label,0);await new Promise(r=>setTimeout(r,2500));
    }
  }catch(e){if(!(e instanceof Abort))console.error(e)}
  closeRunner();RUN.gameTick=null;RUN.gameTarget=null;RUN.gs=null;
  if(result){DB.games.push({pid:DB.current,game:id,date:Date.now(),score:result.score,label:result.label,metrics:result.metrics||null});save();toast(result.label,4000)}
  renderGames();}
async function gameReflex(ref,lvl){const G1=RUN.gs={results:[],msg:""};const thr=10;
  for(let i=0;i<5;i++){G1.msg=`Essai ${i+1}/5 · relâchez et attendez le vert…`;$("#flash").style.display="none";
    await phase("cd",2,{label:"Réflexe",info:"Main relâchée"});tare(true);
    const wait=1.5+Math.random()*(lvl===3?4:3);let fault=false;RUN.gameTick=(f,p)=>{if(p>thr&&RUN.phase==="game")fault=true};
    await phase("game",wait,{label:"Réflexe",info:"Attendez…"});
    if(fault){G1.results.push({fault:true});G1.msg="Trop tôt ! Faux départ";beep(200,0.3);RUN.gameTick=null;await phase("rest",2,{label:"Réflexe"});continue}
    $("#flash").style.display="block";beep(1500,0.1);const t0=SIG.buf.length?SIG.buf.at(-1)[0]:0;const r=recStart();RUN.gameTick=null;
    await phase("pull",1.2,{label:"Réflexe",info:"TIREZ !"});recStop(r);$("#flash").style.display="none";
    let rt=null;for(const [t,f] of r){if(f/ref*100>thr){rt=t-t0;break}}const a=analyzePull(r);
    G1.results.push(rt==null?{fault:true}:{rt,rfd:a.rfd100});G1.msg=rt==null?"Pas de réaction détectée":`${Math.round(rt*1000)} ms · RFD 0-100 ${Math.round(a.rfd100)} N/s`;
    await phase("rest",2.5,{label:"Réflexe",info:G1.msg});}
  const ok=G1.results.filter(r=>!r.fault);const m=ok.length?mean(ok.map(r=>r.rt)):null;
  return{score:m?Math.round(10000-m*1000):0,label:m?`${Math.round(m*1000)} ms en moyenne (${ok.length}/5 valides)`:"aucun essai valide"}}


/* ============ Évaluation (test ouvert) ============ */
const EV={side:"G",aff:"-",trials:{G:[],D:[]},items:[],rec:null,tStart:0,livePk:0};
const EC=$("#eCanvas"),EX=EC.getContext("2d");let EW=0,EH=0;
function sizeEval(){const r=EC.getBoundingClientRect();if(!r.width)return;const d=devicePixelRatio||1;EW=r.width;EH=r.height;EC.width=EW*d;EC.height=EH*d;EX.setTransform(d,0,0,d,0,0)}
const TRC=["#4aa8ff","#ffb020","#3ddc84","#c77dff","#ff5a5f","#5ee6e6"];
function evDemoGoal(){const el=now()-EV.tStart;if(el<0.35)return 0;const base=40*(EV.side==="D"?0.8:1)*(0.95+0.1*((EV.trials[EV.side].length*7)%3)/3);
  if(EV.side==="D"&&el>0.62&&el<0.8)return base*0.55;return base*(1-0.035*Math.max(0,el-2.2))}
function relTime(r){const z=EV.tDev??(r.length?r[0][0]:0);return r.map(x=>[x[0]-z,x[1]])}
function drawEvalLive(){if(!$("#vEval").classList.contains("on"))return;if(!EW)sizeEval();if(!EW)return;
  const f=SIG.disp;$("#eForce").textContent=fmtF(f);$("#eUnit").textContent=uF();
  const cur=EV.rec?relTime(EV.rec):null;const el=EV.rec?now()-EV.tStart:0;
  if(EV.rec){EV.livePk=Math.max(EV.livePk,SIG.cur);$("#eTime").textContent=el.toFixed(1)+" s";if(el>30)evStop()}
  $("#ePeak").textContent=fmtF(EV.livePk);
  const tr=EV.trials[EV.side];const sc=uF()==="N"?G:1;
  let xm=Math.max(6,el+1.5,...tr.map(t=>t.trace.length?t.trace.at(-1)[0]:0));
  let ym=Math.max(10,EV.livePk*1.15,...tr.map(t=>t.peak*1.15));
  const L=52,B=EH-28,T=12,R=EW-12,X=x=>L+(R-L)*x/xm,Y=y=>B-(B-T)*clamp(y,-1,ym)/ym;
  EX.clearRect(0,0,EW,EH);EX.font="12px system-ui";EX.lineWidth=1;
  for(let i=0;i<=5;i++){const v=ym*i/5,y=Y(v);EX.strokeStyle="#223040";EX.beginPath();EX.moveTo(L,y);EX.lineTo(R,y);EX.stroke();EX.fillStyle="#6b7c8c";EX.fillText((v*sc).toFixed(ym*sc<50?1:0),6,y+4)}
  const st=xm>20?5:xm>10?2:1;for(let x=0;x<=xm;x+=st){EX.fillStyle="#6b7c8c";EX.fillText(x+" s",X(x)-8,EH-8)}
  tr.forEach((t,i)=>{EX.strokeStyle=TRC[i%TRC.length];EX.globalAlpha=t.excluded?0.15:(EV.rec?0.35:0.75);EX.lineWidth=2;EX.beginPath();t.trace.forEach((q,j)=>j?EX.lineTo(X(q[0]),Y(q[1])):EX.moveTo(X(q[0]),Y(q[1])));EX.stroke()});EX.globalAlpha=1;
  if(cur&&cur.length){EX.strokeStyle="#fff";EX.lineWidth=3;EX.beginPath();cur.forEach((q,j)=>j?EX.lineTo(X(q[0]),Y(q[1])):EX.moveTo(X(q[0]),Y(q[1])));EX.stroke();
    let pk=cur[0];cur.forEach(q=>{if(q[1]>pk[1])pk=q});EX.fillStyle="#ffb020";EX.beginPath();EX.arc(X(pk[0]),Y(pk[1]),6,0,7);EX.fill();EX.fillText("pic "+fmtF(pk[1]),X(pk[0])+8,Y(pk[1])-8)}
  if(!EV.rec&&!tr.length){EX.fillStyle="#6b7c8c";EX.font="18px system-ui";EX.textAlign="center";EX.fillText("Patient relâché → Tare → Démarrer la prise",EW/2,EH/2);EX.textAlign="left"}
  if(tr.length){EX.font="13px system-ui";tr.forEach((t,i)=>{EX.fillStyle=TRC[i%TRC.length];EX.globalAlpha=t.excluded?0.4:1;EX.fillText(`#${i+1} ${fmtF(t.peak)}${t.excluded?" (exclue)":""}`,L+10+i*110,T+14)});EX.globalAlpha=1}
}
function shapeIdx(s){if(s.length<10)return{};const t0=s[0][0],t=s.map(x=>x[0]-t0),f=s.map(x=>x[1]);
  const sm=f.map((v,i)=>{let a=0,n=0;for(let k=-3;k<=3;k++){const j=i+k;if(j>=0&&j<f.length){a+=f[j];n++}}return a/n});
  let ipk=0;sm.forEach((v,i)=>{if(v>sm[ipk])ipk=i});const pk=sm[ipk];if(pk<=0)return{};
  let ion=0;for(let i=0;i<=ipk;i++)if(sm[i]>0.05*pk){ion=i;break}
  let breaks=0,m=0,dip=false;for(let i=ion;i<=ipk;i++){if(sm[i]>m){m=sm[i];dip=false}else if(!dip&&m-sm[i]>0.05*pk&&m>0.2*pk){breaks++;dip=true}}
  let i20=-1,i80=-1,i90=-1;for(let i=ion;i<sm.length;i++){if(i20<0&&sm[i]>=0.2*pk)i20=i;if(i80<0&&sm[i]>=0.8*pk)i80=i;if(i90<0&&sm[i]>=0.9*pk){i90=i;break}}
  let iend=sm.length-1;for(let i=sm.length-1;i>ipk;i--){if(sm[i]>0.5*pk){iend=i;break}}
  const hold=i90>=0?t[iend]-t[i90]:0;let cv=null,drop=null;
  if(hold>=1){const w=[];for(let i=i90;i<=iend;i++)w.push(sm[i]);cv=sd(w)/mean(w)*100;const last=[];for(let i=iend;i>=i90&&t[iend]-t[i]<0.5;i--)last.push(sm[i]);drop=(pk-mean(last))/pk*100}
  return{rise:i20>=0&&i80>i20?t[i80]-t[i20]:null,breaks,hold,cv,drop}}
/* 08/12 : délai avant la mesure (3 s par défaut, 0 = immédiat) et durée (5 s par défaut, 0 = arrêt manuel), réglables et mémorisés */
const evDelay=()=>{const v=S().evDelay;return v==null?3:+v},evDur=()=>{const v=S().evDur;return v==null?5:+v},evRest=()=>{const v=S().evRest;return v==null?20:+v};
/* 17/12 : repos entre les prises (20 s par défaut). Le compte à rebours ne lance jamais la prise : à la fin, bip + « Prêt pour la mesure », la prise attend « Démarrer ». Toucher pendant le repos = mesurer quand même. */
function evRestStart(){evRestStop();const d=evRest();if(d<=0)return;EV.rest={end:Date.now()+d*1000};const tick=()=>{if(!EV.rest)return;const left=Math.ceil((EV.rest.end-Date.now())/1000);if(left<=0){evRestStop();beep(880,0.12);setTimeout(()=>beep(1175,0.2),160);say("Prêt pour la mesure");evGoTxt("▶ Démarrer la prise (repos terminé)","pri");$("#eGo").style.boxShadow="0 0 0 4px var(--ok,#22c55e)";return}if(left<=3)beep(660,0.06);evGoTxt("⏳ Repos "+left+" s · toucher pour mesurer quand même","");EV.rest.t=setTimeout(tick,1000)};tick()}
function evRestStop(){if(EV.rest){clearTimeout(EV.rest.t);EV.rest=null}$("#eGo").style.boxShadow=""}
function evGoTxt(t,cls){$("#eGo").textContent=t;$("#eGo").className=cls;$("#eGo").style.cssText="flex:3;font-size:20px;padding:16px"}
function evStart(){if(DEV.mode==="off"){toast("Connectez le Progressor (ou mode démo)");return}
  const dl=evDelay();if(dl<=0){evStartNow();return}
  EV.cd={left:dl};$("#eTare").disabled=true;$$("#eSide button").forEach(b=>b.disabled=true);
  const tick=()=>{if(!EV.cd)return;if(EV.cd.left<=0){EV.cd=null;evStartNow();return}evGoTxt("Préparez-vous… "+EV.cd.left+"   (toucher = annuler)","");beep(880,0.1);EV.cd.left--;EV.cd.t=setTimeout(tick,1000)};tick()}
function evCancelCd(){if(!EV.cd)return;clearTimeout(EV.cd.t);EV.cd=null;evResetUi();toast("Prise annulée")}
function evStartNow(){if(DEV.mode==="off"){toast("Connectez le Progressor (ou mode démo)");return}
  const pre=SIG.buf.slice(-12).map(x=>[x[0],x[1]-SIG.offset]);EV.tStart=pre.length?pre.at(-1)[0]:0;
  EV.rec=recStart();EV.rec.push(...pre);EV.tStart=now();EV.tDev=pre.length?pre.at(-1)[0]:null;EV.livePk=0;beep(1046,0.15);
  // aligne les temps capteur sur 0 au démarrage
  EV.rec.offsetDev=EV.tDev;evGoTxt("■ Arrêter la prise","bad");$("#eTare").disabled=true;$$("#eSide button").forEach(b=>b.disabled=true);wakeLock(true);if(evDelay()>0)say(funL("go","Poussez"));
  const du=evDur();if(du>0){const t0=Date.now();EV.durT=setInterval(()=>{if(!EV.rec){clearInterval(EV.durT);return}const left=du-(Date.now()-t0)/1000;if(left<=0){clearInterval(EV.durT);evStop();return}evGoTxt("■ Arrêter la prise ("+left.toFixed(1).replace(".",",")+" s)","bad")},100)}}
function evResetUi(){wakeLock(false);$("#eGo").textContent="▶ Démarrer la prise";$("#eGo").className="pri";$("#eGo").style.cssText="flex:3;font-size:20px;padding:16px";$("#eTare").disabled=false;$$("#eSide button").forEach(b=>b.disabled=false)}
function evStop(){clearInterval(EV.durT);if(!EV.rec)return;const r=recStop(EV.rec);EV.rec=null;beep(523,0.2);wakeLock(false);
  $("#eGo").textContent="▶ Démarrer la prise";$("#eGo").className="pri";$("#eGo").style.cssText="flex:3;font-size:20px;padding:16px";$("#eTare").disabled=false;$$("#eSide button").forEach(b=>b.disabled=false);
  if(r.length<10){toast("Prise trop courte");return}
  const a=analyzePull(r);if(a.peak<1){toast("Pas de force détectée : prise ignorée");return}
  const t0=r.offsetDev??r[0][0];const tr=downsample(r.map(x=>[x[0],x[1]]),50).map(q=>[q[0]-((t0-r[0][0])),q[1]]);
  const trial=Object.assign({},a,{date:Date.now(),trace:tr,shape:shapeIdx(r),excluded:false});EV.trials[EV.side].push(trial);
  EV.livePk=0;renderEvalLists();saveDraft();evRestStart();
  const best=Math.max(...EV.trials[EV.side].filter(t=>!t.excluded).map(t=>t.peak));toast(`Prise ${EV.trials[EV.side].length} : ${fmtF(a.peak)} ${uF()}${a.peak>=best?" ★ meilleure":""}`)}
function evStats(arr,bw,lever){const inc=arr.filter(t=>!t.excluded);if(!inc.length)return null;
  const best=inc.reduce((a,b)=>b.peak>a.peak?b:a);const pk=inc.map(t=>t.peak);const mp=mean(pk);
  const o={n:inc.length,best,bestPk:best.peak,meanPk:mp,cv:inc.length>1?sd(pk)/mp*100:null,
    rfd100:Math.max(...inc.map(t=>t.rfd100)),rfd200:Math.max(...inc.map(t=>t.rfd200)),rfd2080:Math.max(...inc.map(t=>t.rfd2080)),ttp:best.ttp};
  if(bw){o.nkg=best.peak*G/bw;o.nkgMean=mp*G/bw;o.pbw=best.peak/bw*100}
  if(lever){o.nm=best.peak*G*lever/100;o.nmMean=mp*G*lever/100;if(bw)o.nmkg=o.nm/bw}
  return o}
function trialLine(t,i,side){const sh=t.shape||{};const chips=[sh.rise!=null?`montée 20-80 % ${sh.rise.toFixed(2)} s`:"",sh.breaks?`<span style="color:var(--warn)">${sh.breaks} cassure${sh.breaks>1?"s":""}</span>`:"montée régulière",sh.cv!=null?`plateau CV ${sh.cv.toFixed(1)} %`:"maintien < 1 s",sh.drop!=null?`chute fin ${sh.drop.toFixed(0)} %`:""].filter(Boolean).join(" · ");
  return `<div class="proto" style="${t.excluded?"opacity:.45":""}"><div><b style="color:${TRC[i%TRC.length]}">#${i+1} · ${fmtF(t.peak)} ${uF()}</b> <span class="muted">RFD 0-200 ${Math.round(t.rfd200)} N/s · pic à ${t.ttp.toFixed(2)} s</span><div class="muted">${chips}</div></div>
   <div style="display:flex;gap:6px"><button class="sm" onclick="evToggle('${side}',${i})">${t.excluded?"Inclure":"Exclure"}</button><button class="sm bad" onclick="evDel('${side}',${i})">✕</button></div></div>`}
function renderEvalLists(){const pt=patient(),bw=+pt.weight,lever=+$("#eLever").value||0;
  ["G","D"].forEach(sd=>{const arr=EV.trials[sd];const st=evStats(arr,bw,lever);
    $("#eList"+sd).innerHTML=(arr.length?arr.map((t,i)=>trialLine(t,i,sd)).join(""):'<span class="muted">Aucune prise.</span>')+(st?`<div class="kpi" style="margin-top:8px"><div><span class="muted small">Meilleure</span><b>${fmtF(st.bestPk)} ${uF()}</b></div><div><span class="muted small">Moyenne des pics</span><b>${fmtF(st.meanPk)}</b>${st.cv!=null?`<span class="small muted">CV ${st.cv.toFixed(1)} %</span>`:""}</div>${bw?`<div><span class="muted small">Force relative</span><b>${st.nkg.toFixed(1)} N/kg</b></div>`:""}${lever?`<div><span class="muted small">Couple</span><b>${st.nm.toFixed(0)} Nm</b></div>`:""}</div>`:"")});
  $$("#eSide button").forEach(b=>b.classList.toggle("on",b.dataset.s===EV.side));$$("#eAff button").forEach(b=>b.classList.toggle("on",b.dataset.a===EV.aff));
  $("#eBw").innerHTML=bw?`Poids du patient : ${bw} kg (force relative calculée).`:`<span style="color:var(--warn)">⚠ Poids du patient non renseigné : touchez 👤 en haut pour l'ajouter (nécessaire pour la force relative).</span>`;}
function evToggle(sd,i){EV.trials[sd][i].excluded=!EV.trials[sd][i].excluded;renderEvalLists();saveDraft()}
function evDel(sd,i){if(!confirm("Supprimer cette prise ?"))return;EV.trials[sd].splice(i,1);renderEvalLists();saveDraft()}
/* ---- Évaluation en série (01/12/2026) : plusieurs mouvements dans une même évaluation, un seul rapport ---- */
const EVMVT=[["Épaule",["Abducteurs d'épaule","Fléchisseurs d'épaule","Extenseurs d'épaule","Rotateurs externes d'épaule","Rotateurs internes d'épaule"]],["Coude",["Fléchisseurs du coude","Extenseurs du coude"]],["Poignet / main",["Fléchisseurs du poignet","Extenseurs du poignet","Préhension","Fléchisseurs des doigts"]],["Hanche",["Fléchisseurs de hanche","Extenseurs de hanche","Abducteurs de hanche","Adducteurs de hanche","Rotateurs externes de hanche","Rotateurs internes de hanche"]],["Genou",["Quadriceps","Ischio-jambiers"]],["Cheville",["Triceps sural","Tibial antérieur","Éverseurs","Inverseurs"]],["Tronc",["Tirage dorsal"]]];
const EVMVT_ALL=EVMVT.flatMap(g=>g[1]);
$("#eZone").innerHTML=EVMVT.map(([g,a])=>`<optgroup label="${esc(g)}">${a.map(m=>`<option>${esc(m)}</option>`).join("")}</optgroup>`).join("")+`<option value="__autre">Autre… (saisie libre)</option>`;
function evZone(){return $("#eZone").value==="__autre"?$("#eZoneOther").value.trim():$("#eZone").value}
function setEvZone(z){z=z||"";if(!z||EVMVT_ALL.includes(z)){$("#eZone").value=z||EVMVT_ALL[0];$("#eZoneOther").value=""}else{$("#eZone").value="__autre";$("#eZoneOther").value=z}$("#eZoneOther").style.display=$("#eZone").value==="__autre"?"":"none"}
$("#eZone").addEventListener("change",()=>{$("#eZoneOther").style.display=$("#eZone").value==="__autre"?"":"none";if($("#eZone").value==="__autre")$("#eZoneOther").focus();saveDraft()});
$("#eZoneOther").addEventListener("input",()=>{saveDraft();renderEvItems()});
// Une évaluation = { id, pid, date, weight, cons, notes, items:[{zone,mvt,lever,aff,trials,notes}] }. Les anciennes (un seul mouvement à plat) sont lues comme un item.
function evItems(e){return e.items||[{zone:e.zone,mvt:e.mvt,lever:e.lever,aff:e.aff,trials:e.trials,notes:e.notes}]}
function itLabel(it){return (it.zone||"Zone non précisée")+(it.mvt?" · "+it.mvt:"")}
function curItem(){return{zone:evZone()||"Zone non précisée",mvt:$("#eMvt").value.trim(),lever:+$("#eLever").value||0,aff:EV.aff,trials:EV.trials,notes:$("#eNotes").value}}
function hasTrials(t){return !!(t&&(t.G.length||t.D.length))}
// Déficit = (sain − atteint) / sain ; sans côté atteint : écart faible / fort. Remplace le LSI.
function evalSummary(it,bw){bw=+bw||0;const G1=evStats(it.trials.G,bw,it.lever),D1=evStats(it.trials.D,bw,it.lever);let def=null,defSide="",defLbl="";
  if(G1&&D1){const g=G1.bestPk,d=D1.bestPk;if(it.aff==="G"){def=(d-g)/d*100;defSide="G";defLbl="Déficit G (atteint) / D (sain)"}else if(it.aff==="D"){def=(g-d)/g*100;defSide="D";defLbl="Déficit D (atteint) / G (sain)"}else{def=(Math.max(g,d)-Math.min(g,d))/Math.max(g,d)*100;defSide=g<d?"G":d<g?"D":"";defLbl="Écart côté faible / côté fort"}}
  return{G:G1,D:D1,def,defSide,defLbl,ecart:it.aff!=="G"&&it.aff!=="D"}}
function defTxt(s,html){if(s.def==null)return"—";const v=Math.abs(s.def).toFixed(0)+" %",w=s.ecart?"Écart "+(s.defSide?s.defSide+" ":"")+v:(s.def>=0?`${s.defSide} −${v}`:`${s.defSide} +${v}`);return html?`<span class="${s.def>=10?"delta-neg":"delta-pos"}">${w}</span>`:w}
function saveDraft(){try{BFStore.setItem(KEY+"_evdraft",JSON.stringify({pid:DB.current,editId:EV.editId||null,items:EV.items||[],trials:EV.trials,zone:evZone(),mvt:$("#eMvt").value,lever:$("#eLever").value,aff:EV.aff,side:EV.side,notes:$("#eNotes").value}))}catch(e){}}
function loadDraft(){try{const d=JSON.parse(BFStore.getItem(KEY+"_evdraft"));if(d&&d.pid===DB.current){EV.editId=d.editId||null;EV.items=d.items||[];EV.trials=d.trials||{G:[],D:[]};setEvZone(d.zone);$("#eMvt").value=d.mvt||"";$("#eLever").value=d.lever||"";EV.aff=d.aff||"-";EV.side=d.side||"G";$("#eNotes").value=d.notes||""}else{EV.editId=null;EV.items=[];EV.trials={G:[],D:[]};setEvZone("");$("#eNotes").value=""}}catch(e){EV.items=[]}}
let evDraftPid=null;
function renderEvItems(){const it=EV.items||[],bw=+(patient()||{}).weight||0;
  const ed=EV.editId&&DB.evals.find(x=>x.id===EV.editId);if(EV.editId&&!ed)EV.editId=null;
  $("#eItems").style.display=it.length||ed?"":"none";
  $("#eItems").innerHTML=(ed?`<div style="background:rgba(74,168,255,.12);border:1px solid var(--blue);border-radius:10px;padding:8px 10px;margin-bottom:8px">➕ <b>Complément de l'évaluation du ${fmtDT(ed.date)}</b> : ajoutez des prises ou des mouvements, puis « Terminer » met à jour ce rapport. <button class="sm" onclick="evEditCancel()">Annuler le complément</button></div>`:"")+`<div class="muted small" style="margin-bottom:6px">📋 Évaluation en cours : <b style="color:var(--tx)">${it.length} mesure${it.length>1?"s":""} ajoutée${it.length>1?"s":""}</b>. Touchez une mesure pour la rouvrir et la corriger, ✕ pour la retirer.</div><div class="evchips">${it.map((x,i)=>{const s=evalSummary(x,bw);return `<span class="evchip" onclick="evReopen(${i})">${esc(x.zone)} · G <b>${s.G?fmtF(s.G.bestPk):"—"}</b> / D <b>${s.D?fmtF(s.D.bestPk):"—"}</b> ${uF()} · ${defTxt(s,true)}<span class="x" onclick="event.stopPropagation();evRemove(${i})">✕</span></span>`}).join("")}<span class="evchip cur">➕ en cours : ${esc(evZone()||"…")}</span></div>`;
  $("#eSave").textContent=(ed?"✔ Mettre à jour le rapport":"✔ Terminer et voir le rapport")+(it.length?` (${it.length+(hasTrials(EV.trials)?1:0)} mesures)`:"")}
/* 17/12 : compléter un rapport déjà fait (mesures oubliées, rapport généré trop tôt, autre côté…) : ses mouvements reviennent dans l'évaluation en cours ; « Terminer » met à jour le même rapport (même date). */
function evComplete(id){const e=DB.evals.find(x=>x.id===id);if(!e)return;if(EV.rec){toast("Arrêtez d'abord la prise");return}
  if(!EV.editId&&(hasTrials(EV.trials)||(EV.items||[]).length)&&!confirm("Une évaluation est en cours (non enregistrée). Elle sera remplacée par le rapport à compléter. Continuer ?"))return;
  if(DB.current!==e.pid){DB.current=e.pid;save();try{renderPatients()}catch(_){}}
  evDraftPid=e.pid;EV.editId=e.id;EV.items=JSON.parse(JSON.stringify(evItems(e)));evResetCurrent();const last=EV.items.at(-1)||{};setEvZone(last.zone);$("#eMvt").value=last.mvt||"";$("#eLever").value=last.lever||"";EV.aff=last.aff||"-";
  saveDraft();go("vEval");renderEvalLists();renderEvItems();toast("Touchez un mouvement pour lui ajouter des prises, ou choisissez-en un nouveau")}
function evEditCancel(){if(!confirm("Annuler le complément ? Le rapport reste tel qu'il était."))return;EV.editId=null;EV.items=[];evResetCurrent();saveDraft();renderEvalLists();renderEvItems()}
function evResetCurrent(){EV.reIdx=null;EV.trials={G:[],D:[]};EV.side="G";EV.livePk=0;$("#eNotes").value=""}
function evAdd(silent){if(!hasTrials(EV.trials)){if(!silent)toast("Aucune prise pour ce mouvement");return false}
  EV.items=EV.items||[];const cp=JSON.parse(JSON.stringify(curItem()));
  /* 17/12 : même mouvement et même position déjà dans l'évaluation (ex. complément d'un rapport : côté D ajouté) → les prises sont ajoutées à ce mouvement au lieu d'en créer un second */
  const twin=EV.reIdx==null?EV.items.find(x=>x.zone===cp.zone&&(x.mvt||"")===(cp.mvt||"")):null;
  if(twin){["G","D"].forEach(sd=>{twin.trials[sd]=(twin.trials[sd]||[]).concat(cp.trials[sd]||[])});if(cp.aff&&cp.aff!=="-")twin.aff=cp.aff;if(cp.lever)twin.lever=cp.lever;if(cp.notes)twin.notes=[twin.notes,cp.notes].filter(Boolean).join(" · ")}
  else if(EV.reIdx!=null&&EV.reIdx<=EV.items.length)EV.items.splice(EV.reIdx,0,cp);else EV.items.push(cp);EV.reIdx=null;const z=evZone();evResetCurrent();
  // passe au mouvement suivant de la liste ; position, bras de levier et côté atteint sont gardés
  const k=EVMVT_ALL.indexOf(z);if(k>=0&&k<EVMVT_ALL.length-1&&!silent)setEvZone(EVMVT_ALL[k+1]);
  saveDraft();renderEvalLists();renderEvItems();if(!silent)toast(`Mesure ajoutée : ${z}. Choisissez le mouvement suivant.`);return true}
function evReopen(i){if(EV.rec)return;if(hasTrials(EV.trials)&&!confirm("La mesure en cours sera d'abord ajoutée à l'évaluation. Continuer ?"))return;if(hasTrials(EV.trials))evAdd(true);
  const x=EV.items.splice(i,1)[0];EV.reIdx=i;EV.trials=x.trials;setEvZone(x.zone);$("#eMvt").value=x.mvt||"";$("#eLever").value=x.lever||"";EV.aff=x.aff||"-";$("#eNotes").value=x.notes||"";EV.side="G";saveDraft();renderEvalLists();renderEvItems();toast("Mesure rouverte : corrigez puis « Ajouter une mesure »")}
function evRemove(i){EV.reIdx=null;if(!confirm(`Retirer « ${EV.items[i].zone} » de l'évaluation ?`))return;EV.items.splice(i,1);saveDraft();renderEvItems()}
function renderEval(){if(evDraftPid!==DB.current){loadDraft();evDraftPid=DB.current}renderEvalLists();renderEvItems();$("#eCons").innerHTML="🗣 <b>Consigne :</b> "+esc(S().cons||"");$("#eCons").style.display=S().cons?"":"none";renderEvalEvo();
  const ev=DB.evals.filter(e=>e.pid===DB.current);
  $("#eHist").innerHTML=ev.length?`<table><tr><th>Date</th><th>Mouvement</th><th>G</th><th>D</th><th>Déficit</th></tr>${ev.slice().reverse().map(e=>evItems(e).map((it,j)=>{const r=evalSummary(it,e.weight);return `<tr style="cursor:pointer" onclick="showEvalReport('${e.id}')"><td>${j?"":fmtDT(e.date)}</td><td>${esc(itLabel(it))}</td><td>${r.G?fmtF(r.G.bestPk):"—"}</td><td>${r.D?fmtF(r.D.bestPk):"—"}</td><td>${defTxt(r,true)}</td></tr>`}).join("")).join("")}</table>`:'<span class="muted">Aucune évaluation pour ce patient.</span>'}
function renderEvalEvo(){const ev=DB.evals.filter(e=>e.pid===DB.current);const groups={};ev.forEach(e=>evItems(e).forEach(it=>{const k=itLabel(it);(groups[k]=groups[k]||[]).push({e,it})}));
  let h="";Object.entries(groups).forEach(([k,arr])=>{if(arr.length<2)return;const rel=arr.every(o=>o.e.weight);const sc=uF()==="N"?G:1;
    const val=(o,sd)=>{const st=evStats(o.it.trials[sd],o.e.weight,o.it.lever);return st?(rel?st.nkg:st.bestPk*sc):null};
    const ser=[["G","#4aa8ff"],["D","#ffb020"]].map(([sd,c])=>({n:"Côté "+sd,c,dots:true,pts:arr.map((o,i)=>[i,val(o,sd)]).filter(q=>q[1]!=null)})).filter(x=>x.pts.length);
    const df={n:"Déficit / écart (%)",c:"#ff5a5f",dots:true,pts:arr.map((o,i)=>[i,evalSummary(o.it,o.e.weight).def]).filter(q=>q[1]!=null)};
    h+=`<h3>Évolution : ${esc(k)}</h3><div class="small muted">${arr.map((o,i)=>`${i+1} = ${fmtDate(o.e.date)}`).join(" · ")}</div>${ser.length?svgLines(ser,{xl:"évaluations",yl:rel?"N/kg":uF()}):""}${df.pts.length>1?svgLines([df],{xl:"évaluations",yl:"%",yMax:Math.max(30,...df.pts.map(q=>q[1]+5))}):""}`});
  $("#eEvo").innerHTML=h}
$("#eGo").onclick=()=>EV.cd?evCancelCd():EV.rec?evStop():(evRestStop(),evStart());
function evCfgInit(){try{$("#eDelay").value=evDelay();$("#eDur").value=evDur();$("#eRest").value=evRest();$("#eKine").value=S().kine||"Vincent Brillet"}catch(e){}}
$("#eDelay").onchange=x=>{S().evDelay=Math.max(0,Math.round(+x.target.value||0));x.target.value=S().evDelay;save()};
$("#eDur").onchange=x=>{S().evDur=Math.max(0,+x.target.value||0);x.target.value=S().evDur;save()};
$("#eRest").onchange=x=>{S().evRest=Math.max(0,Math.min(300,Math.round(+x.target.value||0)));x.target.value=S().evRest;save()};
$("#eKine").onchange=x=>{S().kine=x.target.value;save()};
$("#eTare").onclick=()=>tare();
$$("#eSide button").forEach(b=>b.onclick=()=>{if(EV.rec)return;EV.side=b.dataset.s;EV.livePk=0;renderEvalLists();saveDraft()});
$$("#eAff button").forEach(b=>b.onclick=()=>{EV.aff=b.dataset.a;renderEvalLists();saveDraft()});
["eMvt","eLever","eNotes"].forEach(id=>$("#"+id).addEventListener("input",()=>{saveDraft();if(id==="eLever")renderEvalLists()}));
$("#eZone").addEventListener("change",()=>renderEvItems());
$("#eNew").onclick=()=>{if(hasTrials(EV.trials)&&!confirm("Vider les prises de ce mouvement ?"))return;evResetCurrent();saveDraft();renderEvalLists()};
$("#eAdd").onclick=()=>evAdd(false);
$("#eSave").onclick=()=>{if(EV.rec){toast("Arrêtez d'abord la prise");return}if(hasTrials(EV.trials))evAdd(true);const items=EV.items||[];if(!items.length){toast("Aucune mesure à enregistrer");return}
  const pt=patient();const old=EV.editId&&DB.evals.find(x=>x.id===EV.editId);
  if(old){old.items=items;old.updated=Date.now();old.appvUpd=APPV;Object.assign(old,{zone:items[0].zone,mvt:items[0].mvt,lever:items[0].lever,aff:items[0].aff,trials:items[0].trials});EV.editId=null;save();EV.items=[];evResetCurrent();saveDraft();toast("Rapport mis à jour");showEvalReport(old.id);return}
  const e={id:uid(),pid:DB.current,date:Date.now(),weight:+pt.weight||0,items,notes:"",cons:S().cons||"",kine:S().kine||"Vincent Brillet",appv:APPV};
  // champs à plat du premier mouvement : compatibilité avec les anciennes versions qui relisent la sauvegarde
  Object.assign(e,{zone:items[0].zone,mvt:items[0].mvt,lever:items[0].lever,aff:items[0].aff,trials:items[0].trials});
  DB.evals.push(e);save();EV.items=[];evResetCurrent();saveDraft();showEvalReport(e.id)};
function evalChartSVG(it){const sc=uF()==="N"?G:1;const series=[];["G","D"].forEach(sd=>{const base=sd==="G"?"#4aa8ff":"#ffb020";const st=evStats(it.trials[sd]);
  it.trials[sd].forEach(t=>{if(t.excluded)return;const isBest=st&&t===st.best;series.push({n:isBest?`Meilleure ${sd} (${fmtF(t.peak)})`:"",c:base,wd:isBest?3:1,op:isBest?1:0.35,pts:t.trace.filter(q=>q[0]>=-0.2).map(q=>[q[0]+0.2,q[1]*sc])})})});
  if(!series.length)return"";const all=series.flatMap(s=>s.pts);const xm=Math.max(...all.map(p=>p[0]))||1,ym=Math.max(...all.map(p=>p[1]))*1.1||1;const w=700,h=260,L=44,B=h-24,T=10,R=w-10;
  const X=x=>L+(R-L)*x/xm,Y=y=>B-(B-T)*clamp(y,0,ym)/ym;let g="";
  for(let i=0;i<=4;i++){const y=B-(B-T)*i/4;g+=`<line x1="${L}" x2="${R}" y1="${y}" y2="${y}" stroke="#8884"/><text x="4" y="${y+4}" font-size="11" fill="#888">${(ym*i/4).toFixed(0)}</text>`}
  g+=`<text x="${R}" y="${h-6}" font-size="11" fill="#888" text-anchor="end">${xm.toFixed(1)} s</text><text x="${L}" y="${T+10}" font-size="11" fill="#888">${uF()}</text>`;
  series.forEach(s=>g+=`<polyline fill="none" stroke="${s.c}" stroke-opacity="${s.op}" stroke-width="${s.wd}" points="${s.pts.map(p=>X(p[0]).toFixed(1)+","+Y(p[1]).toFixed(1)).join(" ")}"/>`);
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px">${g}</svg><div class="small">${series.filter(s=>s.n).map(s=>`<span style="color:${s.c}">━ ${s.n}</span>`).join(" &nbsp; ")} <span class="muted">(traits fins : autres prises)</span></div>`}
function shapeComment(st){if(!st)return"";const sh=st.best.shape||{};const c=[];if(sh.breaks)c.push(`${sh.breaks} cassure(s) pendant la montée`);if(sh.cv!=null&&sh.cv>8)c.push(`plateau instable (CV ${sh.cv.toFixed(1)} %)`);if(sh.drop!=null&&sh.drop>15)c.push(`chute de ${sh.drop.toFixed(0)} % en fin de maintien`);return c.length?c.join(", "):"montée régulière, plateau stable"}
function itRows(it,bw){const rows=[["Meilleure prise ("+uF()+")",s=>fmtF(s.bestPk)],["Moyenne des pics ("+uF()+")",s=>fmtF(s.meanPk)],["Prises retenues (CV)",s=>s.n+(s.cv!=null?` (${s.cv.toFixed(1)} %)`:"")]];
  if(bw)rows.push(["Force relative, meilleure (N/kg)",s=>s.nkg.toFixed(2)],["% du poids corporel",s=>s.pbw.toFixed(0)+" %"]);
  if(it.lever)rows.push(["Couple max (Nm)",s=>s.nm.toFixed(0)]);if(it.lever&&bw)rows.push(["Couple relatif (Nm/kg)",s=>s.nmkg.toFixed(2)]);
  rows.push(["RFD 0-100 ms (N/s)",s=>String(Math.round(s.rfd100))],["RFD 0-200 ms (N/s)",s=>String(Math.round(s.rfd200))],["RFD 20-80 % (N/s)",s=>String(Math.round(s.rfd2080))],["Temps au pic (s)",s=>s.ttp.toFixed(2)],["Montée 20-80 % (s)",s=>s.best.shape?.rise!=null?s.best.shape.rise.toFixed(2):"—"]);return rows}
let evPdfDetail=false;
function showEvalReport(id){const e=DB.evals.find(x=>x.id===id);if(!e)return;const pt=DB.patients.find(p=>p.id===e.pid)||{name:"?"};const items=evItems(e),bw=e.weight;evPdfDetail=false;
  const cell=(st,f)=>{if(!st)return"—";try{const v=f(st);return v==null||v==="NaN"?"—":v}catch(_){return"—"}};
  const sum=`<table><tr><th>Mouvement</th><th>Position</th><th>G (${uF()})</th><th>D (${uF()})</th>${bw?"<th>G / D (N/kg)</th>":""}<th>Déficit</th></tr>${items.map(it=>{const s=evalSummary(it,bw);return `<tr><td><b>${esc(it.zone)}</b>${it.aff&&it.aff!=="-"?` <span class="small muted">(atteint ${it.aff})</span>`:""}</td><td>${esc(it.mvt||"—")}</td><td>${s.G?fmtF(s.G.bestPk):"—"}</td><td>${s.D?fmtF(s.D.bestPk):"—"}</td>${bw?`<td>${s.G?s.G.nkg.toFixed(2):"—"} / ${s.D?s.D.nkg.toFixed(2):"—"}</td>`:""}<td>${defTxt(s,true)}</td></tr>`}).join("")}</table>
   <p class="small muted">Meilleure prise par côté. Déficit = (côté sain − côté atteint) / côté sain ; sans côté atteint : écart entre côté faible et côté fort. En rouge à partir de 10 %.</p>`;
  const det=items.map((it,k)=>{const s=evalSummary(it,bw);return `<details class="card"${items.length===1?" open":""}><summary><b>${esc(itLabel(it))}</b> <span class="muted small">· ${defTxt(s)}</span></summary>
    <table style="margin-top:8px"><tr><th></th><th>Gauche</th><th>Droite</th></tr>${itRows(it,bw).map(r=>`<tr><td>${r[0]}</td><td>${cell(s.G,r[1])}</td><td>${cell(s.D,r[1])}</td></tr>`).join("")}</table>
    ${it.lever?`<p class="small muted">Bras de levier : ${it.lever} cm</p>`:""}${evalChartSVG(it)}
    <p class="small"><b>Forme de la meilleure prise.</b> G : ${shapeComment(s.G)||"—"}. D : ${shapeComment(s.D)||"—"}.</p>${it.notes?`<p class="small">📝 ${esc(it.notes)}</p>`:""}
    ${["G","D"].map(sd=>it.trials[sd].length?`<h4>Prises ${sd==="G"?"gauche":"droite"}</h4><table class="small"><tr><th>#</th><th>Pic</th><th>RFD 0-200</th><th>Montée 20-80</th><th>Cassures</th><th>CV plateau</th><th>Chute fin</th></tr>${it.trials[sd].map((t,i)=>`<tr style="${t.excluded?"opacity:.45":""}"><td>${i+1}${t.excluded?" (exclue)":""}</td><td>${fmtF(t.peak)}</td><td>${Math.round(t.rfd200)}</td><td>${t.shape?.rise!=null?t.shape.rise.toFixed(2)+" s":"—"}</td><td>${t.shape?.breaks??"—"}</td><td>${t.shape?.cv!=null?t.shape.cv.toFixed(1)+" %":"—"}</td><td>${t.shape?.drop!=null?t.shape.drop.toFixed(0)+" %":"—"}</td></tr>`).join("")}</table>`:"").join("")}</details>`}).join("");
  let h=`<div class="card"><div class="row" style="align-items:center"><div style="flex:3"><h2 style="margin:0">Évaluation de force isométrique</h2><div class="muted">${esc(pt.name)} · ${fmtDT(e.date)} · ${items.length} mouvement${items.length>1?"s":""}${bw?` · poids ${bw} kg`:""}${e.kine?` · testé par ${esc(e.kine)}`:""}${e.updated?` · complété le ${fmtDT(e.updated)}`:""}<div class="small muted">Logiciel : ${esc(appvOf(e))}${e.appvUpd&&e.appvUpd!==e.appv?` · complément : ${esc(e.appvUpd)}`:""}</div></div></div>
   <div class="noprint" style="text-align:right;flex:3"><button class="sm" onclick="evEditOpen('${e.id}')">✏ Modifier</button> <button class="sm" onclick="evComplete('${e.id}')">➕ Ajouter des mesures</button> <button class="sm pri" onclick="shareEvalPdf('${e.id}')">📤 Envoyer le PDF</button> <button class="sm" onclick="shareEvalPdf('${e.id}',true)">⬇ PDF</button> <button class="sm bad" onclick="delEval('${e.id}')">Supprimer</button></div></div>
   <label class="noprint" style="display:flex;gap:8px;align-items:center;color:var(--tx);font-size:14px;margin-top:10px"><input type="checkbox" id="evPdfDet" style="width:18px;height:18px"> Inclure le détail par mouvement (courbes, RFD, forme de la montée) dans le PDF</label></div>
   ${e.cons?`<div class="card small">🗣 Consigne : ${esc(e.cons)}</div>`:""}
   <div id="evEdit"></div>
   <div class="card"><h3>Résultats</h3>${sum}</div>
   ${evCmpCard(e)}
   <h3 style="margin:14px 4px 4px">Détail par mouvement</h3>${det}
   <div class="card"><h3>Notes</h3><textarea id="evNotes" rows="3">${esc(e.notes||"")}</textarea></div>
   <div class="noprint" style="text-align:center"><button onclick="go('vEval')">← Évaluation</button></div>`;
  $("#vReport").innerHTML=h;$("#evNotes").onchange=x=>{e.notes=x.target.value;save()};if($("#evCmpSel"))$("#evCmpSel").onchange=x=>{e.cmpId=x.target.value||"none";save();showEvalReport(e.id)};$("#evPdfDet").onchange=x=>{evPdfDetail=x.target.checked};go("vReport")}
/* 08/12 : modifier le rapport avant le PDF (patient, kiné, mouvement, position, côté atteint, notes) ; les mesures ne se modifient pas */
function evEditOpen(id){const e=DB.evals.find(x=>x.id===id);if(!e)return;const pt=DB.patients.find(p=>p.id===e.pid)||{name:""};const items=evItems(e);
  const zSel=(z,k)=>`<select data-k="${k}" class="evZ">${EVMVT.map(([g,a])=>`<optgroup label="${esc(g)}">${a.map(m=>`<option${m===z?" selected":""}>${esc(m)}</option>`).join("")}</optgroup>`).join("")}${EVMVT_ALL.includes(z)?"":`<option selected>${esc(z)}</option>`}</select>`;
  $("#evEdit").innerHTML=`<div class="card" style="border:2px solid var(--blue)"><h3>Modifier le rapport</h3>
   <div class="row"><div style="flex:2"><label>Patient (corrige le nom dans toute sa fiche)</label><input id="evEdName" value="${esc(pt.name)}"></div><div><label>Kiné</label><select id="evEdKine">${["Vincent Brillet","Cédric Peltier"].map(k=>`<option${k===(e.kine||"Vincent Brillet")?" selected":""}>${k}</option>`).join("")}</select></div></div>
   ${items.map((it,k)=>`<div class="row" style="margin-top:8px;align-items:flex-end"><div style="flex:2"><label>Mouvement ${k+1}</label>${zSel(it.zone,k)}</div><div style="flex:2"><label>Position</label><input class="evP" data-k="${k}" value="${esc(it.mvt||"")}" list="evalPos"></div><div><label>Côté atteint</label><select class="evA" data-k="${k}">${[["G","G"],["D","D"],["-","Aucun"]].map(([v,l])=>`<option value="${v}"${(it.aff||"-")===v?" selected":""}>${l}</option>`).join("")}</select></div></div><input class="evN" data-k="${k}" value="${esc(it.notes||"")}" placeholder="Notes de ce mouvement" style="margin-top:6px">`).join("")}
   <p class="small muted">Les mesures ne se modifient pas.</p><div class="row"><button onclick="showEvalReport('${e.id}')">Annuler</button><button class="pri" onclick="evEditSave('${e.id}')">Enregistrer</button></div></div>`;
  $("#evEdit").scrollIntoView({behavior:"smooth"})}
function evEditSave(id){const e=DB.evals.find(x=>x.id===id);if(!e)return;const pt=DB.patients.find(p=>p.id===e.pid);const nm=$("#evEdName").value.trim();if(pt&&nm)pt.name=nm;e.kine=$("#evEdKine").value;
  if(!e.items){e.items=evItems(e)}
  $$("#evEdit .evZ").forEach(x=>e.items[+x.dataset.k].zone=x.value);$$("#evEdit .evP").forEach(x=>e.items[+x.dataset.k].mvt=x.value.trim());$$("#evEdit .evA").forEach(x=>e.items[+x.dataset.k].aff=x.value);$$("#evEdit .evN").forEach(x=>e.items[+x.dataset.k].notes=x.value.trim());
  Object.assign(e,{zone:e.items[0].zone,mvt:e.items[0].mvt,aff:e.items[0].aff});save();try{renderPatients()}catch(_){}toast("Rapport modifié");showEvalReport(id)}
const fmtD=ts=>new Date(ts).toLocaleDateString("fr-FR",{day:"2-digit",month:"2-digit",year:"numeric"});
/* 08/12 : comparaison avec une évaluation précédente du même patient (mouvements de même nom) */
function evCmpList(e){return DB.evals.filter(o=>o.pid===e.pid&&o.id!==e.id&&evItems(o).some(a=>evItems(e).some(b=>b.zone===a.zone))).sort((a,b)=>b.date-a.date)}
function evCmpOther(e){const L=evCmpList(e);if(e.cmpId==="none")return null;return L.find(o=>o.id===e.cmpId)||L.find(o=>o.date<e.date)||null}
function evCmpRows(e,o){const rows=[];evItems(e).forEach(b=>{const a=evItems(o).find(x=>x.zone===b.zone);if(!a)return;const sb=evalSummary(b,e.weight),sa=evalSummary(a,o.weight);
    const sides=(b.aff==="G"||b.aff==="D")?[b.aff]:["G","D"];
    sides.forEach(sd=>{const va=sa[sd]?.bestPk,vb=sb[sd]?.bestPk;rows.push({lbl:b.zone+" "+sd+((b.aff===sd)?" (atteint)":""),a:va!=null?fmtF(va)+" "+uF():"—",b:vb!=null?fmtF(vb)+" "+uF():"—",ev:va&&vb?(vb/va-1)*100:null,pos:a.mvt!==b.mvt?`position : ${a.mvt||"—"} > ${b.mvt||"—"}`:""})});
    if(sa.def!=null||sb.def!=null)rows.push({lbl:(sb.ecart?"Écart":"Déficit"),sub:true,a:sa.def!=null?Math.abs(sa.def).toFixed(0)+" %":"—",b:sb.def!=null?Math.abs(sb.def).toFixed(0)+" %":"—",evPts:sa.def!=null&&sb.def!=null?Math.abs(sb.def)-Math.abs(sa.def):null})});return rows}
function evCmpCard(e){const L=evCmpList(e);if(!L.length)return"";const o=evCmpOther(e);
  const sel=`<select id="evCmpSel" class="noprint"><option value="none"${!o?" selected":""}>Ne pas comparer</option>${L.map(x=>`<option value="${x.id}"${o&&o.id===x.id?" selected":""}>Évaluation du ${fmtD(x.date)} (${evItems(x).filter(a=>evItems(e).some(b=>b.zone===a.zone)).length} mouvement(s) en commun)</option>`).join("")}</select>`;
  if(!o)return `<div class="card"><div class="row" style="align-items:center"><b style="flex:1">Comparer avec</b><div style="flex:3">${sel}</div></div></div>`;
  const rows=evCmpRows(e,o),c=v=>v==null?"var(--mu)":v>0?"var(--ok)":v<0?"var(--bad)":"var(--mu)";
  return `<div class="card"><div class="row" style="align-items:center"><b style="flex:1">Comparer avec</b><div style="flex:3">${sel}</div></div>
   <table style="margin-top:8px"><tr><th>Mouvement</th><th>${fmtD(o.date)}</th><th>${fmtD(e.date)}</th><th>Évolution</th></tr>${rows.map(r=>`<tr${r.sub?' class="small"':''}><td>${r.sub?"&nbsp;&nbsp;":"<b>"}${esc(r.lbl)}${r.sub?"":"</b>"}${r.pos?`<div class="small muted">${esc(r.pos)}</div>`:""}</td><td>${r.a}</td><td>${r.b}</td><td style="font-weight:700;color:${r.sub?c(r.evPts==null?null:-r.evPts):c(r.ev)}">${r.sub?(r.evPts==null?"—":(r.evPts>0?"+":"")+r.evPts.toFixed(0)+" pts"):(r.ev==null?"—":(r.ev>0?"+":"")+r.ev.toFixed(0)+" %")}</td></tr>`).join("")}</table>
   <p class="small muted">Meilleure prise par côté. Seuls les mouvements de même nom sont comparés ; vérifiez que la position est la même.</p></div>`}
function delEval(id){if(!confirm("Supprimer cette évaluation ?"))return;DB.evals=DB.evals.filter(e=>e.id!==id);save();go("vEval")}
function loadJsPDF(){if(window.jspdf)return Promise.resolve();return new Promise((res,rej)=>{const sc=document.createElement("script");sc.src="jspdf.umd.min.js";sc.onload=res;sc.onerror=()=>rej(new Error("jsPDF introuvable"));document.head.appendChild(sc)})}
function evalChartCanvas(it,w,h){const c=document.createElement("canvas");c.width=w;c.height=h;const x=c.getContext("2d");x.fillStyle="#fff";x.fillRect(0,0,w,h);const sc=uF()==="N"?G:1;
  const ser=[];["G","D"].forEach(sd=>{const st=evStats(it.trials[sd]);it.trials[sd].forEach(t=>{if(!t.excluded)ser.push({c:sd==="G"?"#1f6fd1":"#e08a00",best:st&&t===st.best,pts:t.trace.filter(q=>q[0]>=-0.2).map(q=>[q[0]+0.2,q[1]*sc])})})});
  if(!ser.length)return c;const all=ser.flatMap(s=>s.pts),xm=Math.max(...all.map(p=>p[0]))||1,ym=Math.max(...all.map(p=>p[1]))*1.1||1,L=70,B=h-40,T=20,R=w-20,X=v=>L+(R-L)*v/xm,Y=v=>B-(B-T)*clamp(v,0,ym)/ym;
  x.font="22px Helvetica";x.fillStyle="#666";x.strokeStyle="#ddd";x.lineWidth=1;for(let i=0;i<=4;i++){const y=B-(B-T)*i/4;x.beginPath();x.moveTo(L,y);x.lineTo(R,y);x.stroke();x.fillText((ym*i/4).toFixed(0),8,y+7)}
  x.fillText(uF(),L+6,T+20);x.fillText(xm.toFixed(1)+" s",R-70,h-8);x.fillText("0",L,h-8);
  ser.sort((a,b)=>a.best-b.best).forEach(s=>{x.strokeStyle=s.c;x.globalAlpha=s.best?1:0.35;x.lineWidth=s.best?4:2;x.beginPath();s.pts.forEach((p,i)=>i?x.lineTo(X(p[0]),Y(p[1])):x.moveTo(X(p[0]),Y(p[1])));x.stroke()});x.globalAlpha=1;return c}
async function buildEvalPdf(e,detail){await loadJsPDF();const {jsPDF}=window.jspdf;const d=new jsPDF({unit:"mm",format:"a4"});const pt=DB.patients.find(p=>p.id===e.pid)||{name:""};const items=evItems(e),bw=e.weight;
  const clean=t=>String(t).replace(/[–—]/g,"-").replace(/−/g,"-").replace(/[^\x20-\xFF]/g,"");
  const foot=()=>{d.setFontSize(8);d.setTextColor(140);d.text(clean((window.BRAND?BRAND.name+" · "+BRAND.addr+" · ":"")+"Isofeed · Tindeq Progressor"),15,290);d.setTextColor(0);d.setFontSize(10.5)};
  const need=async n=>{if(y+n>280){foot();d.addPage();y=16}};
  let y=window.BRAND?await BRAND.pdfHeader(d,Object.assign(e.kine&&e.kine!=="Vincent Brillet"?{praticien:e.kine+", masseur-kinésithérapeute"}:{},{version:appvOf(e)+(e.appvUpd&&e.appvUpd!==e.appv?" · complément : "+e.appvUpd:"")})):16;
  d.setFont("helvetica","bold");d.setFontSize(16);d.text(clean("Évaluation de force isométrique"),15,y);y+=7;
  d.setFont("helvetica","normal");d.setFontSize(10.5);d.text(clean(`${pt.name} · ${fmtDT(e.date)}${bw?` · Poids : ${bw} kg`:""}${e.kine?` · Testé par : ${e.kine}`:""}`),15,y);y+=5.5;
  if(e.cons){d.text(clean("Consigne : "+e.cons),15,y,{maxWidth:180});y+=5.5}
  y+=3;
  // tableau récapitulatif
  const cx=bw?[17,72,118,138,170,193]:[17,80,130,155,193];
  const head=bw?["Mouvement","Position","G ("+uF()+")","D ("+uF()+")","G / D (N/kg)","Déficit"]:["Mouvement","Position","G ("+uF()+")","D ("+uF()+")","Déficit"];
  d.setFillColor(240,240,240);d.rect(15,y-4.5,180,7,"F");d.setFont("helvetica","bold");d.setFontSize(9.5);head.forEach((t,i)=>d.text(clean(t),cx[i],y,i>=2?{align:"right"}:{}));y+=7;d.setFont("helvetica","normal");
  items.forEach(it=>{const s=evalSummary(it,bw);const z=d.splitTextToSize(clean(it.zone+(it.aff&&it.aff!=="-"?` (atteint ${it.aff})`:"")),bw?53:61),p=d.splitTextToSize(clean(it.mvt||"-"),bw?42:46);const nl=Math.max(z.length,p.length);
    const vals=bw?[s.G?fmtF(s.G.bestPk):"-",s.D?fmtF(s.D.bestPk):"-",`${s.G?s.G.nkg.toFixed(2):"-"} / ${s.D?s.D.nkg.toFixed(2):"-"}`,defTxt(s)]:[s.G?fmtF(s.G.bestPk):"-",s.D?fmtF(s.D.bestPk):"-",defTxt(s)];
    d.text(z,cx[0],y);d.text(p,cx[1],y);vals.forEach((v,i)=>{const last=i===vals.length-1;if(last&&s.def!=null&&s.def>=10){d.setTextColor(200,40,40);d.setFont("helvetica","bold")}d.text(clean(v),cx[i+2],y,{align:"right"});d.setTextColor(0);d.setFont("helvetica","normal")});
    y+=4.6*nl;d.setDrawColor(225);d.line(15,y-2.6,195,y-2.6);y+=1.6;if(y>270){foot();d.addPage();y=16}});
  d.setFontSize(8.5);d.setTextColor(110);d.text(clean("Meilleure prise par côté. Déficit = (côté sain - côté atteint) / côté sain ; sans côté atteint : écart côté faible / côté fort."),15,y+2);d.setTextColor(0);d.setFontSize(10.5);y+=9;
  {const o=evCmpOther(e);if(o){const rows=evCmpRows(e,o);await need(16+rows.length*5.5);d.setFont("helvetica","bold");d.setFontSize(12);d.text(clean("Comparaison avec l'évaluation du "+fmtD(o.date)),15,y);y+=6;d.setFontSize(9.5);
    const cx2=[17,120,150,193];d.setFillColor(240,240,240);d.rect(15,y-4.2,180,6.4,"F");["Mouvement",fmtD(o.date),fmtD(e.date),"Évolution"].forEach((t,i)=>d.text(clean(t),cx2[i],y,i?{align:"right"}:{}));y+=6.2;d.setFont("helvetica","normal");
    rows.forEach(r=>{const ev=r.sub?(r.evPts==null?"-":(r.evPts>0?"+":"")+r.evPts.toFixed(0)+" pts"):(r.ev==null?"-":(r.ev>0?"+":"")+r.ev.toFixed(0)+" %");d.text(clean((r.sub?"   ":"")+r.lbl+(r.pos?" ("+r.pos+")":"")),cx2[0],y,{maxWidth:95});d.text(clean(r.a),cx2[1],y,{align:"right"});d.text(clean(r.b),cx2[2],y,{align:"right"});d.text(clean(ev),cx2[3],y,{align:"right"});d.setDrawColor(225);d.line(15,y+1.8,195,y+1.8);y+=5.4;if(y>275){foot();d.addPage();y=16}});
    d.setFontSize(8.5);d.setTextColor(110);d.text(clean("Mouvements de même nom uniquement ; meilleure prise par côté."),15,y+1);d.setTextColor(0);d.setFontSize(10.5);y+=8}}
  if(detail){for(const it of items){const s=evalSummary(it,bw);const rows=itRows(it,bw);await need(14+rows.length*5.6+80);
      d.setFont("helvetica","bold");d.setFontSize(12);d.text(clean(itLabel(it)+(it.lever?` · bras de levier ${it.lever} cm`:"")),15,y);y+=6;d.setFontSize(10);
      d.setFillColor(240,240,240);d.rect(15,y-4.2,180,6.4,"F");d.text("Gauche",125,y,{align:"right"});d.text("Droite",165,y,{align:"right"});y+=6.2;d.setFont("helvetica","normal");
      rows.forEach(r=>{const f=st=>{if(!st)return"-";try{return r[1](st)}catch(_){return"-"}};d.text(clean(r[0]),17,y);d.text(clean(f(s.G)),125,y,{align:"right"});d.text(clean(f(s.D)),165,y,{align:"right"});d.setDrawColor(225);d.line(15,y+1.8,195,y+1.8);y+=5.6});
      y+=2;const cv=evalChartCanvas(it,1260,450);d.addImage(cv.toDataURL("image/jpeg",0.82),"JPEG",15,y,180,64);y+=68;
      d.setFontSize(9.5);const sh=d.splitTextToSize(clean(`Forme, meilleure prise. G : ${shapeComment(s.G)||"-"}. D : ${shapeComment(s.D)||"-"}.${it.notes?" Notes : "+it.notes:""}`),180);d.text(sh,15,y);y+=sh.length*4.6+5;d.setFontSize(10.5)}
    d.setFontSize(8.5);d.setTextColor(110);d.text(clean("Indices de forme : à interpréter avec la clinique (douleur, appréhension, consigne, installation)."),15,y);d.setTextColor(0);d.setFontSize(10.5);y+=7}
  else{const nt=items.filter(it=>it.notes).map(it=>`${it.zone} : ${it.notes}`);if(nt.length){await need(8+nt.length*5);d.setFont("helvetica","bold");d.text("Notes par mouvement",15,y);y+=5;d.setFont("helvetica","normal");nt.forEach(n=>{const l=d.splitTextToSize(clean(n),180);d.text(l,15,y);y+=l.length*5})}y+=3}
  if(e.notes){const ln=d.splitTextToSize(clean(e.notes),180);await need(8+ln.length*5);d.setFont("helvetica","bold");d.text("Notes",15,y);y+=5;d.setFont("helvetica","normal");d.text(ln,15,y);y+=ln.length*5}
  foot();
  const pages=d.getNumberOfPages();
  for(let page=1;page<=pages;page++){d.setPage(page);d.setFontSize(8);d.setTextColor(140);d.text("Page "+page+" / "+pages,195,290,{align:"right"});}
  d.setTextColor(0);return d.output("blob")}
async function shareEvalPdf(id,dl){const e=DB.evals.find(x=>x.id===id);if(!e)return;try{const pt=DB.patients.find(p=>p.id===e.pid)||{name:"patient"};
  const blob=await buildEvalPdf(e,evPdfDetail);const name=`Evaluation_${(pt.name||"patient").replace(/[^\w\-]+/g,"_")}_${new Date(e.date).toISOString().slice(0,10)}.pdf`;const file=new File([blob],name,{type:"application/pdf"});
  if(!dl&&navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file],title:"Évaluation de force",text:`Évaluation de force isométrique - ${pt.name}`});}
  else{const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);if(!dl)toast("Partage indisponible ici : PDF téléchargé")}
  }catch(err){if(err.name!=="AbortError"){log("PDF",err.message);toast("Erreur PDF : "+err.message)}}}

/* ============ Patients ============ */
function renderPatients(){$("#patientSel").innerHTML=DB.patients.map(p=>`<option value="${p.id}" ${p.id===DB.current?"selected":""}>${esc(p.name)}</option>`).join("")}
$("#patientSel").onchange=e=>{DB.current=e.target.value;save();refreshAll();applyPatientSetup()};
$("#btnPatient").onclick=()=>{const pt=patient();
  modal(`<h3>Patient</h3><label>Nom</label><input id="pmName" value="${esc(pt.name)}"><label>Poids (kg, pour normaliser la force)</label><input id="pmW" type="number" value="${esc(pt.weight)}">
  <div class="row" style="margin-top:14px"><button class="bad" id="pmDel">Supprimer</button><button id="pmNew">+ Nouveau patient</button><button class="pri" id="pmOk">Enregistrer</button></div><button class="ghost sm" style="margin-top:8px" onclick="closeModal()">Fermer</button>`);
  $("#pmOk").onclick=()=>{pt.name=$("#pmName").value||pt.name;pt.weight=$("#pmW").value;save();closeModal();refreshAll()};
  $("#pmNew").onclick=()=>{const n={id:uid(),name:"Nouveau patient",weight:""};DB.patients.push(n);DB.current=n.id;save();closeModal();refreshAll();$("#btnPatient").click()};
  $("#pmDel").onclick=()=>{if(DB.patients.length<2){toast("Il faut au moins un patient");return}if(!confirm(`Supprimer ${pt.name} et toutes ses séances ?`))return;DB.sessions=DB.sessions.filter(s=>s.pid!==pt.id);DB.games=DB.games.filter(g=>g.pid!==pt.id);DB.patients=DB.patients.filter(p=>p.id!==pt.id);DB.current=DB.patients[0].id;save();closeModal();refreshAll()}};

/* ============ Réglages ============ */
function renderSettings(){const s=S();if(window.BF)BF.renderCard($("#bfFolderCard"));if(window.BFSound&&$("#bfSoundCard")){$("#bfSoundCard").innerHTML=BFSound.settingsHTML();BFSound.bind($("#bfSoundCard"),renderSettings)}
  $("#btSupport").innerHTML=(navigator.bluetooth?"✓ Web Bluetooth disponible.":"✗ Web Bluetooth absent : utilisez Chrome sur Android, page en https://.")+(window.isSecureContext?"":" ⚠ Page non sécurisée.");
  ["demo","demoAuto","invert","allDevices","autoTare","beep","voice","zoneSnd","debug"].forEach(k=>{const e=$("#st"+k[0].toUpperCase()+k.slice(1));e.checked=!!s[k];e.onchange=()=>{s[k]=e.checked;save();if(k==="demo"){if(e.checked){if(DEV.mode==="ble")disconnect();startDemo()}else disconnect()}setStatus()}});
  [["trials","stTrials"],["trialDur","stTrialDur"],["trialRest","stTrialRest"]].forEach(([k,id])=>{const e=$("#"+id);e.value=s[k];e.onchange=()=>{s[k]=clamp(+e.value||1,+e.min,+e.max);e.value=s[k];save()}});
  $("#stIdle").value=s.idleMin;$("#stIdle").onchange=e=>{s.idleMin=clamp(+e.target.value||5,1,60);save()};
  $("#stLockMin").value=s.lockMin;$("#stLockMin").onchange=e=>{s.lockMin=clamp(+e.target.value||5,1,120);save()};
  $("#stPinState").innerHTML=s.pinHash?"✓ Code d'accès actif.":"Aucun code d'accès.";$("#stPinDel").style.display=s.pinHash?"":"none";
  $("#stCons").value=s.cons||"";$("#stCons").onchange=e=>{s.cons=e.target.value;save()};
  $("#stLastBk").textContent=DB.lastBackup?`Dernière sauvegarde : ${fmtDT(DB.lastBackup)}`:"Aucune sauvegarde pour l'instant.";
  $("#stSmooth").value=s.smooth;$("#stSmoothV").textContent=Math.round(s.smooth*100)+" %";$("#stSmooth").oninput=e=>{s.smooth=+e.target.value;$("#stSmoothV").textContent=Math.round(s.smooth*100)+" %";save()};
  $$("#stUnit button").forEach(b=>{b.classList.toggle("on",b.dataset.u===s.unit);b.onclick=()=>{s.unit=b.dataset.u;save();renderSettings()}});}
$("#stExport").onclick=backupNow;
$("#stImport").onclick=()=>$("#stFile").click();
$("#stFile").onchange=e=>{const f=e.target.files[0];if(!f)return;f.text().then(t=>{try{const d=JSON.parse(t);if(!d.sessions||!d.patients)throw 0;if(!confirm("Remplacer toutes les données actuelles par cette sauvegarde ?"))return;BFStore.setItem(KEY,t);load();refreshAll();toast("Sauvegarde restaurée")}catch(x){toast("Fichier invalide")}})};
$("#stCsv").onclick=()=>download(`isofeed_seances_${new Date().toISOString().slice(0,10)}.csv`,"﻿"+CSV_HEAD+"\n"+DB.sessions.map(sessCsvRows).join("\n"),"text/csv");
$("#stCopyLog").onclick=()=>{const t=`Isofeed · ${navigator.userAgent}\nBT:${!!navigator.bluetooth} secure:${window.isSecureContext} mode:${DEV.mode} fw:${DEV.ver} rate:${SIG.rate.toFixed(1)}\n`+LOG.join("\n");navigator.clipboard?.writeText(t).then(()=>toast("Journal copié"),()=>modal(`<textarea rows="12">${esc(t)}</textarea><button onclick="closeModal()">Fermer</button>`))};
$("#stPinSet").onclick=()=>{pinMode="set1";pinBuf="";$("#lockScr p.muted").textContent="Nouveau code (4 à 8 chiffres)";$("#pinMsg").textContent="";renderPin();$("#lockScr").classList.add("on")};
$("#stPinDel").onclick=()=>{if(!confirm("Supprimer le code d'accès ?"))return;S().pinHash="";save();renderSettings()};
$("#stBattery").onclick=()=>{if(DEV.mode!=="ble"){toast("Progressor non connecté");return}sendCmd(CMD.BATT)};

/* ============ Navigation / init ============ */
function go(v){$$(".view").forEach(e=>e.classList.toggle("on",e.id===v));$$("#nav button").forEach(b=>b.classList.toggle("on",b.dataset.v===v));
  if(v==="vHistory")renderHistory();if(v==="vProtocols")renderProtocols();if(v==="vGames")renderGames();if(v==="vSettings")renderSettings();if(v==="vSession")renderSessionSetup();if(v==="vLive")setTimeout(sizeLive,30);if(v==="vEval"){renderEval();renderEvalRecord();setTimeout(sizeEval,30)}scrollTo(0,0)}
$$("#nav button").forEach(b=>b.onclick=()=>go(b.dataset.v));
$("#btnConnect").onclick=()=>{if(DEV.mode==="off"){if(S().demo)startDemo();else if(DEV.released||DEV.dev)reconnectLast();else connectBLE()}else disconnect()};
$("#btnTare").onclick=tare;
$("#modal").onclick=e=>{if(e.target.id==="modal")closeModal()};
const db=$("#demoBtn");["pointerdown"].forEach(ev=>db.addEventListener(ev,()=>DEV.demoHold=true));["pointerup","pointerleave","pointercancel"].forEach(ev=>db.addEventListener(ev,()=>DEV.demoHold=false));
function refreshAll(){renderPatients();const act=$(".view.on")?.id||"vSession";go(act==="vReport"?"vHistory":act)}
load();
$("#zones").innerHTML=ZONES.map(z=>`<option value="${esc(z)}">`).join("");
selectProto(S().lastProto);applyPatientSetup();
renderPatients();renderSettings();setStatus();
if(S().demo)startDemo();
if(S().pinHash)lockApp();else afterUnlock();
requestAnimationFrame(drawFrame);
if("serviceWorker" in navigator&&location.protocol==="https:")navigator.serviceWorker.register("sw.js").catch(()=>{});
log("Isofeed prêt. Web Bluetooth :",!!navigator.bluetooth);

window.bfQuit=async()=>{if(RUN.active){RUN.aborted=true;RUN.resolve&&RUN.resolve("abort");RUN.choice&&RUN.choice("abort");await new Promise(r=>setTimeout(r,600))}save();await disconnect()};
