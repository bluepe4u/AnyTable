// Tycoon's board in 3D: the printed board, the pieces on it, houses, dice and the two decks.
// It borrows the page's one 3D stage from table.js while a game runs. The page script (mono.js) keeps
// the game: its `state`, `BOARD`, `shownPos` and helpers are read here, and it calls the functions of
// `api` for moves, dice and cards. Without 3D, or with the 3D switched off, mono.js draws the flat board.
/* global state, BOARD, lang, store, t, money, shownPos, moving, colorOf, gp, rentNow, gridPos, sqShort, picking, SPEED_FACE, renderTokens, fitNames */
import { scene, light, floorC, load, piece, put, mat, slab, disc, decal, frame, onFrame, project, go, ease, touch, calm, T, C } from '../ds/stage.js';
import { mergeGeometries } from '../ds/three/utils/BufferGeometryUtils.js';
import { duringGame } from '../ds/table.js';

const FLAT_KEY = 'mono.flat', SEEN_KEY = 'mono.3d';
const SIZE = 12.4, HALF = SIZE / 2, RIM = .46, TOP = .6; // one square is 1 wide, a corner 1.7
const GROUPS = { brown: '#9a5b33', lightblue: '#63ccff', pink: '#ff7db3', orange: '#ff8a1f', red: '#f2402b', yellow: '#ffcf24', green: '#14a862', darkblue: '#3d39d6' };
const INK = '#1b1530', PAPER = '#fff8ea', FIELD = '#bfe6d0', RIMC = '#0b7a4b';
const boardEl = document.getElementById('board'), squares = document.getElementById('squares'), body = document.body;

// ---------- where things are ----------
const span = n => [n === 1 ? 0 : 1.7 + (n - 2), n === 1 || n === 11 ? 1.7 : 1];
/** Square i on the board: its corner, size and the side of the board it is on. */
function cell(i) {
  const [row, col, side] = gridPos(i), [x, w] = span(col), [z, d] = span(row);
  return { x: x - HALF, z: z - HALF, w, d, side, cx: x + w / 2 - HALF, cz: z + d / 2 - HALF };
}
const OUT = { bottom: [0, 1], top: [0, -1], left: [-1, 0], right: [1, 0] };
/** Where the k-th of n pieces stands on square i. */
function spot(i, k = 0, n = 1, jailed = false) {
  const c = cell(i);
  if (i === 10) {
    if (jailed) return [c.x + 1.12 + (n > 1 ? (k % 2 - .5) * .42 : 0), c.z + .58 + (n > 2 ? (Math.floor(k / 2) - .5) * .4 : 0)];
    const along = [[.26, 1.42], [.85, 1.45], [1.4, 1.45], [.26, .85], [.26, .3], [.55, 1.45], [1.12, 1.45], [.26, .57]][n === 1 ? 0 : k % 8]; // just passing: round the ropes
    return [c.x + along[0], c.z + along[1]];
  }
  const sq = BOARD.squares[i], o = OUT[c.side] || [0, 0];
  let x = c.cx, z = c.cz + .1;
  if (sq.group) { x += o[0] * .2; z += c.side === 'bottom' ? .1 : c.side === 'top' ? -.05 : 0; } else if (o[0]) x += o[0] * .3; else z += .3;
  if (n > 1) { const a = 2 * Math.PI * k / n + .6, wide = o[0] ? [.42, .22] : c.side === 'corner' ? [.45, .4] : [.24, .4]; x += Math.cos(a) * wide[0]; z += Math.sin(a) * wide[1]; }
  return [x, z];
}

// ---------- shapes made here: simple solids with soft edges ----------
const kept = {};
const once = (k, make) => (kept[k] ||= make());
const solid = (geo, c, o) => { const m = new T.Mesh(geo, mat(c, o)); m.castShadow = m.receiveShadow = true; return m; };
const block = (w, d, h, r, c, bevel = .04, o) => solid(once(`b${[w, d, h, r, bevel]}`, () => slab(w, d, h, r, c, { bevel }).geometry), c, o);
const rod = (r, h, c, o) => solid(once(`r${[r, h]}`, () => new T.CylinderGeometry(r, r, h, 24).translate(0, h / 2, 0)), c, o);
const ball = (r, c, o) => solid(once(`o${r}`, () => new T.SphereGeometry(r, 28, 18)), c, o);
function cut(name, points, depth, c, bevel = .04, o) { // an outline with thickness, standing up
  return solid(once('c' + name, () => {
    const s = new T.Shape(points.map(p => new T.Vector2(...p)));
    return new T.ExtrudeGeometry(s, { depth, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 12 }).translate(0, 0, -depth / 2);
  }), c, o);
}
const gold = { metalness: 1, roughness: .24, clearcoat: 0, envMapIntensity: 3.2 };
const all = (...parts) => { const g = new T.Group(); g.add(...parts); return g; };
/** Everything that never moves becomes one mesh per material, so the phone has less to draw. */
function bake(group) {
  const by = new Map(); group.updateMatrixWorld(true);
  group.traverse(o => { if (o.isMesh) { if (!by.has(o.material)) by.set(o.material, []); const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); by.get(o.material).push(g); } });
  const out = new T.Group();
  for (const [m, geos] of by) { const mesh = new T.Mesh(mergeGeometries(geos), m); mesh.castShadow = mesh.receiveShadow = true; out.add(mesh); }
  return out;
}

const HOME = [[-.13, 0], [.13, 0], [.13, .15], [0, .29], [-.13, .15]], WALL = '#fffdf6', ROOF = '#3d6bff';
const house = () => all(put(cut('house', HOME, .2, WALL, .025), 0, .02, 0), ...[-1, 1].map(k => { const r = put(block(.225, .27, .035, .012, ROOF, .01), k * .083, .245, 0); r.rotation.z = -k * .82; return r; }));
function tower() { // two white blocks, windows all round and a blue roof
  const roof = put(solid(once('spire', () => new T.ConeGeometry(.27, .3, 4).rotateY(Math.PI / 4)), ROOF), 0, .87, 0);
  return all(block(.62, .27, .22, .03, WALL, .02), put(block(.34, .25, .5, .03, WALL, .02), 0, .22, 0), roof, put(block(.64, .29, .05, .03, ROOF, .015), 0, .2, 0),
    ...[-.2, 0, .2].map(x => put(block(.09, .3, .11, .02, '#63ccff', .008), x, .06, 0)), ...[.34, .53].flatMap(y => [-.08, .08].map(x => put(block(.08, .28, .11, .02, '#63ccff', .008), x, y, 0))));
}
const train = c => all(
  put(block(.86, .34, .09, .04, INK, .02), 0, .1, 0), put(rod(.15, .5, c), .33, .33, 0, 0, 1, 0, Math.PI / 2), put(block(.3, .36, .4, .05, c, .03), -.26, .17, 0), put(block(.38, .42, .06, .04, INK, .02), -.26, .57, 0),
  put(rod(.05, .2, INK), .22, .42, 0), put(rod(.075, .05, INK), .22, .6, 0), put(ball(.055, '#ffb52e', gold), .02, .49, 0),
  ...[-.28, .02, .28].flatMap(x => [.19, -.19].map(z => put(rod(.09, .05, '#ffb52e', gold), x, .1, z + (z > 0 ? 0 : -.05), 0, 1, Math.PI / 2))));
const wood = '#b8743a', stone = '#e3def0', water = { roughness: .12, clearcoat: 1 };
const lathe = (name, points, c, o) => solid(once('l' + name, () => new T.LatheGeometry(points.map(p => new T.Vector2(...p)), 40)), c, o);
// the Town Fair: a striped tent with a flag
const tent = () => all(...Array.from({ length: 12 }, (_, i) => { const a = i * Math.PI / 6; return put(solid(once('panel', () => new T.CylinderGeometry(.46, .5, .42, 3, 1, true, 0, Math.PI / 6).translate(0, .21, 0)), i % 2 ? '#fff8ea' : C.pnk, { side: T.DoubleSide }), 0, 0, 0, a); }),
  ...Array.from({ length: 12 }, (_, i) => put(solid(once('gore', () => new T.CylinderGeometry(.02, .6, .4, 3, 1, true, 0, Math.PI / 6).translate(0, .6, 0)), i % 2 ? '#fff8ea' : C.pnk, { side: T.DoubleSide }), 0, 0, 0, i * Math.PI / 6)),
  put(rod(.02, .3, INK), 0, .78, 0), put(block(.22, .02, .13, .008, '#ffcf24', .006), .12, .93, 0), put(block(.24, .06, .3, .02, INK, .01), 0, 0, .46));
// the Wind Farm: a white mast with three blades
const windmill = () => all(put(solid(once('mast', () => new T.CylinderGeometry(.045, .085, .8, 20).translate(0, .4, 0)), '#ffffff'), 0, 0, 0), ...[0, 1, 2].map(i => { const b = put(cut('blade', [[-.02, .04], [-.085, .16], [-.03, .44], [0, .47], [.035, .42], [.05, .1], [.02, .04]], .03, '#63ccff', .012), 0, .8, .1); b.rotation.z = i * Math.PI * 2 / 3 + .3; return b; }), put(ball(.07, '#ffcf24'), 0, .8, .1));
const watertower = () => all(...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => put(rod(.032, .4, INK), x * .17, 0, z * .17)), put(rod(.27, .34, '#2f9bff', water), 0, .38, 0), put(rod(.285, .04, INK), 0, .37, 0), put(solid(once('cap', () => new T.ConeGeometry(.34, .22, 32).translate(0, .11, 0)), C.red), 0, .72, 0));
// the two taxes: a broom lying on the street, and a fountain
const broom = () => all(put(rod(.035, .62, wood), 0, .3, 0), put(block(.34, .13, .09, .03, C.red, .015), 0, .23, 0), put(cut('bristles', [[-.15, .24], [.15, .24], [.23, 0], [-.23, 0]], .1, '#ffcf24', .02), 0, 0, 0));
const fountain = () => all(lathe('basin', [[0, .05], [.3, .05], [.33, .16], [.4, .16], [.36, 0], [0, 0]], stone), put(rod(.32, .1, '#63ccff', water), 0, .02, 0), put(rod(.055, .34, stone), 0, .05, 0), put(lathe('bowl', [[0, .02], [.05, 0], [.2, .1], [.17, .1], [0, .05]], stone), 0, .34, 0), put(rod(.16, .02, '#63ccff', water), 0, .41, 0),
  ...Array.from({ length: 6 }, (_, i) => put(solid(once('jet', () => new T.TubeGeometry(new T.QuadraticBezierCurve3(new T.Vector3(0, .42, 0), new T.Vector3(.12, .78, 0), new T.Vector3(.27, .12, 0)), 14, .018, 8)), '#9fdcff', water), 0, 0, 0, i * Math.PI / 3)));
const coins = n => all(...Array.from({ length: n }, (_, i) => put(rod(.2, .06, '#ffb52e', gold), Math.sin(i * 5) * .02, i * .068, Math.cos(i * 3) * .02)));
// the two decks: a letterbox for the Post, a speech bubble for the Rumours
const letterbox = () => all(put(rod(.05, .24, wood), 0, 0, 0), put(block(.62, .36, .2, .04, '#3d6bff', .02), 0, .22, 0), put(rod(.18, .6, '#3d6bff'), .3, .42, 0, 0, 1, 0, Math.PI / 2), put(block(.03, .27, .17, .01, INK, .006), .325, .28, 0),
  put(block(.36, .02, .22, .01, '#fff', .008), -.04, .27, .195), put(cut('flap', [[-.17, .22], [.17, .22], [0, .09]], .012, '#d9d3e6', .006), -.04, .27, .213), put(block(.035, .03, .3, .01, C.red, .008), .16, .42, .2), put(block(.15, .03, .1, .01, C.red, .008), .1, .66, .2));
const bubble = () => all(put(cut('bubble', [[-.34, .27], [-.42, .35], [-.42, .72], [-.34, .8], [.34, .8], [.42, .72], [.42, .35], [.34, .27], [-.02, .27], [-.24, .06], [-.2, .27]], .1, C.ora, .035), 0, 0, 0), ...[-.21, 0, .21].map(x => put(ball(.062, '#fff8ea'), x, .54, .085)));
const arrow = () => put(cut('arrow', [[-.72, 0], [-.28, .42], [-.28, .17], [.62, .17], [.62, -.17], [-.28, -.17], [-.28, -.42]], .12, '#3d6bff', .05), 0, .1, 0, 0, 1, -Math.PI / 2);
// Wrong Form!: a paper with a red cross stamped on it, lying back like the other flat shapes
const form = () => all(put(cut('paper', [[-.34, 0], [.34, 0], [.34, .7], [.14, .9], [-.34, .9]], .05, '#ffffff', .02), 0, 0, 0), put(cut('corner', [[.14, .9], [.34, .7], [.14, .7]], .02, '#cfc6e4', .008), 0, 0, .055), ...[[.7, -.14, .2], [.56, 0, .46], [.42, 0, .46]].map(([y, x, w]) => put(block(w, .02, .045, .008, '#a79fbd', .006), x, y, .052)),
  put(solid(once('stamp', () => new T.TorusGeometry(.17, .034, 12, 40)), C.red), .12, .24, .07), ...[-1, 1].map(k => { const l = put(solid(once('stroke', () => new T.CylinderGeometry(.032, .032, .2, 12)), C.red), .12, .24, .07); l.rotation.z = k * Math.PI / 4; return l; }));
// the Queue: ropes between brass posts, open in front, so whoever waits there is seen
function ropes() {
  const at = [[-.5, .5], [-.5, 0], [-.5, -.5], [0, -.5], [.5, -.5], [.5, 0], [.5, .5]];
  const rope = once('rope', () => new T.TubeGeometry(new T.QuadraticBezierCurve3(new T.Vector3(-.25, 0, 0), new T.Vector3(0, -.26, 0), new T.Vector3(.25, 0, 0)), 16, .032, 10));
  return all(block(1.16, 1.16, .05, .08, '#c9b8f5', .02), ...at.flatMap(([x, z]) => [put(rod(.09, .04, '#ffb52e', gold), x, .05, z), put(rod(.034, .5, '#ffb52e', gold), x, .05, z), put(ball(.06, '#ffb52e', gold), x, .58, z)]),
    ...at.slice(1).map(([x, z], i) => put(solid(rope, C.red), (x + at[i][0]) / 2, .5, (z + at[i][1]) / 2, x === at[i][0] ? Math.PI / 2 : 0)));
}

// ---------- the print: drawn afresh when a street changes hands, a rent changes or the language does ----------
const wide = () => boardEl.clientWidth > 560; // a phone gets bigger figures and no names
// a long name goes on two lines in a narrow square, split at its soft hyphen or else after a vowel near its middle
function halve(word) {
  if (word.includes('\u00ad')) return word.split('\u00ad').map((x, i, all) => (i < all.length - 1 ? x + '-' : x));
  if (word.length < 9) return [word];
  const half = word.length / 2, at = [...word].map((ch, i) => i).filter(i => i > 3 && i < word.length - 2 && /[aeiouyаеёиоуыэюя]/i.test(word[i - 1]) && !/[aeiouyаеёиоуыэюяйьъ]/i.test(word[i])).sort((a, b) => Math.abs(a - half) - Math.abs(b - half))[0];
  return at ? [word.slice(0, at) + '-', word.slice(at)] : [word];
}
function words(ctx, text, w, max, min, weight, lines, split) {
  const parts = text.split(' ').flatMap(x => (split ? halve(x) : [x.replace(/\u00ad/g, '')]));
  for (let s = max; ; s *= .94) {
    ctx.font = `${weight} ${s}px "Golos Text"`;
    const out = []; let line = '';
    for (const p of parts) { const next = !line ? p : line.endsWith('-') ? line.slice(0, -1) + p : `${line} ${p}`; if (line && ctx.measureText(next).width > w) { out.push(line); line = p; } else line = next; }
    out.push(line);
    if (s <= min || (out.length <= lines && out.every(l => ctx.measureText(l).width <= w))) return [out, s];
  }
}
function drawPrint(ctx, W) {
  const u = W / SIZE, names = wide(), px = v => v * u;
  const text = (str, x, y, w, max, o = {}) => {
    const [ls, s] = words(ctx, str, px(w), px(max), px(max * .5), o.weight || 700, o.lines || 1, o.split);
    ctx.fillStyle = o.color || INK; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (o.halo) { ctx.strokeStyle = INK; ctx.lineJoin = 'round'; ctx.lineWidth = s * .2; ls.forEach((l, i) => ctx.strokeText(l, px(x), px(y) + (i - (ls.length - 1) / 2) * s * 1.06)); }
    ls.forEach((l, i) => ctx.fillText(l, px(x), px(y) + (i - (ls.length - 1) / 2) * s * 1.06));
  };
  const box = (x, z, w, d, c) => { ctx.fillStyle = c; ctx.fillRect(px(x), px(z), px(w), px(d)); };
  box(0, 0, SIZE, SIZE, INK);
  // the middle: a park with paths, and the game's name
  const m = 1.7, n = SIZE - 2 * m; box(m + .02, m + .02, n - .04, n - .04, FIELD);
  ctx.save(); ctx.beginPath(); ctx.rect(px(m + .02), px(m + .02), px(n - .04), px(n - .04)); ctx.clip();
  ctx.strokeStyle = '#d6f0e1'; ctx.lineWidth = px(.62); for (const r of [2.55, 5.4]) { ctx.beginPath(); ctx.arc(px(HALF), px(HALF + .55), px(r), 0, 7); ctx.stroke(); }
  ctx.fillStyle = '#a7dabf'; ctx.beginPath(); ctx.arc(px(HALF), px(HALF + .55), px(2.05), 0, 7); ctx.fill();
  ctx.restore();
  ctx.font = `400 ${px(1)}px "Dela Gothic One"`; const brand = t('site.monopoly'), bw = ctx.measureText(brand).width; ctx.font = `400 ${Math.min(px(1.15), px(1) * px(6.6) / bw)}px "Dela Gothic One"`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineWidth = px(.2); ctx.strokeStyle = FIELD; ctx.fillStyle = RIMC; ctx.strokeText(brand, px(HALF), px(SIZE - m - .85)); ctx.fillText(brand, px(HALF), px(SIZE - m - .85));

  BOARD.squares.forEach((sq, i) => {
    const c = cell(i), x = c.x + HALF, z = c.z + HALF, g = .018, pr = state.game && state.game.props[i];
    const ground = pr && pr.mortgaged ? '#cfc9da' : sq.type === 'chance' ? '#ffe3bd' : sq.type === 'chest' ? '#d3e3ff' : c.side === 'corner' ? '#e3f5ea' : PAPER;
    box(x + g, z + g, c.w - 2 * g, c.d - 2 * g, ground);
    const side = c.side === 'left' || c.side === 'right', name = sqShort(i);
    if (sq.type === 'go') { text(name, x + .85, z + .36, 1.5, names ? .4 : .46, { color: '#2447c9', weight: 900 }); text('+200', x + .85, z + 1.44, 1.4, .3, { color: '#0b7a4b', weight: 900 }); }
    else if (sq.type === 'jail') { if (names) { text(t('mono.visit1') + ' ' + t('mono.visit2'), x + .95, z + 1.47, 1.45, .2, { weight: 700 }); } }
    else if (sq.type === 'parking' || sq.type === 'gotojail') { if (names) text(name, x + .85, z + 1.42, 1.5, .24, { weight: 800, color: sq.type === 'gotojail' ? '#b3200c' : INK }); }
    if (!sq.price && sq.type !== 'tax') return;
    // the price for sale, the rent once it's owned, on the owner's colour
    const amount = sq.type === 'tax' ? sq.amount : pr ? (pr.mortgaged ? '—' : rentNow(i)) : sq.price, tag = names ? .25 : .38;
    const sx = x + (c.side === 'right' && sq.group ? .36 : 0), sw = side && sq.group ? 1.34 : c.w, tz = side ? z + .8 : c.side === 'bottom' ? z + 1.53 : z + .17, th = names ? .32 : .4;
    if (pr) { box(sx + g, tz - th / 2, sw - 2 * g, th - (side ? .02 : 0), pr.mortgaged ? '#8c85a0' : colorOf(pr.owner)); }
    text(String(amount), sx + sw / 2, tz, sw - .1, tag, pr ? { color: '#fff', weight: 900, halo: 1 } : { weight: 800, color: sq.type === 'tax' ? '#b3200c' : INK });
    if (!names) return;
    if (sq.group) { if (side) text(name, sx + sw / 2, z + .34, 1.24, .23, { lines: 2 }); else text(name, x + .5, c.side === 'bottom' ? z + .87 : z + .84, .95, .225, { lines: 3, split: true }); }
    else if (sq.type === 'railway' && !side) text(name, x + .5, z + (c.side === 'bottom' ? 1.16 : 1.42), .95, .2, { lines: 2, split: true });
    else if (sq.type === 'railway') text(name, x + .85, z + .55, 1.6, .2);
  });
}

// ---------- the board and what stands on it ----------
const world = new T.Group(); world.visible = false; scene.add(world);
const onTop = new T.Group(); onTop.position.y = TOP; world.add(onTop);
let print = null, built = false, canvas = null, up = false, drawnKey = '';
const marks = new Map(), homes = new Map(), pawns = new Map(); // square -> owner's block; square -> buildings; player -> piece
let dice = [], speedDie = null, decks = {}, pot = null, halo = null;

const LEAN = -.95; // flat shapes lean back, to face whoever looks down at the board
function build() {
  built = true;
  const base = slab(SIZE + 2 * RIM, SIZE + 2 * RIM, TOP, .55, RIMC, { bevel: .1 }); world.add(base);
  world.add(put(block(SIZE + .16, SIZE + .16, .06, .12, INK, .02), 0, TOP - .045, 0));
  const still = new T.Group();
  BOARD.squares.forEach((sq, i) => {
    const c = cell(i), o = OUT[c.side], at = (thing, x, z, s = 1, ry = 0, rx = 0) => still.add(put(all(thing), x, 0, z, ry, s, rx));
    if (sq.group) at(o[0] ? block(.34, .97, .07, .04, GROUPS[sq.group], .018) : block(.97, .34, .07, .04, GROUPS[sq.group], .018), c.cx - o[0] * (c.w / 2 - .18), c.cz - o[1] * (c.d / 2 - .18));
    // drawings of the flat board, as things: at the back of their square, so pieces stand in front
    const bx = c.cx, bz = o ? (o[0] ? c.cz - .12 : c.side === 'bottom' ? c.z + .5 : c.z + .85) : c.cz;
    const inner = o && o[0] ? c.cx - o[0] * .36 : bx;
    if (sq.type === 'railway') at(train({ 5: C.red, 15: C.blu, 25: C.grn, 35: C.vio }[i]), inner, o[0] ? c.z + .24 : bz + .1, o[0] ? .8 : .92);
    if (sq.type === 'utility') at(i === 12 ? windmill() : watertower(), inner, bz + .1, i === 12 ? .82 : .8, 0, -.35);
    if (sq.type === 'chance') at(bubble(), inner, bz + .24, .92, 0, LEAN);
    if (sq.type === 'chest') at(letterbox(), inner, bz + .1, .95, 0, -.3);
    if (sq.type === 'tax') at(i === 4 ? broom() : fountain(), inner, bz + (i === 4 ? .22 : 0), .95, i === 4 ? -.35 : 0, i === 4 ? LEAN : 0);
    if (sq.type === 'go') at(arrow(), c.cx, c.cz + .04, 1);
    if (sq.type === 'jail') at(ropes(), c.x + 1.12, c.z + .58);
    if (sq.type === 'parking') at(tent(), c.cx - .05, c.cz - .12, 1.08, .1);
    if (sq.type === 'gotojail') at(form(), c.cx, c.cz + .2, .95, .12, LEAN);
  });
  onTop.add(bake(still));
  // a little town at the far side of the park
  const paint = (wall, roof) => ({ red: wall, ink: roof });
  for (const [n, x, z, s, ry, p] of [['house', -2.2, -2.45, .8, .3, paint(C.red, INK)], ['house', -.85, -2.75, .92, .05, paint(C.blu, '#ffcf24')], ['house', .55, -2.6, .8, -.12, paint(C.yel, C.red)], ['house', 1.85, -2.5, .84, -.35, paint(C.pnk, INK)],
    ['tree', -3.2, -2.75, .8], ['tree', -1.5, -1.95, .5], ['tree', 1.2, -1.95, .55], ['tree', 2.95, -2.9, .85], ['tree', 3.6, -2.2, .6], ['tree', -3.8, -2.1, .55], ['tree', 3.85, 3.1, .8], ['tree', -3.85, 3.05, .85], ['tree', -3.3, 3.7, .55], ['tree', 3.35, 3.75, .6]]) onTop.add(put(piece(n, p || {}), x, 0, z, ry || 0, s));
  for (const [name, x, c, ry] of [['chance', -3.05, C.ora, .22], ['chest', 3.05, '#3d6bff', -.22]]) {
    const g = new T.Group(); onTop.add(put(g, x, 0, .55, ry));
    g.add(block(1.5, 2.0, .07, .16, '#fff', .02), ...Array.from({ length: 5 }, (_, i) => put(block(1.24, 1.74, .055, .14, i === 4 ? c : i % 2 ? '#fff' : '#efe8fa', .018), Math.sin(i * 7) * .015, .07 + i * .058, 0, Math.sin(i * 3) * .03)));
    g.add(name === 'chance' ? put(bubble(), .02, .44, .56, 0, 1.2, -Math.PI / 2) : put(letterbox(), 0, .4, .2, 0, 1.35, -.35));
    decks[name] = { x, z: .55, ry, c };
  }
  dice = [0, 1].map(k => { const d = new T.Group(), die = piece('die'); die.position.y = -.5; d.add(die); d.scale.setScalar(.92); onTop.add(d); return d; });
  speedDie = new T.Group(); speedDie.add(put(block(.86, .86, .86, .2, C.red, .12), 0, -.43, 0)); speedDie.visible = false; onTop.add(speedDie);
  halo = put(solid(new T.TorusGeometry(.4, .055, 14, 56), '#ffffff'), 0, .07, 0, 0, 1, -Math.PI / 2); halo.visible = false; halo.castShadow = false; onTop.add(halo);
  pot = new T.Group(); onTop.add(pot);
}

// ---------- keeping up with the game ----------
const drop1 = (o, y, ms = 480, delay = 0) => { const end = o.position.y; o.visible = !delay; go(ms, k => { o.visible = true; o.position.y = end + (1 - k) * y; }, ease.bounce, delay); };
async function repaint() {
  const key = JSON.stringify([lang, wide(), state.game.props, state.game.order.map(colorOf)]);
  if (key === drawnKey) return;
  drawnKey = key;
  const letters = BOARD.squares.map((_, i) => sqShort(i)).join('');
  await Promise.all([700, 800, 900].map(w => document.fonts.load(`${w} 20px "Golos Text"`, letters + '0')).concat(document.fonts.load('20px "Dela Gothic One"', t('site.monopoly')))).catch(() => {});
  if (key !== drawnKey || !state || !state.game) return; // something newer is on its way
  const next = decal(SIZE, SIZE, wide() ? 210 : 130, drawPrint); next.position.y = TOP + .018; next.material.envMapIntensity = .25;
  if (print) { world.remove(print); print.material.map.dispose(); print.material.dispose(); print.geometry.dispose(); }
  print = next; world.add(print); touch();
}
function sync() {
  const g = state.game;
  repaint();
  BOARD.squares.forEach((sq, i) => {
    if (!sq.price) return;
    const pr = g.props[i], c = cell(i), o = OUT[c.side], paint = pr ? colorOf(pr.owner) : null, was = marks.get(i);
    if ((was && was.paint) !== (paint || undefined)) { // the owner's block on the rim
      if (was) { onTop.remove(was.obj); marks.delete(i); }
      if (paint) { const obj = put(block(o[0] ? .3 : .84, o[0] ? .84 : .3, .2, .08, paint, .04), c.cx + o[0] * (c.w / 2 + .25), -.01, c.cz + o[1] * (c.d / 2 + .25)); onTop.add(obj); marks.set(i, { obj, paint }); if (up) drop1(obj, 2); }
    }
    const n = (pr && pr.houses) || 0, had = homes.get(i) || { n: 0, objs: [] };
    if (n !== had.n) {
      for (const x of had.objs) onTop.remove(x);
      const sx = c.cx - (o[0] || 0) * (c.w / 2 - .18), sz = c.cz - o[1] * (c.d / 2 - .18);
      const objs = n === 5 ? [put(tower(), sx, .06, sz, o[0] ? Math.PI / 2 : 0)] : Array.from({ length: n }, (_, k) => { const d = (k - (n - 1) / 2) * .245; return put(house(), sx + (o[0] ? 0 : d), .06, sz + (o[0] ? d : 0), 0, .8); });
      for (const x of objs) onTop.add(x);
      if (up && n > had.n) (n === 5 ? objs : objs.slice(had.n)).forEach(x => drop1(x, 2.4, 620, body.classList.contains('board-close') ? 350 : 0)); // the camera is on its way there
      homes.set(i, { n, objs });
    }
  });
  const coinsN = state.settings.freeParking ? Math.min(9, Math.ceil((g.pot || 0) / 60)) : 0;
  if (pot.userData.n !== coinsN) { pot.userData.n = coinsN; pot.clear(); if (coinsN) { const c = cell(20); pot.add(put(coins(coinsN), c.x + 1.32, 0, c.z + .4)); if (coinsN > 4) pot.add(put(coins(coinsN - 3), c.x + 1.34, 0, c.z + .86)); } }
  for (const [pid, w] of pawns) if (!g.players[pid] || g.players[pid].bankrupt || w.paint !== colorOf(pid)) { onTop.remove(w.obj); pawns.delete(pid); }
  for (const pid of g.order) if (!pawns.has(pid) && !gp(pid).bankrupt) { const paint = colorOf(pid), obj = piece('pawn', { red: paint }, .52); onTop.add(obj); pawns.set(pid, { obj, paint, x: null, z: null }); }
  place();
}
const stood = {}; // how a player's square was shared last time, to move only who has to
function place() {
  if (!state || !state.game) return;
  const g = state.game, by = {};
  for (const pid of g.order) { const w = pawns.get(pid); if (w && !w.busy) (by[`${shownPos[pid] ?? gp(pid).pos}${gp(pid).inJail && (shownPos[pid] ?? gp(pid).pos) === 10 ? 'j' : ''}`] ||= []).push(pid); }
  for (const [key, pids] of Object.entries(by)) pids.forEach((pid, k) => {
    const w = pawns.get(pid), [x, z] = spot(parseInt(key, 10), k, pids.length, key.endsWith('j'));
    if (stood[pid] === `${x},${z}` && w.x === x) return;
    stood[pid] = `${x},${z}`;
    const from = w.x === null ? null : [w.obj.position.x, w.obj.position.z]; w.x = x; w.z = z;
    if (!from) { w.obj.position.set(x, 0, z); return; }
    go(240, p => { if (!w.busy && w.x === x && w.z === z) { w.obj.position.set(from[0] + (x - from[0]) * p, 0, from[1] + (z - from[1]) * p); } }, ease.out);
  });
  const turn = g.turn && state.phase === 'playing' ? pawns.get(g.turn.pid) : null;
  halo.visible = !!turn; if (turn) { halo.material = mat(turn.paint, { roughness: .4 }); follow = turn; }
  touch();
}
let follow = null;

// ---------- moves, dice, cards: each promise ends when the thing has come to rest, or at once when skipped ----------
let hurry = []; // what ends the animations on the screen
function play(ms, fn, e) {
  return new Promise(done => {
    let over = false; const end = () => { if (!over) { over = true; hurry = hurry.filter(x => x !== end); fn(1); touch(); done(); } };
    hurry.push(end);
    go(ms, k => { if (!over) fn(k); }, e).then(end);
    setTimeout(end, ms + 700); // a hidden tab draws nothing: never hold the game up
  });
}
function hop(pid, from, to, ms, high) {
  const w = pawns.get(pid); if (!w) return Promise.resolve();
  const b = spot(to, 0, 1, to === 10 && gp(pid).inJail), a = [w.obj.position.x, w.obj.position.z]; w.busy = true;
  return play(ms, k => { w.obj.position.set(a[0] + (b[0] - a[0]) * k, Math.sin(Math.PI * k) * high, a[1] + (b[1] - a[1]) * k); w.obj.scale.y = .52 * (1 + Math.sin(Math.PI * k) * .12); }, high > 1 ? ease.io : ease.lin)
    .then(() => { w.busy = false; w.x = b[0]; w.z = b[1]; });
}
const FACE = { 1: [0, 0], 2: [-Math.PI / 2, 0], 3: [0, Math.PI / 2], 4: [0, -Math.PI / 2], 5: [Math.PI / 2, 0], 6: [Math.PI, 0] }; // [x, z] turns that bring a face up
const Q = (x, y, z) => new T.Quaternion().setFromEuler(new T.Euler(x, y, z, 'YXZ')), UP = new T.Vector3(0, 1, 0);
function roll(r, animate) {
  const three = r.speed !== null && r.speed !== undefined;
  speedDie.visible = three; if (three) speedFace(r.speed);
  [...dice, ...(three ? [speedDie] : [])].forEach((d, k, list) => {
    const yaw = (Math.random() - .5) * .7, [x, z] = d === speedDie ? [0, 0] : FACE[r.dice[k]];
    const end = new T.Quaternion().setFromAxisAngle(UP, yaw).multiply(Q(x, 0, z)), at = [(k - (list.length - 1) / 2) * 1.3, .55 + (k % 2 ? .22 : -.12)];
    const rest = d === speedDie ? .43 : .46, axis = new T.Vector3(.5 + Math.random(), .3, -.8 - Math.random()).normalize(), spin = new T.Quaternion(), turns = (2 + k * .4) * Math.PI * 2;
    const pose = p => { const f = 1 - (1 - p) ** 2.2, left = 1 - f; d.position.set(at[0] + left * 3.4, rest + Math.abs(Math.cos(Math.PI * 2.5 * f)) * left * 2.6 + (p < 1 ? left * .35 : 0), at[1] + left * 3.2); d.quaternion.copy(spin.setFromAxisAngle(axis, turns * left)).multiply(end); };
    if (animate) play(900 + k * 110, pose, ease.lin); else { pose(1); touch(); }
  });
}
let shownSpeed;
function speedFace(v) {
  if (shownSpeed === v) return; shownSpeed = v;
  const old = speedDie.userData.face; if (old) speedDie.remove(old);
  const draw = img => { if (shownSpeed !== v) return; const f = decal(.72, .72, 180, (ctx, w) => { if (img) ctx.drawImage(img, w * .06, w * .06, w * .88, w * .88); else { ctx.fillStyle = '#fff'; ctx.font = `900 ${w * .66}px "Golos Text"`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('+' + v, w / 2, w * .54); } }); f.position.y = .445; speedDie.add(f); speedDie.userData.face = f; touch(); };
  if (!SPEED_FACE[v]) return draw(null);
  const img = new Image(); img.onload = () => draw(img); img.src = 'data:image/svg+xml,' + encodeURIComponent(SPEED_FACE[v].replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" '));
}
// the top card lifts off its deck and turns towards you; the page then shows what it says
function draw(deck) {
  const d = decks[deck]; if (!d || calm) return;
  const c = block(1.24, 1.74, .055, .14, d.c, .018); onTop.add(c);
  play(520, k => { c.position.set(d.x * (1 - k * .8), .45 + k * 3.4, d.z + k * 1.2); c.rotation.set(k * .9, d.ry * (1 - k) + k * Math.PI * 2, 0, 'YXZ'); c.scale.setScalar(1 + k * .5); if (k === 1) onTop.remove(c); }, ease.out);
}

// ---------- the page over the canvas: squares to press, faces over the pieces ----------
/** The CSS matrix that lays a w by h box on four points of the screen (its corners, clockwise from the top left). */
function lay(w, h, [a, b, c, d]) {
  const dx1 = b[0] - c[0], dx2 = d[0] - c[0], sx = a[0] - b[0] + c[0] - d[0], dy1 = b[1] - c[1], dy2 = d[1] - c[1], sy = a[1] - b[1] + c[1] - d[1], det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det, i = (dx1 * sy - sx * dy1) / det;
  return `matrix3d(${[(b[0] - a[0] + g * b[0]) / w, (b[1] - a[1] + g * b[1]) / w, 0, g / w, (d[0] - a[0] + i * d[0]) / h, (d[1] - a[1] + i * d[1]) / h, 0, i / h, 0, 0, 1, 0, a[0], a[1], 0, 1].map(v => +v.toFixed(9)).join()})`;
}
const P = new T.Vector3(); let laid = '', fades = [0, 0];
function overlay() {
  if (!up || !world.visible) return;
  const ox = canvas.offsetLeft, oy = canvas.offsetTop, right = ox + canvas.clientWidth, bottom = oy + canvas.clientHeight, w = boardEl.clientWidth, h = boardEl.clientHeight, on = (x, y, z) => { const p = project(P.set(x, y, z)); return [p[0] + ox, p[1] + oy]; };
  const m = lay(w, h, [on(-HALF, TOP, -HALF), on(HALF, TOP, -HALF), on(HALF, TOP, HALF), on(-HALF, TOP, HALF)]);
  if (m !== laid) { laid = m; squares.style.transform = m; }
  for (const [pid, { obj }] of pawns) {
    const el = document.querySelector(`#tokens [data-token="${pid}"]`); if (!el) continue;
    const [x, y] = on(obj.position.x, TOP + obj.position.y + .98, obj.position.z), near = (on(obj.position.x + 1, TOP + obj.position.y + .98, obj.position.z)[0] - x) / w * 13.3; // 1 with the whole board in view
    const spot = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -62%) scale(${Math.max(1, near).toFixed(2)})`;
    if (el.spot !== spot || !el.style.transform) el.style.transform = el.spot = spot;
    const seen = x - ox > fades[0] / 2 && right - x > fades[1] / 2 && y - oy > 12 && bottom - y > 12;
    el.style.opacity = seen ? '' : '0'; // a piece outside the close view: no face floating beside the board
  }
  if (follow && halo.visible) halo.position.set(follow.obj.position.x, .07, follow.obj.position.z);
}
onFrame.push(overlay);

// ---------- the camera: the whole board, or the part of it zoom.js asks for ----------
const WHOLE = [[-HALF - RIM, 0, -HALF - RIM], [HALF + RIM, .9, HALF + RIM]];
// The canvas is larger than the board's place, so nothing that sticks out is cut off. In the close view its sides
// fade out, but not where they reach the edge of the screen, as on a phone.
function spread() {
  const at = boardEl.getBoundingClientRect(), room = [at.left, innerWidth - at.right];
  const [x, y] = boardEl.clientWidth > 560 || Math.min(...room) > 70 ? [60, 60] : [10, 24];
  Object.assign(canvas.style, { left: `${-x}px`, top: `${-y}px`, width: `calc(100% + ${2 * x}px)`, height: `calc(100% + ${2 * y}px)` });
  fades = room.map(r => r - x < 12 ? 0 : x > 20 ? 40 : 24);
  canvas.style.setProperty('--fade-left', `${fades[0]}px`); canvas.style.setProperty('--fade-right', `${fades[1]}px`);
}
function look(p, glide = 900) {
  spread();
  const box = p ? [[p.x - HALF, 0, p.y - HALF], [p.x + p.size - HALF, .9, p.y + p.size - HALF]] : WHOLE;
  frame({ el: boardEl, box, dir: [0, p ? 1.9 : 2.35, 1], glide });
}

// ---------- on and off ----------
const api = { update: () => { if (BOARD && state && state.game) sync(); }, place, step: (pid, a, b, ms) => hop(pid, a, b, ms, .42), leap: (pid, a, b, ms) => hop(pid, a, b, ms, 2.6), skip: () => { for (const f of [...hurry]) f(); }, dice: roll, draw, look };
const floor = () => getComputedStyle(body).getPropertyValue('--floor').trim();
const viewBtn = document.getElementById('viewBtn');
let run = 0;
async function on() {
  const me = ++run; body.classList.add('board-soon');
  canvas.className = 'board-canvas'; spread();
  try {
    while (!BOARD || !state || !state.game) { await new Promise(r => setTimeout(r, 60)); if (me !== run) return; }
    await load(['die', 'house', 'tree', 'pawn']); if (me !== run) return;
    if (!built) build();
    drawnKey = ''; sync(); roll(state.game.lastDice || { dice: [6, 5], speed: state.settings.turbo ? 'mr' : null }, false);
    while (!print) { await new Promise(r => setTimeout(r, 30)); if (me !== run) return; }
  } catch (e) { console.warn('No 3D board:', e.message); if (me === run) off(); return; }
  body.classList.add('board-3d'); boardEl.prepend(canvas); world.visible = true; up = true; view3d = api; laid = ''; // eslint-disable-line no-global-assign
  floorC.set(floor()); light.ext = 9.2; light.at = new T.Vector3(); // the shadows stay put while the camera moves
  look(null, 0);
  sync(); // the game may have moved on while the board was being made
  let n = 0; const shown = () => { if (++n < 2) return touch(); onFrame.splice(onFrame.indexOf(shown), 1); requestAnimationFrame(() => body.classList.remove('board-soon')); }; onFrame.push(shown); touch();
  setTimeout(() => body.classList.remove('board-soon'), 1500);
  store.set(SEEN_KEY, 'yes');
}
function off() {
  run++; up = false; world.visible = false; light.at = null; api.skip(); view3d = null; // eslint-disable-line no-global-assign
  body.classList.remove('board-3d', 'board-soon'); squares.style.transform = ''; canvas?.remove();
  if (state && state.game && BOARD) { for (const el of document.querySelectorAll('#tokens .token')) el.style.transform = el.style.opacity = ''; renderTokens(); fitNames(); }
}
const wanted = () => store.get(FLAT_KEY) !== 'on';
function button(there) { viewBtn.classList.toggle('hidden', !there); viewBtn.classList.toggle('on', wanted()); viewBtn.setAttribute('aria-pressed', String(wanted())); }
viewBtn.onclick = () => { store.set(FLAT_KEY, wanted() ? 'on' : null); button(true); wanted() ? on() : off(); };
duringGame({
  show(c) { canvas = c; button(true); if (wanted()) on(); else body.classList.remove('board-soon'); },
  hide() { off(); canvas.className = 'table-3d'; canvas.style.cssText = ''; button(false); for (const [pid, w] of pawns) { onTop.remove(w.obj); pawns.delete(pid); } },
  fail() { store.set(SEEN_KEY, null); off(); button(false); },
});
let was = wide();
new ResizeObserver(() => { if (up && wide() !== was) { was = wide(); api.update(); } }).observe(boardEl);
