#!/usr/bin/env python3
"""Bascule la version d'essai (racine du dépôt) vers la version « séance » figée (dossier seance/).
À lancer UNIQUEMENT quand Vincent a validé la version d'essai au cabinet.
- copie isofeed/ myofeed/ chronos/ reaction/ shared/ index.html dans seance/
- caches des service workers préfixés « seance- » (la version d'essai ne les efface jamais)
- manifestes : nom « … (séance) » ; la version d'essai garde son nom avec « essai »
- écrit seance/VERSION.txt (date + commit)
Les données (patients, séances, réglages) sont communes aux deux versions : même adresse kine72.github.io.
Usage : python3 tools/promote_seance.py "<commit>" """
import json, os, re, shutil, sys, datetime
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DST = os.path.join(ROOT, "seance")
APPS = ["isofeed", "myofeed", "chronos", "reaction"]
commit = sys.argv[1] if len(sys.argv) > 1 else "?"
if os.path.isdir(DST):
    shutil.rmtree(DST)
os.makedirs(DST)
for d in APPS + ["shared"]:
    shutil.copytree(os.path.join(ROOT, d), os.path.join(DST, d))
shutil.copy(os.path.join(ROOT, "index.html"), os.path.join(DST, "index.html"))
for a in APPS:
    sw = os.path.join(DST, a, "sw.js"); s = open(sw, encoding="utf-8").read()
    s, n1 = re.subn(r'const C="(%s-v\d+)"' % a, r'const C="seance-\1"', s)
    s, n2 = re.subn(r'const PREFIX="%s-"' % a, 'const PREFIX="seance-%s-"' % a, s)
    if n1 != 1:
        sys.exit("cache introuvable dans " + sw)
    if n2 == 0:  # service worker sans PREFIX : on n'efface rien d'autre que ses anciens caches séance
        pass
    open(sw, "w", encoding="utf-8").write(s)
    mf = os.path.join(DST, a, "manifest.json"); m = json.load(open(mf, encoding="utf-8"))
    m["name"] = re.sub(r"\s*\(essai\)$", "", m["name"]) + " (séance)"
    m["short_name"] = re.sub(r"\s*essai$", "", m["short_name"])
    json.dump(m, open(mf, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
idx = os.path.join(DST, "index.html"); s = open(idx, encoding="utf-8").read()
s = s.replace("<h1>BIOFEEDBACK</h1>", "<h1>BIOFEEDBACK</h1><p style=\"color:#22c55e;font-weight:700;margin:4px 0\">Version séance (validée au cabinet)</p>")
open(idx, "w", encoding="utf-8").write(s)
open(os.path.join(DST, "VERSION.txt"), "w", encoding="utf-8").write(
    "Version séance figée le %s, commit %s\n" % (datetime.date.today().strftime("%d/%m/%Y"), commit))
print("seance/ à jour :", commit)
