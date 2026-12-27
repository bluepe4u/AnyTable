// Poker's table in 3D: the table, the cards, the chips, the dealer button and a pawn for everyone else.
// It borrows the page's one 3D stage from ds/table.js while a game runs. The page script (poker.js)
// keeps the game and says where things are (its `L`) and what is on the table (draw below); names,
// numbers and buttons stay in the page. Without 3D, or with it switched off, poker.js draws it flat.
// A card nobody has turned over is only a back here: the page isn't told what it is, and neither is this.
/* global state, L, prefs, use3d, chipList, seatOf, seatPaint, myId */
import { scene, light, floorC, mat, piece, put, frame, lands, go, ease, touch, calm, T, C } from '../ds/stage.js';
import { mergeGeometries } from '../ds/three/utils/BufferGeometryUtils.js';
import { duringGame } from '../ds/table.js';

const TOP = .5, RIM = .34, THICK = .05, CW = 1, CH = 1.4;
const CLOTH = '#0a7a49', IVORY = '#fff3dc', INK = '#1b1530';
const el = document.getElementById('pkTable');
const world = new T.Group(), table = new T.Group(), onTop = new T.Group();
onTop.position.y = TOP; world.add(table, onTop);
let canvas = null, up = false;

// ---------- the table itself: made again when its shape changes ----------
function outline(a, b, s = new T.Shape()) {
  const R = Math.min(a, b), pts = [];
  [[a - R, b - R], [R - a, b - R], [R - a, R - b], [a - R, R - b]].forEach(([x, y], k) => { for (let i = 0; i <= 40; i++) { const t = (k + i / 40) * Math.PI / 2; pts.push(new T.Vector2(x + R * Math.cos(t), y + R * Math.sin(t))); } });
  // two equal points in a row would leave a notch in the edge
  return s.setFromPoints(pts.filter((p, i) => p.distanceTo(pts[(i || pts.length) - 1]) > 1e-4));
}
function oval(A, B, h, bevel, hole = 0) { // with a hole it's a ring that wide
  const s = outline(A - bevel, B - bevel);
  if (hole) s.holes.push(outline(A - hole + bevel, B - hole + bevel, new T.Path()));
  return new T.ExtrudeGeometry(s, { depth: h - 2 * bevel, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 5, curveSegments: 40 }).rotateX(-Math.PI / 2).translate(0, bevel, 0);
}
const solid = (geo, material) => { const m = new T.Mesh(geo, material); m.castShadow = m.receiveShadow = true; return m; };
let shape = '';
function buildTable(A, B) {
  const key = `${A.toFixed(3)},${B.toFixed(3)}`; if (key === shape) return;
  shape = key;
  for (const m of table.children) m.geometry.dispose();
  table.clear();
  const wood = mat(IVORY, { roughness: .5, clearcoat: .25 }), cloth = mat(CLOTH, { roughness: .95, clearcoat: 0 }), line = mat('#065c36', { roughness: .95, clearcoat: 0 });
  const over = (m, y) => { m.position.y = y; m.castShadow = false; return m; };
  table.add(solid(oval(A, B, TOP + .09, .09, RIM), wood), over(solid(oval(A - RIM + .05, B - RIM + .05, .1, .02), line), TOP - .105), over(solid(oval(A - RIM - .06, B - RIM - .06, .1, .02), cloth), TOP - .1));
}

// ---------- cards ----------
const SUITS = {
  h: 'M50 92C18 64 4 46 4 28 4 12 16 4 28 4 38 4 46 10 50 20 54 10 62 4 72 4 84 4 96 12 96 28 96 46 82 64 50 92Z',
  d: 'M50 2C60 20 74 36 90 50 74 64 60 80 50 98 40 80 26 64 10 50 26 36 40 20 50 2Z',
  s: 'M50 4C62 26 94 40 94 64 94 78 84 86 73 86 65 86 58 82 54 76 55 86 58 92 64 97L36 97C42 92 45 86 46 76 42 82 35 86 27 86 16 86 6 78 6 64 6 40 38 26 50 4Z',
  c: 'M50 3C63 3 72 12 72 24 72 31 69 37 65 41 68 39 72 38 76 38 88 38 97 47 97 59 97 71 88 80 76 80 67 80 59 75 54 67 55 80 58 90 65 97L35 97C42 90 45 80 46 67 41 75 33 80 24 80 12 80 3 71 3 59 3 47 12 38 24 38 28 38 32 39 35 41 31 37 28 31 28 24 28 12 37 3 50 3Z',
};
const once = {}, keep = (k, make) => (once[k] ??= make());
const rounded = (w, h, r) => { const s = new T.Shape(), x = w / 2, y = h / 2; s.moveTo(r - x, -y); s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, r - y); s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y); s.lineTo(r - x, y); s.quadraticCurveTo(-x, y, -x, y - r); s.lineTo(-x, r - y); s.quadraticCurveTo(-x, -y, r - x, -y); return s; };
const plate = (w, h, r, d) => new T.ExtrudeGeometry(rounded(w - .024, h - .024, r), { depth: d - .024, bevelSize: .012, bevelThickness: .012, bevelSegments: 2, curveSegments: 8 }).rotateX(-Math.PI / 2).translate(0, .012 - d / 2, 0);
const sheet = () => keep('sheet', () => new T.PlaneGeometry(CW * .96, CH * .97).rotateX(-Math.PI / 2));
function picture(draw) {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 452; draw(cv.getContext('2d'), 320, 452);
  const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t;
}
const print = (map, dim) => new T.MeshStandardMaterial({ map, transparent: true, roughness: 1, envMapIntensity: .15, polygonOffset: true, polygonOffsetFactor: -2, color: dim ? '#8f8aa6' : '#ffffff' });
const inkOf = suit => getComputedStyle(document.body).getPropertyValue(`--s-${suit}`).trim();
/** The print of a card that has been turned over; only ever made for a card the page was told about. */
const faceMat = (card, dim) => { const ink = inkOf(card[1]); return keep(`f${card}${ink}${dim}`, () => print(keep(`p${card}${ink}`, () => picture(g => {
  const pip = (x, y, s) => { g.save(); g.translate(x - s / 2, y - s / 2); g.scale(s / 100, s / 100); g.fill(new Path2D(SUITS[card[1]])); g.restore(); };
  g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.font = '900 158px "Golos Text"';
  if (card[0] === 'T') { g.save(); g.translate(92, 142); g.scale(.78, 1); g.fillText('10', 0, 0); g.restore(); } else g.fillText(card[0], 84, 142);
  pip(84, 206, 84); pip(212, 330, 178);
})), dim)); };
const backMat = () => keep('back', () => print(picture((g, w, h) => {
  const r = (x, y, a, b, c) => { g.beginPath(); g.roundRect(x, y, a, b, c); };
  r(14, 14, w - 28, h - 28, 26); g.fillStyle = C.red; g.fill(); g.save(); g.clip(); g.strokeStyle = 'rgba(255,255,255,.2)'; g.lineWidth = 12; for (let i = -h; i < w + h; i += 44) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + h, h); g.stroke(); } g.restore();
  g.fillStyle = IVORY; g.beginPath(); g.arc(w / 2, h / 2, 62, 0, 7); g.fill(); g.fillStyle = C.yel; g.beginPath(); g.arc(w / 2, h / 2, 44, 0, 7); g.fill();
})));
const bodyMat = dim => mat(dim ? '#8f8aa6' : '#ffffff', { roughness: .45, clearcoat: .3 });
const GLOW = { win: C.yel, me: C.yel, last: C.red, rabbit: '#a675ff', wait: C.yel };

const cards = new Map(); // id -> the card and where it is going
function makeCard() {
  const g = new T.Group(), turn = new T.Group(); g.add(turn);
  const body = solid(keep('body', () => plate(CW, CH, .13, THICK)), bodyMat(false));
  const back = new T.Mesh(sheet(), backMat()); back.rotation.z = Math.PI; back.position.y = -THICK / 2 - .002;
  const glow = solid(keep('glow', () => plate(CW + .16, CH + .16, .2, .03)), mat(C.yel, { roughness: .5 })); glow.position.y = -THICK / 2 - .012; glow.visible = false; glow.castShadow = false;
  turn.add(body, back); g.add(glow); turn.rotation.z = Math.PI; g.rotation.order = 'YXZ';
  onTop.add(g);
  return { g, turn, body, back, glow, front: null, face: null, up: false, at: null, look: '' };
}
// [x, y, z, lean towards me, turn, size]
const pose = (c, q) => { c.now = q; const [x, y, z, rx, ry, s] = q; c.g.position.set(x, y, z); c.g.rotation.x = rx; c.g.rotation.y = ry; c.g.scale.setScalar(s); };
function moveCard(c, to, { ms = 380, delay = 0, e = ease.io, hop = 0, done } = {}) {
  const from = c.now, tok = c.tok = {}; c.at = to.join();
  go(ms, k => { if (c.tok !== tok) return; const q = from.map((v, i) => v + (to[i] - v) * k); q[1] += Math.sin(Math.PI * Math.min(1, k)) * hop; pose(c, q); if (k === 1) done?.(); }, e, delay);
}
function turnUp(c, { ms = 520, delay = 0 } = {}) {
  if (c.up) return; c.up = true;
  go(ms, k => { c.turn.rotation.z = Math.PI * (1 - k); c.turn.position.y = Math.sin(Math.PI * k) * .56; }, ease.io, delay);
}
function paintCard(c, face, look) {
  if (face && c.face !== face) { c.face = face; if (!c.front) { c.front = new T.Mesh(sheet(), null); c.front.position.y = THICK / 2 + .002; c.turn.add(c.front); } }
  const dim = look === 'dim';
  if (c.front) c.front.material = faceMat(c.face, dim); // also when the deck's colours change
  if (c.look === look) return; c.look = look;
  c.body.material = bodyMat(dim); c.glow.visible = !!GLOW[look]; if (GLOW[look]) c.glow.material = mat(GLOW[look], { roughness: .5 });
}
function dropCard(id, c, to) {
  cards.delete(id);
  const end = to ? [to[0], .3, to[1], 0, c.now[4] + 1, .35] : [c.now[0], c.now[1], c.now[2], c.now[3], c.now[4], .01];
  moveCard(c, end, { ms: to ? 420 : 240, done: () => { onTop.remove(c.g); touch(); } });
}
function rock(c) { // the river card, about to be turned
  if (calm || !c.waiting || !up) { c.g.rotation.z = 0; return; }
  go(1100, k => { c.g.rotation.z = c.waiting ? Math.sin(2 * Math.PI * k) * .07 : 0; }, ease.lin).then(() => rock(c));
}

// ---------- chips: one instanced mesh for each part, however many lie on the table ----------
const MOST = 160, CHIP = .36, CHIP_H = .115;
let chipParts = null;
function makeChips() {
  const edge = new T.LatheGeometry([[0, 0], [.93, 0], [1, .05], [1, .26], [.93, .31], [0, .31]].map(p => new T.Vector2(...p)), 30).toNonIndexed(); edge.computeVertexNormals();
  const marks = Array.from({ length: 6 }, (_, i) => new T.BoxGeometry(.22, .325, .34).translate(.9, .155, 0).rotateY(i * Math.PI / 3));
  const ring = new T.RingGeometry(.46, .6, 30).rotateX(-Math.PI / 2).translate(0, .316, 0);
  chipParts = [[edge, new T.MeshPhysicalMaterial({ roughness: .4, clearcoat: .4 })], [mergeGeometries([...marks, ring].map(g => (g.index ? g.toNonIndexed() : g))), mat(IVORY)]].map(([geo, m]) => {
    const x = new T.InstancedMesh(geo, m, MOST); x.castShadow = x.receiveShadow = true; x.frustumCulled = false; x.count = 0; onTop.add(x); return x;
  });
}
const piles = new Map(); // key -> { x, y, z, colors }
const M = new T.Matrix4(), Q = new T.Quaternion(), UP = new T.Vector3(0, 1, 0), P = new T.Vector3(), S = new T.Vector3(), COL = new T.Color();
function layChips() {
  let n = 0;
  for (const p of piles.values()) p.colors.forEach((c, i) => {
    if (n >= MOST) return;
    const [a, h] = p.wide ? [Math.floor(i / 5), i % 5] : [0, i];
    P.set(p.x - a * .78 + Math.sin(i * 5) * .025, p.y + h * CHIP_H, p.z + Math.cos(i * 3) * .025 - (a % 2) * .12); Q.setFromAxisAngle(UP, i * 1.1); S.set(CHIP, CHIP_H / .31, CHIP); M.compose(P, Q, S);
    for (const part of chipParts) part.setMatrixAt(n, M);
    chipParts[0].setColorAt(n++, COL.set(c));
  });
  for (const part of chipParts) { part.count = n; part.instanceMatrix.needsUpdate = true; }
  if (chipParts[0].instanceColor) chipParts[0].instanceColor.needsUpdate = true;
  touch();
}
function movePile(p, [x, z], { ms = 380, delay = 0, done } = {}) {
  const from = [p.x, p.z], tok = p.tok = {};
  return go(ms, k => { if (p.tok !== tok) return; p.x = from[0] + (x - from[0]) * k; p.z = from[1] + (z - from[1]) * k; p.y = Math.sin(Math.PI * k) * .5; if (k === 1) { p.y = 0; done?.(); } layChips(); }, ease.io, delay);
}
let flights = 0;
/** A pile that goes from one place to another and is gone. */
function fly(colors, from, to, o = {}) {
  const key = `fly${++flights}`, p = { x: from[0], y: 0, z: from[1], colors };
  piles.set(key, p); movePile(p, to, { ...o, done: () => { piles.delete(key); o.done?.(); } });
}

// ---------- the dealer button, the pawns, whose turn it is ----------
let button = null, turnMark = null;
const pawns = new Map();
function makeRest() {
  const face = document.createElement('canvas'); face.width = face.height = 128; const g = face.getContext('2d');
  g.fillStyle = INK; g.font = '78px "Dela Gothic One"'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('D', 64, 68);
  const map = new T.CanvasTexture(face); map.colorSpace = T.SRGBColorSpace; map.anisotropy = 8;
  button = new T.Group(); const d = new T.Mesh(new T.PlaneGeometry(.52, .52).rotateX(-Math.PI / 2), print(map)); d.position.y = .102;
  button.add(solid(new T.CylinderGeometry(.27, .29, .1, 36).translate(0, .05, 0), mat(IVORY)), d); button.visible = false;
  turnMark = solid(new T.CylinderGeometry(.62, .62, .05, 48).translate(0, .025, 0), mat(C.yel, { roughness: .6 })); turnMark.castShadow = false; turnMark.visible = false;
  onTop.add(button, turnMark);
}
function drawPawns({ h, order, winners }) {
  for (const [id, w] of pawns) if (!order.includes(id) || id === myId() || !seatOf(id).pawn) /* no room on an upright phone */ { onTop.remove(w.o); pawns.delete(id); }
  const s = L.tall ? .62 : .8;
  let acting = null;
  for (const pid of order) {
    const seat = seatOf(pid); if (!seat.pawn) continue;
    const away = state.game.seats[pid].left || (h && !h.seats.includes(pid)), paint = away ? '#9d98b3' : seatPaint(pid);
    let w = pawns.get(pid);
    if (w && w.paint !== paint) { onTop.remove(w.o); w = null; }
    if (!w) { w = { o: piece('pawn', { red: paint }), paint, won: true }; pawns.set(pid, w); onTop.add(w.o); }
    put(w.o, seat.pawn[0], .06, seat.pawn[1], 0, s);
    if (h && h.stage === 'betting' && h.toAct === pid) acting = seat.pawn;
    const won = winners.has(pid);
    if (won && !w.won && !calm) go(900, k => { w.o.position.y = .06 + Math.abs(Math.sin(2 * Math.PI * k)) * .7 * (1 - k * .5); }, ease.lin);
    w.won = won;
  }
  turnMark.visible = !!acting; if (acting) { turnMark.position.set(acting[0], .05, acting[1]); turnMark.scale.set(s / .8, 1, s / .8); }
}

// ---------- drawing what the page knows ----------
const was = { hand: null, bets: {}, pot: 0, paid: false, button: null };
function drawCards({ h, newHand, fresh, hl, paid }) {
  const want = new Set(), deck = L.deck;
  const lookOf = (c, extra) => extra || (c && hl.cards.has(c) ? hl.who : hl.who === 'win' && c ? 'dim' : '');
  const place = (id, to, start) => {
    want.add(id); let c = cards.get(id);
    if (!c) {
      c = makeCard(); cards.set(id, c); pose(c, start && !calm ? start.from : to); c.at = to.join();
      if (start && !calm) { const s = c.now[5]; c.g.scale.setScalar(.001); go(1, () => { if (cards.get(id) === c) c.g.scale.setScalar(s); }, ease.lin, start.delay); moveCard(c, to, { ms: 420, delay: start.delay, hop: .5, e: ease.out }); }
    } else if (c.at !== to.join()) moveCard(c, to);
    return c;
  };
  if (h) {
    const first = Math.max(0, h.seats.indexOf(h.sbPid)), n = h.seats.length;
    h.seats.forEach((pid, i) => {
      const mine = pid === myId(), hole = h.hole[pid];
      if (h.folded[pid] && !mine && !h.shown[pid]) return; // slid into the middle
      const seat = seatOf(pid), open = !!hole, order = (i - first + n) % n;
      const [cx, cz] = open && !mine ? seat.open : seat.cards, s = open && !mine ? seat.openSize : seat.size, lean = mine ? .55 : open ? .4 : 0;
      for (let k = 0; k < 2; k++) {
        const side = k ? 1 : -1, gone = mine && h.folded[pid];
        const lit = open && hl.cards.has(hole[k]);
        const to = [cx + side * s * (mine ? .53 : .45), Math.sin(lean) * .7 * s + THICK * s * (1 + k * 1.1) + (lit ? .1 : 0), cz + k * .01, lean, side * (mine ? -.04 : -.1), s];
        const delay = newHand ? (k * n + order) * 110 + 250 : 0, id = `${h.n}:${pid}:${k}${mine && !hole ? ':down' : ''}`; // in streamer mode my cards lie face down until shown
        const c = place(id, to, newHand ? { from: [deck[0], .6, deck[1], 0, 1.4, s * .7], delay } : null);
        paintCard(c, hole && hole[k], gone ? 'dim' : lookOf(hole && hole[k]));
        if (hole) turnUp(c, newHand ? { delay: delay + 2 * n * 110 + 200 } : {});
      }
    });
    const all = [...h.board, ...(h.rabbit ? h.rabbit.cards : [])], decided = h.result && paid && h.result.decisive ? { flop: [0, 1, 2], turn: [3], river: [4] }[h.result.decisive] : [];
    for (let i = 0; i < 5; i++) {
      const c = all[i], wait = !c && h.stage === 'runout' && h.squeeze && i === h.board.length;
      if (!c && !wait) continue;
      const [x, z] = L.slot(i), lift = c && hl.cards.has(c) ? .16 : 0, flop = i < 3 && fresh && h.board.length === 3;
      const id = `${h.n}:b${i}`, had = cards.get(id), to = [x, .2 + lift, z, .24, 0, 1];
      const o = place(id, to, fresh && !had ? { from: [flop ? L.slot(0)[0] : x, 1.4, z - 1.2, 0, 0, .8], delay: flop ? i * 60 : 0 } : null);
      paintCard(o, c || null, lookOf(c, wait ? 'wait' : i >= h.board.length ? 'rabbit' : decided.includes(i) ? 'last' : ''));
      const slow = o.waiting && !wait;
      if (wait && !o.waiting) { o.waiting = true; rock(o); } else if (!wait) o.waiting = false;
      if (c) turnUp(o, slow ? { ms: 1500 } : fresh && !had ? { delay: flop ? 480 + i * 140 : 340 } : {});
    }
  }
  for (const [id, c] of cards) if (!want.has(id)) dropCard(id, c, h && id.startsWith(`${h.n}:`) ? deck : null);
}
function drawChips({ h, newHand, fresh, paid, winners, pot }) {
  const potAt = [L.pot[0] - 1.75, L.pot[1]], potChips = n => chipList(n, L.tall ? 6 : 15);
  const setPot = n => { if (n > 0 && !(L.tall && h.stage !== 'betting')) /* open hands need the room on a phone */ piles.set('pot', { x: potAt[0], y: 0, z: potAt[1], colors: potChips(n), wide: !L.tall }); else piles.delete('pot'); };
  const bets = h ? h.bets : {}, moving = fresh || newHand;
  if (newHand) { for (const k of [...piles.keys()]) piles.delete(k); was.pot = 0; was.bets = {}; }
  const swept = [];
  for (const pid of new Set([...Object.keys(was.bets), ...Object.keys(bets)])) {
    const now = bets[pid] || 0, old = was.bets[pid] || 0, key = `bet${pid}`, seat = seatOf(pid);
    if (now && now !== old) {
      const start = moving && now > old ? seat.plate : seat.bet, p = { x: start[0], y: 0, z: start[1], colors: chipList(now) };
      if (moving && old && now > old) { fly(chipList(now - old), seat.plate, seat.bet, { done: () => { piles.set(key, { x: seat.bet[0], y: 0, z: seat.bet[1], colors: chipList(now) }); } }); } else { piles.set(key, p); if (moving && now > old) movePile(p, seat.bet); }
    } else if (now) { const p = piles.get(key); if (p && !p.tok) { p.x = seat.bet[0]; p.z = seat.bet[1]; } } else if (old) { piles.delete(key); if (moving && seat) swept.push([chipList(old), seat.bet]); }
  }
  if (paid && !was.paid && was.pot > 0) { piles.delete('pot'); [...winners].forEach((w, i) => fly(potChips(was.pot / winners.size).slice(0, 8), potAt, seatOf(w).plate, { ms: 650, delay: i * 120 })); } else if (swept.length && !paid) {
    const late = pot; swept.forEach(([colors, from], i) => fly(colors, from, potAt, { ms: 420, done: i ? null : () => { if (was.pot === late) setPot(late); } }));
  } else if (!paid) setPot(pot);
  was.bets = { ...bets }; was.pot = pot; was.paid = paid;
  layChips();
}
function drawButton({ h }) {
  button.visible = !!h; if (!h) { was.button = null; return; }
  const [x, z] = seatOf(h.button).dealer, key = `${x},${z}`; if (was.button === key) return;
  const from = [button.position.x, button.position.z], slide = was.button !== null; was.button = key;
  if (!slide) button.position.set(x, 0, z); else go(700, k => { if (was.button === key) button.position.set(from[0] + (x - from[0]) * k, 0, from[1] + (z - from[1]) * k); });
}
function draw(o) {
  if (!up) return;
  drawPawns(o); drawCards(o); drawChips(o); drawButton(o); touch();
}

// ---------- the camera ----------
const v = new T.Vector3();
/** Looks at a table of this shape and says where its places are on the page. */
function look({ A, B, room, w, h, tall }) {
  buildTable(A, B); light.ext = Math.max(A, B) + 2.5; was.button = null;
  frame({ el, cut: true, box: [[-A * .9, 0, -B], [A * .9, TOP, B]] /* the corners of the box are off the round table */, dir: [0, tall ? 2 : 1.55, 1], rect: () => { const r = el.getBoundingClientRect(); return { left: r.left + room.x, right: r.right - room.x, top: r.top + room.top, bottom: r.bottom - room.bottom }; } });
  const a = canvas.getBoundingClientRect(), b = el.getBoundingClientRect(), off = [a.left - b.left, a.top - b.top];
  const px = (x, z) => { const [q, r] = lands(v.set(x, TOP + .05, z)); return [q + off[0], r + off[1]]; };
  const dots = new Map(), at = ([x, z]) => { const k = `${x},${z}`; if (!dots.has(k)) { const [q, r] = px(x, z); dots.set(k, { x: q / w * 100, y: r / h * 100 }); } return { ...dots.get(k) }; };
  return { u: px(.5, 0)[0] - px(-.5, 0)[0], at };
}

// ---------- the stage comes with a game and goes back to the lobby ----------
let made = false;
async function enter() {
  if (up || !canvas || prefs.flat) return;
  await Promise.all([document.fonts.load('900 60px "Golos Text"', 'AKQJ1098765432'), document.fonts.load('60px "Dela Gothic One"', 'D')]).catch(() => {});
  if (up || !canvas || prefs.flat) return;
  if (!made) { made = true; makeChips(); makeRest(); }
  floorC.set(getComputedStyle(document.body).getPropertyValue('--floor').trim());
  el.prepend(canvas); scene.add(world); el.classList.add('on-3d'); up = true;
  use3d({ look, draw });
}
function leave() {
  if (!up) return;
  up = false; el.classList.remove('on-3d'); canvas?.remove(); scene.remove(world);
  for (const c of cards.values()) onTop.remove(c.g); cards.clear();
  for (const w of pawns.values()) onTop.remove(w.o); pawns.clear();
  piles.clear(); layChips(); Object.assign(was, { bets: {}, pot: 0, paid: false, button: null }); shape = '';
  use3d(null);
}
window.PokerTable3D = { ready: false, toggle: on => (on ? enter() : leave()) };
duringGame({
  show(c) { canvas = c; window.PokerTable3D.ready = true; enter(); },
  hide() { leave(); canvas = null; },
  fail() { window.PokerTable3D.ready = false; leave(); canvas = null; },
});
