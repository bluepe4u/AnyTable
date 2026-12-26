// The cities of Kingdoms in 3D: every player's panel is a mat on the table, their districts stand on
// it as small buildings, and the crown lies with whoever holds it.
// cit.js lays the page out the same way with and without 3D and says "cit:table" when it has drawn;
// this file only puts a piece under each card it finds there. So the names, prices, clicks and the
// keyboard stay the page's own, and without 3D the flat cards show in the same places.
import { T, scene, light, floorC, frame, lands, slab, piece, go, ease, touch, onFrame, calm } from '../ds/stage.js';
import { duringGame } from '../ds/switch3d.js';
import { shapeOf } from './buildings.js';

const root = document.getElementById('cities');
const MAT = .28; // how thick a mat is
const DIR = [0, 1.5, 1], SIN = 1.5 / Math.hypot(1.5, 1);
const all = new T.Group();
const paint = new T.MeshPhysicalMaterial({ vertexColors: true, roughness: .42, clearcoat: .35, clearcoatRoughness: .25 });
const faded = new T.MeshPhysicalMaterial({ vertexColors: true, roughness: .6, transparent: true, opacity: .22, depthWrite: false });

let canvas = null, unit = 60, laid = '', settled = false;
const mats = new Map();   // player id -> { mesh, key }
const houses = new Map(); // card -> { obj, pid, to, scale }
let crown = null, crownAt = null;

// ---------- from the page to the table ----------
const at = new T.Vector3();
/** The point at height y that lands on this spot of the canvas (CSS pixels). */
function under(px, py, y) {
  at.set((px - canvas.clientWidth / 2) / unit, y, (py - canvas.clientHeight / 2) / unit / SIN);
  for (let i = 0; i < 5; i++) { const [x, z] = lands(at); at.x += (px - x) / unit; at.z += (py - z) / unit / SIN; }
  return at.clone();
}

function layOut(w, h) {
  // a long lens keeps the mats square with the page; the stage's camera can step back 200 at most
  unit = 50;
  const fov = Math.max(5, 2 * Math.atan(Math.hypot(w, h) / unit / 2 / 170) * 180 / Math.PI);
  const W = w / unit, D = h / unit / SIN;
  light.ext = Math.hypot(W, D) / 2 + 2; floorC.set(getComputedStyle(document.body).getPropertyValue('--floor').trim());
  frame({ el: root, box: [[-W / 2, 0, -D / 2], [W / 2, 0, D / 2]], dir: DIR, fov, cut: true, rect: () => (canvas || root).getBoundingClientRect() });
}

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
  const el = slot.dataset, to = under(r.left + r.width / 2, r.top + r.height - 2, MAT), scale = r.width / unit * .8;
  to.z -= scale * .46;
  let h = houses.get(card);
  if (!h) {
    const obj = new T.Mesh(shapeOf(el.kind, slot.dataset.type), paint); obj.castShadow = obj.receiveShadow = true;
    h = { obj, pid: el.city, to, scale, moves: 0 }; houses.set(card, h); all.add(obj); obj.position.copy(to); obj.scale.setScalar(scale); touch();
    if (!first && !calm) { obj.visible = false; go(620, t => { obj.visible = true; obj.position.y = h.to.y + (1 - t) * 4; }, ease.bounce); }
  } else if (h.to.distanceTo(to) > .004 || Math.abs(h.scale - scale) > .002) {
    const from = h.obj.position.clone(), s = h.scale, flies = h.pid !== el.city, id = ++h.moves;
    Object.assign(h, { pid: el.city, to, scale });
    if (first || calm) { h.obj.position.copy(to); h.obj.scale.setScalar(scale); touch(); } else {
      go(flies ? 900 : 320, t => { if (id !== h.moves) return; h.obj.position.lerpVectors(from, to, t); if (flies) h.obj.position.y += Math.sin(Math.PI * t) * 3; h.obj.scale.setScalar(s + (scale - s) * t); });
    }
  }
  const faint = slot.classList.contains('no-target');
  if (faint !== (h.obj.material === faded)) { h.obj.material = faint ? faded : paint; h.obj.castShadow = !faint; touch(); }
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
  if (!canvas || !canvas.clientWidth || root.offsetParent === null) return;
  const c = canvas.getBoundingClientRect(), rel = el => { const r = el.getBoundingClientRect(); return { left: r.left - c.left, right: r.right - c.left, top: r.top - c.top, bottom: r.bottom - c.top, width: r.width, height: r.height }; };
  const size = `${canvas.clientWidth}x${canvas.clientHeight}`, first = laid !== size;
  if (first) { layOut(canvas.clientWidth, canvas.clientHeight); laid = size; }
  const seen = new Set(), here = new Set();
  for (const el of root.querySelectorAll('[data-pid]')) {
    if (el.offsetParent === null) continue;
    here.add(el.dataset.pid);
    layMat(el.dataset.pid, rel(el), getComputedStyle(el).getPropertyValue('--mat').trim());
  }
  for (const [pid, m] of mats) if (!here.has(pid)) { all.remove(m.mesh); m.mesh.geometry.dispose(); mats.delete(pid); touch(); }
  for (const slot of root.querySelectorAll('[data-city][data-card]')) { seen.add(slot.dataset.card); house(slot.dataset.card, slot, rel(slot.querySelector('.dc-art')), first); }
  for (const [card, h] of [...houses]) if (!seen.has(card)) raze(card, h);
  passCrown(first);
  settled = true;
}

// under the mouse a building stands up a little
const lift = (e, y) => { const card = e.target.closest?.('[data-city][data-card]')?.dataset.card, h = houses.get(card); if (!h || calm || !canvas) return; const from = h.obj.position.y, id = h.moves; go(140, t => { if (id === h.moves) h.obj.position.y = from + (h.to.y + y - from) * t; }, ease.out); };
if (matchMedia('(hover: hover)').matches) { root.addEventListener('mouseover', e => lift(e, .14)); root.addEventListener('mouseout', e => lift(e, 0)); }

const leave = () => { root.classList.remove('has-3d'); canvas?.classList.remove('cities-3d'); canvas?.remove(); canvas = null; };
document.addEventListener('cit:table', sync);
new ResizeObserver(sync).observe(root);
duringGame({
  show(el) {
    canvas = el; canvas.classList.add('cities-3d'); root.prepend(canvas);
    if (!crown) { crown = piece('crown'); crown.rotation.y = .3; all.add(crown); }
    scene.add(all); laid = ''; crownAt = null; sync();
    onFrame.push(function once() { onFrame.splice(onFrame.indexOf(once), 1); requestAnimationFrame(() => canvas && root.classList.add('has-3d')); });
    touch();
  },
  hide() {
    scene.remove(all); leave(); settled = false;
    for (const h of houses.values()) all.remove(h.obj);
    for (const m of mats.values()) { all.remove(m.mesh); m.mesh.geometry.dispose(); }
    houses.clear(); mats.clear();
  },
  fail: leave,
});
