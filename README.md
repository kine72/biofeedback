# Biofeedback — BP PHYSIO

Applis web installables (Chrome Android) pour le cabinet :
- `isofeed/` : Tindeq Progressor (biofeedback isométrique, évaluation, jeux)
- `myofeed/` : EMG muscleBAN PLUX (biofeedback, séries, AMI flash/maintenu, jeux)
- `reaction/` : stimuli aléatoires pour le travail de réaction (couleurs, chiffres, flèches, lettres, sons), sans capteur

Les données patients restent sur l'appareil, jamais dans ce dépôt.
Mise en ligne : Settings › Pages › Deploy from a branch › `main` / `(root)`.
Adresses : `https://kine72.github.io/biofeedback/isofeed/` et `.../myofeed/`.

## Données
- Copie interne permanente dans l'appli (IndexedDB).
- Copie dans le dossier **Biofeedback** choisi sur l'appareil, avec un sous-dossier `isofeed/` et un sous-dossier `myofeed/` :
  - `isofeed/seances/AAAA-MM-JJ_<id>.json`, `isofeed/evaluations/…`, `isofeed/isofeed_v1.json` (patients, protocoles, réglages) ;
  - `myofeed/activites/…`, `myofeed/reglages.json` (calibrations, réglages, scores).
- Après une réinstallation ou un effacement de l'appli : rechoisir le dossier, puis « Recharger ».

Le module commun est `shared/bfstore.js`.
