'use strict';

// How many hands a poker night lasts: the numbers in the article "Poker night at home". Bots play whole
// sessions on the site's own table (src/poker/game.js), no rebuys, until one of them has every chip:
//   node tools/blog/poker-night.js [sessions per row] [how loose the bots are, 1 = by the pot odds]
//
// A bot estimates its chance to win from random boards, calls when the pot pays for it, raises when it is
// ahead, and with fewer than ten big blinds either goes all-in or folds.

const path = require('path');
const { fork } = require('child_process');
const { PokerRoom } = require('../../src/poker/game');
const PH = require('../../src/poker/hand');

const MAX_HANDS = 1500;
const SAMPLES = 40;
const ROWS = [];
for (const players of [4, 6, 9]) for (const levelHands of [5, 10, 15]) ROWS.push({ players, levelHands, startStack: 500, bigBlind: 10 });
ROWS.push({ players: 6, levelHands: 0, startStack: 500, bigBlind: 10 }, { players: 6, levelHands: 10, startStack: 1000, bigBlind: 10 });

// the chance to beat one random hand; before the flop it's worked out once per kind of hand (AKs, 77...)
const preflop = {};
function strength(hole, board) {
  if (board.length) return sample(hole, board, SAMPLES);
  const [a, b] = hole.map(c => c[0]).sort();
  return (preflop[a + b + (a !== b && hole[0][1] === hole[1][1] ? 's' : '')] ??= sample(hole, board, 2000));
}
function sample(hole, board, samples) {
  const known = new Set([...hole, ...board]);
  const rest = PH.DECK.filter(c => !known.has(c));
  let won = 0;
  for (let k = 0; k < samples; k++) {
    const need = 7 - board.length;
    for (let i = 0; i < need; i++) { const j = i + Math.floor(Math.random() * (rest.length - i)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    const all = [...board, ...rest.slice(2, need)];
    const a = PH.score([...hole, ...all]), b = PH.score([rest[0], rest[1], ...all]);
    won += a > b ? 1 : a === b ? 0.5 : 0;
  }
  return won / samples;
}

function decide(room, pid, loose) {
  const g = room.g, h = g.hand, o = room.options(pid);
  const rivals = h.seats.filter(p => p !== pid && !h.folded[p]).length;
  const pot = Object.values(h.total).reduce((a, b) => a + b, 0);
  const one = strength(h.hole[pid], h.board);
  const win = one ** (1 + (rivals - 1) * 0.6); // the more rivals, the stronger a hand has to be
  if (g.seats[pid].stack < h.blinds.bb * 10 && h.street === 'preflop') {
    if (one > 0.6 - 0.05 * (loose - 1) - 0.1 / rivals) return o.canRaise ? ['allin'] : o.canCheck ? ['check'] : ['call'];
    return o.canCheck ? ['check'] : ['fold'];
  }
  const fair = 1 / (rivals + 1);
  if (o.canRaise && win > fair * 1.6 && Math.random() < 0.6) {
    const to = Math.round(o.currentBet + Math.max(h.minRaise, pot * (0.4 + Math.random() * 0.4)));
    return ['raise', Math.min(o.maxTo, Math.max(o.minTo, to))];
  }
  if (o.canCheck) return ['check'];
  return win * loose > o.toCall / (pot + o.toCall) ? ['call'] : ['fold'];
}

function session({ players, levelHands, startStack, bigBlind }, loose = 1) {
  const room = new PokerRoom({ code: 'SIM', setTimer: () => 0, clearTimer: () => {} });
  const ps = Array.from({ length: players }, (_, i) => room.join(`P${i}`, { userId: `u${i}` }));
  room.updateSettings(ps[0].id, { startStack, smallBlind: bigBlind / 2, bigBlind, levelHands, rebuy: false });
  for (const p of ps) room.setReady(p.id, true);
  room.start(ps[0].id);
  room.storyOf = () => {}; // the story told after an all-in: slow to work out, and no bot reads it
  const g = room.g;
  let firstOut = null;
  while (room.phase === 'playing' && g.handN <= MAX_HANDS) {
    const h = g.hand;
    if (!h || h.stage !== 'betting') {
      if (firstOut === null && h?.stage === 'done' && ps.some(p => g.seats[p.id].stack === 0)) firstOut = g.handN;
      room.onDeadline();
      continue;
    }
    const pid = h.toAct;
    const [type, amount] = decide(room, pid, loose);
    room.act(pid, type, amount);
  }
  return { hands: g.handN, firstOut: firstOut ?? g.handN, done: room.phase === 'ended' };
}

const at = (list, p) => list.slice().sort((a, b) => a - b)[Math.floor((list.length - 1) * p)];

module.exports = { session, strength };

if (process.send) {
  process.on('message', ({ i, n, loose }) => process.send({ i, res: Array.from({ length: n }, () => session(ROWS[i], loose)) }));
} else if (require.main === module) {
  const n = Number(process.argv[2]) || 300, loose = Number(process.argv[3]) || 1;
  console.log(`${n} sessions per row, loose ${loose}\nplayers stack blinds-up-every | hands: median, 10%, 90% | first player out: median | over ${MAX_HANDS} hands`);
  const todo = ROWS.map((_, i) => i), out = [];
  for (let k = 0; k < Math.min(4, require('os').cpus().length); k++) {
    const kid = fork(path.resolve(__filename));
    const next = () => (todo.length ? kid.send({ i: todo.shift(), n, loose }) : kid.disconnect());
    kid.on('message', ({ i, res }) => {
      const h = res.map(r => r.hands), r = ROWS[i];
      out[i] = `${r.players} ${String(r.startStack).padStart(5)} ${String(r.levelHands || 'never').padStart(6)} | ${[0.5, 0.1, 0.9].map(p => String(at(h, p)).padStart(5)).join(' ')} | ${String(at(res.map(x => x.firstOut), 0.5)).padStart(4)} | ${(100 * res.filter(x => !x.done).length / n).toFixed(1)}%`;
      if (out.filter(Boolean).length === ROWS.length) console.log(out.join('\n'));
      next();
    });
    next();
  }
}
