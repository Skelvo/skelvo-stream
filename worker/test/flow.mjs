// Test de bout en bout du serveur avec un faux Twitch (aucun appel réel).
//   cd worker && npm test
// Lance : faux Twitch (port 8799) + wrangler dev local (port 8787).
import http from 'node:http';
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';

const API = 'http://localhost:8787', SITE = 'http://localhost:8766', SECRET = 'test-eventsub-secret-123';
let validateMode = 'ok', revoked = [], refreshOk = true, tokenCount = 0;
const twitch = http.createServer((req, res) => {
  let body = ''; req.on('data', c => body += c); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); const send = (s, d) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    if (u.pathname === '/oauth2/token'){
      const p = new URLSearchParams(body);
      if (p.get('client_secret') !== 'test-secret') return send(400, {});
      if (p.get('grant_type') === 'client_credentials') return send(200, { access_token: 'app-token', expires_in: 3600 });
      if (p.get('grant_type') === 'refresh_token') return refreshOk ? send(200, { access_token: 'user-token-' + (++tokenCount), refresh_token: 'refresh-2', expires_in: 14000 }) : send(400, {});
      if (p.get('code') === 'good-code') return send(200, { access_token: 'user-token', refresh_token: 'refresh-1', expires_in: 14000 });
      return send(400, {});
    }
    if (u.pathname === '/oauth2/validate'){
      const tok = (req.headers.authorization || '').replace('OAuth ', '');
      if (validateMode === 'expired' && tok === 'user-token') return send(401, {});
      if (validateMode === 'other-app') return send(200, { client_id: 'someone-else', login: 'test', user_id: '42', scopes: ['moderator:read:followers', 'channel:read:redemptions'], expires_in: 14000 });
      return send(200, { client_id: 'test-client', login: 'teststreamer', user_id: '42', scopes: ['moderator:read:followers', 'channel:read:redemptions'], expires_in: 14000 });
    }
    if (u.pathname === '/oauth2/revoke'){ revoked.push(new URLSearchParams(body).get('token')); return send(200, {}); }
    if (u.pathname === '/helix/eventsub/subscriptions'){
      if (req.headers.authorization !== 'Bearer app-token') return send(401, {});
      if (req.method === 'POST'){ const b = JSON.parse(body); return send(202, { data: [{ id: 'sub-' + b.type }] }); }
      return send(204, {});
    }
    send(404, {});
  });
}).listen(8799);

fs.writeFileSync('.dev.vars', `TWITCH_CLIENT_SECRET=test-secret\nEVENTSUB_SECRET=${SECRET}\nENC_KEY=${crypto.randomBytes(32).toString('base64url')}\n`);
execSync('rm -rf .wrangler/state && npx wrangler d1 execute skelvo-stream --local --file schema.sql', { stdio: 'ignore' });
const dev = spawn('npx', ['wrangler', 'dev', '--port', '8787', '--test-scheduled',
  '--var', 'TWITCH_CLIENT_ID:test-client', '--var', 'API_ORIGIN:' + API, '--var', 'SITE_ORIGINS:' + SITE,
  '--var', 'TWITCH_ID_BASE:http://localhost:8799', '--var', 'TWITCH_API_BASE:http://localhost:8799/helix'], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; dev.stdout.on('data', d => log += d); dev.stderr.on('data', d => log += d);
for (let i = 0; i < 120 && !/Ready on/.test(log); i++) await new Promise(r => setTimeout(r, 500));

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) pass++; else { fail++; console.log('ÉCHEC :', name); } };
const H = { Origin: SITE, 'X-Skelvo': '1' };
async function login(code = 'good-code'){
  const s = await fetch(API + '/auth/twitch/start?ret=/stream-beta/connexion/', { redirect: 'manual' });
  const state = new URL(s.headers.get('location')).searchParams.get('state');
  const c = await fetch(API + '/auth/twitch/callback?code=' + code + '&state=' + state, { redirect: 'manual' });
  return { state, loc: c.headers.get('location'), cookie: (c.headers.get('set-cookie') || '').split(';')[0] };
}
function sign(id, ts, body){ return 'sha256=' + crypto.createHmac('sha256', SECRET).update(id + ts + body).digest('hex'); }
async function hook(type, payload, opts = {}){
  const body = JSON.stringify(payload), id = opts.id || crypto.randomUUID(), ts = opts.ts || new Date().toISOString();
  return fetch(API + '/eventsub', { method: 'POST', body, headers: { 'Twitch-Eventsub-Message-Id': id, 'Twitch-Eventsub-Message-Timestamp': ts, 'Twitch-Eventsub-Message-Type': type, 'Twitch-Eventsub-Message-Signature': opts.sig || sign(id, ts, body) } });
}
function socket(key){
  return new Promise(res => {
    const msgs = []; const ws = new WebSocket(API.replace('http', 'ws') + '/events', ['skelvo.v1', 'k.' + key]);
    ws.onmessage = e => msgs.push(JSON.parse(e.data)); ws.onopen = () => res({ ws, msgs, closed: null });
    ws.onerror = () => res({ ws: null, msgs, error: true });
    ws.onclose = e => { const r = { code: e.code }; ws.__closed = r; };
  });
}
const wait = ms => new Promise(r => setTimeout(r, ms));

try {
  // connexion
  const { state, loc, cookie } = await login();
  ok(/^http:\/\/localhost:8766\/stream-beta\/connexion\/\?auth=ok$/.test(loc), 'retour ok vers la page connexion');
  ok(/^sk_sess=[\w-]{40,}$/.test(cookie), 'cookie de session posé');
  const cHead = (await fetch(API + '/auth/twitch/start', { redirect: 'manual' })).headers;
  ok(/response_type=code/.test(cHead.get('location')) && !/client_secret/.test(cHead.get('location')), 'flux code, pas de secret dans l\'URL');
  // state à usage unique
  const replay = await fetch(API + '/auth/twitch/callback?code=good-code&state=' + state, { redirect: 'manual' });
  ok(/auth=state/.test(replay.headers.get('location')), 'state réutilisé refusé');
  ok(/auth=state/.test((await fetch(API + '/auth/twitch/callback?code=good-code&state=nimportequoinimportequoi', { redirect: 'manual' })).headers.get('location')), 'state inconnu refusé');
  // retour forcé vers un autre site impossible
  const evil = await fetch(API + '/auth/twitch/start?ret=https://evil.example/', { redirect: 'manual' });
  const st2 = new URL(evil.headers.get('location')).searchParams.get('state');
  const back = await fetch(API + '/auth/twitch/callback?error=access_denied&state=' + st2, { redirect: 'manual' });
  ok(back.headers.get('location').startsWith(SITE + '/skelvo-stream/connexion/'), 'pas de redirection ouverte');
  // me
  const me = await (await fetch(API + '/me', { headers: { Cookie: cookie, Origin: SITE } })).json();
  ok(me.connected && me.login === 'teststreamer', '/me connecté');
  ok(!JSON.stringify(me).includes('user-token'), '/me ne renvoie aucun jeton');
  // clés
  ok((await fetch(API + '/keys/alertes', { headers: { Cookie: cookie } })).status === 403, 'clé sans origine refusée (CSRF)');
  ok((await fetch(API + '/keys/alertes', { headers: { Cookie: cookie, Origin: 'https://evil.example', 'X-Skelvo': '1' } })).status === 403, 'clé depuis un autre site refusée');
  ok((await fetch(API + '/keys/alertes', { headers: H })).status === 401, 'clé sans session refusée');
  ok((await fetch(API + '/keys/hack', { headers: { ...H, Cookie: cookie } })).status === 400, 'outil inconnu refusé');
  const k1 = (await (await fetch(API + '/keys/alertes', { headers: { ...H, Cookie: cookie } })).json()).key;
  const k1b = (await (await fetch(API + '/keys/alertes', { headers: { ...H, Cookie: cookie } })).json()).key;
  ok(/^sk1_[\w-]{32}$/.test(k1) && k1 === k1b, 'clé d\'overlay stable par outil');
  // WebSocket + événement
  const bad = await socket('sk1_' + 'x'.repeat(32)); ok(!bad.ws || bad.error, 'clé inconnue refusée');
  const s1 = await socket(k1); await wait(300);
  ok(s1.ws && s1.msgs.some(m => m.type === 'hello'), 'overlay connecté');
  const follow = { subscription: { id: 'sub-channel.follow', type: 'channel.follow', condition: { broadcaster_user_id: '42' } }, event: { user_id: '7', user_login: 'viewer', user_name: 'Viewer', followed_at: '2026-01-01T00:00:00Z' } };
  ok((await hook('notification', follow, { sig: 'sha256=00' })).status === 403, 'signature fausse refusée');
  ok((await hook('notification', follow, { ts: new Date(Date.now() - 3600e3).toISOString() })).status === 403, 'message trop vieux refusé');
  const id = crypto.randomUUID();
  await hook('notification', follow, { id }); await hook('notification', follow, { id }); await wait(400);
  ok(s1.msgs.filter(m => m.type === 'follow').length === 1, 'événement relayé une seule fois (anti-rejeu)');
  const v = await hook('webhook_callback_verification', { challenge: 'abc123', subscription: { id: 's', type: 'channel.follow' } });
  ok((await v.text()) === 'abc123', 'vérification EventSub');
  // rotation : l'ancienne clé est coupée et refusée
  const k2 = (await (await fetch(API + '/keys/alertes/rotate', { method: 'POST', headers: { ...H, Cookie: cookie } })).json()).key;
  await wait(400);
  ok(k2 !== k1 && (s1.ws.__closed || s1.ws.readyState >= 2) && s1.msgs.some(m => m.type === 'auth'), 'rotation : ancien overlay prévenu et déconnecté');
  const old = await socket(k1); ok(!old.ws || old.error, 'rotation : ancienne clé refusée');
  // validation horaire : jeton expiré -> rafraîchi
  validateMode = 'expired'; await fetch(API + '/__scheduled?cron=7+*+*+*+*'); await wait(800); validateMode = 'ok';
  ok((await (await fetch(API + '/me', { headers: { Cookie: cookie } })).json()).connected, 'jeton expiré rafraîchi automatiquement');
  // révocation côté Twitch -> overlays coupés
  const s2 = await socket(k2); await wait(300);
  await hook('revocation', { subscription: { id: 'sub-channel.follow', type: 'channel.follow', status: 'authorization_revoked', condition: { broadcaster_user_id: '42' } } }); await wait(500);
  ok((s2.ws.__closed || s2.ws.readyState >= 2) && s2.msgs.some(m => m.type === 'auth'), 'autorisation retirée : overlays prévenus et coupés');
  ok(!(await (await fetch(API + '/me', { headers: { Cookie: cookie } })).json()).connected, 'autorisation retirée : plus connecté');
  // nouvelle connexion puis déconnexion : révocation chez Twitch
  const again = await login();
  revoked = [];
  const out = await fetch(API + '/logout', { method: 'POST', headers: { ...H, Cookie: again.cookie } });
  ok(out.ok && /Max-Age=0/.test(out.headers.get('set-cookie')), 'déconnexion : cookie effacé');
  ok(revoked.length === 2, 'déconnexion : jetons révoqués chez Twitch');
  ok(!(await (await fetch(API + '/me', { headers: { Cookie: again.cookie } })).json()).connected, 'déconnexion : session supprimée');
  // jeton d'une autre application refusé
  validateMode = 'other-app'; revoked = [];
  ok(/auth=scopes/.test((await login()).loc) && revoked.includes('user-token'), 'jeton d\'une autre appli refusé et révoqué');
  validateMode = 'ok';
  // en-têtes et absence de fuite
  const h = await fetch(API + '/health');
  ok(h.headers.get('x-content-type-options') === 'nosniff' && /frame-ancestors 'none'/.test(h.headers.get('content-security-policy')), 'en-têtes de sécurité');
  ok(!/user-token|refresh-1|test-secret/.test(log), 'aucun jeton ni secret dans les journaux');
} catch (e) { fail++; console.log('ERREUR', e); }
console.log(`${pass} réussis, ${fail} échoués`);
dev.kill(); twitch.close(); fs.unlinkSync('.dev.vars');
process.exit(fail ? 1 : 0);
