// The running game on the 3D table of the welcome screen and the lobby. The magnifying glass points
// at whoever is asking or accused, votes lie in front of the voters, and at the end of a round the
// spy steps out next to a card with the location. It draws only what #spySeats says (spy.js), and
// that knows who the spy is only once the round is over.
// Without 3D the flat table on the page stays, and only the colours come from here.
import { T, C, scene, floorC, disc, slab, decal, piece, put, go, ease, touch, frame, project, onFrame } from '/ds/stage.js';
import { COLORS } from '/ds/games.js';
import { people, paints } from '/ds/table.js';
import { duringGame } from '/ds/switch3d.js';

const SEAT = 4.05, TOP = .5, LENS = 1.55; // as in table.js; LENS: from the middle to the lens
// at the end of a round: the spy on the lens to the left of the card, the handle towards the front
const SPY = [-1.95, .7], TURN = 2.42;
const box = document.getElementById('spyTable'), seatsEl = document.getElementById('spySeats');
const ON = TOP + .38; // standing on the lens
let on = false, table = null, glass, ring, card = null;
const pawns = new Map(); // player id -> { obj, chip, paint, key, el }

const seatOf = el => { const x = +el.style.getPropertyValue('--x'), z = +el.style.getPropertyValue('--y'); return [x, z]; };
const is = (el, c) => el.classList.contains(c);

function setUp() {
  table = new T.Group();
  const cloth = disc(3.1, .06, C.ivo, { roughness: .9 }); cloth.position.y = TOP - .03;
  glass = new T.Group(); glass.position.y = TOP + .24;
  glass.add(put(piece('magnifier'), LENS, 0, 0, Math.PI, 1.55));
  ring = disc(.95, .06, C.yel); ring.visible = false;
  table.add(disc(5, TOP, COLORS.spy), cloth, glass, ring);
}

// One movement per thing: a new one takes over from where the old one is.
function glide(w, to, ms = 560, hop = 0) {
  const o = w.obj, from = o.position.clone(), run = w.run = (w.run || 0) + 1;
  go(ms, t => { if (w.run === run) { o.position.lerpVectors(from, to, t); o.position.y += Math.sin(Math.PI * t) * hop; } });
}
function turnGlass(a, lens) {
  const w = turnGlass, run = w.run = (w.run || 0) + 1, from = glass.rotation.y, by = ((a - from) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI, x0 = glass.position.x, z0 = glass.position.z;
  go(800, t => { if (w.run === run) { glass.rotation.y = from + by * t; glass.position.x = x0 + (lens[0] - x0) * t; glass.position.z = z0 + (lens[1] - z0) * t; } }, ease.back);
}

let last = '';
function update() {
  const room = people();
  if (!room || !room.game) return;
  const els = [...seatsEl.children];
  for (const el of document.querySelectorAll('#game [data-pid]')) el.style.setProperty('--seat', paints.get(el.dataset.pid));
  if (!on) return;
  const stage = document.getElementById('game').dataset.stage;
  // draw again only when something on the table is different
  const now = JSON.stringify([stage, document.documentElement.lang, stage === 'reveal' && room.game.round.location, els.map(el => [el.dataset.pid, paints.get(el.dataset.pid), el.className.replace(/ (placed|speaking|pick)/g, ''), el.style.getPropertyValue('--x')])]);
  if (now === last) { place(); return; }
  last = now;

  for (const [id, w] of pawns) if (!els.some(el => el.dataset.pid === id)) { table.remove(w.obj, w.chip); pawns.delete(id); }
  const winners = els.filter(el => is(el, 'first'));
  let about = null;
  for (const el of els) {
    const id = el.dataset.pid, [x, z] = seatOf(el), spy = is(el, 'spy'), paint = spy ? C.ink : paints.get(id);
    let w = pawns.get(id);
    const fresh = !w;
    if (!w) { w = { obj: new T.Group(), chip: new T.Group(), key: '' }; pawns.set(id, w); table.add(w.obj, w.chip); w.obj.position.set(x * SEAT, TOP, z * SEAT); }
    w.el = el;
    if (w.paint !== paint) { w.obj.clear(); w.obj.add(piece('pawn', { red: paint }, 1.12)); w.paint = paint; }
    const asking = is(el, 'asking'), accused = is(el, 'accused'), first = is(el, 'first');
    if (asking || accused) about = el;
    // the accused and the spy stand on the lens, the winners in the middle, everyone else at their seat
    const at = accused ? [x * LENS, z * LENS, ON] : spy ? [...SPY, ON] : first ? [(winners.indexOf(el) - (winners.length - 1) / 2) * Math.min(1.7, 5 / winners.length), 0, TOP + .5] : [x * SEAT, z * SEAT, TOP];
    const key = at.join() + asking;
    if (w.key !== key) { const to = new T.Vector3(at[0], at[2], at[1]); if (fresh) w.obj.position.copy(to); else glide(w, to, 620, .9); w.key = key; }
    // a vote: red for "yes, the spy", green for "no", dark for a secret one
    const colour = is(el, 'yes') ? C.red : is(el, 'no') ? C.grn : room.game.round.stage === 'final' && room.game.round.final.voted.includes(id) ? C.ink : null;
    if (w.vote !== colour) {
      w.vote = colour; w.chip.clear();
      if (colour) { const o = disc(.42, .14, colour); w.chip.add(o); w.chip.position.set(x * 2.72, TOP + .03, z * 2.72); go(380, t => { o.position.y = (1 - t) * 3; }, ease.bounce); }
    }
  }
  // the glass
  glass.visible = stage !== 'ended';
  if (stage === 'reveal') turnGlass(TURN, [SPY[0] - LENS * Math.cos(TURN), SPY[1] + LENS * Math.sin(TURN)]);
  else if (about) { const [x, z] = seatOf(about); turnGlass(-Math.atan2(z, x), [0, 0]); }
  ring.visible = stage === 'talk' && !!about;
  if (ring.visible) { const [x, z] = seatOf(about); ring.position.set(x * SEAT, TOP - .02, z * SEAT); }
  showCard(stage === 'reveal' ? document.querySelector('#stageActs .sp-facts > :last-child dd').textContent : null);
  place(); touch();
}

// the location, on a card that stands up at the end of a round
function showCard(text) {
  if (card && card.name === text) return;
  if (card) { table.remove(card); card.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.map?.dispose(); } }); card = null; }
  if (!text) return;
  const W = 3.9, H = 2.2, mine = card = new T.Group(), flat = new T.Group();
  flat.add(slab(W, H, .16, .3, C.yel));
  mine.name = text; mine.add(flat); mine.position.set(1.05, TOP + .05, -.3); table.add(mine);
  const font = "'Dela Gothic One'";
  document.fonts.load(`40px ${font}`, text).catch(() => {}).then(() => {
    if (card !== mine) return;
    const print = decal(W - .3, H - .3, 150, (c, w, h) => {
      c.fillStyle = C.ink; c.textAlign = 'center'; c.textBaseline = 'middle';
      let size = 112, lines;
      for (; size > 40; size -= 6) {
        c.font = `${size}px ${font}`; lines = [''];
        for (const word of text.split(' ')) { const l = lines.at(-1); if (l && c.measureText(`${l} ${word}`).width > w * .94) lines.push(word); else lines[lines.length - 1] = l ? `${l} ${word}` : word; }
        if (lines.length * size * 1.15 < h * .92 && lines.every(l => c.measureText(l).width <= w * .94)) break;
      }
      lines.forEach((l, i) => c.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.15));
    });
    print.position.y = .165; flat.add(print); touch();
  });
  const stand = t => { flat.rotation.x = t * 1.1; flat.position.y = Math.sin(t * 1.1) * H / 2; };
  stand(0); go(700, stand, ease.back, 250);
}

// the names stand over the pieces, and move up where they would cover each other
const at = new T.Vector3();
const phone = matchMedia('(max-width: 639px)');
// Make room beside the middle pawns before stacking labels over the outer ones.
function phoneTags(all) {
  const many = all.length > 6;
  const middle = seatsEl.clientWidth / 2;
  const column = Math.max(...all.map(a => 2 * a.w)) + 5;
  const inset = (seatsEl.clientHeight - box.clientHeight) / 2;
  const top = inset - 8;
  const bottom = inset + box.clientHeight - (many ? 0 : 10); // small tables tuck under the action panel
  const overlaps = (a, b) => Math.abs(a.x - b.x) < a.w + b.w + 4;
  for (const [i, a] of all.entries()) {
    // Below the two front corners the labels leave both rows of pawns visible.
    if (many && (i === 1 || i === 2)) {
      a.reach = a.foot - a.y + 5;
      a.y = a.foot + a.h + 5;
    }
    a.y = Math.min(a.y, bottom);
    const dx = a.x - middle;
    // At the far end an odd table has two seats instead of three.
    const pair = all.length % 2 && i >= all.length - 2;
    const offset = pair ? column / 2 : many ? column : 0;
    const edge = (box.clientWidth / 2) - a.w;
    if (Math.abs(dx) > 1) a.x = middle + Math.sign(dx) * Math.min(edge, Math.max(Math.abs(dx), offset));
    for (const b of all.slice(0, i)) {
      if (overlaps(a, b)) a.y = Math.min(a.y, b.y - b.h - 3);
    }
  }
  // Move each stack just far enough down to clear the status card.
  for (const a of all.reverse()) {
    a.y = Math.max(a.y, top + a.h);
    for (const b of all) {
      if (a === b) break;
      if (overlaps(a, b)) a.y = Math.max(a.y, b.y + a.h + 3);
    }
  }
}

function place() {
  if (!on) return;
  const all = [...pawns.values()].map(({ obj, el }) => {
    at.copy(obj.position); const [, foot] = project(at); at.y += 1.95; const [x, y] = project(at);
    const tag = el.lastChild; return { el, x, y, foot, w: tag.offsetWidth / 2, h: tag.offsetHeight + 2 };
  }).sort((a, b) => b.y - a.y);
  if (phone.matches && !document.body.classList.contains('dc')) phoneTags(all);
  else all.forEach((a, i) => { for (const b of all.slice(0, i)) if (Math.abs(a.x - b.x) < a.w + b.w + 2 && Math.abs(a.y - b.y) < a.h) a.y = b.y - a.h; });
  for (const { el, x, y, foot, h, reach = 0 } of all) {
    // Keep the pawn in the tap target when its label sits underneath.
    el.style.setProperty('--reach', `${reach}px`);
    el.style.setProperty('--piece', `${Math.max(0, foot - y)}px`);
    el.style.transform = `translate(${x}px, ${y - h}px) translateX(-50%)`; el.classList.add('placed');
  }
}

document.addEventListener('spy:table', update);
duringGame({
  show(canvas) {
    if (!table) setUp();
    on = true; last = '';
    box.prepend(canvas); scene.add(table);
    floorC.set(getComputedStyle(document.body).getPropertyValue('--floor').trim());
    frame({ el: box, box: [[-5.1, 0, -4.9], [5.1, 2.5, 5]], dir: [0, 1.05, 1], dist: 30, cut: true });
    box.classList.add('has-3d'); onFrame.push(place); update();
  },
  hide() { this.fail(); scene.remove(table); for (const w of pawns.values()) table.remove(w.obj, w.chip); pawns.clear(); },
  fail() {
    on = false; box.classList.remove('has-3d');
    if (onFrame.includes(place)) onFrame.splice(onFrame.indexOf(place), 1);
    for (const el of seatsEl.children) { el.classList.remove('placed'); el.style.transform = ''; }
  },
});
update();
