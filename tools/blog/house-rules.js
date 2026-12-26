'use strict';

// What house rules do to the length of a property trading game: the numbers in the article "Monopoly
// house rules". Bots play whole games on Tycoon's rules (src/monopoly/game.js), one rule changed at a time:
//   node tools/blog/house-rules.js --classic [games per rule] [players] [how the bots play, such as '{"keep":400}']
// --classic puts the classic board's prices and rents on the squares, as in the article's table; the
// cards stay Tycoon's. Without it the bots play on Tycoon's own prices.
//
// The bots play like a careful group of friends: they buy what they land on, bid up to the printed
// price (more for the last street of a set), swap streets when both finish a set, pay double for the
// last street of a set when a swap isn't possible, build evenly and keep some cash back.

const path = require('path');
const { fork } = require('child_process');
const { MonoRoom } = require('../../src/monopoly/game');
const { SQUARES, GROUPS, RAILWAY_RENT, UTILITY_RENT } = require('../../src/monopoly/board');

const MAX_ROUNDS = 300;
const STANDARD = { startingCash: 1500, doubleGo: false, freeParking: false, auctions: true, noRentInJail: false, mortgageTurns: 0, buildLimit: false, roundLimit: 0, turbo: false, turnSeconds: 30 };
const RULES = [
  ['standard rules', {}],
  ['jackpot for taxes and fees', { freeParking: true }],
  ['double salary for landing on Start', { doubleGo: true }],
  ['jackpot and double salary', { freeParking: true, doubleGo: true }],
  ['no auctions', { auctions: false }],
  ['no rent while the owner is in jail', { noRentInJail: true }],
  ['jackpot, double salary, no auctions, no rent in jail', { freeParking: true, doubleGo: true, auctions: false, noRentInJail: true }],
  ['start with 1000', { startingCash: 1000 }],
  ['start with 2500', { startingCash: 2500 }],
  ['speed die, start with 1500', { turbo: true }, { official: true }],
  ['speed die, start with 2500 (its official rules)', { turbo: true, startingCash: 2500 }, { official: true }],
  ['turbo game, start with 2500', { turbo: true, startingCash: 2500 }],
  ['no trades', {}, { trade: false }],
];

// The classic board: square: [price, house, rent alone, with 1 to 4 houses, with a hotel]
const CLASSIC = {
  1: [60, 50, 2, 10, 30, 90, 160, 250], 3: [60, 50, 4, 20, 60, 180, 320, 450],
  6: [100, 50, 6, 30, 90, 270, 400, 550], 8: [100, 50, 6, 30, 90, 270, 400, 550], 9: [120, 50, 8, 40, 100, 300, 450, 600],
  11: [140, 100, 10, 50, 150, 450, 625, 750], 13: [140, 100, 10, 50, 150, 450, 625, 750], 14: [160, 100, 12, 60, 180, 500, 700, 900],
  16: [180, 100, 14, 70, 200, 550, 750, 950], 18: [180, 100, 14, 70, 200, 550, 750, 950], 19: [200, 100, 16, 80, 220, 600, 800, 1000],
  21: [220, 150, 18, 90, 250, 700, 875, 1050], 23: [220, 150, 18, 90, 250, 700, 875, 1050], 24: [240, 150, 20, 100, 300, 750, 925, 1100],
  26: [260, 150, 22, 110, 330, 800, 975, 1150], 27: [260, 150, 22, 110, 330, 800, 975, 1150], 29: [280, 150, 24, 120, 360, 850, 1025, 1200],
  31: [300, 200, 26, 130, 390, 900, 1100, 1275], 32: [300, 200, 26, 130, 390, 900, 1100, 1275], 34: [320, 200, 28, 150, 450, 1000, 1200, 1400],
  37: [350, 200, 35, 175, 500, 1100, 1300, 1500], 39: [400, 200, 50, 200, 600, 1400, 1700, 2000],
};
function useClassicPrices() {
  for (const [i, [price, house, ...rent]] of Object.entries(CLASSIC)) Object.assign(SQUARES[i], { price, house, rent });
  for (const i of [5, 15, 25, 35]) SQUARES[i].price = 200;
  for (const i of [12, 28]) SQUARES[i].price = 150;
  SQUARES[4].amount = 200;
  SQUARES[38].amount = 100;
  RAILWAY_RENT.splice(0, 4, 25, 50, 100, 200);
  UTILITY_RENT?.splice(0, 2, 4, 10); // times the dice
}

// buyLast: pay double for the last street of a set; keep: cash held back when building or buying back;
// official: the speed die waits until its player has passed Start, and streets are still built up evenly
// (Tycoon's turbo game rolls it from the first turn and lets one street get ahead)
function playGame(settings, players, { trade = true, buyLast = true, keep = 150, official = false } = {}) {
  const room = new MonoRoom({ code: 'SIM', setTimer: () => 0, clearTimer: () => {} });
  const ps = Array.from({ length: players }, (_, i) => room.join(`P${i}`));
  room.updateSettings(ps[0].id, { ...STANDARD, ...settings });
  room.start(ps[0].id);
  const g = room.g;
  const cash = pid => room.gp(pid).cash;
  const last = (pid, sq) => SQUARES[sq].group && GROUPS[SQUARES[sq].group].every(x => x === sq || g.props[x]?.owner === pid);
  const bare = sq => !g.props[sq].mortgaged && !(SQUARES[sq].group && GROUPS[SQUARES[sq].group].some(x => g.props[x]?.houses));
  let turns = 0, firstSet = null, guard = 0;
  const lastPos = {}, passed = new Set();
  if (official) room.settings.turbo = false;

  // the best offer this player can make: a swap that finishes a set for both, or double price
  const offer = pid => {
    for (const [group, all] of Object.entries(GROUPS)) {
      const missing = all.filter(sq => g.props[sq]?.owner !== pid);
      if (missing.length !== 1 || !g.props[missing[0]] || g.props[missing[0]].mortgaged) continue;
      const want = missing[0], to = g.props[want].owner;
      const back = room.owned(pid).find(sq => SQUARES[sq].group !== group && last(to, sq) && bare(sq));
      if (back !== undefined) {
        const gap = SQUARES[want].price - SQUARES[back].price; // the dearer set pays the difference
        if (gap <= 0 || cash(pid) >= gap) return { to, give: { props: [back], cash: Math.max(0, gap) }, take: { props: [want], cash: Math.max(0, Math.min(-gap, cash(to))) } };
      }
      const price = SQUARES[want].price * 2;
      if (buyLast && cash(pid) >= price + keep) return { to, give: { cash: price }, take: { props: [want] } };
    }
    return null;
  };

  while (room.phase === 'playing' && g.round <= MAX_ROUNDS && guard++ < 1e5) {
    if (g.debts.length) {
      const d = g.debts[0];
      if (cash(d.pid) >= d.amount) { room.payDebt(d.pid); continue; }
      const mine = room.owned(d.pid);
      const top = mine.filter(sq => g.props[sq].houses).sort((a, b) => g.props[b].houses - g.props[a].houses);
      const free = mine.filter(bare).sort((a, b) => SQUARES[a].price - SQUARES[b].price);
      let done = false;
      for (const sq of top) { try { room.sellHouse(d.pid, sq); done = true; break; } catch (e) { if (!e.key) throw e; } }
      if (done) continue;
      if (free.length) room.mortgage(d.pid, free[0]);
      else room.declareBankruptcy(d.pid);
      continue;
    }
    if (g.auction) {
      const a = g.auction, price = SQUARES[a.square].price;
      const limit = pid => Math.min(cash(pid) - 50, Math.round(price * (room.active().some(p => last(p, a.square)) ? 1.5 : 1)));
      const next = a.bidder ? a.bid + 10 : a.min || 1;
      const bidder = room.active().filter(p => p !== a.bidder && limit(p) >= next).sort(() => Math.random() - 0.5)[0];
      if (bidder) room.bid(bidder, next); else room.closeAuction();
      continue;
    }
    const pid = room.current(), t = g.turn;
    if (t.stage === 'roll') {
      const { pos, inJail } = room.gp(pid);
      if (pos < (lastPos[pid] ?? 0) && !inJail) passed.add(pid);
      lastPos[pid] = pos;
      if (trade && !t.rolled && !t.asked) {
        t.asked = true;
        const o = offer(pid);
        if (o) try { const tr = room.proposeTrade(pid, o); room.respondTrade(o.to, tr.id, true); } catch (e) { if (!e.key) throw e; for (const tr of g.trades.slice()) room.removeTrade(tr); }
      }
      if (firstSet === null && Object.values(GROUPS).some(all => g.props[all[0]] && all.every(sq => g.props[sq]?.owner === g.props[all[0]].owner))) firstSet = g.round;
      if (!t.rolled) turns += 1;
      // out of jail early while there are streets to buy, later stay in and rest
      if (room.gp(pid).inJail && Object.keys(g.props).length < 22 && cash(pid) > 200) { try { room.payBail(pid); continue; } catch (e) { if (!e.key) throw e; } }
      if (official) room.settings.turbo = passed.has(pid);
      room.roll(pid);
      if (official) room.settings.turbo = false;
    } else if (t.stage === 'buy') {
      const price = SQUARES[t.offer].price;
      if (cash(pid) >= price + 20) room.buy(pid); else room.decline(pid);
    } else if (t.stage === 'bus') room.busMove(pid, 2);
    else if (t.stage === 'pick') {
      const open = SQUARES.map((_, i) => i).filter(i => SQUARES[i].price && !g.props[i]);
      room.pickSquare(pid, open.at(-1) ?? 20);
    } else {
      const sets = Object.values(GROUPS).filter(all => all.every(sq => g.props[sq]?.owner === pid && !g.props[sq].mortgaged)).flat()
        .filter(sq => g.props[sq].houses < 5).sort((a, b) => g.props[a].houses - g.props[b].houses || SQUARES[b].price - SQUARES[a].price);
      let built = false;
      for (const sq of sets) if (cash(pid) >= SQUARES[sq].house + keep) { try { room.buildHouse(pid, sq); built = true; break; } catch (e) { if (!e.key) throw e; } }
      if (built) continue;
      const back = room.owned(pid).filter(sq => g.props[sq].mortgaged && cash(pid) >= room.unmortgageCost(sq) + keep)[0];
      if (back !== undefined) { room.unmortgage(pid, back); continue; }
      room.endTurn(pid);
    }
  }
  return { rounds: g.round, turns, done: room.phase === 'ended', firstSet };
}

const at = (list, p) => list.slice().sort((a, b) => a - b)[Math.floor((list.length - 1) * p)];

module.exports = { playGame, RULES, CLASSIC };

const args = process.argv.slice(2).filter(x => x !== '--classic'), classic = args.length < process.argv.length - 2;

if (process.send) {
  if (classic) useClassicPrices();
  process.on('message', ({ i, games, players, bots }) => {
    const [, settings, how] = RULES[i];
    process.send({ i, res: Array.from({ length: games }, () => playGame(settings, players, { ...bots, ...how })) });
  });
} else if (require.main === module) {
  const games = Number(args[0]) || 1000, players = Number(args[1]) || 4, bots = JSON.parse(args[2] || '{}');
  console.log(`${games} games per rule, ${players} players, ${classic ? 'the classic' : "Tycoon's"} prices\nturns: median, 10% shortest, 10% longest | rounds: median | first full set in round | over ${MAX_ROUNDS} rounds`);
  const todo = RULES.map((_, i) => i), out = [];
  for (let k = 0; k < Math.min(4, require('os').cpus().length); k++) {
    const kid = fork(path.resolve(__filename), classic ? ['--classic'] : []);
    const next = () => (todo.length ? kid.send({ i: todo.shift(), games, players, bots }) : kid.disconnect());
    kid.on('message', ({ i, res }) => {
      const t = res.map(r => r.turns), sets = res.map(r => r.firstSet ?? Infinity);
      out[i] = `${String(at(t, 0.5)).padStart(5)} ${String(at(t, 0.1)).padStart(5)} ${String(at(t, 0.9)).padStart(5)} | ${String(at(res.map(r => r.rounds), 0.5)).padStart(4)} | ${String(at(sets, 0.5)).padStart(4)} | ${(100 * res.filter(r => !r.done).length / games).toFixed(1).padStart(5)}%  ${RULES[i][0]}`;
      if (out.filter(Boolean).length === RULES.length) console.log(out.join('\n'));
      next();
    });
    next();
  }
}
