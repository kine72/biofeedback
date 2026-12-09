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
  function voices() { try { return (speechSynthesis.getVoices() || []).filter(function (v) { return /^fr/i.test(v.lang); }); } catch (e) { return []; } }
  function say(t, force) {
    var s = st(); if ((s.voix === false && !force) || !window.speechSynthesis) return;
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
      '<div class="row" style="margin-top:8px"><button class="ghost" id="bfCueS" type="button">▶ Fin de série</button><button class="ghost" id="bfCueC" type="button">▶ Attente nouvelle CMV</button></div>' + funHTML();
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
    try { if (window.speechSynthesis && !voices().length && rerender) speechSynthesis.onvoiceschanged = function () { speechSynthesis.onvoiceschanged = null; rerender(); }; } catch (e) {}
  }
  window.BFSound = { cue: cue, say: say, line: line, fun: fun, play: function (k) { (SONS[k] || SONS.bip)(); }, voices: voices, settingsHTML: settingsHTML, bind: bind, get: st, unlock: function () { try { ac(); } catch (e) {} } };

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
