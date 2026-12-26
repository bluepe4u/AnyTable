'use strict';

// Renders the still pictures in public/ds/stills/ from the same 3D pieces the pages use.
// They show while the 3D loads, and instead of it where a browser has none.
// Run after changing a piece: node tools/pieces/stills.js (needs `npm ci`; takes a few minutes).
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const TYPES = { '.js': 'text/javascript', '.html': 'text/html' };
const only = process.argv.slice(2);

const PICTURES = {
  mafia: [600, 600], poker: [600, 600], spy: [600, 600], tycoon: [600, 600], kingdoms: [600, 600],
  room: [600, 450], friends: [600, 450], again: [600, 450],
  // Mafia's roles, and what lies on its table, cut out of their background
  'role-citizen': [360, 440], 'role-mafia': [360, 440], 'role-cop': [360, 440], 'role-doctor': [360, 440], 'role-hooker': [360, 440],
  'cut-hat': [360, 360], 'cut-moon': [360, 360],
};

async function draw([name, w, h, ground]) { // runs in the page
  const s = await import('/ds/stage.js'), g = await import('/ds/games.js');
  const { T, C, scene, light, floorC, piece, put, disc } = s;
  const canvas = document.body.appendChild(document.createElement('canvas'));
  canvas.style.cssText = `position:fixed;inset:0;width:${w}px;height:${h}px`;
  await s.load(['hat', 'chip', 'card', 'magnifier', 'house', 'tree', 'crown', 'pawn', 'die']);
  let box = [[-1.75, 0, -1.5], [1.75, 1.9, 1.5]];
  light.ext = 7;
  let dir = [0, .95, 1];
  if (ground) { // no floor and no shadow, so that only the piece itself stays
    const r = await import('/ds/roles.js'), [kind, what] = name.split('-'); await s.load(r.ROLE_PIECES);
    scene.children.find(o => o.geometry?.type === 'PlaneGeometry').visible = false;
    floorC.set(ground); light.ext = 4;
    if (kind === 'role') { dir = [.12, .34, 1]; box = [[-1, 0, -.6], [1, 2.05, .8]]; scene.add(r.roleFigure(what, r.ROLE_PAINT[what])); }
    else scene.add(what === 'moon' ? put(piece('moon'), 0, .9, 0, .2, 1.3) : g.hero('mafia'));
  } else if (g.COLORS[name]) { floorC.set(g.COLORS[name]); scene.add(g.hero(name)); }
  else {
    floorC.set({ room: C.yel, friends: '#ff8fc0', again: '#5cc8ff' }[name]); box = [[-3.1, 0, -2.2], [3.1, 1.3, 2.2]];
    const top = disc(2.7, .4, C.ivo); scene.add(top);
    const seats = name === 'room' ? 1 : 5;
    for (let i = 0; i < seats; i++) { const a = Math.PI / 2 + i / 5 * Math.PI * 2; scene.add(put(piece('pawn', { red: [C.red, C.blu, C.grn, C.vio, C.ora][i] }), Math.cos(a) * 2, .4, Math.sin(a) * 2, 0, .92)); }
    if (name === 'room') scene.add(put(piece('card'), .1, .42, -.5, .35, .95, 0));
    if (name === 'again') scene.add(put(piece('die'), -.45, .4, -.15, .5, .72), put(piece('die', { ivo: C.red, ink: C.ivo, red: C.ivo }), .55, .4, .3, -.4, .72));
  }
  s.frame({ el: canvas, box, dir });
  s.mount(canvas);
  window.stage = s;
}

(async () => {
  const server = http.createServer((req, res) => {
    const file = path.join(PUBLIC, path.normalize(req.url.split('?')[0]));
    if (req.url === '/?3d') return res.writeHead(200, { 'content-type': 'text/html' }).end('<body style="margin:0">');
    fs.readFile(file, (err, data) => res.writeHead(err ? 404 : 200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const [name, [w, h]] of Object.entries(PICTURES)) {
    if (only.length && !only.includes(name)) continue;
    const shots = []; let page;
    for (const ground of /^(role|cut)-/.test(name) ? ['#202020', '#e0e0e0'] : [null]) {
      await page?.close(); page = await browser.newPage({ viewport: { width: w, height: h } });
      page.on('pageerror', e => { console.error(name, e.message); process.exitCode = 1; });
      await page.goto(`http://127.0.0.1:${server.address().port}/?3d`);
      await page.evaluate(draw, [name, w, h, ground]);
      await page.waitForFunction(() => window.stage.state.settled, null, { timeout: 300000 });
      shots.push(`data:image/png;base64,${(await page.screenshot({ type: 'png' })).toString('base64')}`);
    }
    const webp = await page.evaluate(async srcs => {
      const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
      const read = async src => { const img = new Image(); img.src = src; await img.decode(); c.width = img.width; c.height = img.height; x.drawImage(img, 0, 0); return x.getImageData(0, 0, c.width, c.height); };
      const dark = await read(srcs[0]);
      if (srcs[1]) { // the same picture on a dark and a pale ground: what stays the same is the piece
        const pale = await read(srcs[1]), d = dark.data, p = pale.data, low = d[0], span = p[0] - d[0]; // the corner is bare ground
        for (let i = 0; i < d.length; i += 4) {
          const a = Math.min(1, Math.max(0, 1 - (p[i] + p[i + 1] + p[i + 2] - d[i] - d[i + 1] - d[i + 2]) / 3 / span)), solid = a > .9 ? 1 : a;
          for (let k = 0; k < 3; k++) d[i + k] = solid ? Math.max(0, Math.min(255, (d[i + k] - low * (1 - solid)) / solid)) : 0;
          d[i + 3] = solid < .04 ? 0 : solid * 255;
        }
        const at = [c.width, c.height, 0, 0]; // and only as much of it as the piece fills
        for (let i = 3; i < d.length; i += 4) if (d[i] > 40) { const px = (i >> 2) % c.width, py = Math.floor((i >> 2) / c.width); at[0] = Math.min(at[0], px); at[1] = Math.min(at[1], py); at[2] = Math.max(at[2], px + 1); at[3] = Math.max(at[3], py + 1); }
        c.width = at[2] - at[0]; c.height = at[3] - at[1]; x.putImageData(dark, -at[0], -at[1]);
      }
      return c.toDataURL('image/webp', .86).split(',')[1];
    }, shots);
    fs.writeFileSync(path.join(PUBLIC, 'ds', 'stills', `${name}.webp`), Buffer.from(webp, 'base64'));
    console.log(name);
    await page.close();
  }
  await browser.close();
  server.close();
})();
