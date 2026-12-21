// Test de bout en bout dans un vrai navigateur : page Connexion → serveur →
// faux Twitch → éditeur des alertes (lien OBS avec clé après le #) →
// overlay qui affiche un follow → régénération des liens → déconnexion.
//   cd worker && node test/site-e2e.mjs
import http from 'node:http';
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const SITE_DIR = path.resolve('..');
const API = 'http://localhost:8787', SITE = 'http://localhost:8766', SECRET = 'test-eventsub-secret-123';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain' };
const site = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(SITE_DIR, p.replace(/^\/stream-beta/, ''));
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(8766);
let revoked = [];
const twitch = http.createServer((req, res) => {
  let body = ''; req.on('data', c => body += c); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); const send = (s, d) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    if (u.pathname === '/oauth2/authorize'){ res.writeHead(302, { Location: u.searchParams.get('redirect_uri') + '?code=good-code&state=' + u.searchParams.get('state') }); return res.end(); }
    if (u.pathname === '/oauth2/token'){ const p = new URLSearchParams(body); if (p.get('grant_type') === 'client_credentials') return send(200, { access_token: 'app-token', expires_in: 3600 }); return send(200, { access_token: 'user-token', refresh_token: 'refresh-1', expires_in: 14000 }); }
    if (u.pathname === '/oauth2/validate') return send(200, { client_id: 'test-client', login: 'teststreamer', user_id: '42', scopes: ['moderator:read:followers', 'channel:read:redemptions'], expires_in: 14000 });
    if (u.pathname === '/oauth2/revoke'){ revoked.push(new URLSearchParams(body).get('token')); return send(200, {}); }
    if (u.pathname === '/helix/eventsub/subscriptions'){ if (req.method === 'POST'){ const b = JSON.parse(body); return send(202, { data: [{ id: 'sub-' + b.type }] }); } return send(204, {}); }
    send(404, {});
  });
}).listen(8799);

fs.writeFileSync('.dev.vars', `TWITCH_CLIENT_SECRET=test-secret\nEVENTSUB_SECRET=${SECRET}\nENC_KEY=${crypto.randomBytes(32).toString('base64url')}\n`);
execSync('rm -rf .wrangler/state && npx wrangler d1 execute skelvo-stream --local --file schema.sql', { stdio: 'ignore' });
const dev = spawn('npx', ['wrangler', 'dev', '--port', '8787', '--var', 'TWITCH_CLIENT_ID:test-client', '--var', 'API_ORIGIN:' + API, '--var', 'SITE_ORIGINS:' + SITE,
  '--var', 'TWITCH_ID_BASE:http://localhost:8799', '--var', 'TWITCH_API_BASE:http://localhost:8799/helix'], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; dev.stdout.on('data', d => log += d); dev.stderr.on('data', d => log += d);
for (let i = 0; i < 120 && !/Ready on/.test(log); i++) await new Promise(r => setTimeout(r, 500));

let pass = 0, fail = 0; const ok = (c, n) => { if (c) pass++; else { fail++; console.log('ÉCHEC :', n); } };
const b = await chromium.launch(); const ctx = await b.newContext({ locale: 'fr-FR' });
await ctx.addInitScript(() => { window.SK_API_TEST = 'http://localhost:8787'; window.SK_WS_TEST = 'ws://localhost:8787/events'; });
await ctx.route('**/*', r => /^http:\/\/localhost/.test(r.request().url()) ? r.continue() : r.abort());
const errs = []; ctx.on('page', p => p.on('pageerror', e => errs.push(e.message)));
try {
  const p = await ctx.newPage();
  await p.goto(SITE + '/stream-beta/connexion/'); await p.waitForTimeout(600);
  ok(/Non connecté/.test(await p.textContent('#tw-title')), 'page connexion : non connecté au départ');
  ok(/moderator:read:followers/.test(await p.textContent('.perms')), 'permissions expliquées avant la connexion');
  await p.click('#tw-login'); await p.waitForURL(/auth=ok|connexion\/$/); await p.waitForTimeout(800);
  ok(/Connecté : teststreamer/.test(await p.textContent('#tw-title')), 'connecté après le retour de Twitch');
  ok(!/auth=/.test(p.url()), 'paramètre de retour retiré de l\'adresse');
  ok(await p.evaluate(() => !Object.keys(localStorage).some(k => /token|twitch/i.test(localStorage.getItem(k) || '') && /user-token/.test(localStorage.getItem(k)))), 'aucun jeton dans le stockage du navigateur');
  // éditeur des alertes : lien OBS avec clé après le #
  await p.goto(SITE + '/stream-beta/alertes/'); await p.waitForTimeout(1500);
  await p.fill('input[name=ch]', 'teststreamer'); await p.waitForTimeout(800);
  const link = await p.inputValue('#url');
  ok(/#k=sk1_[\w-]{32}$/.test(link) && !/tk=|user-token/.test(link), 'lien OBS : clé limitée après le #, aucun jeton');
  ok(/connecté : teststreamer/i.test(await p.textContent('.auth-box')), 'encart : chaîne connectée');
  // overlay dans « OBS »
  const o = await ctx.newPage(); await o.setViewportSize({ width: 1000, height: 500 });
  await o.goto(link.replace('demo=1', 'demo=0') + ''); await o.waitForTimeout(1500);
  const ev = { subscription: { id: 'sub-channel.follow', type: 'channel.follow', condition: { broadcaster_user_id: '42' } }, event: { user_id: '7', user_login: 'nouveaufan', user_name: 'NouveauFan', followed_at: new Date().toISOString() } };
  const body = JSON.stringify(ev), id = crypto.randomUUID(), ts = new Date().toISOString();
  await fetch(API + '/eventsub', { method: 'POST', body, headers: { 'Twitch-Eventsub-Message-Id': id, 'Twitch-Eventsub-Message-Timestamp': ts, 'Twitch-Eventsub-Message-Type': 'notification', 'Twitch-Eventsub-Message-Signature': 'sha256=' + crypto.createHmac('sha256', SECRET).update(id + ts + body).digest('hex') } });
  await o.waitForTimeout(1500);
  ok(/NouveauFan/.test(await o.textContent('body')), 'overlay : l\'alerte de follow s\'affiche');
  // régénération : l'ancien lien ne marche plus
  await p.goto(SITE + '/stream-beta/connexion/'); await p.waitForTimeout(800);
  await p.click('#tw-rotate'); await p.waitForTimeout(1000);
  await p.goto(SITE + '/stream-beta/alertes/'); await p.waitForTimeout(1500);
  const link2 = await p.inputValue('#url');
  ok(link2 !== link && /#k=sk1_/.test(link2), 'régénération : nouveau lien différent');
  // déconnexion
  await p.goto(SITE + '/stream-beta/connexion/'); await p.waitForTimeout(800);
  revoked = []; await p.click('#tw-logout'); await p.waitForTimeout(1200);
  ok(/Non connecté/.test(await p.textContent('#tw-title')) && revoked.length === 2, 'déconnexion : révoquée chez Twitch');
  await p.goto(SITE + '/stream-beta/alertes/'); await p.waitForTimeout(1200);
  ok(!/#k=/.test(await p.inputValue('#url')), 'après déconnexion : plus de clé dans les liens');
} catch (e) { fail++; console.log('ERREUR', e); }
ok(!errs.length, 'aucune erreur JavaScript' + (errs.length ? ' : ' + errs.join(' | ') : ''));
console.log(`${pass} réussis, ${fail} échoués`);
await b.close(); dev.kill(); twitch.close(); site.close(); fs.unlinkSync('.dev.vars');
process.exit(fail ? 1 : 0);
