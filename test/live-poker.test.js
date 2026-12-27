'use strict';

// Poker in the stream picture (pokerView in src/live.js). What is in it ends up on a stream, so these
// tests are about cards nobody at the table has seen yet. The connection itself is in live.test.js.
const test = require('node:test');
const assert = require('node:assert');
const { PokerRoom } = require('../src/poker/game');
const { pokerView } = require('../src/live');
const { DECK } = require('../src/poker/hand');
const fair = require('../src/poker/fair');

const NAMES = ['Ann', 'Bob', 'Cid', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal', 'Ivy'];
function seeded(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}
// a session whose timers run only when the test says so; `seen` has the picture after every change
function table(n, settings = {}, options = {}) {
  const seen = [];
  const room = new PokerRoom({
    code: 'WXYZ', rng: seeded(n), setTimer: () => 0, clearTimer: () => {}, ...options,
    onChange: r => { seen.push(pokerView(r, 'uAnn')); options.each?.(r, seen.at(-1)); },
  });
  for (const name of NAMES.slice(0, n)) room.join(name, { userId: `u${name}` });
  room.updateSettings(room.hostId, { turnSeconds: 0, ...settings });
  return { room, seen, last: () => seen.at(-1), id: name => room.players.find(p => p.name === name).id };
}
const cardsIn = x => (JSON.stringify(x).match(/"[2-9TJQKA][shdc]"/g) || []).map(c => c.slice(1, 3));
const option = room => room.options(room.g.hand.toAct);
const passive = room => room.act(room.g.hand.toAct, option(room).canCheck ? 'check' : 'call');
// chosen cards; the deck is dealt from the end: burn, flop, burn, turn, burn, river
function rig(room, holes, board) {
  const used = new Set([...Object.values(holes).flat(), ...board]), rest = DECK.filter(c => !used.has(c));
  Object.assign(room.g.hand.hole, holes);
  room.g.hand.deck = [...rest.slice(3), ...[rest[0], ...board.slice(0, 3), rest[1], board[3], rest[2], board[4]].reverse()];
}

test('whole sessions: every card in the picture lies open on the table, and nothing private is there', () => {
  const stages = new Set();
  for (const n of [2, 5, 9]) {
    const rng = seeded(n * 31);
    let hands = 0;
    const { room, seen } = table(n, { showEquity: true, levelHands: 4 }, {
      fair: { ...fair, newSeed: () => fair.commit(`${n} ${hands++}`) }, // the same cards at every run
      each(r, view) {
        // what somebody who only watches gets in the game itself
        const { game } = r.viewFor('nobody'), open = new Set(cardsIn(game ? { hand: game.hand, hole: game.history.map(x => [x.hole, x.board, x.rabbit]) } : {}));
        for (const c of cardsIn(view)) assert.ok(open.has(c), `${c} was closed in hand ${view.n} (${view.phase})`);
        for (const p of view.players) assert.ok(!p.hand?.cards || r.g.hand.shown[r.g.order[p.seat]], `${p.name}'s cards are closed`);
      },
    });
    room.join('Watcher', { userId: 'uWatcher', spectate: true });
    room.start(room.hostId);
    for (const p of room.players) room.setClientSeed(p.id, `seed-of-${p.name}`);
    for (let i = 0; i < 3000 && room.phase === 'playing'; i++) {
      const h = room.g.hand, x = rng();
      if (!h) { for (const id of room.g.order) if (!room.g.seats[id].stack) room.rebuy(id); continue; }
      if (h.stage !== 'betting') {
        if (h.stage === 'done' && x < .3) { try { room.rabbit(room.hostId); } catch { /* the board is complete */ } }
        if (h.stage === 'done' && x > .6) { try { room.show(room.players[1].id); } catch { /* it's open already */ } }
        if (room.g.handN >= 20 && !room.g.ending) room.finish(room.hostId); else room.onDeadline();
        continue;
      }
      const o = option(room);
      if (x < .25 && !o.canCheck) room.act(h.toAct, 'fold');
      else if (x > .93 && (o.canRaise || !o.canCheck)) room.act(h.toAct, 'allin'); // the others may be all in already
      else if (x > .75 && o.canRaise) room.act(h.toAct, 'raise', o.minTo);
      else passive(room);
    }
    assert.strictEqual(room.phase, 'ended');
    for (const v of seen) stages.add(v.phase);
    const all = JSON.stringify(seen), private_ = [room.code, room.gameId, 'Watcher', 'seed-of', ...room.g.fairLog.flatMap(x => [x.seed, x.commit]), ...[...room.players, ...room.spectators].flatMap(p => [p.id, p.token, p.userId])];
    for (const text of private_) assert.ok(text && !all.includes(text), `${text} is not in the picture`);
    assert.strictEqual(seen.at(-1).players.reduce((sum, p) => sum + p.net, 0), 0, 'what was won was lost by others');
  }
  assert.deepStrictEqual([...stages].sort(), ['betting', 'break', 'done', 'ended', 'lobby', 'runout'], 'all of it was played');
});

test('two deals that look the same at the table give the same pictures', () => {
  const pictures = [['As', 'Ad'], ['7c', '2h']].map(mine => {
    const { room, seen, id } = table(3);
    room.start(room.hostId);
    const other = mine[0] === 'As' ? ['7c', '2h'] : ['As', 'Ad'];
    rig(room, { [id('Ann')]: mine, [id('Bob')]: other, [id('Cid')]: ['9d', '9c'] }, ['Ks', 'Qh', '3d', '4c', '5s']);
    const first = seen.length;
    passive(room); passive(room); passive(room);
    passive(room); passive(room); passive(room);
    room.act(room.g.hand.toAct, 'raise', 50);
    room.act(room.g.hand.toAct, 'fold');
    room.act(room.g.hand.toAct, 'fold');
    assert.strictEqual(seen.at(-1).phase, 'done');
    return seen.slice(first);
  });
  assert.deepStrictEqual(pictures[0], pictures[1]);
  const end = pictures[0].at(-1);
  assert.deepStrictEqual([end.end.uncontested, end.end.name, end.end.lit, end.story.at(-1).name], [true, null, [], null], 'nobody knows what won');
  assert.ok(end.players.every(p => !p.hand.cards));
});

test('a hand from the blinds to the showdown: the pot, the bets, whose move it is and who won', () => {
  const { room, last, id } = table(3);
  room.start(room.hostId);
  const seat = name => room.g.order.indexOf(id(name)), at = name => last().players[seat(name)];
  rig(room, { [id('Ann')]: ['As', 'Ad'], [id('Bob')]: ['Kc', 'Kh'], [id('Cid')]: ['7d', '2c'] }, ['Ks', 'Qh', '3d', 'Ac', '5s']);
  assert.deepStrictEqual([last().phase, last().street, last().pot, last().blinds], ['betting', 'preflop', 0, { sb: 5, bb: 10, ante: 0 }]);
  assert.deepStrictEqual(last().players.map(p => p.hand.bet).sort((a, b) => a - b), [0, 5, 10], 'the blinds are out, the first to act has bet nothing');
  assert.ok(last().players.every(p => p.hand.did === null), 'a blind is no move');
  assert.strictEqual(last().players.filter(p => p.streamer).map(p => p.name).join(), 'Ann');

  while (room.g.hand.street === 'preflop') passive(room);
  assert.deepStrictEqual([last().street, last().board, last().pot, last().players.map(p => p.hand.bet)], ['flop', ['Ks', 'Qh', '3d'], 30, [0, 0, 0]]);
  const first = room.nameOf(room.g.hand.toAct);
  room.act(room.g.hand.toAct, 'raise', 40);
  assert.deepStrictEqual([at(first).hand.did, at(first).hand.bet, at(first).stack, last().pot], [{ a: 'bet', n: 40 }, 40, 450, 30]);
  passive(room); passive(room);
  assert.strictEqual(last().players[0].hand.did, null, 'a new street');
  while (room.g.hand.stage === 'betting') { assert.ok(last().players.every(p => !p.hand.cards)); passive(room); }

  assert.deepStrictEqual([last().phase, last().end.pots], ['done', [{ amount: 150, winners: [seat('Ann')] }]]);
  assert.deepStrictEqual([at('Ann').hand.cards, at('Bob').hand.cards], [['As', 'Ad'], ['Kc', 'Kh']]);
  assert.deepStrictEqual([at('Ann').hand.won, at('Ann').hand.net, at('Bob').hand.net], [150, 100, -50]);
  assert.strictEqual(at('Ann').hand.name.key, 'pk.h.trips');
  assert.deepStrictEqual(last().end.lit.slice().sort(), ['Ac', 'Ad', 'As']);
  assert.deepStrictEqual(last().story, [{ n: 1, pots: [{ amount: 150, winners: [seat('Ann')] }], name: last().end.name }]);
  room.onDeadline();
  assert.deepStrictEqual([last().phase, last().n, last().board, last().end], ['betting', 2, [], undefined]);
  assert.ok(last().players.every(p => !p.hand.cards && p.hand.net === null), 'the new cards are closed');
});

test('all in: the cards are open, and the chances are there only if the table wants them', () => {
  for (const showEquity of [true, false]) {
    const { room, last, id } = table(2, { showEquity });
    room.start(room.hostId);
    rig(room, { [id('Ann')]: ['As', 'Ad'], [id('Bob')]: ['Kc', 'Kh'] }, ['2s', '7h', '3d', '9c', 'Ks']); // Bob needs the last card
    room.act(room.g.hand.toAct, 'allin');
    assert.ok(last().players.every(p => !p.hand.cards), 'one all-in opens nothing');
    room.act(room.g.hand.toAct, 'call');
    assert.deepStrictEqual([last().phase, last().pot], ['runout', 1000]);
    for (const p of last().players) assert.deepStrictEqual([p.hand.cards.length, p.stack, Number.isFinite(p.hand.chance)], [2, 0, showEquity]);
    room.onDeadline(); room.onDeadline();
    assert.deepStrictEqual([last().board.length, cardsIn(last()).includes('Ks')], [4, false], 'the river is still in the deck');
    room.onDeadline();
    assert.strictEqual(last().end.labels[0].key, 'pk.lbl.runnerRunner');
    assert.strictEqual(last().end.labels[0].seat, room.g.order.indexOf(id('Bob')));
  }
});

test('who watches, who left, who is out of chips', () => {
  const { room, last, id } = table(3);
  room.setSpectating(id('Ann'), true);
  assert.deepStrictEqual([last().players.map(p => p.name), last().players.some(p => p.streamer)], [['Bob', 'Cid'], false]);
  room.start(room.hostId);
  room.sit(room.byUser('uAnn').id);
  assert.deepStrictEqual([last().players[2].name, last().players[2].streamer, last().players[2].hand], ['Ann', true, undefined], 'no cards until the next hand');
  room.act(room.g.hand.toAct, 'allin');
  room.act(room.g.hand.toAct, 'call');
  while (room.g.hand.stage === 'runout') room.onDeadline();
  room.leave(id('Cid'));
  assert.strictEqual(last().players[room.g.order.indexOf(id('Cid'))].away, 'left');
  room.finish(room.hostId);
  assert.strictEqual(last().phase, 'ended');
  assert.strictEqual(last().n, undefined, 'no hand on the table');
  assert.ok(last().winners.length);
});
