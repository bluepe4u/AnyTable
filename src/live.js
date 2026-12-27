'use strict';

// The stream picture: a page for streaming programs such as OBS (public/live/). It shows an
// account's game the way it looks to everyone at the table, so a streamer can play in the normal
// page while the viewers see this one. Each account has one private link. It follows the account
// from room to room, and it only shows: the connection takes no moves and can't join anything.
//
// Whatever is sent here is on a stream, so a view lists what may be shown. Never build one from
// viewFor() with a few things taken out: the next secret added there would be on the stream too.
// Not in a view: room codes, chats, players' ids and tokens, and secret moves already made. (The address
// of an uploaded photo has its account's id in it, as on every page; nobody can sign in with that.)

const { PHASES } = require('./game');
const { ACCUSE_MS, FINAL_MS } = require('./spyfall/game');
const { byId } = require('./spyfall/locations');
const { best: bestHand } = require('./poker/hand');
const { CHARACTERS, info } = require('./citadels/cards');
const { SQUARES, RAILWAY_RENT, UTILITY_RENT } = require('./monopoly/board');
const { AUCTION_MS, OFFER_MS } = require('./monopoly/game');

const MAX_PICTURES = 10; // open at once for one account
const AWAY_MS = 30 * 1000; // a player whose page reloads or loses its connection keeps the picture

// what happened, for viewers who came late
const STORY = new Set(['log.morningKilled', 'log.morningNobody', 'log.votedOut', 'log.noneVotedOut',
  ...['killed', 'miss', 'votedOut', 'lifted', 'stay', 'noVote.removed', 'noVote.nobody', 'noVote.one', 'removed.table', 'removed.left'].map(k => `club.log.${k}`)]);

function mafiaView(room, userId) {
  const { phase, settings } = room;
  const seat = id => room.player(id)?.seat ?? null; // players are told apart by their seats
  const roleShown = p => phase === PHASES.ENDED || (phase !== PHASES.LOBBY && !room.club && !p.alive && settings.revealRoleOnDeath);
  const view = {
    game: 'mafia', phase, day: room.day, family: !!settings.family && !settings.club,
    players: room.players.map(p => ({
      seat: p.seat, name: p.name, alive: p.alive, online: p.connected, streamer: p.userId === userId,
      avatar: p.bot ? `/bots/${p.bot}.svg` : room.profileOf(p.userId)?.avatar || null,
      role: roleShown(p) ? p.role : null,
    })),
    story: room.log.filter(e => STORY.has(e.key)).slice(-8)
      .map(({ day, key, params: { n, name, role, tally, skips, who } }) => ({ day, key, params: { n, name, role, tally, skips, who: who?.map(x => ({ n: x.n, name: x.name })) } })),
    until: null, // when the clock runs out, and how many seconds it had
    seconds: null,
    winner: phase === PHASES.ENDED ? room.winner : null,
  };
  if (phase === PHASES.LOBBY) view.until = room.countdownEndsAt;
  if (room.club) return clubView(room.club, view, seat);
  if (phase === PHASES.NIGHT) Object.assign(view, { until: room.nightEndsAt, seconds: settings.nightSeconds });
  if (phase === PHASES.SPEECH) {
    const { order, index, endsAt } = room.speech;
    Object.assign(view, { until: endsAt, seconds: settings.speechSeconds, speaker: seat(order[index]), next: seat(order[index + 1]) });
  }
  if (phase === PHASES.VOTE) {
    Object.assign(view, {
      until: room.voteEndsAt, seconds: settings.voteSeconds,
      votes: Object.entries(room.votes).map(([from, to]) => ({ from: seat(from), to: to === 'skip' ? 'skip' : seat(to) })),
    });
  }
  return view;
}

// The competitive game (mafia-club.js): whose turn it is, who is nominated, and the votes for a name
// once its call is over, as the table sees them. Until then a vote is known only to whoever cast it.
function clubView(club, view, seat) {
  const { s } = club, seats = ids => ids.map(seat), told = s.stage === 'news' ? s.news : null;
  if (s.stage === 'over') return view;
  Object.assign(view, { until: s.held ? null : s.endsAt, seconds: s.seconds });
  view.club = {
    step: s.stage, silent: s.silent, again: s.vote?.round > 1,
    nominated: seats(s.nominated.map(x => x.target)),
    called: s.stage === 'vote' ? seat(s.vote.candidates[s.vote.index]) : null,
    news: told && { kind: told.kind, why: told.why, who: seats(told.ids || []) },
    leave: s.stage === 'lift' ? seats(s.lift.candidates) : null,
  };
  if (s.turn) Object.assign(view, { speaker: seat(s.turn), next: seat(s.queue.find(id => s.stage === 'words' || club.player(id).alive)) });
  // the last call ends the vote, so its result is shown with the news
  const ballot = s.vote ? { ...s.vote, over: s.vote.index } : told?.kind === 'votedOut' ? { ...s.ballots.at(-1), over: Infinity } : null;
  if (ballot) view.votes = Object.entries(ballot.votes).filter(([, to]) => ballot.candidates.indexOf(to) < ballot.over).map(([from, to]) => ({ from: seat(from), to: seat(to) }));
  return view;
}

// Find the spy. Until a round is over nothing here depends on who the spy is or where everyone is, and
// the last vote says only who has voted, as at the table. The places come in the game's own order.
function spyView(room, userId) {
  const { g, settings } = room, r = room.round, over = r?.stage === 'reveal';
  const seat = id => { const i = room.players.findIndex(p => p.id === id); return i < 0 ? null : i; };
  const seats = votes => Object.keys(votes).map(seat);
  const place = id => ({ en: byId[id].en, ru: byId[id].ru });
  const around = g ? g.order.map(id => room.player(id)).filter(Boolean) : room.players; // as they sit
  const view = {
    game: 'spy', phase: room.phase === 'playing' ? r.stage : room.phase,
    players: around.map(p => ({
      seat: seat(p.id), name: p.name, online: p.connected, streamer: p.userId === userId,
      avatar: p.bot ? `/bots/${p.bot}.svg` : room.profileOf(p.userId)?.avatar || null,
      score: g ? g.scores[p.id] : null,
    })),
    until: null, // when the clock runs out, and how many seconds it had
    seconds: null,
  };
  if (!g) return view;
  const played = new Set(g.history.map(h => h.location)); // never g.used: this round's place is in it
  Object.assign(view, {
    round: r.n, rounds: settings.rounds, all: settings.verdict === 'unanimous',
    places: Object.keys(byId).filter(id => !g.deck || g.deck.includes(id)).map(id => ({ ...place(id), played: played.has(id) })),
    story: g.history.map(h => ({ round: h.n, ...place(h.location), spy: seat(h.spy), winner: h.result.winner, reason: h.result.reason })),
    winners: room.phase === 'ended' ? g.winners.map(seat) : null,
  });
  if (r.stage === 'talk') {
    Object.assign(view, { until: r.endsAt, seconds: settings.roundMinutes * 60, asker: seat(r.asker), before: seat(r.lastAsker), away: seat(r.passedFrom) });
  }
  const last = r.lastAccusation; // the last one in this round that the table didn't agree with
  if (last) view.letGo = { by: seat(last.by), target: seat(last.target), yes: Object.values(last.votes).filter(Boolean).length, of: room.players.length - 1 };
  if (r.stage === 'accuse') {
    const { by, target, votes, endsAt } = r.accusation;
    Object.assign(view, { until: endsAt, seconds: ACCUSE_MS / 1000, accused: seat(target), by: seat(by), answers: Object.entries(votes).map(([from, yes]) => ({ from: seat(from), yes })) });
  }
  if (r.stage === 'final') Object.assign(view, { until: r.final.endsAt, seconds: FINAL_MS / 1000, voted: seats(r.final.votes) });
  if (over) {
    view.end = {
      spy: seat(r.spy), ...place(r.location), winner: r.result.winner, reason: r.result.reason,
      guess: r.result.guess ? place(r.result.guess) : null,
      points: Object.entries(r.points).map(([id, n]) => ({ seat: seat(id), n })),
      roles: Object.entries(r.roles).map(([id, i]) => ({ seat: seat(id), ...byId[r.location].roles[i] })),
    };
    if (r.final) view.votes = Object.entries(r.final.votes).map(([from, to]) => ({ from: seat(from), to: seat(to) }));
  }
  return view;
}

// Poker: what somebody walking past the table sees. A player's cards are in the picture only once they
// lie open for everyone, and so is everything that follows from them; the deck never is. Early choices
// ("fold when it's my turn") stay in the player's browser and never reach the server.
function pokerView(room, userId) {
  const { g, settings } = room, h = room.phase === 'playing' && g.hand;
  const order = g ? g.order : room.players.map(p => p.id); // as they sit; the seat also gives the colour, as in the game
  const seat = id => { const i = order.indexOf(id); return i < 0 ? null : i; };
  const taken = pots => pots.map(({ amount, winners }) => ({ amount, winners: winners.map(seat) }));
  const view = {
    game: 'poker', phase: h ? h.stage : room.phase === 'playing' ? 'break' : room.phase,
    players: order.map(id => {
      const p = room.player(id), s = g?.seats[id];
      return {
        seat: seat(id), name: p.name, online: p.connected, streamer: p.userId === userId,
        avatar: p.bot ? `/bots/${p.bot}.svg` : room.profileOf(p.userId)?.avatar || null,
        ...(s && { stack: s.stack, away: s.left ? 'left' : s.sitOut ? 'sitOut' : null }),
        ...(h && h.seats.includes(id) && { hand: pokerHand(h, id, settings) }),
      };
    }),
    until: null, // when the clock runs out, and how many seconds it had
    seconds: null,
  };
  if (!g) return view;
  view.story = g.history.slice(-12).map(({ n, result }) => ({ n, pots: taken(result.pots), name: result.best[result.pots[0].winners[0]]?.name || null }));
  view.biggest = g.biggest && { amount: g.biggest.amount, seat: seat(g.biggest.pid), n: g.biggest.n };
  if (room.phase === 'ended') {
    view.winners = g.winners.map(seat);
    for (const x of g.final) view.players[seat(x.pid)].net = x.net;
  }
  if (!h) return Object.assign(view, { paused: g.paused });
  Object.assign(view, {
    n: h.n, street: h.street, blinds: h.blinds, button: seat(h.button), board: h.board,
    pot: h.seats.reduce((sum, id) => sum + h.total[id] - h.bets[id], 0), // without the bets of this street, which lie before the players
    pots: h.stage === 'done' ? [] : room.pots().map(x => x.amount),
    rabbit: h.rabbit && { cards: h.rabbit.cards, by: seat(h.rabbit.by) },
  });
  if (h.stage === 'betting') Object.assign(view, { until: h.actEndsAt, seconds: settings.turnSeconds, turn: seat(h.toAct) });
  if (h.result) {
    const { pots, best, labels, uncontested } = h.result, won = uncontested ? [] : pots[0].winners;
    view.end = {
      uncontested, pots: taken(pots), name: best[won[0]]?.name || null,
      lit: won.flatMap(id => bestHand(best[id].cards).core), // the cards that won
      labels: labels.map(({ key, params: { pid, other, pct } }) => ({ key, seat: seat(pid), other: seat(other), pct })),
    };
  }
  return view;
}
// one player's part of the hand on the table
function pokerHand(h, id, settings) {
  const chances = h.stage === 'runout' && settings.showEquity ? h.equity.at(-1)?.eq : null; // as in the game: only if the table wants them
  const action = h.actions.findLast(a => a.pid === id && !['ante', 'return'].includes(a.a));
  return {
    cards: h.shown[id] ? h.hole[id] : null, folded: !!h.folded[id], allIn: !!h.allIn[id], bet: h.bets[id],
    did: action && action.s === h.street && !['sb', 'bb'].includes(action.a) ? { a: action.a, n: action.to || action.amt } : null,
    chance: chances?.[id] ?? null,
    name: h.result?.best[id]?.name || null, net: h.result ? h.result.net[id] : null,
    won: h.result ? h.result.pots.reduce((sum, x) => sum + (x.winners.includes(id) ? Math.floor(x.amount / x.winners.length) : 0), 0) : 0,
  };
}

// Kingdoms: the cities, the gold and whoever has been called. Before a character is called nobody knows who
// took it, so that is nowhere here, nor is any card in a hand, just drawn or lying face down.
const DEEDS = new Set(['kill', 'bewitch', 'rob', 'robbed', 'skipKilled', 'crown', 'heir', 'swapHands', 'tithe', 'exchange', 'destroy', 'armory', 'build', 'complete', 'left'].map(k => `cit.log.${k}`));
function kingdomsView(room, userId) {
  const { g, settings } = room, ended = room.phase === 'ended';
  const seat = id => { const i = room.players.findIndex(p => p.id === id); return i < 0 ? null : i; };
  const around = g ? g.order.map(id => room.player(id)).filter(Boolean) : room.players; // as they sit
  const view = {
    game: 'kingdoms', phase: room.phase === 'playing' ? g.stage : room.phase, // 'select': they choose characters; 'turns'
    players: around.map(p => ({
      seat: seat(p.id), name: p.name, online: p.connected, streamer: p.userId === userId,
      avatar: p.bot ? `/bots/${p.bot}.svg` : room.profileOf(p.userId)?.avatar || null,
      ...(g && kingdom(room, p.id, ended)),
    })),
    until: null, // when the clock runs out, and how many seconds it had
    seconds: null,
  };
  if (!g) return view;
  const { sel, turn, revealed } = g;
  let round = null;
  Object.assign(view, {
    round: g.round, last: g.lastRound && !ended, each: g.perPlayer, // characters for each player
    heroes: g.chars.map(char => ({
      char, rank: CHARACTERS[char].rank, who: revealed.includes(char) ? seat(g.who[char]) : null,
      is: sel.faceUp.includes(char) ? 'out' : turn?.char === char ? 'now' : g.stage !== 'select' && CHARACTERS[char].rank <= g.called ? 'called' : null,
      marks: ['killed', 'bewitched', 'robbed'].filter(mark => g[mark] === char),
    })),
    story: g.log.flatMap(({ key, params }) => {
      if (key === 'cit.log.round') round = params.n;
      if (!DEEDS.has(key)) return [];
      const { name, other, from, thief, king, char, card, mine, theirs, gold, cards, n, framework, necropolis } = params;
      return [{ round, key, params: { name, other, from, thief, king, char, card, mine, theirs, gold, cards, n, framework, necropolis } }];
    }).slice(-10),
    winners: ended ? [seat(g.winner)] : null,
  });
  if (g.stage === 'select') Object.assign(view, { until: sel.endsAt, seconds: settings.pickSeconds, picker: seat(sel.seq[sel.step]) });
  if (turn) Object.assign(view, { until: turn.endsAt, seconds: settings.turnSeconds, turn: { seat: seat(turn.pid), char: turn.char, step: turn.stage, witch: turn.witch, only: turn.bewitchedOnly } });
  return view;
}
// one player's city, and what lies beside it
function kingdom(room, id, ended) {
  const { g, settings } = room, { gold, hand, city } = room.gp(id), final = ended && g.scores.find(s => s.pid === id);
  const score = final || room.scoreOf(id, true); // until the end the cards in the hand don't count: they would tell
  return {
    gold, hand: hand.length, crown: g.crown === id, left: room.isLeft(id),
    city: city.map(card => ({ card, color: info(card).color, cost: info(card).cost })),
    free: Math.max(0, settings.districtsToEnd - room.citySize(id)), // plots to build on until the city is complete
    first: g.firstComplete === id, complete: room.isComplete(id),
    heroes: g.revealed.filter(char => g.who[char] === id), // theirs, of those who have been called
    chosen: g.sel.seq.slice(0, g.sel.step).filter(x => x === id).length, // how many cards they have taken
    points: score.total, ...(final && { place: final.place, score: { districts: final.districts, colors: final.colors, complete: final.complete, extras: final.extras } }),
  };
}

// Tycoon: nothing on its table is secret. Only the order of the two decks is, and it isn't here.
const NEWS = new Set(['jailDoubles', 'bailForced', 'threeDoubles', 'jailed', 'noRentJail', 'rent', 'tax', 'pot', 'debt', 'debtPaid', 'bail', 'jailCard', 'bought', 'declined', 'auctionWon', 'auctionNone', 'card',
  'house', 'hotel', 'sold', 'mortgaged', 'unmortgaged', 'mortgageExpired', 'resigned', 'removed', 'bankrupt', 'tradeDone', 'tradeDeclined', 'tradeTimedOut', 'triples', 'mrMonopoly', 'roundLimit'].map(k => `mono.log.${k}`));
const TOWN = SQUARES.map(({ type, group = null, en, name: ru, shortEn, short: shortRu, price = null, amount = null, rent }) => ({
  type, group, en, ru, shortEn, shortRu, price, amount,
  base: rent ? rent[0] : { railway: RAILWAY_RENT[0], utility: UTILITY_RENT[0] }[type] ?? null, // the rent of the first one somebody has; for a utility how many times the dice
}));
function tycoonView(room, userId) {
  const { g, settings } = room, ended = room.phase === 'ended', turn = room.phase === 'playing' && g.turn;
  const seat = id => { const i = room.players.findIndex(p => p.id === id); return i < 0 ? null : i; };
  const around = g ? g.order.map(id => room.player(id)).filter(Boolean) : room.players; // in the order of their turns
  const view = {
    game: 'tycoon', phase: room.phase,
    players: around.map(p => ({
      seat: seat(p.id), name: p.name, online: p.connected, streamer: p.userId === userId, color: p.piece,
      avatar: p.bot ? `/bots/${p.bot}.svg` : room.profileOf(p.userId)?.avatar || null,
      ...(g && tycoon(room, p, ended)),
    })),
    until: null, // when the clock runs out, and how many seconds it had
    seconds: null,
  };
  if (!g) return view;
  const { lastDice, lastMove, lastCard, auction, debts: [debt], highlights } = g;
  Object.assign(view, {
    round: g.round, rounds: settings.roundLimit,
    board: TOWN.map((sq, i) => ({ ...sq, ...deed(room, i, seat) })),
    bank: { houses: g.housesLeft, towers: g.hotelsLeft, pot: settings.freeParking ? g.pot : null },
    dice: lastDice && { dice: lastDice.dice, speed: lastDice.speed ?? null, seat: seat(lastDice.pid), at: lastDice.at },
    // the way a piece went; public/live/tycoon.js walks it
    move: lastMove && { n: lastMove.seq, seat: seat(lastMove.pid), way: lastMove.segs.map(({ kind, from, to, deck, card }) => ({ kind, from, to, deck, card })) },
    card: lastCard && { deck: lastCard.deck, card: lastCard.id, seat: seat(lastCard.pid) },
    story: g.log.filter(e => NEWS.has(e.key)).slice(-10)
      .map(({ key, params: { name, owner, from, to, amount, square, deck, card, n } }) => ({ key, params: { name, owner, from, to, amount, square, deck, card, n } })),
    winners: ended ? [seat(g.winner)].filter(x => x !== null) : null,
  });
  if (ended) {
    const { rent, deal } = highlights;
    view.end = {
      worth: g.worth.map(({ round, w }) => ({ round, w: g.order.map(id => w[id] || 0) })), // in the order of `players`
      rent: rent && { from: seat(rent.from), to: seat(rent.to), amount: rent.amount, square: rent.square },
      deal: deal && { from: seat(deal.from), to: seat(deal.to), value: deal.value },
    };
  }
  if (!turn) return view;
  const { stage, offer, rolled } = turn, offers = g.trades, side = ({ props, cash, cards }) => ({ props, cash, cards });
  view.turn = { seat: seat(turn.pid), offer: stage === 'buy' ? offer : null, again: stage === 'roll' && rolled };
  const clock = (phase, until, seconds) => Object.assign(view, { phase, until: until || null, seconds });
  if (auction) {
    clock('auction', auction.endsAt, AUCTION_MS / 1000);
    view.auction = { square: auction.square, bid: auction.bid, bidder: seat(auction.bidder) };
  } else if (debt) {
    clock('debt', debt.endsAt, settings.turnSeconds);
    view.debt = { seat: seat(debt.pid), to: seat(debt.to), amount: debt.amount };
  } else if (offers.length) {
    clock('deal', offers.at(-1).endsAt, OFFER_MS / 1000);
    view.deals = offers.map(({ from, to, give, take }) => ({ from: seat(from), to: seat(to), give: side(give), take: side(take) }));
  } else clock(stage, turn.endsAt, settings.turnSeconds);
  return view;
}
// a player's money and where their piece stands
function tycoon(room, { id, left }, ended) {
  const { cash, pos, inJail, jailTurns, bankrupt, bankruptAt, finalPlace } = room.gp(id);
  return {
    cash, at: pos, queue: inJail ? jailTurns + 1 : null, out: bankrupt, left: !!left,
    ...(ended && { worth: bankrupt ? 0 : room.netWorth(id), place: id === room.g.winner ? 1 : finalPlace || (bankruptAt ? bankruptAt + 1 : 2) }),
  };
}
// a square that somebody owns: what stands on it and what it earns, for a utility how many times the dice
function deed(room, i, seat) {
  const own = room.prop(i), { type } = SQUARES[i];
  if (!own) return null;
  const rent = type === 'utility' ? UTILITY_RENT[room.owned(own.owner).filter(sq => SQUARES[sq].type === type).length - 1] : room.rentFor(i);
  return { owner: seat(own.owner), houses: own.houses, mortgaged: own.mortgaged, rent };
}

/**
 * `games`: { rooms, view } for each game that has a picture: its rooms by code, and what may be shown
 * of one. `tell(userId, open)` is called when an account's picture is opened somewhere, and when the
 * last one is closed.
 */
function createLive({ io, users, games, tell }) {
  const live = io.of('/live');
  const open = userId => [...live.sockets.values()].filter(s => s.data.owner === userId);
  const gameOf = room => games.find(g => g.rooms.get(room.code) === room); // none: the room is gone

  const cameAt = (room, userId) => room.cameAt.get(userId) || 0;
  // the room the account is at now; with several open, the one it came to last
  const roomOf = userId => games.flatMap(g => [...g.rooms.values()]).filter(room => room.byUser(userId)?.connected)
    .sort((a, b) => cameAt(b, userId) - cameAt(a, userId) || b.lastActivity - a.lastActivity)[0] || null;

  // Only a changed picture is sent: a message without a change would tell that someone at the table
  // has just made a secret move.
  function show(socket) {
    const { data } = socket, { owner, room: last } = data;
    clearTimeout(data.timer);
    let room = roomOf(owner);
    // gone from the room in the picture, but not to a newer one: maybe the page only reloads
    const seat = last && gameOf(last) && last.byUser(owner);
    if (!seat || seat.connected || (room && cameAt(room, owner) > cameAt(last, owner))) data.awayAt = null;
    else {
      data.awayAt ||= Date.now();
      const left = data.awayAt + AWAY_MS - Date.now();
      if (left > 0) { room = last; data.timer = setTimeout(show, left, socket).unref(); }
    }
    const view = room && gameOf(room).view(room, owner), text = JSON.stringify(view);
    data.room = room;
    if (text === data.sent) return;
    data.sent = text;
    // the last one says that this is another room than in the picture before: nothing moved from there to here
    socket.emit('picture', view, Date.now(), room !== data.shown);
    data.shown = room;
  }

  live.use((socket, next) => {
    const user = users.byLiveKey(socket.handshake.auth?.key);
    if (!user) return next(new Error('gone'));
    if (open(user.id).length >= MAX_PICTURES) return next(new Error('full'));
    socket.data.owner = user.id; // not userId: this isn't the player
    next();
  });
  live.on('connection', socket => {
    const { owner } = socket.data;
    if (open(owner).length === 1) tell(owner, true);
    socket.on('disconnect', () => {
      clearTimeout(socket.data.timer);
      if (!open(owner).length) tell(owner, false);
    });
    show(socket);
  });

  return {
    // `room` changed, or without one: a room is gone
    update(room) {
      for (const s of live.sockets.values()) if (!room || s.data.room === room || room.byUser(s.data.owner)) show(s);
    },
    isOpen: userId => open(userId).length > 0,
    // a new link: whoever has the old one sees nothing more
    renew(user) {
      const key = users.liveKey(user, true);
      this.close(user.id);
      return key;
    },
    close(userId) { for (const s of open(userId)) s.disconnect(true); },
  };
}

module.exports = { createLive, mafiaView, spyView, pokerView, kingdomsView, tycoonView };
