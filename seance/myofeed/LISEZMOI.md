# Myofeed : biofeedback EMG pour muscleBAN

Une appli web qui remplace physioplux GO. Elle s'installe sur une tablette Android et se connecte au muscleBAN en Bluetooth classique (SPP), comme l'appli d'origine.

## Prérequis
- Tablette Android avec **Chrome 138 ou plus récent** (Paramètres › Applications › Chrome pour voir la version).
- L'appli doit être servie en **HTTPS** : le Bluetooth est bloqué si on ouvre le fichier en local.

## Mise en ligne ou mise à jour
1. Va sur https://app.netlify.com/drop, ou, pour une mise à jour, sur ton site Netlify › onglet **Deploys**.
2. Glisse **le dossier `myofeed`** dézippé.
3. Sur la tablette, ouvre l'adresse dans Chrome, puis menu ⋮ › **Ajouter à l'écran d'accueil**.

Les données déjà enregistrées sur la tablette sont conservées.

## Si l'icône installée ne lance pas l'appli
C'était dû au fichier d'installation de la v2 (plein écran forcé, orientation verrouillée, icône SVG). C'est corrigé en v3. Après la mise à jour :
1. supprime l'ancienne icône Myofeed de l'écran d'accueil (appui long › Désinstaller ou Supprimer) ;
2. ouvre l'adresse dans Chrome et recharge la page deux fois ;
3. menu ⋮ › **Installer l'application** (ou Ajouter à l'écran d'accueil).

## Dossier de données
Au premier lancement, l'appli demande où ranger ses données : choisis ou crée un dossier **Biofeedback**, par exemple dans Documents. Isofeed et Myofeed partagent ce dossier, chacune dans son sous-dossier. Android redemande parfois l'autorisation au démarrage : touche alors la bannière « 📁 Toucher ici pour autoriser… ». L'état du dossier s'affiche dans ⚙ Réglages › Dossier de données. Une copie reste toujours dans l'appli.

Adresse : https://kine72.github.io/biofeedback/

## Démarrage
- Première fois : appaire le muscleBAN dans Android › Bluetooth (code PIN souvent **1234**).
- L'écran d'accueil propose **Connecter le muscleBAN**, **Reconnecter le dernier muscleBAN** (sans repasser par la liste, quand Chrome a mémorisé le capteur), **Mode démo** ou continuer sans capteur.
- Si un code d'accès est défini, il est demandé avant.

## Partage du capteur entre deux tablettes
Le muscleBAN n'accepte qu'une tablette à la fois. Myofeed le **libère tout seul** :
- 5 s après que l'appli passe en arrière-plan (60 s si une série, une partie ou un enregistrement est en cours) ;
- à la fermeture de l'appli ;
- après 5 min sans activité (réglable). Une contraction du patient compte comme une activité.

Une bannière propose alors **↻ Reconnecter**.

## Coupure Bluetooth
La série se met en pause et l'appli tente de se reconnecter seule, jusqu'à 8 fois. Une fois reconnectée, **▶ Reprendre** relance la répétition coupée depuis le début. Chaque répétition est enregistrée dès qu'elle se termine : si l'appli se ferme en pleine série, celle-ci est récupérée dans le bilan au redémarrage.

## Calibration (CMV)
4 s de repos, puis **1 contraction maximale** (par défaut) ou 3 avec la meilleure gardée, au choix sur l'écran de calibration. La calibration est mémorisée pour chaque patient.

## Feedback
- **Seuil** (par défaut) : vert au-dessus, rouge en dessous, sur la jauge comme sur la courbe.
- **Zone** (contrôle moteur) ou **Rester sous** (relâchement), au choix.
- **Seuil réglable en direct** : boutons −5 / +5 en bas à gauche, ou toucher la jauge ou la courbe à la hauteur voulue. L'échelle se recale toute seule sur les contractions du patient.

## Séries
- Préréglages (Rio 5 × 45 s / 90 s à 70 %, isométrique, repeaters 7/3, endurance, contrôle). Ce sont des points de départ : les modifier ne change pas le préréglage.
- Plusieurs séries possibles, avec un repos entre les séries.
- Affichage : anneau, **mur de briques** ou **jardin**.
- **CMV de contrôle** (option : après chaque série, ou toutes les N répétitions) :
  - si l'activation maximale baisse au-delà du seuil d'alerte (15 % par défaut), l'appli propose de continuer, d'alléger de 10 % ou d'arrêter ;
  - si elle monte (10 % par défaut), elle propose de la prendre comme nouvelle référence.
- **CMV de fin** comparée à celle de départ. Si elle est nettement plus haute, l'appli propose de la garder comme référence.
- Les réglages de la dernière série sont repris automatiquement pour chaque patient.

## Jeux (onglet 🎮)
- **Ballon** : rester dans la cible et attraper les étoiles.
- **Mur de briques** et **Jardin** : récompensent le temps passé au-dessus du seuil.
- **Cibles** : atteindre un niveau tiré au hasard et le tenir 1 s (dosage).
- **Réflexe** : contracter dès que l'écran passe au vert, avec le temps de réaction EMG et la détection des faux départs.
- **Battre son record** : 3 contractions maximales contre le record du patient.
- **Bougie zen** (relâchement) : la flamme grandit tant que l'activation reste sous 15, 10 ou 6 % selon la difficulté.
- **Bascule A/B** (2 capteurs) : activer le muscle désigné en gardant l'autre au repos, puis inverser.

Les meilleurs scores sont gardés pour chaque patient, et chaque partie apparaît dans le bilan.

## Sécurité et données
- **Code d'accès** (⚙ Réglages) : demandé à l'ouverture et après 5 min en arrière-plan. Il bloque un accès rapide, mais les données ne sont pas chiffrées : saisis les patients par leurs initiales.
- **Sauvegarde** : rappel au-delà de 7 jours. ⚙ › Sauvegarder ouvre le partage Android (Drive, Gmail…), et ⚙ › Restaurer recharge une sauvegarde.
- Le bilan s'imprime en PDF et s'exporte en CSV.

## Si ça ne marche pas
⚙ Réglages › active « Journal détaillé », refais la connexion, puis **Copier le journal** et envoie-le.
- **Connecté mais aucune donnée** : passe la fréquence à **5 Hz**, la valeur utilisée par l'appli d'origine.
- **La liste de connexion est vide** : vérifie l'appairage Android, la version de Chrome, et que l'autre tablette n'est pas connectée.
