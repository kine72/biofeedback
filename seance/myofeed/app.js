"use strict";
/* =====================================================================
   1. PROTOCOLE PLUX (muscleBAN, Bluetooth classique / SPP)
   Rétro-ingénierie de physioplux GO 1.2.6 (SDK info.plux.api) :
   - START  : [7,1,0,0,0,0,FF,FF,FF,FF,0×6, float32 LE baseFreq, nSources,
               {(code_bits<<6)|port, div LSB, div MSB, chMask,0,0,0,0}…, 0]
   - END    : [9,0]      BATTERY : [4,0]      keep-alive : [1] toutes les 3 s
   - Trames reçues : b0==0 réponse, b0==1 erreur, 2..127 évènement
     (long. = b1+3), b0>=0x80 données (long. = b2+4, CRC-8 0x07 init 0xFF)
   - EMG (port 1, 16 bits) : enveloppe calculée à bord,
     mV = raw / 65535 × 2,5 / 1100 × 1000
   ===================================================================== */
const SPP_UUID = "00001101-0000-1000-8000-00805f9b34fb";
const CRC8 = (() => { const t = new Uint8Array(256); for (let i=0;i<256;i++){let c=i;for(let j=0;j<8;j++)c=(c&0x80)?((c<<1)^0x07)&0xFF:(c<<1)&0xFF;t[i]=c;} return t; })();
function crc8(bytes, n){ let c=0xFF; for(let i=0;i<n;i++) c=CRC8[(c^bytes[i])&0xFF]; return c; }

function buildStart(baseFreq, sources){
  const head=[7,1,0,0,0,0,0xFF,0xFF,0xFF,0xFF,0,0,0,0,0,0];
  const f=new DataView(new ArrayBuffer(4)); f.setFloat32(0, baseFreq, true);
  for(let i=0;i<4;i++) head.push(f.getUint8(i));
  head.push(sources.length);
  const bitsCode={16:2,24:1,32:3};
  for(const s of sources){
    head.push(((bitsCode[s.nBits]||0)<<6)|(s.port&63), s.div&0xFF, (s.div>>8)&0xFF, s.chMask&0xFF, 0,0,0,0);
  }
  head.push(0);
  return new Uint8Array(head);
}

class PluxParser{
  constructor(){ this.buf=new Uint8Array(0); this.stats={frames:0,crc:0,resync:0}; }
  feed(chunk, emit){
    let b; if(this.buf.length){ b=new Uint8Array(this.buf.length+chunk.length); b.set(this.buf); b.set(chunk,this.buf.length);} else b=chunk;
    let i=0;
    while(i<b.length){
      const t=b[i];
      if(t>=0x80){                               // trame de données
        if(b.length-i<3) break;
        const len=b[i+2];
        if(len===0||len>64||len%2){ i++; this.stats.resync++; continue; }
        const n=len+4; if(b.length-i<n) break;
        if(crc8(b.subarray(i,i+n-1), n-1)!==b[i+n-1]){ this.stats.crc++; i++; continue; }
        const seq=((t&0x7F)<<8)|b[i+1]; const vals=[];
        for(let k=0;k<len;k+=2) vals.push(b[i+3+k]|(b[i+4+k]<<8));
        this.stats.frames++; emit({type:"data",seq,vals}); i+=n;
      } else {                                   // réponse / erreur / évènement
        if(b.length-i<2) break;
        const len=b[i+1]; if(len>200){ i++; this.stats.resync++; continue; }
        const n=len+3; if(b.length-i<n) break;
        const fr=b.slice(i,i+n);
        emit({type: t===0?"reply": t===1?"error":"event", code:t, bytes:fr}); i+=n;
      }
    }
    this.buf = i<b.length ? b.slice(i) : new Uint8Array(0);
  }
}

function batteryPercent(raw){
  const v = raw*2.5*0.5/2048*7.98;           // conversion de l'appli d'origine
  if(!(v>3.0&&v<4.5)) return null;
  let x;
  if(v>3.87213) x=(v-4.07956)/-0.070975;
  else if(v>3.72114) x=(v-3.94253)/-0.0286949;
  else if(v>3.63834) x=(v-4.03346)/-0.0410758;
  else { const d=167.6094-(2.967804*(52.76863+v)); x=(-12.94641-Math.sqrt(Math.max(0,d)))/-1.483902; }
  return Math.max(0,Math.min(100,100-(x/9.5)*100));
}
const RAW2MV = raw => raw/65535*2.5/1.1;     // mV

/* ------- Appareil réel : Web Serial (RFCOMM/SPP) ------- */
class SerialDevice{
  constructor(onSample,onStatus,log){ this.real=true; this.onSample=onSample; this.onStatus=onStatus; this.log=log; this.parser=new PluxParser(); this.port=null; this.alive=false; this.lastSeq=null; this.lost=0; this.battery=null; this.waitBattery=false; }
  static supported(){ return "serial" in navigator; }
  async connect(port){
    const opts={filters:[{bluetoothServiceClassId:SPP_UUID}], allowedBluetoothServiceClassIds:[SPP_UUID]};
    if(port) this.port=port;
    else { try{ this.port=await navigator.serial.requestPort(opts); }
    catch(e){ if(e.name==="SecurityError") throw e;
      /* 09/12 : liste vide sur certaines tablettes (service SPP non annoncé après l'appairage) → recherche élargie, sans filtre */
      if(e.name==="NotFoundError"&&!confirm("Aucun capteur trouvé avec le filtre habituel.\nLancer une recherche élargie (tous les appareils Bluetooth appairés) ?\nChoisissez ensuite « MuscleBAN » dans la liste.")) throw e;
      this.log&&this.log("Recherche élargie (sans filtre SPP)");
      this.port=await navigator.serial.requestPort({allowedBluetoothServiceClassIds:[SPP_UUID]}); } }
    this.onStatus("wait","ouverture…");
    await this.port.open({baudRate:115200, bufferSize:4096});
    this.writer=this.port.writable.getWriter();
    this.alive=true; this.readLoop();
    this.ka=setInterval(()=>{ if(settings.keepAlive) this.write([1]); },3000);
    await sleep(300);
    this.waitBattery=true; await this.write([4,0]);
    await sleep(400);
  }
  // Capture Bluetooth de physioplux GO (29/11) : chaque commande part dans une enveloppe [0xAA, longueur, commande…, CRC-8 de la commande].
  // Seul le keep-alive [0x01] part tel quel.
  async write(arr){ const a=arr instanceof Uint8Array?arr:new Uint8Array(arr); let b=a;
    if(a.length>1){ b=new Uint8Array(a.length+3); b[0]=0xAA; b[1]=a.length; b.set(a,2); b[a.length+2]=crc8(a,a.length); }
    try{ await this.writer.write(b); this.log("→ "+hex(b)); }catch(e){ this.log("écriture échouée : "+e.message); } }
  async readLoop(){
    while(this.alive&&this.port.readable){
      this.reader=this.port.readable.getReader();
      try{
        while(true){ const {value,done}=await this.reader.read(); if(done){ this.ended=true; break; } if(value&&value.length){ this.bytes=(this.bytes||0)+value.length; if(settings.debug) this.log("← "+hex(value.subarray(0,48))+(value.length>48?" …":"")); this.parser.feed(value, f=>this.handle(f)); } }
      }catch(e){ this.log("lecture : "+e.message); break; }
      finally{ try{this.reader.releaseLock();}catch(_){} }
      if(this.ended) break;
    }
    if(this.alive){ this.alive=false; clearInterval(this.ka); this.onStatus("off","connexion perdue"); }
  }
  handle(f){
    if(f.type==="data"){
      if(this.lastSeq!==null){ const d=(f.seq-this.lastSeq+32768)%32768; if(d>this.div) this.lost+=Math.round(d/this.div)-1; }
      this.lastSeq=f.seq; this.onSample(f.vals[0], f);
    } else if(f.type==="event"){
      if(f.code===10&&f.bytes.length>=4){ this.setBat(f.bytes[2]|((f.bytes[3]&0x0F)<<8)); }
      else if(f.code===8){ this.log("évènement : déconnexion signalée par le capteur"); }
      else this.log("évènement "+f.code+" : "+hex(f.bytes));
    } else if(f.type==="reply"){
      if(this.waitBattery&&f.bytes.length>=4){ this.waitBattery=false; this.setBat(f.bytes[2]|((f.bytes[3]&0x0F)<<8)); }
      else this.log("réponse : "+hex(f.bytes));
    } else this.log("erreur capteur : "+hex(f.bytes));
  }
  setBat(raw){ const p=batteryPercent(raw); this.battery=p; this.log("batterie brute "+raw+(p!=null?" → "+p.toFixed(0)+" %":"")); }
  async start(div){ this.div=div; this.lastSeq=null; this.lost=0; await this.write(buildStart(1000,[{port:1,nBits:16,chMask:1,div}])); }
  async stop(){ await this.write([9,0]); }
  async probe(){
    const L=m=>this.log("🔎 "+m);
    try{ const inf=this.port.getInfo?this.port.getInfo():{}; L("port : "+JSON.stringify(inf)+" · lecture "+(this.port.readable?"ok":"NON")+" · écriture "+(this.port.writable?"ok":"NON")+" · boucle de lecture "+(this.alive?"active":"arrêtée")); }catch(e){ L("infos port : "+e.message); }
    const tries=[["batterie PLUX",[4,0]],["arrêt PLUX",[9,0]],["version (0x07)",[7]],["état BITalino (0x0B)",[0x0B]],["démarrage PLUX",null]];
    for(const [nm,cmd] of tries){ const b0=this.bytes||0; if(cmd) await this.write(cmd); else await this.start(this.div||RATES[settings.rate]); await sleep(1500); L(nm+" → "+((this.bytes||0)-b0)+" octet(s) reçu(s)"); }
    L("total reçu depuis la connexion : "+(this.bytes||0)+" octet(s)");
  }
  async disconnect(){
    this.alive=false; clearInterval(this.ka);
    try{ await this.stop(); await sleep(150); }catch(_){}
    try{ await this.reader?.cancel(); }catch(_){}
    try{ this.writer?.releaseLock(); }catch(_){}
    try{ await this.port?.close(); }catch(_){}
  }
}

/* ------- Liaison BLE : identifiants et format tirés de physioplux GO 1.2.6 (info.plux.api.bioplux.ble) -------
   Service c566488a-…, caractéristique COMMANDS 4051eb11-… : on y écrit les commandes, et le capteur répond
   sur la MÊME caractéristique par indications, une trame par message, sans longueur ni CRC :
   - données : b0 bit 7 = 1, séquence = ((b0&0x7F)<<8)|b1 (gros-boutiste), puis échantillons 16 bits petit-boutistes
   - réponse : b0 = 0 (batterie : niveau = b1 | (b2&0x0F)<<8)   - évènement : b0 ≥ 2
   - START de plus de 20 octets envoyé en deux écritures (20 + reste) espacées de 250 ms. */
const PLUX_SVC="c566488a-0882-4e1b-a6d0-0b717e652234", PLUX_CMD="4051eb11-bf0a-4c74-8730-a48f4193fcea", PLUX_FRAMES="40fdba6b-672e-47c4-808a-e529adff3633";
class BleDevice{
  constructor(onSample,onStatus,log){ this.onSample=onSample; this.onStatus=onStatus; this.log=log; this.parser={stats:{frames:0,crc:0,resync:0}}; this.port=null; this.alive=false; this.lastSeq=null; this.lost=0; this.battery=null; this.real=true; this.bytes=0; this.q=Promise.resolve(); }
  static supported(){ return !!navigator.bluetooth; }
  async connect(device){
    if(device) this.port=device;
    else this.port=await navigator.bluetooth.requestDevice({filters:[{services:[PLUX_SVC]},{namePrefix:"MuscleBAN"},{namePrefix:"muscleBAN"},{namePrefix:"BITalino"}],optionalServices:[PLUX_SVC,0x180A,0x180F]});
    if(!this.port._h){ this.port.addEventListener("gattserverdisconnected",()=>{ if(this.alive){ this.alive=false; this.onStatus("off","connexion perdue"); } }); this.port._h=1; }
    this.onStatus("wait","ouverture…");
    const srv=await this.port.gatt.connect(); const svc=await srv.getPrimaryService(PLUX_SVC);
    this.cmd=await svc.getCharacteristic(PLUX_CMD);
    this.cmd.addEventListener("characteristicvaluechanged",e=>this.onFrame(new Uint8Array(e.target.value.buffer.slice(e.target.value.byteOffset,e.target.value.byteOffset+e.target.value.byteLength))));
    await this.cmd.startNotifications();
    try{ const fr=await svc.getCharacteristic(PLUX_FRAMES); if(fr.properties.notify||fr.properties.indicate){ fr.addEventListener("characteristicvaluechanged",e=>{ const v=new Uint8Array(e.target.value.buffer.slice(e.target.value.byteOffset,e.target.value.byteOffset+e.target.value.byteLength)); this.bytesFr=(this.bytesFr||0)+v.length; this.bytes+=v.length; if(settings.debug&&(this.bytesFr<200)) this.log("F← "+hex(v.subarray(0,24))); if(this.onFr) this.onFr(v); }); await fr.startNotifications(); } }catch(_){}
    this.alive=true; this.log("BLE connecté : "+(this.port.name||"capteur"));
    // même enchaînement que physioplux GO : version, description, identifiant, puis batterie
    await sleep(200); await this.write([3,0]); await sleep(250); await this.write([3,1]); await sleep(250); await this.write([3,3]); await sleep(250);
    this.waitBattery=true; await this.write([4,0]); await sleep(300);
  }
  onFrame(v){ if(!v.length) return; this.bytes+=v.length; if(settings.debug) this.log("← "+hex(v.subarray(0,24)));
    const b0=v[0];
    if(b0&0x80){ if(v.length<4) return; const seq=((b0&0x7F)<<8)|v[1]; const vals=[]; for(let i=2;i+1<v.length;i+=2) vals.push(v[i]|(v[i+1]<<8));
      this.parser.stats.frames++;
      if(this.lastSeq!==null){ const d=(seq-this.lastSeq+32768)%32768; if(this.div&&d>this.div) this.lost+=Math.round(d/this.div)-1; }
      this.lastSeq=seq; this.onSample(vals[0],{type:"data",seq,vals}); }
    else if(b0<2){ if(b0===0&&this.waitBattery&&v.length>=3&&v.length<=6){ this.waitBattery=false; const raw=v[1]|((v[2]&0x0F)<<8); const p=batteryPercent(raw); this.battery=p; this.log("batterie brute "+raw+(p!=null?" → "+p.toFixed(0)+" %":"")); } else { const t=Array.from(v.subarray(1)).every(x=>x>=32&&x<127)?" « "+String.fromCharCode(...v.subarray(1))+" »":""; this.log((b0?"erreur":"réponse")+" : "+hex(v)+t); } }
    else this.log("évènement "+b0+" : "+hex(v));
  }
  write(arr){ const b=arr instanceof Uint8Array?arr:new Uint8Array(arr);
    this.q=this.q.then(async()=>{ try{ if(this.cmd.writeValueWithResponse) await this.cmd.writeValueWithResponse(b); else await this.cmd.writeValue(b); this.log("→ "+hex(b)); }catch(e){ this.log("écriture échouée : "+e.message); } });
    return this.q; }
  async start(div){ this.div=div; this.lastSeq=null; this.lost=0; const c=buildStart(1000,[{port:1,nBits:16,chMask:1,div}]);
    // Le capteur traite chaque écriture BLE comme une commande : on envoie le START d'un seul bloc (Chrome négocie un MTU assez grand).
    // Repli : en deux morceaux comme physioplux GO, si aucune donnée n'arrive.
    const mode=settings.bleSplit?"split":"one"; const f0=this.parser.stats.frames;
    if(mode==="one") await this.write(c); else { await this.write(c.slice(0,20)); await sleep(250); await this.write(c.slice(20)); }
    await sleep(1500);
    if(this.parser.stats.frames===f0&&this.alive){ this.log("aucune donnée avec le démarrage « "+(mode==="one"?"un bloc":"deux morceaux")+" » : essai de l'autre façon");
      await this.write([9,0]); await sleep(300);
      if(mode==="one"){ await this.write(c.slice(0,20)); await sleep(250); await this.write(c.slice(20)); } else await this.write(c);
      await sleep(1500); if(this.parser.stats.frames>f0){ settings.bleSplit=mode==="one"; saveSettings(); this.log("✓ données reçues : réglage mémorisé"); } else this.log("toujours aucune donnée après le démarrage"); } }
  async stop(){ await this.write([9,0]); }
  quickRelease(){ try{ this.cmd&&this.cmd.writeValueWithoutResponse&&this.cmd.writeValueWithoutResponse(new Uint8Array([9,0])); }catch(_){} try{ this.alive=false; this.port.gatt.disconnect(); }catch(_){} }
  async disconnect(){ const was=this.alive; this.alive=false; try{ if(was) { await this.stop(); await sleep(150); } }catch(_){} try{ this.port?.gatt?.disconnect(); }catch(_){} }
  async probe(){ const L=m=>this.log("🔎 "+m); settings.debug=true; L("BLE · "+(this.port?.name||"?")+" · connecté "+(this.port?.gatt?.connected?"oui":"non"));
    const send=async(b,noResp)=>{ try{ if(noResp&&this.cmd.writeValueWithoutResponse) await this.cmd.writeValueWithoutResponse(new Uint8Array(b)); else await this.cmd.writeValueWithResponse(new Uint8Array(b)); }catch(e){ L("écriture "+hex(b)+" : "+e.message); } };
    const tries=[["arrêt",[9,0]],["version",[3,0]],["description",[3,1]],["identifiant",[3,3]],["batterie",[4,0]],["capteurs",[1,0]],["heure",[2,0]],["batterie sans accusé",[4,0],1],["version sans accusé",[3,0],1]];
    for(const [nm,b,nr] of tries){ const b0=this.bytes; await send(b,nr); await sleep(1200); L(nm+" ("+hex(b)+") → "+(this.bytes-b0)+" octet(s)"); }
    const c=buildStart(1000,[{port:1,nBits:16,chMask:1,div:this.div||RATES[settings.rate]}]);
    for(const [nm,fn] of [["démarrage un bloc",async()=>send(Array.from(c))],["démarrage 2 morceaux",async()=>{ await send(Array.from(c.slice(0,20))); await sleep(250); await send(Array.from(c.slice(20))); }],["démarrage un bloc sans accusé",async()=>send(Array.from(c),1)]]){
      const b0=this.bytes, f0=this.parser.stats.frames; await fn(); await sleep(3000); L(nm+" → "+(this.bytes-b0)+" octet(s), "+(this.parser.stats.frames-f0)+" trame(s) de données"); await send([9,0]); await sleep(600); }
    // Hypothèse : en BLE, le capteur parle le protocole BITalino (commandes d'un octet, données sur la caractéristique FRAMES)
    L("— essai protocole BITalino (commandes d'un octet) —");
    for(const [nm,b] of [["arrêt",[0x00]],["version",[0x07]],["état",[0x0B]],["fréquence 1000 Hz",[0xC3]],["démarrage canal 1",[0x05]]]){ const b0=this.bytes, f0=this.bytesFr||0; await send(b); await sleep(nm.startsWith("démarrage")?3000:1200); L(nm+" ("+hex(b)+") → "+(this.bytes-b0)+" octet(s) dont "+((this.bytesFr||0)-f0)+" sur FRAMES"); }
    { const f0=this.bytesFr||0; await send([0xC3]); await sleep(300); await send([0x3D]); await sleep(3000); L("démarrage 6 canaux (3d) → "+((this.bytesFr||0)-f0)+" octet(s) sur FRAMES"); }
    await send([0x00]);
    L("total reçu depuis la connexion : "+this.bytes+" octet(s)"); }
}
function useBle(){ return settings.link!=="serial" && BleDevice.supported(); }
function linkSupported(){ return BleDevice.supported()||SerialDevice.supported(); }

/* ------- Essai BLE (le muscleBAN BE est donné « Bluetooth Low Energy » par sa fiche technique) ------- */
const BLE_CANDIDATES=["c566488a-0882-4e1b-a6d0-0b717e652234","6e400001-b5a3-f393-e0a9-e50e24dcca9e","0000ffe0-0000-1000-8000-00805f9b34fb","0000fff0-0000-1000-8000-00805f9b34fb","49535343-fe7d-4ae5-8fa9-9fafd205e455",0x180F,0x180A,0x1800,0x1801];
async function bleProbe(){
  const L=m=>log("[BLE] "+m);
  if(!navigator.bluetooth){ L("Web Bluetooth absent dans ce navigateur."); return; }
  let dev; try{ dev=await navigator.bluetooth.requestDevice({acceptAllDevices:true, optionalServices:BLE_CANDIDATES}); }catch(e){ L("choix annulé ou refusé : "+e.name+" "+e.message); return; }
  L("appareil : "+(dev.name||"(sans nom)")+" · id "+dev.id);
  let srv; try{ srv=await dev.gatt.connect(); L("connecté en BLE ✓"); }catch(e){ L("connexion BLE impossible : "+e.message); return; }
  let svcs=[]; try{ svcs=await srv.getPrimaryServices(); }catch(e){ L("services : "+e.message); }
  L(svcs.length+" service(s) reconnu(s) parmi les candidats");
  let got=0; const writers=[];
  for(const sv of svcs){ let chs=[]; try{ chs=await sv.getCharacteristics(); }catch(e){}
    L("service "+sv.uuid+" : "+chs.length+" caractéristique(s)");
    for(const c of chs){ const pr=c.properties; const f=["read","write","writeWithoutResponse","notify","indicate"].filter(k=>pr[k]).join(",");
      L("  · "+c.uuid+" ["+f+"]");
      if(pr.notify||pr.indicate){ try{ c.addEventListener("characteristicvaluechanged",e=>{ const v=new Uint8Array(e.target.value.buffer); got+=v.length; L("← "+c.uuid.slice(0,8)+" "+hex(v.subarray(0,32))); }); await c.startNotifications(); }catch(e){ L("    notifications refusées : "+e.message); } }
      if(pr.write||pr.writeWithoutResponse) writers.push(c);
      if(pr.read){ try{ const v=new Uint8Array((await c.readValue()).buffer); L("    lu : "+hex(v.subarray(0,24))); }catch(e){} }
    } }
  for(const c of writers){ for(const cmd of [[4,0],Array.from(buildStart(1000,[{port:1,nBits:16,chMask:1,div:RATES[settings.rate]}]))]){
      try{ const b=new Uint8Array(cmd); if(c.properties.write&&c.writeValueWithResponse) await c.writeValueWithResponse(b); else await c.writeValueWithoutResponse(b); L("→ "+c.uuid.slice(0,8)+" "+hex(b.subarray(0,12))+(b.length>12?" …":"")); }catch(e){ L("écriture "+c.uuid.slice(0,8)+" : "+e.message); }
      await sleep(1500); } }
  L("total reçu en BLE : "+got+" octet(s)");
  try{ for(const c of writers) await (c.writeValueWithoutResponse?c.writeValueWithoutResponse(new Uint8Array([9,0])):null); }catch(e){}
  try{ dev.gatt.disconnect(); }catch(e){}
}

/* ------- Simulateur : fabrique de vraies trames PLUX (teste le parseur) ------- */
class DemoDevice{
  constructor(onSample,onStatus,log,phase){ this.onSample=onSample; this.onStatus=onStatus; this.log=log; this.parser=new PluxParser(); this.phase=phase||0; this.seq=0; this.level=0; this.battery=82; this.lost=0; this.env=0; }
  async connect(){ await sleep(400); }
  async start(div){
    this.div=div; clearInterval(this.t); const hz=1000/div;
    this.t=setInterval(()=>{
      const press = demo.pressing ? 1 : 0;
      const target = press ? (0.55+0.15*Math.sin(perf()/700+this.phase)) : 0;
      this.env += (target-this.env)*(press?0.18:0.12)*(20/hz);
      const mv = 0.012 + this.env*0.62 + Math.abs(gauss())*0.006*(1+this.env*4);
      const raw = Math.max(0,Math.min(65535,Math.round(mv*1.1/2.5*65535)));
      this.seq=(this.seq+div)%32768;
      const fr=new Uint8Array(6); fr[0]=0x80|(this.seq>>8); fr[1]=this.seq&0xFF; fr[2]=2; fr[3]=raw&0xFF; fr[4]=raw>>8; fr[5]=crc8(fr,5);
      this.parser.feed(fr, f=>{ if(f.type==="data") this.onSample(f.vals[0],f); });
    },1000/hz);
  }
  async stop(){ clearInterval(this.t); }
  async disconnect(){ clearInterval(this.t); }
}

/* =====================================================================
   2. ÉTAT, RÉGLAGES, TRAITEMENT DU SIGNAL
   ===================================================================== */
const sleep = ms=>new Promise(r=>setTimeout(r,ms));
const perf = ()=>performance.now();
const hex = a=>Array.from(a,x=>x.toString(16).padStart(2,"0")).join(" ");
const gauss = ()=>{ let u=0,v=0; while(!u)u=Math.random(); while(!v)v=Math.random(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v); };
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const $ = s=>document.querySelector(s);
const store = { get(k,d){ try{ const v=BFStore.getItem("myofeed."+k); return v?JSON.parse(v):d; }catch(_){ return d; } }, set(k,v){ try{ BFStore.setItem("myofeed."+k, JSON.stringify(v)); }catch(_){} } };

const RATES = {5:200,10:100,20:50,25:40,50:20};
const settings = Object.assign({ link:"serial", rate:20, smooth:0.35, sound:true, sonify:false, keepAlive:true, debug:false, lo:40, hi:70, goal:"reach", labelA:"Capteur A", labelB:"Capteur B",
  seriesReps:5, seriesHold:45, seriesRest:90, seriesSets:1, seriesSetRest:120, rocketProfile:"plateaux", rocketWidth:12, rocketDur:60,
  calTrials:1, endRest:120, amiFlashDur:20, amiFlashHi:60, amiFlashLo:20, amiSets:1, amiHoldTgt:70, amiHoldDur:10, amiRest:30, repThr:70, repLoss:15, repRest:60, repMin:9, repRelax:10, repScale:"30", ctrl:"0", ctrlDrop:15, ctrlRise:10, endCmv:true, seriesView:"ring", idleMin:5, lockMin:5, pinHash:"" }, store.get("settings",{}));
if(!settings.v2){ settings.goal="above"; settings.lo=70; settings.calTrials=1; settings.v2=true; store.set("settings",settings); }
if(settings.seriesView==="simple") settings.seriesView="curve";
if(!settings.v3view){ settings.seriesView="big"; settings.v3view=true; try{ store.set("settings",settings); }catch(_){} }
if(settings.linkV!==2){ settings.link="serial"; settings.linkV=2; try{ store.set("settings",settings); }catch(_){} }
const saveSettings=()=>store.set("settings",fastMode.prev?Object.assign({},settings,{rate:fastMode.prev}):settings);
/* 50 Hz automatique pour l'explosivité : bascule pendant la séance, retour à la fréquence habituelle à la fin ; repli si le capteur n'envoie rien à 50 Hz */
const fastMode={prev:0};
async function fastOn(){ if(fastMode.prev||settings.rate>=50||!connected().some(s=>s.dev&&s.dev.start)) return; fastMode.prev=settings.rate; settings.rate=50; try{ await restartStreams(); }catch(_){ }
  toast("Explosivité : acquisition passée à 50 Hz pour la séance");
  setTimeout(async()=>{ if(!fastMode.prev) return; const s=connected()[0]; if(s&&s.measHz<20){ const pr=fastMode.prev; fastMode.prev=0; settings.rate=pr; try{ await restartStreams(); }catch(_){ } toast("50 Hz non reçu par le capteur : retour à "+pr+" Hz (temps interpolé)",5000); } },4500); }
async function fastOff(){ if(!fastMode.prev) return; settings.rate=fastMode.prev; fastMode.prev=0; try{ await restartStreams(); }catch(_){ } }

const demo = { on:false, pressing:false };
const logLines=[];
function log(s){ const t=new Date().toLocaleTimeString(); logLines.push(t+"  "+s); if(logLines.length>400) logLines.shift(); const el=$("#logbox"); if(el){ el.textContent=logLines.join("\n"); el.scrollTop=1e9; } }

function makeSensor(id,color){
  return { id, color, dev:null, state:"off", mv:0, raw:0, ema:0, rest:0, mvc:0, pct:0, autoRef:0.05, centered:false,
    hist:[], frames:0, rateT0:0, rateN:0, measHz:0, peak:0 };
}
const S=[makeSensor("A","#38bdf8"), makeSensor("B","#f472b6")];
const connected=()=>S.filter(s=>s.state==="on");

function onSample(s, raw){
  s.raw=raw; s.frames++;
  const now=perf();
  if(!s.rateT0) s.rateT0=now; s.rateN++;
  if(now-s.rateT0>2000){ s.measHz=s.rateN*1000/(now-s.rateT0); s.rateT0=now; s.rateN=0; }
  let mv = s.centered ? Math.abs(raw/65535-0.5)*2.5/1.1 : RAW2MV(raw);
  s.mv = mv;
  const v = Math.max(0, mv - s.rest);
  const a = 1 - settings.smooth*0.85;            // lissage
  s.ema = s.ema + (v - s.ema)*a;
  if(!s.mvc){ s.autoRef=Math.max(s.autoRef*0.9995, s.ema, 0.03); }
  const ref = s.mvc || s.autoRef;
  s.pct = s.ema/ref*100;
  s.hist.push({t:now, p:s.pct});
  while(s.hist.length && now-s.hist[0].t>30000) s.hist.shift();
  if(cal.active) cal.onSample(s);
  recorder.onSample(s, now);
}

async function connectSensor(i,port){
  const s=S[i];
  if(s.state!=="off"){ s.intentional=true; await disconnectSensor(i); return; }
  s.intentional=false;
  audio.unlock();
  const useDemo = demo.on || !linkSupported();
  if(!useDemo && !window.isSecureContext){ toast("L'accès Bluetooth exige une page en HTTPS."); return; }
  const status=(st,msg)=>{ s.state=st; s.msg=msg; renderChips(); if(st==="off"&&msg==="connexion perdue"&&!s.intentional) onLost(i); };
  const dev = useDemo ? new DemoDevice(raw=>onSample(s,raw),status,log,i*1.7) : new (useBle()?BleDevice:SerialDevice)(raw=>onSample(s,raw),status,m=>log("["+s.id+"] "+m));
  s.dev=dev; status("wait","connexion…");
  try{
    await dev.connect(port);
    await dev.start(RATES[settings.rate]);
    if(!useDemo){ s.lastPort=dev.port; } $("#startScr").classList.remove("show"); hideBar();
    s.ema=0; s.hist=[]; s.frames=0; s.rateT0=0;
    status("on", useDemo?"démo":"connecté"); try{ renderAside(); }catch(_){}
    if(useDemo){ demo.on=true; showDemoUI(); }
    restoreCalibration(s);
    keepAwake();
    setTimeout(()=>{ if(s.state==="on"&&s.frames===0&&!useDemo){ toast("Connecté mais aucune donnée reçue. Ouvrez Réglages › Journal."); } },3000);
  }catch(e){
    log("["+s.id+"] échec : "+e.message); status("off","échec");
    if(e.name!=="NotFoundError"&&!port) toast("Connexion impossible : "+e.message+(String(e.message).match(/open|connect|Bluetooth/i)?" (capteur peut-être connecté à l'autre tablette)":"")); s.dev=null;
  }
}
async function disconnectSensor(i){ const s=S[i]; if(s.dev?.port) s.lastPort=s.dev.port; try{ await s.dev?.disconnect(); }catch(_){} s.dev=null; s.state="off"; s.msg="déconnecté"; renderChips(); if(!connected().length&&demo.on){ demo.on=false; showDemoUI(); } }
async function restartStreams(){ for(const s of connected()){ await s.dev.stop(); await sleep(150); await s.dev.start(RATES[settings.rate]); } }

function renderChips(){
  ["A","B"].forEach((id,i)=>{
    const s=S[i], el=$("#chip"+id);
    el.className="chip "+(s.state==="on"?"on":s.state==="wait"?"wait":"");
    el.querySelector("[data-lbl]").textContent= i?settings.labelB:settings.labelA;
    let sub = s.msg || (i?"optionnel":"déconnecté");
    if(s.state==="on"){ const b=s.dev?.battery; sub=(s.mvc?"CMV ✓":"non calibré")+(b!=null?" · 🔋"+Math.round(b)+" %":"")+(s.measHz?" · "+s.measHz.toFixed(0)+" Hz":""); }
    el.querySelector("[data-sub]").textContent=sub;
    el.querySelector("button").textContent= s.state==="off"?"Connecter":"Déconnecter";
  });
}
setInterval(renderChips,2000);

/* -------- Coupure, reconnexion, libération du capteur -------- */
async function onLost(i){ const s=S[i]; const port=s.dev?.port||s.lastPort; log("["+s.id+"] connexion perdue : tentative de reconnexion");
  const was=series.running&&!series.paused; if(series.running){ series.paused=true; series.lostDuring=(series.lostDuring||0)+1; series.lostPhase=series.phase; }
  if(rocket.running) stopRocket(false);
  const delays=[500,1000,2000,3000,4000,5000,7000,9000];
  for(let k=0;k<delays.length;k++){ if(s.intentional) return; s.state="wait"; s.msg="reconnexion…"; renderChips();
    banner(`⚠ ${s.id==="A"?settings.labelA:settings.labelB} : Bluetooth coupé, reconnexion… (essai ${k+1}/${delays.length})${series.running?" · série en pause":""}`,"",[["Annuler",()=>{ s.intentional=true; s.state="off"; s.msg="déconnecté"; renderChips(); hideBar(); }]]);
    await sleep(delays[k]); if(s.intentional) return;
    try{ try{ await s.dev?.disconnect(); }catch(_){} s.state="off"; await connectSensor(i,port); if(s.state==="on"){ afterReco(i); return; } }catch(e){ log("["+s.id+"] essai "+(k+1)+" : "+e.message); }
  }
  s.state="off"; s.msg="perdu"; renderChips();
  banner("Le muscleBAN ne répond plus. Vérifiez qu'il est allumé, puis :","err",[["Réessayer",()=>onLost(i)],["Choisir le capteur",()=>connectSensor(i)]]); }
function afterReco(i){ if(series.running&&series.paused){ const restart=["hold","ctrl","end"].includes(series.lostPhase);
    banner(restart?"Reconnecté ✓ La répétition coupée va recommencer.":"Reconnecté ✓","ok",[["▶ Reprendre",()=>{ if(restart&&series.phase===series.lostPhase){ series.tPhase=0; if(series.phase==="hold") series.cur=newCur(); series.buf=[]; } series.paused=false; hideBar(); }]]); }
  else banner("Reconnecté ✓","ok",[],2500); }
async function releaseAll(reason){ let any=false; for(let i=0;i<2;i++){ const s=S[i]; if(s.state==="on"&&s.dev&&s.dev.real){ s.intentional=true; await disconnectSensor(i); any=true; } }
  if(any){ log("Capteur libéré : "+reason); banner("Capteur libéré ("+reason+") : disponible pour l'autre tablette.","",[["↻ Reconnecter",reconnectLast]]); } }
async function knownPort(){ if(S[0].lastPort) return S[0].lastPort; if(useBle()){ if(!navigator.bluetooth.getDevices) return null; try{ const ds=await navigator.bluetooth.getDevices(); return ds.find(d=>/muscleban|plux|bitalino/i.test(d.name||""))||null; }catch(_){ return null; } } if(!navigator.serial?.getPorts) return null; try{ const ps=await navigator.serial.getPorts(); return ps.find(p=>{ try{ return p.getInfo().bluetoothServiceClassId; }catch(_){ return false; } })||ps[0]||null; }catch(_){ return null; } }
async function reconnectLast(){ const p=await knownPort(); if(!p){ connectSensor(0); return; } banner("Connexion au muscleBAN…"); S[0].state="off"; await connectSensor(0,p); if(S[0].state==="on") banner("Reconnecté ✓","ok",[],2500); else banner("Le capteur ne répond pas : allumé ? libre (pas connecté à l'autre tablette) ?","err",[["Réessayer",reconnectLast],["Choisir le capteur",()=>connectSensor(0)]]); }
let lastAct=Date.now(), hiddenAt=0, hideT=null;
["pointerdown","keydown"].forEach(ev=>addEventListener(ev,()=>lastAct=Date.now(),true));
const busy=()=>(typeof ami!=="undefined"&&ami.running)||series.running||rocket.running||!!recorder.cur||cal.active||(typeof game!=="undefined"&&game.running);
document.addEventListener("visibilitychange",()=>{ if(document.hidden){ hiddenAt=Date.now(); clearTimeout(hideT); hideT=setTimeout(()=>releaseAll("appli en arrière-plan"),busy()?300000:5000); }
  else { clearTimeout(hideT); if(settings.pinHash&&hiddenAt&&Date.now()-hiddenAt>settings.lockMin*60000) lockApp(); hiddenAt=0; } });
addEventListener("pagehide",()=>{ for(const s of S){ if(s.state==="on"&&s.dev&&s.dev.real){ s.intentional=true; if(s.dev.quickRelease){ s.dev.quickRelease(); } else { try{ s.dev.writer.write(new Uint8Array([9,0])); }catch(_){} try{ s.dev.port.close(); }catch(_){} } } } });
setInterval(()=>{ const sig=S.some(s=>s.state==="on"&&s.pct>20&&s.mvc); if(sig) lastAct=Date.now(); if(S.some(s=>s.state==="on"&&s.dev&&s.dev.real)&&!busy()&&Date.now()-lastAct>settings.idleMin*60000) releaseAll(settings.idleMin+" min sans activité"); },20000);
/* -------- Écran de démarrage, code d'accès, sauvegarde -------- */
async function showStart(){ const p=await knownPort(); $("#ssReco").style.display=p?"block":"none"; $("#ssInfo").textContent=linkSupported()?"":"⚠ Web Serial indisponible : Chrome Android 138+ requis, page en https."; $("#startScr").classList.add("show"); }
$("#ssConn").onclick=()=>{ audio.unlock(); connectSensor(0); };
$("#ssReco").onclick=()=>{ audio.unlock(); reconnectLast(); };
$("#ssDemo").onclick=()=>{ audio.unlock(); demo.on=true; $("#startScr").classList.remove("show"); connectSensor(0); };
$("#ssSkip").onclick=()=>$("#startScr").classList.remove("show");
async function hashPin(pin){ try{ const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("myofeed:"+pin)); return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join(""); }catch(_){ let h=5381; for(const c of "myofeed:"+pin) h=(h*33+c.charCodeAt(0))>>>0; return "d"+h; } }
let pinBuf="", pinMode="unlock", pinNew="";
function renderPin(){ $("#pinDots").textContent="●".repeat(pinBuf.length)+"○".repeat(Math.max(0,4-pinBuf.length)); }
$("#pinPad").innerHTML=[1,2,3,4,5,6,7,8,9,"⌫",0,"✓"].map(k=>`<button data-k="${k}">${k}</button>`).join("");
document.querySelectorAll("#pinPad button").forEach(b=>b.onclick=async()=>{ const k=b.dataset.k; if(k==="⌫") pinBuf=pinBuf.slice(0,-1); else if(k==="✓") await pinSubmit(); else if(pinBuf.length<8) pinBuf+=k; renderPin(); });
async function pinSubmit(){ if(pinBuf.length<4){ $("#pinMsg").textContent="4 chiffres minimum"; return; }
  if(pinMode==="unlock"){ if(await hashPin(pinBuf)===settings.pinHash){ $("#lockScr").classList.remove("show"); pinBuf=""; $("#pinMsg").textContent=""; afterUnlock(); } else { $("#pinMsg").textContent="Code incorrect"; pinBuf=""; } }
  else if(pinMode==="set1"){ pinNew=pinBuf; pinBuf=""; pinMode="set2"; $("#pinTitle").textContent="Confirmez le nouveau code"; }
  else if(pinMode==="set2"){ if(pinBuf===pinNew){ settings.pinHash=await hashPin(pinBuf); saveSettings(); toast("Code enregistré"); $("#lockScr").classList.remove("show"); } else { $("#pinMsg").textContent="Les deux codes diffèrent"; pinMode="set1"; $("#pinTitle").textContent="Nouveau code"; } pinBuf=""; }
  renderPin(); }
function lockApp(){ if(!settings.pinHash) return; pinMode="unlock"; pinBuf=""; $("#pinTitle").textContent="Code d'accès"; $("#pinMsg").textContent=""; renderPin(); $("#lockScr").classList.add("show"); }
function afterUnlock(){ if(afterUnlock.done) return; afterUnlock.done=true; if(!connected().length&&!new URLSearchParams(location.search).has("demo")) showStart(); backupReminder(); }
function allData(){ const o={}; for(let k=0;k<BFStore.length;k++){ const key=BFStore.key(k); if(key.startsWith("myofeed.")) o[key]=BFStore.getItem(key); } return o; }
async function backupNow(){ const name="myofeed_sauvegarde_"+new Date().toISOString().slice(0,10)+".json"; const txt=JSON.stringify(allData()); const file=new File([txt],name,{type:"application/json"});
  try{ if(navigator.canShare&&navigator.canShare({files:[file]})) await navigator.share({files:[file],title:"Sauvegarde Myofeed"}); else { const a=document.createElement("a"); a.href=URL.createObjectURL(file); a.download=name; a.click(); }
    store.set("lastBackup",Date.now()); hideBar(); toast("Sauvegarde faite"); }catch(e){ if(e.name!=="AbortError") toast("Sauvegarde : "+e.message); } }
function restoreBackup(){ const inp=document.createElement("input"); inp.type="file"; inp.accept=".json"; inp.onchange=()=>{ const f=inp.files[0]; if(!f) return; f.text().then(t=>{ try{ const o=JSON.parse(t); if(!Object.keys(o).some(k=>k.startsWith("myofeed."))) throw 0; if(!confirm("Remplacer les données actuelles par cette sauvegarde ?")) return; Object.keys(allData()).forEach(k=>BFStore.removeItem(k)); Object.entries(o).forEach(([k,v])=>BFStore.setItem(k,v)); toast("Sauvegarde restaurée : rechargement…"); setTimeout(()=>location.reload(),800); }catch(_){ toast("Fichier invalide"); } }); }; inp.click(); }
function backupReminder(){ if(window.BF&&BF.ok()) return; if(!recorder.activities.length) return; const lb=store.get("lastBackup",0); const d=lb?Math.floor((Date.now()-lb)/864e5):null; if(d===null||d>=7) setTimeout(()=>banner(d===null?"Aucune sauvegarde des données pour l'instant.":"Dernière sauvegarde il y a "+d+" jours.","",[["💾 Sauvegarder (Drive, mail…)",backupNow]]),1200); }
/* -------- Calibration : repos + CMV -------- */
function calKey(s){ return "cal."+(($("#patient").value||"_").trim().toLowerCase())+"."+s.id; }
function restoreCalibration(s){ const c=store.get(calKey(s),null); if(c&&c.mvc){ s.rest=c.rest; s.mvc=c.mvc; s.centered=!!c.centered; toast("Calibration retrouvée pour "+($("#patient").value||"ce poste")+" ("+s.id+")"); } }
const cal = {
  active:false, step:0, buf:{}, results:{},
  onSample(s){ (this.buf[s.id] ||= []).push({t:perf(), mv:s.mv, raw:s.raw}); },
  open(){
    if(!connected().length){ toast("Connectez d'abord un capteur."); return; }
    this.results={}; connected().forEach(s=>this.results[s.id]={rest:0,trials:[]});
    this.step=0; $("#calOv").classList.add("show"); this.run();
  },
  bindTr(){ document.querySelectorAll("#calTr button").forEach(b=>b.onclick=()=>{ settings.calTrials=+b.dataset.t; saveSettings(); this.render("intro"); this.bindTr(); }); },
  close(){ this.active=false; this.cancel=true; $("#calOv").classList.remove("show"); try{ renderAside(); }catch(_){} },
  render(stage, extra){
    const m=$("#calModal"); const tot=(settings.calTrials||1)+1; const st=this.step;
    const steps='<div class="steps">'+Array.from({length:tot},(_,i)=>'<div class="'+(i<st?"done":i===st?"cur":"")+'"></div>').join("")+"</div>";
    const bars=connected().map(s=>'<div class="calbar '+(s.id==="B"?"b":"")+'"><i id="cb'+s.id+'"></i></div><div class="small muted">'+(s.id==="A"?settings.labelA:settings.labelB)+'</div>').join("");
    if(stage==="intro"){
      m.innerHTML='<h2>Calibration</h2>'+steps+'<p>1 mesure de repos (4 s) puis '+(settings.calTrials>1?settings.calTrials+' contractions maximales volontaires de 4 s (30 s de repos conseillé entre chaque, la meilleure est gardée)':'1 contraction maximale volontaire de 4 s')+'. Le pic (moyenne glissante 500 ms) devient la référence 100 % CMV.</p><label>Nombre d\'essais</label><div class="seg" id="calTr"><button data-t="1" class="'+(settings.calTrials>1?'':'on')+'">1 essai</button><button data-t="3" class="'+(settings.calTrials>1?'on':'')+'">3 essais (meilleur gardé)</button></div><p>Position standardisée, consigne verbale identique à chaque essai : « poussez, plus fort, plus fort… ».</p><div class="row" style="margin-top:18px"><button class="ghost" onclick="cal.close()">Annuler</button><button class="primary" onclick="cal.run()">Commencer</button></div>';
    } else if(stage==="phase"){
      m.innerHTML='<h2>'+extra.title+'</h2>'+steps+'<div class="calmsg" id="calMsg">'+extra.msg+'</div><div class="calbig" id="calCount">–</div>'+bars+'<div class="row" style="margin-top:18px"><button class="ghost" onclick="cal.close()">Annuler</button></div>';
    } else if(stage==="between"){
      m.innerHTML='<h2>Essai '+extra.n+' enregistré</h2>'+steps+'<p>'+extra.txt+'</p><div class="calbig" id="calCount" style="font-size:56px">'+extra.wait+'</div><p class="muted" style="text-align:center">Récupération — l\'essai suivant démarre quand vous êtes prêt.</p><div class="row" style="margin-top:12px"><button class="ghost" onclick="cal.close()">Annuler</button><button class="primary" id="calNext">Essai suivant</button></div>';
    } else if(stage==="done"){
      const rows=Object.entries(this.results).map(([id,r])=>'<tr><td>'+(id==="A"?settings.labelA:settings.labelB)+'</td><td>'+(r.rest*1000).toFixed(1)+' µV</td><td>'+r.trials.map(x=>(x*1000).toFixed(0)).join(" / ")+' µV</td><td><b>'+(r.mvc*1000).toFixed(0)+' µV</b></td><td>'+(r.trials.length>1?r.cv.toFixed(0)+' %':'—')+'</td></tr>').join("");
      const warn=Object.values(this.results).some(r=>r.cv>15)?'<p style="color:var(--warn)">⚠ Variabilité > 15 % entre essais : CMV peut-être sous-maximale (douleur, appréhension, consigne). Recommencer ?</p>':"";
      m.innerHTML='<h2>Calibration terminée</h2>'+steps+'<table><tr><th>Capteur</th><th>Repos</th><th>Essais</th><th>CMV</th><th>CV</th></tr>'+rows+'</table>'+warn+'<div class="row" style="margin-top:18px"><button class="ghost" onclick="cal.open()">Refaire</button><button class="primary" onclick="cal.close();setMode(\'series\')">Aller à la séance →</button></div>';
    }
  },
  async countdown(sec, title, msg, collectFn){
    this.render("phase",{title,msg}); const c=$("#calCount"); const t0=perf(); this._t0=t0; this._lb=null;
    while(perf()-t0<sec*1000){ if(this.cancel) throw new Error("annulé"); c.textContent=Math.ceil(sec-(perf()-t0)/1000); collectFn&&collectFn(); await sleep(60); }
  },
  liveBars(ref){ connected().forEach(s=>{ const el=$("#cb"+s.id); if(el) el.style.width=clamp(s.mv/(ref[s.id]||0.3)*100,0,100)+"%"; }); },
  async run(){
    this.cancel=false; this.active=true;
    try{
      // repos
      this.step=0; this.buf={};
      this.buf={};
      await this.countdown(3,"Préparez-vous","Muscle relâché : la contraction démarre à 0", ()=>{ this.liveBars({}); const c=Math.ceil(3-(perf()-this._t0)/1000); if(c<=3&&c>=1&&c!==this._lb){ this._lb=c; audio.beep(660,0.1); } });
      for(const s of connected()){
        const arr=(this.buf[s.id]||[]); const raws=arr.map(x=>x.raw).sort((a,b)=>a-b); const med=raws[raws.length>>1]||0;
        s.centered = med>20000 && med<45000;   // garde-fou si le flux n'est pas une enveloppe
        const mvs=arr.map(x=> s.centered? Math.abs(x.raw/65535-0.5)*2.5/1.1 : RAW2MV(x.raw)).sort((a,b)=>a-b);
        this.results[s.id].rest = mvs.length? mvs[Math.floor(mvs.length*0.5)] : 0;
        if(s.centered) log("["+s.id+"] flux centré détecté (pas d'enveloppe) : enveloppe logicielle");
      }
      // 3 CMV
      const NT=settings.calTrials||1;
      for(let n=1;n<=NT;n++){
        this.step=n;
        if(n>1){ await this.countdown(3,"Essai "+n+" · préparez-vous","La contraction démarre à 0", ()=>{ const c=Math.ceil(3-(perf()-this._t0)/1000); if(c<=3&&c>=1&&c!==this._lb){ this._lb=c; audio.beep(660,0.1); } }); }
        this.buf={}; audio.beep(990,0.25);
        const ref={}; connected().forEach(s=>ref[s.id]=Math.max(0.15,...this.results[s.id].trials, 0));
        if(window.BFSound) BFSound.say(funL("go","Poussez !"));
        await this.countdown(4,"Contractez !"+(NT>1?" · essai "+n+"/"+NT:""),"Le plus fort possible… on garde le meilleur", ()=>this.liveBars(ref));
        audio.beep(440,0.3);
        for(const s of connected()){
          const r=this.results[s.id]; const arr=this.buf[s.id]||[];
          let best=0; for(let i=0;i<arr.length;i++){ let sum=0,c=0; for(let j=i;j<arr.length&&arr[j].t-arr[i].t<=500;j++){ sum+=arr[j].mv; c++; } if(c) best=Math.max(best,sum/c); }
          r.trials.push(Math.max(0,best-r.rest));
        }
        if(n<NT){
          const txt=connected().map(s=>(s.id==="A"?settings.labelA:settings.labelB)+" : "+(this.results[s.id].trials[n-1]*1000).toFixed(0)+" µV").join(" · ");
          this.render("between",{n,txt,wait:30});
          await new Promise(res=>{ const t0=perf(); const iv=setInterval(()=>{ const el=$("#calCount"); const left=Math.max(0,30-Math.floor((perf()-t0)/1000)); if(el) el.textContent=left+" s"; if(this.cancel){clearInterval(iv);res();} },250); $("#calNext").onclick=()=>{clearInterval(iv);res();}; });
          if(this.cancel) throw new Error("annulé");
        }
      }
      for(const s of connected()){
        const r=this.results[s.id]; r.mvc=Math.max(...r.trials,1e-4);
        const mean=r.trials.reduce((a,b)=>a+b,0)/r.trials.length; const sd=Math.sqrt(r.trials.reduce((a,b)=>a+(b-mean)**2,0)/r.trials.length); r.cv= mean? sd/mean*100:0;
        s.rest=r.rest; s.mvc=r.mvc; s.ema=0;
        store.set(calKey(s),{rest:s.rest,mvc:s.mvc,centered:s.centered,date:Date.now()});
      }
      recorder.addActivity({kind:"calib",title:"Calibration CMV",time:Date.now(),results:JSON.parse(JSON.stringify(this.results))});
      this.step=NT+1; this.active=false; this.render("done"); audio.success();
    }catch(e){ this.active=false; if(e.message!=="annulé") toast("Calibration interrompue : "+e.message); }
  }
};

/* -------- Enregistrement des activités (bilan) -------- */
const recorder = {
  activities: store.get("session",[]), cur:null,
  begin(kind,title,meta){ this.cur={kind,title,time:Date.now(),meta:meta||{},samples:[],reps:[],t0:perf()}; },
  onSample(s,now){ if(this.cur) this.cur.samples.push([Math.round(now-this.cur.t0), s.id, +s.pct.toFixed(1)]); },
  end(summary){ if(!this.cur) return; const a=this.cur; this.cur=null; a.summary=summary||{}; a.duration=Math.round((perf()-a.t0)/1000);
    if(a.samples.length>12000) a.samples=a.samples.filter((_,i)=>i%Math.ceil(a.samples.length/12000)===0);
    this.addActivity(a); return a; },
  addActivity(a){ a.patient=$("#patient").value||""; a.appv=APPV; this.activities.push(a); if(this.activities.length>60) this.activities.shift(); store.set("session",this.activities); }
};

/* =====================================================================
   3. AUDIO (Web Audio, pas de fichiers)
   ===================================================================== */
const audio = {
  ctx:null, osc:null, gain:null,
  unlock(){ if(!this.ctx){ try{ this.ctx=new (window.AudioContext||window.webkitAudioContext)(); }catch(_){} } if(this.ctx&&this.ctx.state==="suspended") this.ctx.resume(); },
  tone(f,dur,type="sine",vol=0.18,when=0){
    if(!settings.sound||!this.ctx) return; const t=this.ctx.currentTime+when;
    const o=this.ctx.createOscillator(), g=this.ctx.createGain(); o.type=type; o.frequency.value=f;
    g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(vol,t+0.012); g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
    o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t+dur+0.05);
  },
  beep(f,d){ this.tone(f,d,"triangle",0.2); },
  enter(){ this.tone(1046,0.18,"sine",0.14); this.tone(1568,0.25,"sine",0.08,0.05); },
  leave(){ this.tone(330,0.12,"sine",0.06); },
  success(){ [523,659,784,1046].forEach((f,i)=>this.tone(f,0.35,"triangle",0.15,i*0.09)); },
  fail(){ this.tone(220,0.25,"sawtooth",0.05); },
  sonify(p,on){
    if(!this.ctx) return;
    if(on&&settings.sound&&settings.sonify){
      if(!this.osc){ this.osc=this.ctx.createOscillator(); this.gain=this.ctx.createGain(); this.osc.type="sine"; this.gain.gain.value=0; this.osc.connect(this.gain).connect(this.ctx.destination); this.osc.start(); }
      const f=180+clamp(p,0,120)*6; this.osc.frequency.setTargetAtTime(f,this.ctx.currentTime,0.05); this.gain.gain.setTargetAtTime(0.05,this.ctx.currentTime,0.08);
    } else if(this.gain){ this.gain.gain.setTargetAtTime(0,this.ctx.currentTime,0.08); }
  }
};

/* =====================================================================
   4. RENDU (canvas) + MODES
   ===================================================================== */
const cv=$("#cv"), ctx=cv.getContext("2d");
let W=0,H=0,DPR=1;
function resize(){ const r=cv.getBoundingClientRect(); DPR=Math.min(2,window.devicePixelRatio||1); W=r.width; H=r.height; cv.width=W*DPR; cv.height=H*DPR; ctx.setTransform(DPR,0,0,DPR,0,0); }
new ResizeObserver(resize).observe($("#stage"));

let mode="series";
let curMax=110, lastGeo=null;
function autoMax(){ let pk=0; const now=perf(); connected().forEach(s=>{ for(const h of s.hist){ if(now-h.t<10000&&h.p>pk) pk=h.p; } });
  const ref=Z().goal==="reach"?Z().hi:Z().lo; const des=Math.max(60, ref+25, pk*1.15); curMax+= (des-curMax)*0.04; return curMax; }
const disp=[0,0];                 // valeurs affichées (interpolées)
const particles=[];
const fx={flash:0};
const live={inT:[false,false], tIn:[0,0], tTot:0, peak:[0,0], last:perf(), streak:0};

function spawn(x,y,color,n=24,spd=5){ for(let i=0;i<n;i++){ const a=Math.random()*Math.PI*2, v=spd*(0.3+Math.random()); particles.push({x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v-2,life:1,color,r:2+Math.random()*4}); } }
function drawParticles(dt){ for(let i=particles.length-1;i>=0;i--){ const p=particles[i]; p.x+=p.vx*dt*60; p.y+=p.vy*dt*60; p.vy+=0.15*dt*60; p.life-=dt*1.1; if(p.life<=0){particles.splice(i,1);continue;} ctx.globalAlpha=p.life; ctx.fillStyle=p.color; ctx.beginPath(); ctx.arc(p.x,p.y,p.r,0,7); ctx.fill(); } ctx.globalAlpha=1; }

function rr(x,y,w,h,r){ ctx.beginPath(); ctx.roundRect(x,y,w,h,r); }
function txt(s,x,y,size,color,align="center",weight=800){ ctx.font=weight+" "+size+"px system-ui,sans-serif"; ctx.fillStyle=color; ctx.textAlign=align; ctx.textBaseline="middle"; ctx.fillText(s,x,y); }
/* Échelle : 4 paliers à 25, 50, 75 et 100 % du palier haut (settings.lo), zone ± 5 % ; Z() renvoie la cible du moment */
function ladderLv(){ const L=settings.lo; return [0.25,0.5,0.75,1].map(f=>Math.round(L*f)); }
function ladderStep(){ return series.running&&series.phase==="hold"?Math.min(3,Math.floor(series.tPhase/Math.max(1,settings.seriesHold)*4)):0; }
function Z(){ if(settings.goal!=="ladder") return settings; const c=ladderLv()[ladderStep()], w=5; return {goal:"reach",lo:Math.max(1,c-w),hi:c+w,ladder:1}; }
function inTarget(p){ return Z().goal==="reach" ? (p>=Z().lo&&p<=Z().hi) : Z().goal==="above" ? p>=Z().lo : (p<=Z().lo); }
function zoneColor(p){ if(Z().goal==="above") return p>=Z().lo?"#22c55e":"#f43f5e"; if(Z().goal==="below") return p<=Z().lo?"#22c55e":p<=Z().lo*1.5?"#f59e0b":"#f43f5e"; return p<Z().lo?"#f43f5e":p<=Z().hi?"#22c55e":"#f59e0b"; }

function updateLive(dt){
  const act=connected();
  act.forEach((s,k)=>{ const i=S.indexOf(s); disp[i]+= (s.pct-disp[i])*Math.min(1,dt*14); });
  if(!act.length) return;
  live.tTot+=dt;
  act.forEach(s=>{ const i=S.indexOf(s); const p=disp[i]; const it=inTarget(p);
    if(it) live.tIn[i]+=dt; live.peak[i]=Math.max(live.peak[i],s.pct);
    if(it!==live.inT[i]){ live.inT[i]=it; if(mode==="gauge"||mode==="curve"){ if(it){ audio.enter(); fx.flash=1; } } }
  });
  const main=S.indexOf(act[0]);
  audio.sonify(disp[main], mode!=="bilan");
}

/* ---- Jauge ---- */
function drawGauge(dt){
  const act=connected(); const n=Math.max(1,act.length);
  const top=116, bot=H-64, gh=bot-top; const maxP=curMax; lastGeo={top,bot,maxP};
  const y=p=>bot-clamp(p,0,maxP)/maxP*gh;
  const colW=Math.min(220, (W-120)/n/1.8);
  if(!act.length){ emptyState(); return; }
  // graduations
  ctx.strokeStyle="#25324e"; ctx.lineWidth=1;
  for(let p=0;p<=maxP;p+=20){ ctx.beginPath(); ctx.moveTo(40,y(p)); ctx.lineTo(W-40,y(p)); ctx.stroke(); txt(p+" %",34,y(p),12,"#5b6b8c","right",600); }
  act.forEach((s,k)=>{
    const i=S.indexOf(s); const cx=W*(k+1)/(n+1); const x=cx-colW/2; const p=disp[i];
    // zone cible
    if(Z().goal==="reach"){ ctx.fillStyle="#22c55e22"; rr(x-24,y(Z().hi),colW+48,y(Z().lo)-y(Z().hi),10); ctx.fill(); ctx.strokeStyle="#22c55e88"; ctx.setLineDash([6,6]); ctx.stroke(); ctx.setLineDash([]); }
    else if(Z().goal==="above"){ ctx.fillStyle="#22c55e1c"; rr(x-24,top,colW+48,y(Z().lo)-top,10); ctx.fill(); }
    else { ctx.fillStyle="#22c55e1c"; rr(x-24,y(settings.lo),colW+48,bot-y(settings.lo),10); ctx.fill(); ctx.strokeStyle="#f43f5e99"; ctx.setLineDash([6,6]); ctx.beginPath(); ctx.moveTo(x-24,y(settings.lo)); ctx.lineTo(x+colW+24,y(settings.lo)); ctx.stroke(); ctx.setLineDash([]); }
    // tube
    ctx.fillStyle="#0e1628"; rr(x,top,colW,gh,22); ctx.fill(); ctx.strokeStyle="#2a3a5c"; ctx.lineWidth=2; ctx.stroke();
    // remplissage
    const col=zoneColor(p); const yy=y(p);
    const g=ctx.createLinearGradient(0,bot,0,yy); g.addColorStop(0,s.color); g.addColorStop(1,col);
    ctx.save(); rr(x,top,colW,gh,22); ctx.clip();
    ctx.fillStyle=g; ctx.fillRect(x,yy,colW,bot-yy);
    // vague
    ctx.fillStyle="#ffffff22"; ctx.beginPath(); ctx.moveTo(x,yy); for(let xx=0;xx<=colW;xx+=6) ctx.lineTo(x+xx, yy+Math.sin(xx/18+perf()/240)*4); ctx.lineTo(x+colW,yy+12); ctx.lineTo(x,yy+12); ctx.fill();
    ctx.restore();
    if(live.inT[i]){ ctx.shadowColor=col; ctx.shadowBlur=30+Math.sin(perf()/150)*10; ctx.strokeStyle=col; ctx.lineWidth=4; rr(x,top,colW,gh,22); ctx.stroke(); ctx.shadowBlur=0; }
    // repères de zone par-dessus le tube
    ctx.lineWidth=3; ctx.strokeStyle="#22c55e"; ctx.setLineDash([10,6]);
    if(Z().goal==="reach"){ [Z().lo,Z().hi].forEach(v=>{ ctx.beginPath(); ctx.moveTo(x-24,y(v)); ctx.lineTo(x+colW+24,y(v)); ctx.stroke(); }); txt(Z().lo+"–"+Z().hi+" %",x-30,(y(Z().lo)+y(Z().hi))/2,13,"#22c55e","right",700); }
    else { ctx.strokeStyle=Z().goal==="above"?"#ffffff":"#f43f5e"; ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(x-24,y(Z().lo)); ctx.lineTo(x+colW+24,y(Z().lo)); ctx.stroke(); txt("seuil "+Z().lo+" %",x-30,y(Z().lo),14,Z().goal==="above"?"#ffffff":"#f43f5e","right",800); }
    ctx.setLineDash([]);
    // pic
    const pk=live.peak[i]; ctx.strokeStyle="#fff"; ctx.lineWidth=3; ctx.beginPath(); ctx.moveTo(x-10,y(pk)); ctx.lineTo(x+colW+10,y(pk)); ctx.stroke(); txt("pic "+pk.toFixed(0),x+colW+14,y(pk),12,"#cbd5e1","left",700);
    // valeur
    txt(Math.round(p)+(s.mvc?"%":""),cx,top-34,46,col);
    txt(s.id==="A"?settings.labelA:settings.labelB,cx,bot+28,16,s.color,"center",700);
    if(!s.mvc) txt((s.ema*1000).toFixed(0)+" µV (non calibré)",cx,bot+48,12,"#8c9bbd","center",600);
    if(live.inT[i]&&Math.random()<dt*10) spawn(cx+(Math.random()-.5)*colW, yy, col, 2, 2);
  });
  if(act.length===2&&act[0].mvc&&act[1].mvc){ const r=disp[0]/Math.max(1,disp[1]); txt("Ratio A/B "+r.toFixed(2),W/2,H-18,16,"#e8eefc","center",700); }
  if(fx.flash>0){ ctx.fillStyle="rgba(34,197,94,"+(fx.flash*0.12)+")"; ctx.fillRect(0,0,W,H); fx.flash-=dt*2; }
}

/* ---- Courbe ---- */
const curveFrozen={on:false,t:0,snap:{}};
function toggleFreeze(){ if(curveFrozen.on){ curveFrozen.on=false; } else { curveFrozen.on=true; curveFrozen.t=perf(); curveFrozen.snap={}; connected().forEach(x=>curveFrozen.snap[x.id]=x.hist.slice()); } runBarKey=""; }
function drawCurve(){
  const act=connected(); if(!act.length){ emptyState(); return; }
  const L=56,R=W-20,T=30,B=H-40, win=curveWin*1000, now=curveFrozen.on?curveFrozen.t:perf(); const maxP=curMax; lastGeo={top:T,bot:B,maxP};
  const x=t=>R-(now-t)/win*(R-L), y=p=>B-clamp(p,0,maxP)/maxP*(B-T);
  ctx.strokeStyle="#25324e"; ctx.lineWidth=1;
  for(let p=0;p<=maxP;p+=20){ ctx.beginPath(); ctx.moveTo(L,y(p)); ctx.lineTo(R,y(p)); ctx.stroke(); txt(p+"%",L-8,y(p),12,"#5b6b8c","right",600); }
  for(let s=0;s<=curveWin;s+=Math.max(1,curveWin/10)){ txt("-"+s+" s",R-s/curveWin*(R-L),B+18,11,"#5b6b8c","center",600); }
  const ladderNow=settings.goal==="ladder"&&series.running&&series.phase==="hold"&&!curveFrozen.on;
  const lt0=perf()-series.tPhase*1000, lseg=settings.seriesHold/4*1000, llv=ladderLv();
  const zc=h=>{ if(!ladderNow) return zoneColor(h.p); const k=Math.floor((h.t-lt0)/lseg); if(k<0) return "#94a3b8"; return Math.abs(h.p-llv[Math.min(3,k)])<=5?"#22c55e":"#f43f5e"; };
  if(ladderNow){ /* échelle : une bande par palier, à sa place dans le temps */ const t0=lt0, seg=lseg, lv=llv;
    lv.forEach((c,k)=>{ const xa=Math.max(L,x(t0+k*seg)), xb=Math.min(R,x(t0+(k+1)*seg)); if(xb<=xa) return; ctx.fillStyle=k===ladderStep()?"#22c55e40":"#22c55e1c"; ctx.fillRect(xa,y(c+5),xb-xa,y(c-5)-y(c+5)); ctx.strokeStyle="#ffffff"+(k===ladderStep()?"":"66"); ctx.lineWidth=2; ctx.strokeRect(xa,y(c+5),xb-xa,y(c-5)-y(c+5)); }); }
  else if(Z().goal==="reach"){ ctx.fillStyle="#22c55e2e"; ctx.fillRect(L,y(Z().hi),R-L,y(Z().lo)-y(Z().hi)); }
  else if(Z().goal==="above"){ ctx.fillStyle="#22c55e14"; ctx.fillRect(L,T,R-L,y(Z().lo)-T); ctx.strokeStyle="#ffffff"; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(L,y(Z().lo)); ctx.lineTo(R,y(Z().lo)); ctx.stroke(); txt("seuil "+Z().lo+" %",L+8,y(Z().lo)-12,14,"#ffffff","left",800); }
  else { ctx.fillStyle="#22c55e14"; ctx.fillRect(L,y(settings.lo),R-L,B-y(settings.lo)); ctx.strokeStyle="#f43f5e88"; ctx.beginPath(); ctx.moveTo(L,y(settings.lo)); ctx.lineTo(R,y(settings.lo)); ctx.stroke(); }
  act.forEach(s=>{
    ctx.save(); ctx.beginPath(); ctx.rect(L,T-10,R-L,B-T+10); ctx.clip();
    ctx.strokeStyle=s.color; ctx.lineWidth=3; ctx.lineJoin="round"; ctx.beginPath(); let first=true, fx0=R, lx=R;
    for(const h of (curveFrozen.on?(curveFrozen.snap[s.id]||[]):s.hist)){ if(now-h.t>win) continue; const X=x(h.t),Y=y(h.p); if(first){ctx.moveTo(X,Y);first=false;fx0=X;} else ctx.lineTo(X,Y); lx=X; }
    if(act.length===1){ ctx.save(); ctx.globalAlpha=0; ctx.stroke(); ctx.restore(); let pv=null,col=null; ctx.lineWidth=3.5;
      const SRC=curveFrozen.on?(curveFrozen.snap[s.id]||[]):s.hist; for(const h of SRC){ if(now-h.t>win) continue; const X=x(h.t),Y=y(h.p),c=zc(h); if(pv){ if(c!==col){ if(col) ctx.stroke(); ctx.beginPath(); ctx.strokeStyle=c; ctx.moveTo(pv[0],pv[1]); col=c; } ctx.lineTo(X,Y); } pv=[X,Y]; } if(col) ctx.stroke();
      ctx.beginPath(); first=true; for(const h of SRC){ if(now-h.t>win) continue; const X=x(h.t),Y=y(h.p); if(first){ctx.moveTo(X,Y);first=false;} else ctx.lineTo(X,Y);} }
    else ctx.stroke();
    ctx.lineTo(lx,B); ctx.lineTo(fx0,B); ctx.closePath(); const g=ctx.createLinearGradient(0,T,0,B); g.addColorStop(0,s.color+"44"); g.addColorStop(1,s.color+"00"); ctx.fillStyle=g; ctx.fill();
    ctx.restore();
    const i=S.indexOf(s); ctx.fillStyle=zoneColor(disp[i]); ctx.beginPath(); ctx.arc(R,y(disp[i]),9,0,7); ctx.fill();
    txt(Math.round(disp[i])+"%",R-14,y(disp[i])-22,22,zoneColor(disp[i]),"right");
  });
  // bornes au premier plan
  const lines=Z().goal==="reach"?[Z().hi,Z().lo]:[Z().lo];
  if(ladderNow){ txt("palier "+(ladderStep()+1)+"/4 : "+ladderLv()[ladderStep()]+" % ± 5",L+8,T+8,15,"#ffffff","left",800); return; }
  lines.forEach(v=>{ const Y=y(v); ctx.strokeStyle="#ffffff"; ctx.lineWidth=3; ctx.beginPath(); ctx.moveTo(L,Y); ctx.lineTo(R,Y); ctx.stroke();
    ctx.fillStyle="#0b1220"; rr(4,Y-12,L-8,24,6); ctx.fill(); txt(Math.round(v)+" %",L-8,Y,13,"#ffffff","right",800); });
}
let curveWin=10;

/* ---- Fusée (suivi de trajectoire) ---- */
const rocket={ running:false, t:0, score:0, inT:0, tot:0, streak:0, best:0, trail:[], stars:[], ended:null };
function rocketTarget(t){
  const lo=settings.lo, hi=settings.hi, mid=(lo+hi)/2, base=6;
  switch(settings.rocketProfile){
    case "vagues": return mid+(hi-lo)/2*Math.sin(t*2*Math.PI/6);
    case "escalier": { const c=t%24; const lv=[0.25,0.5,0.75,1,0.75,0.5][Math.floor(c/4)]; return base+(hi-base)*lv; }
    case "rampe": { const c=t%10; return c<4?base+(hi-base)*c/4: c<6?hi: c<8?hi-(hi-base)*(c-6)/2 : base; }
    default: { const c=t%10; if(c<3) return base; if(c<3.6) return base+(mid-base)*(c-3)/0.6; if(c<8) return mid; if(c<8.6) return mid-(mid-base)*(c-8)/0.6; return base; }
  }
}
function startRocket(){ if(!connected().length){ toast("Connectez un capteur (ou le mode démo)."); return; }
  Object.assign(rocket,{running:true,t:-3,score:0,inT:0,tot:0,streak:0,best:0,trail:[],ended:null});
  recorder.begin("rocket","Fusée — "+settings.rocketProfile,{lo:settings.lo,hi:settings.hi,width:settings.rocketWidth}); renderAside(); }
function stopRocket(done){ if(!rocket.running) return; rocket.running=false;
  const pct = rocket.tot? rocket.inT/rocket.tot*100:0;
  rocket.ended={pct, best:rocket.best, score:Math.round(rocket.score)};
  recorder.end({precision:pct.toFixed(0)+" %",score:rocket.ended.score,serie_max:rocket.best.toFixed(1)+" s"});
  if(done){ audio.success(); spawn(W/2,H/2,"#2dd4bf",80,9); } renderAside(); }
function drawRocket(dt){
  const act=connected(); if(!act.length){ emptyState(); return; }
  const s=act[0], i=S.indexOf(s);
  const T=40,B=H-30,maxP=Math.max(100,settings.hi*1.3), y=p=>B-clamp(p,0,maxP)/maxP*(B-T);
  const shipX=W*0.25, pxPerS=W*0.11, w=settings.rocketWidth;
  // fond étoilé
  if(!rocket.stars.length) for(let k=0;k<90;k++) rocket.stars.push({x:Math.random(),y:Math.random(),z:Math.random()});
  rocket.stars.forEach(st=>{ if(rocket.running) st.x-=dt*0.02*(0.3+st.z); if(st.x<0) st.x+=1; ctx.fillStyle="rgba(200,220,255,"+(0.2+st.z*0.6)+")"; ctx.fillRect(st.x*W,st.y*H,1+st.z*2,1+st.z*2); });
  if(rocket.running) rocket.t+=dt;
  const t=rocket.t;
  // couloir
  ctx.beginPath(); const pts=[];
  for(let X=0;X<=W;X+=8){ const tt=t+(X-shipX)/pxPerS; pts.push([X, tt<0?null:rocketTarget(tt)]); }
  ctx.fillStyle="#2dd4bf26"; ctx.beginPath(); let started=false;
  pts.forEach(([X,c])=>{ if(c==null) return; const Y=y(c+w); if(!started){ctx.moveTo(X,Y);started=true;} else ctx.lineTo(X,Y); });
  for(let k=pts.length-1;k>=0;k--){ const [X,c]=pts[k]; if(c==null) continue; ctx.lineTo(X,y(Math.max(0,c-w))); }
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle="#2dd4bf"; ctx.lineWidth=2; ctx.setLineDash([8,8]); ctx.beginPath(); started=false;
  pts.forEach(([X,c])=>{ if(c==null) return; const Y=y(c); if(!started){ctx.moveTo(X,Y);started=true;} else ctx.lineTo(X,Y); }); ctx.stroke(); ctx.setLineDash([]);
  // vaisseau
  const p=disp[i], sy=y(p), tgt= t>=0? rocketTarget(t):null; const ok= tgt!=null && Math.abs(p-tgt)<=w;
  if(rocket.running&&t>=0){ rocket.tot+=dt; if(ok){ rocket.inT+=dt; rocket.streak+=dt; rocket.score+=dt*10*(1+Math.min(4,Math.floor(rocket.streak/3))); rocket.best=Math.max(rocket.best,rocket.streak); } else rocket.streak=0;
    if(t>=settings.rocketDur) stopRocket(true); }
  rocket.trail.push({x:shipX,y:sy,ok}); if(rocket.trail.length>60) rocket.trail.shift();
  rocket.trail.forEach((q,k)=>{ q.x-= rocket.running? pxPerS*dt:0; ctx.fillStyle=(q.ok?"#2dd4bf":"#f59e0b"); ctx.globalAlpha=k/rocket.trail.length*0.7; ctx.beginPath(); ctx.arc(q.x,q.y,3+k/20,0,7); ctx.fill(); });
  ctx.globalAlpha=1;
  ctx.save(); ctx.translate(shipX,sy); const tilt=clamp((p-(rocket.lastP??p))*0.06,-0.5,0.5); rocket.lastP=p; ctx.rotate(-tilt);
  ctx.shadowColor= ok?"#2dd4bf":"#f59e0b"; ctx.shadowBlur= ok?30:12;
  ctx.fillStyle="#e8eefc"; ctx.beginPath(); ctx.moveTo(34,0); ctx.quadraticCurveTo(8,-18,-22,-12); ctx.lineTo(-22,12); ctx.quadraticCurveTo(8,18,34,0); ctx.fill();
  ctx.fillStyle= ok?"#2dd4bf":"#f59e0b"; ctx.beginPath(); ctx.arc(10,0,6,0,7); ctx.fill();
  ctx.fillStyle="#f472b6"; ctx.beginPath(); ctx.moveTo(-22,-12); ctx.lineTo(-32,-20); ctx.lineTo(-18,-4); ctx.fill(); ctx.beginPath(); ctx.moveTo(-22,12); ctx.lineTo(-32,20); ctx.lineTo(-18,4); ctx.fill();
  const fl=10+Math.random()*12+p*0.15; const fg=ctx.createLinearGradient(-22,0,-22-fl,0); fg.addColorStop(0,"#fde047"); fg.addColorStop(1,"#f9731600"); ctx.fillStyle=fg; ctx.beginPath(); ctx.moveTo(-22,-7); ctx.lineTo(-22-fl,0); ctx.lineTo(-22,7); ctx.fill();
  ctx.restore();
  if(ok&&rocket.running&&Math.random()<dt*20) spawn(shipX-24,sy,"#2dd4bf",1,1.5);
  // HUD
  const pct=rocket.tot? rocket.inT/rocket.tot*100:0;
  txt(Math.round(rocket.score)+"",W-24,36,34,"#e8eefc","right"); txt("score",W-24,62,12,"#8c9bbd","right",600);
  txt("précision "+pct.toFixed(0)+" %",W-24,86,15,"#2dd4bf","right",700);
  const mult=1+Math.min(4,Math.floor(rocket.streak/3)); if(rocket.streak>3) txt("×"+mult+" série "+rocket.streak.toFixed(0)+" s",W-24,108,15,"#fde047","right",800);
  if(rocket.running&&t<0) txt(Math.ceil(-t)+"",W/2,H/2,120,"#e8eefc");
  if(rocket.running&&t>=0){ const rem=Math.max(0,settings.rocketDur-t); ctx.fillStyle="#25324e"; rr(24,H-22,200,8,4); ctx.fill(); ctx.fillStyle="#2dd4bf"; rr(24,H-22,200*(1-rem/settings.rocketDur),8,4); ctx.fill(); txt(Math.ceil(rem)+" s",232,H-18,13,"#8c9bbd","left",700); }
  if(!rocket.running){
    ctx.fillStyle="#0b1220cc"; rr(W/2-230,H/2-110,460,220,24); ctx.fill(); ctx.strokeStyle="#25324e"; ctx.stroke();
    if(rocket.ended){ const e=rocket.ended; const stars=e.pct>=80?3:e.pct>=60?2:e.pct>=40?1:0;
      txt("★".repeat(stars)+"☆".repeat(3-stars),W/2,H/2-60,44,"#fde047");
      txt("Précision "+e.pct.toFixed(0)+" %",W/2,H/2-6,30,"#e8eefc"); txt("score "+e.score+" · meilleure série "+e.best.toFixed(1)+" s",W/2,H/2+30,16,"#8c9bbd","center",600);
      txt("Touchez « Lancer » pour rejouer",W/2,H/2+70,15,"#2dd4bf","center",700);
    } else { txt("Suivez le couloir",W/2,H/2-40,30,"#e8eefc"); txt("La fusée monte quand le muscle se contracte.",W/2,H/2+4,16,"#8c9bbd","center",600); txt("Touchez « Lancer » →",W/2,H/2+44,16,"#2dd4bf","center",700); }
  }
}

/* ---- Séance : feedbacks et protocoles ---- */
const FB_LIST=[["big","🔢 Chiffre + jauge"],["simple","▬ Barre simple"],["curve","〜 Courbe"],["ring","◯ Anneau"],["ballon","🎈 Ballon"],["wall","🧱 Mur"],["garden","🌱 Jardin"],["car","🚗 Voiture"],["stab","📏 Zone qui rétrécit"],["sense","🙈 Sens de la force"],["bougie","🕯️ Bougie zen"],["bascule","⚖️ Bascule A/B"]];
const FB_EXTRA=["ballon","bougie","bascule","car","stab","sense"];
const FB_HELP={car:"Voie ± 2,5 % autour du seuil, obstacles visibles 3 s avant.",stab:"Zone ± 5 % → ± 4 % qui se resserre sur chaque répétition.",sense:"Chaque répétition en 3 tiers : avec, sans, puis retour du feedback (courbe cachée révélée). Prévoir au moins 20 s de maintien.",bougie:"Relâchement : rester sous le seuil réglé (−5/+5).",bascule:"2 capteurs : activer le muscle désigné, l'autre au repos, puis inverser.",ballon:"Le ballon suit l'activation ; attraper les étoiles en restant dans la cible."};
function warnShortMyo(){ const v=settings.seriesView; if((v==="stab"||v==="sense")&&settings.seriesHold<20) toast("⚠ "+(v==="sense"?"Sens de la force":"Zone qui rétrécit")+" : avec "+settings.seriesHold+" s de maintien, chaque tiers est très court. Prévoir au moins 20 s."); }
function drawSeriesFb(dt,v){ const s=connected()[0], i=S.indexOf(s), p=disp[i], live=series.running&&series.phase==="hold"&&!series.paused;
  const hud=()=>{ if(series.running){ const left=Math.max(0,series.phaseDur-series.tPhase); txt((left>=10?Math.ceil(left):left.toFixed(1))+" s",W-24,34,Math.round(Math.max(26,H*0.06)),"#ffffff","right"); txt("Rép. "+Math.min(Math.max(series.k,1),totalReps())+" / "+totalReps(),W-24,34+Math.max(34,H*0.06),Math.round(Math.max(16,H*0.035)),"#e8eefc","right",700); } };
  if(v==="ballon"){ gBallon(dt,p,live); hud(); return; }
  if(v==="bougie"){ gBougie(dt,p,live,settings.lo); hud(); return; }
  if(v==="bascule"){ gBascule(dt,live); hud(); return; }
  if(!series.running||!window.BFGames){ drawSeriesBig("big"); return; }
  const key=series.k+"|"+v;
  if(!series.repFb||series.repFb.key!==key){ const G=BFGames.create(v,{thr:settings.lo,amp:5,dur:settings.seriesHold,lvl:game.lvl||2,endW:4,word:"Contractez",beep:(f,d)=>audio.beep(f,d)}); G.t=series.tPhase; G.key=key; G.view=v; series.repFb=G; }
  if(live) series.repFb.tick(pRawMyo(s)); ctx.fillStyle="#0b1220"; ctx.fillRect(0,0,W,H); series.repFb.draw(ctx,W,H); }
const BASE_PROTOS=[["b-rio","Rio 5 × 45 s / 90 s",{seriesReps:5,seriesHold:45,seriesRest:90,seriesSets:1,goal:"above",lo:70}],["b-iso","Isométrique force 5 × 6 s",{seriesReps:5,seriesHold:6,seriesRest:60,seriesSets:1,goal:"above",lo:85}],["b-rep","Repeaters 7/3 · 3 séries",{seriesReps:6,seriesHold:7,seriesRest:3,seriesSets:3,seriesSetRest:180,goal:"above",lo:60}],["b-end","Endurance 3 × 30 s",{seriesReps:3,seriesHold:30,seriesRest:60,seriesSets:1,goal:"above",lo:40}],["b-ctl","Contrôle 10-30 %",{seriesReps:4,seriesHold:30,seriesRest:30,seriesSets:1,goal:"reach",lo:10,hi:30}],["b-exp","Explosivité 5 × 3 s",{seriesReps:5,seriesHold:3,seriesRest:30,seriesSets:1,goal:"above",lo:80,fast:true}],["b-ech","Échelle 20-40-60-80 % · 4 × 20 s",{seriesReps:4,seriesHold:20,seriesRest:60,seriesSets:1,goal:"ladder",lo:80}]].map(([id,name,o])=>Object.assign({id,name,base:1},o));
const PKEYS=["seriesReps","seriesHold","seriesRest","seriesSets","seriesSetRest","goal","lo","hi","seriesView","fast"];
function userProtos(){ return store.get("protocols",[]); }
function allProtos(){ return BASE_PROTOS.concat(userProtos()); }
function applyProto(id){ const x=allProtos().find(q=>q.id===id); if(!x||series.running) return; settings.fast=false; PKEYS.forEach(k=>{ if(x[k]!=null) settings[k]=x[k]; }); settings.protoId=id; saveSettings(); renderAside(); showAdj(); toast("Protocole : "+x.name); }
function protoLine(x){ return (x.seriesSets>1?x.seriesSets+" séries × ":"")+x.seriesReps+" × "+x.seriesHold+" s · repos "+x.seriesRest+" s · "+(x.goal==="reach"?"zone "+x.lo+"–"+x.hi+" %":x.goal==="ladder"?"échelle "+[0.25,0.5,0.75,1].map(f=>Math.round(x.lo*f)).join("-")+" % (± 5)":x.goal==="below"?"sous "+x.lo+" %":"seuil "+x.lo+" %")+(x.fast?" · 50 Hz auto":""); }
let protoEdit=null;
function renderProtos(){ const el=$("#bilan"); const U=userProtos();
  let h=(window.BRAND?BRAND.htmlHeader():"")+`<h2>Protocoles</h2><p class="muted">Les protocoles de base sont verrouillés : dupliquez-les pour les modifier. « Utiliser » charge le protocole dans la Séance.</p><div class="act"><button class="primary" id="pSaveCur">💾 Enregistrer les réglages actuels de la séance comme protocole</button></div>`;
  allProtos().forEach(x=>{ h+=`<div class="act"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:200px"><b>${esc(x.name)}</b> ${x.base?'<span class="pill">🔒 base</span>':'<span class="pill">perso</span>'}<div class="small muted">${protoLine(x)}</div></div>
      <button data-pu="${x.id}">Utiliser</button><button data-pd="${x.id}">Dupliquer</button>${x.base?"":`<button data-pe="${x.id}">Modifier</button><button class="danger" data-px="${x.id}">✕</button>`}</div>`;
    if(protoEdit===x.id){ h+=`<div class="row" style="margin-top:8px"><div><label>Nom</label><input id="peName" value="${esc(x.name)}"></div></div><div class="row">${[["seriesReps","Rép./série",1,30],["seriesSets","Séries",1,10],["seriesHold","Maintien (s)",1,300],["seriesRest","Repos (s)",1,600],["seriesSetRest","Repos entre séries (s)",5,900],["lo","Seuil / bas de zone (%)",1,150],["hi","Haut de zone (%)",2,160]].map(([k,l,mi,ma])=>`<div><label>${l}</label><input type="number" data-pk="${k}" min="${mi}" max="${ma}" value="${x[k]??""}"></div>`).join("")}</div>
      <label>Objectif</label><select id="peGoal">${[["above","Au-dessus du seuil"],["reach","Dans une zone"],["ladder","Échelle (4 paliers jusqu'au seuil)"],["below","Sous un seuil (relâchement)"]].map(([v,l])=>`<option value="${v}" ${x.goal===v?"selected":""}>${l}</option>`).join("")}</select>
      <div class="row" style="margin-top:8px"><button id="peCancel">Annuler</button><button class="primary" id="peOk">Enregistrer</button></div>`; }
    h+=`</div>`; });
  el.innerHTML=h;
  const saveU=a=>store.set("protocols",a);
  $("#pSaveCur").onclick=()=>{ const n=prompt("Nom du protocole :",""); if(!n) return; const o={id:"u"+Date.now(),name:n.trim()}; PKEYS.forEach(k=>o[k]=settings[k]); saveU(U.concat([o])); settings.protoId=o.id; saveSettings(); renderProtos(); };
  el.querySelectorAll("[data-pu]").forEach(b=>b.onclick=()=>{ applyProto(b.dataset.pu); setMode("series"); });
  el.querySelectorAll("[data-pd]").forEach(b=>b.onclick=()=>{ const x=allProtos().find(q=>q.id===b.dataset.pd); const o=Object.assign({},x,{id:"u"+Date.now(),name:x.name+" (copie)"}); delete o.base; saveU(U.concat([o])); protoEdit=o.id; renderProtos(); });
  el.querySelectorAll("[data-pe]").forEach(b=>b.onclick=()=>{ protoEdit=b.dataset.pe; renderProtos(); });
  el.querySelectorAll("[data-px]").forEach(b=>b.onclick=()=>{ if(!confirm("Supprimer ce protocole perso ?")) return; saveU(U.filter(q=>q.id!==b.dataset.px)); renderProtos(); });
  const ok=$("#peOk"); if(ok) ok.onclick=()=>{ const a=U.map(q=>{ if(q.id!==protoEdit) return q; const o=Object.assign({},q); o.name=$("#peName").value.trim()||q.name; el.querySelectorAll("[data-pk]").forEach(i=>{ if(i.value!=="") o[i.dataset.pk]=clamp(+i.value,+i.min,+i.max); }); o.goal=$("#peGoal").value; if(o.goal==="reach"&&!(o.hi>o.lo)) o.hi=o.lo+20; return o; }); saveU(a); protoEdit=null; renderProtos(); toast("Protocole enregistré"); };
  const cc=$("#peCancel"); if(cc) cc.onclick=()=>{ protoEdit=null; renderProtos(); }; }
/* ---- Séries (protocole contraction / repos) ---- */
const PRESETS=[["Rio 5×45 s / 90 s",{seriesReps:5,seriesHold:45,seriesRest:90,seriesSets:1,goal:"above",lo:70}],["Isométrique 5×6 s",{seriesReps:5,seriesHold:6,seriesRest:60,seriesSets:1,goal:"above",lo:85}],["Repeaters 7/3 · 3 séries",{seriesReps:6,seriesHold:7,seriesRest:3,seriesSets:3,seriesSetRest:180,goal:"above",lo:60}],["Endurance 3×30 s",{seriesReps:3,seriesHold:30,seriesRest:60,seriesSets:1,goal:"above",lo:40}],["Contrôle 10-30 %",{seriesReps:4,seriesHold:30,seriesRest:30,seriesSets:1,goal:"reach",lo:10,hi:30}]];
const newCur=()=>({n:0,sum:0,peak:0,in:0,lo:settings.lo,hi:settings.hi,st:[0,1,2,3].map(()=>({n:0,sum:0,in:0}))});
const series={ running:false, paused:false, phase:"idle", rep:0, k:0, set:1, tPhase:0, phaseDur:0, cur:null, reps:[], controls:[], buf:[], goodT:0, health:1 };
const totalReps=()=>settings.seriesReps*(settings.seriesSets||1);
function startSeries(){ if(!connected().length){ toast("Connectez un capteur (ou le mode démo)."); return; }
  const s0=connected()[0];
  Object.assign(series,{running:true,paused:false,phase:"prep",rep:0,k:0,set:1,tPhase:0,phaseDur:3,reps:[],controls:[],cur:null,buf:[],goodT:0,health:1,lastBroken:null,wallDone:false,gardenDone:false,startMvc:s0.mvc||0,endCmv:null,endTrials:[],startTrials:[],restBuf:[],repFb:null,startCmvRes:null,lostDuring:0,goalT:Math.max(5,totalReps()*Math.max(1,settings.seriesHold-1)*0.85)});
  recorder.begin("series","Séries "+(settings.seriesSets>1?settings.seriesSets+"×":"")+settings.seriesReps+"×"+settings.seriesHold+" s",{lo:settings.lo,hi:settings.hi,hold:settings.seriesHold,rest:settings.seriesRest,sets:settings.seriesSets,goal:settings.goal});
  game.sets=1; game.lvl=game.lvl||2; game.clouds=game.clouds||[]; game.stars=[];
  if(settings.startCmv){ series.phase="startgate"; series.phaseDur=1e9; }
  if(settings.fast) fastOn();
  warnShortMyo(); savePatientSetup(); saveDraft(); renderAside(); }
function stopSeries(done){ if(!series.running) return;
  if(series.late){ const t=series.late; series.late=null; series.running=false; series.paused=false; series.phase="done"; const a=recorder.activities.find(x=>x.time===t);
    if(a&&series.endCmv){ const tr=((a.endCmv&&a.endCmv.trials)||[]).concat(series.endCmv.trials), best=Math.max(...tr); a.endCmv={val:best,pct:a.startMvc?best/a.startMvc*100:0,trials:tr,late:true,at:(a.endCmv&&a.endCmv.at)||null,lateLog:((a.endCmv&&a.endCmv.lateLog)||[]).concat([{at:Date.now(),val:series.endCmv.val}]),lateOnly:!a.endCmv||!!a.endCmv.lateOnly}; a.summary=a.summary||{}; a.summary.cmv_fin_vs_depart=(a.endCmv.pct-100>0?"+":"")+(a.endCmv.pct-100).toFixed(0)+" % (mesurée après coup)"; store.set("session",recorder.activities); toast("CMV de fin ajoutée à la séance"); }
    series.endCmv=null; series.endTrials=[]; renderAside(); setMode("bilan"); return; }
  series.running=false; series.paused=false; series.phase="done"; const hzRun=settings.rate; fastOff();
  const r=series.reps, n=r.length||1; const avg=k=>r.reduce((a,x)=>a+x[k],0)/n;
  const sum={reps:r.length, pic_moyen:avg("peak").toFixed(0)+" %", moyenne_maintien:avg("mean").toFixed(0)+" %", temps_en_cible:avg("inT").toFixed(0)+" %", reussies:r.filter(x=>x.ok).length+"/"+r.length};
  if(series.endCmv) sum.cmv_fin_vs_depart=(series.endCmv.pct-100>0?"+":"")+(series.endCmv.pct-100).toFixed(0)+" %";
  if(series.lostDuring) sum.coupures_bluetooth=series.lostDuring;
  { const ms=r.map(x=>x.ms_seuil).filter(v=>v!=null); if(ms.length&&settings.fast){ sum.montee_moyenne=Math.round(ms.reduce((a,v)=>a+v,0)/ms.length)+" ms"; sum.montee_meilleure=Math.min(...ms)+" ms"; } }
  if(settings.goal==="ladder"&&r.length){ const lv=ladderLv(); sum.paliers=lv.map((c,k)=>c+" % : "+Math.round(r.reduce((a,x)=>a+(x.paliers?x.paliers[k].inT:0),0)/r.length)+" %").join(" · "); }
  if(hzRun>=50) sum.frequence=hzRun+" Hz";
  if(series.interrupted){ sum.interrompue="oui (CMV de fin mesurée après l'arrêt)"; series.interrupted=false; }
  const a=recorder.end(sum);
  if(a){ a.reps=r.map(x=>({...x})); a.controls=series.controls.map(x=>({...x})); a.endCmv=series.endCmv; a.startMvc=series.startMvc; a.startTrials=series.startCmvRes?series.startCmvRes.trials:null; a.startAt=series.startCmvRes?series.startCmvRes.at:null; }
  store.set("session",recorder.activities); store.set("draft",null);
  if(done){ audio.success(); spawn(W/2,H/2,"#fde047",90,9); }
  renderAside();
  const s0=connected()[0];
  if(series.endCmv&&s0&&series.endCmv.pct>=100+settings.ctrlRise){ const e=series.endCmv;
    choice(`<h2>CMV de fin : +${(e.pct-100).toFixed(0)} %</h2><p>Activation maximale ${(e.val*1000).toFixed(0)} µV contre ${(series.startMvc*1000).toFixed(0)} µV au départ : l'inhibition se lève ?</p><p>Si vous la prenez comme nouvelle référence, les % CMV seront calculés sur cette valeur, y compris à la prochaine séance de ce patient.</p>`,
      [["Garder l'ancienne",()=>{}],["Nouvelle référence",()=>{ s0.mvc=e.val; store.set(calKey(s0),{rest:s0.rest,mvc:s0.mvc,centered:s0.centered,date:Date.now()}); toast("Nouvelle référence enregistrée"); },"primary"]]); }
}
function saveDraft(){ if(!recorder.cur) return; try{ store.set("draft",{...recorder.cur, samples:recorder.cur.samples.slice(-6000), reps:series.reps, controls:series.controls, patient:$("#patient").value||"", partial:true}); }catch(_){} }
function maxOf(buf,rest){ let best=0; for(let i=0;i<buf.length;i++){ let sum=0,c=0; for(let j=i;j<buf.length&&buf[j].t-buf[i].t<=500;j++){ sum+=buf[j].mv; c++; } if(c) best=Math.max(best,sum/c); } return Math.max(0,best-(rest||0)); }
function setPhase(ph,dur){ series.cwDone=false; series.encDone=false; series.phase=ph; series.tPhase=0; series.phaseDur=dur; series.lastBeep=null; renderAside(); try{showAdj()}catch(_){} }
function seriesTick(dt){
  if(!series.running||series.paused) return; const s=connected()[0]; if(!s) return; const i=S.indexOf(s); const p=s.pct;
  series.tPhase+=dt;
  const left=series.phaseDur-series.tPhase;
  if(!series.cwDone&&left<=30&&left>0&&(((series.phase==="rest"||series.phase==="setrest")&&series.ctrlDue)||series.phase==="endprep")){ series.cwDone=true; if(window.BFSound) BFSound.cue("cmv"); }
  if(left<=3 && Math.ceil(left)!==series.lastBeep && left>0){ series.lastBeep=Math.ceil(left); if(!["hold","ctrl","end","start"].includes(series.phase)) audio.beep(660,0.08); }
  if(series.phase==="hold"){ const c=series.cur; c.n++; c.sum+=p; c.peak=Math.max(c.peak,p); const it=inTarget(p); if(it) c.in++;
    if(settings.goal==="ladder"&&c.st){ const k=ladderStep(), q=c.st[k], tk=series.tPhase-k*settings.seriesHold/4; if(tk>0.8){ q.n++; q.sum+=p; if(it) q.in++; } }
    if(series.tPhase>0.8){ if(it) series.goodT+=dt; series.health=clamp(series.health+(it?0.9:-0.35)*dt,0,1); }
    if(inTarget(disp[i])!==series.lastIn){ series.lastIn=inTarget(disp[i]); if(series.lastIn) audio.enter(); } }
  if(series.phase==="ctrl"||series.phase==="end"||series.phase==="start") series.buf.push({t:perf(),mv:s.mv});
  if(series.phase==="startgate"){ series.restBuf.push(s.mv); if(series.restBuf.length>90) series.restBuf.shift(); }
  if(series.phase==="hold"){ const c=series.cur, pr=pRawMyo(s), t=series.tPhase; if(c.on==null&&pr>=10) c.on=t; if(c.on!=null&&c.reach==null&&pr>=c.lo) c.reach=t; }
  if(["startcd","endcd","ctrlprep"].includes(series.phase)){ const k=Math.ceil(series.phaseDur-series.tPhase); if(k>0&&k!==series.cdBeep){ series.cdBeep=k; audio.beep(660,0.08); } }
  if(series.phase==="hold"&&!series.encDone&&series.phaseDur>=8&&series.tPhase>=Math.max(series.phaseDur/2,series.phaseDur-5)){ series.encDone=true; if(funOn()) BFSound.say(funL("dur","")); }
  if(series.tPhase<series.phaseDur) return;
  const ph=series.phase;
  if((ph==="rest"||ph==="setrest")&&series.ctrlDue){ series.ctrlDue=false; series.ctrlTrials=[]; setPhase("ctrlgate",1e9); return; }
  if(ph==="prep"||ph==="rest"||ph==="setrest"){
    series.k++; series.rep=series.k; series.set=Math.floor((series.k-1)/settings.seriesReps)+1;
    setPhase("hold",settings.seriesHold); series.cur=newCur(); audio.tone(988,0.3,"triangle",0.2); if(funOn()) BFSound.say(funL("go",""));
    game.score=0; game.spawned=0; game._sp=0; game.stars=[]; game.side=0; game.sideT=0; game.tot=0; game.inT=0;
  } else if(ph==="hold"){
    const c=series.cur; const rep={rep:series.k, set:series.set, seuil:c.lo, peak:+c.peak.toFixed(1), mean:+(c.sum/Math.max(1,c.n)).toFixed(1), inT:+(c.in/Math.max(1,c.n)*100).toFixed(0)}; rep.ok=rep.inT>=60; if(Z().goal==="above"&&c.on!=null&&c.reach!=null) rep.ms_seuil=Math.round((c.reach-c.on)*1000);
    if(settings.goal==="ladder"&&c.st){ const lv=ladderLv(); rep.paliers=c.st.map((q,k)=>({cible:lv[k],moy:+(q.sum/Math.max(1,q.n)).toFixed(1),inT:Math.round(q.in/Math.max(1,q.n)*100)})); rep.seuil=lv.join("-"); }
    if(series.repFb&&series.repFb.key===series.k+"|"+series.repFb.view){ try{ rep.fb={vue:series.repFb.view,...series.repFb.result().metrics}; }catch(_){} }
    else if(settings.seriesView==="ballon") rep.fb={vue:"ballon",etoiles:game.score||0,apparues:game.spawned||0};
    series.reps.push(rep); saveDraft();
    if(rep.ok){ audio.success(); spawn(W*0.5,H*0.45,"#22c55e",50,7); } else audio.fail();
    if((series.k%settings.seriesReps===0||series.k>=totalReps())&&window.BFSound) setTimeout(()=>BFSound.cue("serie"),700);
    if(series.k>=totalReps()&&funOn()) setTimeout(()=>BFSound.say(funL("fin","")),3400);
    if(series.k>=totalReps()){ if(settings.endCmv&&s.mvc){ setPhase("endprep",settings.endRest||120); } else stopSeries(true); return; }
    const lastOfSet=series.k%settings.seriesReps===0;
    const due=s.mvc&&(settings.ctrl==="set"?(lastOfSet&&settings.seriesSets>1):(+settings.ctrl>0&&series.k%(+settings.ctrl)===0));
    series.nextRest=lastOfSet?settings.seriesSetRest:settings.seriesRest; series.nextRestPh=lastOfSet?"setrest":"rest";
    series.ctrlDue=!!due; setPhase(series.nextRestPh,series.nextRest);
  } else if(ph==="ctrlprep"){ series.buf=[]; cmvGo(); setPhase("ctrl",CMV_DUR);
  } else if(ph==="startcd"){ series.buf=[]; cmvGo(); setPhase("start",CMV_DUR);
  } else if(ph==="endcd"){ series.buf=[]; cmvGo(); setPhase("end",CMV_DUR);
  } else if(ph==="ctrl"){ audio.beep(440,0.3); series.ctrlTrials=series.ctrlTrials||[]; series.ctrlTrials.push(maxOf(series.buf,s.rest)); setPhase("ctrlres",1e9);
  } else if(ph==="ctrlok"){ const val=Math.max(...series.ctrlTrials), ntr=series.ctrlTrials.length; series.ctrlTrials=[]; const ref=series.startMvc||s.mvc, pct=ref?val/ref*100:0, d=pct-100;
    const c={afterRep:series.k,val,pct,delta:d,decision:"continuer",at:Date.now(),essais:ntr}; series.controls.push(c); saveDraft();
    const goRest=()=>{ series.paused=false; setPhase("prep",5); };
    if(d<=-settings.ctrlDrop){ series.paused=true;
      choice(`<h2 style="color:var(--bad)">Baisse de ${Math.abs(d).toFixed(0)} %</h2><p>Activation maximale ${(val*1000).toFixed(0)} µV contre ${(ref*1000).toFixed(0)} µV au départ : au-delà du seuil d'alerte (${settings.ctrlDrop} %). Fatigue, ou électrode qui a bougé ?</p>`,
        [["Continuer",goRest],["Alléger (−10 %)",()=>{ adjust(-10); c.decision="allégé −10 %"; goRest(); }],["Arrêter l'exercice",()=>{ c.decision="arrêt"; series.paused=false; if(settings.endCmv) setPhase("endprep",settings.endRest||120); else stopSeries(false); },"danger"]]);
    } else if(d>=settings.ctrlRise){ series.paused=true;
      choice(`<h2 style="color:var(--ok)">Hausse de ${d.toFixed(0)} %</h2><p>Activation maximale ${(val*1000).toFixed(0)} µV contre ${(ref*1000).toFixed(0)} µV au départ : l'inhibition se lève ?</p><p>Avec la nouvelle référence, le même seuil de ${settings.lo} % demandera plus d'activation.</p>`,
        [["Garder la référence",goRest],["Nouvelle référence",()=>{ s.mvc=val; store.set(calKey(s),{rest:s.rest,mvc:s.mvc,centered:s.centered,date:Date.now()}); c.decision="nouvelle réf."; goRest(); },"primary"]]);
    } else { toast("Contrôle : "+(d>0?"+":"")+d.toFixed(0)+" %"); goRest(); }
  } else if(ph==="endprep"){ series.endTrials=series.endTrials||[]; audio.beep(880,0.15); setPhase("endgate",1e9);
  } else if(ph==="end"){ audio.beep(440,0.3); const val=maxOf(series.buf,s.rest), ref=series.startMvc||s.mvc; series.endTrials.push(val);
    const best=Math.max(...series.endTrials); series.endCmv={val:best,pct:ref?best/ref*100:0,trials:series.endTrials.slice(),at:Date.now()}; setPhase("endres",1e9);
  } else if(ph==="start"){ audio.beep(440,0.3); const val=maxOf(series.buf,s.rest); series.startTrials.push(val); setPhase("startres",1e9); }
}
function startLaunch(){ const s=connected()[0]; if(s&&!s.rest&&series.restBuf.length){ const v=series.restBuf.slice().sort((a,b)=>a-b); s.rest=v[Math.floor(v.length/2)]; } series.cdBeep=0; setPhase("startcd",CMV_PREP); }
function startAgain(){ setPhase("startgate",1e9); }
function startValidate(){ const s=connected()[0]; const best=Math.max(...series.startTrials); if(s&&best>0){ s.mvc=best; series.startMvc=best; store.set(calKey(s),{rest:s.rest,mvc:s.mvc,centered:s.centered,date:Date.now()}); } series.startCmvRes={val:best,trials:series.startTrials.slice(),at:Date.now()}; setPhase("prep",3); }
/* 09/12 : CMV harmonisée avec Isofeed : témoin « relâché » → Mesurer → 3 s (bips 3-2-1) → 4 s → Refaire / Valider */
const CMV_PREP=3, CMV_DUR=4;
function funL(k,t){ return window.BFSound&&BFSound.line?BFSound.line(k,t):t; }
function funOn(){ return !!(window.BFSound&&BFSound.fun&&BFSound.fun()); }
function cmvGo(){ audio.beep(990,0.25); if(window.BFSound) BFSound.say(funL("go","Poussez !")); }
function endLaunch(){ series.cdBeep=0; setPhase("endcd",CMV_PREP); }
function endAgain(){ setPhase("endgate",1e9); }
function endValidate(){ stopSeries(true); }
function drawEndGate(){ const s=connected()[0], i=S.indexOf(s), p=disp[i], ref=series.startMvc||s.mvc, st=series.phase.startsWith("start"), nm=st?"CMV de départ":series.phase==="ctrlgate"?"CMV de contrôle après rép. "+series.k:"CMV de fin";
  if(st&&series.phase==="startres"){ const best=Math.max(...series.startTrials); txt(nm+(series.startTrials.length>1?" · meilleure de "+series.startTrials.length+" essais":""),W/2,H*0.14,Math.round(Math.max(16,H*0.045)),"#8c9bbd","center",700);
    const t=(best*1000).toFixed(0)+" µV"; txt(t,W/2,H*0.4,fitTxt(t,W*0.8,Math.round(Math.min(H*0.26,W*0.2)),800),"#22c55e","center",800);
    const l2="Devient la référence 100 % de la séance"+(s.mvc&&s.mvc!==best?" (précédente : "+(s.mvc*1000).toFixed(0)+" µV)":""); txt(l2,W/2,H*0.6,fitTxt(l2,W*0.9,Math.round(H*0.04),600),"#e8eefc","center",600);
    const l3="Essais : "+series.startTrials.map(v=>(v*1000).toFixed(0)).join(" / ")+" µV"; txt(l3,W/2,H*0.7,fitTxt(l3,W*0.9,Math.round(H*0.035),500),"#8c9bbd","center",500); return; }
  if(series.phase==="ctrlres"){ const tr=series.ctrlTrials, best=Math.max(...tr), d=ref?best/ref*100-100:0, col=d<=-settings.ctrlDrop?"#f43f5e":d>=settings.ctrlRise?"#22c55e":"#e8eefc";
    txt("CMV de contrôle après rép. "+series.k+(tr.length>1?" · meilleure de "+tr.length+" essais":""),W/2,H*0.14,Math.round(Math.max(16,H*0.045)),"#8c9bbd","center",700);
    const t=(d>0?"+":"")+d.toFixed(0)+" %"; txt(t,W/2,H*0.4,fitTxt(t,W*0.8,Math.round(Math.min(H*0.3,W*0.24)),800),col,"center",800);
    const l2=(best*1000).toFixed(0)+" µV contre "+(ref*1000).toFixed(0)+" µV au départ"; txt(l2,W/2,H*0.6,fitTxt(l2,W*0.9,Math.round(H*0.045),600),"#e8eefc","center",600);
    const l3="Essais : "+tr.map(v=>(v*1000).toFixed(0)).join(" / ")+" µV · la meilleure est gardée"; txt(l3,W/2,H*0.7,fitTxt(l3,W*0.9,Math.round(H*0.035),500),"#8c9bbd","center",500);
    {const h="« ↻ Refaire » ou « ✓ Valider » en bas";txt(h,W/2,H*0.82,fitTxt(h,W*0.7,Math.round(Math.max(13,H*0.03)),500),"#8c9bbd","center",500);} return; }
  if(series.phase==="endgate"||series.phase==="startgate"||series.phase==="ctrlgate"){ const ok=s.mvc?p<5:(s.rest?s.mv<=s.rest*2+0.003:null), col=ok==null?"#e8eefc":ok?"#22c55e":"#f59e0b"; const n=((st?series.startTrials:series.phase==="ctrlgate"?series.ctrlTrials:series.endTrials)||[]).length;
    const lab=nm+(n?" · essai "+(n+1):"")+" · patient relâché"+(st?", position de travail":", même position qu'au départ");
    txt(lab,W/2,H*0.12,fitTxt(lab,W*0.92,Math.round(H*0.045),700),"#8c9bbd","center",700);
    const t=s.mvc?Math.round(p)+" %":(s.mv*1000).toFixed(0)+" µV"; txt(t,W/2,H*0.4,fitTxt(t,W*0.8,Math.round(Math.min(H*0.34,W*0.26)),800),col,"center",800);
    txt((s.mv*1000).toFixed(0)+" µV",W/2,H*0.6,Math.round(Math.max(14,H*0.04)),"#8c9bbd","center",600);
    const m=ok==null?"Pas encore de référence : vérifiez que le muscle est relâché, puis lancez":ok?"✓ Relâché : vous pouvez mesurer la CMV":"Pas relâché : le muscle doit être au repos avant de lancer";
    txt(m,W/2,H*0.72,fitTxt(m,W*0.92,Math.round(H*0.045),700),col,"center",700);
    {const h="Bouton « ▶ Mesurer la CMV » en bas : 3 s de préparation, 4 s de mesure";txt(h,W/2,H*0.82,fitTxt(h,W*0.7,Math.round(Math.max(13,H*0.03)),500),"#8c9bbd","center",500);}
  } else { const e=series.endCmv, d=e.pct-100, col=d<=-settings.ctrlDrop?"#f43f5e":d>=settings.ctrlRise?"#22c55e":"#e8eefc";
    txt("CMV de fin"+(e.trials.length>1?" · meilleure de "+e.trials.length+" essais":""),W/2,H*0.14,Math.round(Math.max(16,H*0.045)),"#8c9bbd","center",700);
    const t=(d>0?"+":"")+d.toFixed(0)+" %"; txt(t,W/2,H*0.4,fitTxt(t,W*0.8,Math.round(Math.min(H*0.3,W*0.24)),800),col,"center",800);
    const l2=(e.val*1000).toFixed(0)+" µV contre "+(ref*1000).toFixed(0)+" µV au départ"; txt(l2,W/2,H*0.6,fitTxt(l2,W*0.9,Math.round(H*0.045),600),"#e8eefc","center",600);
    const l3="Essais : "+e.trials.map(v=>(v*1000).toFixed(0)).join(" / ")+" µV · la meilleure est gardée"; txt(l3,W/2,H*0.7,fitTxt(l3,W*0.9,Math.round(H*0.035),500),"#8c9bbd","center",500);
    {const h="« ↻ Refaire » ou « ✓ Valider » en bas";txt(h,W/2,H*0.82,fitTxt(h,W*0.7,Math.round(Math.max(13,H*0.03)),500),"#8c9bbd","center",500);} } }
function phaseLabel(){ const ph=series.phase; return !series.running?(ph==="done"?"Terminé !":"Prêt"):series.paused?"En pause":ph==="prep"?"Préparez-vous":ph==="hold"?(Z().goal==="below"?"RELÂCHEZ":"CONTRACTEZ"):ph==="ctrlprep"?"Contrôle : relâchez":ph==="startcd"?"CMV de départ : préparez-vous":ph==="endcd"?"CMV de fin : préparez-vous":ph==="ctrl"?"CMV : POUSSEZ !":ph==="endprep"?"Pause avant CMV de fin":ph==="startgate"?"CMV de départ : prêt ?":ph==="start"?"CMV de départ : POUSSEZ !":ph==="startres"?"CMV de départ : résultat":ph==="endgate"?"CMV de fin : prêt ?":ph==="endres"?"CMV de fin : résultat":ph==="end"?"CMV de fin : POUSSEZ !":ph==="setrest"?(series.ctrlDue?"REPOS (série) · puis CMV":"REPOS (série)"):(series.ctrlDue?"REPOS · puis CMV de contrôle":"REPOS"); }
function drawSeries(dt){
  const act=connected(); if(!act.length){ emptyState(); return; }
  if(series.running&&["endgate","endres","startgate","startres","ctrlgate","ctrlres"].includes(series.phase)){ drawEndGate(); return; }
  if(FB_EXTRA.includes(settings.seriesView)){ if(series.running&&series.phase!=="hold"){ drawSeriesBig("big"); return; } drawSeriesFb(dt,settings.seriesView); return; }
  const v=settings.seriesView; if(v==="wall"||v==="garden"){ (v==="wall"?drawWallS:drawGardenS)(dt); seriesHud(); return; }
  if(v==="big"||v==="simple"){ drawSeriesBig(v); return; }
  if(v==="curve"){ if(series.running&&series.phase!=="hold"){ drawSeriesBig("big"); return; }
    drawCurve(); const s0=connected()[0], p0=disp[S.indexOf(s0)], sz=Math.round(Math.min(H*0.16,W*0.12));
    ctx.fillStyle="rgba(11,18,32,.72)"; rr(W-sz*3.1-20,40,sz*3.1,sz*(series.running?2.1:1.25),14); ctx.fill();
    txt(Math.round(p0)+" %",W-30,40+sz*0.65,sz,zoneColor(p0),"right");
    if(series.running){ const left=Math.max(0,series.phaseDur-series.tPhase); txt((left>=10?Math.ceil(left):left.toFixed(1))+" s",W-30,40+sz*1.55,Math.round(sz*0.6),"#ffffff","right"); }
    txt("Rép. "+Math.min(Math.max(series.k,1),totalReps())+" / "+totalReps(),W-20,24,Math.max(13,H*0.026),"#8c9bbd","right",700);
    if(curveFrozen.on){ const t="❄ courbe figée · la séance continue"; const fs=fitTxt(t,W*0.6,Math.max(13,H*0.03),700); ctx.fillStyle="rgba(11,18,32,.8)"; rr(60,H-130,ctx.measureText(t).width+20,fs+16,10); ctx.fill(); txt(t,70,H-130+(fs+16)/2,fs,"#fde047","left",700); }
    return; }
  const s=act[0], i=S.indexOf(s), p=disp[i];
  const cx=W*0.36, cy=H*0.5, R=Math.min(W*0.26,H*0.38);
  ctx.lineWidth=22; ctx.strokeStyle="#16213a"; ctx.beginPath(); ctx.arc(cx,cy,R,0,7); ctx.stroke();
  const frac= series.running? clamp(series.tPhase/series.phaseDur,0,1):0;
  const phCol= series.phase==="hold"? (inTarget(p)?"#22c55e":"#f43f5e") : (series.phase==="ctrl"||series.phase==="end")?"#fde047" : series.phase==="rest"||series.phase==="setrest"?"#38bdf8":"#8c9bbd";
  ctx.strokeStyle=phCol; ctx.lineCap="round"; ctx.beginPath(); ctx.arc(cx,cy,R,-Math.PI/2,-Math.PI/2+frac*Math.PI*2); ctx.stroke(); ctx.lineCap="butt";
  const maxP=curMax; const inner=R-26;
  ctx.save(); ctx.beginPath(); ctx.arc(cx,cy,inner,0,7); ctx.clip();
  ctx.fillStyle="#0e1628"; ctx.fillRect(cx-inner,cy-inner,inner*2,inner*2);
  const Yp=v=>cy+inner-clamp(v,0,maxP)/maxP*inner*2; const yy=Yp(p);
  if(Z().goal==="reach"){ const y1=Yp(Z().hi), y2=Yp(Z().lo); ctx.fillStyle="#22c55e22"; ctx.fillRect(cx-inner,y1,inner*2,y2-y1); }
  else if(Z().goal==="above"){ const y2=Yp(Z().lo); ctx.fillStyle="#22c55e1c"; ctx.fillRect(cx-inner,cy-inner,inner*2,y2-(cy-inner)); }
  else { const y2=Yp(settings.lo); ctx.fillStyle="#22c55e18"; ctx.fillRect(cx-inner,y2,inner*2,cy+inner-y2); }
  const g=ctx.createLinearGradient(0,cy+inner,0,yy); g.addColorStop(0,s.color); g.addColorStop(1,zoneColor(p)); ctx.fillStyle=g;
  ctx.beginPath(); ctx.moveTo(cx-inner,yy); for(let x=-inner;x<=inner;x+=6) ctx.lineTo(cx+x,yy+Math.sin(x/20+perf()/220)*5); ctx.lineTo(cx+inner,cy+inner); ctx.lineTo(cx-inner,cy+inner); ctx.fill();
  if(Z().goal!=="reach"){ ctx.strokeStyle="#fff"; ctx.lineWidth=3; ctx.beginPath(); ctx.moveTo(cx-inner,Yp(Z().lo)); ctx.lineTo(cx+inner,Yp(Z().lo)); ctx.stroke(); }
  ctx.restore();
  txt(phaseLabel(),cx,cy-R*0.32,Math.max(22,R*0.15),"#e8eefc");
  if(series.running) txt(Math.ceil(series.phaseDur-series.tPhase)+"",cx,cy+R*0.05,R*0.5,"#ffffff");
  txt(Math.round(p)+" %",cx,cy+R*0.45,R*0.13,zoneColor(p));
  const n=totalReps(), bx=W*0.66, bw=Math.min(W*0.3,420), cell=Math.min(56,bw/n-8);
  txt("Répétition "+Math.min(series.k,n)+" / "+n+(settings.seriesSets>1?" · série "+series.set+"/"+settings.seriesSets:""), bx+bw/2, H*0.2, 22, "#e8eefc");
  for(let k=0;k<n;k++){ const r=series.reps[k]; const x=bx+k*(bw/n)+(bw/n-cell)/2, y=H*0.28;
    ctx.fillStyle= r? (r.ok?"#22c55e":"#f59e0b") : (k===series.k-1&&series.phase==="hold"?"#334a75":"#16213a"); rr(x,y,cell,cell,12); ctx.fill();
    txt(r? (r.ok?"★":"·") : (k+1)+"", x+cell/2,y+cell/2, r?cell*0.5:14, r?"#04201c":"#5b6b8c"); }
  const hy=H*0.48, hh=H*0.36;
  ctx.lineWidth=1; ctx.strokeStyle="#25324e"; ctx.strokeRect(bx,hy,bw,hh);
  txt("pic / moyenne par rép. (%CMV)",bx,hy-14,12,"#8c9bbd","left",600);
  series.reps.forEach((r,k)=>{ const x=bx+k*(bw/n)+4, w2=bw/n-8; const h1=clamp(r.peak,0,maxP)/maxP*hh, h2=clamp(r.mean,0,maxP)/maxP*hh;
    ctx.fillStyle="#38bdf855"; ctx.fillRect(x,hy+hh-h1,w2,h1); ctx.fillStyle=r.ok?"#22c55e":"#f59e0b"; ctx.fillRect(x+w2*0.2,hy+hh-h2,w2*0.6,h2); });
}
/* ---- Vue « lisible à 3 m » (même gabarit qu'Isofeed) ---- */
function fitTxt(t,maxW,size,weight){ let fs=size; ctx.font=(weight||400)+" "+fs+"px system-ui,sans-serif"; while(fs>11&&ctx.measureText(t).width>maxW){ fs--; ctx.font=(weight||400)+" "+fs+"px system-ui,sans-serif"; } return fs; }
function drawSeriesBig(v){
  const s=connected()[0], i=S.indexOf(s), p=disp[i], n=totalReps(), maxP=Math.max(110,curMax||110);
  const left=Math.max(0,series.phaseDur-series.tPhase), ph=series.phase, work=series.running&&(ph==="hold");
  const info="Rép. "+Math.min(Math.max(series.k,1),n)+" / "+n+(settings.seriesSets>1?" · série "+series.set+"/"+settings.seriesSets:"");
  txt(info,W-20,28,Math.max(14,H*0.03),"#8c9bbd","right",700);
  if(series.running&&!work){
    const lab=series.paused?"En pause":ph==="prep"?"Préparez-vous":ph==="rest"?"Repos":ph==="setrest"?"Repos entre séries":ph==="ctrlprep"||ph==="ctrl"?"CMV de contrôle":ph==="endprep"?"Pause avant la CMV de fin":ph==="end"||ph==="endcd"?"CMV de fin":ph==="start"||ph==="startcd"?"CMV de départ":phaseLabel();
    const t=left>=60?Math.floor(left/60)+":"+String(Math.ceil(left%60)%60).padStart(2,"0"):String(Math.ceil(left));
    fitTxt(lab,W*0.9,Math.round(H*0.06),700); txt(lab,W/2,H*0.26,Math.round(fitTxt(lab,W*0.9,Math.round(H*0.06),700)),"#8c9bbd","center",700);
    txt(t,W/2,H*0.52,Math.round(Math.min(H*0.36,W*0.28)),ph==="ctrl"||ph==="end"||ph==="start"?"#fde047":"#ffffff");
    const last=series.reps[series.reps.length-1];
    if(last&&(ph==="rest"||ph==="setrest")){ const m="Rép. "+last.rep+" : "+last.inT+" % du temps "+(Z().goal==="above"?"au-dessus du seuil":"dans la cible")+" · pic "+Math.round(last.peak)+" %"; txt(m,W/2,H*0.8,fitTxt(m,W*0.92,Math.round(H*0.04)),last.ok?"#22c55e":"#f59e0b","center",600); }
    if(["ctrlprep","startcd","endcd"].includes(ph)) txt("Relâchez… puis poussez au signal",W/2,H*0.8,Math.round(H*0.045),"#8c9bbd");
    if(ph==="ctrl"||ph==="end"||ph==="start"){ txt("Contraction maximale !",W/2,H*0.8,Math.round(H*0.05),"#fde047"); }
    return; }
  const ok=inTarget(p), col=zoneColor(p), thr=Z().goal==="reach"?Z().lo:Z().lo;
  if(v==="simple"){
    const x0=W*0.05,x1=W*0.95,h=H*0.42,y0=H*0.14; ctx.fillStyle="#16213a"; ctx.fillRect(x0,y0,x1-x0,h);
    if(Z().goal==="reach"){ const a=x0+(x1-x0)*Z().lo/maxP,b=x0+(x1-x0)*Z().hi/maxP; ctx.fillStyle="#22c55e22"; ctx.fillRect(a,y0,b-a,h); }
    ctx.fillStyle=col; ctx.fillRect(x0,y0,(x1-x0)*clamp(p,0,maxP)/maxP,h);
    const xt=x0+(x1-x0)*clamp(thr,0,maxP)/maxP; ctx.fillStyle="#fff"; ctx.fillRect(xt-3,y0-12,6,h+24);
    txt(Math.round(p)+" %",W/2,y0+h/2,Math.round(Math.min(h*0.62,(x1-x0)*0.22)),ok?"#04201c":"#ffffff");
    subBig(W/2,y0+h+H*0.07,left,work); return; }
  const gw=Math.max(36,W*0.05),gx=W*0.05,top=H*0.1,bot=H*0.92; const Y=q=>bot-clamp(q,0,maxP)/maxP*(bot-top);
  ctx.fillStyle="#16213a"; ctx.fillRect(gx,top,gw,bot-top);
  if(Z().goal==="reach"){ ctx.fillStyle="#22c55e33"; ctx.fillRect(gx,Y(Z().hi),gw,Y(Z().lo)-Y(Z().hi)); }
  ctx.fillStyle=col; ctx.fillRect(gx,Y(p),gw,bot-Y(p));
  ctx.fillStyle="#fff"; ctx.fillRect(gx-6,Y(thr)-2,gw+12,4); txt(Z().goal==="below"?"plafond":"seuil",gx+gw+10,Y(thr),Math.max(12,H*0.032),"#8c9bbd","left",600);
  if(series.cur&&series.cur.peak){ const yp=Y(series.cur.peak); ctx.strokeStyle="#8c9bbd"; ctx.setLineDash([6,5]); ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(gx-4,yp); ctx.lineTo(gx+gw+4,yp); ctx.stroke(); ctx.setLineDash([]); txt("pic",gx+gw+10,yp,Math.max(12,H*0.032),"#8c9bbd","left",600); }
  const cx=gx+gw+(W-gx-gw)/2, size=Math.round(Math.min(H*0.4,W*0.24));
  ctx.font="800 "+size+"px system-ui,sans-serif"; const num=Math.round(p)+""; const wN=ctx.measureText(num).width;
  txt(num,cx,H*0.36,size,col); txt("%",cx+wN/2+size*0.05,H*0.36+size*0.12,Math.round(size*0.36),col,"left");
  subBig(cx,H*0.62,left,work);
}
function subBig(x,y,left,work){ const size=Math.round(Math.max(14,H*0.045)); const parts=[(settings.goal==="ladder"?"palier "+(ladderStep()+1)+"/4 · ":"")+(Z().goal==="reach"?"cible "+Z().lo+"–"+Z().hi:Z().goal==="below"?"rester sous "+Z().lo:"seuil "+Z().lo)+" %"];
  const s=connected()[0]; if(s) parts.push((s.mv*1000).toFixed(0)+" µV");
  txt(parts.join(" · "),x,y,size,"#8c9bbd","center",500);
  if(work){ txt(left>=10?String(Math.ceil(left)):left.toFixed(1),x,y+size*2.3,Math.round(size*2.4),"#ffffff"); txt("s restantes",x,y+size*3.9,Math.round(size*0.8),"#8c9bbd","center",500); } }
function seriesHud(){ txt(phaseLabel(),56,34,22,"#e8eefc","left"); if(series.running&&!series.paused) txt(Math.ceil(series.phaseDur-series.tPhase)+" s",W-24,30,26,"#ffffff","right"); txt("Rép. "+Math.min(series.k,totalReps())+"/"+totalReps(),W-24,60,15,"#8c9bbd","right",700); }
function miniG(p){ const maxP=curMax, top=70, bot=H-70, x=14, w=26; ctx.fillStyle="rgba(0,0,0,.35)"; ctx.fillRect(x,top,w,bot-top); const y=v=>bot-clamp(v,0,maxP)/maxP*(bot-top); ctx.fillStyle=zoneColor(p); ctx.fillRect(x+3,y(p),w-6,bot-y(p)); ctx.fillStyle="#fff"; ctx.fillRect(x-4,y(settings.lo)-1.5,w+8,3); txt(settings.lo+"%",x+w+6,y(settings.lo),12,"#fff","left",700); }
function drawWallS(dt,st){ st=st||series; const s=connected()[0], p=disp[S.indexOf(s)], it=(st===series?st.phase==="hold":st.running)&&inTarget(p);
  const g=ctx.createLinearGradient(0,0,0,H); g.addColorStop(0,"#1b2838"); g.addColorStop(1,"#34495e"); ctx.fillStyle=g; ctx.fillRect(0,0,W,H); ctx.fillStyle="#3b4a3a"; ctx.fillRect(0,H-40,W,40);
  const cols=8,rows=6,nb=cols*rows,per=(st.goalT||60)/nb,gt=st.goodT||0,broken=Math.min(nb,Math.floor(gt/per)),frac=broken>=nb?0:(gt%per)/per;
  const bw=Math.min(92,(W-180)/(cols+0.5)),bh=bw*0.46,wx=(W-bw*(cols+0.5))/2,wy=H-40-bh*rows; const pos=k=>{const r=Math.floor(k/cols),c=k%cols;return[wx+c*bw+(r%2?bw/2:0),wy+r*bh]};
  st.fall=st.fall||[]; if(st.lastBroken==null) st.lastBroken=broken;
  while(st.lastBroken<broken){ const [x,y]=pos(st.lastBroken); st.fall.push({x,y,vx:(Math.random()-.5)*5,vy:-4,r:0,vr:(Math.random()-.5)*.3}); st.lastBroken++; audio.tone(180,0.09,"square",0.12); }
  for(let k=broken;k<nb;k++){ let [x,y]=pos(k); if(k===broken&&it){ x+=(Math.random()-.5)*3; y+=(Math.random()-.5)*2; } ctx.fillStyle=k===broken?"#c8644a":"#a9472f"; ctx.fillRect(x+2,y+2,bw-4,bh-4); ctx.strokeStyle="#5c2618"; ctx.lineWidth=2; ctx.strokeRect(x+2,y+2,bw-4,bh-4);
    if(k===broken&&frac>0){ ctx.strokeStyle="#2b120b"; ctx.beginPath(); const nn=1+Math.floor(frac*5); for(let q=0;q<nn;q++){ const cx=x+bw*(0.2+0.6*((q*37)%10)/10); ctx.moveTo(cx,y+3); ctx.lineTo(cx+(q%2?8:-8),y+bh/2); ctx.lineTo(cx+(q%2?2:-3),y+bh-3); } ctx.stroke(); } }
  st.fall.forEach(b=>{ b.x+=b.vx; b.y+=b.vy; b.vy+=0.5; b.r+=b.vr; ctx.save(); ctx.translate(b.x+bw/2,b.y+bh/2); ctx.rotate(b.r); ctx.fillStyle="#a9472f"; ctx.fillRect(-bw/2+2,-bh/2+2,bw-4,bh-4); ctx.restore(); }); st.fall=st.fall.filter(b=>b.y<H+60);
  if(broken>=nb&&!st.wallDone){ st.wallDone=true; audio.success(); spawn(W/2,H/2,"#fde047",90,9); }
  txt("🧱 "+broken+"/"+nb,56,62,20,"#fff","left",700); miniG(p); }
function drawGardenS(dt,st){ st=st||series; const s=connected()[0], p=disp[S.indexOf(s)], it=(st===series?st.phase==="hold":st.running)&&inTarget(p), gr=clamp((st.goodT||0)/(st.goalT||60),0,1), h=st.health??1, t=perf()/1000;
  const g=ctx.createLinearGradient(0,0,0,H); g.addColorStop(0,it?"#7cc8ff":"#a9bccb"); g.addColorStop(1,"#e8f4ff"); ctx.fillStyle=g; ctx.fillRect(0,0,W,H);
  ctx.fillStyle=it?"#ffd23f":"#e6d9a3"; ctx.beginPath(); ctx.arc(W*0.7,90,it?44:38,0,7); ctx.fill();
  ctx.fillStyle="#6b4a2b"; ctx.fillRect(0,H-60,W,60); ctx.fillStyle="#7d5a36"; ctx.beginPath(); ctx.ellipse(W/2,H-60,120,18,0,0,7); ctx.fill();
  const bx=W/2,by=H-60,H2=18+gr*(H-200),dr=1-h,tipX=bx+dr*80,tipY=by-H2+dr*Math.min(60,H2*0.3),c1x=bx,c1y=by-H2*0.6;
  const mix=(a,b,k)=>a.map((v,q)=>Math.round(v+(b[q]-v)*k)); ctx.strokeStyle="rgb("+mix([59,165,92],[139,107,61],dr)+")"; ctx.lineWidth=7; ctx.lineCap="round"; ctx.beginPath(); ctx.moveTo(bx,by); ctx.quadraticCurveTo(c1x,c1y,tipX,tipY); ctx.stroke(); ctx.lineCap="butt";
  const Q=k=>[(1-k)**2*bx+2*(1-k)*k*c1x+k*k*tipX,(1-k)**2*by+2*(1-k)*k*c1y+k*k*tipY]; const nl=Math.floor(gr*12);
  for(let q=0;q<nl;q++){ const [x,y]=Q((q+1)/(nl+1.5)); const sd=q%2?1:-1; ctx.save(); ctx.translate(x,y); ctx.rotate(sd*(1.1-0.3*h)+dr*0.9*sd); ctx.fillStyle="rgb("+mix([70,190,100],[150,130,70],dr)+")"; ctx.beginPath(); ctx.ellipse(sd*18,0,20,8,0,0,7); ctx.fill(); ctx.restore(); }
  if(gr>0.2){ const fs=6+gr*26; ctx.fillStyle="rgb("+mix([255,111,165],[190,150,140],dr)+")"; for(let q=0;q<6;q++){ const a=q*Math.PI/3+t*0.2; ctx.beginPath(); ctx.arc(tipX+Math.cos(a)*fs*0.8,tipY+Math.sin(a)*fs*0.8,fs*0.6,0,7); ctx.fill(); } ctx.fillStyle="#ffd23f"; ctx.beginPath(); ctx.arc(tipX,tipY,fs*0.5,0,7); ctx.fill(); }
  if(gr>=1&&!st.gardenDone){ st.gardenDone=true; audio.success(); spawn(W/2,H/2,"#fde047",90,9); }
  txt("🌱 "+Math.round(gr*100)+" %",56,62,20,"#1e3a2a","left",700); miniG(p); }

function adjust(dv){ if(settings.goal==="reach"){ settings.lo=clamp(settings.lo+dv,1,150); settings.hi=clamp(settings.hi+dv,settings.lo+2,160); } else settings.lo=clamp(settings.lo+dv,1,150); saveSettings(); showAdj(); try{navigator.vibrate&&navigator.vibrate(15)}catch(_){}
  const r=$("#rlo"); if(r){ r.value=settings.lo; const v=$("#vlo"); if(v) v.textContent=settings.lo; } const r2=$("#rhi"); if(r2){ r2.value=settings.hi; const v2=$("#vhi"); if(v2) v2.textContent=settings.hi; } }
function showAdj(){ const show=connected().length&&!(mode==="calib"&&game.running&&game.id==="maintien")&&!(series.running&&["endgate","endres","endprep","end","endcd","startgate","startcd","start","startres","ctrlgate","ctrlprep","ctrl","ctrlres","ctrlok"].includes(series.phase))&&(["gauge","curve","series","calib"].includes(mode)||(mode==="games"&&GAMES[game.id]&&GAMES[game.id].thr)); $("#adj").classList.toggle("show",!!show); $("#adjLbl").textContent=settings.goal==="reach"?"Zone":"Seuil"; $("#adjV").textContent=settings.goal==="reach"?settings.lo+"–"+settings.hi+" %":settings.lo+" %"; }
$("#adjM").onclick=()=>adjust(-5); $("#adjP").onclick=()=>adjust(5);
cv.addEventListener("pointerdown",e=>{ if(!connected().length||!lastGeo||!["gauge","curve"].includes(mode)) return; const r=cv.getBoundingClientRect(), y=e.clientY-r.top, g=lastGeo; if(y<g.top-10||y>g.bot+10) return;
  const pc=Math.round(((g.bot-y)/(g.bot-g.top)*g.maxP)/5)*5; if(settings.goal==="reach"){ const w=settings.hi-settings.lo; settings.lo=clamp(pc-Math.round(w/2),1,150); settings.hi=settings.lo+w; } else settings.lo=clamp(pc,1,150); adjust(0); });
/* fenêtre de choix */
function choice(html,btns){ const m=$("#chModal"); m.innerHTML=html+'<div class="row" style="margin-top:18px" id="chBtns"></div>'; const w=$("#chBtns");
  btns.forEach(([l,fn,cls])=>{ const b=document.createElement("button"); b.textContent=l; if(cls) b.className=cls; b.onclick=()=>{ $("#chOv").classList.remove("show"); fn(); }; w.appendChild(b); }); $("#chOv").classList.add("show"); }
/* bannière de connexion */
function banner(t,cls="",btns=[],auto=0){ const b=$("#cbar"); b.className="cbar "+cls; $("#cbTxt").textContent=t; const w=$("#cbBtns"); w.innerHTML="";
  btns.forEach(([l,fn])=>{ const x=document.createElement("button"); x.textContent=l; x.onclick=fn; w.appendChild(x); }); const c=document.createElement("button"); c.className="ghost"; c.textContent="✕"; c.onclick=hideBar; w.appendChild(c);
  b.style.display="flex"; clearTimeout(banner.t); if(auto) banner.t=setTimeout(hideBar,auto); }
function hideBar(){ $("#cbar").style.display="none"; }
/* réglages repris pour chaque patient */
const patKey=()=>"setup."+(($("#patient").value||"_").trim().toLowerCase());
function savePatientSetup(){ const k=["goal","lo","hi","seriesReps","seriesHold","seriesRest","seriesSets","seriesSetRest","seriesView","ctrl"]; const o={date:Date.now()}; k.forEach(x=>o[x]=settings[x]); store.set(patKey(),o); }
function applyPatientSetup(){ const o=store.get(patKey(),null); if(!o) return; const d=o.date; delete o.date; Object.assign(settings,o); saveSettings(); renderAside(); showAdj(); toast("Réglages repris de la séance du "+new Date(d).toLocaleDateString("fr-FR")+" (seuil "+settings.lo+" %)"); }
/* ---- Jeux ---- */
const GAMES={
  ballon:{e:"🎈",n:"Ballon",thr:1,dur:1,d:"Le ballon monte avec l'activation. Rester dans la cible (seuil ou zone) et attraper les étoiles."},
  wall:{e:"🧱",n:"Mur de briques",thr:1,dur:1,d:"Chaque seconde au-dessus du seuil fait tomber des briques. Abattre le mur avant la fin."},
  garden:{e:"🌱",n:"Jardin",thr:1,dur:1,d:"La plante pousse au-dessus du seuil et fane quand le patient décroche. Parfait pour les enfants."},
  cibles:{e:"🎯",n:"Cibles",dur:1,d:"Une cible apparaît à un niveau au hasard : l'atteindre et tenir 1 s. Dosage fin de l'activation."},
  reflexe:{e:"⚡",n:"Réflexe",d:"Écran vert = contracter le plus vite possible. 5 essais : temps de réaction EMG, faux départs détectés."},
  record:{e:"🏆",n:"Battre son record",d:"3 contractions maximales de 4 s avec la ligne du record du patient à dépasser."},
  maintien:{e:"⏱",n:"Record de maintien",d:"Tenir au-dessus du seuil le plus longtemps possible. L'essai s'arrête après 1 s sous le seuil ; le temps passé sous le seuil n'est pas compté. Le record du patient est la ligne à battre."},
  bougie:{e:"🕯️",n:"Bougie zen",dur:1,d:"Relâchement : la flamme grandit tant que l'activation reste très basse, et vacille au moindre recrutement. Trapèze supérieur, co-contractions parasites."},
  bascule:{e:"⚖️",n:"Bascule A/B",two:1,dur:1,d:"Avec 2 capteurs : activer le muscle désigné et garder l'autre au repos, puis inverser. Agoniste/antagoniste, VMO/VL, dissociation."}
};
/* jeux communs avec Isofeed (shared/games.js) */
if(window.BFGames) ["car","rfd","stab","sense"].forEach(k=>{ const g=BFGames.INFO[k]; GAMES[k]={e:g.e,n:g.n,d:g.d,ext:1,dur:k==="rfd"?0:1}; });
function pRawMyo(s){ if(!s) return 0; if(s.mvc) return Math.max(0,(s.mv-(s.rest||0))/s.mvc*100); return s.pct||0; }
function mkExt(){ return BFGames.create(game.id,{thr:settings.lo,amp:5,dur:game.dur,lvl:game.lvl,endW:4,word:"Contractez",beep:(f,d)=>audio.beep(f,d)}); }
const game={running:false,id:"ballon",lvl:2,dur:60,t:0,score:0,goodT:0,health:1,goalT:48,stars:[],clouds:[],ended:null};
const scoreKey=()=>"scores."+(($("#patient").value||"_").trim().toLowerCase());
function startGame(){ const act=connected(); if(!act.length){ toast("Connectez un capteur (ou le mode démo)."); return; } const G=GAMES[game.id];
  if(G.two&&act.length<2){ toast("La bascule demande 2 capteurs connectés (A et B)."); return; }
  Object.assign(game,{set:1,sets:G.dur?(settings.gameSets||1):1,results:[],resting:false,restLeft:0,spawned:0,_sp:0,running:true,t:-3,score:0,goodT:0,health:1,tot:0,inT:0,goalT:Math.max(10,game.dur*0.8),stars:[],ended:null,lastBroken:null,wallDone:false,gardenDone:false,fall:[],
    tg:null,hold:0,trials:[],phase:"wait",phaseT:0,wait:0,flash:false,side:0,sideT:0,rec:0,best:store.get("rec."+(($("#patient").value||"_").trim().toLowerCase()),0),buf:[],lastP:0});
  if(game.id==="cibles") newTarget();
  if(game.id==="reflexe"){ game.phase="ready"; game.phaseT=0; game.wait=1.5+Math.random()*3; }
  if(game.id==="record"){ game.phase="prep"; game.phaseT=0; game.trial=0; }
  if(game.id==="maintien"){ Object.assign(game,{hT:0,below:0,on:false,thr:settings.holdThr||70,hBest:store.get("hold."+(($("#patient").value||"_").trim().toLowerCase()),0)}); }
  game.ext=G.ext?mkExt():null;
  recorder.begin("game","Jeu — "+G.n+" (niv. "+game.lvl+")",{lo:settings.lo,hi:settings.hi,goal:settings.goal}); renderAside(); }
function gameResult(){ const G=GAMES[game.id]; let label="", score=0;
  const pc=game.tot?game.inT/game.tot*100:0;
  if(game.id==="ballon"){ score=Math.round(pc)*100+game.score; label=pc.toFixed(0)+" % dans la cible · ★ "+game.score+"/"+(game.spawned||0)+" attrapées"; }
  else if(game.id==="wall"){ score=game.lastBroken||0; label=score+"/48 briques"; }
  else if(game.id==="garden"){ score=Math.round(clamp(game.goodT/game.goalT,0,1)*100); label="plante à "+score+" %"; }
  else if(game.id==="cibles"){ score=game.score; label=score+" cibles en "+game.dur+" s"; }
  else if(game.id==="reflexe"){ const ok=game.trials.filter(x=>!x.fault); const m=ok.length?ok.reduce((a,x)=>a+x.rt,0)/ok.length:0; score=m?Math.round(10000-m):0; label=m?Math.round(m)+" ms en moyenne ("+ok.length+"/"+game.trials.length+" valides)":"aucun essai valide"; }
  else if(game.id==="record"){ score=Math.round(game.rec); label=Math.round(game.rec)+" % CMV"+(game.rec>game.best&&game.best?" 🏆 record battu":""); if(game.rec>game.best) store.set("rec."+(($("#patient").value||"_").trim().toLowerCase()),game.rec); }
  else if(game.id==="maintien"){ score=Math.round(game.hT*10); const nb=game.hT>game.hBest; label=game.hT.toFixed(1)+" s au-dessus de "+game.thr+" %"+(nb&&game.hBest?" 🏆 record battu (ancien "+game.hBest.toFixed(1)+" s)":""); if(nb) store.set("hold."+(($("#patient").value||"_").trim().toLowerCase()),+game.hT.toFixed(1)); }
  else if(game.id==="bougie"){ score=Math.round(pc); label=pc.toFixed(0)+" % du temps relâché (sous "+relaxThr()+" %)"; }
  else if(game.id==="bascule"){ score=Math.round(pc); label=pc.toFixed(0)+" % du temps bien dissocié"; }
  else if(G.ext&&game.ext){ const r=game.ext.result(); score=r.score; label=r.label; game.lastMetrics=r.metrics; }
  return {label,score}; }
function endGame(done){ if(!game.running) return; game.running=false; const G=GAMES[game.id]; let {label,score}=gameResult();
  if((game.sets||1)>1){ const all=(game.results||[]).concat(game.t>=0?[{label,score}]:[]); if(all.length){ score=Math.round(all.reduce((a,r)=>a+r.score,0)/all.length); label=all.map((r,k)=>"S"+(k+1)+" : "+r.label).join(" · "); } }
  game.ended={label,lvl:game.lvl}; if(mode==="calib"&&label) toast(G.e+" "+G.n+" : "+label,5000);
  if(done||(G.dur&&game.t>game.dur*0.5)){ recorder.end({resultat:label,niveau:game.lvl}); const sc=store.get(scoreKey(),{}); if(!sc[game.id]||score>sc[game.id].score){ sc[game.id]={score,label}; store.set(scoreKey(),sc); } }
  else recorder.cur=null;
  if(done){ audio.success(); spawn(W/2,H/2,"#fde047",90,9); } renderAside(); try{showAdj()}catch(_){} }
const relaxThr=()=>[0,15,10,6][game.lvl];
function newTarget(){ let n; do{ n=15+Math.random()*(game.lvl===3?75:55); }while(game.tg!=null&&Math.abs(n-game.tg)<12); game.tg=n; game.hold=0; }
function drawGameRest(){ ctx.fillStyle="#0b1220"; ctx.fillRect(0,0,W,H); const left=Math.max(0,game.restLeft); const r=game.results[game.results.length-1];
  txt("Repos · puis série "+(game.set+1)+" / "+game.sets,W/2,H*0.26,Math.round(Math.max(20,H*0.05)),"#8c9bbd","center",700);
  txt(left>=60?Math.floor(left/60)+":"+String(Math.ceil(left%60)%60).padStart(2,"0"):String(Math.ceil(left)),W/2,H*0.52,Math.round(Math.min(H*0.36,W*0.28)),"#ffffff");
  if(r) txt("Série "+game.set+" : "+r.label,W/2,H*0.8,fitTxt("Série "+game.set+" : "+r.label,W*0.92,Math.round(Math.max(16,H*0.04)),700),"#22c55e","center",700);
  const c=Math.ceil(left); if(c<=3&&c>=1&&c!==game._rb){ game._rb=c; audio.beep(660,0.1); } }
function drawGame(dt){
  const act=connected(); if(!act.length){ emptyState(); return; }
  const s=act[0], i=S.indexOf(s), p=disp[i], G=GAMES[game.id];
  if(game.running&&game.resting){ game.restLeft-=dt; drawGameRest(); if(game.restLeft<=0){ game.resting=false; game.set++;
      Object.assign(game,{t:-3,score:0,goodT:0,health:1,tot:0,inT:0,stars:[],lastBroken:null,wallDone:false,gardenDone:false,fall:[],spawned:0,_sp:0,hold:0}); if(game.id==="cibles") newTarget(); if(G.ext) game.ext=mkExt(); audio.beep(880,0.2); } return; }
  if(game.running){ game.t+=dt; if(game.t>=0&&G.dur&&game.t>=game.dur){ if(game.set<game.sets){ game.results.push(gameResult()); game.resting=true; game.restLeft=Math.max(3,settings.gameRest||30); audio.enter(); } else endGame(true); } }
  const live=game.running&&game.t>=0;
  if(live&&G.thr){ game.tot+=dt; const it=inTarget(p); if(it){ game.inT+=dt; game.goodT+=dt; } game.health=clamp(game.health+(it?0.9:-0.35)*dt,0,1); }
  if(game.id==="ballon") gBallon(dt,p,live); else if(game.id==="wall") drawWallS(dt,game); else if(game.id==="garden") drawGardenS(dt,game);
  else if(game.id==="cibles") gCibles(dt,p,live); else if(game.id==="reflexe") gReflexe(dt,p); else if(game.id==="record") gRecord(dt,p,s); else if(game.id==="maintien") gMaintien(dt,p,s); else if(game.id==="bougie") gBougie(dt,p,live); else if(game.id==="bascule") gBascule(dt,live);
  else if(G.ext&&game.ext){ if(live) game.ext.tick(pRawMyo(s)); ctx.fillStyle="#0b1220"; ctx.fillRect(0,0,W,H); game.ext.draw(ctx,W,H); if(live&&!G.dur&&game.ext.done) endGame(true); }
  // HUD commun
  if(game.running&&game.t<0) txt(Math.ceil(-game.t)+"",W/2,H/2,120,"#e8eefc");
  if(live&&G.dur&&!G.ext){ const rem=Math.max(0,game.dur-game.t); txt(Math.ceil(rem)+" s",W-24,34,26,"#ffffff","right"); }
  if(!game.running){ ctx.fillStyle="#0b1220d9"; rr(W/2-240,H/2-90,480,180,24); ctx.fill(); ctx.strokeStyle="#25324e"; ctx.stroke();
    if(game.ended){ txt(G.e+" "+G.n,W/2,H/2-44,24,"#8c9bbd"); txt(game.ended.label,W/2,H/2,26,"#e8eefc"); txt("Touchez « Jouer » pour rejouer",W/2,H/2+44,15,"#2dd4bf","center",700); }
    else { txt(G.e+" "+G.n,W/2,H/2-30,32,"#e8eefc"); txt("Choisissez le jeu à droite, puis « Jouer »",W/2,H/2+16,16,"#2dd4bf","center",700); } }
}
function gBallon(dt,p,live){ const maxP=curMax, top=50, bot=H-30, y=v=>bot-clamp(v,0,maxP)/maxP*(bot-top);
  const g=ctx.createLinearGradient(0,0,0,H); g.addColorStop(0,"#3a7bd5"); g.addColorStop(1,"#a8d8ff"); ctx.fillStyle=g; ctx.fillRect(0,0,W,H);
  if(game.clouds.length<6) game.clouds.push({x:W+Math.random()*W,y:Math.random()*H*0.8,s:0.5+Math.random()});
  ctx.fillStyle="rgba(255,255,255,.75)"; game.clouds.forEach(c=>{ c.x-=c.s*1.2; ctx.beginPath(); ctx.arc(c.x,c.y,28*c.s,0,7); ctx.arc(c.x+30*c.s,c.y+6,22*c.s,0,7); ctx.arc(c.x-28*c.s,c.y+8,20*c.s,0,7); ctx.fill(); }); game.clouds=game.clouds.filter(c=>c.x>-120);
  const yt=Z().goal==="reach"?y(Z().hi):Z().goal==="above"?top:y(Z().lo), yb=Z().goal==="below"?bot:y(Z().lo);
  ctx.fillStyle="rgba(255,255,255,.2)"; ctx.fillRect(0,yt,W,yb-yt); ctx.strokeStyle="rgba(255,255,255,.7)"; ctx.setLineDash([8,8]); ctx.strokeRect(-2,yt,W+4,yb-yt); ctx.setLineDash([]);
  const bx=W*0.3, by=y(p);
  if(live&&Math.random()<dt*[0,0.8,1.2,1.8][game.lvl||2]){ game.spawned=(game.spawned||0)+1; } if(live&&game._sp!==game.spawned){ game._sp=game.spawned; game.stars.push({x:W+20,y:yt+Math.random()*Math.min(yb-yt,(bot-top)*0.25)+(settings.goal==="above"?(yb-yt)-Math.min(yb-yt,(bot-top)*0.25):0)}); }
  game.stars.forEach(st=>{ st.x-=W*0.35*dt; if(!st.got&&Math.abs(st.x-bx)<28&&Math.abs(st.y-by)<36){ st.got=true; game.score++; audio.tone(1320,0.06,"sine",0.12); } if(!st.got) txt("★",st.x,st.y,30,"#fde047"); }); game.stars=game.stars.filter(st=>st.x>-30&&!st.got);
  ctx.strokeStyle="#555"; ctx.lineWidth=1.5; ctx.beginPath(); ctx.moveTo(bx,by+34); ctx.quadraticCurveTo(bx-8,by+60,bx,by+80); ctx.stroke();
  ctx.fillStyle=inTarget(p)?"#ff1f5a":"#ffb3c6"; ctx.beginPath(); ctx.ellipse(bx,by,26,34,0,0,7); ctx.fill(); ctx.fillStyle="rgba(255,255,255,.5)"; ctx.beginPath(); ctx.ellipse(bx-9,by-12,6,10,-.4,0,7); ctx.fill();
  ctx.fillStyle="rgba(11,18,32,.6)"; rr(14,16,250,50,12); ctx.fill(); txt("★ "+game.score+" attrapées / "+(game.spawned||0),26,41,24,"#fff","left"); if((game.sets||1)>1) txt("série "+game.set+" / "+game.sets,26,80,18,"#fff","left",700); }
function gCibles(dt,p,live){ const maxP=110, top=60, bot=H-40, y=v=>bot-clamp(v,0,maxP)/maxP*(bot-top), w=Math.min(240,W*0.3), x=W/2-w/2, tol=[0,12,8,5][game.lvl];
  ctx.fillStyle="#0e1628"; rr(x,top,w,bot-top,18); ctx.fill();
  if(game.tg!=null){ const y1=y(game.tg+tol), y2=y(game.tg-tol); ctx.fillStyle="#38bdf833"; rr(x-40,y1,w+80,y2-y1,10); ctx.fill(); ctx.strokeStyle="#38bdf8"; ctx.lineWidth=3; ctx.stroke(); ctx.fillStyle="#38bdf8"; ctx.fillRect(x-40,y2+6,(w+80)*clamp(game.hold,0,1),8); }
  const inz=game.tg!=null&&Math.abs(p-game.tg)<=tol;
  if(live){ game.hold=inz?game.hold+dt:Math.max(0,game.hold-dt*2); if(game.hold>=1){ game.score++; audio.tone(1320,0.1,"triangle",0.15); spawn(W/2,y(game.tg),"#38bdf8",30,5); newTarget(); } }
  ctx.fillStyle=inz?"#22c55e":"#f59e0b"; rr(x+14,y(p)-7,w-28,14,7); ctx.fill(); txt("🎯 "+game.score,24,40,28,"#fff","left"); }
function gReflexe(dt,p){ const thr=20; ctx.fillStyle=game.flash?"#16a34a":"#0b1220"; ctx.fillRect(0,0,W,H);
  if(game.running&&game.t>=0){ game.phaseT+=dt;
    if(game.phase==="ready"){ if(p>thr){ game.trials.push({fault:true}); game.msg="Trop tôt ! Faux départ"; audio.fail(); game.phase="pause"; game.phaseT=0; }
      else if(game.phaseT>=game.wait){ game.phase="go"; game.phaseT=0; game.flash=true; game.goT=perf(); audio.tone(1500,0.1,"square",0.15); } }
    else if(game.phase==="go"){ if(p>thr){ const rt=perf()-game.goT; game.trials.push({rt}); game.msg=Math.round(rt)+" ms"; game.flash=false; game.phase="pause"; game.phaseT=0; audio.success(); }
      else if(game.phaseT>2){ game.trials.push({fault:true}); game.msg="Pas de réaction"; game.flash=false; game.phase="pause"; game.phaseT=0; } }
    else if(game.phase==="pause"&&game.phaseT>2.5){ if(game.trials.length>=5){ endGame(true); return; } game.phase="ready"; game.phaseT=0; game.wait=1.5+Math.random()*(game.lvl===3?4:3); game.msg=""; } }
  txt(game.phase==="go"?"CONTRACTEZ !":game.phase==="ready"?"Relâché… attendez le vert":"",W/2,H*0.4,40,"#fff");
  if(game.msg) txt(game.msg,W/2,H*0.55,30,"#fde047");
  txt(game.trials.map((r,k)=>r.fault?"#"+(k+1)+" ✗":"#"+(k+1)+" "+Math.round(r.rt)+" ms").join("   ·   "),W/2,H*0.75,16,"#8c9bbd","center",600);
  const w=W*0.6; ctx.fillStyle="#16213a"; ctx.fillRect(W*0.2,H*0.85,w,14); ctx.fillStyle="#2dd4bf"; ctx.fillRect(W*0.2,H*0.85,w*clamp(p,0,120)/120,14); ctx.fillStyle="#fff"; ctx.fillRect(W*0.2+w*thr/120,H*0.85-4,2,22); }
function gRecord(dt,p,s){ const top=80,bot=H-40,maxV=Math.max(120,game.best*1.2,game.rec*1.1,p*1.1),y=v=>bot-clamp(v,0,maxV)/maxV*(bot-top),w=Math.min(200,W*0.25),x=W/2-w/2;
  if(game.running&&game.t>=0){ game.phaseT+=dt;
    if(game.phase==="prep"&&game.phaseT>=3){ game.phase="pull"; game.phaseT=0; game.pk=0; audio.beep(990,0.25); }
    else if(game.phase==="pull"){ game.pk=Math.max(game.pk,p); if(game.pk>game.best&&game.best&&!game.cel){ game.cel=true; spawn(W/2,y(game.best),"#fde047",60,8); audio.success(); }
      if(game.phaseT>=4){ game.rec=Math.max(game.rec,game.pk); game.trial++; audio.beep(440,0.3); if(game.trial>=3){ endGame(true); return; } game.phase="rest"; game.phaseT=0; } }
    else if(game.phase==="rest"&&game.phaseT>=20){ game.phase="prep"; game.phaseT=0; game.cel=false; } }
  ctx.fillStyle="#0e1628"; rr(x,top,w,bot-top,18); ctx.fill(); const beat=game.best&&p>game.best; ctx.fillStyle=beat?"#22c55e":"#f59e0b"; ctx.fillRect(x+10,y(p),w-20,bot-y(p));
  if(game.best){ ctx.strokeStyle="#fff"; ctx.lineWidth=3; ctx.setLineDash([10,6]); ctx.beginPath(); ctx.moveTo(x-40,y(game.best)); ctx.lineTo(x+w+40,y(game.best)); ctx.stroke(); ctx.setLineDash([]); txt("Record "+Math.round(game.best)+" %",x+w+50,y(game.best),16,"#fff","left"); }
  const lbl=game.phase==="prep"?"Essai "+(game.trial+1)+"/3 · préparez-vous":game.phase==="pull"?"POUSSEZ ! Plus fort !":"Repos "+Math.ceil(20-game.phaseT)+" s";
  if(game.running&&game.t>=0) txt(lbl,W/2,60,24,"#e8eefc"); txt(Math.round(p)+" %",x-30,y(p),30,"#fff","right");
  if(game.rec) txt("Meilleur aujourd'hui : "+Math.round(game.rec)+" %",24,H-20,16,"#8c9bbd","left",700);
  if(!s.mvc) txt("Sans calibration, % relatif au maximum vu",W/2,H-14,13,"#f59e0b","center",600); }
function gMaintien(dt,p,s){ const thr=game.thr||70, ok=p>=thr;
  if(game.running&&game.t>=0){ if(ok){ game.on=true; game.hT+=dt; game.below=0; if(game.hBest&&game.hT>game.hBest&&!game.cel){ game.cel=true; spawn(W/2,H*0.3,"#fde047",70,8); audio.success(); } }
    else if(game.on){ game.below+=dt; if(game.below>1){ audio.beep(440,0.3); endGame(true); return; } }
    if(game.hT>=600){ endGame(true); return; } }
  const top=Math.max(90,H*0.2), bot=H-60, maxT=Math.max(30,game.hBest*1.25,game.hT*1.1), x0=W*0.12, x1=W*0.88, X=t=>x0+(x1-x0)*clamp(t/maxT,0,1), bh=Math.max(26,H*0.07), by=H*0.62;
  const col=ok?"#22c55e":game.on?"#f59e0b":"#8c9bbd";
  const t=game.hT.toFixed(1)+" s"; txt(t,W/2,H*0.32,fitTxt(t,W*0.7,Math.round(Math.min(H*0.24,W*0.18)),800),col,"center",800);
  const m=!game.running?(game.ended?"Terminé":"Prêt"):game.t<0?"Préparez-vous…":!game.on?"Montez au-dessus de "+thr+" % et tenez !":ok?"TENEZ !":"Remontez ! ("+Math.max(0,1-game.below).toFixed(1)+" s)";
  txt(m,W/2,H*0.48,fitTxt(m,W*0.9,Math.round(Math.max(18,H*0.05)),700),"#e8eefc","center",700);
  ctx.fillStyle="#0e1628"; rr(x0,by,x1-x0,bh,bh/2); ctx.fill(); ctx.fillStyle=col; rr(x0,by,Math.max(bh,X(game.hT)-x0),bh,bh/2); ctx.fill();
  if(game.hBest){ ctx.strokeStyle="#fff"; ctx.lineWidth=3; ctx.setLineDash([8,6]); ctx.beginPath(); ctx.moveTo(X(game.hBest),by-14); ctx.lineTo(X(game.hBest),by+bh+14); ctx.stroke(); ctx.setLineDash([]); txt("Record "+game.hBest.toFixed(1)+" s",X(game.hBest),by-26,Math.max(13,H*0.03),"#fff","center",700); }
  const pl=Math.round(p)+" % (seuil "+thr+" %)"; txt(pl,W/2,bot,Math.round(Math.max(14,H*0.035)),ok?"#22c55e":"#f43f5e","center",700);
  if(!s.mvc) txt("Sans calibration, % relatif au maximum vu",W/2,H-14,13,"#f59e0b","center",600); }
function gBougie(dt,p,live,thrOv){ const thr=thrOv||relaxThr(), ok=p<=thr; if(live){ game.tot+=dt; if(ok) game.inT+=dt; game.health=clamp(game.health+(ok?0.25:-0.9)*dt,0.05,1); }
  ctx.fillStyle="#0a0f1c"; ctx.fillRect(0,0,W,H); const cx=W/2, base=H*0.78, hgt=Math.min(H*0.32,220);
  const glow=ctx.createRadialGradient(cx,base-hgt-40,10,cx,base-hgt-40,260*game.health); glow.addColorStop(0,"rgba(255,190,90,.35)"); glow.addColorStop(1,"rgba(255,190,90,0)"); ctx.fillStyle=glow; ctx.fillRect(0,0,W,H);
  ctx.fillStyle="#f1e9d2"; rr(cx-36,base-hgt,72,hgt,8); ctx.fill(); ctx.fillStyle="#333"; ctx.fillRect(cx-2,base-hgt-14,4,16);
  const fl=30+game.health*70, wob=ok?Math.sin(perf()/300)*2:Math.sin(perf()/40)*14*(1-game.health*0.5), fy=base-hgt-14;
  const fg=ctx.createRadialGradient(cx,fy-fl*0.4,2,cx,fy-fl*0.4,fl); fg.addColorStop(0,"#fff7c2"); fg.addColorStop(0.5,"#ffb347"); fg.addColorStop(1,"rgba(255,90,0,0)"); ctx.fillStyle=fg;
  ctx.beginPath(); ctx.moveTo(cx-fl*0.28,fy); ctx.quadraticCurveTo(cx-fl*0.35+wob*0.3,fy-fl*0.6,cx+wob,fy-fl*1.3); ctx.quadraticCurveTo(cx+fl*0.35+wob*0.3,fy-fl*0.6,cx+fl*0.28,fy); ctx.fill();
  txt(ok?"Calme… la flamme grandit":"Relâchez…",W/2,90,26,ok?"#fde68a":"#fca5a5"); txt("Activation "+Math.round(p)+" % · limite "+thr+" %",W/2,H-22,15,"#8c9bbd","center",700);
  const pc=game.tot?game.inT/game.tot*100:0; txt("🕯️ "+pc.toFixed(0)+" %",24,90,22,"#fff","left"); }
function gBascule(dt,live){ const act=connected(); if(act.length<2){ txt("Connectez le capteur B pour jouer",W/2,H/2,24,"#e8eefc"); return; }
  const per=[0,6,4.5,3][game.lvl], thr=[0,30,40,50][game.lvl];
  if(live){ game.sideT+=dt; if(game.sideT>=per){ game.sideT=0; game.side=1-game.side; audio.tone(game.side?660:990,0.15,"triangle",0.15); } }
  const pa=disp[S.indexOf(act[0])], pb=disp[S.indexOf(act[1])], on=game.side?pb:pa, off=game.side?pa:pb, good=on>=thr&&off<thr/2;
  if(live){ game.tot+=dt; if(good) game.inT+=dt; }
  const maxP=Math.max(100,thr*2), top=90, bot=H-50, y=v=>bot-clamp(v,0,maxP)/maxP*(bot-top), w=Math.min(160,W*0.18);
  [[act[0],pa,0],[act[1],pb,1]].forEach(([s,p,k])=>{ const x=k?W*0.68-w/2:W*0.32-w/2, active=game.side===k;
    ctx.fillStyle="#0e1628"; rr(x,top,w,bot-top,18); ctx.fill(); if(active){ ctx.strokeStyle="#fde047"; ctx.lineWidth=4; rr(x,top,w,bot-top,18); ctx.stroke(); }
    const ok=active?p>=thr:p<thr/2; ctx.fillStyle=ok?"#22c55e":"#f43f5e"; ctx.fillRect(x+10,y(p),w-20,bot-y(p));
    ctx.fillStyle="#fff"; ctx.fillRect(x-10,y(active?thr:thr/2)-1.5,w+20,3);
    txt((k?settings.labelB:settings.labelA),x+w/2,bot+24,16,s.color,"center",700); txt(active?"ACTIVEZ":"au repos",x+w/2,top-24,20,active?"#fde047":"#8c9bbd"); });
  ctx.lineWidth=1; txt(good?"⚖️ Parfait !":"",W/2,H/2,28,"#22c55e"); const pc=game.tot?game.inT/game.tot*100:0; txt(pc.toFixed(0)+" % bien dissocié",24,40,20,"#e8eefc","left"); }
/* ---- AMI : contractions flash et maintenues ---- */
const ami={running:false,type:"flash",phase:"idle",t:0,set:0,results:[],peaks:[],armed:true,cur:0,trace:[],held:0,cont:0,below:0,reached:false,sum:0,n:0};
function startAmi(){ const s=connected()[0]; if(!s){ toast("Connectez un capteur (ou le mode démo)."); return; }
  Object.assign(ami,{running:true,phase:"prep",t:0,set:1,results:[],peaks:[],armed:true,cur:0,trace:[]});
  if(ami.type==="reps") Object.assign(ami,{ghost:null,stopAsk:false});
  recorder.begin("ami",ami.type==="reps"?"Répétitions AMI (≥ "+settings.repThr+" % CMV)":(ami.type==="flash"?"Contractions flash":"Contractions maintenues")+(settings.amiSets>1?" × "+settings.amiSets:""),{type:ami.type}); renderAside(); }
function amiNextBout(){ Object.assign(ami,{peaks:[],armed:true,cur:0,trace:[],held:0,cont:0,below:0,reached:false,sum:0,n:0,startVals:[],endVals:[]}); }
function endAmi(done){ if(!ami.running) return; ami.running=false; ami.phase="done"; if(done&&ami.type==="reps"&&funOn()) setTimeout(()=>BFSound.say(funL("fin","")),600);
  const R=ami.results, F=ami.type==="flash";
  const sum=ami.type==="reps"?{series:R.length,repetitions:R.map(r=>r.n).join(" / "),pic_max:R.map(r=>r.maxPk.toFixed(0)+" %").join(" / "),pic_moyen:R.map(r=>r.meanPk.toFixed(0)+" %").join(" / "),seuil:settings.repThr+" % CMV, perte "+settings.repLoss+" %"}:F?{series:R.length,contractions:R.map(r=>r.n).join(" / "),pic_moyen:(R.reduce((a,r)=>a+r.meanPk,0)/(R.length||1)).toFixed(0)+" %"}:{repetitions:R.length,duree_tenue:R.map(r=>r.held.toFixed(1)+" s").join(" / "),chute_moyenne:(R.reduce((a,r)=>a+(r.drop||0),0)/(R.length||1)).toFixed(0)+" %"};
  const a=recorder.end(sum); if(a) a.ami={type:ami.type,results:R.map(r=>({...r,trace:undefined,peaks:r.peaks?r.peaks.map(x=>+x.toFixed(0)):undefined}))}; store.set("session",recorder.activities);
  if(done){ audio.success(); spawn(W/2,H/2,"#fde047",80,8); } renderAside(); }
function amiFinishBout(){ const F=ami.type==="flash";
  if(F){ if(!ami.armed&&ami.cur) ami.peaks.push(ami.cur); const pk=ami.peaks, n=pk.length, m=n?pk.reduce((a,b)=>a+b,0)/n:0;
    const k=Math.min(3,Math.floor(n/2)); const first=k?pk.slice(0,k).reduce((a,b)=>a+b,0)/k:0, last=k?pk.slice(-k).reduce((a,b)=>a+b,0)/k:0;
    ami.results.push({n,meanPk:m,maxPk:n?Math.max(...pk):0,drop:k&&first?(last-first)/first*100:null,peaks:pk.slice(),rate:n/settings.amiFlashDur*60}); }
  else { const sv=ami.startVals, ev=ami.endVals; const a=sv.length?sv.reduce((x,y)=>x+y,0)/sv.length:0, b=ev.length?ev.reduce((x,y)=>x+y,0)/ev.length:0;
    ami.results.push({held:ami.cont,above:ami.held,mean:ami.n?ami.sum/ami.n:0,drop:a?(b-a)/a*100:null}); }
  renderAside(); }
/* 09/12 : mode Répétitions (après l'ouverture de la fenêtre AMI), sur le modèle du VBT.
   Rép. = montée au-dessus du seuil (70 % CMV) ≥ 0,2 s puis retour sous le relâchement (10 %). Tentative ratée : pic < seuil.
   Fin de série : 2 rép. de suite ratées OU à plus de 15 % sous la meilleure rép. de la série. Pause réglable, puis même configuration.
   Série < 9 rép. : arrêt de l'exercice conseillé. Courbe : 30 s ou série entière, série précédente en gris. */
function repFinishSet(reason){ const pk=ami.rp.filter(x=>x.ok).map(x=>x.pk), n=pk.length;
  ami.results.push({n,maxPk:n?Math.max(...pk):0,meanPk:n?pk.reduce((a,b)=>a+b,0)/n:0,peaks:ami.rp.map(x=>x.pk),reason,trace:ami.trace.slice()});
  ami.ghost=ami.trace.slice(); audio.beep(440,0.3); if(window.BFSound) setTimeout(()=>BFSound.cue("serie"),400);
  if(n<settings.repMin){ ami.phase="stopask"; ami.t=0; audio.beep(330,0.5); if(window.BFSound) setTimeout(()=>BFSound.say("Moins de "+settings.repMin+" répétitions. Arrêt conseillé."),1600); }
  else { ami.phase="rest"; ami.t=0; } renderAside(); }
function repNextSet(){ Object.assign(ami,{phase:"prep",t:0,rp:[],att:null,bad:0,best:0,trace:[],stopAsk:false}); ami.set=(ami.set||0)+1; renderAside(); }
function drawAmiReps(dt,s,p){
  const thr=settings.repThr, rel=settings.repRelax, loss=settings.repLoss;
  if(ami.running){ ami.t+=dt;
    if(ami.phase==="prep"&&ami.t>=3){ if(funOn()) BFSound.say(funL("go","")); ami.phase="work"; ami.t=0; ami.rp=[]; ami.att=null; ami.bad=0; ami.best=0; ami.trace=[]; audio.tone(988,0.3,"triangle",0.2); }
    else if(ami.phase==="work"){ ami.trace.push([ami.t,p]); if(ami.trace.length>12000) ami.trace.shift();
      if(!ami.att&&p>=rel+10) ami.att={pk:p,above:0};
      if(ami.att){ ami.att.pk=Math.max(ami.att.pk,p); if(p>=thr) ami.att.above+=dt;
        if(p<=rel){ const a=ami.att; ami.att=null; const ok=a.pk>=thr&&a.above>=0.2, lossNow=ami.best?(ami.best-a.pk)/ami.best*100:0;
          if(ok) ami.best=Math.max(ami.best,a.pk);
          const badRep=!ok||lossNow>loss; ami.rp.push({pk:a.pk,ok,loss:lossNow,bad:badRep}); ami.bad=badRep?ami.bad+1:0; if(ami.bad===1&&funOn()) BFSound.say(funL("dur",""));
          if(ok) { audio.tone(badRep?660:1320,0.08,"square",0.12); spawn(W*0.3,H*0.3,badRep?"#f59e0b":"#22c55e",12,5); } else audio.tone(300,0.15,"sawtooth",0.1);
          if(ami.bad>=2){ repFinishSet(ok?"perte > "+loss+" %":"2 rép. sous "+thr+" %"); return; } } }
      if(ami.t>600){ repFinishSet("10 min"); return; } }
    else if(ami.phase==="rest"){ const rd=settings.repRest; if(rd-ami.t<=3&&Math.ceil(rd-ami.t)!==ami.lb){ ami.lb=Math.ceil(rd-ami.t); audio.beep(660,0.08); } if(ami.t>=rd) repNextSet(); } }
  const maxP=Math.max(150,curMax), top=90, bot=H-50, y=v=>bot-clamp(v,0,maxP)/maxP*(bot-top);
  const gx=30, gw=Math.min(90,W*0.09); ctx.fillStyle="#0e1628"; rr(gx,top,gw,bot-top,14); ctx.fill();
  ctx.fillStyle=p>=thr?"#22c55e":p<=rel?"#38bdf8":"#f59e0b"; ctx.fillRect(gx+7,y(p),gw-14,bot-y(p));
  ctx.fillStyle="#fff"; ctx.fillRect(gx-6,y(thr)-1.5,gw+12,3); txt(thr+"%",gx+gw+8,y(thr),13,"#fff","left",700); ctx.fillStyle="#38bdf8"; ctx.fillRect(gx-6,y(rel)-1,gw+12,2);
  ctx.fillStyle="#475569"; ctx.fillRect(gx-6,y(100)-0.5,gw+12,1); txt("100%",gx+gw+8,y(100),11,"#8c9bbd","left",600);
  const L=gx+gw+70, R=W-24, ph=ami.phase, n=(ami.rp||[]).filter(x=>x.ok).length;
  const lbl=!ami.running?(ph==="done"?"Terminé":"Prêt"):ph==="prep"?"Préparez-vous…":ph==="rest"?"Pause":ph==="stopask"?"Arrêt conseillé":"> "+thr+" % À CHAQUE RÉP. !";
  txt(lbl,(L+R)/2,40,28,ph==="work"?"#22c55e":ph==="stopask"?"#f43f5e":"#e8eefc");
  if(ami.running&&ph==="prep"){ txt(Math.ceil(3-ami.t)+"",(L+R)/2,H/2,120,"#e8eefc"); return; }
  if(ph==="work"||(!ami.running&&ami.results.length&&ph!=="rest")){
    txt(String(ph==="work"?n:ami.results.at(-1).n),L+70,top+80,Math.min(130,H*0.2),"#fde047"); txt("rép.",L+70,top+80+Math.min(70,H*0.11),16,"#8c9bbd","center",700);
    if(ph==="work"){ const last=ami.rp.at(-1); txt("Série "+ami.set+" · à surveiller : "+ami.bad+"/2",R,top-10,15,ami.bad?"#f59e0b":"#8c9bbd","right",700);
      if(last) txt("dernière : "+last.pk.toFixed(0)+" %"+(ami.best?" · "+(last.loss>0?"−":"")+Math.abs(last.loss).toFixed(0)+" % / meilleure":""),R,top+12,15,last.bad?"#f59e0b":"#22c55e","right",700);
      const pv=ami.results.at(-1); if(pv) txt("série préc. : "+pv.n+" rép.",R,top+34,13,"#8c9bbd","right",600); }
    const cL=L+150, cT=top+50, cB=bot, win=settings.repScale==="set"?Math.max(10,(ami.trace.at(-1)||[0])[0]+2,(ami.ghost&&ami.ghost.at(-1)||[0])[0]+2):30, t0=settings.repScale==="set"?0:Math.max(0,(ami.trace.at(-1)||[0])[0]-30);
    const X=t=>cL+(R-cL)*(t-t0)/win, Y=v=>cB-clamp(v,0,maxP)/maxP*(cB-cT); ctx.strokeStyle="#25324e"; ctx.lineWidth=1; ctx.strokeRect(cL,cT,R-cL,cB-cT); ctx.fillStyle="#fff"; ctx.fillRect(cL,Y(thr)-1,R-cL,2);
    const plot=(tr,col,lw)=>{ ctx.strokeStyle=col; ctx.lineWidth=lw; ctx.beginPath(); let f=true; tr.forEach(([t,v])=>{ if(t<t0||t>t0+win) return; const xx=X(t), yy=Y(v); f?ctx.moveTo(xx,yy):ctx.lineTo(xx,yy); f=false; }); ctx.stroke(); };
    if(ami.ghost) plot(ami.ghost,"#64748b",1.5); plot(ph==="work"?ami.trace:(ami.results.at(-1).trace||[]),"#22c55e",2.5);
    txt(settings.repScale==="set"?"série entière":"30 dernières s",cL+6,cT+14,12,"#8c9bbd","left",600); if(ami.ghost) txt("gris : série précédente",R-6,cT+14,12,"#8c9bbd","right",600); }
  if(ph==="rest"||ph==="stopask"){ const rows=ami.results; const x0=L, w=R-L, rh=Math.min(34,(bot-top-120)/Math.max(rows.length+1,6));
    if(ph==="rest") txt(Math.ceil(settings.repRest-ami.t)+" s",(L+R)/2,top+30,54,"#38bdf8"); else txt("Série "+rows.length+" : "+rows.at(-1).n+" rép. (< "+settings.repMin+") → arrêtez l'exercice",(L+R)/2,top+30,20,"#f43f5e","center",700);
    const cols=[["Série",0.08],["Rép.",0.3],["Pic max",0.55],["Pic moyen",0.8]], yT=top+80;
    cols.forEach(([c,f])=>txt(c,x0+w*f,yT,15,"#8c9bbd","center",700));
    rows.forEach((r,i)=>{ const yy=yT+(i+1)*rh; [String(i+1),String(r.n),r.maxPk.toFixed(0)+" %",r.meanPk.toFixed(0)+" %"].forEach((v,k)=>txt(v,x0+w*cols[k][1],yy,Math.min(22,rh*0.7),k===1&&r.n<settings.repMin?"#f43f5e":"#e8eefc","center",k===1?800:600)); });
    if(ph==="stopask") txt("« Faire une série quand même » ou « Terminer » (boutons en bas)",(L+R)/2,bot-10,14,"#8c9bbd","center",600); }
  if(!ami.running&&!ami.results.length){ txt("🔁 Répétitions",(L+R)/2,H/2-20,30,"#e8eefc"); txt("Réglez à droite, puis « Démarrer »",(L+R)/2,H/2+20,16,"#2dd4bf","center",700); }
}
function drawAmi(dt){
  const act=connected(); if(!act.length){ emptyState(); return; } const s=act[0], p=disp[S.indexOf(s)], F=ami.type==="flash";
  if(ami.type==="reps"){ drawAmiReps(dt,s,p); return; }
  if(ami.running){ ami.t+=dt;
    if(ami.phase==="prep"&&ami.t>=3){ ami.phase="work"; ami.t=0; amiNextBout(); audio.tone(988,0.3,"triangle",0.2); }
    else if(ami.phase==="work"){
      ami.trace.push([ami.t,p]); if(ami.trace.length>2400) ami.trace.shift();
      if(F){ if(ami.armed&&p>=settings.amiFlashHi){ ami.armed=false; ami.cur=p; audio.tone(1320,0.07,"square",0.12); spawn(W*0.5,H*0.35,"#fde047",14,5); }
        else if(!ami.armed){ ami.cur=Math.max(ami.cur,p); if(p<=settings.amiFlashLo){ ami.peaks.push(ami.cur); ami.armed=true; ami.cur=0; } }
        if(ami.t>=settings.amiFlashDur){ audio.beep(440,0.3); amiFinishBout(); if(ami.set>=settings.amiSets){ endAmi(true); return; } ami.phase="rest"; ami.t=0; } }
      else { const tg=settings.amiHoldTgt, above=p>=tg;
        if(above){ if(!ami.reached){ ami.reached=true; ami.reachT=ami.t; } ami.held+=dt; ami.below=0; }
        if(ami.reached){ ami.sum+=p; ami.n++; if(ami.t-ami.reachT<2) ami.startVals.push(p); ami.endVals.push(p); if(ami.endVals.length>40) ami.endVals.shift();
          if(above||ami.below<1) ami.cont=ami.t-ami.reachT; if(!above) ami.below+=dt; }
        const target=settings.amiHoldDur, stop=(target>0&&ami.reached&&ami.t-ami.reachT>=target)||(ami.reached&&ami.below>=1)||(!ami.reached&&ami.t>6)||ami.t>120;
        if(stop){ audio.beep(440,0.3); amiFinishBout(); if(ami.set>=settings.amiSets){ endAmi(true); return; } ami.phase="rest"; ami.t=0; } } }
    else if(ami.phase==="rest"){ const rd=F?Math.max(30,settings.amiRest):settings.amiRest; if(rd-ami.t<=3&&Math.ceil(rd-ami.t)!==ami.lb){ ami.lb=Math.ceil(rd-ami.t); audio.beep(660,0.08); }
      if(ami.t>=rd){ ami.set++; ami.phase="prep"; ami.t=0; } } }
  const maxP=Math.max(curMax,(F?settings.amiFlashHi:settings.amiHoldTgt)+40), top=90, bot=H-50, y=v=>bot-clamp(v,0,maxP)/maxP*(bot-top);
  // jauge à gauche
  const gx=40, gw=Math.min(110,W*0.12); ctx.fillStyle="#0e1628"; rr(gx,top,gw,bot-top,16); ctx.fill();
  const ok=F?p>=settings.amiFlashHi:p>=settings.amiHoldTgt; ctx.fillStyle=F?(p>=settings.amiFlashHi?"#22c55e":p<=settings.amiFlashLo?"#38bdf8":"#f59e0b"):(ok?"#22c55e":"#f43f5e"); ctx.fillRect(gx+8,y(p),gw-16,bot-y(p));
  const line=(v,c,l)=>{ ctx.fillStyle=c; ctx.fillRect(gx-8,y(v)-1.5,gw+16,3); txt(l+" "+v+"%",gx+gw+12,y(v),13,c,"left",700); };
  if(F){ line(settings.amiFlashHi,"#ffffff","compte"); line(settings.amiFlashLo,"#38bdf8","relâche"); } else line(settings.amiHoldTgt,"#ffffff","cible");
  const cx=gx+gw+(W-gx-gw)/2;
  const ph=ami.phase, lbl=!ami.running?(ph==="done"?"Terminé":"Prêt"):ph==="prep"?"Préparez-vous…":ph==="rest"?"Repos":(F?(ami.armed?"CONTRACTEZ !":"RELÂCHEZ !"):(ami.reached?"TENEZ !":"CONTRACTEZ AU MAX !"));
  txt(lbl,cx,42,30,ph==="work"?(F?(ami.armed?"#22c55e":"#38bdf8"):"#22c55e"):"#e8eefc");
  if(ami.running&&ph==="prep") txt(Math.ceil(3-ami.t)+"",cx,H/2,120,"#e8eefc");
  if(ami.running&&ph==="rest"){ const rd=F?Math.max(30,settings.amiRest):settings.amiRest; txt(Math.ceil(rd-ami.t)+" s",cx,H/2-20,90,"#38bdf8"); txt((F?"Série ":"Répétition ")+(ami.set+1)+"/"+settings.amiSets+" ensuite",cx,H/2+50,18,"#8c9bbd","center",700); }
  if(F&&(ph==="work"||(!ami.running&&ami.results.length))){ const n=ph==="work"?ami.peaks.length+(ami.armed?0:1):ami.results.at(-1).n;
    txt(n+"",cx,H*0.38,Math.min(180,H*0.25),"#fde047"); txt("contractions",cx,H*0.38+Math.min(100,H*0.14),18,"#8c9bbd","center",700);
    if(ph==="work") txt(Math.ceil(settings.amiFlashDur-ami.t)+" s",W-24,42,30,"#fff","right");
    const pk=ph==="work"?ami.peaks:ami.results.at(-1).peaks||[]; const bx=cx-Math.min(320,W*0.3), bw=Math.min(640,W*0.6), bh=H*0.22, by=H-40-bh, cw=Math.min(28,bw/Math.max(pk.length,10)-4);
    ctx.strokeStyle="#25324e"; ctx.strokeRect(bx,by,bw,bh); pk.forEach((v,i)=>{ const hh=clamp(v,0,maxP)/maxP*bh; ctx.fillStyle="#fde047"; ctx.fillRect(bx+6+i*(cw+4),by+bh-hh,cw,hh); });
    txt("pic de chaque contraction",bx,by-12,12,"#8c9bbd","left",600); }
  if(!F&&(ph==="work"||(!ami.running&&ami.results.length))){ const L=gx+gw+90, R=W-30, T=110, B=H-60, tr=ami.trace, tm=Math.max(settings.amiHoldDur||15,(tr.at(-1)||[0])[0]+2);
    const X=t=>L+(R-L)*t/tm, Y=v=>B-clamp(v,0,maxP)/maxP*(B-T); ctx.strokeStyle="#25324e"; ctx.strokeRect(L,T,R-L,B-T);
    ctx.fillStyle="#ffffff"; ctx.fillRect(L,Y(settings.amiHoldTgt)-1,R-L,2);
    let pv=null; ctx.lineWidth=3; tr.forEach(([t,v])=>{ const xx=X(t), yy=Y(v); if(pv){ ctx.strokeStyle=v>=settings.amiHoldTgt?"#22c55e":"#f43f5e"; ctx.beginPath(); ctx.moveTo(pv[0],pv[1]); ctx.lineTo(xx,yy); ctx.stroke(); } pv=[xx,yy]; });
    const held=ph==="work"?ami.cont:ami.results.at(-1).held; txt(held.toFixed(1)+" s",R-10,T+40,56,"#fde047","right"); txt(settings.amiHoldDur?"objectif "+settings.amiHoldDur+" s":"le plus longtemps possible",R-10,T+80,15,"#8c9bbd","right",700);
    if(!ami.running&&ami.results.length){ const r=ami.results.at(-1); if(r.drop!=null) txt("chute d'activation : "+r.drop.toFixed(0)+" %",L+10,T+24,16,r.drop<-20?"#f43f5e":"#8c9bbd","left",700); } }
  if(!ami.running&&!ami.results.length){ txt(F?"⚡ Contractions flash":"⏱ Contraction maintenue",cx,H/2-20,30,"#e8eefc"); txt("Réglez à droite, puis « Démarrer »",cx,H/2+20,16,"#2dd4bf","center",700); }
}
function emptyState(){
  txt("Aucun capteur connecté",W/2,H/2-40,28,"#e8eefc");
  txt(linkSupported()? (useBle()?"Allumez le muscleBAN, puis touchez « Connecter ».":"Appairez le muscleBAN dans les réglages Bluetooth d'Android, puis touchez « Connecter ».") : "Ce navigateur n'accède pas au Bluetooth classique (Chrome Android ≥ 138 requis).",W/2,H/2+4,16,"#8c9bbd","center",600);
  txt("…ou essayez le mode démo dans ⚙ Réglages.",W/2,H/2+34,16,"#2dd4bf","center",700);
}

let lastT=perf();
function frame(){
  const now=perf(); const dt=Math.min(0.05,(now-lastT)/1000); lastT=now;
  updateLive(dt); seriesTick(dt); timedTick(dt); updateFocus(); curMax=autoMax();
  ctx.clearRect(0,0,W,H); ctx.lineWidth=1; ctx.setLineDash([]); ctx.shadowBlur=0; ctx.globalAlpha=1;
  if(mode==="calib"&&game.running) drawGame(dt); else if(mode==="gauge"||mode==="calib") drawGauge(dt); else if(mode==="curve") drawCurve(); else if(mode==="rocket") drawRocket(dt); else if(mode==="series") drawSeries(dt); else if(mode==="games") drawGame(dt); else if(mode==="ami") drawAmi(dt);
  if(mode!=="bilan"&&mode!=="protos") drawParticles(dt);
  if(now-(frame.lastAside||0)>250){ frame.lastAside=now; updateAsideLive(); showAdj(); }
  requestAnimationFrame(frame);
}

/* =====================================================================
   5. INTERFACE : panneau latéral, bilan, réglages
   ===================================================================== */
function targetControls(){
  return `<h3>Objectif</h3>
  <div class="seg" id="goalSeg"><button data-g="above" class="${settings.goal==="above"?"on":""}">Seuil</button><button data-g="reach" class="${settings.goal==="reach"?"on":""}">Zone</button><button data-g="ladder" class="${settings.goal==="ladder"?"on":""}">Échelle</button><button data-g="below" class="${settings.goal==="below"?"on":""}">Rester sous</button></div>
  ${settings.goal==="above"?`<p class="small muted">Vert au-dessus du seuil, rouge en dessous.</p>`:""}
  ${settings.goal==="reach"?`<label>Bas de zone : <b id="vlo">${settings.lo}</b> % CMV</label><input type="range" id="rlo" min="5" max="150" step="1" value="${settings.lo}">
  <label>Haut de zone : <b id="vhi">${settings.hi}</b> % CMV</label><input type="range" id="rhi" min="10" max="160" step="1" value="${settings.hi}">`
  :settings.goal==="above"?`<label>Seuil : <b id="vlo">${settings.lo}</b> % CMV</label><input type="range" id="rlo" min="5" max="150" step="1" value="${settings.lo}">`
  :settings.goal==="ladder"?`<label>Palier haut : <b id="vlo">${settings.lo}</b> % CMV</label><input type="range" id="rlo" min="20" max="120" step="4" value="${settings.lo}"><p class="small muted">4 paliers égaux sur le maintien, à 25, 50, 75 et 100 % du palier haut (${ladderLv().join(" - ")} %), cible ± 5 %. Gradation de l'activation.</p>`
  :`<label>Seuil de relâchement : <b id="vlo">${settings.lo}</b> % CMV</label><input type="range" id="rlo" min="1" max="60" step="1" value="${settings.lo}">`}
  <div class="row small muted" style="margin-top:6px"><button class="ghost" data-thr="70">Seuil 70</button><button class="ghost" data-preset="10,30">Contrôle 10-30</button><button class="ghost" data-preset="40,70">Renfo 40-70</button></div>`;
}
function soundControls(){
  return `<div class="card"><div class="toggle"><span>Sons</span><button class="sw ${settings.sound?"on":""}" data-sw="sound"></button></div>
  <div class="toggle"><span>Sonification continue<br><span class="small muted">hauteur = activation</span></span><button class="sw ${settings.sonify?"on":""}" data-sw="sonify"></button></div></div>`;
}
function renderAside(){
  const a=$("#aside"); let h="";
  if(mode==="calib"){
    h+=`<h3>Calibration</h3>`;
    h+=connected().length? connected().map(x=>`<div class="card"><b style="color:${x.color}">${x.id==="A"?settings.labelA:settings.labelB}</b><div class="small ${x.mvc?"":"muted"}">${x.mvc?"CMV "+(x.mvc*1000).toFixed(0)+" µV · repos "+(x.rest*1000).toFixed(1)+" µV":"pas encore calibré"}</div></div>`).join("") : `<p class="small muted">Connectez le capteur (en haut à droite) ou le mode démo.</p>`;
    h+=`<label>Essais</label><div class="seg" id="calTrSeg">${[1,3].map(v=>`<button data-t="${v}" class="${(settings.calTrials||1)===v?"on":""}">${v===1?"1 essai":"3 (meilleur gardé)"}</button>`).join("")}</div>`;
    h+=`<button class="big primary" id="btnCalGo" style="margin-top:10px">▶ Lancer la CMV</button>`;
    h+=`<p class="small muted">5 s de préparation, muscle relâché (le repos est mesuré), puis 5 s de contraction maximale.</p>`;
    h+=`<button class="big ${game.running&&game.id==="record"?"danger":""}" id="btnRecord" style="margin-top:10px" ${game.running&&game.id!=="record"?"disabled":""}>${game.running&&game.id==="record"?"■ Arrêter":"🏆 Battre son record"}</button><p class="small muted">3 contractions maximales de 4 s avec la ligne du record du patient à dépasser.</p>`;
    h+=`<button class="big ${game.running&&game.id==="maintien"?"danger":""}" id="btnHold" style="margin-top:10px" ${game.running&&game.id!=="maintien"?"disabled":""}>${game.running&&game.id==="maintien"?"■ Arrêter":"⏱ Record de maintien"}</button><label>Seuil : <b id="vhth">${settings.holdThr||70}</b> % CMV</label><input type="range" id="rhth" min="20" max="100" step="5" value="${settings.holdThr||70}"><p class="small muted">Tenir au-dessus du seuil le plus longtemps possible (arrêt après 1 s sous le seuil). Record par patient.</p>`;
    h+=`<p class="small muted">⚠ EMG : reproductibilité faible d'une séance à l'autre (électrodes repositionnées, peau, impédance). Les résultats vont dans l'historique à titre indicatif.</p>`;
    h+=`<button class="ghost" style="width:100%;margin-top:6px" id="btnToSeries">Aller à la séance →</button>`;
  } else if(mode==="gauge"||mode==="curve"){
    h+=`<h3>En direct</h3>`+`<div class="seg" id="dirSeg" style="margin-bottom:8px">${[["gauge","Jauge"],["curve","Courbe"],["rocket","🚀 Fusée"]].map(([k,l])=>`<button data-m="${k}" class="${mode===k?"on":""}">${l}</button>`).join("")}</div>`+`<div class="card" id="liveCard"></div>`;
    h+=`<button class="big ${recorder.cur&&recorder.cur.kind==="free"?"danger":"primary"}" id="btnRec">${recorder.cur&&recorder.cur.kind==="free"?"■ Arrêter l'enregistrement":"● Enregistrer"}</button>`;
    h+=`<button class="ghost" style="width:100%;margin-top:8px" id="btnResetPk">Remettre pic et chrono à zéro</button>`;
    h+=`<label>⏱ Travail chronométré</label><div class="seg" id="tmSeg">${[10,20,30,45,60,90,120].map(v=>`<button data-t="${v}" class="${(settings.timedDur||30)===v?"on":""}">${v<60?v+" s":(v/60)+" min"}</button>`).join("")}</div>
      <div class="row" style="margin-top:6px"><div><label>Autre durée (s)</label><input type="number" id="tmCustom" min="5" max="600" value="${settings.timedDur||30}"></div><div><label>Répétitions</label><input type="number" id="tmReps" min="1" max="20" value="${settings.timedReps||1}"></div><div><label>Repos (s)</label><input type="number" id="tmRest" min="0" max="600" value="${settings.timedRest||30}"></div></div>
      <button class="big ${timed.on?"danger":"primary"}" id="btnTimed" style="margin-top:8px">${timed.on?"■ Arrêter le chrono":"▶ Lancer "+fmtDur(settings.timedDur||30)+((settings.timedReps||1)>1?" × "+settings.timedReps:"")}</button>`;
    if(mode==="curve") h+=`<label>Fenêtre</label><div class="seg" id="winSeg">${[5,10,20,30].map(v=>`<button data-w="${v}" class="${curveWin===v?"on":""}">${v} s</button>`).join("")}</div>`;
    h+=targetControls()+soundControls();
  } else if(mode==="rocket"){
    h+=`<div class="seg" id="dirSeg" style="margin-bottom:8px">${[["gauge","Jauge"],["curve","Courbe"],["rocket","🚀 Fusée"]].map(([k,l])=>`<button data-m="${k}" class="${mode===k?"on":""}">${l}</button>`).join("")}</div>`+`<h3>Fusée</h3><p class="small muted">Suivre le couloir = contrôle moteur fin (dosage, gradation, relâchement). Le capteur A pilote.</p>`;
    h+=`<button class="big ${rocket.running?"danger":"primary"}" id="btnRocket">${rocket.running?"■ Arrêter":"▶ Lancer"}</button>`;
    h+=`<label>Parcours</label><select id="selProfile">${[["plateaux","Plateaux (tenir)"],["vagues","Vagues (gradation)"],["escalier","Escalier (paliers)"],["rampe","Rampe montée / descente"]].map(([v,l])=>`<option value="${v}" ${settings.rocketProfile===v?"selected":""}>${l}</option>`).join("")}</select>`;
    h+=`<label>Largeur du couloir : ± <b id="vw">${settings.rocketWidth}</b> %</label><input type="range" id="rw" min="4" max="30" value="${settings.rocketWidth}">`;
    h+=`<label>Durée : <b id="vd">${settings.rocketDur}</b> s</label><input type="range" id="rd" min="20" max="180" step="10" value="${settings.rocketDur}">`;
    h+=`<label>Zone haute (hauteur du parcours)</label><div class="row"><div><label>bas %</label><input type="number" id="nlo" value="${settings.lo}"></div><div><label>haut %</label><input type="number" id="nhi" value="${settings.hi}"></div></div>`;
    h+=soundControls();
  } else if(mode==="series"){
    h+=`<h3>Séance</h3><button class="big ${series.running?"danger":"primary"}" id="btnSeries">${series.running?"■ Arrêter":"▶ Démarrer la séance"}</button>`;
    h+=`<label>Protocole</label><div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">${allProtos().map(x=>`<button class="${settings.protoId===x.id?"primary":"ghost"}" data-proto="${x.id}" style="padding:8px;min-height:48px;font-size:13px;text-align:left">${esc(x.name)}${x.base?"":" ★"}</button>`).join("")}</div>`;
    h+=`<div class="row"><div><label>Rép./série</label><input type="number" id="nReps" min="1" max="30" value="${settings.seriesReps}"></div><div><label>Séries</label><input type="number" id="nSets" min="1" max="10" value="${settings.seriesSets}"></div></div>`;
    h+=`<div class="row"><div><label>Maintien (s)</label><input type="number" id="nHold" min="1" max="300" value="${settings.seriesHold}"></div><div><label>Repos (s)</label><input type="number" id="nRest" min="1" max="600" value="${settings.seriesRest}"></div></div>`;
    if(settings.seriesSets>1) h+=`<label>Repos entre séries (s)</label><input type="number" id="nSetRest" min="5" max="900" value="${settings.seriesSetRest}">`;
    h+=`<label>Feedback (changeable pendant l'exercice)</label><select id="selFb">${FB_LIST.map(([k,l])=>`<option value="${k}" ${settings.seriesView===k?"selected":""}>${l}</option>`).join("")}</select>`;
    h+=`<p class="small muted">${FB_HELP[settings.seriesView]||""}</p>`;
    h+=`<details class="card" style="margin-top:8px"><summary style="cursor:pointer;font-weight:700">Options : CMV de départ / de fin, contrôle</summary>
      <div class="toggle"><span>CMV de départ (devient la référence 100 %)</span><button class="sw ${settings.startCmv?"on":""}" data-sw="startCmv"></button></div>
      <label>CMV de contrôle pendant la série</label><select id="selCtrl">${[["0","Non"],["set","Après chaque série"],["1","Après chaque répétition"],["2","Toutes les 2 rép."],["3","Toutes les 3 rép."]].map(([v,l])=>`<option value="${v}" ${settings.ctrl===v?"selected":""}>${l}</option>`).join("")}</select>
      <div class="row"><div><label>Alerte si baisse &gt; %</label><input type="number" id="nDrop" min="5" max="50" value="${settings.ctrlDrop}"></div><div><label>Nouvelle réf. si hausse &gt; %</label><input type="number" id="nRise" min="3" max="50" value="${settings.ctrlRise}"></div></div>
      <div class="toggle"><span>CMV de fin comparée au départ</span><button class="sw ${settings.endCmv?"on":""}" data-sw="endCmv"></button></div>
      ${settings.endCmv?`<label>Pause avant la CMV de fin</label><div class="seg" id="endRestSeg">${[90,120].map(v=>`<button data-er="${v}" class="${settings.endRest===v?"on":""}">${v} s</button>`).join("")}</div><input type="number" id="nEndRest" min="10" max="600" value="${settings.endRest}" style="margin-top:6px">`:""}
      <p class="small muted">Sans calibration ni CMV de départ, le contrôle et la CMV de fin sont ignorés.</p></details>`;
    h+=`<p class="small muted">Une rép. est réussie si ≥ 60 % du maintien est passé ${settings.goal==="above"?"au-dessus du seuil":"dans la cible"}.</p>`;
    if(series.reps.length){ h+=`<div class="card"><table><tr><th>#</th><th>Seuil</th><th>Pic</th><th>Moy.</th><th>Cible</th></tr>${series.reps.map(r=>`<tr><td>${r.rep} ${r.ok?"★":""}</td><td>${r.seuil}</td><td>${r.peak.toFixed(0)}</td><td>${r.mean.toFixed(0)}</td><td>${r.inT}%</td></tr>`).join("")}</table></div>`; }
    if(series.controls.length){ h+=`<div class="card small">Contrôles : ${series.controls.map(c=>`après rép. ${c.afterRep} <b style="color:${c.delta<0?"var(--bad)":"var(--ok)"}">${c.delta>0?"+":""}${c.delta.toFixed(0)} %</b>`).join(" · ")}</div>`; }
    h+=targetControls()+soundControls();
  } else if(mode==="ami"){
    const F=ami.type==="flash";
    h+=`<h3>Levée d'inhibition</h3><div class="seg" id="amiType"><button data-t="flash" class="${F?"on":""}">⚡ Flash</button><button data-t="hold" class="${ami.type==="hold"?"on":""}">⏱ Maintenu</button><button data-t="reps" class="${ami.type==="reps"?"on":""}">🔁 Répétitions</button></div>`;
    if(ami.type==="reps"){ const Rr=ami.results;
      h+=`<p class="small muted" style="margin-top:8px">Une fois la fenêtre ouverte : chaque répétition doit dépasser ${settings.repThr} % de la CMV. Fin de série après 2 répétitions de suite sous le seuil ou à plus de ${settings.repLoss} % sous la meilleure (comme en VBT). Pause, puis même configuration. Série sous ${settings.repMin} répétitions : arrêt conseillé.</p>`;
      h+=ami.phase==="stopask"&&ami.running?`<button class="big primary" id="repMore">Faire une série quand même</button><button class="big danger" id="repEnd">■ Terminer</button>`:`<button class="big ${ami.running?"danger":"primary"}" id="btnAmi">${ami.running?"■ Arrêter":"▶ Démarrer"}</button>`;
      h+=`<div class="row"><div><label>Seuil rép. (% CMV)</label><input type="number" id="rThr" min="20" max="150" value="${settings.repThr}"></div><div><label>Perte max (%)</label><input type="number" id="rLoss" min="5" max="50" value="${settings.repLoss}"></div></div><div class="row"><div><label>Pause (s)</label><input type="number" id="rRest" min="10" max="600" value="${settings.repRest}"></div><div><label>Arrêt si moins de (rép.)</label><input type="number" id="rMin" min="1" max="50" value="${settings.repMin}"></div></div>`;
      h+=`<label>Échelle de la courbe</label><div class="seg" id="repScale"><button data-s="30" class="${settings.repScale!=="set"?"on":""}">30 s</button><button data-s="set" class="${settings.repScale==="set"?"on":""}">Série entière</button></div>`;
      if(Rr.length) h+=`<div class="card"><table><tr><th>Série</th><th>Rép.</th><th>Pic max</th><th>Pic moy.</th></tr>${Rr.map((r,i)=>`<tr><td>${i+1}</td><td style="${r.n<settings.repMin?"color:#f43f5e;font-weight:700":""}">${r.n}</td><td>${r.maxPk.toFixed(0)} %</td><td>${r.meanPk.toFixed(0)} %</td></tr>`).join("")}</table></div>`;
      h+=`<p class="small muted">${connected().some(s=>s.mvc)?"":"⚠ Mesurez d'abord la CMV : les seuils sont en % CMV."}</p>`;
    } else {
    h+=`<p class="small muted" style="margin-top:8px">${F?"Le plus de contractions maximales possible dans le temps imparti. Une contraction compte quand l'activation passe au-dessus du seuil haut, et le patient doit redescendre sous le seuil de relâchement avant la suivante.":"Contraction maximale maintenue : le chrono tourne tant que l'activation reste au-dessus de la cible. Mesure la durée tenue et la chute d'activation entre le début et la fin."}</p>`;
    h+=`<button class="big ${ami.running?"danger":"primary"}" id="btnAmi">${ami.running?"■ Arrêter":"▶ Démarrer"}</button>`;
    if(F){ h+=`<div class="row"><div><label>Durée (s)</label><input type="number" id="aDur" min="5" max="120" value="${settings.amiFlashDur}"></div><div><label>Seuil haut (% CMV)</label><input type="number" id="aHi" min="20" max="150" value="${settings.amiFlashHi}"></div></div>
      <div class="row"><div><label>Relâchement (% CMV)</label><input type="number" id="aLo" min="2" max="60" value="${settings.amiFlashLo}"></div><div><label>Séries</label><input type="number" id="aSets" min="1" max="10" value="${settings.amiSets}"></div></div>`; }
    else { h+=`<div class="row"><div><label>Cible (% CMV)</label><input type="number" id="aTgt" min="10" max="150" value="${settings.amiHoldTgt}"></div><div><label>Durée visée (s, 0 = max)</label><input type="number" id="aHold" min="0" max="120" value="${settings.amiHoldDur}"></div></div>
      <div class="row"><div><label>Répétitions</label><input type="number" id="aSets" min="1" max="10" value="${settings.amiSets}"></div><div><label>Repos (s)</label><input type="number" id="aRest" min="5" max="300" value="${settings.amiRest}"></div></div>`; }
    if(ami.results.length) h+=`<div class="card"><table><tr><th>#</th>${F?"<th>Contr.</th><th>Pic moy.</th><th>Chute</th>":"<th>Tenu</th><th>Moy.</th><th>Chute</th>"}</tr>${ami.results.map((r,i)=>`<tr><td>${i+1}</td>${F?`<td>${r.n}</td><td>${r.meanPk.toFixed(0)} %</td><td>${r.drop!=null?r.drop.toFixed(0)+" %":"—"}</td>`:`<td>${r.held.toFixed(1)} s</td><td>${r.mean.toFixed(0)} %</td><td>${r.drop!=null?r.drop.toFixed(0)+" %":"—"}</td>`}</tr>`).join("")}</table></div>`;
    h+=`<p class="small muted">${connected().some(s=>s.mvc)?"":"⚠ Calibrez d'abord la CMV : les seuils sont en % CMV."}</p>`;
    }
  } else if(mode==="games"){
    const G0=GAMES[game.id]||GAMES.ballon; const sc=store.get(scoreKey(),{});
    h+=`<h3>Jeux</h3><div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">${Object.entries(GAMES).map(([k,g])=>`<button class="${game.id===k?"primary":"ghost"}" data-game="${k}" style="padding:8px;min-height:54px;font-size:14px;text-align:left">${g.e} ${g.n}${g.two?' <span class="small muted">(2 capteurs)</span>':""}</button>`).join("")}<button class="ghost" id="btnGoRocket" style="padding:8px;min-height:54px;font-size:14px;text-align:left">🚀 Fusée <span class="small muted">(couloir)</span></button></div>`;
    h+=`<p class="small muted" style="margin-top:8px">${G0.d}</p>`;
    h+=`<button class="big ${game.running?"danger":"primary"}" id="btnGame">${game.running?"■ Arrêter":"▶ Jouer"}</button>`;
    h+=`<label>Difficulté</label><div class="seg" id="lvlSeg">${[1,2,3].map(l=>`<button data-l="${l}" class="${game.lvl===l?"on":""}">${["","Facile","Moyen","Difficile"][l]}</button>`).join("")}</div>`;
    if(G0.dur) h+=`<label>Durée : <b id="vgd">${game.dur}</b> s</label><input type="range" id="rgd" min="20" max="180" step="10" value="${game.dur}">`;
    if(G0.dur) h+=`<div class="row"><div><label>Séries</label><input type="number" id="nGSets" min="1" max="10" value="${settings.gameSets||1}"></div><div><label>Repos entre séries (s)</label><input type="number" id="nGRest" min="3" max="600" value="${settings.gameRest||30}"></div></div>`;
    if(G0.thr) h+=`<p class="small muted">Seuil utilisé : ${settings.lo} % CMV (réglable avec −5 / +5).</p>`;
    if(G0.ext&&game.id!=="rfd") h+=`<label>Seuil du jeu : <b id="vgt">${settings.lo}</b> % CMV</label><input type="range" id="rgt" min="10" max="100" step="5" value="${settings.lo}">`;
    if(game.id==="rfd") h+=`<p class="small muted">Explosivité : réglez l'acquisition à 50 Hz (⚙) pour une mesure plus fine ; à 20 Hz, le temps est interpolé entre deux mesures.</p>`;
    h+=`<div class="card small"><b>Meilleurs scores${$("#patient").value?" de "+esc($("#patient").value):""}</b><br>${Object.keys(sc).length?Object.entries(sc).map(([k,v])=>`${GAMES[k]?GAMES[k].e+" "+GAMES[k].n:k} : <b>${esc(v.label)}</b>`).join("<br>"):"Pas encore de partie."}</div>`;
    h+=`<p class="small muted">${connected().some(s=>s.mvc)?"":"⚠ Sans calibration, les % sont relatifs au plus haut niveau vu : calibrez pour des scores comparables."}</p>`;
  } else if(mode==="protos"){
    h+=`<h3>Protocoles</h3><p class="small muted">Choisissez « Utiliser » pour charger un protocole dans la Séance, ou dupliquez un protocole de base pour l'adapter (répétitions, maintien, repos, seuil).</p><button class="big primary" id="btnToSeries">Aller à la séance →</button>`;
  } else if(mode==="bilan"){
    h+=`<h3>Bilan</h3><button class="big primary" id="btnPdf">📄 PDF à partager</button><button class="big" id="btnPrint">Imprimer</button><button class="big" id="btnCsv">Exporter CSV</button><button class="ghost danger" style="width:100%;margin-top:14px" id="btnClear">Effacer l'historique</button><p class="small muted">Données stockées uniquement sur cette tablette (aucun envoi).</p>`;
  }
  a.innerHTML=h; bindAside();
}
function bindAside(){
  const on=(id,ev,fn)=>{ const el=$("#"+id); if(el) el.addEventListener(ev,fn); };
  on("rlo","input",e=>{ settings.lo=+e.target.value; if(settings.goal==="reach"&&settings.lo>=settings.hi){ settings.hi=settings.lo+5; const r=$("#rhi"); if(r){r.value=settings.hi;$("#vhi").textContent=settings.hi;} } $("#vlo").textContent=settings.lo; saveSettings(); });
  on("rhi","input",e=>{ settings.hi=+e.target.value; if(settings.hi<=settings.lo){ settings.lo=Math.max(5,settings.hi-5); $("#rlo").value=settings.lo; $("#vlo").textContent=settings.lo; } $("#vhi").textContent=settings.hi; saveSettings(); });
  document.querySelectorAll("#goalSeg button").forEach(b=>b.onclick=()=>{ settings.goal=b.dataset.g; if(settings.goal==="below"&&settings.lo>60) settings.lo=15; if(settings.goal==="ladder"&&settings.lo<40) settings.lo=80; if(settings.goal==="reach"&&settings.hi<=settings.lo) settings.hi=settings.lo+20; saveSettings(); renderAside(); });
  document.querySelectorAll("[data-thr]").forEach(b=>b.onclick=()=>{ settings.goal="above"; settings.lo=+b.dataset.thr; saveSettings(); renderAside(); });
  document.querySelectorAll("[data-preset]").forEach(b=>b.onclick=()=>{ const [l,h]=b.dataset.preset.split(",").map(Number); settings.goal="reach"; settings.lo=l; settings.hi=h; saveSettings(); renderAside(); });
  document.querySelectorAll("[data-sw]").forEach(b=>b.onclick=()=>{ const k=b.dataset.sw; settings[k]=!settings[k]; saveSettings(); b.classList.toggle("on",settings[k]); audio.unlock(); });
  document.querySelectorAll("#winSeg button").forEach(b=>b.onclick=()=>{ curveWin=+b.dataset.w; renderAside(); });
  on("btnRec","click",()=>{ if(recorder.cur&&recorder.cur.kind==="free"){ const a=recorder.end(liveSummary()); toast("Enregistrement ajouté au bilan ("+(a?.duration||0)+" s)"); } else { if(!connected().length) return toast("Aucun capteur connecté."); resetLive(); recorder.begin("free","Enregistrement libre",{lo:settings.lo,hi:settings.hi,goal:settings.goal}); } renderAside(); });
  on("btnResetPk","click",resetLive);
  on("btnBackGames","click",()=>setMode("games"));
  { const d=$("#tmDetails"); if(d) d.ontoggle=()=>{ timedOpen=d.open; }; }
  on("btnCalGo","click",()=>{ audio.unlock(); cal.open(); });
  on("btnToSeries","click",()=>setMode("series"));
  on("btnRecord","click",()=>{ audio.unlock(); if(game.running){ endGame(false); return; } game.id="record"; game.ended=null; game.sets=1; startGame(); });
  on("btnHold","click",()=>{ audio.unlock(); if(game.running){ endGame(game.id==="maintien"&&game.on); return; } game.id="maintien"; game.ended=null; game.sets=1; startGame(); try{showAdj()}catch(_){} });
  on("rhth","input",e=>{ settings.holdThr=+e.target.value; $("#vhth").textContent=settings.holdThr; saveSettings(); });
  document.querySelectorAll("#dirSeg button").forEach(b=>b.onclick=()=>setMode(b.dataset.m));
  document.querySelectorAll("[data-proto]").forEach(b=>b.onclick=()=>applyProto(b.dataset.proto));
  on("selFb","change",e=>{ settings.seriesView=e.target.value; saveSettings(); warnShortMyo(); renderAside(); });
  on("btnGoRocket","click",()=>setMode("rocket"));
  on("nGSets","change",e=>{ settings.gameSets=clamp(Math.round(+e.target.value||1),1,10); saveSettings(); });
  on("nGRest","change",e=>{ settings.gameRest=clamp(Math.round(+e.target.value||30),3,600); saveSettings(); });
  document.querySelectorAll("#calTrSeg button").forEach(b=>b.onclick=()=>{ settings.calTrials=+b.dataset.t; saveSettings(); renderAside(); });
  document.querySelectorAll("#tmSeg button").forEach(b=>b.onclick=()=>{ settings.timedDur=+b.dataset.t; saveSettings(); renderAside(); });
  on("tmCustom","change",e=>{ settings.timedDur=clamp(Math.round(+e.target.value||30),5,600); saveSettings(); renderAside(); });
  on("tmReps","change",e=>{ settings.timedReps=clamp(Math.round(+e.target.value||1),1,20); saveSettings(); renderAside(); });
  on("tmRest","change",e=>{ settings.timedRest=clamp(Math.round(+e.target.value||0),0,600); saveSettings(); renderAside(); });
  on("btnTimed","click",()=>{ audio.unlock(); timed.on?stopTimed(true):startTimed(); });
  on("btnRocket","click",()=>{ audio.unlock(); rocket.running?stopRocket(false):startRocket(); });
  on("selProfile","change",e=>{ settings.rocketProfile=e.target.value; saveSettings(); });
  on("rw","input",e=>{ settings.rocketWidth=+e.target.value; $("#vw").textContent=settings.rocketWidth; saveSettings(); });
  on("rd","input",e=>{ settings.rocketDur=+e.target.value; $("#vd").textContent=settings.rocketDur; saveSettings(); });
  on("nlo","change",e=>{ settings.lo=clamp(+e.target.value,1,150); saveSettings(); });
  on("nhi","change",e=>{ settings.hi=clamp(+e.target.value,settings.lo+2,160); saveSettings(); });
  on("btnSeries","click",()=>{ audio.unlock(); series.running?stopSeries(false):startSeries(); });
  on("nReps","change",e=>{ settings.seriesReps=clamp(Math.round(+e.target.value),1,30); saveSettings(); });
  on("nHold","change",e=>{ settings.seriesHold=clamp(+e.target.value,1,300); saveSettings(); });
  on("nRest","change",e=>{ settings.seriesRest=clamp(+e.target.value,1,600); saveSettings(); });
  on("nSets","change",e=>{ settings.seriesSets=clamp(Math.round(+e.target.value),1,10); saveSettings(); renderAside(); });
  on("nSetRest","change",e=>{ settings.seriesSetRest=clamp(+e.target.value,5,900); saveSettings(); });
  on("selPreset","change",e=>{ const x=PRESETS[+e.target.value]; if(!x) return; Object.assign(settings,x[1]); saveSettings(); renderAside(); toast("Préréglage : "+x[0]); });
  on("selCtrl","change",e=>{ settings.ctrl=e.target.value; saveSettings(); });
  document.querySelectorAll("#endRestSeg button").forEach(b=>b.onclick=()=>{ settings.endRest=+b.dataset.er; saveSettings(); renderAside(); });
  on("nEndRest","change",e=>{ settings.endRest=clamp(+e.target.value||120,10,600); saveSettings(); renderAside(); });
  on("nDrop","change",e=>{ settings.ctrlDrop=clamp(+e.target.value,5,50); saveSettings(); });
  on("nRise","change",e=>{ settings.ctrlRise=clamp(+e.target.value,3,50); saveSettings(); });
  document.querySelectorAll("#viewSeg button").forEach(b=>b.onclick=()=>{ settings.seriesView=b.dataset.v; saveSettings(); renderAside(); });
  document.querySelectorAll("#amiType button").forEach(b=>b.onclick=()=>{ if(ami.running) return; ami.type=b.dataset.t; ami.results=[]; renderAside(); });
  on("btnAmi","click",()=>{ audio.unlock(); ami.running?endAmi(false):startAmi(); });
  on("repMore","click",()=>{ ami.phase="rest"; ami.t=settings.repRest-3; renderAside(); }); on("repEnd","click",()=>endAmi(true));
  [["rThr","repThr",20,150],["rLoss","repLoss",5,50],["rRest","repRest",10,600],["rMin","repMin",1,50]].forEach(([id,k,mi,ma])=>on(id,"change",e=>{ settings[k]=clamp(+e.target.value||mi,mi,ma); saveSettings(); renderAside(); }));
  document.querySelectorAll("#repScale button").forEach(b=>b.onclick=()=>{ settings.repScale=b.dataset.s; saveSettings(); renderAside(); });
  [["aDur","amiFlashDur",5,120],["aHi","amiFlashHi",20,150],["aLo","amiFlashLo",2,60],["aSets","amiSets",1,10],["aTgt","amiHoldTgt",10,150],["aHold","amiHoldDur",0,120],["aRest","amiRest",5,300]].forEach(([id,k,mi,ma])=>on(id,"change",e=>{ settings[k]=clamp(+e.target.value||mi,mi,ma); saveSettings(); }));
  document.querySelectorAll("[data-game]").forEach(b=>b.onclick=()=>{ if(game.running) return; game.id=b.dataset.game; game.ended=null; renderAside(); });
  document.querySelectorAll("#lvlSeg button").forEach(b=>b.onclick=()=>{ if(game.running) return; game.lvl=+b.dataset.l; renderAside(); });
  on("rgd","input",e=>{ game.dur=+e.target.value; $("#vgd").textContent=game.dur; });
  on("rgt","input",e=>{ settings.lo=+e.target.value; $("#vgt").textContent=settings.lo; saveSettings(); showAdj(); });
  on("btnGame","click",()=>{ audio.unlock(); game.running?endGame(false):startGame(); });
  on("btnPrint","click",()=>window.print());
  on("btnPdf","click",()=>shareBilanPdf());
  on("btnCsv","click",exportCsv);
  on("btnClear","click",()=>{ if(confirmBox()){ recorder.activities=[]; store.set("session",[]); renderBilan(); } });
}
let clearArmed=0; function confirmBox(){ if(perf()-clearArmed<3000) return true; clearArmed=perf(); toast("Touchez encore pour confirmer l'effacement."); return false; }
/* ---------- Mode focus : pendant un exercice, l'écran entier pour le patient ---------- */
let focusOn=false, runBarKey="";
function updateFocus(){ const f=!!(series.running||timed.on||ami.running||game.running||rocket.running);
  if(f!==focusOn){ focusOn=f; if(!f) curveFrozen.on=false; document.body.classList.toggle("focus",f); setTimeout(()=>{ try{ resize(); }catch(_){} },30); }
  const key=f?(series.running?"s"+(series.paused?1:0)+(["rest","setrest","prep","endprep"].includes(series.phase)?1:0)+(curveFrozen.on?1:0)+settings.seriesView+(["endgate","endres","startgate","startres","hold","ctrlgate","ctrlres"].includes(series.phase)?series.phase:""):timed.on?"t":game.running?"g":rocket.running?"r":"a"+(ami.type==="reps"?ami.phase:"")):"";
  if(key!==runBarKey){ runBarKey=key; renderRunBar(); } }
function renderRunBar(){ let b=$("#runBar"); if(!b){ b=document.createElement("div"); b.id="runBar"; $("#stage").appendChild(b); }
  if(!focusOn){ b.style.display="none"; return; } b.style.display="flex"; let h="";
  if(series.running&&settings.seriesView==="curve") h+=`<button id="rbFreeze" style="color:#fde047;border-color:#fde047">${curveFrozen.on?"▶ Reprendre le direct":"❄ Figer la courbe"}</button>`;
  if(series.running&&["hold","rest","setrest","prep"].includes(series.phase)) h+=`<select id="rbView" style="min-height:56px;font-size:16px;max-width:230px">${FB_LIST.map(([k,l])=>`<option value="${k}" ${settings.seriesView===k?"selected":""}>${l}</option>`).join("")}</select>`;
  if(series.running&&(series.phase==="endgate"||series.phase==="startgate"||series.phase==="ctrlgate")){ h+=`<button id="rbLaunch" class="primary" style="font-size:20px;padding:14px 22px">▶ Mesurer la CMV</button>`; if(series.phase==="ctrlgate") h+=`<button id="rbSkipCtrl">Passer ce contrôle</button>`; }
  else if(series.running&&(series.phase==="endres"||series.phase==="startres"||series.phase==="ctrlres")){ h+=`<button id="rbAgain">↻ Refaire (meilleure gardée)</button><button id="rbOk" class="primary" style="font-size:20px;padding:14px 22px">✓ Valider</button>`; }
  else if(series.running){ h+=`<button id="rbPause">${series.paused?"▶ Reprendre":"❙❙ Pause"}</button>`; if(["rest","setrest","prep","endprep"].includes(series.phase)) h+=`<button id="rbSkip">⏭ Passer le repos</button>`; }
  if(ami.running&&ami.type==="reps"){ if(ami.phase==="stopask") h+=`<button id="rbRepMore" class="primary" style="font-size:18px;padding:14px 20px">Faire une série quand même</button><button id="rbRepEnd" class="danger" style="font-size:18px;padding:14px 20px">■ Terminer</button>`; else if(ami.phase==="rest") h+=`<button id="rbRepSkip">⏭ Passer la pause</button>`; }
  if(!(ami.running&&ami.type==="reps"&&ami.phase==="stopask")) h+=`<button id="rbStop" class="danger">■ Stop</button>`; b.innerHTML=h; const on=(id,ev,fn)=>{ const el=$("#"+id); if(el) el.addEventListener(ev,fn); };
  on("rbPause","click",()=>{ series.paused=!series.paused; runBarKey=""; });
  on("rbRepMore","click",()=>{ ami.phase="rest"; ami.t=Math.max(0,settings.repRest-3); renderAside(); }); on("rbRepEnd","click",()=>endAmi(true)); on("rbRepSkip","click",()=>{ ami.t=Math.max(ami.t,settings.repRest-3); });
  on("rbSkip","click",()=>{ series.tPhase=series.phaseDur; });
  const stg=()=>series.phase.startsWith("start");
  on("rbLaunch","click",()=>series.phase==="ctrlgate"?(series.buf=[],series.cdBeep=0,setPhase("ctrlprep",CMV_PREP)):stg()?startLaunch():endLaunch()); on("rbSkipCtrl","click",()=>{ toast("Contrôle passé"); setPhase(series.nextRestPh||"rest",0.05); }); on("rbAgain","click",()=>series.phase==="ctrlres"?setPhase("ctrlgate",1e9):stg()?startAgain():endAgain()); on("rbOk","click",()=>series.phase==="ctrlres"?setPhase("ctrlok",0):stg()?startValidate():endValidate());
  on("rbView","change",e=>{ settings.seriesView=e.target.value; saveSettings(); warnShortMyo(); runBarKey=""; });
  on("rbFreeze","click",toggleFreeze);
  on("rbStop","click",()=>{ if(series.running&&!series.late&&series.k>0&&connected()[0]&&connected()[0].mvc&&!["endprep","endgate","end","endres"].includes(series.phase)){ series.paused=true; choice(`<h2>Séance interrompue</h2><p>Mesurer la CMV de fin maintenant, pour comparer au départ ?</p>`,[["Terminer sans",()=>stopSeries(false)],["📏 Mesurer la CMV de fin",()=>{ series.paused=false; series.interrupted=true; setPhase("endprep",Math.min(30,settings.endRest||120)); },"primary"]]); return; } if(series.running) stopSeries(false); else if(timed.on) stopTimed(true); else if(ami.running) endAmi(false); else if(game.running) endGame(false); else if(rocket.running) stopRocket(false); }); }
/* ---------- Travail chronométré en Jauge / Courbe ---------- */
let timedOpen=false;
const timed={on:false,phase:"",t:0,dur:30,rep:0,reps:1,rest:30,res:[]};
function fmtDur(v){ return v<60? v+" s" : (v%60? Math.floor(v/60)+" min "+(v%60)+" s" : (v/60)+" min"); }
function timerEl(){ let e=$("#timerBig"); if(!e){ e=document.createElement("div"); e.id="timerBig"; e.style.cssText="position:absolute;left:16px;top:16px;z-index:5;font:900 64px/1 system-ui;color:#fff;background:rgba(15,23,42,.82);border:2px solid #2FB3A2;border-radius:18px;padding:10px 18px;pointer-events:none;text-align:center;min-width:140px;display:none"; $("#stage").appendChild(e); } return e; }
function startTimed(){ if(!connected().length) return toast("Aucun capteur connecté.");
  if(recorder.cur&&recorder.cur.kind==="free") recorder.end(liveSummary());
  Object.assign(timed,{on:true,phase:"prep",t:3,dur:settings.timedDur||30,rep:1,reps:settings.timedReps||1,rest:settings.timedRest||30,res:[]});
  recorder.begin("timed","Travail — "+fmtDur(timed.dur)+(timed.reps>1?" × "+timed.reps:"")+" chronométré",{lo:settings.lo,hi:settings.hi,goal:settings.goal,dur:timed.dur,reps:timed.reps,rest:timed.rest});
  timed.lastBeep=4; renderAside(); }
function timedTick(dt){ if(!timed.on) return; const e=timerEl(); timed.t-=dt;
  if(timed.phase==="prep"||timed.phase==="rest"){ const n=Math.ceil(timed.t); if(n<=3&&n>=1&&n!==timed.lastBeep){ timed.lastBeep=n; audio.beep(660,0.12); }
    e.style.display="block"; e.innerHTML=(timed.phase==="rest"?'<div style="font-size:22px;font-weight:700">Repos · puis répétition '+timed.rep+'/'+timed.reps+'</div>':'<div style="font-size:22px;font-weight:700">Prêt…'+(timed.reps>1?' répétition 1/'+timed.reps:'')+'</div>')+Math.max(0,n);
    if(timed.t<=0){ timed.phase="run"; timed.t=timed.dur; resetLive(); audio.beep(1046,0.3); fx.flash=1; } return; }
  if(timed.phase==="run"){ const n=Math.ceil(timed.t); if(n<=3&&n>=1&&n!==timed.lastBeep){ timed.lastBeep=n; audio.beep(880,0.1); }
    e.style.display="block"; e.innerHTML=(timed.reps>1?'<div style="font-size:20px;font-weight:700">Répétition '+timed.rep+'/'+timed.reps+'</div>':'')+Math.max(0,n)+'<span style="font-size:28px"> s</span>';
    if(timed.t<=0){ const r={}; connected().forEach(s=>{ const i=S.indexOf(s); r[s.id]={cible:live.tTot?live.tIn[i]/live.tTot*100:0,pic:live.peak[i]}; }); timed.res.push(r);
      if(timed.rep<timed.reps){ timed.rep++; timed.phase="rest"; timed.t=Math.max(3,timed.rest); timed.lastBeep=99; audio.enter(); }
      else stopTimed(false); } } }
function stopTimed(manual){ const e=$("#timerBig"); if(e) e.style.display="none";
  const was=timed.on; timed.on=false; if(!was) return;
  if(timed.phase==="run"&&manual){ const r={}; connected().forEach(s=>{ const i=S.indexOf(s); r[s.id]={cible:live.tTot?live.tIn[i]/live.tTot*100:0,pic:live.peak[i]}; }); timed.res.push(r); }
  const sum={}; const ids=[...new Set(timed.res.flatMap(r=>Object.keys(r)))];
  ids.forEach(id=>{ const v=timed.res.map(r=>r[id]).filter(Boolean); if(!v.length) return; sum["cible_"+id]=(v.reduce((a,x)=>a+x.cible,0)/v.length).toFixed(0)+" %"; sum["pic_"+id]=Math.max(...v.map(x=>x.pic)).toFixed(0)+" %"; if(v.length>1) sum["par_rep_"+id]=v.map(x=>x.cible.toFixed(0)+" %").join(" · "); });
  sum.realise=timed.res.length+"/"+timed.reps+" × "+fmtDur(timed.dur)+(manual?" (arrêté)":"");
  const a=recorder.cur&&recorder.cur.kind==="timed"? recorder.end(sum):null; if(a) a.timed={dur:timed.dur,reps:timed.reps,rest:timed.rest,res:timed.res};
  if(!manual) audio.success();
  const first=ids[0]; banner((manual?"Chrono arrêté":"Terminé ✓")+(first?" · temps en cible "+sum["cible_"+first]+" · pic "+sum["pic_"+first]:"")+" · ajouté au bilan","ok",[],6000);
  renderAside(); }
function resetLive(){ live.tIn=[0,0]; live.tTot=0; live.peak=[0,0]; }
function liveSummary(){ const o={}; connected().forEach(s=>{ const i=S.indexOf(s); o["pic_"+s.id]=live.peak[i].toFixed(0)+" %"; o["cible_"+s.id]=(live.tTot?live.tIn[i]/live.tTot*100:0).toFixed(0)+" %"; }); return o; }
function updateAsideLive(){
  const c=$("#liveCard"); if(!c) return; const act=connected();
  if(!act.length){ c.innerHTML='<span class="muted small">Aucun capteur.</span>'; return; }
  c.innerHTML=act.map(s=>{ const i=S.indexOf(s); return `<div style="color:${s.color};font-weight:700;margin-top:4px">${s.id==="A"?settings.labelA:settings.labelB}</div>
    <div class="stat"><span class="muted">Activation</span><b>${Math.round(disp[i])}${s.mvc?" %":""}</b></div>
    <div class="stat"><span class="muted">Pic</span><b>${live.peak[i].toFixed(0)}</b></div>
    <div class="stat"><span class="muted">Temps en cible</span><b>${live.tIn[i].toFixed(0)} s · ${(live.tTot?live.tIn[i]/live.tTot*100:0).toFixed(0)}%</b></div>`; }).join("")
    + (recorder.cur&&recorder.cur.kind==="free"? `<div class="small" style="color:var(--bad);margin-top:6px">● REC ${Math.round((perf()-recorder.cur.t0)/1000)} s</div>`:"");
}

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
function sameDayM(t){ return new Date(t).toDateString()===new Date().toDateString(); }
function lateCmvM(t){ const a=recorder.activities.find(x=>x.time===t), s=connected()[0]; if(!a) return; if(!s){ toast("Connectez le muscleBAN d'abord"); return; } if(series.running){ toast("Une séance est en cours"); return; }
  Object.assign(series,{late:t,running:true,paused:false,k:0,reps:[],controls:[],endTrials:[],endCmv:null,buf:[],startMvc:a.startMvc}); setMode("series"); setPhase("endgate",1e9); renderAside(); }
document.addEventListener("click",e=>{ const b=e.target.closest&&e.target.closest(".lateCmv"); if(b) lateCmvM(+b.dataset.t); });
function cmvTodayMyo(){ const pat=($("#patient").value||"").trim().toLowerCase(), td=new Date().toDateString(), rows=[], f=v=>String(Math.round(v*1000));
  recorder.activities.filter(a=>a.kind==="series"&&a.startMvc&&new Date(a.time).toDateString()===td&&(a.patient||"").trim().toLowerCase()===pat).forEach(a=>{ const b=a.startMvc, pc=v=>(v/b-1)*100;
    rows.push({at:a.startAt||a.time,approx:!a.startAt,prise:a.startTrials?"Départ"+(a.startTrials.length>1?" ("+a.startTrials.length+" essais)":""):"Calibration (référence)",val:f(b),pct:null});
    (a.controls||[]).forEach(c=>rows.push({at:c.at||a.time,approx:!c.at,prise:"Contrôle après rép. "+c.afterRep,val:f(c.val),pct:pc(c.val)}));
    const e=a.endCmv; if(e&&!e.lateOnly){ const n=(e.lateLog||[]).length, tr=(e.trials||[]).slice(0,(e.trials||[]).length-n), v=tr.length?Math.max(...tr):e.val; rows.push({at:e.at||a.time,approx:!e.at,prise:"Fin"+(a.summary&&a.summary.interrompue?" (après arrêt)":""),val:f(v),pct:pc(v)}); }
    ((e&&e.lateLog)||[]).forEach(l=>rows.push({at:l.at,prise:"Fin remesurée après coup",val:f(l.val),pct:pc(l.val)})); });
  return window.BFUI?BFUI.cmvDayHTML(rows,"µV"):""; }
async function eraseHistoryM(){ const pat=($("#patient").value||"").trim(), k=pat.toLowerCase(), nP=recorder.activities.filter(a=>(a.patient||"").trim().toLowerCase()===k).length;
  const r=await BFUI.erase({patient:pat?esc(pat):"",nPatient:nP,nAll:recorder.activities.length,canExport:true}); if(!r) return;
  if(r.exp){ try{ exportCsv(); }catch(_){} }
  recorder.activities=r.scope==="patient"?recorder.activities.filter(a=>(a.patient||"").trim().toLowerCase()!==k):[]; store.set("session",recorder.activities); toast("Historique effacé"); renderBilan(); }
document.addEventListener("click",e=>{ if(e.target.closest&&e.target.closest("#btnEraseHist")) eraseHistoryM(); });
function renderBilan(){
  const el=$("#bilan"); const acts=recorder.activities.slice().reverse();
  const pat=$("#patient").value||"—";
  let h=(window.BRAND?BRAND.htmlHeader():"")+`<h2>Bilan de séance</h2><p class="muted">Patient / séance : <b style="color:var(--text)">${esc(pat)}</b> · ${new Date().toLocaleDateString("fr-FR",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</p>`+cmvTodayMyo();
  if(!acts.length) h+=`<div class="act"><p class="muted">Rien d'enregistré pour l'instant. Les calibrations, séries, parties de Fusée et enregistrements libres apparaissent ici.</p></div>`;
  acts.forEach((a,k)=>{
    const d=new Date(a.time).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"});
    h+=`<div class="act"><h4><span>${esc(a.title)}</span><span class="pill">${d}${a.patient?" · "+esc(a.patient):""}${a.duration?" · "+a.duration+" s":""}</span></h4>`;
    if(a.kind==="calib"&&a.results){ h+=`<table><tr><th>Capteur</th><th>Repos</th><th>Essais (µV)</th><th>CMV</th><th>CV</th></tr>`+Object.entries(a.results).map(([id,r])=>`<tr><td>${id}</td><td>${(r.rest*1000).toFixed(1)} µV</td><td>${r.trials.map(x=>(x*1000).toFixed(0)).join(" / ")}</td><td>${(r.mvc*1000).toFixed(0)} µV</td><td>${(r.cv||0).toFixed(0)} %</td></tr>`).join("")+`</table><p class="small muted">EMG : reproductibilité faible d'une séance à l'autre (électrodes repositionnées, peau, impédance) ; comparaison indicative.</p>`; }
    if(a.summary&&Object.keys(a.summary).length) h+=`<p>${Object.entries(a.summary).map(([k2,v])=>`<span class="pill" style="margin-right:6px">${k2.replace(/_/g," ")} : <b style="color:var(--text)">${v}</b></span>`).join("")}</p>`;
    if(a.meta&&a.meta.lo!=null) h+=`<p class="small muted">${a.meta.goal==="above"?"Seuil de départ : "+a.meta.lo+" % CMV (vert au-dessus)":"Zone cible : "+(a.meta.goal==="below"?"sous "+a.meta.lo:a.meta.lo+"–"+a.meta.hi)+" % CMV"}</p>`;
    if(a.samples&&a.samples.length) h+=`<canvas data-k="${recorder.activities.length-1-k}"></canvas>`;
    if(a.reps&&a.reps.length){ const hasMs=a.reps.some(r=>r.ms_seuil!=null), hasPal=a.reps.some(r=>r.paliers);
      h+=`<table><tr><th>Rép.</th><th>Seuil</th><th>Pic %</th><th>Moyenne %</th><th>Temps en cible</th>${hasMs?"<th>Montée au seuil</th>":""}<th></th></tr>${a.reps.map(r=>`<tr><td>${r.set&&a.meta?.sets>1?r.set+"·":""}${r.rep}</td><td>${r.seuil??"—"}</td><td>${r.peak.toFixed(0)}</td><td>${r.mean.toFixed(0)}</td><td>${r.inT} %</td>${hasMs?`<td>${r.ms_seuil!=null?r.ms_seuil+" ms":"—"}</td>`:""}<td>${r.ok?"★":""}</td></tr>`+(r.fb&&r.fb.vue==="ballon"?`<tr class="small muted"><td></td><td colspan="${hasMs?6:5}">🎈 ★ ${r.fb.etoiles} attrapées / ${r.fb.apparues}</td></tr>`:"")+(r.paliers?`<tr class="small muted"><td></td><td colspan="${hasMs?6:5}">Paliers : ${r.paliers.map(q=>q.cible+" % → moy. "+Math.round(q.moy)+" % ("+q.inT+" % dans la cible)").join(" · ")}</td></tr>`:"")).join("")}</table>`;
      if(hasMs){ const v=a.reps.map(r=>r.ms_seuil).filter(x=>x!=null); h+=`<p class="small">Montée au seuil (début de contraction → seuil) : moyenne <b>${Math.round(v.reduce((x,y)=>x+y,0)/v.length)} ms</b>, meilleure <b>${Math.min(...v)} ms</b>${a.summary?.frequence?" · acquisition "+esc(a.summary.frequence):" · à 20 Hz, temps à ± 50 ms"}</p>`; } }
    if(a.ami&&a.ami.type==="reps"){ h+=`<table><tr><th>Série</th><th>Rép.</th><th>Pic max</th><th>Pic moyen</th><th>Fin de série</th></tr>${a.ami.results.map((r,i)=>`<tr><td>${i+1}</td><td>${r.n}</td><td>${(r.maxPk||0).toFixed(0)} %</td><td>${(r.meanPk||0).toFixed(0)} %</td><td class="small">${esc(r.reason||"")}</td></tr>`).join("")}</table>`; }
    else if(a.ami){ const F=a.ami.type==="flash"; h+=`<table><tr><th>${F?"Série":"Rép."}</th>${F?"<th>Contractions</th><th>Pic moyen</th><th>Pic max</th><th>Évolution des pics</th>":"<th>Tenu</th><th>Activation moy.</th><th>Chute début → fin</th>"}</tr>${a.ami.results.map((r,i)=>`<tr><td>${i+1}</td>${F?`<td>${r.n}</td><td>${r.meanPk.toFixed(0)} %</td><td>${r.maxPk.toFixed(0)} %</td><td>${r.drop!=null?(r.drop>0?"+":"")+r.drop.toFixed(0)+" %":"—"}</td>`:`<td>${r.held.toFixed(1)} s</td><td>${r.mean.toFixed(0)} %</td><td>${r.drop!=null?(r.drop>0?"+":"")+r.drop.toFixed(0)+" %":"—"}</td>`}</tr>`).join("")}</table>`; }
    if(a.kind==="series"&&a.startMvc&&sameDayM(a.time)) h+=`<div class="card"><button class="lateCmv primary" data-t="${a.time}">📏 ${a.endCmv?"Remesurer":"Mesurer"} la CMV de fin maintenant</button><p class="small muted">Le jour même seulement : si la CMV de fin a été faite trop vite ou oubliée. Les essais s'ajoutent, la meilleure est gardée.</p></div>`;
    if(a.startMvc&&((a.controls&&a.controls.length)||a.endCmv)){ h+=cmvEvoHTML([{l:a.startTrials?"Départ":"Calibration",v:a.startMvc,t:a.startTrials}].concat((a.controls||[]).map(c=>({l:"Après rép. "+c.afterRep,v:c.val}))).concat(a.endCmv?[{l:"Fin",v:a.endCmv.val,t:a.endCmv.trials}]:[]),"µV",v=>String(Math.round(v*1000))); }
    else if((a.controls&&a.controls.length)||a.endCmv){ const pts=[["Départ",100]].concat((a.controls||[]).map((c,q)=>["C"+(q+1)+" (rép. "+c.afterRep+")",c.pct])).concat(a.endCmv?[["Fin",a.endCmv.pct]]:[]);
      h+=`<p class="small"><b>Activation maximale au fil de la séance</b> (% de la CMV de départ${a.startMvc?", "+(a.startMvc*1000).toFixed(0)+" µV":""}) :</p><table><tr>${pts.map(q=>`<th>${q[0]}</th>`).join("")}</tr><tr>${pts.map(q=>`<td style="color:${q[1]>=100?"var(--ok)":q[1]>=85?"var(--warn)":"var(--bad)"}">${q[1].toFixed(0)} %</td>`).join("")}</tr></table>${(a.controls||[]).some(c=>c.decision!=="continuer")?`<p class="small muted">Décisions : ${(a.controls||[]).filter(c=>c.decision!=="continuer").map(c=>"rép. "+c.afterRep+" → "+c.decision).join(", ")}</p>`:""}<p class="small muted">Une hausse évoque une levée d'inhibition, une baisse la fatigue (ou une électrode qui a bougé). Les deux peuvent se compenser.</p>`; }
    h+=`</div>`;
  });
  if(recorder.activities.length) h+=`<div class="noprint" style="text-align:right;margin:14px 0"><button class="danger" id="btnEraseHist">🗑 Effacer l'historique</button></div>`;
  el.innerHTML=h;
  el.querySelectorAll("canvas[data-k]").forEach(c=>drawMini(c, recorder.activities[+c.dataset.k]));
}
function drawMini(c,a){
  const r=c.getBoundingClientRect(); const d=Math.min(2,devicePixelRatio||1); c.width=r.width*d; c.height=r.height*d; const g=c.getContext("2d"); g.scale(d,d);
  const w=r.width,h=r.height; const tMax=Math.max(1,...a.samples.map(s=>s[0])); const pMax=Math.max(100,...a.samples.map(s=>s[2]));
  const print=matchMedia("print").matches;
  if(a.meta&&a.meta.lo!=null){ g.fillStyle="#22c55e22"; if(a.meta.goal==="above") g.fillRect(0,0,w,h-a.meta.lo/pMax*h); else if(a.meta.goal==="below") g.fillRect(0,h-a.meta.lo/pMax*h,w,a.meta.lo/pMax*h); else g.fillRect(0,h-a.meta.hi/pMax*h,w,(a.meta.hi-a.meta.lo)/pMax*h); }
  ["A","B"].forEach((id,i)=>{ const pts=a.samples.filter(s=>s[1]===id); if(!pts.length) return; g.strokeStyle=S[i].color; g.lineWidth=1.6; g.beginPath(); pts.forEach((s,k)=>{ const x=s[0]/tMax*w, y=h-Math.min(s[2],pMax)/pMax*h; k?g.lineTo(x,y):g.moveTo(x,y); }); g.stroke(); });
  g.fillStyle=print?"#333":"#8c9bbd"; g.font="11px system-ui"; g.fillText(pMax.toFixed(0)+" %",4,12); g.fillText((tMax/1000).toFixed(0)+" s",w-30,h-4);
}
/* ---------- Bilan en PDF (jsPDF, en-tête du cabinet) ---------- */
/* 17/12 : version de l'appli, enregistrée dans chaque activité, imprimée sur le PDF. Doit suivre le numéro du cache de sw.js (test de régression). */
const APPV="Myofeed v41 (17/12/2026)";
function loadJsPDF(){ return window.jspdf?Promise.resolve():new Promise((res,rej)=>{ const sc=document.createElement("script"); sc.src="../isofeed/jspdf.umd.min.js"; sc.onload=res; sc.onerror=()=>rej(new Error("jsPDF introuvable (hors ligne ?)")); document.head.appendChild(sc); }); }
async function buildBilanPdf(){
  await loadJsPDF(); const {jsPDF}=window.jspdf; const d=new jsPDF({unit:"mm",format:"a4"});
  const C=t=>String(t??"").replace(/[–—]/g,"-").replace(/[→]/g,"->").replace(/[^\x20-\xFF]/g,"");
  const vers=[...new Set(recorder.activities.map(a=>a.appv||"Myofeed, version antérieure au 17/12/2026"))].join(" / ")||APPV;
  let y=window.BRAND?await BRAND.pdfHeader(d,{version:vers}):16; const pat=$("#patient").value||"";
  const np=need=>{ if(y+need>282){ d.addPage(); y=16; d.setFont("helvetica","normal"); d.setFontSize(8); d.setTextColor(145); d.text("Bilan de séance EMG · suite",15,10); d.setDrawColor(220); d.line(15,12,195,12); d.setTextColor(0); y=19; } };
  d.setFont("helvetica","bold"); d.setFontSize(15); d.text("Bilan de séance EMG",15,y); y+=6;
  d.setFont("helvetica","normal"); d.setFontSize(10.5); d.text(C((pat?pat+" · ":"")+new Date().toLocaleDateString("fr-FR",{weekday:"long",day:"numeric",month:"long",year:"numeric"})),15,y); y+=8;
  const acts=recorder.activities.filter(a=>!pat||!a.patient||a.patient===pat);
  if(!acts.length){ d.text("Aucune activité enregistrée.",15,y); }
  for(const a of acts){
    np(30); d.setDrawColor(210); d.line(15,y-3,195,y-3);
    d.setFont("helvetica","bold"); d.setFontSize(11.5); d.text(C(a.title),15,y+1);
    d.setFont("helvetica","normal"); d.setFontSize(9); d.setTextColor(110); d.text(C(new Date(a.time).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})+(a.duration?" · "+a.duration+" s":"")),195,y+1,{align:"right"}); d.setTextColor(0); y+=6;
    d.setFontSize(9.5);
    if(a.meta&&a.meta.lo!=null){ d.text(C(a.meta.goal==="above"?"Seuil : "+a.meta.lo+" % CMV (au-dessus)":"Zone : "+(a.meta.goal==="below"?"sous "+a.meta.lo:a.meta.lo+"-"+a.meta.hi)+" % CMV"),15,y); y+=5; }
    if(a.kind==="calib"&&a.results){ Object.entries(a.results).forEach(([id,r])=>{ np(6); d.text(C("Capteur "+id+" : CMV "+(r.mvc*1000).toFixed(0)+" µV · repos "+(r.rest*1000).toFixed(1)+" µV"+(r.cv!=null?" · CV "+r.cv.toFixed(0)+" %":"")),15,y); y+=5; }); np(5); d.setFontSize(8); d.text(C("EMG : reproductibilité faible d'une séance à l'autre ; comparaison indicative."),15,y); d.setFontSize(10); y+=5; }
    if(a.summary&&Object.keys(a.summary).length){ const t=Object.entries(a.summary).map(([k,v])=>k.replace(/_/g," ")+" : "+v).join("   ·   "); const ln=d.splitTextToSize(C(t),180); np(ln.length*4.5); d.text(ln,15,y); y+=ln.length*4.5+1; }
    if(a.samples&&a.samples.length>5){ np(40); const cv=document.createElement("canvas"); cv.style.cssText="position:fixed;left:-3000px;top:0;width:900px;height:200px"; document.body.appendChild(cv); try{ drawMini(cv,a); d.addImage(cv.toDataURL("image/png"),"PNG",15,y,180,40); y+=42; }catch(e){} cv.remove(); }
    if(a.reps&&a.reps.length){ np(10); d.setFont("helvetica","bold"); const hasMs=a.reps.some(r=>r.ms_seuil!=null); const cols=[["Rép.",15],["Seuil",35],["Pic %",60],["Moyenne %",85],["Temps en cible",115]].concat(hasMs?[["Montée au seuil",150]]:[]); cols.forEach(([t,x])=>d.text(t,x,y)); d.setFont("helvetica","normal"); y+=4.5;
      a.reps.forEach(r=>{ np(5); [String((r.set&&a.meta?.sets>1?r.set+".":"")+r.rep),r.seuil!=null?String(r.seuil):"-",r.peak!=null?r.peak.toFixed(0):"-",r.mean!=null?r.mean.toFixed(0):"-",r.inT!=null?r.inT.toFixed(0)+" %":"-"].concat(hasMs?[r.ms_seuil!=null?r.ms_seuil+" ms":"-"]:[]).forEach((v,q)=>d.text(C(v),cols[q][1],y)); y+=4.5;
        if(r.paliers){ np(5); const fs0=d.getFontSize(); d.setFontSize(8); d.text(C("Paliers : "+r.paliers.map(q=>q.cible+" % > moy. "+Math.round(q.moy)+" % ("+q.inT+" % en cible)").join(" · ")),35,y); d.setFontSize(fs0); y+=4; } }); y+=1; }
    if(a.ami&&a.ami.type==="reps"){ a.ami.results.forEach((r,q)=>{ np(5); d.text(C("Série "+(q+1)+" : "+r.n+" rép. · pic max "+(r.maxPk||0).toFixed(0)+" % · pic moyen "+(r.meanPk||0).toFixed(0)+" %"+(r.reason?" · fin : "+r.reason:"")),15,y); y+=5; }); }
    else if(a.ami&&a.ami.results){ a.ami.results.forEach((r,q)=>{ np(5); d.text(C((a.ami.type==="flash"?"Série ":"Rép. ")+(q+1)+" : "+(a.ami.type==="flash"?(r.n??"-")+" contractions"+(r.peaks&&r.peaks.length?" · pics "+r.peaks.join(" / ")+" %":""):(r.held!=null?r.held.toFixed(1)+" s tenues":"")+(r.drop!=null?" · chute "+r.drop.toFixed(0)+" %":""))),15,y); y+=4.5; }); }
    if((a.controls&&a.controls.length)||a.endCmv){ const pts=[["Départ",100]].concat((a.controls||[]).map((c,q)=>["C"+(q+1),c.pct])).concat(a.endCmv?[["Fin",a.endCmv.pct]]:[]); np(6); d.text(C("Activation maximale (% du départ) : "+pts.map(q=>q[0]+" "+Math.round(q[1])+" %").join(" -> ")),15,y); y+=5; }
    y+=4;
  }
  const footer=C((window.BRAND?BRAND.name+" · "+BRAND.addr+" · ":"")+"Myofeed · muscleBAN");
  const pages=d.getNumberOfPages();
  for(let page=1;page<=pages;page++){
    d.setPage(page);d.setFont("helvetica","normal");d.setFontSize(8);d.setTextColor(140);
    d.text(footer,15,290);d.text("Page "+page+" / "+pages,195,290,{align:"right"});
  }
  d.setTextColor(0);return d.output("blob");
}
async function shareBilanPdf(){ try{ const blob=await buildBilanPdf(); const pat=($("#patient").value||"patient").replace(/[^\w\-]+/g,"_"); const name="Bilan_EMG_"+pat+"_"+new Date().toISOString().slice(0,10)+".pdf"; const file=new File([blob],name,{type:"application/pdf"});
  if(navigator.canShare&&navigator.canShare({files:[file]})) await navigator.share({files:[file],title:"Bilan EMG",text:"Bilan de séance EMG"});
  else { const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),3000); toast("PDF téléchargé"); } }
  catch(e){ if(e.name!=="AbortError"){ log("PDF : "+e.message); toast("Erreur PDF : "+e.message); } } }
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
function exportCsv(){
  const rows=[["activite","heure","patient","t_ms","capteur","pct_cmv"]];
  recorder.activities.forEach(a=>{ const hh=new Date(a.time).toISOString(); (a.samples||[]).forEach(s=>rows.push([a.title,hh,a.patient||"",s[0],s[1],s[2]])); if(a.reps) a.reps.forEach(r=>rows.push([a.title+" — rep "+r.rep,hh,a.patient||"","","", "pic="+r.peak+";moy="+r.mean+";cible="+r.inT+"%"+(r.ms_seuil!=null?";montee_ms="+r.ms_seuil:"")+(r.paliers?";paliers="+r.paliers.map(q=>q.cible+":"+q.inT+"%").join("/"):"")])); });
  const csv=rows.map(r=>r.map(v=>/[;",\n]/.test(String(v))?'"'+String(v).replace(/"/g,'""')+'"':v).join(";")).join("\n");
  const blob=new Blob(["﻿"+csv],{type:"text/csv"}); const u=URL.createObjectURL(blob); const l=document.createElement("a");
  l.href=u; l.download="myofeed_"+(($("#patient").value||"seance").replace(/\W+/g,"_"))+"_"+new Date().toISOString().slice(0,10)+".csv"; l.click(); setTimeout(()=>URL.revokeObjectURL(u),2000);
}

function openSettings(){
  const m=$("#setModal"); const sup=linkSupported();
  m.innerHTML=`<h2>Réglages</h2>
  <div class="card"><b>Bluetooth</b><p class="small">${sup? "✓ Web Serial disponible.":"✗ Web Serial absent : utilisez Chrome Android 138+ (ou Chrome PC), page en HTTPS."} ${window.isSecureContext?"":"⚠ Page non sécurisée (HTTPS requis)."}</p>
  <p class="small muted">1) Allumez le muscleBAN · 2) Android › Bluetooth › appairer « muscleBAN… » (code PIN souvent 1234) · 3) Ici : Connecter.</p></div>
  <div class="card"><div class="toggle"><span>Mode démo (sans capteur)<br><span class="small muted">bouton « Maintenir » = contraction simulée</span></span><button class="sw ${demo.on?"on":""}" id="swDemo"></button></div></div>
  <label>Fréquence d'enveloppe (rafraîchissement)</label>
  <div class="seg" id="rateSeg">${Object.keys(RATES).map(r=>`<button data-r="${r}" class="${+r===settings.rate?"on":""}">${r} Hz</button>`).join("")}</div>
  <p class="small muted">L'appli d'origine utilise 5 Hz. Si aucune donnée n'arrive à une fréquence, revenez à 5 Hz.</p>
  <label>Lissage : <b id="vsm">${Math.round(settings.smooth*100)}</b> %</label><input type="range" id="rsm" min="0" max="0.9" step="0.05" value="${settings.smooth}">
  <div class="row"><div><label>Nom capteur A</label><input type="text" id="lblA" value="${esc(settings.labelA)}"></div><div><label>Nom capteur B</label><input type="text" id="lblB" value="${esc(settings.labelB)}"></div></div>
  <div class="card"><label>Liaison avec le muscleBAN</label><div class="row"><button class="${settings.link!=="serial"?"primary":"ghost"}" id="lkBle">Bluetooth basse consommation (essai)</button><button class="${settings.link==="serial"?"primary":"ghost"}" id="lkSer">Bluetooth classique (recommandé)</button></div><p class="small muted">physioplux GO utilise le Bluetooth classique (capture du 29/11) : le muscleBAN doit être appairé dans les réglages Bluetooth d'Android.</p><div class="toggle"><span>Keep-alive (comme l'appli d'origine)</span><button class="sw ${settings.keepAlive?"on":""}" data-sw2="keepAlive"></button></div>
  <div class="toggle"><span>Journal détaillé (octets reçus)</span><button class="sw ${settings.debug?"on":""}" data-sw2="debug"></button></div>
  <div class="small muted" id="diag"></div><div class="row" style="margin:6px 0"><button class="ghost" id="btnProbe">🔎 Tester la liaison avec le capteur A</button><button class="ghost" id="btnBle">📡 Essai en Bluetooth basse consommation</button></div><div class="log" id="logbox"></div></div>
  <div class="card"><b>Sécurité et partage du capteur</b>
    <div class="row"><div><label>Libérer le capteur après inactivité (min)</label><input type="number" id="nIdle" min="1" max="60" value="${settings.idleMin}"></div><div><label>Verrouiller après arrière-plan (min)</label><input type="number" id="nLock" min="1" max="120" value="${settings.lockMin}"></div></div>
    <p class="small">${settings.pinHash?"✓ Code d'accès actif.":"Aucun code d'accès."}</p>
    <div class="row"><button class="ghost" id="btnPin">Définir / changer le code</button>${settings.pinHash?'<button class="danger" id="btnPinDel">Supprimer le code</button>':""}</div>
    <p class="small muted">Le code bloque un accès rapide, mais les données ne sont pas chiffrées : saisissez les patients par leurs initiales.</p></div>
  <div class="card" id="bfFolderCard"></div>
  <div class="card" id="bfSoundCard"></div>
  <div class="card"><b>Données</b><p class="small muted">${store.get("lastBackup",0)?"Dernière sauvegarde : "+new Date(store.get("lastBackup",0)).toLocaleString("fr-FR"):"Aucune sauvegarde pour l'instant."}</p>
    <div class="row"><button class="ghost" id="btnBk">💾 Sauvegarder</button><button class="ghost" id="btnRs">Restaurer</button></div></div>
  <div class="row" style="margin-top:14px"><button class="ghost" id="btnCopyLog">Copier le journal</button><button class="primary" id="btnCloseSet">Fermer</button></div>`;
  if(window.BF) BF.renderCard($("#bfFolderCard"));
  if(window.BFSound&&$("#bfSoundCard")){ $("#bfSoundCard").innerHTML=BFSound.settingsHTML(); BFSound.bind($("#bfSoundCard"),()=>{ if($("#bfSoundCard")){ $("#bfSoundCard").innerHTML=BFSound.settingsHTML(); BFSound.bind($("#bfSoundCard")); } }); }
  $("#nIdle").onchange=e=>{ settings.idleMin=clamp(+e.target.value||5,1,60); saveSettings(); };
  $("#nLock").onchange=e=>{ settings.lockMin=clamp(+e.target.value||5,1,120); saveSettings(); };
  $("#btnPin").onclick=()=>{ $("#setOv").classList.remove("show"); pinMode="set1"; pinBuf=""; $("#pinTitle").textContent="Nouveau code (4 à 8 chiffres)"; $("#pinMsg").textContent=""; renderPin(); $("#lockScr").classList.add("show"); };
  if($("#btnPinDel")) $("#btnPinDel").onclick=()=>{ if(!confirm("Supprimer le code d'accès ?")) return; settings.pinHash=""; saveSettings(); openSettings(); };
  $("#btnProbe").onclick=async()=>{ const d=S[0]&&S[0].dev; if(!d||!d.probe){ toast("Connectez d'abord le capteur A (pas en démo)."); return; } $("#btnProbe").disabled=true; settings.debug=true; await d.probe(); $("#btnProbe").disabled=false; };
  $("#btnBle").onclick=async()=>{ for(const x of S){ if(x.dev&&!demo.on){ try{ x.intentional=true; await x.dev.disconnect(); }catch(e){} x.dev=null; x.state="off"; } } renderChips(); settings.debug=true; $("#btnBle").disabled=true; await bleProbe(); $("#btnBle").disabled=false; };
  $("#lkBle").onclick=()=>{ settings.link="ble"; saveSettings(); S.forEach(x=>x.lastPort=null); openSettings(); toast("Liaison basse consommation : reconnectez le capteur"); };
  $("#lkSer").onclick=()=>{ settings.link="serial"; saveSettings(); S.forEach(x=>x.lastPort=null); openSettings(); toast("Liaison série : reconnectez le capteur"); };
  $("#btnBk").onclick=backupNow; $("#btnRs").onclick=restoreBackup;
  $("#setOv").classList.add("show");
  $("#logbox").textContent=logLines.join("\n");
  $("#btnCloseSet").onclick=()=>{ $("#setOv").classList.remove("show"); renderChips(); };
  $("#swDemo").onclick=async e=>{ demo.on=!demo.on; e.target.classList.toggle("on",demo.on); if(!demo.on){ for(let i=0;i<2;i++) if(S[i].dev instanceof DemoDevice) await disconnectSensor(i); } showDemoUI(); if(demo.on&&!connected().length){ $("#setOv").classList.remove("show"); connectSensor(0); } };
  document.querySelectorAll("#rateSeg button").forEach(b=>b.onclick=async()=>{ settings.rate=+b.dataset.r; saveSettings(); document.querySelectorAll("#rateSeg button").forEach(x=>x.classList.toggle("on",x===b)); await restartStreams(); });
  $("#rsm").oninput=e=>{ settings.smooth=+e.target.value; $("#vsm").textContent=Math.round(settings.smooth*100); saveSettings(); };
  $("#lblA").onchange=e=>{ settings.labelA=e.target.value||"Capteur A"; saveSettings(); };
  $("#lblB").onchange=e=>{ settings.labelB=e.target.value||"Capteur B"; saveSettings(); };
  document.querySelectorAll("[data-sw2]").forEach(b=>b.onclick=()=>{ const k=b.dataset.sw2; settings[k]=!settings[k]; saveSettings(); b.classList.toggle("on",settings[k]); });
  $("#btnCopyLog").onclick=()=>{ navigator.clipboard?.writeText(logLines.join("\n")).then(()=>toast("Journal copié")); };
  const diag=()=>{ const d=$("#diag"); if(!d||!$("#setOv").classList.contains("show")) return; d.textContent=S.map(s=>s.id+" : "+(s.state==="on"? s.frames+" trames · "+s.measHz.toFixed(1)+" Hz · pertes "+(s.dev?.lost||0)+" · CRC ko "+(s.dev?.parser.stats.crc||0)+" · brut "+s.raw+(s.centered?" (centré)":""):"—")).join("   |   "); setTimeout(diag,500); }; diag();
}
function showDemoUI(){ $("#holdBtn").classList.toggle("show",demo.on); const b=$("#banner"); if(demo.on){ b.style.display="flex"; b.innerHTML='Mode démo — signal simulé <button class="ghost" id="bDemoOff">Quitter</button>'; $("#bDemoOff").onclick=async()=>{ demo.on=false; for(let i=0;i<2;i++) if(S[i].dev instanceof DemoDevice) await disconnectSensor(i); showDemoUI(); }; } else b.style.display="none"; }
let toastT; function toast(m){ const t=$("#toast"); t.textContent=m; t.classList.add("show"); clearTimeout(toastT); toastT=setTimeout(()=>t.classList.remove("show"),3500); }
let wakeLock=null; async function keepAwake(){ try{ if(!wakeLock&&navigator.wakeLock){ wakeLock=await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release",()=>wakeLock=null); } }catch(_){} }
document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="visible"&&connected().length) keepAwake(); });

function setMode(m){
  if(mode==="rocket"&&m!=="rocket"&&rocket.running) stopRocket(false);
  if(mode==="series"&&m!=="series"&&series.running) stopSeries(false);
  if(game.running&&m!=="calib") endGame(false);
  if(mode==="ami"&&m!=="ami"&&ami.running) endAmi(false);
  if(timed.on&&!["gauge","curve"].includes(m)) stopTimed(true);
  mode=m; const tab=["rocket","curve","gauge"].includes(m)?"gauge":m; document.querySelectorAll("#nav [data-mode]").forEach(b=>b.classList.toggle("active",b.dataset.mode===tab));
  const page=m==="bilan"||m==="protos"; $("#bilan").classList.toggle("show",page); $("#cv").style.display=page?"none":"block";
  if(m==="bilan") renderBilan(); if(m==="protos") renderProtos(); renderAside();
}

/* ---- branchements ---- */
document.querySelectorAll("#nav [data-mode]").forEach(b=>b.onclick=()=>setMode(b.dataset.mode));
document.querySelectorAll("#nav [data-act=settings]").forEach(b=>b.onclick=()=>openSettings());
$("#chipA button").onclick=()=>connectSensor(0);
$("#chipB button").onclick=()=>connectSensor(1);
$("#btnCal").onclick=()=>{ audio.unlock(); cal.open(); };
$("#btnSet").onclick=openSettings;
$("#btnFs").onclick=()=>{ document.fullscreenElement? document.exitFullscreen(): document.documentElement.requestFullscreen?.().catch(()=>{}); };
$("#patient").value=store.get("patient","");
$("#patient").onchange=e=>{ store.set("patient",e.target.value); connected().forEach(restoreCalibration); applyPatientSetup(); };
const hb=$("#holdBtn"); const press=v=>e=>{ e.preventDefault(); demo.pressing=v; audio.unlock(); };
hb.addEventListener("pointerdown",press(true)); hb.addEventListener("pointerup",press(false)); hb.addEventListener("pointerleave",press(false)); hb.addEventListener("pointercancel",press(false));
window.addEventListener("keydown",e=>{ if(e.code==="Space"&&e.target.tagName!=="INPUT"){ demo.pressing=true; e.preventDefault(); } });
window.addEventListener("keyup",e=>{ if(e.code==="Space") demo.pressing=false; });
if("serviceWorker" in navigator && location.protocol==="https:") navigator.serviceWorker.register("sw.js").catch(()=>{});
if(new URLSearchParams(location.search).has("demo")){ demo.on=true; setTimeout(()=>connectSensor(0),200); }

{ const d=store.get("draft",null); if(d&&d.reps&&d.reps.length){ d.title=(d.title||"Séries")+" (interrompue)"; d.summary={reps:d.reps.length,note:"récupérée après fermeture inattendue"}; recorder.activities.push(d); store.set("session",recorder.activities); setTimeout(()=>toast("Une série interrompue a été récupérée dans le bilan."),1500); } store.set("draft",null); }
renderChips(); renderAside(); resize(); requestAnimationFrame(frame);
if(settings.pinHash) lockApp(); else afterUnlock();
log("Myofeed prêt. Liaison : "+(useBle()?"Bluetooth basse consommation":"série (classique)")+" · Web Bluetooth : "+(BleDevice.supported()?"oui":"non")+" · Web Serial : "+(SerialDevice.supported()?"oui":"non")+" · contexte sécurisé : "+window.isSecureContext);

window.bfQuit=async()=>{ try{ if(series.running) stopSeries(false); if(timed.on) stopTimed(true); if(ami.running) endAmi(false); if(game.running) endGame(false); if(rocket.running) stopRocket(false); }catch(_){} try{ store.set("session",recorder.activities); }catch(_){} for(let i=0;i<2;i++){ const s=S[i]; if(s.dev){ s.intentional=true; await disconnectSensor(i); } } };
