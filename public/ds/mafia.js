// Mafia's own table in 3D while a game runs. Everyone is a pawn in the colour of their seat; a piece
// shows a role only when the whole table may see it. What to draw comes from tableView() in app.js,
// which holds nothing secret; the names, buttons and every word stay in the page.
import { scene, light, floorC, load, disc, piece, put, frame, onFrame, project, T, C, go, ease, touch } from './stage.js';
import { duringGame } from './switch3d.js';
import { ROLE_PIECES, roleFigure } from './roles.js';

const SEAT = 4.05, TOP = .5, TALL = 1.12; // as on the lobby's table
const el = document.getElementById('table');
const group = new T.Group(), props = new T.Group(), seats = new Map(), tokens = new Map();
let built = false, shown = false, extras = false, first = true, mood = null, middle = null, tags = null;

const DAY = { key: light.key, sky: light.sky, env: light.env, keyC: light.keyC.clone(), skyC: light.skyC.clone(), dir: light.dir.clone() };
const NIGHT = { key: 1.5, sky: .8, env: .16, keyC: new T.Color('#b4c2ff'), skyC: new T.Color('#9aa2ff'), dir: new T.Vector3(5, 9, -3) };

function build() {
  if (built) return; built = true;
  const cloth = disc(3.1, .06, C.ivo, { roughness: .9 }); cloth.position.y = TOP - .03;
  group.add(disc(5, TOP, '#4744db'), cloth, props);
  tags = document.createElement('div'); tags.className = 'seat-tags game-tags';
}

// ---------- day and night: the light, and the page's floor with it ----------
const cssFloor = () => new T.Color(getComputedStyle(document.body).getPropertyValue('--floor').trim());
function setMood(night) {
  const to = night ? NIGHT : DAY, from = { key: light.key, sky: light.sky, env: light.env, keyC: light.keyC.clone(), skyC: light.skyC.clone(), dir: light.dir.clone() };
  document.body.style.removeProperty('--floor');
  const a = floorC.clone(), b = cssFloor(), turn = mood = {}; // a later change takes over from this one
  const step = t => {
    if (mood !== turn) return;
    for (const k of ['key', 'sky', 'env']) light[k] = from[k] + (to[k] - from[k]) * t;
    for (const k of ['keyC', 'skyC', 'dir']) light[k].copy(from[k]).lerp(to[k], t);
    floorC.copy(a).lerp(b, t);
    if (t < 1) document.body.style.setProperty('--floor', `#${floorC.getHexString()}`); else document.body.style.removeProperty('--floor');
  };
  if (first) step(1); else { step(0); go(1100, step); }
}

// ---------- the middle of the table ----------
function setMiddle(name) {
  if (middle?.name === name) return;
  const old = middle?.obj;
  if (old) go(260, t => { old.scale.setScalar(Math.max(.001, (1 - t) * old.userData.s)); if (t === 1) props.remove(old); });
  middle = { name, obj: null };
  if (!name) return;
  const o = name === 'moon' ? put(piece('moon'), 0, TOP + 1.12, 0, .2, 1.65)
    : name === 'mafia' ? put(piece('mafioso'), 0, TOP + .03, 0, .1, 1.7)
    : put(piece('hat'), 0, TOP + .05, 0, .75, 1.1);
  const s = o.userData.s = o.scale.x; middle.obj = o; props.add(o);
  if (first) return;
  o.scale.setScalar(.001); go(520, t => o.scale.setScalar(Math.max(.001, s * t)), ease.back, 220);
}

// ---------- the players ----------
const at = (a, r = SEAT) => [Math.cos(a) * r, Math.sin(a) * r];
// someone who is out lies on their back, head slanting towards the middle
function lay(w, t) {
  const [x, z] = at(w.angle), turn = x < -.1 ? -.95 : .95;
  w.obj.rotation.set(-Math.PI / 2 * .93 * t, turn * t, 0, 'YXZ');
  w.obj.position.set(x + Math.sin(turn) * .85 * t, TOP + .42 * TALL * t, z + Math.cos(turn) * .85 * t);
}
function stand(w, p) {
  if (w.obj) group.remove(w.obj);
  w.obj = p.role && extras ? roleFigure(p.role, p.paint) : piece('pawn', { red: p.alive ? p.paint : '#8f89ab' });
  w.obj.scale.setScalar(TALL); group.add(w.obj); lay(w, w.down);
}
function drawSeats(view) {
  for (const [id, w] of seats) if (!view.players.some(p => p.id === id)) { group.remove(w.obj, w.mark); w.tag.remove(); seats.delete(id); }
  for (const p of view.players) {
    let w = seats.get(p.id); const look = `${p.role && extras ? p.role : 'pawn'}:${p.alive}:${p.paint}`;
    if (!w) {
      w = { down: p.alive ? 0 : 1, look, alive: p.alive, angle: p.angle, tag: document.createElement('span'), mark: disc(.78, .06, C.yel, { roughness: .6 }) };
      w.mark.castShadow = false; w.mark.visible = false; group.add(w.mark); tags.append(w.tag); seats.set(p.id, w); stand(w, p);
    }
    w.angle = p.angle;
    if (w.alive !== p.alive) {
      w.alive = p.alive; const from = w.down, to = p.alive ? 0 : 1;
      go(700, t => { w.down = from + (to - from) * t; lay(w, w.down); if (t === 1 && w.look !== look) { w.look = look; stand(w, p); } }, ease.bounce, first ? 0 : 500);
    } else if (w.look !== look && !(w.down > 0 && w.down < 1)) { w.look = look; stand(w, p); } else lay(w, w.down);
    const mark = p.selected ? C.red : p.speaking ? C.yel : null, [x, z] = at(p.angle);
    w.mark.visible = !!mark; w.mark.position.set(x, TOP - .02, z);
    if (mark) w.mark.material = markMat(mark);
    if (p.speaking && !w.speaking) { const o = w.obj; go(560, t => { if (w.obj === o && !w.down) o.position.y = TOP + Math.sin(Math.PI * t) * .9; }, ease.lin); }
    w.speaking = p.speaking;
    w.tag.textContent = nameInLang(p.name);
    w.tag.className = ['seat-tag', p.me && 'me', !p.alive && 'out', p.speaking && 'now', !p.connected && 'away'].filter(Boolean).join(' ');
  }
  tags.classList.toggle('many', view.players.length > 6);
}
const markMats = {};
const markMat = c => markMats[c] ||= disc(.1, .1, c, { roughness: .6 }).material;

// ---------- votes: a wooden token in the voter's colour in front of the one they vote for ----------
// turned like a piece of draughts, not a poker chip: nobody bets here
const TOKEN = [[0, 0], [.32, 0], [.355, .014], [.37, .04], [.37, .066], [.355, .092], [.325, .104], [.285, .104], [.262, .092], [.248, .066], [.225, .058], [.13, .058], [.1, .07], [.07, .092], [.035, .1], [0, .102]];
let tokenShape = null;
function token(c) {
  tokenShape ||= new T.LatheGeometry(TOKEN.map(p => new T.Vector2(...p)), 56);
  const m = new T.Mesh(tokenShape, markMat(c)); m.castShadow = m.receiveShadow = true;
  return m;
}
function drawVotes(view) {
  const piles = {}, seen = new Set();
  if (extras) for (const [voter, target] of Object.entries(view.votes)) {
    const v = view.players.find(p => p.id === voter), to = view.players.find(p => p.id === target);
    if (!v) continue;
    seen.add(voter);
    const n = piles[target] = (piles[target] ?? -1) + 1; let c = tokens.get(voter);
    if (!c) { const [x, z] = at(v.angle, 3.2); c = { obj: put(token(v.paint), x, TOP + 1.6, z) }; tokens.set(voter, c); props.add(c.obj); }
    const [x, z] = to ? at(to.angle, 2.62) : [0, 0], y = TOP + .04 + n * .103, key = `${target}:${n}`;
    if (c.key === key) continue;
    c.key = key; const from = c.obj.position.clone(), o = c.obj;
    go(480, t => { if (c.key === key) o.position.set(from.x + (x - from.x) * t, from.y + (y - from.y) * t + Math.sin(Math.PI * t) * .7, from.z + (z - from.z) * t); });
  }
  for (const [id, c] of tokens) if (!seen.has(id)) { props.remove(c.obj); tokens.delete(id); }
}

// ---------- drawing what the page knows ----------
let night = null;
function draw() {
  if (!shown) return;
  const view = window.tableView?.(); if (!view) return;
  if (night !== view.night) { night = view.night; setMood(night); }
  setMiddle(view.phase === 'vote' ? null : view.night ? extras ? 'moon' : null : view.phase === 'ended' && view.winner === 'mafia' && extras ? 'mafia' : 'hat');
  drawSeats(view); drawVotes(view);
  look(); first = false; touch();
}

// ---------- the camera, and where the page puts its labels ----------
let looked = '';
function look() {
  const wide = window.seatsAround(), room = wide ? window.seatRoom() : null, key = `${room}`; if (key === looked) return;
  looked = key; light.ext = 8;
  const inset = room || [14, 34, 14, 10]; // left, top, right, bottom: room for the labels
  frame({ el, box: wide ? [[-4.75, 0, -4.4], [4.75, 2.1, 4.75]] : [[-4.9, 0, -4.7], [4.9, 2.3, 4.9]], dir: [0, wide ? .78 : 1.05, 1], rect: () => {
    const r = el.getBoundingClientRect(), bottom = wide ? r.bottom : r.top + parseFloat(getComputedStyle(el).paddingTop);
    return { left: r.left + inset[0], top: r.top + inset[1], right: r.right - inset[2], bottom: bottom - inset[3] };
  } });
}
const v = new T.Vector3(), OFF = [30, 36]; // the canvas reaches this far out of its place (.table-3d)
/** The middle of a player's piece in #table, and half its size, in CSS pixels. */
function point(id) {
  const w = seats.get(id); if (!w || !shown) return null;
  const [x, z] = at(w.angle), foot = project(v.set(x, TOP, z + .5 * TALL)), head = project(v.set(x, TOP + 2 * TALL, z)), h = (foot[1] - head[1]) / 2;
  return { x: foot[0] - OFF[0], y: (foot[1] + head[1]) / 2 - OFF[1], w: h * .62, h };
}
/** Above `n` tokens in the middle of the table. */
function middleAt(n) { if (!shown) return null; const [x, y] = project(v.set(0, TOP + (n || 0) * .103 + .1, -.4)); return { x: x - OFF[0], y: y - OFF[1] }; }
function placeTags() {
  if (!shown) return;
  if (window.seatsAround()) { tags.hidden = true; window.layoutSeats(); return; }
  tags.hidden = false;
  const all = [...seats.values()].map(w => {
    const [x, z] = at(w.angle), [px, py] = project(v.set(x, TOP + (w.down ? 1 : 2.15) * TALL, z)); return { el: w.tag, x: px, y: py, w: w.tag.offsetWidth / 2, h: w.tag.offsetHeight + 2 };
  }).sort((a, b) => b.y - a.y);
  all.forEach((a, i) => { a.x = Math.min(Math.max(a.x, a.w + OFF[0]), el.clientWidth + OFF[0] - a.w); for (const b of all.slice(0, i)) if (Math.abs(a.x - b.x) < a.w + b.w + 2 && Math.abs(a.y - b.y) < a.h) a.y = b.y - a.h; });
  for (const t of all) t.el.style.transform = `translate(${t.x}px, ${t.y}px) translate(-50%, -100%)`;
}
onFrame.push(placeTags);

function end() {
  shown = false; mood = null; night = null; looked = ''; first = true;
  document.body.style.removeProperty('--floor'); el.classList.remove('has-3d'); tags?.remove(); window.layoutSeats?.();
}
window.MafiaTable = { draw, point, middle: middleAt };
// the page moves the table when it gets narrow (seatsAround() in app.js): aim again right away, not at the next move
matchMedia('(min-width: 1101px)').addEventListener('change', draw);
duringGame({
  show(canvas) {
    build(); shown = true; first = true; el.prepend(canvas); el.append(tags); el.classList.add('has-3d'); scene.add(group);
    draw();
    // the same files for everyone, whatever their role
    if (!extras) load(ROLE_PIECES).then(() => { extras = true; draw(); }).catch(e => console.warn('Some pieces are missing:', e.message));
  },
  hide() {
    end(); scene.remove(group);
    for (const w of seats.values()) { group.remove(w.obj, w.mark); w.tag.remove(); } seats.clear();
    for (const c of tokens.values()) props.remove(c.obj); tokens.clear();
    if (middle?.obj) props.remove(middle.obj); middle = null;
    Object.assign(light, { key: DAY.key, sky: DAY.sky, env: DAY.env }); light.keyC.copy(DAY.keyC); light.skyC.copy(DAY.skyC); light.dir.copy(DAY.dir);
  },
  fail: end,
});
