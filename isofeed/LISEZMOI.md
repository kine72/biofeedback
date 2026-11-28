# Isofeed : biofeedback isométrique pour Tindeq Progressor

Une appli web installable sur la tablette Android. Elle se connecte au Progressor en Bluetooth (BLE), avec le même protocole que l'appli officielle : service `7e4e1701-…`, données en kg, environ 80 Hz.

## Mise en ligne (même méthode que Myofeed)
1. Sur un PC, va sur https://app.netlify.com/drop.
2. Glisse **le dossier `isofeed`** dézippé dans la page. Tu obtiens une adresse en `https://…netlify.app`.
3. Sur la tablette, ouvre cette adresse dans **Chrome**, puis menu ⋮ › **Ajouter à l'écran d'accueil**.

Le Bluetooth ne fonctionne pas si on ouvre le fichier `index.html` directement sur la tablette : il faut passer par l'adresse https.

## Dossier de données
Au premier lancement, l'appli demande où ranger ses données : choisis ou crée un dossier **Biofeedback**, par exemple dans Documents. Isofeed et Myofeed partagent ce dossier, chacune dans son sous-dossier. Android redemande parfois l'autorisation au démarrage : touche alors la bannière « 📁 Toucher ici pour autoriser… ». L'état du dossier s'affiche dans ⚙ Réglages › Dossier de données. Une copie reste toujours dans l'appli.

Adresse : https://kine72.github.io/biofeedback/

## Au démarrage
L'écran d'accueil propose : **Connecter le Tindeq**, **Reconnecter Progressor_…** (sans repasser par la liste, quand Chrome a mémorisé le capteur), **Mode démo**, ou continuer sans capteur. Si un code d'accès est défini, il est demandé avant.

## Partage du capteur entre deux tablettes
Le Progressor n'accepte qu'une tablette à la fois. Isofeed le **libère tout seul** :
- 5 s après que l'appli passe en arrière-plan (60 s si une séance ou une prise est en cours) ;
- à la fermeture de l'appli ;
- après 5 min sans activité (réglable).

Une bannière « Capteur libéré » propose alors **↻ Reconnecter**.

## Coupure Bluetooth
La séance se met en pause et l'appli tente de se reconnecter seule, jusqu'à 8 fois, en gardant la tare. Une fois reconnectée, **▶ Reprendre** relance la répétition coupée depuis le début. Une prise d'évaluation coupée est abandonnée et doit être refaite. Chaque répétition et chaque prise est enregistrée dès qu'elle se termine, et le bilan indique le nombre de coupures.

## Connexion
- Allume le Progressor (appui sur le bouton). **Pas besoin de l'appairer dans Android**, contrairement au muscleBAN.
- **Ferme l'appli Tindeq officielle** : un capteur BLE n'accepte qu'une connexion à la fois.
- Dans Isofeed, touche **Connecter** puis choisis « Progressor_… » dans la liste.
- Si tu as renommé le Progressor dans l'appli Tindeq : ⚙ Réglages › « Lister tous les appareils Bluetooth ».

## Déroulé d'une séance
1. Patient (👤), zone, côté.
2. Choix d'un protocole. Les protocoles **de base** sont verrouillés 🔒. Les réglages modifiés ne valent que pour la séance (champs surlignés en orange). « Enregistrer comme protocole perso » crée une copie que tu peux modifier.
3. **CMV de départ** : 1 essai par défaut, ou 3 avec le meilleur gardé. Le bouton « + Essai » reste disponible à tout moment.
4. **Exercice** : le seuil est un % de la CMV de départ.
   - **Feedback seuil** (par défaut) : courbe verte au-dessus du seuil, rouge en dessous. Le mode **zone ± tolérance** est réservé au contrôle moteur.
   - **Seuil réglable en direct** : boutons −5 / +5, ou toucher le graphique à la hauteur voulue. L'échelle se recale toute seule sur les contractions du patient.
   - **CMV de contrôle** (en option, après chaque série ou toutes les N répétitions). Si la CMV baisse au-delà du seuil d'alerte (15 % par défaut), l'appli propose de continuer, d'alléger de 10 % ou d'arrêter l'exercice. Si elle monte (10 % par défaut), l'appli propose de la prendre comme nouvelle référence.
   - Affichage au choix : courbe, jauge, ballon, rivière, mur de briques ou jardin.
5. **CMV de fin**, puis le **bilan** : comparaison départ/fin (pic, RFD, temps au pic), évolution de la CMV au fil des contrôles, seuils utilisés, EVA. Si la CMV de fin dépasse celle de départ, un bouton permet de la garder comme référence pour la séance suivante.

Si tu décoches la CMV pré, la référence est la dernière CMV enregistrée pour cette zone et ce côté.

## Évaluation (onglet « Évaluation »)
1. Renseigne la zone, la position, le bras de levier si tu veux le couple en Nm, et le côté atteint. Le poids du patient (bouton 👤) sert à calculer la force relative.
2. Patient relâché, appuie sur **Tare**, puis **Démarrer la prise**. La courbe force-temps s'affiche en direct, et c'est toi qui arrêtes la prise. Les prises précédentes restent superposées en fond. La tare est bloquée pendant une prise.
3. Fais autant de prises que tu veux, à gauche puis à droite. Une prise ratée peut être exclue sans être supprimée.
4. **Enregistrer et voir le rapport** :
   - pour chaque côté : meilleure prise, moyenne des pics, CV, force relative (N/kg et % du poids corporel), couple et couple relatif, RFD 0-100 ms, 0-200 ms et 20-80 %, temps au pic ;
   - le LSI côté atteint / côté sain ;
   - les courbes superposées et des indices de forme (montée, cassures, stabilité du plateau, chute en fin de maintien).
5. **📤 Envoyer le PDF** ouvre le menu de partage d'Android : choisis Gmail, et le PDF arrive en pièce jointe. **⬇ PDF** télécharge simplement le fichier.

Une évaluation en cours est gardée automatiquement, même si tu changes d'onglet.

## Jeux
Ballon, Rivière, Cibles, Mur de briques, Jardin, Réflexe (temps de réaction et RFD, avec détection des faux départs), Battre son record. Les meilleurs scores sont gardés pour chaque patient.

## Si ça ne marche pas
⚙ Réglages › active « Journal détaillé », refais la connexion, puis **Copier le journal** et envoie-le-moi.
- **Force négative** : coche « Inverser le signe ».
- **Rien dans la liste de connexion** : Bluetooth et localisation activés sur la tablette, appli Tindeq fermée, Progressor allumé.

## Sécurité et données
- Tout reste sur la tablette, **en Newtons par défaut** (passage en kg dans ⚙ Réglages).
- **Code d'accès** (⚙ Réglages › Sécurité) : demandé à l'ouverture et quand l'appli est restée plus de 5 min en arrière-plan. Il bloque un accès rapide, mais les données ne sont pas chiffrées, d'où l'intérêt de saisir les patients par leurs initiales.
- **Sauvegarde** : un rappel apparaît si la dernière date de plus de 7 jours. Le bouton ouvre le partage Android (Drive, Gmail…).
- Les réglages de la dernière séance (protocole, seuil final, zone, côté) sont repris automatiquement pour chaque patient.
- La consigne standard d'évaluation se règle dans ⚙ Réglages et figure dans le rapport.
