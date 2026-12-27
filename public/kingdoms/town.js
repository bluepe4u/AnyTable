// Draws a city's town from its plan (plan.js): the hill, the streets and the square, the wall with
// its gate, water at the harbours, and what stands between the districts. The districts themselves
// are table3d.js's. The same city looks the same to everyone.
import { T, mat } from '../ds/stage.js';
import { edgeOf, between, dice } from './plan.js';

const COLOR = { edge: '#5fae4e', grass: '#8bcd6d', pave: '#ecc995', street: '#fff1d8', rim: '#d9ad74', water: '#46aef0', foam: '#d9f3ff', garden: '#79c25c', earth: '#d29b68', square: '#f6dfc2', joint: '#dcb98d', hedge: '#4f9f46', stone: '#e6d6c2' };
const PLOT = { sacred: COLOR.garden, open: COLOR.garden, work: COLOR.earth, stone: COLOR.stone };
const plain = c => mat(c, { roughness: .8, clearcoat: 0 });
const phone = matchMedia('(pointer: coarse)').matches; // the stage draws no finer than two pixels to one there

const brick = new T.BoxGeometry(1, 1, 1).translate(0, .5, 0);
const part = (geometry, color) => ({ geometry, material: plain(color), matrix: new T.Matrix4() });
const tower = [part(new T.CylinderGeometry(.085, .1, .34, 14).translate(0, .17, 0), '#f7ead0'), part(new T.ConeGeometry(.135, .2, 16).translate(0, .43, 0), '#e2743c')];
// a town has some twenty trees, so they are much simpler than the site's own piece
const leaves = new T.LatheGeometry([[0, 1.28], [.27, .86], [.17, .86], [.38, .54], [.25, .54], [.48, .2], [0, .2]].reverse().map(q => new T.Vector2(...q)), 14);
const box = (w, h, d, x, y, z, color, tilt = 0) => part(new T.BoxGeometry(w, h, d).rotateX(tilt).translate(x, y, z), color);
// a market stall with a striped awning
const stall = [
  box(.62, .2, .24, 0, .1, .02, '#a9683a'), box(.5, .07, .16, 0, .23, .04, '#ffb80f'),
  ...[-.29, .29].map(x => box(.04, .5, .04, x, .25, .14, '#1b1530')), ...[-.29, .29].map(x => box(.04, .6, .04, x, .3, -.12, '#1b1530')),
  ...[-2, -1, 0, 1, 2].map(i => box(.15, .035, .46, i * .15, .58, .03, i % 2 ? '#fff3dc' : '#f2402b', .32)),
];
const tree = [part(leaves, '#0b9a5e'), part(new T.CylinderGeometry(.12, .12, .24, 8).translate(0, .1, 0), '#1b1530')];

/** The meshes of a model, to draw many copies of it at once. */
export function partsOf(model) {
  const parts = [];
  model.updateMatrixWorld(true);
  model.traverse(o => { if (o.isMesh) parts.push({ geometry: o.geometry, material: o.material, matrix: o.matrixWorld.clone() }); });
  return parts;
}

// a closed soft line through points, on a canvas or a three.js path
function soft(g, pts) {
  const half = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  g.moveTo(...half(pts.at(-1), pts[0]));
  pts.forEach((p, i) => g.quadraticCurveTo(...p, ...half(p, pts[(i + 1) % pts.length])));
  return g;
}
// a rounded, slightly uneven line round the whole town
function outline(p, grow, seed, uneven) {
  const rnd = dice(seed), a = (p.right - p.left) / 2 + grow, b = (p.bottom - p.top) / 2 + grow, cx = (p.left + p.right) / 2, cy = (p.top + p.bottom) / 2;
  return Array.from({ length: 28 }, (_, i) => {
    const t = i / 28 * Math.PI * 2, k = 1 + (rnd() - .5) * uneven, bulge = v => Math.sign(v) * Math.sqrt(Math.abs(v));
    return [cx + bulge(Math.cos(t)) * a * k, cy + bulge(Math.sin(t)) * b * k];
  });
}

/**
 * `at(x, y, height)` turns the plan's pixels into a place on the table, `y` is the height of the
 * ground, `s` a building's width there and `lean` how far things tip back towards the camera.
 * `pieces` are the parts (partsOf) of houses, wall, bridge, gate and fountain, one unit wide.
 */
export function drawTown(p, { at, y, s, lean, pieces, seed }) {
  const town = new T.Group(), own = [], w = p.w, rnd = dice(seed + 'x');
  const harbours = p.taken.filter(q => edgeOf[q.kind] === 'water'), out = q => q.side < 0 ? -1 : 1;

  // ---------- copies of the pieces ----------
  const copies = new Map(), O = new T.Matrix4(), tip = new T.Matrix4().makeRotationX(-lean), turn = new T.Matrix4();
  const stand = (parts, x, py, size, ry = 0) => {
    O.makeScale(s * size, s * size, s * size).setPosition(at(x, py, y)).multiply(tip).multiply(turn.makeRotationY(ry));
    for (const p of parts) copies.set(p, [...copies.get(p) || [], O.clone().multiply(p.matrix)]);
  };
  const put = (name, ...where) => stand(pieces[name], ...where);
  const many = (geometry, material, matrices) => {
    const m = new T.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((x, i) => m.setMatrixAt(i, x));
    m.castShadow = m.receiveShadow = true; town.add(m); own.push(m);
  };

  // ---------- the hill the town stands on ----------
  const land = outline(p, w * .16, seed, .035);
  const o = at(0, 0, y).clone(), kx = (at(p.W, 0, y).x - o.x) / p.W, kz = (at(0, p.H, y).z - o.z) / p.H; // table units in a pixel
  const shape = soft(new T.Shape(), land.map(([x, q]) => [o.x + x * kx, -(o.z + q * kz)]));
  const hill = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: .16, bevelSize: .05, bevelThickness: .05, bevelSegments: 4, curveSegments: 6 }), plain(COLOR.edge));
  hill.rotation.x = -Math.PI / 2; hill.position.y = y - .23; hill.receiveShadow = hill.castShadow = true;
  town.add(hill); own.push(hill.geometry);

  // ---------- the ground, painted ----------
  const R = phone ? 2 : Math.min(3, Math.max(2, devicePixelRatio)), m = w * .4, canvas = document.createElement('canvas');
  canvas.width = (p.W + 2 * m) * R; canvas.height = (p.H + 2 * m) * R;
  const c = canvas.getContext('2d');
  c.scale(R, R); c.translate(m, m); c.lineCap = c.lineJoin = 'round';
  const fill = (pts, color) => { c.beginPath(); soft(c, pts); c.fillStyle = color; c.fill(); };
  const line = (path, wide, color) => { c.beginPath(); path(); c.lineWidth = wide; c.strokeStyle = color; c.stroke(); };
  const blob = (x, q, a, b, color, id) => {
    const r = dice(seed + id);
    fill(Array.from({ length: 11 }, (_, i) => { const t = i / 11 * Math.PI * 2, k = .92 + r() * .22; return [x + Math.cos(t) * a * k, q + Math.sin(t) * b * k]; }), color);
  };
  c.beginPath(); soft(c, land); c.clip();
  c.fillStyle = COLOR.grass; c.fillRect(-m, -m, p.W + 2 * m, p.H + 2 * m);
  fill(outline(p, -w * .1, seed + 'i', .03), COLOR.pave);
  for (const q of p.taken) if (PLOT[edgeOf[q.kind]]) blob(q.x, q.y - w * .3, w * .68, w * .52, PLOT[edgeOf[q.kind]], q.x);
  // a street along the feet of every row, a lane on either side of the square, and the way out through the gate
  const sq = p.square, foot = p.name * .5 + w * .06, gate = { x: p.rows === 2 ? sq.x : sq.x + p.cell / 2, y: p.bottom - w * .02 };
  const rows = Array.from({ length: p.rows }, (_, k) => [...p.slots, { ...sq, y: sq.y + w * .3 }].filter(q => q.row === k).sort((a, b) => a.i - b.i));
  const street = r => () => {
    c.moveTo(r[0].x - w * .1, r[0].y + foot);
    for (let i = 1; i < r.length; i++) { const a = r[i - 1], b = r[i], x = (a.x + b.x) / 2; c.bezierCurveTo(x, a.y + foot, x, b.y + foot, b.x + (i === r.length - 1 ? w * .1 : 0), b.y + foot); }
  };
  const lanes = () => {
    for (const e of [-1, 1]) for (let k = 0; k + 1 < p.rows; k++) {
      const x = sq.x + e * p.cell / 2, a = rows[k][0].y, b = rows[k + 1][0].y;
      c.moveTo(x, a + foot); c.bezierCurveTo(x + e * w * .12, a + (b - a) * .4, x - e * w * .12, a + (b - a) * .7, x, b + foot);
    }
  };
  const road = () => { c.moveTo(gate.x, rows.at(-1)[0].y + foot); c.lineTo(gate.x, gate.y + w * .6); }; // straight on from a lane or the square
  const ways = [...rows.map(street), lanes, road], wide = Math.max(w * .24, p.name + 5);
  for (const way of ways) line(way, wide + w * .07, COLOR.rim);
  for (const way of ways) line(way, wide, COLOR.street);
  // the ground between the streets round a plot
  const block = q => {
    const above = q.row ? rows[q.row - 1][q.i].y + foot + wide / 2 : q.y - w * .95, below = q.y + foot - wide / 2, half = (p.cell - wide) / 2 - w * .07;
    return { x: q.x, y: (above + below) / 2 + (q.row ? 0 : w * .03), a: half, b: (below - above) / 2 - w * .07 };
  };
  const patch = ({ x, y: q, a, b }, grow, color) => { c.beginPath(); c.roundRect(x - a - grow, q - b - grow, 2 * (a + grow), 2 * (b + grow), w * .16 + grow); c.fillStyle = color; c.fill(); };
  for (const q of p.free) { q.block = block(q); patch(q.block, w * .03, COLOR.hedge); patch(q.block, 0, COLOR.garden); }
  // the market square: paving stones in rings round the fountain
  const market = block({ ...rows[1].find(q => !p.slots.includes(q)), x: sq.x });
  patch(market, w * .05, COLOR.rim); patch(market, 0, COLOR.square);
  c.save(); c.beginPath(); c.roundRect(market.x - market.a, market.y - market.b, 2 * market.a, 2 * market.b, w * .16); c.clip();
  c.strokeStyle = COLOR.joint; c.lineWidth = Math.max(.6, w * .014);
  for (let k = 1; k < 6; k++) {
    const r0 = w * (.12 + k * .13), n = 6 + k * 5;
    c.beginPath(); c.ellipse(market.x, market.y, r0, r0 * .86, 0, 0, Math.PI * 2); c.stroke();
    for (let i = 0; i < n; i++) { const t = (i + k % 2 / 2) / n * Math.PI * 2, r1 = r0 + w * .13; c.beginPath(); c.moveTo(market.x + Math.cos(t) * r0, market.y + Math.sin(t) * r0 * .86); c.lineTo(market.x + Math.cos(t) * r1, market.y + Math.sin(t) * r1 * .86); c.stroke(); }
  }
  c.restore();
  // a bay reaches in to each harbour
  for (const q of harbours) {
    const e = out(q), far = e < 0 ? p.left - w : p.right + w;
    const bay = grow => { const a = q.x - e * (w * .5 + grow), t = q.y - w * .74 - grow, b = q.y + w * .04 + grow; return [[a, t + w * .16], [a + e * w * .25, t], [far, t - w * .1], [far, b + w * .12], [a + e * w * .3, b], [a - e * w * .02, b - w * .18]]; };
    fill(bay(w * .05), COLOR.foam); fill(bay(0), COLOR.water);
  }
  const map = new T.CanvasTexture(canvas); map.colorSpace = T.SRGBColorSpace; map.anisotropy = 8;
  const ground = new T.Mesh(new T.PlaneGeometry((p.W + 2 * m) * kx, (p.H + 2 * m) * kz), new T.MeshStandardMaterial({ map, transparent: true, roughness: .8, envMapIntensity: .4, polygonOffset: true, polygonOffsetFactor: -2 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(o.x + p.W / 2 * kx, y + .032, o.z + p.H / 2 * kz); ground.receiveShadow = true;
  town.add(ground); own.push(map, ground.geometry, ground.material);

  // ---------- the town wall, open at the gate and the water ----------
  const round = soft(new T.Path(), outline(p, -w * .02, seed + 'i', .03)), N = Math.round(round.getLength() / (w * .15)), pts = round.getSpacedPoints(N);
  const open = pts.slice(0, N).map((a, i) => {
    const x = (a.x + pts[i + 1].x) / 2, q = (a.y + pts[i + 1].y) / 2;
    return harbours.some(z => Math.abs(q - (z.y - w * .34)) < w * .52 && (x - z.x) * out(z) > 0) || (Math.abs(x - gate.x) < w * .3 && q > p.bottom - w * .5);
  });
  const from = open.indexOf(true), runs = [[]]; // there's always a gate
  for (let k = 1; k <= N; k++) { const i = (from + k) % N; if (open[i]) runs.push([]); else runs.at(-1).push(i); }
  const bricks = [], turned = new T.Quaternion(), up = new T.Vector3(0, 1, 0);
  for (const i of runs.filter(r => r.length > 5).flat()) { // a shorter bit would stand there alone
    const a = at(pts[i].x, pts[i].y, y).clone(), b = at(pts[i + 1].x, pts[i + 1].y, y), long = a.distanceTo(b), tall = s * (pts[i].y > (p.top + p.bottom) / 2 ? .13 : .24); // low in front, so it hides nothing
    turned.setFromAxisAngle(up, -Math.atan2(b.z - a.z, b.x - a.x)); a.lerp(b, .5);
    bricks.push(new T.Matrix4().compose(a, turned, new T.Vector3(long * 1.06, tall, s * .085)));
    a.y += tall; bricks.push(new T.Matrix4().compose(a, turned, new T.Vector3(long * .55, s * .055, s * .085)));
    if (i % 9 === 4) stand(tower, pts[i].x, pts[i].y, 1);
  }
  many(brick, tower[0].material, bricks);
  put('gate', gate.x, gate.y + w * .06, .46, .12);

  // ---------- what stands between the districts ----------
  put('fountain', market.x, market.y + w * .14, .56);
  for (const e of [-1, 1]) {
    put('houses', market.x + e * market.a * .52, market.y - market.b * .62, .4, e < 0 ? .25 : -.2);
    stand(stall, market.x + e * market.a * .72, market.y + market.b * .84, .42, e * -.45);
    stand(tree, market.x + e * market.a * .88, market.y - market.b * .1, .17);
  }
  const mid = (p.cols - 1) / 2;
  for (const r of rows) for (let i = 0; i + 1 < r.length; i++) {
    const a = r[i], b = r[i + 1], x = (a.x + b.x) / 2, q = (a.y + b.y) / 2 - w * .24, how = a.kind && b.kind ? between(a.kind, b.kind) : 'houses';
    const lane = a.row > 0 && (i === mid || i + 1 === mid); // only a gateway or a bridge may stand on a lane
    if (how === 'bridge') put('bridge', x, q + w * .16, .36);
    else if (how === 'wall') put('wall', x, q - w * .06, .5);
    else if (lane) continue;
    else if (how === 'trees') { stand(tree, x - w * .05, q, .3); stand(tree, x + w * .08, q + w * .1, .2); }
    else if (a.kind || b.kind) put('houses', x, q, .36, i % 2 ? .3 : -.1);
  }
  // a free plot is a garden with small houses or a grove, so a young city is a town too
  for (const { block: { x, y: q, a, b } } of p.free) {
    const spot = (dx, dy) => [x + dx * a, q + dy * b], flip = rnd() < .5 ? -1 : 1;
    if (rnd() < .68) {
      put('houses', ...spot(-.34 * flip, -.12), .56, flip * .15); put('houses', ...spot(.36 * flip, .62), .52, flip * -.12);
      stand(tree, ...spot(.62 * flip, -.35), .27); stand(tree, ...spot(-.62 * flip, .66), .25); stand(tree, ...spot(-.22 * flip, .78), .15);
    } else for (const [dx, dy, k] of [[-.55, -.3, .3], [.1, -.5, .36], [.62, -.1, .28], [-.2, .35, .3], [-.7, .6, .2], [.45, .65, .27]]) stand(tree, ...spot(dx * flip, dy), k);
  }
  // small houses along the back wall, trees outside the wall
  const back = rows[0];
  for (let i = 0; i + 1 < back.length; i++) put('houses', (back[i].x + back[i + 1].x) / 2 + (rnd() - .5) * w * .1, Math.min(back[i].y, back[i + 1].y) - w * .62, .42, .1);
  for (const [x, q] of outline(p, w * .1, seed, .035)) {
    const wet = harbours.some(z => (x - z.x) * out(z) > 0 && Math.abs(q - z.y + w * .3) < w * .75);
    if (rnd() < .42 && Math.abs(x - gate.x) > w * .5 && !wet) stand(tree, x, q, .13 + rnd() * .1);
  }
  for (const [{ geometry, material }, matrices] of copies) many(geometry, material, matrices);

  return { town, dispose: () => own.forEach(x => x.dispose()) };
}
