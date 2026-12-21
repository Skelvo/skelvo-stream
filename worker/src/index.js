/* ==========================================================================
   Skelvo Stream — serveur (Cloudflare Worker), api.skelvo.fr

   Rôle : garder la connexion Twitch du streamer HORS du navigateur et HORS
   des liens OBS.
   - Connexion Twitch par le flux « Authorization Code » : le secret client
     reste dans les secrets Cloudflare, la valeur state est aléatoire (256 bits),
     à usage unique et expire en 10 minutes.
   - Jetons Twitch chiffrés (AES-GCM) en base, validés toutes les heures
     (exigence Twitch), rafraîchis si besoin, révoqués à la déconnexion.
   - Les événements (follows, points de chaîne) arrivent par EventSub
     (webhooks signés HMAC, anti-rejeu) et sont relayés aux overlays.
   - Chaque overlay reçoit une clé à lui : elle ne permet QUE de recevoir les
     événements de la chaîne, elle est révocable et régénérable. Elle est
     placée après le # du lien OBS (jamais envoyée à un serveur web) et passée
     au WebSocket dans l'en-tête Sec-WebSocket-Protocol (pas dans l'URL).
   - Session du site : cookie HttpOnly, Secure, SameSite=Lax (skelvo.fr et
     api.skelvo.fr sont le même « site »). Requêtes qui modifient : origine
     vérifiée + en-tête X-Skelvo obligatoire (anti-CSRF).
   - Aucun jeton, clé ou code dans les journaux ni dans les messages d'erreur.
   ========================================================================== */

const SCOPES = ['moderator:read:followers', 'channel:read:redemptions'];
const TOOLS = ['alertes', 'derniers', 'sons', 'voix'];
const STATE_TTL = 10 * 60 * 1000;
const SESSION_TTL = 30 * 24 * 3600 * 1000;
const MAX_SOCKETS = 20;

/* ---------- petits outils ---------- */
const enc = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const random = (n = 32) => b64u(crypto.getRandomValues(new Uint8Array(n)));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function sha256(s){ return hex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
function timingSafeEq(a, b){ if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

async function aesKey(env){ return crypto.subtle.importKey('raw', unb64u(env.ENC_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']); }
async function seal(env, text){
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(text));
  return b64u(iv) + '.' + b64u(ct);
}
async function open(env, sealed){
  const [iv, ct] = sealed.split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv) }, await aesKey(env), unb64u(ct)));
}

const ID = env => env.TWITCH_ID_BASE || 'https://id.twitch.tv';
const HELIX = env => env.TWITCH_API_BASE || 'https://api.twitch.tv/helix';

function json(data, status = 200, headers = {}){
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
}
function redirect(url, headers = {}){ return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...headers } }); }
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'"
};
function withHeaders(resp, extra){
  if (resp.status === 101) return resp; // WebSocket : on ne touche pas
  const r = new Response(resp.body, resp);
  for (const [k, v] of Object.entries({ ...SEC_HEADERS, ...extra })) r.headers.set(k, v);
  return r;
}
function cors(req, env){
  const o = req.headers.get('Origin');
  const allowed = String(env.SITE_ORIGINS || 'https://skelvo.fr').split(',').map(s => s.trim());
  return o && allowed.includes(o) ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Credentials': 'true', 'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'Content-Type, X-Skelvo', 'Access-Control-Allow-Methods': 'GET, POST, DELETE' } : {};
}
function originOk(req, env){
  const o = req.headers.get('Origin');
  return !!o && String(env.SITE_ORIGINS || 'https://skelvo.fr').split(',').map(s => s.trim()).includes(o) && req.headers.get('X-Skelvo') === '1';
}
function safeReturn(env, ret){
  // retour uniquement vers une page connexion du site (prod ou bêta)
  const paths = String(env.RETURN_PATHS || '/skelvo-stream/connexion/,/stream-beta/connexion/').split(',').map(s => s.trim());
  return paths.includes(ret) ? ret : paths[0];
}
function cookie(name, value, maxAgeSec){
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}
function readCookie(req, name){
  const m = (req.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : null;
}

/* ---------- Twitch ---------- */
async function twitchToken(env, params){
  const r = await fetch(ID(env) + '/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.TWITCH_CLIENT_ID, client_secret: env.TWITCH_CLIENT_SECRET, ...params }) });
  if (!r.ok) throw new Error('token ' + r.status);
  return r.json();
}
async function validateToken(env, token){
  const r = await fetch(ID(env) + '/oauth2/validate', { headers: { Authorization: 'OAuth ' + token } });
  if (r.status === 401) return null;
  if (!r.ok) throw new Error('validate ' + r.status);
  return r.json();
}
async function revokeToken(env, token){
  try { await fetch(ID(env) + '/oauth2/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.TWITCH_CLIENT_ID, token }) }); } catch (e) {}
}
let appTok = null;
async function appToken(env){
  if (appTok && appTok.until > Date.now() + 60000) return appTok.token;
  const t = await twitchToken(env, { grant_type: 'client_credentials' });
  appTok = { token: t.access_token, until: Date.now() + t.expires_in * 1000 };
  return appTok.token;
}
async function helix(env, method, path, body){
  const r = await fetch(HELIX(env) + path, { method, headers: { 'Client-Id': env.TWITCH_CLIENT_ID, Authorization: 'Bearer ' + await appToken(env), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return r;
}
async function subscribeAll(env, userId){
  const callback = env.API_ORIGIN + '/eventsub';
  const subs = [
    { type: 'channel.follow', version: '2', condition: { broadcaster_user_id: userId, moderator_user_id: userId } },
    { type: 'channel.channel_points_custom_reward_redemption.add', version: '1', condition: { broadcaster_user_id: userId } }
  ];
  for (const s of subs){
    const r = await helix(env, 'POST', '/eventsub/subscriptions', { ...s, transport: { method: 'webhook', callback, secret: env.EVENTSUB_SECRET } });
    if (r.ok){ const d = await r.json(); const id = d.data && d.data[0] && d.data[0].id; if (id) await env.DB.prepare('INSERT OR REPLACE INTO eventsub (sub_id, user_id, type) VALUES (?, ?, ?)').bind(id, userId, s.type).run(); }
    // 409 = déjà abonné : rien à faire
  }
}
async function unsubscribeAll(env, userId){
  const { results } = await env.DB.prepare('SELECT sub_id FROM eventsub WHERE user_id = ?').bind(userId).all();
  for (const r of results) { try { await helix(env, 'DELETE', '/eventsub/subscriptions?id=' + encodeURIComponent(r.sub_id)); } catch (e) {} }
  await env.DB.prepare('DELETE FROM eventsub WHERE user_id = ?').bind(userId).run();
}

async function hub(env, userId){ return env.HUB.get(env.HUB.idFromName(userId)); }
async function broadcast(env, userId, event){
  const stub = await hub(env, userId);
  await stub.fetch('https://hub/broadcast', { method: 'POST', body: JSON.stringify(event) });
}

/* ---------- session ---------- */
async function currentUser(req, env){
  const sid = readCookie(req, 'sk_sess');
  if (!sid || !/^[\w-]{20,80}$/.test(sid)) return null;
  const row = await env.DB.prepare('SELECT s.user_id, s.expires, a.login, a.scopes, a.status, a.expires AS tok_exp FROM sessions s JOIN accounts a ON a.user_id = s.user_id WHERE s.id_hash = ?').bind(await sha256(sid)).first();
  if (!row || row.expires < Date.now()) return null;
  return row;
}

async function disconnect(env, userId, revoke){
  const acc = await env.DB.prepare('SELECT access_enc, refresh_enc FROM accounts WHERE user_id = ?').bind(userId).first();
  if (acc && revoke){
    try { await revokeToken(env, await open(env, acc.access_enc)); } catch (e) {}
    try { await revokeToken(env, await open(env, acc.refresh_enc)); } catch (e) {}
  }
  await unsubscribeAll(env, userId);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM overlay_keys WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM accounts WHERE user_id = ?').bind(userId)
  ]);
  try { await broadcast(env, userId, { type: 'auth', state: 'revoked' }); } catch (e) {}
}

/* ---------- routes ---------- */
async function route(req, env, ctx){
  const url = new URL(req.url);
  const p = url.pathname;

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req, env) });

  // 1) Début de connexion : on redirige vers Twitch
  if (p === '/auth/twitch/start' && req.method === 'GET'){
    const state = random(32);
    const ret = safeReturn(env, url.searchParams.get('ret') || '');
    await env.DB.prepare('INSERT INTO oauth_states (state, ret, created) VALUES (?, ?, ?)').bind(state, ret, Date.now()).run();
    const q = new URLSearchParams({ response_type: 'code', client_id: env.TWITCH_CLIENT_ID, redirect_uri: env.API_ORIGIN + '/auth/twitch/callback', scope: SCOPES.join(' '), state, force_verify: 'true' });
    return redirect(ID(env) + '/oauth2/authorize?' + q);
  }

  // 2) Retour de Twitch
  if (p === '/auth/twitch/callback' && req.method === 'GET'){
    const state = url.searchParams.get('state') || '';
    const row = /^[\w-]{20,80}$/.test(state) ? await env.DB.prepare('SELECT ret, created FROM oauth_states WHERE state = ?').bind(state).first() : null;
    if (row) await env.DB.prepare('DELETE FROM oauth_states WHERE state = ?').bind(state).run(); // usage unique
    const site = String(env.SITE_ORIGINS || 'https://skelvo.fr').split(',')[0].trim();
    const back = (row ? row.ret : safeReturn(env, '')) ;
    if (!row || Date.now() - row.created > STATE_TTL) return redirect(site + back + '?auth=state');
    if (url.searchParams.get('error')) return redirect(site + back + '?auth=cancel');
    const code = url.searchParams.get('code');
    if (!code) return redirect(site + back + '?auth=error');
    let tok, info;
    try {
      tok = await twitchToken(env, { code, grant_type: 'authorization_code', redirect_uri: env.API_ORIGIN + '/auth/twitch/callback' });
      info = await validateToken(env, tok.access_token);
    } catch (e) { return redirect(site + back + '?auth=error'); }
    // le jeton doit venir de NOTRE application et porter les permissions demandées
    if (!info || info.client_id !== env.TWITCH_CLIENT_ID || !SCOPES.every(s => (info.scopes || []).includes(s))) {
      if (tok && tok.access_token) await revokeToken(env, tok.access_token);
      return redirect(site + back + '?auth=scopes');
    }
    const now = Date.now();
    await env.DB.prepare('INSERT OR REPLACE INTO accounts (user_id, login, access_enc, refresh_enc, scopes, expires, validated, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(info.user_id, info.login, await seal(env, tok.access_token), await seal(env, tok.refresh_token), (info.scopes || []).join(' '), now + info.expires_in * 1000, now, 'ok').run();
    try { await subscribeAll(env, info.user_id); } catch (e) {}
    const sid = random(32);
    await env.DB.prepare('INSERT INTO sessions (id_hash, user_id, created, expires) VALUES (?, ?, ?, ?)').bind(await sha256(sid), info.user_id, now, now + SESSION_TTL).run();
    return redirect(site + back + '?auth=ok', { 'Set-Cookie': cookie('sk_sess', sid, SESSION_TTL / 1000) });
  }

  // 3) État de la connexion (pour la page Connexion et les éditeurs)
  if (p === '/me' && req.method === 'GET'){
    const u = await currentUser(req, env);
    return json(u ? { connected: u.status === 'ok', login: u.login, scopes: u.scopes.split(' '), status: u.status } : { connected: false }, 200, cors(req, env));
  }

  // 4) Déconnexion : révocation chez Twitch + suppression de tout
  if (p === '/logout' && req.method === 'POST'){
    if (!originOk(req, env)) return json({ error: 'origin' }, 403, cors(req, env));
    const u = await currentUser(req, env);
    if (u) await disconnect(env, u.user_id, true);
    return json({ ok: true }, 200, { ...cors(req, env), 'Set-Cookie': cookie('sk_sess', '', 0) });
  }

  // 5) Clés d'overlay : une par outil, réaffichable, régénérable
  let m;
  if ((m = p.match(/^\/keys\/([a-z]+)(\/rotate)?$/)) && (req.method === 'GET' || req.method === 'POST')){
    if (!originOk(req, env)) return json({ error: 'origin' }, 403, cors(req, env));
    const u = await currentUser(req, env);
    if (!u || u.status !== 'ok') return json({ error: 'auth' }, 401, cors(req, env));
    const tool = m[1];
    if (!TOOLS.includes(tool)) return json({ error: 'tool' }, 400, cors(req, env));
    const rotate = !!m[2] && req.method === 'POST';
    const existing = await env.DB.prepare('SELECT id, key_enc FROM overlay_keys WHERE user_id = ? AND tool = ?').bind(u.user_id, tool).first();
    if (existing && !rotate) return json({ key: await open(env, existing.key_enc), tool }, 200, cors(req, env));
    if (existing){
      await env.DB.prepare('DELETE FROM overlay_keys WHERE id = ?').bind(existing.id).run();
      // les overlays encore branchés avec l'ancienne clé sont coupés tout de suite
      try { const stub = await hub(env, u.user_id); await stub.fetch('https://hub/close?key=' + encodeURIComponent(existing.id), { method: 'POST' }); } catch (e) {}
    }
    const key = 'sk1_' + random(24);
    await env.DB.prepare('INSERT INTO overlay_keys (id, key_hash, key_enc, user_id, tool, created) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(random(9), await sha256(key), await seal(env, key), u.user_id, tool, Date.now()).run();
    return json({ key, tool }, 200, cors(req, env));
  }
  if (p === '/keys' && req.method === 'GET'){
    if (!originOk(req, env)) return json({ error: 'origin' }, 403, cors(req, env));
    const u = await currentUser(req, env);
    if (!u) return json({ error: 'auth' }, 401, cors(req, env));
    const { results } = await env.DB.prepare('SELECT tool, created, last_used FROM overlay_keys WHERE user_id = ?').bind(u.user_id).all();
    return json({ keys: results }, 200, cors(req, env));
  }
  if (p === '/keys' && req.method === 'DELETE'){
    if (!originOk(req, env)) return json({ error: 'origin' }, 403, cors(req, env));
    const u = await currentUser(req, env);
    if (!u) return json({ error: 'auth' }, 401, cors(req, env));
    await env.DB.prepare('DELETE FROM overlay_keys WHERE user_id = ?').bind(u.user_id).run();
    await broadcast(env, u.user_id, { type: 'auth', state: 'keys-revoked' });
    return json({ ok: true }, 200, cors(req, env));
  }

  // 6) Overlays : WebSocket d'événements. Clé dans Sec-WebSocket-Protocol.
  if (p === '/events'){
    if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'websocket' }, 426);
    const protos = (req.headers.get('Sec-WebSocket-Protocol') || '').split(',').map(s => s.trim());
    const key = (protos.find(s => s.startsWith('k.sk1_')) || '').slice(2);
    if (!protos.includes('skelvo.v1') || !/^sk1_[\w-]{32}$/.test(key)) return json({ error: 'key' }, 401);
    const row = await env.DB.prepare('SELECT k.id, k.user_id, a.status FROM overlay_keys k JOIN accounts a ON a.user_id = k.user_id WHERE k.key_hash = ?').bind(await sha256(key)).first();
    if (!row || row.status !== 'ok') return json({ error: 'key' }, 401);
    ctx.waitUntil(env.DB.prepare('UPDATE overlay_keys SET last_used = ? WHERE id = ?').bind(Date.now(), row.id).run());
    const stub = await hub(env, row.user_id);
    const fwd = new Request('https://hub/connect?key=' + encodeURIComponent(row.id), req);
    return stub.fetch(fwd);
  }

  // 7) EventSub (webhooks Twitch, signés)
  if (p === '/eventsub' && req.method === 'POST') return eventsub(req, env);

  if (p === '/' || p === '/health') return json({ ok: true, service: 'skelvo-stream-api' });
  return json({ error: 'not found' }, 404);
}

async function eventsub(req, env){
  const id = req.headers.get('Twitch-Eventsub-Message-Id') || '';
  const ts = req.headers.get('Twitch-Eventsub-Message-Timestamp') || '';
  const sig = req.headers.get('Twitch-Eventsub-Message-Signature') || '';
  const type = req.headers.get('Twitch-Eventsub-Message-Type') || '';
  const body = await req.text();
  const key = await crypto.subtle.importKey('raw', enc.encode(env.EVENTSUB_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = 'sha256=' + hex(await crypto.subtle.sign('HMAC', key, enc.encode(id + ts + body)));
  if (!timingSafeEq(expected, sig)) return new Response('bad signature', { status: 403 });
  if (Math.abs(Date.now() - Date.parse(ts)) > 10 * 60 * 1000) return new Response('too old', { status: 403 });
  const dup = await env.DB.prepare('INSERT OR IGNORE INTO seen_messages (id, at) VALUES (?, ?)').bind(id, Date.now()).run();
  if (dup.meta && dup.meta.changes === 0) return new Response(null, { status: 204 }); // rejeu
  let d; try { d = JSON.parse(body); } catch (e) { return new Response('bad json', { status: 400 }); }
  if (type === 'webhook_callback_verification') return new Response(d.challenge, { headers: { 'Content-Type': 'text/plain' } });
  const sub = d.subscription || {}, cond = sub.condition || {}, uid = cond.broadcaster_user_id;
  if (type === 'revocation'){
    await env.DB.prepare('DELETE FROM eventsub WHERE sub_id = ?').bind(sub.id).run();
    if (uid && /authorization_revoked|user_removed/.test(sub.status || '')){
      await env.DB.prepare("UPDATE accounts SET status = 'revoked' WHERE user_id = ?").bind(uid).run();
      await broadcast(env, uid, { type: 'auth', state: 'revoked' });
    }
    return new Response(null, { status: 204 });
  }
  if (type === 'notification' && uid){
    const ev = d.event || {};
    let out = null;
    if (sub.type === 'channel.follow') out = { type: 'follow', id: 'f:' + ev.user_id + ':' + (ev.followed_at || ''), name: ev.user_name, login: ev.user_login, text: '' };
    else if (sub.type === 'channel.channel_points_custom_reward_redemption.add') out = { type: 'reward', id: 'r:' + ev.id, rewardId: ev.reward && ev.reward.id, name: ev.user_name, login: ev.user_login, reward: ev.reward && ev.reward.title, cost: ev.reward && ev.reward.cost, text: ev.user_input || '' };
    if (out) await broadcast(env, uid, out);
  }
  return new Response(null, { status: 204 });
}

/* ---------- tâche horaire : validation des jetons (exigence Twitch) ---------- */
async function hourly(env){
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oauth_states WHERE created < ?').bind(now - STATE_TTL),
    env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(now),
    env.DB.prepare('DELETE FROM seen_messages WHERE at < ?').bind(now - 24 * 3600 * 1000)
  ]);
  const { results } = await env.DB.prepare("SELECT user_id, access_enc, refresh_enc FROM accounts WHERE status = 'ok'").all();
  for (const a of results){
    try {
      let access = await open(env, a.access_enc);
      let info = await validateToken(env, access);
      if (!info){
        // expiré : on rafraîchit ; si Twitch refuse, l'autorisation a été retirée
        let t;
        try { t = await twitchToken(env, { grant_type: 'refresh_token', refresh_token: await open(env, a.refresh_enc) }); } catch (e) { t = null; }
        if (!t){ await env.DB.prepare("UPDATE accounts SET status = 'revoked' WHERE user_id = ?").bind(a.user_id).run(); await unsubscribeAll(env, a.user_id); await broadcast(env, a.user_id, { type: 'auth', state: 'revoked' }); continue; }
        access = t.access_token; info = await validateToken(env, access);
        if (!info) continue;
        await env.DB.prepare('UPDATE accounts SET access_enc = ?, refresh_enc = ? WHERE user_id = ?').bind(await seal(env, t.access_token), await seal(env, t.refresh_token || await open(env, a.refresh_enc)), a.user_id).run();
      }
      if (info.client_id !== env.TWITCH_CLIENT_ID) continue;
      await env.DB.prepare('UPDATE accounts SET validated = ?, expires = ?, login = ? WHERE user_id = ?').bind(now, now + info.expires_in * 1000, info.login, a.user_id).run();
    } catch (e) { /* Twitch indisponible : on réessaiera dans une heure */ }
  }
}

/* ---------- Durable Object : les overlays connectés d'une chaîne ---------- */
export class ChannelHub {
  constructor(state){ this.state = state; this.state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); }
  async fetch(req){
    const url = new URL(req.url);
    if (url.pathname === '/broadcast'){
      const msg = await req.text();
      for (const ws of this.state.getWebSockets()) { try { ws.send(msg); } catch (e) {} }
      if (JSON.parse(msg).type === 'auth') for (const ws of this.state.getWebSockets()) { try { ws.close(4001, 'auth'); } catch (e) {} }
      return new Response('ok');
    }
    if (url.pathname === '/close'){
      for (const ws of this.state.getWebSockets(url.searchParams.get('key') || '')) { try { ws.send(JSON.stringify({ type: 'auth', state: 'key-rotated' })); ws.close(4001, 'key'); } catch (e) {} }
      return new Response('ok');
    }
    if (url.pathname === '/connect'){
      if (this.state.getWebSockets().length >= MAX_SOCKETS) return new Response('too many', { status: 429 });
      const pair = new WebSocketPair();
      this.state.acceptWebSocket(pair[1], [url.searchParams.get('key') || '']);
      pair[1].send(JSON.stringify({ type: 'hello' }));
      return new Response(null, { status: 101, webSocket: pair[0], headers: { 'Sec-WebSocket-Protocol': 'skelvo.v1' } });
    }
    return new Response('not found', { status: 404 });
  }
  webSocketMessage(){ /* les overlays n'envoient rien (hors ping) */ }
  webSocketClose(ws, code){ try { ws.close(code, 'bye'); } catch (e) {} }
}

export default {
  async fetch(req, env, ctx){
    try { return withHeaders(await route(req, env, ctx), {}); }
    catch (e) { return withHeaders(json({ error: 'server' }, 500), {}); } // aucun détail (pas de fuite)
  },
  async scheduled(event, env, ctx){ ctx.waitUntil(hourly(env)); }
};
