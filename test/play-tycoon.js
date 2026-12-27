'use strict';

// Tycoon without a browser and without a clock: a table that keeps the stream picture after every
// change, and players who make any move the rules allow.
const { MonoRoom } = require('../src/monopoly/game');
const { GROUPS, SQUARES } = require('../src/monopoly/board');
const { tycoonView } = require('../src/live');

const NAMES = ['Ann', 'Bob', 'Cid', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal'];
function seeded(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}
// a game whose timers run only when the test says so; `seen` has the picture after every change
function table(n, settings = {}, each = () => {}, names = NAMES) {
  const seen = [];
  const room = new MonoRoom({
    code: 'WXYZ', rng: seeded(n + 5), setTimer: () => 0, clearTimer: () => {},
    onChange: r => { seen.push(tycoonView(r, `u${names[0]}`)); each(r, seen.at(-1)); },
  });
  for (const name of names.slice(0, n)) room.join(name, { userId: `u${name}` });
  room.updateSettings(room.hostId, { turnSeconds: 0, ...settings });
  const id = name => room.players.find(p => p.name === name).id;
  return { room, seen, last: () => seen.at(-1), id, at: name => seen.at(-1).players.find(p => p.name === name) };
}
const attempt = fn => { try { fn(); return true; } catch (e) { if (!e.key) throw e; return false; } }; // a move the rules don't allow is no error here

// one move of whoever is to move, any the rules allow
function anyMove(room, rng) {
  const { g } = room, one = list => list[Math.floor(rng() * list.length)], some = list => list.filter(() => rng() < .5).slice(0, 3);
  if (g.auction) { // somebody bids, or nobody does and it is over
    if (rng() < .6) attempt(() => room.bid(one(room.active()), (g.auction.bid || g.auction.min) + Math.ceil(rng() * 40)));
    else room.closeAuction();
    return null;
  }
  if (g.debts.length) {
    const { pid, amount } = g.debts[0];
    if (rng() < .8) room.autoRaise(pid, amount);
    return attempt(() => room.payDebt(pid)) || room.declareBankruptcy(pid);
  }
  if (g.trades.length) return room.respondTrade(g.trades[0].to, g.trades[0].id, rng() < .7) || null;
  const { pid, stage, rolled } = g.turn, me = room.gp(pid);
  if (stage === 'buy') return (rng() < .85 && attempt(() => room.buy(pid))) || room.decline(pid);
  if (stage === 'bus') return room.busMove(pid, Math.floor(rng() * 3));
  if (stage === 'pick') return room.pickSquare(pid, Math.floor(rng() * 40));
  for (const sq of room.owned(pid)) {
    if (rng() < .5) attempt(() => room.buildHouse(pid, sq));
    if (rng() < .03) attempt(() => room.sellHouse(pid, sq));
    if (rng() < .04) attempt(() => room.mortgage(pid, sq));
    if (rng() < .3) attempt(() => room.unmortgage(pid, sq));
  }
  if (stage === 'end') return room.endTurn(pid);
  if (me.inJail && rng() < .5) return attempt(() => room.useJailCard(pid)) || attempt(() => room.payBail(pid)) || room.roll(pid);
  if (!rolled && rng() < .5) {
    // the missing street of a colour, for one of theirs or for good money; whatever the bank allows
    const other = one(room.active().filter(x => x !== pid)), theirs = room.owned(other).filter(sq => SQUARES[sq].group && GROUPS[SQUARES[sq].group].some(x => room.prop(x)?.owner === pid));
    const want = theirs.length ? [one(theirs)] : some(room.owned(other)), cash = want.reduce((sum, sq) => sum + SQUARES[sq].price, 0);
    if (attempt(() => room.proposeTrade(pid, { to: other, give: { props: some(room.owned(pid)).slice(0, 1), cash, cards: me.jailCards.length }, take: { props: want } }))) return null;
  }
  return room.roll(pid);
}
// a whole game; returns the pictures
function wholeGame(room, seen, rng) {
  room.start(room.hostId);
  for (let i = 0; i < 20000 && room.phase === 'playing'; i++) anyMove(room, rng);
  return seen;
}

module.exports = { seeded, table, wholeGame };
