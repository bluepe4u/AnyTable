'use strict';

// What a bot does next in each game, from the same view of the room a player's page gets.
// moves[game](view, board) returns the moves to try, best first: [[event, payload], ...]. The bot
// sends them in order until the server takes one. An empty list means it isn't the bot's move.
// They play legally and briskly, not well: they are here so one person can play alone. Used by the
// site's own bots (index.js) and by those of the private test copy (deploy/test-copy).

const pick = list => list[Math.floor(Math.random() * list.length)];
const chance = p => Math.random() < p;
const shuffled = list => list.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
// the same answer from every bot (0 to 1), so they can agree without talking
const agreed = text => { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32; };

// the competitive game: bots have nothing to say, so their speeches are short
function club(s) {
  const c = s.club;
  const me = s.me;
  const move = (name, value) => ['club', { move: name, value }];
  const mean = p => p.role === 'mafia' || p.role === 'don'; // as far as this bot can see
  const others = s.players.filter(p => p.alive && p.id !== me.id);
  const luck = agreed(`${s.gameId}${me.id}${c.day}${c.stage}`);
  if (c.turn === me.id) {
    if (c.stage === 'best') return [c.best ? move('endTurn') : move('bestMove', shuffled(s.players.filter(p => p.id !== me.id)).slice(0, 3).map(p => p.id))];
    const found = c.checks.filter(x => x.yes).map(x => x.target);
    const open = others.filter(p => !(mean(me) && mean(p)) && !c.nominated.some(n => n.target === p.id));
    const name = open.find(p => me.role === 'sheriff' && found.includes(p.id)) || (luck < 0.5 ? pick(open) : null);
    const mayName = c.stage === 'speech' && name && !c.nominated.some(n => n.by === me.id);
    return [...(mayName ? [move('nominate', name.id)] : []), move('endTurn')];
  }
  if (!me.alive) return [];
  if (['deal', 'plan'].includes(c.stage)) return !c.done && (c.stage === 'deal' || mean(me)) ? [move('done')] : [];
  if (c.stage === 'vote' && !c.vote.mine) {
    const names = c.vote.candidates.filter(id => !mean(me) || !mean(s.players.find(p => p.id === id)));
    return names[Math.floor(luck * names.length)] === c.vote.candidates[c.vote.index] ? [move('castVote', c.vote.candidates[c.vote.index])] : [];
  }
  if (c.stage === 'lift' && !c.lift.voted) return [move('liftVote', luck < 0.4)];
  if (c.stage === 'shot' && mean(me)) {
    const targets = others.filter(p => !mean(p)).sort((a, b) => agreed(`${s.gameId}${c.day}${a.id}`) - agreed(`${s.gameId}${c.day}${b.id}`));
    const target = c.plan.find(id => others.some(p => p.id === id)) || targets[0]?.id;
    return target && c.shot !== target ? [move('shoot', target)] : [];
  }
  if (c.stage === 'checks' && ['don', 'sheriff'].includes(me.role) && !c.checks.some(x => x.day === c.day)) {
    return shuffled(others.filter(p => !(mean(me) && mean(p)) && !c.checks.some(x => x.target === p.id))).map(p => move('check', p.id));
  }
  return [];
}

function mafia(s) {
  if (s.club) return club(s);
  const me = s.me;
  if (!me.alive) return [];
  if (s.phase === 'night') {
    if (!s.night.hasAction || s.night.myTarget) return [];
    // the Mafia follow each other, or their votes would tie and nobody would ever be killed
    const mates = Object.values(s.night.mafiaVotes || {}).filter(id => s.night.validTargets.includes(id));
    return [...mates, ...shuffled(s.night.validTargets)].map(targetId => ['nightAction', { targetId }]);
  }
  if (s.phase === 'speech') return s.speech.current === me.id ? [['endSpeech']] : [];
  if (s.phase === 'vote' && !s.votes[me.id]) {
    const others = s.players.filter(p => p.alive && p.id !== me.id && !(me.role === 'mafia' && p.role === 'mafia'));
    // the Cop votes for a Mafia member they found; the others often join the votes already cast
    const found = s.privateLog.filter(l => l.key === 'log.copResult' && l.params.mafia).map(l => l.params.name);
    const known = others.find(p => found.includes(p.name));
    const cast = Object.values(s.votes).filter(id => others.some(p => p.id === id));
    const target = known ? known.id : cast.length && chance(0.7) ? pick(cast) : pick(others)?.id;
    return [['vote', { targetId: target || 'skip' }], ['vote', { targetId: 'skip' }]];
  }
  return [];
}

function spy(s) {
  const r = s.game.round;
  const me = s.me.id;
  const others = s.players.filter(p => p.id !== me).map(p => p.id);
  // everyone but the accused votes; the bots agree among themselves about each suspect
  if (r.stage === 'accuse') {
    const a = r.accusation;
    return a.target === me || a.votes[me] !== undefined ? [] : [['voteAccusation', { yes: agreed(`${s.gameId}${r.n}${a.target}`) < 0.7 }]];
  }
  if (r.stage === 'final') {
    if (r.final.voted.includes(me)) return [];
    const suspect = others.slice().sort((a, b) => agreed(`${s.gameId}${r.n}${a}`) - agreed(`${s.gameId}${r.n}${b}`))[0];
    return [['finalVote', { target: suspect }]];
  }
  if (r.stage !== 'talk') return [];
  // after a while the spy risks a guess, so a round doesn't always last the full clock
  if (s.game.card?.spy && r.asks >= 20 && chance(0.2)) return [['spyGuess', { location: pick(s.game.deck) }]];
  return r.asker === me ? shuffled(others).map(target => ['ask', { target }]) : [];
}

function mono(s, board) {
  const g = s.game;
  const me = s.me.id;
  const my = g.players[me];
  if (!my || my.bankrupt) return [];
  const { squares, groups } = board;
  const mine = Object.keys(g.props).map(Number).filter(sq => g.props[sq].owner === me);
  const built = sq => (groups[squares[sq].group] || [sq]).some(x => g.props[x]?.houses > 0);

  const debt = g.debts[0];
  if (debt) {
    if (debt.pid !== me) return [];
    if (my.cash >= debt.amount) return [['payDebt']];
    const houses = mine.filter(sq => g.props[sq].houses > 0).sort((a, b) => g.props[b].houses - g.props[a].houses);
    const free = mine.filter(sq => !g.props[sq].mortgaged && !built(sq)).sort((a, b) => squares[a].price - squares[b].price);
    return [...houses.map(square => ['sell', { square }]), ...free.map(square => ['mortgage', { square }]), ['bankrupt']];
  }
  if (g.auction) {
    const a = g.auction;
    if (a.bidder === me) return [];
    const limit = Math.min(my.cash - 50, squares[a.square].price * (0.5 + 0.6 * agreed(`${s.gameId}${me}${a.square}${g.round}`)));
    const amount = a.bidder ? a.bid + 10 : a.min;
    return amount <= limit ? [['bid', { amount }]] : [];
  }
  const offer = g.trades.find(tr => tr.to === me);
  if (offer) return [['tradeRespond', { id: offer.id, accept: chance(0.6) }], ['tradeRespond', { id: offer.id, accept: false }]];
  const t = g.turn;
  if (!t || t.pid !== me || g.trades.length) return [];
  if (t.stage === 'roll') {
    if (my.inJail && my.jailCards) return [['useJailCard'], ['roll']];
    if (my.inJail && my.cash > 400) return [['payBail'], ['roll']];
    return [['roll']];
  }
  if (t.stage === 'buy') return my.cash >= squares[t.offer].price + 50 ? [['buy'], ['decline']] : [['decline']];
  if (t.stage === 'bus') return [['bus', { choice: pick([0, 1, 2]) }]];
  if (t.stage === 'pick') return [['pick', { square: pick(squares.map((x, i) => i).filter(i => squares[i].price && !g.props[i])) ?? my.pos }], ['pick', { square: my.pos }]];
  if (t.stage === 'end') {
    const sets = mine.filter(sq => squares[sq].type === 'street' && groups[squares[sq].group].every(x => g.props[x]?.owner === me && !g.props[x].mortgaged));
    const build = sets.filter(sq => g.props[sq].houses < 5 && my.cash >= squares[sq].house + 150).sort((a, b) => g.props[a].houses - g.props[b].houses);
    const back = mine.filter(sq => g.props[sq].mortgaged && my.cash >= g.unmortgageCosts[sq] + 300);
    return [...build.slice(0, 1).map(square => ['build', { square }]), ...back.slice(0, 1).map(square => ['unmortgage', { square }]), ['endTurn']];
  }
  return [];
}

function cit(s) {
  const g = s.game;
  const me = s.me.id;
  if (!g.me) return [];
  if (g.stage === 'select') return g.sel.options ? shuffled(g.sel.options).map(char => ['pick', { char }]) : [];
  const t = g.turn;
  if (!t || t.pid !== me) return [];
  if (t.stage === 'draw') return shuffled(t.drawn).map(card => ['keep', { card }]);
  const { hand, buildCosts: costs, buildProblems: problems } = g.me;
  const gold = g.players[me].gold;
  const buildable = hand.filter(c => !problems[c]).sort((a, b) => costs[b] - costs[a]);
  if (t.stage === 'gather') {
    const wantCards = !buildable.length && g.deck > 0;
    return wantCards ? [['gather', { choice: 'cards' }], ['gather', { choice: 'gold' }]] : [['gather', { choice: 'gold' }]];
  }
  const out = [];
  const others = g.order.filter(p => p !== me);
  if (g.me.income && !t.used.income) out.push(['income', {}]);
  // the Witch's own turn ends with her spell, and in the turn she takes over there is no second one
  if (!t.used.ability && !t.witch) {
    const names = shuffled(g.chars.filter(c => c !== t.char)).map(target => ['ability', { target }]);
    if (['assassin', 'witch', 'thief'].includes(t.char)) out.push(...names);
    if (t.char === 'magician') {
      const most = others.slice().sort((a, b) => g.players[b].hand - g.players[a].hand)[0];
      if (g.players[most].hand > hand.length) out.push(['ability', { mode: 'swap', player: most }]);
    }
    if (t.char === 'abbot') out.push(...others.map(from => ['ability', { from }]));
    if (t.char === 'warlord' && chance(0.5)) out.push(...shuffled(others.flatMap(owner => g.players[owner].city.map(card => ['ability', { owner, card }]))).slice(0, 4));
  }
  if (t.built < t.limit) out.push(...buildable.filter(c => costs[c] <= gold).map(card => ['build', { card }]));
  out.push(['endTurn']);
  return out;
}

function poker(s) {
  const g = s.game;
  const seat = g.seats[s.me.id];
  if (!seat) return [];
  const h = g.hand;
  if (seat.sitOut) return [['sitOut', { on: false }]]; // its time ran out while nobody was here
  if (seat.stack === 0 && s.settings.rebuy && !g.ending && (!h || h.stage === 'done' || h.folded[s.me.id] || !h.seats.includes(s.me.id))) {
    // The test copy's guests pay from their wallets. The site's own bots play for free.
    const chips = s.players.find(p => p.id === s.me.id)?.chips;
    return !g.siteChips || chips >= s.settings.startStack ? [['rebuy']] : [];
  }
  const o = h?.options;
  if (!o) return [];
  const fold = ['act', { type: 'fold' }], call = ['act', { type: 'call' }], check = ['act', { type: 'check' }];
  if (o.canRaise && chance(0.12)) {
    const to = Math.min(o.maxTo, Math.round(o.minTo * (1 + Math.random())));
    return [['act', { type: 'raise', amount: to }], o.canCheck ? check : call, fold];
  }
  if (o.canCheck) return [check];
  // cheap calls nearly always, dear ones seldom
  const price = o.toCall / Math.max(1, seat.stack);
  return chance(price < 0.1 ? 0.85 : price < 0.4 ? 0.45 : 0.2) ? [call, fold] : [fold];
}

const moves = { mafia, spy, mono, cit, poker };
const PLAYING = new Set(['night', 'speech', 'vote', 'playing']);

const after = (ms, list) => Object.assign(list, { wait: ms });

// The host's part, when it has passed to a bot because the person's phone was locked for a while
function hostMoves(s, isBot) {
  const people = s.players.filter(p => p.connected && !isBot(p));
  if (s.hostId !== s.me.id || !people.length) return [];
  if (s.phase === 'lobby') return people.every(p => p.ready) ? [['start']] : [];
  if (s.phase === 'ended') return after(30000, [['restart']]);
  return s.game?.round?.stage === 'reveal' ? after(12000, [['next']]) : [];
}

// The bot's next moves in any game (`wait`: not before this many ms). In the lobby it only says
// it's ready; the person starts the game. isBot(player) tells the bots from the people.
function nextMoves(game, view, board, isBot = () => false) {
  if (!view.me || view.me.spectator) return [];
  if (view.phase === 'lobby' && !view.players.find(p => p.id === view.me.id)?.ready) return [['ready', { ready: true }]];
  const host = hostMoves(view, isBot);
  if (host.length || !PLAYING.has(view.phase)) return host;
  return moves[game](view, board);
}

module.exports = { nextMoves };
