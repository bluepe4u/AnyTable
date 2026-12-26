'use strict';

// Draws the app icons (from public/icon.svg) and the share images in public/og/ (from public/logo.svg,
// card.svg next to this file and the 3D pieces the pages use).
// Run after changing one of them: node tools/brand/make.js [icons] [site] [mafia] ...
// Needs `npm ci`; all of them take about a minute and a half.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const TYPES = { '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const only = process.argv.slice(2);
const wanted = name => !only.length || only.includes(name);
const INK = '#1b1530', IVORY = '#fff3dc', RED = '#ff5a3c';

// floor and text colours, the title, the line under it, the chips. Every link shares one picture, so
// the games' pictures carry both languages.
const SHARE = {
  site: { floor: '#f7604f', title: 'Game night,<br>in one link.', sub: 'Мафия, покер и игры для компании', tags: ['Free, in the browser', 'No app, just a link'] },
  mafia: { floor: '#4744db', text: IVORY, line: RED, title: 'Mafia<br>online', sub: 'Мафия с друзьями в браузере', tags: ['4–12 players', 'Voice chat', 'No app, just a link'] },
  poker: { floor: '#0f9f63', title: 'Poker<br>with friends', sub: 'Техасский холдем для своих', tags: ['Private tables', 'Provably fair deck'] },
  spy: { floor: '#ff8fc0', title: 'Find<br>the spy', sub: 'Шпион: вычисли чужака', tags: ['3–12 players', 'Party game', 'Voice chat'] },
  tycoon: { floor: '#ffc21a', title: 'Tycoon', sub: 'Магнат: покупай, строй, торгуйся', tags: ['Board game', 'Trade with friends'] },
  kingdoms: { floor: '#5cc8ff', title: 'Kingdoms', sub: 'Королевства: тайные роли и кварталы', tags: ['3–8 players', 'Secret characters'] },
};

const sharePage = ({ floor, text = INK, line = IVORY, title, sub, tags }) => `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Dela; src: url(/ds/fonts/dela-gothic-one-latin-400-normal.woff2); }
@font-face { font-family: Golos; font-weight: 400 900; src: url(/ds/fonts/golos-text-latin-wght-normal.woff2); }
@font-face { font-family: Golos; font-weight: 400 900; src: url(/ds/fonts/golos-text-cyrillic-wght-normal.woff2); unicode-range: U+0400-04FF; }
body { margin: 0; background: ${floor}; color: ${text}; font: 600 29px/1.3 Golos; }
canvas { position: fixed; inset: 0; width: 1200px; height: 630px; }
main { position: relative; box-sizing: border-box; width: 760px; height: 630px; padding: 58px 0 58px 64px; display: flex; flex-direction: column; }
svg { width: 330px; height: 53px; } .line { color: ${line}; }
h1 { margin: auto 0 18px; font: 400 80px/1.06 Dela; letter-spacing: -.01em; }
p { margin: 0 0 auto; }
ul { display: flex; gap: 10px; margin: 0; padding: 0; list-style: none; font-size: 23px; }
li { padding: 9px 18px; border-radius: 99px; border: 2.5px solid; }
</style><main><svg viewBox="-3 20 681 108"><use class="line" href="/logo.svg#line"/><use href="/logo.svg#name"/></svg>
<h1>${title}</h1><p>${sub}</p><ul>${tags.map(t => `<li>${t}</li>`).join('')}</ul></main>`;

async function draw([name, floor, face]) { // runs in the page
  const s = await import('/ds/stage.js'), g = await import('/ds/games.js');
  const { T, C, scene, light, floorC, piece, put, mat } = s;
  const canvas = document.body.insertBefore(document.createElement('canvas'), document.querySelector('main'));
  await s.load(['hat', 'chip', 'card', 'magnifier', 'house', 'tree', 'crown']);
  floorC.set(floor);
  light.ext = 9;
  let box = [[-1.75, 0, -1.5], [1.75, 1.9, 1.5]], dir = [0, .95, 1], rect = { left: 700, right: 1160, top: 60, bottom: 570 };
  if (name !== 'site') scene.add(g.hero(name));
  else { // the rule card, chips around it and, in front, the marker that corrected it
    const solid = (geometry, color, look) => { const m = new T.Mesh(geometry, mat(color, look)); m.castShadow = m.receiveShadow = true; return m; };
    const w = 4.1, h = 2.75, r = .3, x = w / 2, y = h / 2, bevel = .07;
    const shape = new T.Shape();
    shape.moveTo(-x + r, -y); shape.lineTo(x - r, -y); shape.quadraticCurveTo(x, -y, x, -y + r);
    shape.lineTo(x, y - r); shape.quadraticCurveTo(x, y, x - r, y); shape.lineTo(-x + r, y);
    shape.quadraticCurveTo(-x, y, -x, y - r); shape.lineTo(-x, -y + r); shape.quadraticCurveTo(-x, -y, -x + r, -y);
    const body = new T.ExtrudeGeometry(shape, { depth: .26 - 2 * bevel, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 6, curveSegments: 24 });
    body.translate(0, 0, bevel);
    const img = new Image(); img.src = face; await img.decode();
    const print = s.decal(w, h, 520, (c, W, H) => c.drawImage(img, 0, 0, W, H));
    print.rotation.set(0, 0, 0); print.position.z = .268;
    const card = new T.Group(); card.add(solid(body, C.ivo, { roughness: .42 }), print); card.position.y = y;
    const standing = new T.Group(); standing.add(card);
    scene.add(put(standing, .1, .17, -.35, -.2, 1.08, -.2, .085));
    for (const [color, count, cx, cz] of [[C.blu, 5, -2.3, .95], [C.yel, 2, -1.35, 1.75], [C.ink, 3, 2.45, .75]])
      for (let i = 0; i < count; i++) scene.add(put(piece('chip', { red: color }), cx + Math.sin(i * 5 + count) * .035, i * .165, cz + Math.cos(i * 3) * .035, i * 1.1, 1));
    const pen = new T.Group();
    const tube = (r1, r2, length, at, color, look) => { const m = solid(new T.CylinderGeometry(r1, r2, length, 48), color, look); m.rotation.z = Math.PI / 2; m.position.x = at; pen.add(m); };
    tube(.17, .17, 1.35, 0, C.ink); tube(.172, .172, .28, .3, C.red); tube(.1, .165, .16, -.75, C.ivo);
    tube(.05, .085, .16, -.9, C.red, { roughness: .9, clearcoat: 0 }); tube(.165, .15, .08, .71, C.red);
    const cap = solid(new T.CylinderGeometry(.185, .185, .52, 48), C.ink); cap.position.set(2.05, .26, 2);
    scene.add(put(pen, 1.05, .17, 1.95, .42), cap);
    box = [[-2.8, 0, -1], [2.8, 3.7, 2.2]]; dir = [0, .5, 1]; rect = { left: 650, right: 1170, top: 45, bottom: 585 };
  }
  s.frame({ el: canvas, box, dir, rect: () => rect });
  s.mount(canvas);
  window.stage = s;
}

// The icon in a square: `round` keeps the tile's corners clear; phones cut their own, so theirs is a
// full square, and `scale` keeps the card inside the circle Android may cut (a maskable icon).
const iconPage = (svg, { round = false, scale = 1 }) => {
  const tile = svg.match(/<rect[^>]*\/>/)[0], card = svg.slice(svg.indexOf('<g '), svg.lastIndexOf('</svg>'));
  const at = 32 * (1 - scale);
  return `<style>body{margin:0}svg{display:block;width:100vw}</style><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${round ? tile : tile.replace(/ rx="\d+"/, '')}<g transform="translate(${at} ${at}) scale(${scale})">${card}</g></svg>`;
};
const ICONS = {
  'icon-48.png': [48, { round: true }], 'icon-192.png': [192, { round: true }], 'icon-512.png': [512, { round: true }],
  'icon-maskable-512.png': [512, { scale: .74 }], 'apple-touch-icon.png': [180, {}],
};

(async () => {
  let html = '';
  const server = http.createServer((req, res) => {
    if (req.url === '/?3d') return res.writeHead(200, { 'content-type': 'text/html' }).end(html);
    const file = path.join(PUBLIC, path.normalize(req.url.split('?')[0]));
    fs.readFile(file, (err, data) => res.writeHead(err ? 404 : 200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  if (wanted('icons')) {
    const svg = fs.readFileSync(path.join(PUBLIC, 'icon.svg'), 'utf8');
    for (const [file, [size, look]] of Object.entries(ICONS)) {
      const page = await browser.newPage({ viewport: { width: size, height: size } });
      await page.setContent(iconPage(svg, look));
      await page.screenshot({ path: path.join(PUBLIC, file), omitBackground: true });
      await page.close();
    }
    console.log('icons');
  }
  const face = `data:image/svg+xml,${encodeURIComponent(fs.readFileSync(path.join(__dirname, 'card.svg'), 'utf8'))}`;
  for (const [name, share] of Object.entries(SHARE)) {
    if (!wanted(name)) continue;
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
    page.on('pageerror', e => { console.error(name, e.message); process.exitCode = 1; });
    html = sharePage(share);
    await page.goto(`http://127.0.0.1:${server.address().port}/?3d`);
    await page.evaluate(draw, [name, share.floor, face]);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => window.stage.state.settled, null, { timeout: 300000 });
    await page.screenshot({ path: path.join(PUBLIC, 'og', `${name}.png`), timeout: 120000 });
    console.log(name);
    await page.close();
  }
  await browser.close();
  server.close();
})();
