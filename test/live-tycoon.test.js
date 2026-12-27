'use strict';

// Tycoon in the stream picture (tycoonView in src/live.js). Everybody at the table sees everything but the
// order of the two decks, so these tests are about the picture being right and holding nothing else. The
// connection itself is in live.test.js.
const test = require('node:test');
const assert = require('node:assert');
const { SQUARES, GROUPS } = require('../src/monopoly/board');
const { seeded, table, wholeGame } = require('./play-tycoon');

// a started game in the order of the names, with the next rolls given
function started(n, settings, ...rolls) {
  const all = table(n, settings), { room } = all;
  room.start(room.hostId);
  room.g.order = room.players.map(p => p.id);
  room.g.turnIdx = 0;
  room.rollDice = () => rolls.shift().slice(0, 2);
  room.beginTurn(room.g.order[0]);
  const own = (name, squares, houses = 0) => { for (const sq of squares) room.g.props[sq] = { owner: all.id(name), houses, mortgaged: false }; };
  return { ...all, own, says: () => all.last().story.map(e => e.key.split('.')[2]) };
}

test('whole games: the picture is what everybody at the table sees, and nothing private is there', () => {
  const phases = new Set(), told = new Set();
  for (const [n, settings] of [[2, {}], [4, { turbo: true, freeParking: true }], [5, { startingCash: 500, mortgageTurns: 5, noRentInJail: true }], [8, { freeParking: true, roundLimit: 40 }]]) {
    const { room, seen } = table(n, settings, (r, view) => {
      const { game } = r.viewFor('nobody');
      if (!game) return;
      const pid = seat => r.players[seat]?.id ?? null;
      for (const p of view.players) {
        const all = game.players[pid(p.seat)];
        assert.deepStrictEqual([p.cash, p.at, p.queue !== null, p.out], [all.cash, all.pos, all.inJail, all.bankrupt]);
      }
      view.board.forEach((sq, i) => {
        const own = game.props[i];
        assert.deepStrictEqual([sq.owner === undefined ? undefined : pid(sq.owner), sq.houses, sq.mortgaged], [own?.owner, own?.houses, own?.mortgaged]);
        if (own) assert.ok(sq.rent > 0);
      });
    });
    room.join('Watcher', { userId: 'uWatcher', spectate: true });
    wholeGame(room, seen, seeded(n * 31));
    assert.strictEqual(room.phase, 'ended');
    for (const v of seen) { phases.add(v.phase); for (const e of v.story || []) told.add(e.key.split('.')[2]); }
    const all = JSON.stringify(seen);
    for (const text of [room.code, room.gameId, 'Watcher', ...[...room.players, ...room.spectators].flatMap(p => [p.id, p.token, p.userId])]) assert.ok(text && !all.includes(text), `${text} is not in the picture`);
    const { players, winners, end } = seen.at(-1);
    assert.deepStrictEqual(winners, [players.find(p => p.place === 1).seat]);
    assert.deepStrictEqual(players.map(p => p.place).sort(), players.map((_, i) => i + 1), 'everybody has a place of their own');
    assert.deepStrictEqual(end.worth.at(-1).w, players.map(p => p.worth));
  }
  assert.deepStrictEqual([...phases].sort(), ['auction', 'bus', 'buy', 'deal', 'debt', 'end', 'ended', 'lobby', 'pick', 'roll']);
  for (const key of ['bought', 'rent', 'tax', 'card', 'house', 'hotel', 'mortgaged', 'auctionWon', 'tradeDone', 'jailed', 'pot', 'bankrupt', 'triples', 'mrMonopoly']) assert.ok(told.has(key), `${key} was played`);
});

test('two games with other decks give the same pictures until a card is drawn', () => {
  const pictures = [false, true].map(other => {
    const { room, seen, id } = started(3, {}, [1, 2], [2, 4]);
    if (other) for (const deck of Object.values(room.g.decks)) deck.reverse();
    const first = seen.length;
    room.touch();
    room.roll(id('Ann'));
    room.buy(id('Ann'));
    room.endTurn(id('Ann'));
    room.roll(id('Bob'));
    return seen.slice(first).map(v => ({ ...v, dice: { ...v.dice, at: 0 } }));
  });
  assert.deepStrictEqual(pictures[0], pictures[1]);
});

test('a turn: the way of the piece, the street on offer, the purchase and the rent', () => {
  const { room, last, id, at, says } = started(3, { turnSeconds: 90 }, [1, 2], [1, 2], [6, 6]);
  assert.deepStrictEqual([last().phase, last().round, last().rounds, last().turn, last().dice, last().move, last().seconds], ['roll', 1, 0, { seat: 0, offer: null, again: false }, null, null, 90]);
  room.roll(id('Ann'));
  assert.deepStrictEqual([last().phase, last().turn.offer, last().dice.dice, last().dice.seat, at('Ann').at], ['buy', 3, [1, 2], 0, 3]);
  assert.deepStrictEqual([last().move.seat, JSON.parse(JSON.stringify(last().move.way))], [0, [{ kind: 'walk', from: 0, to: 3 }]]);
  assert.deepStrictEqual([last().board[3].owner, last().board[3].price, last().board[3].base], [undefined, 70, 5]);
  room.buy(id('Ann'));
  assert.deepStrictEqual([last().phase, at('Ann').cash, last().board[3].owner, last().board[3].rent, says()], ['end', 1430, 0, 5, ['bought']]);
  room.endTurn(id('Ann'));
  room.roll(id('Bob'));
  assert.deepStrictEqual([last().phase, at('Ann').cash, at('Bob').cash, says()], ['end', 1435, 1495, ['bought', 'rent']]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(last().story.at(-1).params)), { name: 'Bob', owner: 'Ann', amount: 5, square: 3 });
  room.endTurn(id('Bob'));
  room.roll(id('Cid'));
  room.decline(id('Cid'));
  const { auction, phase, seconds } = last();
  assert.deepStrictEqual([phase, seconds, auction], ['auction', 10, { square: 12, bid: 0, bidder: null }]);
  room.bid(id('Bob'), 200);
  assert.deepStrictEqual(last().auction, { square: 12, bid: 200, bidder: 1 });
  room.closeAuction();
  assert.deepStrictEqual([last().phase, last().turn.again, last().board[12].owner, last().board[12].rent], ['roll', true, 1, 5], 'doubles: the same player rolls again, and a utility says how many times the dice');
});

test('a card, a debt, a deal and the end', () => {
  const { room, last, id, at, own, says } = started(2, { freeParking: true, turnSeconds: 90 }, [3, 4], [1, 2], [5, 6]);
  room.g.decks.chance.unshift('r.papers');
  room.roll(id('Ann'));
  assert.deepStrictEqual(last().card, { deck: 'chance', card: 'r.papers', seat: 0 });
  assert.deepStrictEqual(last().move.way.map(({ kind, to, card }) => [kind, to, card]), [['walk', 7, undefined], ['draw', undefined, 'r.papers'], ['jail', 10, undefined]]);
  assert.deepStrictEqual([at('Ann').at, at('Ann').queue, says()], [10, 1, ['card', 'jailed']]);
  room.endTurn(id('Ann'));

  own('Ann', GROUPS.red, 5);
  own('Bob', [1]);
  room.touch();
  assert.deepStrictEqual([last().board[39].houses, last().board[39].rent, last().board[37].rent], [5, SQUARES[39].rent[5], SQUARES[37].rent[5]]);
  room.proposeTrade(id('Bob'), { to: id('Ann'), give: { props: [1], cash: 20 }, take: { cash: 60 } });
  assert.deepStrictEqual([last().phase, last().seconds, last().deals], ['deal', 30, [{ from: 1, to: 0, give: { props: [1], cash: 20, cards: 0 }, take: { props: [], cash: 60, cards: 0 } }]]);
  room.respondTrade(id('Ann'), room.g.trades[0].id, true);
  assert.deepStrictEqual([last().phase, last().deals, last().board[1].owner, at('Bob').cash], ['roll', undefined, 0, 1540]);
  room.g.players[id('Bob')].pos = 36;
  room.roll(id('Bob')); // to Applause Avenue: more than Bob has
  assert.deepStrictEqual([last().phase, last().debt], ['debt', { seat: 1, to: 0, amount: SQUARES[39].rent[5] }]);
  assert.strictEqual(last().end, undefined);
  room.declareBankruptcy(id('Bob'));
  assert.deepStrictEqual([last().phase, last().winners, last().turn, last().until, at('Bob').out, at('Bob').place, at('Ann').place], ['ended', [0], undefined, null, true, 2, 1]);
  assert.strictEqual(at('Ann').worth, room.netWorth(id('Ann')));
  assert.deepStrictEqual([last().end.rent, last().end.deal], [{ from: 1, to: 0, amount: SQUARES[39].rent[5], square: 39 }, { from: 1, to: 0, value: 130 }]);
  room.restart(room.hostId);
  assert.deepStrictEqual([last().phase, last().board, last().players[0].cash], ['lobby', undefined, undefined]);
});

test('who watches, who left, who lost the connection, and the piece they chose', () => {
  const { room, last, id, at } = table(4);
  room.setPiece(id('Bob'), '#14b8a6');
  assert.deepStrictEqual([at('Bob').color, last().players.map(p => p.streamer)], ['#14b8a6', [true, false, false, false]]);
  room.setSpectating(id('Ann'), true);
  assert.deepStrictEqual([last().players.map(p => p.name), last().players.some(p => p.streamer)], [['Bob', 'Cid', 'Dan'], false]);
  room.start(room.hostId);
  room.setConnected(id('Cid'), false);
  assert.deepStrictEqual([at('Cid').online, at('Cid').left, at('Cid').out], [false, false, false]);
  room.leave(id('Cid'));
  assert.deepStrictEqual([at('Cid').left, at('Cid').out], [true, true]);
  assert.strictEqual(last().players.length, 3);
});
