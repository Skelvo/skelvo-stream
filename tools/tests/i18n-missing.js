// Liste les textes français encore non traduits quand le site est en anglais.
//   node tools/tests/i18n-missing.js [page/ ...]
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const PAGES = process.argv.slice(2).length ? process.argv.slice(2) : ['', 'kit/', 'debuter/', 'connexion/', 'confidentialite/', 'cadre/', 'tchat/', 'alertes/', 'emotes/', 'ecrans/', 'musique/', 'sous-titres/', 'compteur/', 'sondage/', 'minuteur/', 'objectif/', 'giveaway/', 'derniers/', 'jeux/', 'horloge/', 'voix/', 'images/', 'transitions/', 'epingle/', 'classement/', 'bingo/', 'sons/'];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
const FR = /[àâçéèêëîïôûùüœ]|\b(le|la|les|des|du|une|un|ton|ta|tes|pour|avec|dans|est|pas|sur|et|de|ou|au|aux|ce|qui)\b/i;
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
(async () => {
  const b = await chromium.launch(); const port = srv.address().port; const all = {};
  const ctx = await b.newContext({ locale: 'en-US' }); await ctx.route('**/*', r => /localhost/.test(r.request().url()) ? r.continue() : r.abort());
  await ctx.addInitScript(() => { window.SK_I18N_COLLECT = 1; try { localStorage.setItem('sk-lang', '"en"'); } catch (e) {} });
  for (const pg of PAGES) {
    const p = await ctx.newPage(); await p.goto(`http://localhost:${port}/${pg}`); await p.waitForTimeout(900);
    for (const c of await p.$$('.chip, .stepnav button, [role=tab]')) { try { await c.click({ timeout: 300 }); await p.waitForTimeout(80); } catch (e) {} }
    const miss = await p.evaluate(() => window.__miss || {});
    for (const k in miss) if (FR.test(k)) (all[k] = all[k] || []).push(pg || 'accueil');
    await p.close();
  }
  await b.close(); srv.close();
  for (const [k, v] of Object.entries(all)) console.log(`[${v[0]}] ${k}`);
  console.log(Object.keys(all).length, 'textes à traduire');
})();
