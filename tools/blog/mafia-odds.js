'use strict';

// How often the town wins Mafia, by the number of players and roles: the numbers in the article
// "How many mafia". A simplified model of src/game.js, played many times:
//   node tools/blog/mafia-odds.js [games per setup] [bluff, such as 0.5]
//
// The night comes first. The Hooker (random target) cancels a move, the Mafia kill one townsperson,
// the Doctor saves one player (never the same one twice in a row, themselves once a game), the Cop
// checks someone new. By day the living vote one player out, every day.
// The vote: each living Mafia member is `w` times as likely to be voted out as each townsperson.
// w = 1 is a blind vote; w = 2 is a town that reads people a little.
// The Cop stays quiet until they find a Mafia member, then says so: that player is voted out the same
// day, the Doctor covers the Cop when allowed, and the Mafia go for the Cop. The people the Cop has
// cleared are named too, and nobody votes for them.
// bluff: how often the town believes a voted-out Mafia member who claims to be the Cop, and votes for
// someone else instead. Each can try once, and only while the real Cop hasn't spoken. 0 = nobody lies.

const pick = a => a[Math.floor(Math.random() * a.length)];

function play({ n, mafia, cop, doctor, hooker, firstKill = true, bluff = 0 }, w) {
  const roles = [...Array(mafia).fill('mafia'), ...(cop ? ['cop'] : []), ...(doctor ? ['doctor'] : []), ...(hooker ? ['hooker'] : [])];
  while (roles.length < n) roles.push('citizen');
  const alive = new Set(roles.map((_, i) => i));
  const who = role => [...alive].find(i => roles[i] === role);
  const checked = new Set(), lied = new Set();
  let copOut = false, lastSaved = null, selfSaved = false, night = 0;
  const winner = () => {
    const m = [...alive].filter(i => roles[i] === 'mafia').length;
    return m === 0 ? 'town' : m >= alive.size - m ? 'mafia' : null;
  };
  for (;;) {
    // night (the host can switch the first night's kill off)
    night += 1;
    const c = who('cop'), d = who('doctor'), h = who('hooker');
    const blocked = h === undefined ? null : pick([...alive].filter(i => i !== h && !(copOut && i === c)));
    const town = [...alive].filter(i => roles[i] !== 'mafia');
    let kill = copOut && c !== undefined ? c : pick(town);
    if ((night === 1 && !firstKill) || (blocked !== null && roles[blocked] === 'mafia')) kill = null;
    let saved = null;
    if (d !== undefined) {
      const can = [...alive].filter(i => i !== lastSaved && !(i === d && selfSaved));
      const choice = copOut && can.includes(c) ? c : pick(can);
      if (choice === d) selfSaved = true;
      lastSaved = choice;
      if (blocked !== d) saved = choice;
    }
    if (c !== undefined && blocked !== c) {
      const left = [...alive].filter(i => i !== c && !checked.has(i));
      if (left.length) checked.add(pick(left));
    }
    if (kill !== null && kill !== saved) alive.delete(kill);
    let win = winner();
    if (win) return win;
    // day
    const copLives = c !== undefined && alive.has(c);
    const found = copLives ? [...checked].filter(i => alive.has(i) && roles[i] === 'mafia') : [];
    if (found.length) copOut = true;
    let out;
    if (found.length) out = pick(found);
    else {
      const open = [...alive].filter(i => !(copOut && (i === c || checked.has(i))));
      const vote = among => {
        const weights = among.map(i => (roles[i] === 'mafia' ? w : 1));
        let r = Math.random() * weights.reduce((a, b) => a + b, 0);
        return among[weights.findIndex(x => (r -= x) < 0)] ?? among.at(-1);
      };
      out = vote(open);
      if (bluff && roles[out] === 'mafia' && !copOut && !lied.has(out)) {
        lied.add(out);
        if (Math.random() < bluff) out = vote(open.filter(i => i !== out));
      }
    }
    alive.delete(out);
    win = winner();
    if (win) return win;
  }
}

function townWins(setup, w, games) {
  let won = 0;
  for (let i = 0; i < games; i++) if (play(setup, w) === 'town') won += 1;
  return won / games;
}

module.exports = { play, townWins };

if (require.main === module) {
  const games = Number(process.argv[2]) || 100000, bluff = Number(process.argv[3]) || 0;
  const pct = x => `${Math.round(x * 100)}%`.padStart(4);
  console.log(`town wins, ${games} games per number, Mafia claims believed: ${bluff}\nplayers mafia  no roles w1 w2 | cop w1 w2 | cop+doctor w1 w2 | cop+doctor+hooker w1 w2`);
  for (let n = 4; n <= 12; n++) {
    for (let mafia = 1; mafia * 2 < n && mafia <= 4; mafia++) {
      const cells = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1]].map(([cop, doctor, hooker]) =>
        mafia + cop + doctor + hooker > n ? '  -    - ' : [1, 2].map(w => pct(townWins({ n, mafia, cop, doctor, hooker, bluff }, w, games))).join(' '));
      console.log(`${String(n).padStart(7)} ${String(mafia).padStart(5)}  ${cells.join(' | ')}`);
    }
  }
}
