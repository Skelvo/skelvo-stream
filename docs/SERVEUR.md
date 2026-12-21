# Serveur Skelvo Stream (api.skelvo.fr)

Code : `worker/` (Cloudflare Workers + base D1 + Durable Objects).

## Pourquoi un serveur

Sans serveur, OBS ne peut recevoir la connexion Twitch que par le lien de
l'overlay : le jeton du streamer se retrouvait donc dans l'URL et dans le
navigateur. Avec le serveur :

- le jeton Twitch est chiffré côté serveur, jamais envoyé au navigateur ;
- chaque overlay reçoit une **clé limitée** (recevoir les follows et points de
  chaîne de sa chaîne, rien d'autre), **révocable** et **régénérable** ;
- la clé est placée après le `#` du lien OBS (jamais envoyée aux serveurs web,
  donc absente des journaux) puis passée dans l'en-tête du WebSocket ;
- connexion Twitch par le flux « Authorization Code » ; le secret client
  reste dans les secrets Cloudflare ; state aléatoire, à usage unique, 10 min ;
- jetons validés toutes les heures (exigence Twitch), rafraîchis, révoqués à la
  déconnexion ; si le streamer retire l'accès sur Twitch, les overlays sont
  prévenus et coupés ;
- webhooks EventSub signés (HMAC) avec protection contre le rejeu.

Tests : `cd worker && npm install && npm test` (30 vérifications avec un faux
Twitch) puis `node test/site-e2e.mjs` (12 vérifications dans un navigateur).

## Coûts

Offre gratuite Cloudflare : 100 000 requêtes par jour pour le Worker, base D1
(5 millions de lectures par jour), Durable Objects (offre gratuite SQLite).
Un overlay connecté consomme très peu (une connexion WebSocket en veille, un
message par follow ou récompense). **0 € tant qu'on reste dans ces limites**,
soit plusieurs milliers de streamers. Au-delà : offre Workers Paid à 5 $/mois.

## Confidentialité

Le serveur garde, pour chaque streamer connecté : identifiant et pseudo Twitch,
jetons Twitch chiffrés, liste des permissions, empreintes des sessions et des
clés d'overlay. Rien d'autre (pas d'adresse e-mail, pas de messages du tchat,
pas de statistiques). Hébergeur : Cloudflare, Inc. (données possiblement
traitées hors UE). Suppression : bouton « Se déconnecter ».

## Mise en route (à faire une fois)

1. **Compte Cloudflare** (gratuit) sur dash.cloudflare.com.
2. **Ajouter skelvo.fr à Cloudflare** (« Add a site », offre Free) et remplacer
   les serveurs DNS chez le registrar du domaine par ceux de Cloudflare. Les
   enregistrements GitHub Pages sont recopiés automatiquement. Ça permet aussi
   d'ajouter les en-têtes de sécurité au site (voir plus bas).
3. **Nouvelle application Twitch** sur dev.twitch.tv/console/apps, type
   **Confidentiel**, URL de redirection
   `https://api.skelvo.fr/auth/twitch/callback`. Garder le *Client ID* et
   générer un *Client Secret* (ne jamais l'envoyer par message : il se colle
   seulement dans Cloudflare à l'étape 5).
4. Créer la base : `npx wrangler d1 create skelvo-stream`, reporter son id dans
   `wrangler.toml`, puis `npx wrangler d1 execute skelvo-stream --remote --file schema.sql`.
5. Secrets :
   `npx wrangler secret put TWITCH_CLIENT_SECRET` (le secret Twitch),
   `npx wrangler secret put EVENTSUB_SECRET` (30 caractères aléatoires),
   `npx wrangler secret put ENC_KEY` (`openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`).
6. `TWITCH_CLIENT_ID` dans `wrangler.toml`, puis `npx wrangler deploy`.
7. Route : Workers → skelvo-stream-api → Domaines → `api.skelvo.fr`.

## En-têtes de sécurité du site (une fois skelvo.fr sur Cloudflare)

Règles « Transform Rules → Modify Response Header » sur skelvo.fr :

- `Strict-Transport-Security: max-age=31536000`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(self), microphone=(self), geolocation=()`
- `Content-Security-Policy-Report-Only:` (d'abord en observation) —
  `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob: https:; media-src 'self' https: blob:; connect-src 'self' https://api.skelvo.fr wss://api.skelvo.fr wss://irc-ws.chat.twitch.tv https://api.twitch.tv https://id.twitch.tv https://7tv.io https://api.betterttv.net https://api.frankerfacez.com https://ws.audioscrobbler.com wss://astro.streamelements.com https://0.peerjs.com wss://0.peerjs.com; frame-ancestors 'self'`

`frame-ancestors 'self'` interdit l'intégration des pages dans un autre site
sans gêner les aperçus internes ni OBS (OBS n'utilise pas d'iframe).
Passer en `Content-Security-Policy` (bloquant) après une semaine sans alerte.
