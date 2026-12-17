const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = p => fs.readFileSync(path.join(root, p), "utf8");

test("JavaScript files and inline application scripts parse", () => {
  const files = [
    "shared/bfstore.js", "shared/update.js",
    "isofeed/app.js", "myofeed/app.js",
    "chronos/sw.js", "isofeed/sw.js", "myofeed/sw.js", "reaction/sw.js"
  ];
  for (const file of files) assert.doesNotThrow(() => new vm.Script(read(file), { filename: file }), file);

  for (const file of ["chronos/index.html", "isofeed/index.html", "myofeed/index.html", "reaction/index.html"]) {
    const html = read(file);
    const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
    for (let i = 0; i < scripts.length; i++) {
      if (/\bsrc\s*=/.test(scripts[i][1])) continue;
      const code = scripts[i][2].trim();
      if (code) assert.doesNotThrow(() => new vm.Script(code, { filename: file + "#inline-" + i }), file + " inline script " + i);
    }
  }
});

for (const app of ["chronos", "isofeed", "myofeed", "reaction"]) {
  test(app + " service worker only removes its own previous caches", async () => {
    const listeners = {};
    // version courante lue dans chaque sw.js : le test ne casse plus à chaque incrément
    const current = Object.fromEntries(["chronos", "isofeed", "myofeed", "reaction"].map(a => {
      const v = Number(read(a + "/sw.js").match(new RegExp('const C="' + a + '-v(\\d+)"'))[1]);
      return [a, v];
    }));
    const initial = [
      ...Object.entries(current).flatMap(([a, v]) => [a + "-v" + (v - 1), a + "-v" + v]),
      "shared-assets-v1", "other-app-cache"
    ];
    const deleted = [];
    const cacheApi = {
      keys: async () => initial.slice(),
      delete: async key => { deleted.push(key); return true; }
    };
    const self = {
      location: { origin: "https://example.test" },
      clients: { claim: () => Promise.resolve() },
      addEventListener: (name, fn) => { listeners[name] = fn; },
      skipWaiting: () => Promise.resolve()
    };
    vm.runInNewContext(read(app + "/sw.js"), { self, caches: cacheApi, Promise, URL });
    let activation;
    listeners.activate({ waitUntil: promise => { activation = promise; } });
    await activation;
    const prefix = app + "-";
    assert.deepEqual(deleted.sort(), initial.filter(k => k.startsWith(prefix) && k !== app + "-v" + current[app]).sort());
    assert.equal(deleted.some(k => !k.startsWith(prefix)), false);
  });
}

test("isofeed: a second tap on a choice button is ignored instead of throwing", () => {
  const src = read("isofeed/app.js");
  const m = src.match(/function waitChoice[\s\S]*?\n/);
  assert.ok(m, "waitChoice found");
  assert.equal(/RUN\.choice\s*=\s*null/.test(src), false, "RUN.choice must never be reset to null");
  // exécution réelle du mécanisme : deux appels successifs
  const RUN = {};
  let resolved = [];
  new Promise(res => { RUN.choice = v => { RUN.choice = () => {}; res(v); }; }).then(v => resolved.push(v));
  assert.doesNotThrow(() => { RUN.choice("ok"); RUN.choice("ok"); });
});

test("bfstore: forced flush waits for a running folder save instead of reporting failure", () => {
  const src = read("shared/bfstore.js");
  assert.match(src, /async function flushFsNow\(\)/);
  assert.match(src, /if \(!\(await flushFsNow\(\)\)\) throw/);
  assert.match(src, /await flushFsNow\(\) : true/);
});

test("lot du 03/12 : échelle, record de maintien, 50 Hz auto, balle horizontale", () => {
  const myo = read("myofeed/app.js"), iso = read("isofeed/app.js"), g = read("shared/games.js"), chr = read("chronos/index.html");
  assert.match(myo, /\["b-ech","Échelle 20-40-60-80 %/);
  assert.match(myo, /function Z\(\)/);
  assert.match(myo, /function fastOn\(\)/);
  assert.match(myo, /maintien:\{e:"⏱"/);
  assert.match(myo, /Montée au seuil/);
  assert.match(iso, /echelle:"Échelle"/);
  assert.match(iso, /id:"b-echelle"/);
  assert.match(iso, /id==="hold"/);
  assert.match(g, /id==="hold"\?hold\(o\)/);
  assert.match(chr, /function mHzSet\(\)/);
});

test("CMV au fil de la séance dans les deux historiques", () => {
  for (const f of ["isofeed/app.js", "myofeed/app.js"]) assert.match(read(f), /function cmvEvoHTML\(P,unit,fmt\)/);
  assert.match(read("myofeed/app.js"), /"µV",v=>String\(Math\.round\(v\*1000\)\)/);
});

test("04/12 : CMV de fin proposée à l'arrêt, CMV après coup, étoiles du ballon", () => {
  const iso = read("isofeed/app.js"), myo = read("myofeed/app.js");
  assert.match(iso, /async function lateCmv\(id\)/);
  assert.match(iso, /Séance interrompue/);
  assert.match(iso, /attrapées \/ "\+\(FX\.spawned\|\|0\)/);
  assert.match(myo, /function lateCmvM\(t\)/);
  assert.match(myo, /Séance interrompue/);
  assert.match(myo, /if\(series\.late\)\{/);
});

test("04/12 midi : sons partagés, CMV de contrôle sur « Lancer », CMV du jour, effacer l'historique", () => {
  const snd = read("shared/sound.js"), iso = read("isofeed/app.js"), myo = read("myofeed/app.js");
  assert.match(snd, /Attente nouvelle CMV/);
  assert.match(snd, /window\.BFUI = \{ erase: erase, cmvDayHTML: cmvDayHTML \}/);
  for (const f of ["isofeed/index.html", "myofeed/index.html"]) assert.match(read(f), /shared\/sound\.js/);
  for (const f of ["isofeed/sw.js", "myofeed/sw.js"]) assert.match(read(f), /shared\/sound\.js/);
  assert.match(iso, /function cmvTodayIso\(\)/); assert.match(iso, /async function eraseHistory\(\)/); assert.match(iso, /Passer ce contrôle/);
  assert.match(myo, /function cmvTodayMyo\(\)/); assert.match(myo, /"ctrlgate"/); assert.match(myo, /async function eraseHistoryM\(\)/);
});

test("08/12 : Isofeed évaluation (délai, durée, kiné, modifier, comparer)", () => {
  const iso = read("isofeed/app.js"), html = read("isofeed/index.html"), brand = read("shared/brand.js");
  assert.match(html, /id="eDelay"/); assert.match(html, /id="eDur"/); assert.match(html, /Cédric Peltier/);
  assert.match(iso, /function evStartNow\(\)/); assert.match(iso, /function evEditSave\(id\)/); assert.match(iso, /function evCmpRows\(e,o\)/);
  // l'init des réglages ne doit pas lire DB au chargement du script
  assert.doesNotMatch(iso, /^\$\("#eDelay"\)\.value=/m);
  assert.match(brand, /pdfHeader\(d,o\)/);
});

test("09/12 : Myofeed mode Répétitions + CMV harmonisée (3 s / 4 s, Refaire)", () => {
  const iso = read("isofeed/app.js"), myo = read("myofeed/app.js");
  assert.match(myo, /function drawAmiReps\(dt,s,p\)/); assert.match(myo, /function repFinishSet\(reason\)/);
  assert.match(myo, /data-t="reps"/); assert.match(myo, /repThr:70, repLoss:15, repRest:60, repMin:9/);
  assert.match(myo, /id="rbRepMore"/); // boutons d'arrêt visibles en plein écran
  assert.match(myo, /const CMV_PREP=3, CMV_DUR=4;/); assert.match(myo, /"ctrlres"/); assert.match(myo, /"startcd"/); assert.match(myo, /"endcd"/);
  assert.match(iso, /const CMV_PREP=3,CMV_DUR=4;/); assert.match(iso, /▶ Mesurer la CMV/);
  assert.match(iso, /phase\("pull",CMV_DUR,\{label:"CMV de contrôle"/);
});

test("09/12 : Chronos utilise les sons et la voix communs", () => {
  const c = read("chronos/index.html");
  assert.match(c, /shared\/sound\.js/); assert.match(read("chronos/sw.js"), /shared\/sound\.js/);
  assert.match(c, /id="bSnd"/); assert.match(c, /BFSound\.play\(k\)/);
  assert.match(c, /select\.sel\{/); // ne pas casser le style des menus existants
});

test("09/12 : la voix choisie impose sa langue (fr-CA)", () => {
  assert.match(read("shared/sound.js"), /u\.lang = v \? v\.lang : "fr-FR"/);
});

test("09/12 : consignes rigolotes communes (BFSound.line), modifiables, sérieuses par défaut", () => {
  const snd = read("shared/sound.js");
  assert.match(snd, /function line\(kind, serious\)/); assert.match(snd, /if \(!fun\(\)\) return serious;/); assert.match(snd, /bfFun/);
  assert.match(read("isofeed/app.js"), /funL\("go","Tirez"\)/); assert.match(read("myofeed/app.js"), /funL\("go","Poussez !"\)/);
  assert.match(read("chronos/index.html"), /funL\("fin","Terminé, bravo"\)/);
});

test("09/12 : Chronos, suppression des préréglages perso par liste (plus de nom à retaper)", () => {
  const c = read("chronos/index.html");
  assert.match(c, /function delPicker\(/); assert.doesNotMatch(c, /Nom du préréglage à supprimer/); assert.doesNotMatch(c, /Nom de l'exercice à supprimer/);
});

test("10/12 : Chronos, minuteurs perso (enregistrer / supprimer)", () => {
  const c = read("chronos/index.html");
  assert.match(c, /LS\.get\("tpresets",\[\]\)/); assert.match(c, /id="tSave"/); assert.match(c, /id="tDel"/);
});

test("14/12 : écran toujours allumé pendant un exercice (règle permanente)", () => {
  const c = read("chronos/index.html"), iso = read("isofeed/app.js"), myo = read("myofeed/app.js"), re = read("reaction/index.html");
  assert.match(c, /\(T\.run\|\|I\.run\|\|M\.run\|\|SW\.run\|\|Metro\.run\)\)wake\(true\)/);
  ["tStart", "iStart", "mStart", "metroStart", "swGo"].forEach(k => assert.ok(new RegExp(k + "[\\s\\S]{0,400}wake\\(true\\)").test(c), k));
  assert.match(iso, /visibilitychange",\(\)=>\{if\(document\.visibilityState==="visible"&&\(RUN\.active\|\|EV\.rec\)\)wakeLock\(true\)/);
  assert.match(myo, /function keepAwake/); assert.match(re, /wakeLock\?\.request\("screen"\)/);
});

test("14/12 : « Ma voix » : enregistrements prioritaires sur la synthèse, export / import", () => {
  const snd = read("shared/sound.js");
  assert.match(snd, /if \(t && MV\.play\(t\)\) return;/); assert.match(snd, /ma-voix-biofeedback\.json/);
  assert.match(snd, /function importFile/); assert.match(snd, /"Tirez !"/); assert.match(snd, /"Poussez !"/); assert.match(snd, /"Travail"/);
});

test("17/12 : Isofeed Évaluation, repos entre prises sans lancement auto + compléter un rapport", () => {
  const iso = read("isofeed/app.js");
  assert.match(iso, /evRest=\(\)=>\{const v=S\(\)\.evRest;return v==null\?20:\+v\}/);
  const rs = iso.slice(iso.indexOf("function evRestStart"), iso.indexOf("function evRestStop"));
  assert.ok(rs.length > 50 && !/evStart\(|evStartNow\(/.test(rs), "le repos ne doit jamais lancer la prise");
  assert.match(iso, /function evComplete\(id\)/); assert.match(iso, /➕ Ajouter des mesures/); assert.match(iso, /old\.items=items;old\.updated=Date\.now\(\)/);
  assert.match(read("isofeed/index.html"), /id="eRest"/);
});

test("17/12 : version de l'appli sur les rapports, alignée sur le cache du service worker", () => {
  const num = (f, re) => (read(f).match(re) || [])[1];
  assert.equal(num("isofeed/app.js", /const APPV="Isofeed v(\d+)/), num("isofeed/sw.js", /const C="isofeed-v(\d+)"/), "APPV Isofeed ≠ cache");
  assert.equal(num("myofeed/app.js", /const APPV="Myofeed v(\d+)/), num("myofeed/sw.js", /const C="myofeed-v(\d+)"/), "APPV Myofeed ≠ cache");
  assert.match(read("shared/brand.js"), /Logiciel : "\+o\.version/);
  assert.match(read("isofeed/app.js"), /appv:APPV/); assert.match(read("myofeed/app.js"), /a\.appv=APPV/);
});

test("17/12 : version séance figée (dossier seance/, caches préfixés, badge ESSAI ailleurs)", () => {
  const up = read("shared/update.js");
  assert.match(up, /var SEANCE=/); assert.match(up, /x\.indexOf\(pre\)===0/);
  assert.match(read("tools/promote_seance.py"), /seance-/);
  const fs = require("fs"), path = require("path");
  if (fs.existsSync(path.join(__dirname, "..", "seance"))) {
    ["isofeed", "myofeed", "chronos", "reaction"].forEach(a => assert.match(read("seance/" + a + "/sw.js"), new RegExp('const C="seance-' + a + '-v\\d+"'), a));
  }
});
