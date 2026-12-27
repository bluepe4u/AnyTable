'use strict';

// Kingdoms in the stream picture (kingdomsView in src/live.js). What is in it ends up on a stream, so these
// tests are about what the table doesn't know yet: hands, drawn cards, and who took which character. The
// connection itself is in live.test.js.
const test = require('node:test');
const assert = require('node:assert');
const { CitRoom } = require('../src/citadels/game');
const { info } = require('../src/citadels/cards');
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
const pickAll = room => { while (room.g.stage === 'select') room.pick(room.actor(), room.pickOptions()[0]); };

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

test('whole games: the picture knows no more than somebody who only watches, and nothing private is there', () => {
  const phases = new Set(), told = new Set();
  for (const n of [3, 5, 7, 8]) {
    const rng = seeded(n * 31);
    const { room, seen } = table(n, { uniqueCount: 29, startGold: 6 }, (r, view) => {
      const { game } = r.viewFor('nobody');
      if (!game) return;
      const open = new Set([...Object.values(game.players).flatMap(p => p.city), ...game.log.flatMap(e => [e.params.card, e.params.mine, e.params.theirs, e.params.necropolis])]);
      for (const c of [...view.players.flatMap(p => p.city.map(x => x.card)), ...view.story.flatMap(({ params: p }) => [p.card, p.mine, p.theirs, p.necropolis])]) assert.ok(open.has(c), `${c} lies open`);
      const pid = p => r.players[p.seat].id;
      for (const p of view.players) {
        const all = game.players[pid(p)];
        assert.deepStrictEqual([p.gold, p.hand, p.city.map(c => c.card), p.heroes.slice().sort()], [all.gold, all.hand, all.city, all.chars.slice().sort()]);
        assert.ok(p.chosen >= p.heroes.length && p.chosen <= view.each);
      }
      for (const h of view.heroes) assert.ok(h.who === null || game.revealed.includes(h.char), `nobody has called the ${h.char}`);
    });
    room.join('Watcher', { userId: 'uWatcher', spectate: true });
    room.start(room.hostId);
    for (let i = 0; i < 5000 && room.phase === 'playing'; i++) anyMove(room, rng);
    assert.strictEqual(room.phase, 'ended');
    for (const v of seen) { phases.add(v.phase); for (const e of v.story || []) told.add(e.key.split('.')[2]); }
    const all = JSON.stringify(seen);
    for (const text of [room.code, room.gameId, 'Watcher', ...[...room.players, ...room.spectators].flatMap(p => [p.id, p.token, p.userId])]) assert.ok(text && !all.includes(text), `${text} is not in the picture`);
    assert.deepStrictEqual(seen.at(-1).players.map(p => p.points), room.g.order.map(id => room.g.scores.find(s => s.pid === id).total));
  }
  assert.deepStrictEqual([...phases].sort(), ['ended', 'lobby', 'select', 'turns']);
  for (const key of ['bewitch', 'rob', 'robbed', 'crown', 'swapHands', 'exchange', 'armory', 'build', 'complete']) assert.ok(told.has(key), `${key} was played`);
});

test('two games that differ only in their secrets give the same pictures', () => {
  // the same moves at the table; the hands, the deck and the characters nobody has called are others
  const pictures = [false, true].map(other => {
    const { room, seen, id } = table(4, { chars: { 1: 'assassin' } });
    room.start(room.hostId);
    const { g } = room, first = seen.length;
    const [a, b, c, d] = g.order;
    // Ann, whose picture it is, has a Hidden Door: points in the hand that nobody may see
    const hands = other ? ['secretVault.0', 'manor.0', 'temple.0', 'mapRoom.0'] : ['castle.0', 'palace.0', 'church.0', 'harbor.0'];
    for (const pid of g.order) g.players[pid].hand = hands.map(card => (pid === id('Ann') ? card : `tavern.${g.order.indexOf(pid)}`));
    g.deck = other ? ['prison.0', 'prison.1', 'docks.0', 'docks.1', 'keep.0', 'library.0'] : ['park.0', 'market.0', 'market.1', 'statue.0', 'castle.1', 'castle.2'];
    Object.assign(g.sel, { faceUp: ['queen'], faceDown: [], pool: g.chars.filter(x => x !== 'queen') });
    g.crown = a;
    g.sel.seq = [a, b, c, d];
    g.players[a].city = ['mapRoom.0'];
    room.touch();
    // who is called third and later is not known at the end of this test
    for (const [pid, char] of other ? [[a, 'assassin'], [b, 'thief'], [c, 'merchant'], [d, 'architect']] : [[a, 'assassin'], [b, 'thief'], [c, 'architect'], [d, 'diplomat']]) room.pick(pid, char);
    room.gather(a, 'cards');
    room.keep(a, g.turn.drawn[0]);
    room.ability(a, { target: 'king' });
    room.endTurn(a);
    room.gather(b, 'cards');
    return seen.slice(first);
  });
  assert.deepStrictEqual(pictures[0], pictures[1]);
  const last = pictures[0].at(-1);
  assert.deepStrictEqual([last.phase, last.turn.step, last.heroes.filter(h => h.who !== null).map(h => h.char)], ['turns', 'draw', ['assassin', 'thief']]);
  assert.deepStrictEqual(last.heroes.find(h => h.char === 'king').marks, ['killed']);
  assert.strictEqual(last.players[0].points, 5 + 5, 'the Globe House counts the cards in the hand, whatever they are');
});

test('a round: who chooses, who is called, what they build and who gets the crown', () => {
  const { room, last, id, at } = table(5, { startGold: 9 });
  assert.deepStrictEqual([last().phase, last().players.length, last().players[0].gold, last().round], ['lobby', 5, undefined, undefined]);
  room.start(room.hostId);
  const { g } = room, seat = pid => room.players.findIndex(p => p.id === pid);
  assert.deepStrictEqual([last().phase, last().round, last().picker, last().each], ['select', 1, seat(g.sel.seq[0]), 1]);
  assert.deepStrictEqual(last().players.map(p => p.name), g.order.map(pid => room.nameOf(pid)), 'as they sit');
  assert.deepStrictEqual(last().heroes.map(h => h.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepStrictEqual(last().heroes.filter(h => h.is === 'out').map(h => h.char).sort(), g.sel.faceUp.slice().sort());
  room.pick(room.actor(), room.pickOptions()[0]);
  assert.deepStrictEqual(last().players.map(p => p.chosen).sort(), [0, 0, 0, 0, 1]);
  pickAll(room);

  // the King for Ann, as if she had chosen him
  const ann = id('Ann');
  g.called = 3; g.turn = null; g.revealed = []; g.crown = id('Bob');
  g.who = { king: ann, architect: id('Bob') };
  g.sel.faceUp = ['merchant'];
  room.callNext();
  assert.deepStrictEqual([last().turn, at('Ann').crown, at('Bob').crown, at('Ann').heroes, at('Bob').heroes, at('Bob').chosen], [{ seat: seat(ann), char: 'king', step: 'gather', witch: false, only: false }, true, false, ['king'], [], 1]);
  assert.deepStrictEqual(last().heroes.slice(3).map(h => h.is), ['now', null, 'out', null, null, null]);
  g.players[ann].hand = ['castle.1', 'secretVault.0'];
  room.gather(ann, 'gold');
  room.build(ann, { card: 'castle.1' });
  assert.deepStrictEqual([at('Ann').city, at('Ann').free, at('Ann').points, at('Ann').hand], [[{ card: 'castle.1', color: 'noble', cost: 4 }], 6, 4, 1], 'the Hidden Door in her hand is not counted');
  assert.deepStrictEqual(last().story.slice(-2).map(e => [e.round, e.key]), [[1, 'cit.log.crown'], [1, 'cit.log.build']]);
  room.endTurn(ann);
  assert.deepStrictEqual(last().heroes.slice(3).map(h => [h.is, h.who]), [['called', seat(ann)], ['called', null], ['out', null], ['now', seat(id('Bob'))], [null, null], [null, null]]);

  g.players[ann].city = ['castle.1', 'palace.0', 'monument.0', 'keep.0', 'temple.0'];
  room.touch();
  assert.strictEqual(at('Ann').free, 1, 'the Obelisk fills two places');
  g.players[ann].city.push('church.0');
  room.trackComplete(ann);
  room.touch();
  assert.deepStrictEqual([at('Ann').free, at('Ann').first, at('Ann').complete, last().last], [0, true, true, true]);
  g.order.forEach(pid => { if (pid !== ann) g.players[pid].city = []; });
  room.endGame();
  assert.deepStrictEqual([last().phase, last().winners, last().last, at('Ann').place], ['ended', [seat(ann)], false, 1]);
  const districts = g.players[ann].city.reduce((sum, c) => sum + info(c).cost, 0);
  assert.deepStrictEqual(at('Ann').score, { districts, colors: 0, complete: 4, extras: { secretVault: 3 } });
  assert.strictEqual(at('Ann').points, districts + 7, 'now it is');
  room.restart(room.hostId);
  assert.strictEqual(last().phase, 'lobby');
});

test('the Potion-maker plays the turn of whoever she bewitched, and the killed skip theirs', () => {
  for (const first of ['witch', 'assassin']) {
    const { room, last, id, at } = table(4, { chars: { 1: first } });
    room.start(room.hostId);
    const { g } = room, [ann, bob] = [id('Ann'), id('Bob')], seat = pid => room.players.findIndex(p => p.id === pid);
    pickAll(room);
    g.called = 0; g.turn = null; g.revealed = [];
    g.who = { [first]: ann, king: bob };
    g.sel.faceUp = [];
    room.callNext();
    room.gather(ann, 'gold');
    room.ability(ann, { target: 'king' });
    if (first === 'witch') {
      assert.deepStrictEqual([last().turn.seat, last().turn.only, last().heroes.find(h => h.char === 'king').marks], [seat(bob), true, ['bewitched']]);
      room.gather(bob, 'gold');
      assert.deepStrictEqual([last().turn, at('Bob').heroes, at('Ann').heroes], [{ seat: seat(ann), char: 'king', step: 'main', witch: true, only: false }, ['king'], ['witch']]);
    } else {
      assert.deepStrictEqual([at('Bob').heroes, last().heroes.find(h => h.char === 'king').who], [[], null], 'it is not known yet who that is');
      room.endTurn(ann);
      assert.ok(last().story.some(e => e.key === 'cit.log.skipKilled' && e.params.name === 'Bob') || last().round === 2);
    }
  }
});

test('who watches, who left, and who lost the connection', () => {
  const { room, last, id, at } = table(4);
  room.setSpectating(id('Ann'), true);
  assert.deepStrictEqual([last().players.map(p => p.name), last().players.some(p => p.streamer)], [['Bob', 'Cid', 'Dan'], false]);
  room.start(id('Bob') === room.hostId ? id('Bob') : room.hostId);
  assert.strictEqual(last().each, 2, 'three players have two characters each');
  room.setConnected(id('Cid'), false);
  assert.deepStrictEqual([at('Cid').online, at('Cid').left], [false, false]);
  room.leave(id('Cid'));
  assert.strictEqual(at('Cid').left, true);
});
