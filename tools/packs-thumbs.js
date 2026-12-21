// Aperçus réels des scènes de chaque pack (Live + écran de début), pris dans le
// Kit complet : assets/thumbs/packs/<pack>-live.webp et <pack>-start.webp
// Usage : node tools/packs-thumbs.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..'), OUT = path.join(ROOT, 'assets/thumbs/packs');
fs.mkdirSync(OUT, { recursive: true });
global.window = {}; eval(fs.readFileSync(path.join(ROOT, 'assets/packs.js'), 'utf8'));
const PACKS = window.SK_PACKS.map(p => p.id);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p); if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(8772);
(async () => {
  const b = await chromium.launch();
  for (const id of PACKS) {
    const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'fr-FR' });
    await ctx.route('**/*', r => /^http:\/\/localhost/.test(r.request().url()) || /fonts\.(googleapis|gstatic)/.test(r.request().url()) ? r.continue() : r.abort());
    await ctx.addInitScript(pk => { localStorage.setItem('sk-kit', JSON.stringify({ pack: pk, ch: '', label: 'Skelvo', min: '5' })); localStorage.setItem('sk-lang', '"fr"'); }, id);
    const p = await ctx.newPage(); await p.goto('http://localhost:8772/kit/'); await p.waitForTimeout(800);
    for (const scene of ['live', 'start']) {
      await p.click('[data-scene="' + scene + '"]'); await p.waitForTimeout(scene === 'live' ? 5000 : 3500);
      const box = await (await p.$('#stage')).boundingBox();
      await p.screenshot({ path: path.join(OUT, id + '-' + scene + '.png'), clip: box });
    }
    await ctx.close();
  }
  await b.close(); srv.close();
  execFileSync('python3', ['-c', `
import glob, os
from PIL import Image
for f in glob.glob(os.path.join(${JSON.stringify(OUT)}, '*.png')):
    im = Image.open(f).convert('RGB'); im.thumbnail((800, 450), Image.LANCZOS); im.save(f[:-4] + '.webp', 'WEBP', quality=76, method=6); os.remove(f)
`]);
  console.log('Aperçus de packs :', fs.readdirSync(OUT).length);
})();
