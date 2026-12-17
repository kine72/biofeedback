/* Charte BP PHYSIO commune aux applis (logo, coordonnées, couleurs, en-tête des exports). */
window.BRAND={name:"BP PHYSIO",praticien:"Vincent Brillet, masseur-kinésithérapeute",addr:"11 rue du Pressoir, 72230 Mulsanne",tel:"07 49 44 02 86",mail:"kine.brillet@gmail.com",
 color:"#2FB3A2",rgb:[47,179,162],dark:"#0F172A",logo:new URL("logo.png",document.currentScript.src).href,_d:null,
 async logoData(){if(this._d)return this._d;const b=await (await fetch(this.logo)).blob();this._d=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(b)});const im=new Image();im.src=this._d;await im.decode().catch(()=>{});this._r=im.naturalWidth/im.naturalHeight||1;return this._d},
 /* En-tête jsPDF : logo à gauche, cabinet à droite, filet couleur. Renvoie le y où écrire la suite. */
 async pdfHeader(d,o){o=o||{};let y=12;try{const u=await this.logoData();const h=16;d.addImage(u,"PNG",15,y-2,h*this._r,h)}catch(e){}
  const c=t=>String(t).replace(/[^\x20-\xFF]/g,"");d.setFont("helvetica","bold");d.setFontSize(13);d.setTextColor(...this.rgb);d.text(this.name,195,y+2,{align:"right"});
  d.setFont("helvetica","normal");d.setFontSize(8.5);d.setTextColor(90);d.text(c(o.praticien||this.praticien),195,y+6.5,{align:"right"});d.text(c(this.addr+(o.praticien?"":" · "+this.tel)),195,y+10.5,{align:"right"});
  d.setDrawColor(...this.rgb);d.setLineWidth(.6);d.line(15,y+16,195,y+16);d.setLineWidth(.2);
  /* 17/12 : version du logiciel qui a produit les mesures (traçabilité des chiffres envoyés aux médecins) */
  if(o.version){d.setFontSize(7);d.setTextColor(140);d.text(c("Logiciel : "+o.version),195,y+19.5,{align:"right"})}
  d.setTextColor(0);return y+24},
 /* En-tête HTML pour l'impression */
 htmlHeader(){return `<div class="bpHead"><img src="${this.logo}" alt=""><div><b>${this.name}</b><span>${this.praticien}</span><span>${this.addr} · ${this.tel}</span></div></div>`}};
