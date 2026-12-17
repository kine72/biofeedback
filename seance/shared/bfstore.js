/* =====================================================================
   bfstore.js — stockage commun Isofeed / Myofeed
   - Copie interne : IndexedDB (des centaines de Mo, contrairement à localStorage)
   - Copie dans un dossier choisi sur l'appareil : « Biofeedback/<appli>/… »
     (File System Access API, Chrome Android récent)
   - BFStore remplace localStorage (même interface, synchrone en mémoire)
   ===================================================================== */
(function () {
  "use strict";
  const DBN = "biofeedback", KV = "kv", HS = "handles";
  let idb = null, APP = "", CFG = {};
  const mem = new Map();
  const dirtyIdb = new Set();
  const written = new Map();          // chemin -> empreinte du dernier contenu écrit
  let idbTimer = null, fsTimer = null, flushing = false, again = false, idbFlushPromise = null;
  const st = { supported: "showDirectoryPicker" in window, handle: null, sub: null, perm: "none", lastSync: 0, lastErr: "", emptyAtBoot: false, hold: false, busy: false };

  /* ---------- IndexedDB ---------- */
  function openDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DBN, 1);
      r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains(KV)) d.createObjectStore(KV); if (!d.objectStoreNames.contains(HS)) d.createObjectStore(HS); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  function req(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = idb.transaction(store, mode), s = t.objectStore(store); const r = fn(s);
      t.oncomplete = () => res(r && "result" in r ? r.result : undefined); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  }
  function loadAppKeys() {
    return new Promise((res, rej) => {
      const out = [], t = idb.transaction(KV, "readonly"), s = t.objectStore(KV);
      const c = s.openCursor(IDBKeyRange.bound(APP + ":", APP + ":￿"));
      c.onsuccess = () => { const cur = c.result; if (cur) { out.push([cur.key.slice(APP.length + 1), cur.value]); cur.continue(); } };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
    });
  }
  function scheduleIdb() { clearTimeout(idbTimer); idbTimer = setTimeout(flushIdb, 60); }
  async function flushIdb() {
    if (!idb) return false;
    if (idbFlushPromise) {
      const ok = await idbFlushPromise;
      if (!ok) return false;
      return dirtyIdb.size ? flushIdb() : true;
    }
    if (!dirtyIdb.size) return true;
    const keys = [...dirtyIdb]; dirtyIdb.clear();
    idbFlushPromise = (async () => {
      try {
        await req(KV, "readwrite", s => { keys.forEach(k => mem.has(k) ? s.put(mem.get(k), APP + ":" + k) : s.delete(APP + ":" + k)); });
        return true;
      } catch (e) {
        keys.forEach(k => dirtyIdb.add(k));
        console.warn("IDB", e);
        return false;
      }
    })();
    const ok = await idbFlushPromise;
    idbFlushPromise = null;
    if (!ok) return false;
    return dirtyIdb.size ? flushIdb() : true;
  }

  /* ---------- interface type localStorage ---------- */
  const BFStore = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); dirtyIdb.add(k); scheduleIdb(); scheduleFs(); },
    removeItem: k => { mem.delete(k); dirtyIdb.add(k); scheduleIdb(); scheduleFs(); },
    key: i => [...mem.keys()][i] ?? null,
    get length() { return mem.size; },
    clear: () => { [...mem.keys()].forEach(k => BFStore.removeItem(k)); },
    /* écriture immédiate (bouton Quitter) */
    flush: async () => {
      clearTimeout(idbTimer);
      if (!(await flushIdb())) throw new Error("Enregistrement IndexedDB impossible : conservez une sauvegarde avant de quitter.");
      if (st.perm === "granted") {
        clearTimeout(fsTimer);
        if (!(await flushFsNow())) throw new Error("Copie dans le dossier Biofeedback non confirmée.");
      }
      return true;
    }
  };

  /* ---------- dossier ---------- */
  async function getRoot() {
    if (!st.handle) return null;
    return st.sub ? await st.handle.getDirectoryHandle(st.sub, { create: true }) : st.handle;
  }
  async function appDir(create = true) { const r = await getRoot(); return r ? await r.getDirectoryHandle(APP, { create }) : null; }
  async function queryPerm(h, ask) {
    if (!h) return "none";
    if (!h.queryPermission) return "granted";                 // dossiers privés (tests)
    let p = await h.queryPermission({ mode: "readwrite" });
    if (p !== "granted" && ask) p = await h.requestPermission({ mode: "readwrite" });
    return p;
  }
  function hash(s) { let h = 5381; for (let i = 0; i < s.length; i += 7) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return s.length + ":" + h; }
  async function writeText(dir, name, text, key) {
    const k = key || name; if (written.get(k) === hash(text)) return false;
    const fh = await dir.getFileHandle(name, { create: true }); const w = await fh.createWritable();
    await w.write(text); await w.close(); written.set(k, hash(text)); return true;
  }
  async function readText(dir, name) { try { const fh = await dir.getFileHandle(name); return await (await fh.getFile()).text(); } catch (e) { return null; } }
  const dstr = t => { try { return new Date(t).toISOString().slice(0, 10); } catch (e) { return "sans-date"; } };
  const safe = s => String(s).replace(/[^\w\-]+/g, "_").slice(0, 60);

  function scheduleFs(delay = 1500) { if (st.perm !== "granted") return; clearTimeout(fsTimer); fsTimer = setTimeout(flushFs, delay); }
  /* écriture forcée (Quitter, arrière-plan) : si une sauvegarde tourne déjà, on l'attend puis on refait une passe,
     au lieu de répondre « non confirmé » à tort */
  async function flushFsNow() {
    for (let i = 0; flushing && i < 60; i++) await new Promise(r => setTimeout(r, 50));
    return flushFs();
  }
  async function flushFs() {
    if (st.perm !== "granted" || st.hold) return true;
    if (flushing) { again = true; return false; }
    flushing = true;
    try {
      const dir = await appDir(true); const rest = {};
      for (const [k, v] of mem) {
        const sp = CFG.split && CFG.split[k];
        if (!sp) { rest[k] = v; continue; }
        let parts; try { parts = sp(v); } catch (e) { rest[k] = v; continue; }
        await writeText(dir, safe(k) + ".json", JSON.stringify(parts.main ?? null), k + "/main");
        const byDir = {};
        for (const it of parts.items || []) (byDir[it.dir] = byDir[it.dir] || []).push(it);
        for (const dname of parts.dirs || Object.keys(byDir)) {
          const sub = await dir.getDirectoryHandle(dname, { create: true }); const keep = new Set();
          for (const it of byDir[dname] || []) { const fn = dstr(it.date) + "_" + safe(it.id) + ".json"; keep.add(fn); await writeText(sub, fn, JSON.stringify(it.data), dname + "/" + fn); }
          for await (const [name, h] of sub.entries()) { if (h.kind === "file" && name.endsWith(".json") && !keep.has(name)) { try { await sub.removeEntry(name); written.delete(dname + "/" + name); } catch (e) {} } }
        }
      }
      rest.__savedAt = String(Date.now());
      const txt = JSON.stringify(rest);
      await writeText(dir, "reglages.json", txt, "reglages");
      st.lastSync = Date.now(); st.lastErr = "";
      return true;
    } catch (e) { st.lastErr = e.message || String(e); console.warn("Dossier", e); showErr(); return false; }
    finally { flushing = false; renderCards(); if (again) { again = false; scheduleFs(300); } }
  }
  async function folderHasData() { try { const d = await appDir(false); return d ? !!(await readText(d, "reglages.json")) : false; } catch (e) { return false; } }
  async function loadFromFolder() {
    const d = await appDir(false); if (!d) throw new Error("Dossier de l'appli introuvable");
    const reg = await readText(d, "reglages.json"); if (!reg) throw new Error("Aucune donnée dans le dossier");
    const rest = JSON.parse(reg); const next = new Map();
    Object.entries(rest).forEach(([k, v]) => { if (k !== "__savedAt") next.set(k, v); });
    for (const k of Object.keys(CFG.join || {})) {
      const mainTxt = await readText(d, safe(k) + ".json"); const items = {};
      for await (const [name, h] of d.entries()) {
        if (h.kind !== "directory") continue; const arr = [];
        for await (const [fn, fh] of h.entries()) { if (fh.kind === "file" && fn.endsWith(".json")) { try { arr.push(JSON.parse(await (await fh.getFile()).text())); } catch (e) {} } }
        items[name] = arr;
      }
      if (mainTxt !== null) next.set(k, CFG.join[k](JSON.parse(mainTxt), items));
    }
    [...mem.keys()].forEach(k => { if (!next.has(k)) { mem.delete(k); dirtyIdb.add(k); } });
    next.forEach((v, k) => { mem.set(k, v); dirtyIdb.add(k); });
    await flushIdb();
  }

  /* ---------- choix du dossier, autorisation ---------- */
  async function pick() {
    let h;
    try { h = await window.showDirectoryPicker({ id: "biofeedback", mode: "readwrite", startIn: "documents" }); }
    catch (e) { if (e.name === "AbortError") return false; h = await window.showDirectoryPicker(); }
    st.handle = h; st.sub = (h.name || "").toLowerCase() === "biofeedback" ? null : "Biofeedback";
    await req(HS, "readwrite", s => s.put({ handle: h, sub: st.sub }, "root"));
    st.perm = await queryPerm(h, true);
    await afterGrant(); return true;
  }
  async function grant() { st.perm = await queryPerm(st.handle, true); await afterGrant(); }
  async function afterGrant() {
    hideBar(); closeModal(); renderCards();
    if (st.perm !== "granted") { showBar(); return; }
    try { await (await getRoot()).getDirectoryHandle(APP, { create: true }); } catch (e) { st.lastErr = e.message; showErr(); renderCards(); return; }
    if (st.emptyAtBoot && await folderHasData()) {
      st.hold = true; renderCards();
      modal(`<h3 style="margin-top:0">Données trouvées</h3><p>Le dossier contient des données ${APP} enregistrées précédemment. Les recharger dans l'appli ?</p><p style="color:#8b9bab;font-size:13px">Tant que vous n'avez pas rechargé, rien n'est écrit dans le dossier : vos fichiers ne risquent rien.</p>`,
        [["Plus tard", null], ["Recharger", async () => { await loadFromFolder(); location.reload(); }, true]]);
      return;
    }
    st.hold = false; written.clear(); await flushFs();
  }

  /* ---------- petite interface (bannière, fenêtre, carte des réglages) ---------- */
  const css = "position:fixed;z-index:99999;font:15px system-ui,sans-serif;color:#e8eef4";
  function el(html, style) { const d = document.createElement("div"); d.style.cssText = style; d.innerHTML = html; document.body.appendChild(d); return d; }
  let bar = null, mod = null, errShown = false;
  function btn(label, primary) { return `<button style="font:inherit;font-weight:700;border-radius:10px;padding:10px 16px;border:1px solid ${primary ? "#2FB3A2" : "#3a4a5c"};background:${primary ? "#2FB3A2" : "transparent"};color:${primary ? "#04201c" : "#e8eef4"};margin:4px">${label}</button>`; }
  function showBar() {
    if (bar || !st.handle) return;
    bar = el(`📁 Touchez ici pour autoriser l'accès au dossier <b>Biofeedback</b>`, css + ";left:50%;bottom:16px;transform:translateX(-50%);background:#0e3b36;border:1px solid #2FB3A2;border-radius:12px;padding:12px 16px;cursor:pointer;box-shadow:0 6px 24px #000a;max-width:92vw;text-align:center");
    bar.onclick = () => grant().catch(e => { st.lastErr = e.message; renderCards(); });
  }
  function hideBar() { if (bar) { bar.remove(); bar = null; } }
  function modal(html, buttons) {
    closeModal();
    mod = el(`<div style="background:#162033;border:1px solid #2C3A52;border-radius:16px;padding:20px;max-width:480px;width:100%">${html}<div style="display:flex;flex-wrap:wrap;justify-content:flex-end;margin-top:12px" id="bfBtns"></div></div>`,
      css + ";inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;padding:16px");
    const w = mod.querySelector("#bfBtns");
    buttons.forEach(([l, fn, p]) => { const t = document.createElement("span"); t.innerHTML = btn(l, p); const b = t.firstChild; b.onclick = async () => { closeModal(); if (fn) { try { await fn(); } catch (e) { if (e.name !== "AbortError") { st.lastErr = e.message; renderCards(); alertErr(e); } } } }; w.appendChild(b); });
  }
  function closeModal() { if (mod) { mod.remove(); mod = null; } }
  function alertErr(e) { modal(`<h3 style="margin-top:0">Accès au dossier impossible</h3><p>${String(e.message || e)}</p><p style="color:#8b9bab">Les données restent enregistrées dans l'appli. Vous pourrez réessayer depuis les réglages.</p>`, [["OK", null, true]]); }
  function showErr() { if (errShown) return; errShown = true; const t = el(`⚠ Écriture dans le dossier impossible : les données restent gardées dans l'appli. (${st.lastErr})`, css + ";left:50%;top:12px;transform:translateX(-50%);background:#3a1012;border:1px solid #ff5a5f;border-radius:12px;padding:10px 14px;max-width:92vw"); setTimeout(() => t.remove(), 7000); }
  function askFolder() {
    modal(`<h3 style="margin-top:0">📁 Où ranger les données ?</h3>
      <p>Choisissez ou créez un dossier <b>Biofeedback</b> sur l'appareil, par exemple dans <b>Documents</b>. Isofeed et Myofeed y rangeront chacune leurs fichiers, dans leur propre sous-dossier.</p>
      <p style="color:#8b9bab;font-size:13px">Android ne donne accès qu'à ce dossier, et à rien d'autre. Si vous choisissez un autre dossier, un sous-dossier « Biofeedback » y sera créé.</p>`,
      [["Plus tard", () => { sessionStorage.setItem("bf.later", "1"); }], ["Choisir le dossier", pick, true]]);
  }
  const cards = new Set();
  function renderCard(target) { if (target) { cards.add(target); renderOne(target); } }
  function renderCards() { cards.forEach(c => { if (document.body.contains(c)) renderOne(c); else cards.delete(c); }); }
  function renderOne(c) {
    const ok = st.perm === "granted";
    const where = st.handle ? (st.sub ? (st.handle.name + "/" + st.sub) : st.handle.name) + "/" + APP : "";
    c.innerHTML = `<b>📁 Dossier de données</b>
      <p style="font-size:14px;margin:6px 0">${!st.supported ? "Cet appareil ne permet pas de choisir un dossier : les données restent dans l'appli. Faites des sauvegardes." :
        !st.handle ? "Aucun dossier choisi : les données sont uniquement dans l'appli." :
        ok ? `✓ Enregistrement dans <b>${where}</b>${st.lastSync ? " · dernière écriture " + new Date(st.lastSync).toLocaleTimeString("fr-FR") : ""}` :
        "Accès au dossier à réautoriser (Android le redemande parfois au démarrage)."}</p>
      ${st.hold ? `<p style="font-size:13px;color:#ffb020">⏸ Écriture suspendue : le dossier contient des données plus anciennes que l'appli n'a pas rechargées. Touchez « Recharger depuis le dossier ».</p>` : ""}
      ${st.lastErr ? `<p style="font-size:13px;color:#ff8a8f">Dernière erreur : ${st.lastErr}</p>` : ""}
      <div class="bfrow" style="display:flex;flex-wrap:wrap;gap:6px"></div>
      <p style="font-size:12px;opacity:.7;margin:6px 0 0">Copie de sécurité permanente dans l'appli. Le dossier contient un fichier par séance ou évaluation, lisible et copiable.</p>`;
    const row = c.querySelector(".bfrow"); const add = (l, fn, p) => { const t = document.createElement("span"); t.innerHTML = btn(l, p); const b = t.firstChild; b.onclick = () => fn().then(renderCards).catch(e => { if (e.name !== "AbortError") { st.lastErr = e.message; renderCards(); } }); row.appendChild(b); };
    if (st.supported) {
      if (!st.handle) add("Choisir le dossier", pick, true);
      else if (!ok) add("Autoriser l'accès", grant, true);
      else { add("Enregistrer maintenant", async () => { written.clear(); await flushFs(); }); add("Recharger depuis le dossier", async () => { if (!confirm("Remplacer les données de l'appli par celles du dossier ?")) return; await loadFromFolder(); location.reload(); }); }
      if (st.handle) add("Changer de dossier", pick);
    }
  }

  /* ---------- démarrage ---------- */
  function to(p, ms, label) { return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("délai dépassé : " + label)), ms))]); }
  function step(s) { try { window.__step && window.__step(s); } catch (e) {} }
  async function boot(app, cfg) {
    APP = app; CFG = cfg || {}; st.hold = true;
    const safe = /[?&]safe=1/.test(location.search);
    try {
      step("idb");
      idb = await to(openDB(), 4000, "ouverture de la base");
      step("lecture");
      let rows = await to(loadAppKeys(), 4000, "lecture de la base");
      if (!rows.length) {                                    // migration depuis localStorage
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (CFG.lsMatch && CFG.lsMatch(k)) rows.push([k, localStorage.getItem(k)]); }
        if (rows.length) { await req(KV, "readwrite", s => rows.forEach(([k, v]) => s.put(v, APP + ":" + k))); }
      }
      rows.forEach(([k, v]) => mem.set(k, v));
      st.emptyAtBoot = !rows.length; st.hold = st.emptyAtBoot;
      try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}
      step("dossier");
      const h = safe ? null : await to(req(HS, "readonly", s => s.get("root")), 3000, "dossier mémorisé").catch(() => null);
      if (h && h.handle) { st.handle = h.handle; st.sub = h.sub || null; try { st.perm = await to(queryPerm(st.handle, false), 3000, "autorisation du dossier"); } catch (e) { st.perm = "prompt"; st.lastErr = e.message; } }
      if (safe) st.supported = false;
      step("ok");
    } catch (e) {
      step("secours (" + e.message + ")"); st.rescue = e.message;
      if (idb && !/délai/.test(e.message)) {} else idb = null;                                            // IndexedDB indisponible : repli sur localStorage
      console.warn("bfstore : repli localStorage", e);
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (!CFG.lsMatch || CFG.lsMatch(k)) mem.set(k, localStorage.getItem(k)); }
      BFStore.setItem = (k, v) => { mem.set(k, String(v)); try { localStorage.setItem(k, v); } catch (e2) { throw e2; } };
      BFStore.flush = async () => true; // localStorage writes are synchronous in this fallback
      setTimeout(() => { try { window.bfDiagShow && window.bfDiagShow("⚠ Mode secours : la base de l'appli ne répond pas (" + e.message + "). Les données enregistrées ne sont pas affichées et rien n'est écrit dedans."); } catch (_) {} }, 1500);
    }
    if (window.__bootLate) return; window.BFStore = BFStore;
    addEventListener("visibilitychange", () => { if (document.hidden) { BFStore.flush().catch(e => { st.lastErr = e.message || String(e); console.warn("Sauvegarde avant arrière-plan", e); }); } });
    addEventListener("pagehide", () => { flushIdb(); });
    setTimeout(async () => {
      if (!st.supported) return;
      if (!st.handle) { if (!sessionStorage.getItem("bf.later")) askFolder(); }
      else if (st.perm === "granted") { await afterGrant(); }
      else showBar();
    }, 600);
  }

  window.BF = {
    version: "12", boot, renderCard, pick, grant,
    flush: async () => {
      const idbOk = await flushIdb();
      const folderOk = st.perm === "granted" ? await flushFsNow() : true;
      return { idb: idbOk, folder: folderOk, ok: idbOk && folderOk };
    },
    ok: () => st.perm === "granted" && !st.lastErr, status: () => ({ ...st, handle: !!st.handle }), loadFromFolder
  };
})();
