// The round table on a game's welcome screen and in its lobby: the game's pieces stand in the
// middle, and friends sit down around them as they join. The players come from the lobby's own
// list (#lobbyPlayers, drawn by the game's script) and from `state`, the room that script keeps.
// Without 3D the still picture stays, and the list says the same in words.
import { scene, light, floorC, mount, load, disc, piece, put, frame, onFail, onFrame, project, hold, warm, T, C, go, ease, touch, calm } from './stage.js';
import { COLORS, PIECES, hero } from './games.js';

const game = document.body.className.match(/\bon-(\w+)/)[1];
const SEAT = 4.05, TOP = .5; // how far from the middle the friends sit, and the table's height
const stages = Object.fromEntries([...document.querySelectorAll('.table-stage')].map(el => [el.dataset.stage, el]));
const list = document.getElementById('lobbyPlayers');

// ---------- a colour for everyone at the table, the same on the piece and in the list ----------
const NEAR = { mafia: C.blu, poker: C.grn, spy: C.pnk, tycoon: C.yel, kingdoms: C.sky }; // too close to the game's own colour
const PAINTS = [C.red, C.blu, C.grn, C.pnk, C.yel, C.sky, C.vio, C.ora, C.ivo, C.ink, '#0e8f8a', '#9a5b33', '#c9c4d6'].filter(c => c !== NEAR[game]);
export const paints = new Map(); // player id -> colour
function people() {
  const room = typeof state === 'undefined' ? null : state; // the page script's room
  if (!room || !room.me) return null;
  for (const id of paints.keys()) if (!room.players.some(p => p.id === id)) paints.delete(id);
  for (const p of room.players) {
    if (p.piece) paints.set(p.id, p.piece); // Tycoon: everyone picks their own
    else if (!paints.has(p.id)) paints.set(p.id, PAINTS.find(c => ![...paints.values()].includes(c)) || C.ivo);
  }
  return { ...room, seats: seatsFor(room) };
}
// a few free seats show that there's room for more
const seatsFor = r => Math.min(r.maxPlayers, Math.max(4, r.minPlayers, r.players.length + (r.players.length >= r.minPlayers ? 1 : 0)));
export { people };

function paintList(room) {
  [...list.querySelectorAll('li:not(.empty)')].forEach((li, i) => { const p = room.players[i]; if (p) li.style.setProperty('--seat', paints.get(p.id)); });
}

// ---------- the table ----------
const table = new T.Group(), pawns = new Map(); // player id -> { at, el, obj, ready, ... }
let ready3d = false, free = [], tags = null, view = null, middle = null;

function setUp() {
  const top = disc(5, TOP, COLORS[game]), cloth = disc(3.1, .06, C.ivo, { roughness: .9 }); cloth.position.y = TOP - .03;
  middle = hero(game); middle.scale.setScalar(1.22); middle.position.set(game === 'spy' ? -.2 : 0, TOP + .05, game === 'poker' ? -.1 : 0);
  table.add(top, cloth, middle); scene.add(table);
  tags = document.createElement('div'); tags.className = 'seat-tags';
}
const angle = (i, n) => Math.PI / 2 + i / n * Math.PI * 2; // seat 0 is the nearest one: yours
function sit(o, a, y = TOP) { o.position.set(Math.cos(a) * SEAT, y, Math.sin(a) * SEAT); }

function seatEveryone(room) {
  const n = room.seats, mine = Math.max(0, room.players.findIndex(p => p.id === room.me.id)), order = [...room.players.slice(mine), ...room.players.slice(0, mine)];
  for (const [id, w] of pawns) if (!room.players.some(p => p.id === id)) leave(id, w);
  order.forEach((p, i) => {
    const a = angle(i, n), paint = paints.get(p.id); let w = pawns.get(p.id);
    if (w && w.paint !== paint) { table.remove(w.obj); w.obj = stand(paint); sit(w.obj, w.a); w.paint = paint; }
    if (!w) {
      w = { obj: stand(paint), el: tag(), paint, a, ready: p.ready }; pawns.set(p.id, w); sit(w.obj, a); w.obj.visible = false;
      const obj = w.obj; go(620, t => { obj.visible = true; obj.position.y = TOP + (1 - t) * 5; }, ease.bounce, 90 * i);
    } else if (Math.abs(w.a - a) > .001) { const from = w.a, obj = w.obj; w.a = a; go(500, t => sit(obj, from + (a - from) * t, obj.position.y)); }
    if (p.ready && !w.ready) hop(w.obj);
    w.ready = p.ready;
    w.el.textContent = p.name;
    w.el.className = ['seat-tag', p.id === room.me.id && 'me', p.ready && 'ready', !p.connected && 'away'].filter(Boolean).join(' ');
  });
  for (const o of free) table.remove(o);
  free = Array.from({ length: n - order.length }, (_, i) => { const o = disc(.62, .05, '#ffffff', { transparent: true, opacity: .38 }); o.castShadow = false; sit(o, angle(order.length + i, n), TOP - .02); table.add(o); return o; });
  tags.classList.toggle('many', n > 6);
  touch();
}
function stand(paint) { const o = piece('pawn', { red: paint }, 1.12); table.add(o); return o; }
function tag() { const el = document.createElement('span'); tags.append(el); return el; }
function leave(id, w) { pawns.delete(id); w.el.remove(); go(260, t => { w.obj.position.y = TOP + t * 5; w.obj.scale.setScalar(1.12 * (1 - t * .6)); if (t === 1) { table.remove(w.obj); touch(); } }, t => t * t); }
function hop(o) { if (!calm) go(520, t => { o.position.y = TOP + Math.sin(Math.PI * t) * .9; }, ease.lin); }

// names float over the pieces
const at = new T.Vector3();
function placeTags() {
  if (view !== 'lobby') return;
  const all = [...pawns.values()].map(({ obj, el }) => {
    el.hidden = !obj.visible; at.copy(obj.position); at.y += 1.95;
    const [x, y] = project(at); return { el, x, y, w: el.offsetWidth / 2, h: el.offsetHeight + 2 };
  }).sort((a, b) => b.y - a.y);
  // at a full table a name moves up when it would lie on its neighbour's
  all.forEach((a, i) => { for (const b of all.slice(0, i)) if (Math.abs(a.x - b.x) < a.w + b.w + 2 && Math.abs(a.y - b.y) < a.h) a.y = b.y - a.h; });
  for (const { el, x, y } of all) el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
}

// ---------- a running game's own 3D ----------
// There is one stage per page, so a game with a table of its own borrows it: show(canvas) puts the
// canvas on the page and its things in the scene, hide() takes them out, fail() is called if 3D stops.
let own = null, playing = false;
export function duringGame(o) { own = o; update(); }

// ---------- one table, two places: the welcome screen and the lobby ----------
const floor = () => getComputedStyle(document.body).getPropertyValue('--floor').trim();
function moveTo(name) {
  if (view) stages[view].classList.remove('has-3d');
  view = name;
  const el = stages[name]; el.prepend(canvas); el.append(tags); tags.hidden = name !== 'lobby';
  el.classList.toggle('has-3d', ready3d); floorC.set(floor());
  for (const { obj } of pawns.values()) obj.visible = name === 'lobby'; for (const o of free) o.visible = name === 'lobby';
  look();
}
function look() {
  if (!view) return;
  const lobby = view === 'lobby'; light.ext = 8;
  frame({ el: stages[view], box: lobby ? [[-5.1, 0, -4.9], [5.1, 2.5, 5]] : [[-5.1, 0, -4.4], [5.1, 1.6, 5]], dir: [0, lobby ? 1.05 : .92, 1] });
}
function update() {
  const now = ['home', 'lobby'].find(id => document.body.classList.contains('ds') && !document.getElementById(id).classList.contains('hidden')) || null;
  const room = now === 'lobby' ? people() : null;
  if (room) paintList(room);
  if (!ready3d) return;
  if (!now) { // a game is running
    if (view) { stages[view].classList.remove('has-3d'); canvas.remove(); view = null; }
    if (own && !playing) { playing = true; table.visible = false; tags.hidden = true; own.show(canvas); }
    return;
  }
  if (playing) { playing = false; own.hide(); table.visible = true; }
  if (now !== view) moveTo(now);
  if (room) seatEveryone(room);
}
// the lobby's list is redrawn whenever something changes in the room; the screens swap with it
new MutationObserver(update).observe(list, { childList: true });
for (const id of ['home', 'lobby']) new MutationObserver(update).observe(document.getElementById(id), { attributes: true, attributeFilter: ['class'] });

const canvas = document.createElement('canvas'); canvas.className = 'table-3d';
async function start() {
  if (navigator.connection?.saveData) return;
  stages.home.prepend(canvas); floorC.set(floor());
  try { mount(canvas); await load([...PIECES[game], 'pawn']); } catch (e) { console.warn('No 3D here, the pictures stay:', e.message); canvas.remove(); return; }
  setUp();
  let gone = false;
  onFail(() => { gone = true; ready3d = false; if (playing) own.fail(); for (const el of Object.values(stages)) el.classList.remove('has-3d'); canvas.remove(); tags.remove(); });
  await warm().catch(() => {}); // without it the first frame just takes longer
  if (gone) return;
  addEventListener('scroll', () => hold(), { passive: true });
  onFrame.push(placeTags);
  // the picture goes once a frame is on the screen
  onFrame.push(function once() { onFrame.splice(onFrame.indexOf(once), 1); requestAnimationFrame(() => { ready3d = true; if (view) stages[view].classList.add('has-3d'); }); });
  ready3d = true; update();
}
update();
start();
// the running game's own letters, so they don't swap in under the players when it starts
addEventListener('load', () => setTimeout(() => document.fonts.load('15px Geist', 'aя'), 2000));
