// Tests de non-régression de Skelvo Stream (Playwright + Chromium).
//   node tools/tests/regress.js            (lance son propre serveur local)
// Vérifie : erreurs JS sur toutes les pages (FR/EN) et tous les overlays,
// débordement horizontal sur petits téléphones, tentatives d'injection HTML
// (pseudo, textes, liens d'images) qui ne doivent jamais s'exécuter.
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const PAGES = ['', 'kit/', 'debuter/', 'connexion/', 'confidentialite/', 'cadre/', 'tchat/', 'alertes/', 'emotes/', 'ecrans/', 'musique/', 'sous-titres/', 'compteur/', 'sondage/',
  'minuteur/', 'objectif/', 'giveaway/', 'derniers/', 'jeux/', 'horloge/', 'voix/', 'images/', 'transitions/', 'epingle/', 'classement/', 'bingo/', 'sons/'];
const OVERLAYS = ['cadre', 'tchat', 'alertes', 'emotes', 'ecrans', 'musique', 'compteur', 'sondage', 'minuteur', 'objectif', 'giveaway', 'derniers', 'jeux', 'horloge', 'epingle', 'classement', 'bingo', 'sons', 'sous-titres'];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };

function serve(){
  return new Promise(res => {
    const s = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
      const f = path.join(ROOT, p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f)) { rsp.writeHead(404); return rsp.end(); }
      rsp.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(rsp);
    }).listen(0, () => res(s));
  });
}
const XSS = '<img src=x onerror="window.__pwned=1">';
(async () => {
  const srv = await serve(); const BASE = 'http://localhost:' + srv.address().port + '/';
  const b = await chromium.launch(); const errs = [], fails = [];
  const block = route => /^https?:\/\/localhost/.test(route.request().url()) ? route.continue() : route.abort();

  for (const lang of ['fr', 'en']) for (const dev of ['iPhone SE', 'iPhone 13', null]) {
    const ctx = await b.newContext(dev ? { ...devices[dev] } : { viewport: { width: 1280, height: 900 } });
    await ctx.route('**/*', block);
    await ctx.addInitScript(l => { try { localStorage.setItem('sk-lang', JSON.stringify(l)); } catch (e) {} }, lang);
    for (const pg of PAGES) {
      const p = await ctx.newPage(); p.on('pageerror', e => errs.push(`${lang} ${dev || 'desktop'} ${pg || 'home'}: ${e.message}`));
      await p.goto(BASE + pg); await p.waitForTimeout(400);
      const over = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
      if (over) fails.push(`débordement ${lang} ${dev || 'desktop'} ${pg || 'home'}`);
      await p.close();
    }
    await ctx.close();
  }
  // Overlays : démo + injection dans tous les textes possibles
  const ctx = await b.newContext({ viewport: { width: 1000, height: 600 } }); await ctx.route('**/*', block);
  for (const o of OVERLAYS) for (const lang of ['fr', 'en']) {
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(`overlay ${o} ${lang}: ${e.message}`));
    const q = new URLSearchParams({ demo: '1', lang, label: XSS, title: XSS, tsub: XSS, kicker: XSS, sub: XSS, text: XSS, img: 'javascript:alert(1)', logo: '"><svg onload=alert(1)>', bgimg: 'x" onerror="1', cf: 'x;}</style><script>window.__pwned=1</script>', ac: '"red;}', head: XSS, plabel: XSS, cells: XSS + '|b' });
    await p.goto(BASE + o + '/overlay.html?' + q); await p.waitForTimeout(2500);
    if (await p.evaluate(() => window.__pwned)) fails.push('INJECTION exécutée dans ' + o);
    await p.close();
  }
  await ctx.close(); await b.close(); srv.close();
  console.log('Erreurs JS :', errs.length ? '\n  ' + errs.join('\n  ') : 'aucune');
  console.log('Problèmes  :', fails.length ? '\n  ' + fails.join('\n  ') : 'aucun');
  process.exit(errs.length || fails.length ? 1 : 0);
})();
