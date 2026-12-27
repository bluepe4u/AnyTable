// The cities of Kingdoms in 3D: every player's panel is a mat on the table with a small walled town
// on it, their districts are its buildings, and the crown lies with whoever holds it.
// cit.js draws the page and says "cit:table". plan.js then gives every district a plot, this file
// moves the district's card there and stands the building under it. So the names, prices, clicks and
// the keyboard stay the page's own, and without 3D the flat cards lie in rows as cit.js laid them.
import { T, scene, light, floorC, frame, lands, slab, piece, go, ease, touch, onFrame, calm } from '../ds/stage.js';
import { GLTFLoader } from '../ds/three/loaders/GLTFLoader.js';
import { duringGame } from '../ds/switch3d.js';
import { plan } from './plan.js';
import { drawTown, partsOf } from './town.js';

const root = document.getElementById('cities');
const MAT = .28, HILL = .2; // how thick a mat is, and the hill a town stands on
const TURN = .35, LEAN = .28; // buildings show a side, and lean back to face the camera
const DIR = [0, 1.5, 1], SIN = 1.5 / Math.hypot(1.5, 1);
const all = new T.Group();

let canvas = null, unit = 60, laid = '', settled = false;
const mats = new Map();   // player id -> { mesh, key }
const houses = new Map(); // card -> { obj, pid, to, scale }
let crown = null, crownAt = null;

// ---------- the models ----------
// One file per district in models/, loaded when somebody builds the first one, and the town's own pieces.
const YAW = { dragonGate: -Math.PI / 2 }; // this model faces sideways
const loader = new GLTFLoader();
loader.register(parser => { parser.textureLoader = new T.TextureLoader(parser.options.manager); return { name: 'pictures' }; }); // as in stage.js
async function model(name) {
  const { scene: g } = await loader.loadAsync(`/kingdoms/models/${name}.glb`);
  g.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.material.map.anisotropy = 8; o.material.envMapIntensity = .6; } });
  return { g, size: new T.Box3().setFromObject(g).getSize(new T.Vector3()) };
}
const pieces = {};
let ready = false, broken = false;
// The town's pieces are half a megabyte: loaded once you are in a room, not with the welcome screen.
const inRoom = new MutationObserver(prepare);
async function prepare() {
  if (document.body.dataset.phase === 'home') return;
  inRoom.disconnect();
  try {
    await Promise.all(['houses', 'wall', 'bridge', 'gate', 'fountain'].map(async name => {
      const { g, size } = await model(name), one = new T.Group().add(g); one.scale.setScalar(1 / size.x);
      pieces[name] = partsOf(one);
    }));
    ready = true; sync();
  } catch (e) { console.warn('No 3D town, the cards stay:', e); broken = true; if (canvas) leave(); }
}
const kinds = new Map(); // kind -> its building; null while it loads, false if it didn't
async function fetchKind(kind) {
  kinds.set(kind, null);
  try {
    const { g, size } = await model(kind), turn = TURN + (YAW[kind] || 0), cos = Math.abs(Math.cos(turn)), sin = Math.abs(Math.sin(turn));
    const wide = size.x * cos + size.z * sin, deep = size.x * sin + size.z * cos;
    const k = Math.min(1.02 / wide, 1.1 / size.y, 1.5 / (.7 * size.y + .83 * deep)); // as big as its plot allows
    g.rotation.set(-LEAN, turn, 0);
    const faint = new Map(); g.traverse(o => { if (o.isMesh) faint.set(o.material, Object.assign(o.material.clone(), { transparent: true, opacity: .22, depthWrite: false })); });
    kinds.set(kind, { g, k, deep: deep * k, faint });
  } catch (e) { console.warn(`${kind}:`, e); kinds.set(kind, false); } // the card shows its picture instead
}

// ---------- from the page to the table ----------
const at = new T.Vector3();
let wide = 0, high = 0; // the canvas's size as layOut() got it
/** The point at height y that lands on this spot of the canvas (CSS pixels). */
function under(px, py, y) {
  at.set((px - wide / 2) / unit, y, (py - high / 2) / unit / SIN);
  for (let i = 0; i < 5; i++) { const [x, z] = lands(at); at.x += (px - x) / unit; at.z += (py - z) / unit / SIN; }
  return at.clone();
}

function layOut(w, h) {
  wide = w; high = h;
  // a long lens keeps the mats square with the page; the stage's camera can step back 200 at most
  unit = 50;
  const fov = Math.max(5, 2 * Math.atan(Math.hypot(w, h) / unit / 2 / 170) * 180 / Math.PI);
  const W = w / unit, D = h / unit / SIN;
  light.ext = Math.hypot(W, D) / 2 + 2; floorC.set(getComputedStyle(document.body).getPropertyValue('--floor').trim());
  frame({ el: root, box: [[-W / 2, 0, -D / 2], [W / 2, 0, D / 2]], dir: DIR, fov, cut: true, rect: () => (canvas || root).getBoundingClientRect() });
}

// ---------- the town ----------
const towns = new Map(); // player id -> { key, town, dispose }
const big = matchMedia('(min-width: 1000px) and (min-height: 600px)'), roomy = { get matches() { return big.matches || document.body.classList.contains('fit'); } }; // the table fills the screen (in Discord always); else a town is as tall as it needs
// moves a city's cards to their plots, in a row this wide and high
function settle(pid, row, wide, high) {
  const cards = [...row.querySelectorAll('[data-city][data-card]')];
  const p = plan(cards.map(e => e.dataset.kind), wide, roomy.matches ? high : 0, pid);
  row.style.setProperty('--cw', `${p.w}px`); row.classList.toggle('tiny', !p.name); row.classList.toggle('mini', p.w < 20); // too small for names, then for prices
  if (!roomy.matches) row.style.height = `${p.H}px`;
  cards.forEach((e, i) => { e.style.left = `${p.taken[i].x - p.w * .64}px`; e.style.top = `${p.taken[i].y - p.w * .92}px`; });
  return p;
}
// A town is painted again only when its city changes. When the page around it grows or moves (a card
// more in the hand is enough), the same town is moved, and stretched by the hair the lens asks for.
function layTown(pid, r, p) {
  const h = MAT + HILL, spot = (x, y) => under(r.left + x, r.top + y, h), o = spot(0, 0), kx = (spot(p.W, 0).x - o.x) / p.W, kz = (spot(0, p.H).z - o.z) / p.H;
  const key = [p.w.toFixed(1), Math.round(p.W), Math.round(p.H), ...p.taken.map(q => q.kind)].join();
  let t = towns.get(pid);
  if (t?.key !== key) {
    if (t) removeTown(pid);
    t = { key, o, kx, kz, ...drawTown(p, { at: (x, y, up) => under(r.left + x, r.top + y, up), y: h, s: p.w / unit, lean: LEAN, pieces, seed: pid }) };
    towns.set(pid, t); all.add(t.town); touch();
  }
  const sx = kx / t.kx, sz = kz / t.kz, x = o.x - t.o.x * sx, z = o.z - t.o.z * sz, { position, scale } = t.town;
  if (Math.abs(position.x - x) + Math.abs(position.z - z) + Math.abs(scale.x - sx) + Math.abs(scale.z - sz) > .001) { position.set(x, 0, z); scale.set(sx, 1, sz); touch(); }
}
function removeTown(pid) { const t = towns.get(pid); all.remove(t.town); t.dispose(); towns.delete(pid); touch(); }

// ---------- the pieces ----------
function layMat(pid, r, color) {
  const mid = (r.left + r.right) / 2, midY = (r.top + r.bottom) / 2;
  const a = under(r.left, midY, MAT), b = under(r.right, midY, MAT), c = under(mid, r.top, MAT), d = under(mid, r.bottom, MAT);
  const w = b.x - a.x, l = d.z - c.z, key = [w.toFixed(2), l.toFixed(2), color, unit].join();
  let m = mats.get(pid);
  if (!m || m.key !== key) {
    if (m) { all.remove(m.mesh); m.mesh.geometry.dispose(); }
    m = { key, mesh: slab(w, l, MAT, Math.min(24 / unit, w / 3, l / 3), color, { bevel: .05 }) };
    all.add(m.mesh); mats.set(pid, m); touch();
  }
  const x = (a.x + b.x) / 2, z = (c.z + d.z) / 2;
  if (Math.abs(m.mesh.position.x - x) + Math.abs(m.mesh.position.z - z) > .001) { m.mesh.position.set(x, 0, z); touch(); }
}

// a new building drops onto its mat, one that changes hands flies over
function house(card, slot, r, first) {
  const el = slot.dataset, kind = kinds.get(el.kind), scale = r.width / unit * kind.k, to = under(r.left + r.width / 2, r.top + r.height - 2, MAT + HILL);
  to.z -= r.width / unit * kind.deep * .4; // the front of the building stands at the foot of its plot
  let h = houses.get(card);
  if (!h) {
    const obj = new T.Group().add(kind.g.clone(true));
    h = { obj, pid: el.city, to, scale, moves: 0, faint: false }; houses.set(card, h); all.add(obj); obj.position.copy(to); obj.scale.setScalar(scale); touch();
    if (!first && !calm) { obj.visible = false; go(620, t => { obj.visible = true; obj.position.y = h.to.y + (1 - t) * 4; }, ease.bounce); }
  } else if (h.to.distanceTo(to) > .004 || Math.abs(h.scale - scale) > .002) {
    const from = h.obj.position.clone(), s = h.scale, flies = h.pid !== el.city, id = ++h.moves;
    Object.assign(h, { pid: el.city, to, scale });
    if (first || calm) { h.obj.position.copy(to); h.obj.scale.setScalar(scale); touch(); } else {
      go(flies ? 900 : 320, t => { if (id !== h.moves) return; h.obj.position.lerpVectors(from, to, t); if (flies) h.obj.position.y += Math.sin(Math.PI * t) * 3; h.obj.scale.setScalar(s + (scale - s) * t); });
    }
  }
  const faint = slot.classList.contains('no-target');
  if (faint !== h.faint) {
    h.faint = faint;
    h.obj.traverse(o => { if (!o.isMesh) return; for (const [solid, thin] of kind.faint) if (o.material === (faint ? solid : thin)) { o.material = faint ? thin : solid; break; } o.castShadow = !faint; });
    touch();
  }
}
function raze(card, h) {
  houses.delete(card);
  if (calm || !settled) { all.remove(h.obj); return touch(); }
  const { x, y } = h.obj.position;
  go(520, t => { h.obj.position.set(x + Math.sin(t * 40) * .05 * (1 - t), y - t * .4, h.obj.position.z); h.obj.scale.set(h.scale * (1 + t * .25), h.scale * Math.max(.01, 1 - t), h.scale * (1 + t * .25)); if (t === 1) { all.remove(h.obj); touch(); } }, t => t * t);
}
function passCrown(first) {
  const el = root.querySelector('.crown'), c = canvas.getBoundingClientRect();
  if (!el) { crown.visible = false; return; }
  const r = el.getBoundingClientRect(), to = under(r.left - c.left + r.width / 2, r.top - c.top + r.height * .8, MAT), scale = r.width / unit * .46;
  crown.visible = true;
  if (crownAt && crownAt.distanceTo(to) < .004 && Math.abs(crown.scale.x - scale) < .002) return;
  const from = crown.position.clone(), s = crown.scale.x, far = crownAt && crownAt.distanceTo(to) > .5; crownAt = to;
  if (first || calm || !far) { crown.position.copy(to); crown.scale.setScalar(scale); return touch(); }
  go(1000, t => { if (crownAt !== to) return; crown.position.lerpVectors(from, to, t); crown.position.y += Math.sin(Math.PI * t) * 3.2; crown.rotation.y = .3 + t * Math.PI * 2; crown.scale.setScalar(s + (scale - s) * t); });
}

// ---------- after every change on the page ----------
function sync() {
  if (!ready || !canvas || !canvas.clientWidth || root.offsetParent === null) return;
  const slots = [...root.querySelectorAll('[data-city][data-card]')];
  const missing = [...new Set(slots.map(e => e.dataset.kind))].filter(k => !kinds.has(k));
  if (missing.length) Promise.all(missing.map(fetchKind)).then(sync);
  if (!settled && slots.some(e => kinds.get(e.dataset.kind) === null)) return; // the first picture has every building
  // the plots first: a phone's page gets longer or shorter with them
  const cities = [...root.querySelectorAll('[data-pid]')].filter(el => el.offsetParent !== null);
  // (first all the changes, then all the sizes, then the plots: in turns the browser would lay the page out for each city)
  const rows = cities.map(el => el.querySelector('.city-row'));
  for (const row of rows) { row.classList.add('town'); if (roomy.matches) row.style.height = ''; }
  const sizes = rows.map(row => [row.clientWidth, row.clientHeight]);
  const plans = new Map(rows.map((row, i) => [row, settle(cities[i].dataset.pid, row, ...sizes[i])]));
  const c = canvas.getBoundingClientRect(), rel = el => { const r = el.getBoundingClientRect(); return { left: r.left - c.left, right: r.right - c.left, top: r.top - c.top, bottom: r.bottom - c.top, width: r.width, height: r.height }; };
  const size = `${canvas.clientWidth}x${canvas.clientHeight}`, first = laid !== size;
  if (first) { layOut(canvas.clientWidth, canvas.clientHeight); laid = size; }
  const seen = new Set(), here = new Set();
  for (const el of cities) {
    const pid = el.dataset.pid, row = el.querySelector('.city-row');
    here.add(pid);
    layMat(pid, rel(el), getComputedStyle(el).getPropertyValue('--mat').trim());
    layTown(pid, rel(row), plans.get(row));
  }
  for (const [pid, m] of mats) if (!here.has(pid)) { all.remove(m.mesh); m.mesh.geometry.dispose(); mats.delete(pid); touch(); }
  for (const pid of [...towns.keys()]) if (!here.has(pid)) removeTown(pid);
  for (const slot of slots) {
    const kind = kinds.get(slot.dataset.kind); slot.classList.toggle('no-model', kind === false);
    if (!kind) continue;
    seen.add(slot.dataset.card); house(slot.dataset.card, slot, rel(slot.querySelector('.dc-art')), first);
  }
  for (const [card, h] of [...houses]) if (!seen.has(card)) raze(card, h);
  passCrown(first);
  if (settled) return;
  settled = true; // the flat cards make way once the whole table is drawn
  onFrame.push(function once() { onFrame.splice(onFrame.indexOf(once), 1); requestAnimationFrame(() => canvas && root.classList.add('has-3d')); });
  touch();
}

// under the mouse a building stands up a little
const lift = (e, y) => { const card = e.target.closest?.('[data-city][data-card]')?.dataset.card, h = houses.get(card); if (!h || calm || !canvas) return; const from = h.obj.position.y, id = h.moves; go(140, t => { if (id === h.moves) h.obj.position.y = from + (h.to.y + y - from) * t; }, ease.out); };
if (matchMedia('(hover: hover)').matches) { root.addEventListener('mouseover', e => lift(e, .14)); root.addEventListener('mouseout', e => lift(e, 0)); }

// the cards go back to their rows (fitTable is cit.js's)
const flat = () => { for (const row of root.querySelectorAll('.city-row.town')) { row.classList.remove('town', 'tiny', 'mini'); row.removeAttribute('style'); for (const e of row.querySelectorAll('[data-card]')) { e.style.left = e.style.top = ''; } } fitTable(); };
const leave = () => { root.classList.remove('has-3d'); flat(); canvas?.classList.remove('cities-3d'); canvas?.remove(); canvas = null; };
document.addEventListener('cit:table', sync);
new ResizeObserver(() => requestAnimationFrame(sync)).observe(root); // in the next frame, as in cit.js: sync() changes the size it watches
duringGame({
  show(el) {
    if (broken) return;
    canvas = el; canvas.classList.add('cities-3d'); root.prepend(canvas);
    if (!crown) { crown = piece('crown'); crown.rotation.y = .3; all.add(crown); }
    scene.add(all); laid = ''; crownAt = null; sync();
  },
  hide() {
    scene.remove(all); leave(); settled = false;
    for (const h of houses.values()) all.remove(h.obj);
    for (const m of mats.values()) { all.remove(m.mesh); m.mesh.geometry.dispose(); }
    for (const pid of [...towns.keys()]) removeTown(pid);
    houses.clear(); mats.clear();
  },
  fail: leave,
});
inRoom.observe(document.body, { attributes: true, attributeFilter: ['data-phase'] });
prepare();
