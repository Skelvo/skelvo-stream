# Audit de sécurité — Skelvo Stream

Audit du code complet du dépôt (pages, overlays, `assets/*.js`), décembre 2026.
On distingue les **vulnérabilités confirmées** des **risques potentiels** et des
points **vérifiés sans problème**.

## Vulnérabilités / faiblesses confirmées

| # | Point | Gravité | État |
|---|-------|---------|------|
| 1 | Le jeton Twitch de l'utilisateur est ajouté aux liens OBS (`?tk=`) | Élevée | Corrigé par le serveur (voir `worker/`) : les liens contiennent une clé d'overlay limitée et révocable |
| 2 | Le jeton Twitch est gardé dans `localStorage` (`sk-twitch`) | Moyenne | Corrigé par le serveur : le navigateur ne voit plus jamais le jeton |
| 3 | Flux OAuth « implicite » (jeton renvoyé dans l'adresse) | Moyenne | Remplacé par le flux « Authorization Code » côté serveur |
| 4 | Valeur `state` OAuth générée avec `Math.random()` | Faible | Corrigé (`crypto.getRandomValues`), puis générée côté serveur |
| 5 | Pas de validation périodique des jetons (exigence Twitch : toutes les heures) | Moyenne (conformité) | Corrigé par le serveur |
| 6 | Clé JWT StreamElements dans le lien OBS (`?se=`), donne accès à tout le compte StreamElements | Élevée | Plus gardée dans le navigateur depuis la v2.9 ; voir « StreamElements » ci-dessous |
| 7 | Zoom du navigateur bloqué (accessibilité) | Faible | Corrigé : zoom autorisé partout |
| 8 | Aucun en-tête HTTP de sécurité (GitHub Pages ne permet pas d'en ajouter) | Moyenne | À faire avec Cloudflare devant skelvo.fr (voir `docs/SERVEUR.md`) |

## Risques potentiels (renforcés par précaution)

- **Messages entre fenêtres (`postMessage`)** : toutes les réceptions vérifiaient
  déjà l'origine. Elles vérifient maintenant aussi la fenêtre émettrice (un
  overlay n'écoute que son éditeur, un éditeur que son aperçu).
- **Pochette Last.fm** insérée dans une URL CSS : désormais filtrée par
  `SKO.safeImage` (https uniquement, sans guillemets ni parenthèses).
- **Google Fonts** : les polices sont chargées depuis Google (l'adresse IP du
  visiteur est transmise à Google). À déclarer dans la politique de
  confidentialité ; auto-hébergement possible plus tard.
- **PeerJS** (sous-titres) : la signalisation passe par le serveur public
  0.peerjs.com ; le texte des sous-titres circule ensuite en direct (WebRTC)
  entre la page micro et OBS. Le code de salle est aléatoire (crypto) et privé.

## Vérifié sans problème

- **Messages du tchat Twitch** : affichés uniquement avec `textContent` /
  `createTextNode` et des images d'emotes (`renderText` dans `twitch.js`).
- **`innerHTML`** : 9 utilisations, toutes avec du contenu constant écrit par
  nous (SVG, gabarits) ou échappé (`esc()` pour l'étiquette du cadre). Les
  traductions (`lang-en.js`) sont écrites par nous.
- **Paramètres d'URL** : couleurs validées (`/^[0-9a-f]{6}$/`), choix limités à
  des listes (`/^(pop|slide|…)$/`), nombres bornés (`SKO.num`), police perso
  limitée à `[\w -]{2,40}`, images via `SKO.safeImage` (https ou petite image
  intégrée PNG/JPEG/GIF/WebP/SVG), vidéos `https://….mp4|webm`.
- **Fichiers importés** (atelier, cadre, transitions) : lus en local
  (`FileReader`), dessinés sur un canvas, jamais envoyés.
- **Secrets** : aucun secret dans le code public. L'identifiant client Twitch et
  la clé de lecture Last.fm sont publics par nature.
- **Dépendances** : une seule bibliothèque, PeerJS 1.5.4, copiée dans le dépôt.

## Tests automatiques

`node tools/tests/regress.js` : toutes les pages (FR/EN, 3 tailles d'écran) et
tous les overlays, avec des tentatives d'injection dans chaque texte réglable
(`<img onerror>`, `</style><script>`, `javascript:`…). Résultat : aucune
injection exécutée, aucune erreur JavaScript, aucun débordement.

## StreamElements

StreamElements ne propose pas de jeton limité pour un usage public : la clé JWT
donne accès à tout le compte. Le serveur ne la garde pas non plus. Elle reste
une option **bêta**, ajoutée seulement au lien de l'overlay qui en a besoin,
jamais enregistrée, avec un avertissement clair.
