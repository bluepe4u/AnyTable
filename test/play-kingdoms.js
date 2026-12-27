'use strict';

// Kingdoms without a browser and without a clock: a table that keeps the stream picture after every
// change, and players who make any move the rules allow.
const { CitRoom } = require('../src/citadels/game');
const { kingdomsView } = require('../src/live');

const NAMES = ['Ann', 'Bob', 'Cid', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal'];
function seeded(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}
// a game whose timers run only when the test says so; `seen` has the picture after every change
function table(n, settings = {}, each = () => {}) {
  const seen = [];
  const room = new CitRoom({
    code: 'WXYZ', rng: seeded(n + 5), setTimer: () => 0, clearTimer: () => {},
    onChange: r => { seen.push(kingdomsView(r, 'uAnn')); each(r, seen.at(-1)); },
  });
  for (const name of NAMES.slice(0, n)) room.join(name, { userId: `u${name}` });
  room.updateSettings(room.hostId, { turnSeconds: 0, pickSeconds: 0, ...settings });
  const id = name => room.players.find(p => p.name === name).id;
  return { room, seen, last: () => seen.at(-1), id, at: name => seen.at(-1).players.find(p => p.name === name) };
}
const attempt = fn => { try { fn(); return true; } catch (e) { if (!e.key) throw e; return false; } }; // a move the rules don't allow is no error here

// one move of whoever is to move, any the rules allow
function anyMove(room, rng) {
  const { g } = room, pid = room.actor(), one = list => list[Math.floor(rng() * list.length)];
  if (g.stage === 'select') return room.pick(pid, one(room.pickOptions()));
  const t = g.turn, me = room.gp(pid), other = one(g.order.filter(x => x !== pid));
  if (t.stage === 'gather') return attempt(() => room.gather(pid, rng() < .5 ? 'gold' : 'cards')) || room.gather(pid, 'gold');
  if (t.stage === 'draw') return room.keep(pid, one(t.drawn));
  if (rng() < .7) attempt(() => room.ability(pid, { target: one(g.chars), from: other, owner: other, card: one(room.gp(other).city), theirs: one(room.gp(other).city), mine: one(me.city), ...(rng() < .5 ? { mode: 'swap', player: other } : { mode: 'redraw', cards: me.hand.slice(0, 2) }) }));
  if (g.turn !== t) return null; // the Potion-maker's turn is over
  for (const kind of ['laboratory', 'smithy', 'museum', 'armory']) if (rng() < .6) attempt(() => room.useDistrict(pid, { kind, card: me.hand[0], owner: other, target: one(room.gp(other).city) }));
  for (const card of me.hand.slice()) attempt(() => room.build(pid, { card }));
  return room.endTurn(pid);
}
// a whole game; returns the pictures
function wholeGame(room, seen, rng) {
  room.start(room.hostId);
  for (let i = 0; i < 5000 && room.phase === 'playing'; i++) anyMove(room, rng);
  return seen;
}

module.exports = { seeded, table, wholeGame };
