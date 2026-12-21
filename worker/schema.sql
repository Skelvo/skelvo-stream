-- Base D1 du serveur Skelvo Stream (api.skelvo.fr).
-- Aucun jeton n'est stocké en clair : access/refresh Twitch et clés d'overlay
-- sont chiffrés (AES-GCM, clé ENC_KEY dans les secrets Cloudflare). Les
-- identifiants de session et les clés d'overlay sont retrouvés par empreinte
-- SHA-256 : une fuite de la base ne donne ni session ni clé utilisable.

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,          -- valeur aléatoire 256 bits, à usage unique
  ret TEXT NOT NULL,               -- page de retour (chemin autorisé uniquement)
  created INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  user_id TEXT PRIMARY KEY,        -- identifiant Twitch du streamer
  login TEXT NOT NULL,
  access_enc TEXT NOT NULL,
  refresh_enc TEXT NOT NULL,
  scopes TEXT NOT NULL,
  expires INTEGER NOT NULL,        -- expiration du jeton d'accès (ms)
  validated INTEGER NOT NULL,      -- dernière validation /oauth2/validate (ms)
  status TEXT NOT NULL DEFAULT 'ok'  -- ok | revoked
);

CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS overlay_keys (
  id TEXT PRIMARY KEY,             -- identifiant public (liste, révocation)
  key_hash TEXT NOT NULL UNIQUE,
  key_enc TEXT NOT NULL,           -- pour pouvoir réafficher le lien du même outil
  user_id TEXT NOT NULL,
  tool TEXT NOT NULL,              -- alertes | derniers | sons | voix
  created INTEGER NOT NULL,
  last_used INTEGER
);
CREATE INDEX IF NOT EXISTS keys_user ON overlay_keys(user_id);

CREATE TABLE IF NOT EXISTS eventsub (
  sub_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS eventsub_user ON eventsub(user_id);

CREATE TABLE IF NOT EXISTS seen_messages (
  id TEXT PRIMARY KEY,             -- Twitch-Eventsub-Message-Id (anti-rejeu)
  at INTEGER NOT NULL
);
