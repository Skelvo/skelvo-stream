// Génère les miniatures de l'accueil (assets/thumbs/<outil>.webp) à partir du
// VRAI rendu de chaque outil (overlays en mode démo sur le faux jeu, ou la page
// de l'outil). Usage : node tools/thumbs.js   (Playwright + Python/Pillow)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const BASE_OUT = path.join(ROOT, 'assets/thumbs'); fs.mkdirSync(path.join(BASE_OUT, 'en'), { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
// overlay : [taille de la source, position dans la scène 1280×800, paramètres]
const OV = {
  cadre: [580, 326, 350, 237, { style: 'gradient', w: '8', r: '24', glow: '16', speed: '4', label: 'Skelvo', lpos: 'bc' }, true],
  tchat: [460, 640, 410, 80, { max: '7', theme: 'bubble' }],
  alertes: [1000, 500, 140, 150, {}],
  ecrans: [1920, 1080, 0, 0, { mode: 'start', min: '5', title: 'Ça commence bientôt' }],
  musique: [620, 200, 330, 300, { style: 'card' }],
  'sous-titres': [1600, 300, 0, 560, {}],
  horloge: [700, 160, 290, 320, {}],
  derniers: [700, 150, 290, 325, { mode: 'list' }],
  epingle: [900, 300, 190, 250, {}],
  sondage: [600, 420, 340, 190, {}],
  giveaway: [700, 520, 290, 140, {}],
  sons: [600, 220, 340, 290, {}],
  classement: [460, 420, 410, 190, {}],
  emotes: [1280, 800, 0, 0, {}],
  jeux: [700, 460, 290, 170, {}],
  bingo: [560, 520, 360, 140, {}],
  objectif: [800, 120, 240, 340, {}],
  minuteur: [700, 260, 290, 270, {}],
  compteur: [580, 140, 350, 330, {}]
};
const PAGES = { kit: ['kit/', '.stage-wrap, .stage'], transitions: ['transitions/', '.stage-wrap, .stage, canvas'] };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  if (p === '/__blank'){ res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<!doctype html><html><body></body></html>'); }
  const f = path.join(ROOT, p); if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(8771);
(async () => {
  const b = await chromium.launch();
  for (const lang of ['fr', 'en']) {
  const OUT = lang === 'fr' ? BASE_OUT : path.join(BASE_OUT, 'en');
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, locale: lang === 'fr' ? 'fr-FR' : 'en-US' });
  await ctx.addInitScript(l => { try { localStorage.setItem('sk-lang', JSON.stringify(l)); } catch (e) {} }, lang);
  await ctx.route('**/*', r => /^http:\/\/localhost/.test(r.request().url()) || /fonts\.(googleapis|gstatic)/.test(r.request().url()) ? r.continue() : r.abort());
  for (const [id, [w, h, x, y, params, cam]] of Object.entries(OV)) {
    if (id === 'emotes') continue; // emotes : images des services d'emotes, pas de rendu hors ligne
    const p = await ctx.newPage(); await p.goto('http://localhost:8771/__blank'); // même origine que les overlays
    const q = new URLSearchParams({ demo: '1', lang, ...params });
    const scale = Math.min(1, 1280 / w, 800 / h);
    await p.setContent(`<body style="margin:0;width:1280px;height:800px;overflow:hidden;position:relative;background:url(http://localhost:8771/assets/demo-game.svg) center/cover">
      ${cam ? '<div style="position:absolute;left:380px;top:267px;width:520px;height:266px;border-radius:20px;background:radial-gradient(80% 90% at 50% 20%,#3a3556,#15131f)"></div>' : ''}
      <iframe id="f" src="http://localhost:8771/${id}/overlay.html?${q}" style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;border:0;transform:scale(${scale});transform-origin:0 0;background:transparent"></iframe></body>`);
    if (id === 'sous-titres') { await p.waitForTimeout(1200); await p.evaluate(l => document.getElementById('f').contentWindow.postMessage({ type: 'sk-caption', data: l === 'en' ? { t: 'final', text: 'Hi everyone, welcome to the stream!', tr: 'Salut tout le monde, bienvenue sur le live !' } : { t: 'final', text: 'Salut tout le monde, bienvenue sur le live !', tr: 'Hi everyone, welcome to the stream!' } }, location.origin), lang); }
    await p.waitForTimeout(id === 'giveaway' || id === 'jeux' || id === 'sondage' ? 6000 : id === 'bingo' ? 5000 : id === 'sons' ? 2600 : 3500);
    // recadrage sur l'overlay (marge de 15 %), au format 16:10
    let cw = w * scale, ch = h * scale, cx = x + cw / 2, cy = y + ch / 2;
    cw *= 1.3; ch *= 1.3; if (cw / ch > 1.6) ch = cw / 1.6; else cw = ch * 1.6;
    cw = Math.min(1280, Math.max(cw, 560)); ch = cw / 1.6;
    const clip = { x: Math.max(0, Math.min(1280 - cw, cx - cw / 2)), y: Math.max(0, Math.min(800 - ch, cy - ch / 2)), width: cw, height: ch };
    await p.screenshot({ path: path.join(OUT, id + '.png'), clip }); await p.close();
  }
  for (const [id, [url, sel]] of Object.entries(PAGES)) {
    const p = await ctx.newPage(); await p.goto('http://localhost:8771/' + url); await p.waitForTimeout(3000);
    let box = null; for (const s2 of sel.split(',')) { const e = await p.$(s2.trim()); if (e) { box = await e.boundingBox(); if (box && box.width > 200) break; } }
    await p.screenshot({ path: path.join(OUT, id + '.png'), clip: box && box.width > 200 ? { x: box.x, y: box.y, width: Math.min(box.width, 1280), height: Math.min(box.height, box.width * .625) } : undefined });
    await p.close();
  }
  await ctx.close();
  }
  await b.close(); srv.close();
  // PNG -> WebP 640×400 (recadré au centre)
  execFileSync('python3', ['-c', `
import glob, os
from PIL import Image
for f in glob.glob(os.path.join(${JSON.stringify(BASE_OUT)}, '*.png')) + glob.glob(os.path.join(${JSON.stringify(BASE_OUT)}, 'en', '*.png')):
    im = Image.open(f).convert('RGB'); W, H = im.size; r = 16/10
    if W / H > r: nw = int(H * r); im = im.crop(((W - nw)//2, 0, (W - nw)//2 + nw, H))
    else: nh = int(W / r); im = im.crop((0, (H - nh)//2, W, (H - nh)//2 + nh))
    im.resize((640, 400), Image.LANCZOS).save(f[:-4] + '.webp', 'WEBP', quality=78, method=6); os.remove(f)
`]);
  console.log('Miniatures :', fs.readdirSync(BASE_OUT).length);
})();
