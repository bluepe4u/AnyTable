'use strict';

// Renders the still pictures in public/ds/stills/ from the same 3D pieces the pages use.
// They show while the 3D loads, and instead of it where a browser has none.
// Run after changing a piece, or the words on the home page's mats: node tools/pieces/stills.js
// (needs `npm ci`; slow without a graphics card, so better one run per name and several at once).
// Names after it draw only those: mats, mats-phone, table-poker, room.
// pick-* are the four mats of the choice of games inside Discord, one file each so that a mat can
// lift under the pointer; it prints where each lies in the whole (left, top, width, height in %).
// The mats-* and table-* pictures lie exactly over the 3D: the same scene through the same camera,
// with the margin that ds.css scales past the picture's box. It prints --a and --k for ds.css.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css' };
const only = process.argv.slice(2);
const MATS = { phone: 2600, mid: 1900, big: 2600 }, MARGIN = { mats: .03, table: .08 }; // widths without the margin

const PICTURES = {
  mafia: [600, 600], poker: [600, 600], spy: [600, 600], tycoon: [600, 600], kingdoms: [600, 600],
  room: [600, 450], friends: [600, 450], again: [600, 450],
  // Mafia's roles, and what lies on its table, cut out of their background (the Cop's glass reaches out sideways)
  'role-citizen': [360, 440], 'role-mafia': [360, 440], 'role-cop': [560, 440], 'role-doctor': [360, 440], 'role-hooker': [360, 440],
  'cut-hat': [360, 360], 'cut-moon': [360, 360],
  'cut-glass': [760, 360], // Find the spy's
  'cut-chips': [560, 520], // Poker's
  'cut-crown': [460, 420], // Kingdoms'
  'cut-town': [560, 460], // Tycoon's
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
  if (name === 'cut-glass') { // from right above, the lens to the right: the stream picture lays it on the table and turns it
    scene.children.find(o => o.geometry?.type === 'PlaneGeometry').visible = false;
    floorC.set(ground); light.ext = 4; dir = [0, 1, .001]; box = [[-3.7, 0, -1.1], [1.1, .3, 1.1]];
    const pane = disc(.8, .02, '#a9dcff'); pane.position.y = .02; // lying on something pale, a clear lens would look like a plate
    scene.add(pane, put(piece('magnifier'), 0, .1, 0, Math.PI, 1.3));
  } else if (ground) { // no floor and no shadow, so that only the piece itself stays
    const r = await import('/ds/roles.js'), [kind, what] = name.split('-'); await s.load(r.ROLE_PIECES);
    scene.children.find(o => o.geometry?.type === 'PlaneGeometry').visible = false;
    floorC.set(ground); light.ext = 4;
    if (kind === 'role') { dir = [.12, .34, 1]; box = what === 'cop' ? [[-1, -.4, -.6], [1.8, 2.05, .8]] : [[-1, 0, -.6], [1, 2.05, .8]]; scene.add(r.roleFigure(what, r.ROLE_PAINT[what])); }
    else if (what === 'town') { box = [[-1.75, 0, -1.4], [1.75, 1.9, 1.4]]; scene.add(g.hero('tycoon')); }
    else if (what === 'chips') { box = [[-1.9, 0, -1.6], [1.9, 2.3, 2.3]]; scene.add(g.hero('poker')); }
    else scene.add(what === 'moon' ? put(piece('moon'), 0, .9, 0, .2, 1.3) : g.hero(what === 'crown' ? 'kingdoms' : 'mafia'));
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

// The view of a page, and its shape: `a` its width for its height, `k` its width in mats, side to side.
async function prepare({ kind, words, id, screen, floor }) { // runs in the page
  const s = await import('/ds/stage.js'), g = await import('/ds/games.js'), { T } = s;
  await s.load([...new Set(Object.values(g.PIECES).flat())]);
  let view, k = 0;
  if (kind) {
    const m = await import('/ds/mats.js');
    await m.fonts(words); view = m.lay(words, kind); s.floorC.set(floor); s.light.ext = 12;
    window.edge = m.edge(view);
  } else { s.scene.add(g.tabletop(id)); view = g.VIEWS[screen]; s.floorC.set(floor); s.light.ext = 8; }
  const [lo, hi] = view.box, at = new T.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2), cam = new T.PerspectiveCamera(90, 1, .5, 300);
  cam.position.copy(at).addScaledVector(new T.Vector3(...view.dir).normalize(), view.dist); cam.lookAt(at); cam.updateMatrixWorld();
  const flat = v => v.clone().project(cam), all = Array.from({ length: 8 }, (_, j) => flat(new T.Vector3(j & 1 ? hi[0] : lo[0], j & 2 ? hi[1] : lo[1], j & 4 ? hi[2] : lo[2])));
  const span = f => Math.max(...all.map(f)) - Math.min(...all.map(f)), a = span(v => v.x) / span(v => v.y);
  if (kind) k = span(v => v.x) / (flat(window.edge[1]).x - flat(window.edge[0]).x);
  Object.assign(window, { stage: s, view }); return { a, k };
}
function show([w, h, margin]) { // runs in the page
  const canvas = document.body.appendChild(document.createElement('canvas')), k = margin / (1 + 2 * margin);
  canvas.style.cssText = `position:fixed;inset:0;width:${w}px;height:${h}px`;
  window.stage.mount(canvas);
  window.stage.frame({ el: canvas, rect: () => ({ left: w * k, right: w * (1 - k), top: h * k, bottom: h * (1 - k) }), ...window.view });
}

// `clear`: what is only floor becomes see-through, so that the picture has no edge on the page.
async function encode([src, clear]) { // runs in the page
  const img = new Image(); img.src = src; await img.decode();
  const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }), x = c.getContext('2d'); x.drawImage(img, 0, 0);
  if (clear) {
    const d = x.getImageData(0, 0, c.width, c.height), p = d.data, floor = p.slice(0, 3);
    for (let i = 0; i < p.length; i += 4) p[i + 3] = Math.max(0, Math.min(1, (Math.max(...[0, 1, 2].map(j => Math.abs(p[i + j] - floor[j]))) - 2) / 5)) * 255;
    x.putImageData(d, 0, 0);
  }
  return c.toDataURL('image/webp', .88).split(',')[1];
}

// One mat of a row without the floor and the others, and only as much of the picture as it fills.
async function crop([src]) { // runs in the page
  const img = new Image(); img.src = src; await img.decode();
  const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }), x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height), p = d.data, floor = p.slice(0, 3), at = [c.width, c.height, 0, 0];
  for (let i = 0; i < p.length; i += 4) {
    p[i + 3] = Math.max(0, Math.min(1, (Math.max(...[0, 1, 2].map(j => Math.abs(p[i + j] - floor[j]))) - 2) / 5)) * 255;
    if (p[i + 3] < 60) continue;
    const px = (i >> 2) % c.width, py = Math.floor((i >> 2) / c.width); at[0] = Math.min(at[0], px); at[1] = Math.min(at[1], py); at[2] = Math.max(at[2], px + 1); at[3] = Math.max(at[3], py + 1);
  }
  const [W, H] = [c.width, c.height], pc = (n, all) => `${(n / all * 100).toFixed(2)}%`;
  c.width = at[2] - at[0]; c.height = at[3] - at[1]; x.putImageData(d, -at[0], -at[1]);
  return { webp: c.toDataURL('image/webp', .86).split(',')[1], place: [pc(at[0], W), pc(at[1], H), pc(at[2] - at[0], W), pc(at[3] - at[1], H)].join(' ') };
}

// A piece without its background, from two pictures of it: on a dark ground and on a pale one.
async function cutout(srcs) { // runs in the page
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
}

(async () => {
  const { GAMES, FLOORS } = await import('../../site/games.js');
  const server = http.createServer((req, res) => {
    const file = path.join(PUBLIC, path.normalize(req.url.split('?')[0]));
    if (req.url === '/?3d') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/ds/ds.css"><body style="margin:0">');
    fs.readFile(file, (err, data) => res.writeHead(err ? 404 : 200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const wanted = name => !only.length || only.some(o => name === o || name.startsWith(`${o}-`));
  async function shoot(name, start) {
    const page = await browser.newPage({ viewport: { width: 600, height: 600 } });
    page.on('pageerror', e => { console.error(name, e.message); process.exitCode = 1; });
    await page.goto(`http://127.0.0.1:${server.address().port}/?3d`);
    const shape = await start(page);
    await page.waitForFunction(() => window.stage.state.settled, null, { timeout: 900000, polling: 500 });
    return { page, shape, src: `data:image/png;base64,${(await page.screenshot({ type: 'png', timeout: 120000 })).toString('base64')}` };
  }
  async function picture(name, start) {
    const shots = [];
    for (const ground of /^(role|cut)-/.test(name) ? ['#202020', '#e0e0e0'] : [null]) {
      await shots[0]?.page.close(); shots.unshift(await shoot(name, page => start(page, ground)));
    }
    const { page, shape, src } = shots[0];
    const webp = shots[1] ? await page.evaluate(cutout, [shots[1].src, src]) : await page.evaluate(encode, [src, !!shape]);
    fs.writeFileSync(path.join(PUBLIC, 'ds', 'stills', `${name}.webp`), Buffer.from(webp, 'base64'));
    console.log(name, shape || '');
    await page.close();
  }
  const jobs = [], said = await require('./words')();
  async function pick(kind, lang) {
    const words = said[lang].filter(w => w.id !== 'poker').map(w => (kind === 'far' ? { ...w, text: '' } : w));
    const page = await browser.newPage({ viewport: { width: 600, height: 600 } });
    await page.goto(`http://127.0.0.1:${server.address().port}/?3d`);
    const { a } = await page.evaluate(prepare, { kind, words, floor: '#f7604f' }), w = 2000, h = Math.round(w / a);
    await page.setViewportSize({ width: w, height: h }); await page.evaluate(show, [w, h, .03]);
    console.log(`pick-${kind}-${lang} ${w} / ${h}`);
    for (const [i, { id }] of words.entries()) {
      await page.evaluate(async n => { const { mats } = await import('/ds/mats.js'); mats.forEach((m, k) => { m.m.visible = k === n; }); window.stage.touch(); }, i);
      await page.waitForFunction(() => window.stage.state.settled, null, { timeout: 900000, polling: 500 });
      const { webp, place } = await page.evaluate(crop, [`data:image/png;base64,${(await page.screenshot({ type: 'png', timeout: 120000 })).toString('base64')}`]);
      fs.writeFileSync(path.join(PUBLIC, 'ds', 'stills', `pick-${kind}-${id}-${lang}.webp`), Buffer.from(webp, 'base64'));
      console.log(`  ${id}: ${place}`);
    }
    await page.close();
  }
  for (const [name, [w, h]] of Object.entries(PICTURES)) jobs.push([name, async (page, ground) => { await page.setViewportSize({ width: w, height: h }); await page.evaluate(draw, [name, w, h, ground]); }]);
  const scene = (name, width, margin, what) => jobs.push([name, async page => {
    const { a, k } = await page.evaluate(prepare, what), w = Math.round(width * (1 + 2 * margin)), h = Math.round(width / a * (1 + 2 * margin));
    await page.setViewportSize({ width: w, height: h }); await page.evaluate(show, [w, h, margin]);
    return `--a: ${a.toFixed(4)};${k ? ` --k: ${k.toFixed(4)};` : ''}`;
  }]);
  for (const kind of Object.keys(MATS)) for (const lang of ['en', 'ru']) scene(`mats-${kind}-${lang}`, MATS[kind], MARGIN.mats, { kind, words: said[lang], floor: '#f7604f' });
  for (const { id } of GAMES) for (const screen of ['home', 'lobby']) scene(`table-${id}-${screen}`, 1100, MARGIN.table, { id, screen, floor: FLOORS[id] });
  const queue = jobs.filter(([name]) => wanted(name));
  for (const job of queue) await picture(...job);
  for (const kind of ['big', 'far']) for (const lang of ['en', 'ru']) if (wanted(`pick-${kind}-${lang}`)) await pick(kind, lang);
  if (wanted('mats')) fs.writeFileSync(path.join(__dirname, 'words.json'), `${JSON.stringify(said, null, 1)}\n`);
  await browser.close();
  server.close();
})();
