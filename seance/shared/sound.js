/* BP PHYSIO — sons, voix et petites fenêtres communs aux applis (04/12/2026)
   - Sonorités au choix (Réglages) : bip classique, orgue de stade (« Charge! », air traditionnel), klaxon double, cloche, son personnel (fichier de la tablette).
   - Voix : choisie parmi les voix françaises installées sur la tablette (Android › Synthèse vocale pour en ajouter).
   - Signaux : « serie » (fin de série) et « cmv » (attente d'une nouvelle CMV : 2 bips + voix ; la CMV ne part jamais toute seule).
   - BFUI.erase() : fenêtre de confirmation « Effacer l'historique » (ce patient / tout, export avant). */
(function () {
  "use strict";
  var K = "bf.sound";
  function st() { try { return JSON.parse(localStorage.getItem(K)) || {}; } catch (e) { return {}; } }
  function sv(o) { try { localStorage.setItem(K, JSON.stringify(o)); return true; } catch (e) { return false; } }
  var AC = null;
  function ac() { if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === "suspended") AC.resume(); return AC; }
  function tone(f, t0, d, type, v) {
    try { var a = ac(), o = a.createOscillator(), g = a.createGain(), t = a.currentTime + t0;
      o.type = type || "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v || 0.25, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + d + 0.05); } catch (e) {}
  }
  var SONS = {
    bip: function () { tone(880, 0, .15); tone(880, .2, .15); tone(1175, .4, .3); },
    charge: function () { /* fanfare traditionnelle « Charge! » des stades : sol do mi sol, mi sol */
      [[392, 0, .13], [523, .15, .13], [659, .3, .13], [784, .45, .32], [659, .82, .13], [784, .97, .55]].forEach(function (x) { tone(x[0], x[1], x[2], "square", .11); tone(x[0] * 2, x[1], x[2], "sine", .05); }); },
    klaxon: function () { [0, .2].forEach(function (t) { tone(740, t, .12, "sawtooth", .13); tone(932, t, .12, "square", .07); }); },
    cloche: function () { tone(1318, 0, 1.2, "sine", .25); tone(1976, 0, .8, "sine", .08); tone(1318, .45, 1.0, "sine", .15); },
    perso: function () { var s = st(); if (!s.file) { SONS.bip(); return; } try { var a = new Audio(s.file); a.play().catch(function () { SONS.bip(); }); } catch (e) { SONS.bip(); } }
  };
  var NOMS = { bip: "Bip classique", charge: "Orgue de stade (Charge!)", klaxon: "Klaxon double", cloche: "Cloche douce", perso: "Mon son (fichier)" };
  var DUR = { bip: 700, charge: 1600, klaxon: 500, cloche: 1100, perso: 1500 };
  /* 14/12 : « 🎙 Ma voix » : Vincent enregistre les consignes ; un enregistrement remplace la voix de synthèse pour la phrase identique.
     Clé = texte normalisé (minuscules, sans ponctuation). Stockage IndexedDB « bfvoice » (par appareil), export/import d'un fichier .json
     (pour la tablette et le téléphone). Blanc du début et de la fin coupé à l'enregistrement, pour que « Tirez ! » tombe à l'heure. */
  var VOICE_LIST = [
    ["Commun", ["Préparez-vous", "Repos", "Relâchez", "Série terminée", "Attente nouvelle CMV", "Terminé, bravo"]],
    ["Isofeed", ["Tirez !", "Explosez !", "Contrôle, tirez fort !", "Prêt pour la mesure"]],
    ["Myofeed", ["Poussez !", "Moins de 9 répétitions. Arrêt conseillé."]],
    ["Chronos", ["C'est parti", "Travail", "Repos entre séries", "Série !"]],
    ["Chronos · Tempo", ["Descends lentement", "Monte lentement", "Freine la descente", "Ramène lentement", "Relâche lentement", "Monte", "Descends", "Pousse", "Tire", "Remonte",
      "Tiens en bas", "Tiens en haut", "Tiens, bras tendus", "Tiens, bras pliés", "Tiens, contracté"]]
  ];
  function norm(t) { return String(t || "").toLowerCase().replace(/[’']/g, " ").replace(/[^a-z0-9àâäçéèêëîïôöùûüÿœæ]+/g, " ").trim(); }
  var MV = (function () {
    var urls = {}, texts = {}, cur = null, dbp = null;
    function db() { if (!dbp) dbp = new Promise(function (res, rej) { var r = indexedDB.open("bfvoice", 1); r.onupgradeneeded = function () { r.result.createObjectStore("clips"); }; r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); return dbp; }
    function tx(mode, fn) { return db().then(function (d) { return new Promise(function (res, rej) { var t = d.transaction("clips", mode), o = t.objectStore("clips"), out = fn(o); t.oncomplete = function () { res(out && out.result); }; t.onerror = function () { rej(t.error); }; }); }); }
    function load() { return db().then(function (d) { return new Promise(function (res) { var o = d.transaction("clips").objectStore("clips").openCursor(); Object.keys(urls).forEach(function (k) { URL.revokeObjectURL(urls[k]); }); urls = {}; texts = {};
      o.onsuccess = function () { var c = o.result; if (c) { urls[c.key] = URL.createObjectURL(c.value.blob); texts[c.key] = c.value.t; c.continue(); } else res(); }; o.onerror = function () { res(); }; }); }); }
    try { load().catch(function () {}); } catch (e) {}
    function has(t) { return !!urls[norm(t)]; }
    function play(t) { var u = urls[norm(t)]; if (!u) return false; try { if (window.speechSynthesis) speechSynthesis.cancel(); if (cur) cur.pause(); cur = new Audio(u); cur.play().catch(function () {}); } catch (e) { return false; } return true; }
    function put(t, blob) { return tx("readwrite", function (o) { o.put({ t: t, blob: blob, at: Date.now() }, norm(t)); }).then(load); }
    function del(t) { return tx("readwrite", function (o) { o.delete(norm(t)); }).then(load); }
    function count() { return Object.keys(urls).length; }
    /* WAV mono 16 bits */
    function wav(data, rate) { var b = new ArrayBuffer(44 + data.length * 2), v = new DataView(b), w = function (o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      w(0, "RIFF"); v.setUint32(4, 36 + data.length * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, data.length * 2, true);
      for (var i = 0; i < data.length; i++) { var x = Math.max(-1, Math.min(1, data[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); } return new Blob([b], { type: "audio/wav" }); }
    /* coupe les blancs, normalise le volume, rééchantillonne à 22 050 Hz */
    function trim(blob) { return blob.arrayBuffer().then(function (ab) { return ac().decodeAudioData(ab); }).then(function (buf) {
      var d = buf.getChannelData(0), n = d.length, mx = 0, i; for (i = 0; i < n; i++) mx = Math.max(mx, Math.abs(d[i]));
      if (mx < 0.01) throw new Error("silence"); var th = mx * 0.08, a = 0, z = n - 1; while (a < n && Math.abs(d[a]) < th) a++; while (z > a && Math.abs(d[z]) < th) z--;
      a = Math.max(0, a - Math.round(0.04 * buf.sampleRate)); z = Math.min(n, z + Math.round(0.15 * buf.sampleRate));
      var len = z - a, R = 22050, out = Math.max(1, Math.round(len * R / buf.sampleRate)), g = 0.9 / mx, r = new Float32Array(out);
      for (i = 0; i < out; i++) { var x = i * buf.sampleRate / R + a, k = Math.floor(x), f = x - k; r[i] = ((d[k] || 0) * (1 - f) + (d[k + 1] || 0) * f) * g; }
      return wav(r, R); }); }
    var rec = null;
    function start() { return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function (stream) {
      var chunks = [], mr = new MediaRecorder(stream); rec = { mr: mr, stream: stream, done: new Promise(function (res) { mr.ondataavailable = function (e) { if (e.data.size) chunks.push(e.data); }; mr.onstop = function () { stream.getTracks().forEach(function (t) { t.stop(); }); res(new Blob(chunks, { type: mr.mimeType || "audio/webm" })); }; }) };
      mr.start(); rec.timer = setTimeout(stop, 5000); return rec.done; }); }
    function stop() { if (rec && rec.mr.state !== "inactive") { clearTimeout(rec.timer); rec.mr.stop(); } }
    function b64(blob) { return new Promise(function (res) { var r = new FileReader(); r.onload = function () { res(String(r.result).split(",")[1]); }; r.readAsDataURL(blob); }); }
    function exportFile() { return db().then(function (d) { return new Promise(function (res) { var all = [], o = d.transaction("clips").objectStore("clips").openCursor(); o.onsuccess = function () { var c = o.result; if (c) { all.push(c.value); c.continue(); } else res(all); }; }); })
      .then(function (all) { return Promise.all(all.map(function (x) { return b64(x.blob).then(function (b) { return { t: x.t, type: x.blob.type, b64: b }; }); })); })
      .then(function (clips) { var f = new Blob([JSON.stringify({ app: "bf-voice", v: 1, date: new Date().toISOString(), clips: clips })], { type: "application/json" }), a = document.createElement("a");
        a.href = URL.createObjectURL(f); a.download = "ma-voix-biofeedback.json"; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000); return clips.length; }); }
    function importFile(file) { return file.text().then(function (txt) { var j = JSON.parse(txt); if (j.app !== "bf-voice" || !j.clips) throw new Error("format");
      return tx("readwrite", function (o) { j.clips.forEach(function (c) { var bin = atob(c.b64), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); o.put({ t: c.t, blob: new Blob([u], { type: c.type || "audio/wav" }), at: Date.now() }, norm(c.t)); }); })
        .then(load).then(function () { return j.clips.length; }); }); }
    return { has: has, play: play, put: put, del: del, count: count, trim: trim, start: start, stop: stop, exportFile: exportFile, importFile: importFile, texts: function () { return texts; }, recording: function () { return !!(rec && rec.mr.state === "recording"); } };
  })();
  function voiceHTML() {
    var extra = Object.keys(MV.texts()).map(function (k) { return MV.texts()[k]; }).filter(function (t) { return !VOICE_LIST.some(function (g) { return g[1].some(function (x) { return norm(x) === norm(t); }); }); });
    var groups = VOICE_LIST.concat([["Consignes rigolotes", Object.keys(PH).reduce(function (a, k) { return a.concat(lines(k)); }, [])]]);
    if (extra.length) groups.push(["Autres enregistrements", extra]);
    var row = function (t) { var on = MV.has(t), e = t.replace(/"/g, "&quot;");
      return '<div class="bfvR" style="display:flex;gap:6px;align-items:center;margin:4px 0"><span style="flex:1">' + (on ? "🟢 " : "⚪ ") + t.replace(/</g, "&lt;") + '</span>' +
        '<button type="button" class="ghost" data-vrec="' + e + '" style="flex:0 0 auto;padding:6px 10px">🎙 ' + (on ? "Refaire" : "Enregistrer") + '</button>' +
        (on ? '<button type="button" class="ghost" data-vplay="' + e + '" style="flex:0 0 auto;padding:6px 10px">▶</button><button type="button" class="ghost" data-vdel="' + e + '" style="flex:0 0 auto;padding:6px 10px">🗑</button>' : '') + '</div>'; };
    return '<details id="bfMV" style="margin-top:14px"' + (MV._open ? " open" : "") + '><summary>🎙 Ma voix (' + MV.count() + ' consigne' + (MV.count() > 1 ? "s" : "") + ' enregistrée' + (MV.count() > 1 ? "s" : "") + ')</summary>' +
      '<div class="small muted">🎙 puis dites la consigne (arrêt automatique à 5 s, ou retouchez ■). Une consigne enregistrée remplace la voix de synthèse ; les autres restent en synthèse. Enregistrez au calme, à 20 cm.</div>' +
      '<div id="bfMVmsg" class="small" style="min-height:1.2em;margin:4px 0"></div>' +
      groups.map(function (g) { return '<details style="margin-top:6px"><summary>' + g[0] + ' (' + g[1].filter(MV.has).length + '/' + g[1].length + ')</summary>' + g[1].map(row).join("") + '</details>'; }).join("") +
      '<div class="row" style="margin-top:10px"><button type="button" class="ghost" id="bfMVexp">⬇ Exporter ma voix</button><button type="button" class="ghost" id="bfMVimpB">⬆ Importer</button><input type="file" id="bfMVimp" accept=".json,application/json" style="display:none"></div>' +
      '<div class="small muted">L\'export crée le fichier « ma-voix-biofeedback.json » (Téléchargements). Envoyez-le sur l\'autre tablette ou le téléphone, puis « Importer » dans n\'importe laquelle des 3 applis.</div></details>';
  }
  function bindVoice(root) {
    var box = root.querySelector("#bfMV"); if (!box) return;
    var msg = function (t, c) { var m = root.querySelector("#bfMVmsg"); if (m) { m.textContent = t; m.style.color = c || ""; } };
    var redraw = function (t, c) { var openG = [].slice.call(box.querySelectorAll("details")).filter(function (d) { return d.open; }).map(function (d) { return d.querySelector("summary").textContent.split(" (")[0]; });
      MV._open = true; var w = document.createElement("div"); w.innerHTML = voiceHTML(); var nb = w.firstChild; box.replaceWith(nb); box = nb;
      [].slice.call(box.querySelectorAll("details")).forEach(function (d) { if (openG.indexOf(d.querySelector("summary").textContent.split(" (")[0]) >= 0) d.open = true; });
      bindVoice(root); if (t) msg(t, c); };
    box.addEventListener("toggle", function () { MV._open = box.open; });
    [].slice.call(box.querySelectorAll("[data-vplay]")).forEach(function (b) { b.onclick = function () { MV.play(b.dataset.vplay); }; });
    [].slice.call(box.querySelectorAll("[data-vdel]")).forEach(function (b) { b.onclick = function () { if (b.dataset.ok) { MV.del(b.dataset.vdel).then(function () { redraw("Supprimé : retour à la voix de synthèse."); }); } else { b.dataset.ok = 1; b.textContent = "Confirmer ?"; } }; });
    [].slice.call(box.querySelectorAll("[data-vrec]")).forEach(function (b) { b.onclick = function () {
      if (MV.recording()) { MV.stop(); return; }
      if (!navigator.mediaDevices || !window.MediaRecorder) { msg("Micro indisponible dans ce navigateur.", "#f43f5e"); return; }
      var t = b.dataset.vrec; b.textContent = "■"; b.style.background = "#dc2626"; b.style.color = "#fff"; msg("🔴 Parlez : « " + t + " »", "#f43f5e");
      MV.start().then(function (blob) { msg("Traitement…"); return MV.trim(blob); }).then(function (w) { return MV.put(t, w); })
        .then(function () { redraw("✓ Enregistré : « " + t + " »", "#22c55e"); MV.play(t); })
        .catch(function (e) { redraw(e && e.message === "silence" ? "Rien entendu : rapprochez-vous du micro et recommencez." : (e && e.name === "NotAllowedError" ? "Micro refusé : autorisez le micro pour cette appli dans Chrome." : "Échec de l'enregistrement."), "#f43f5e"); });
    }; });
    var ex = root.querySelector("#bfMVexp"); if (ex) ex.onclick = function () { if (!MV.count()) { msg("Rien à exporter pour l'instant."); return; } MV.exportFile().then(function (n) { msg("✓ " + n + " consigne(s) exportée(s) dans Téléchargements.", "#22c55e"); }); };
    var ib = root.querySelector("#bfMVimpB"); if (ib) ib.onclick = function () { root.querySelector("#bfMVimp").click(); };
    var im = root.querySelector("#bfMVimp"); if (im) im.onchange = function (e) { var f = e.target.files[0]; if (!f) return; MV.importFile(f).then(function (n) { redraw("✓ " + n + " consigne(s) importée(s).", "#22c55e"); }).catch(function () { msg("Fichier non reconnu (il faut « ma-voix-biofeedback.json »).", "#f43f5e"); }); };
  }
  function voices() { try { return (speechSynthesis.getVoices() || []).filter(function (v) { return /^fr/i.test(v.lang); }); } catch (e) { return []; } }
  function say(t, force) {
    var s = st(); if (s.voix === false && !force) return;
    if (t && MV.play(t)) return;
    if (!window.speechSynthesis) return;
    try { speechSynthesis.cancel(); var u = new SpeechSynthesisUtterance(t); u.rate = 1;
      var v = voices().filter(function (x) { return x.voiceURI === s.voice; })[0]; u.lang = v ? v.lang : "fr-FR"; if (v) u.voice = v; /* 09/12 : Chrome Android choisit souvent la voix d'après la langue : sans ça, une voix fr-CA sortait avec l'accent de France */ speechSynthesis.speak(u); } catch (e) {}
  }
  /* 09/12 : consignes rigolotes (québécoises par défaut), une phrase au hasard par moment, modifiables dans les réglages */
  var PH = {
    go: ["Envoye, pousse !", "Let's go, mon chum !", "Enweille, on y va !", "Donne tout ce que t'as !", "Pousse, pousse, pousse !", "Vas-y, lâche pas la patate !"],
    dur: ["On niaise pas, là !", "Tiens bon !", "Lâche pas, t'es capable !", "Accroche-toi, ça achève !", "Pas le temps de niaiser !", "Ça brûle ? C'est bon signe !"],
    serie: ["Ayoye, belle série !", "C'est écœurant, ça !", "Tiguidou, série finie !", "Pas pire pantoute !", "Wow, t'es en feu !", "Belle job !"],
    fin: ["C'est fini, t'as été malade !", "Mission accomplie, mon chum !", "Bravo, va te chercher une bonne poutine !", "Bon travail, t'as tout donné !"]
  };
  var PHN = { go: "Départ (« Poussez ! », « Tirez ! »)", dur: "En plein effort (encouragement)", serie: "Fin de série", fin: "Fin de l'exercice" };
  var lastL = {};
  function fun() { return !!st().fun; }
  function lines(kind) { var s = st(), a = s.phr && s.phr[kind]; return (a && a.length ? a : PH[kind]) || []; }
  function line(kind, serious) {
    if (!fun()) return serious; var a = lines(kind); if (!a.length) return serious;
    var t, i = 0; do { t = a[Math.floor(Math.random() * a.length)]; } while (a.length > 1 && t === lastL[kind] && ++i < 6);
    lastL[kind] = t; return t;
  }
  function cue(kind) {
    var s = st();
    if (kind === "cmv") { tone(988, 0, .12); tone(988, .2, .12); setTimeout(function () { say("Attente nouvelle CMV"); }, 450); }
    else if (kind === "serie") { var k = s.son || "bip"; (SONS[k] || SONS.bip)(); setTimeout(function () { say(line("serie", "Série terminée")); }, DUR[k] || 700); }
  }
  function settingsHTML() {
    var s = st(), k = s.son || "bip", vs = voices();
    return '<b>Sons et voix</b>' +
      '<label>Sonorité de fin de série</label><div class="row"><select id="bfSon">' + Object.keys(NOMS).map(function (x) { return '<option value="' + x + '"' + (x === k ? " selected" : "") + '>' + NOMS[x] + '</option>'; }).join("") + '</select><button class="ghost" id="bfSonT" type="button">▶ Tester</button></div>' +
      '<div id="bfSonF" style="display:' + (k === "perso" ? "block" : "none") + '"><input type="file" id="bfSonFile" accept="audio/*"><div class="small muted">' + (s.fileName ? "Fichier : " + s.fileName : "Aucun fichier choisi.") + ' 1 Mo maximum, gardé dans l\'appli.</div></div>' +
      '<label>Voix</label><div class="row"><select id="bfVoix"><option value="">Voix par défaut de la tablette</option>' + vs.map(function (v) { return '<option value="' + v.voiceURI.replace(/"/g, "&quot;") + '"' + (v.voiceURI === s.voice ? " selected" : "") + '>' + v.name + ' (' + ({"fr-CA":"Canada","fr-FR":"France","fr-BE":"Belgique","fr-CH":"Suisse"}[v.lang.replace("_","-")] || v.lang) + ')</option>'; }).join("") + '</select><button class="ghost" id="bfVoixT" type="button">▶ Tester</button></div>' +
      '<label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="bfVoixOn"' + (s.voix === false ? "" : " checked") + '> Annonces vocales (« Série terminée », « Attente nouvelle CMV »)</label>' +
      '<div class="small muted">Pas de voix d\'homme dans la liste ? Elle dépend de la tablette : Paramètres Android › Synthèse vocale › moteur Google › Français, puis installer une autre voix.' + (vs.length ? "" : " (liste en cours de chargement : rouvrez les Réglages)") + '</div>' +
      '<div class="row" style="margin-top:8px"><button class="ghost" id="bfCueS" type="button">▶ Fin de série</button><button class="ghost" id="bfCueC" type="button">▶ Attente nouvelle CMV</button></div>' + funHTML() + voiceHTML();
  }
  function funHTML() {
    var s = st();
    return '<label style="display:flex;gap:8px;align-items:center;margin-top:14px"><input type="checkbox" id="bfFun"' + (s.fun ? ' checked' : '') + '> 🍁 Consignes rigolotes (au hasard)</label>' +
      '<div class="small muted">Décoché : consignes sérieuses (« Poussez ! », « Série terminée »…). À couper pour les patients qui n\'apprécieraient pas.</div>' +
      '<details style="margin-top:6px"><summary>Modifier les phrases</summary>' + Object.keys(PH).map(function (k) { return '<label>' + PHN[k] + ' · une phrase par ligne</label><textarea id="bfPh_' + k + '" rows="4" style="width:100%;box-sizing:border-box">' + lines(k).join('\n').replace(/</g, '&lt;') + '</textarea>'; }).join('') +
      '<div class="row" style="margin-top:8px"><button class="ghost" id="bfPhT" type="button">▶ Écouter une phrase</button><button class="ghost" id="bfPhR" type="button">↺ Phrases par défaut</button></div></details>';
  }
  function bind(root, rerender) {
    root = root || document; var q = function (id) { return root.querySelector("#" + id); };
    var s = st();
    if (q("bfSon")) q("bfSon").onchange = function (e) { s = st(); s.son = e.target.value; sv(s); q("bfSonF").style.display = s.son === "perso" ? "block" : "none"; };
    if (q("bfSonT")) q("bfSonT").onclick = function () { ac(); (SONS[st().son || "bip"] || SONS.bip)(); };
    if (q("bfSonFile")) q("bfSonFile").onchange = function (e) { var f = e.target.files[0]; if (!f) return; if (f.size > 1048576) { alert("Fichier trop gros (1 Mo maximum)."); return; }
      var r = new FileReader(); r.onload = function () { var o = st(); o.file = r.result; o.fileName = f.name; o.son = "perso"; if (!sv(o)) alert("Impossible d'enregistrer ce fichier (place insuffisante)."); else { SONS.perso(); rerender && rerender(); } }; r.readAsDataURL(f); };
    if (q("bfVoix")) q("bfVoix").onchange = function (e) { var o = st(); o.voice = e.target.value; sv(o); };
    if (q("bfVoixT")) q("bfVoixT").onclick = function () { say("Bonjour, voici la voix choisie pour les annonces.", true); };
    if (q("bfVoixOn")) q("bfVoixOn").onchange = function (e) { var o = st(); o.voix = e.target.checked; sv(o); };
    if (q("bfCueS")) q("bfCueS").onclick = function () { ac(); cue("serie"); };
    if (q("bfCueC")) q("bfCueC").onclick = function () { ac(); cue("cmv"); };
    if (q("bfFun")) q("bfFun").onchange = function (e) { var o = st(); o.fun = e.target.checked; sv(o); };
    Object.keys(PH).forEach(function (k) { var ta = q("bfPh_" + k); if (ta) ta.onchange = function () { var o = st(); o.phr = o.phr || {}; o.phr[k] = ta.value.split("\n").map(function (x) { return x.trim(); }).filter(Boolean); if (!o.phr[k].length) delete o.phr[k]; sv(o); }; });
    if (q("bfPhT")) q("bfPhT").onclick = function () { var ks = Object.keys(PH), k = ks[Math.floor(Math.random() * ks.length)], a = lines(k); say(a[Math.floor(Math.random() * a.length)] || "", true); };
    if (q("bfPhR")) q("bfPhR").onclick = function () { var o = st(); delete o.phr; sv(o); Object.keys(PH).forEach(function (k) { var ta = q("bfPh_" + k); if (ta) ta.value = PH[k].join("\n"); }); };
    bindVoice(root);
    try { if (window.speechSynthesis && !voices().length && rerender) speechSynthesis.onvoiceschanged = function () { speechSynthesis.onvoiceschanged = null; rerender(); }; } catch (e) {}
  }
  window.BFSound = { cue: cue, say: say, line: line, fun: fun, myVoice: MV, play: function (k) { (SONS[k] || SONS.bip)(); }, voices: voices, settingsHTML: settingsHTML, bind: bind, get: st, unlock: function () { try { ac(); } catch (e) {} } };

  /* Fenêtre « Effacer l'historique » : renvoie une promesse "patient" | "all" | null ; exp = true si « exporter avant » cochée */
  function erase(o) {
    o = o || {};
    return new Promise(function (res) {
      var d = document.createElement("div");
      d.setAttribute("style", "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:16px");
      d.innerHTML = '<div role="dialog" aria-modal="true" style="background:#162033;color:#e8eefc;border:1px solid #2C3A52;border-radius:14px;max-width:420px;width:100%;padding:18px;font:15px system-ui">' +
        '<div style="font-weight:800;font-size:18px">Effacer l\'historique ?</div>' +
        '<p style="color:#9fb0cc;margin:8px 0 12px;line-height:1.45">Les séances effacées ne pourront pas être récupérées.</p>' +
        (o.patient ? '<label style="display:flex;gap:8px;margin:6px 0"><input type="radio" name="bfE" value="patient" checked> Ce patient seulement : ' + o.patient + ' (' + (o.nPatient || 0) + ')</label>' : '') +
        '<label style="display:flex;gap:8px;margin:6px 0"><input type="radio" name="bfE" value="all"' + (o.patient ? "" : " checked") + '> Tout l\'historique, tous les patients (' + (o.nAll || 0) + ')</label>' +
        (o.canExport ? '<label style="display:flex;gap:8px;margin:12px 0 0"><input type="checkbox" id="bfEx" checked> Exporter avant d\'effacer (conseillé)</label>' : '') +
        '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px"><button type="button" id="bfEc" style="padding:10px 14px;border-radius:10px;border:1px solid #2C3A52;background:transparent;color:#e8eefc">Annuler</button>' +
        '<button type="button" id="bfEo" style="padding:10px 14px;border-radius:10px;border:0;background:#dc2626;color:#fff;font-weight:700">Effacer</button></div></div>';
      document.body.appendChild(d);
      var done = function (v) { d.remove(); res(v); };
      d.querySelector("#bfEc").onclick = function () { done(null); };
      d.addEventListener("keydown", function (e) { if (e.key === "Escape") done(null); });
      d.querySelector("#bfEo").onclick = function () { var r = d.querySelector('input[name="bfE"]:checked'); var ex = d.querySelector("#bfEx"); done({ scope: r ? r.value : "all", exp: !!(ex && ex.checked) }); };
      d.querySelector("#bfEc").focus();
    });
  }
  /* Tableau « CMV du jour » : rows = [{at, approx, prise, quoi, val, pct}] ; fmt = valeur → texte */
  function cmvDayHTML(rows, unit, titre) {
    if (!rows.length) return '<div class="card"><b>' + (titre || "CMV du jour") + '</b><p class="small muted">Aucune CMV aujourd\'hui pour ce patient.</p></div>';
    rows.sort(function (a, b) { return a.at - b.at; });
    var hh = function (r) { var d = new Date(r.at); return (r.approx ? "~" : "") + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
    var col = function (p) { return p == null ? "#9fb0cc" : p > 5 ? "#22c55e" : p < -10 ? "#f43f5e" : "#9fb0cc"; };
    var hasQ = rows.some(function (r) { return r.quoi; });
    return '<div class="card"><b>' + (titre || "CMV du jour") + '</b><table style="width:100%;border-collapse:collapse;margin-top:6px;font-size:15px"><tr style="text-align:left;color:#9fb0cc"><th>Heure</th><th>Prise</th>' + (hasQ ? '<th>Mouvement</th>' : '') + '<th>Mesure</th><th>vs départ</th></tr>' +
      rows.map(function (r) { return '<tr style="border-top:1px solid #2C3A52"><td style="padding:6px 4px 6px 0">' + hh(r) + '</td><td>' + r.prise + '</td>' + (hasQ ? '<td>' + (r.quoi || "") + '</td>' : '') + '<td><b>' + r.val + ' ' + unit + '</b></td><td style="color:' + col(r.pct) + ';font-weight:700">' + (r.pct == null ? "réf." : (r.pct > 0 ? "+" : "") + r.pct.toFixed(0) + " %") + '</td></tr>'; }).join("") +
      '</table>' + (rows.some(function (r) { return r.approx; }) ? '<div class="small muted">~ : heure de la séance (prise enregistrée avant la mise à jour du 04/12).</div>' : '') + '</div>';
  }
  window.BFUI = { erase: erase, cmvDayHTML: cmvDayHTML };
})();
