'use strict';

// Competitive Mafia (a "club table"): the strict ten-player game, with the site as its judge.
// Nobody leads it and the host has no say once it runs: every step has a clock, and when the clock
// runs out the game goes on by itself.
//
// Six townspeople, the Sheriff, the Don and two Mafia. Seats are drawn, roles stay hidden to the end.
//   deal     everyone looks at their role; it's over sooner when all have
//   plan     the Mafia meet, once; the Don can leave them a list of targets for the coming nights
//   speech   each living player in turn; the speaker may nominate one player
//   vote     the nominated are called in order; a vote is final and stays hidden until the call is
//            over; whoever hasn't voted by the last name votes for that one
//   defence  after a tie each of the tied speaks, then there's a second vote; the same tie again
//   lift     asks whether all of them leave
//   words    last words of whoever leaves
//   shot     every living Mafia picks alone; only the same pick by all of them kills
//   checks   the Don looks for the Sheriff, the Sheriff for the Mafia
//   best     whoever is killed on the first shooting night names three suspects
//   news     a few seconds to read what just happened
// The room (game.js) owns the players and passes itself in as `table`:
// { players, here(): is any person connected, playing or watching, assert(ok, key, params), log(key, params),
//   changed(), ended(), shuffle(list), setTimer, clearTimer }.

const SEATS = 10;
const TEAM = { citizen: 'town', sheriff: 'town', don: 'mafia', mafia: 'mafia' };
const DECK = ['don', 'mafia', 'mafia', 'sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen'];
const SECONDS = {
  deal: 12, plan: 60, news: 6, speech: 60, defence: 30, words: 60, vote: 5, lift: 8, shot: 15, checks: 15, best: 20,
  call: 10, // the first name of a vote: everyone has to see who's on the list
  silent: 10, // a speech lost to fouls: only time to nominate
  short: 30, // the same with three or four players left, when every word counts
  cutIn: 5, motion: 30,
  away: 15, // how long a turn waits for someone who lost the connection
  gone: 120, // away this long: out of the game
};
const MAX_FOULS = 3; // the third costs the next speech; there is no fourth, the button is gone
const QUIET_NIGHTS = 3; // nights in a row with nobody leaving in between: a draw
const PLAN_MAX = 5;
const SUSPECTS = 3;
const POINTS = { win: 1, best: { 2: 0.25, 3: 0.5 } };

// what the rest of the site (chat, voice, invites) sees of each step
const PHASE = { deal: 'night', plan: 'night', shot: 'night', checks: 'night', vote: 'vote', lift: 'vote', over: 'ended' };
const TURNS = ['speech', 'defence', 'words', 'best']; // steps that belong to one player

const isMafia = p => TEAM[p?.role] === 'mafia';

// Standings of a group: adds the points of one game (results() below) to what everyone already has.
// Whoever has more points is ahead; with the same points, whoever needed fewer games.
function addScores(standings, results) {
  const list = (standings || []).map(x => ({ ...x }));
  for (const r of results) {
    let row = list.find(x => (r.userId ? x.userId === r.userId : !x.userId && x.name === r.name));
    if (!row) list.push(row = { userId: r.userId, games: 0, wins: 0, points: 0 });
    row.name = r.name;
    row.games += 1;
    row.wins += r.won ? 1 : 0;
    row.points += r.points;
  }
  return list.sort((a, b) => b.points - a.points || a.games - b.games || a.name.localeCompare(b.name));
}

class ClubGame {
  constructor(table, state) {
    this.table = table;
    this.s = state;
    this.timers = {};
    this.seq = 0;
  }

  static start(table) {
    table.assert(table.players.length === SEATS, 'err.clubTen', { n: SEATS });
    table.shuffle(table.players).forEach((p, i) => { p.seat = i; });
    table.players.sort((a, b) => a.seat - b.seat);
    const deck = table.shuffle(DECK);
    table.players.forEach((p, i) => { p.role = deck[i]; p.alive = true; });
    const now = Date.now();
    const game = new ClubGame(table, {
      stage: null, at: now, endsAt: now, seconds: 0, held: false,
      day: 0, starter: -1, // seat of whoever spoke first on the last day
      turn: null, silent: false, queue: [], // whose turn it is and who comes after them
      nominated: [], // today's [{ by, target }], in order
      vote: null, // { candidates, index, votes: { voter: candidate }, round } while a vote runs
      lift: null, // { candidates, yes: [voters] }
      noVote: false, // someone was removed: the running or the next vote is dropped
      news: null, then: null,
      done: [], plan: [], shots: {}, checks: [], best: null,
      fouls: {}, muted: {}, cutIns: [], motion: null, motions: {},
      out: {}, // playerId -> { day, how: 'shot' | 'vote' | 'table' | 'left' }
      quiet: 0, leftSince: false,
      away: Object.fromEntries(table.players.filter(p => !p.connected).map(p => [p.id, now])),
      nights: [], ballots: [], // what happened, for the end
      decided: null, winner: null, // decided: the game is won, only the last words are left
    });
    game.log('club.log.begun');
    game.to('deal');
    return game;
  }

  // after a restart of the site: everyone is offline until their page reconnects
  static restore(table, state) {
    const game = new ClubGame(table, state);
    const s = state;
    const now = Date.now();
    s.cutIns = [];
    if (s.stage === 'over') return game;
    s.away = Object.fromEntries(table.players.filter(p => !p.bot).map(p => [p.id, now]));
    game.grace();
    if (s.motion) game.armMotion();
    return game;
  }

  toJSON() { return this.s; }

  dispose() {
    for (const k of Object.keys(this.timers)) this.clear(k);
  }

  // ---------- helpers ----------
  get phase() { return PHASE[this.s.stage] || (this.s.stage === 'news' && this.s.vote ? 'vote' : 'speech'); }
  player(id) { return this.table.players.find(p => p.id === id); }
  alive() { return this.table.players.filter(p => p.alive); }
  assert(ok, key, params) { this.table.assert(ok, key, params); }
  log(key, params = {}) { this.table.log(key, params); }
  tag(id) { const p = this.player(id); return { n: p.seat + 1, name: p.name }; } // for the log: "4 Anna"

  living(pid) {
    const p = this.player(pid);
    this.assert(p && p.alive, 'err.deadCannotAct');
    return p;
  }

  target(id) {
    const p = this.player(id);
    this.assert(p && p.alive, 'err.invalidTarget');
    return p;
  }

  clear(name) {
    if (this.timers[name]) this.table.clearTimer(this.timers[name]);
    this.timers[name] = null;
  }

  // ---------- the clock ----------
  to(stage, seconds = SECONDS[stage]) {
    const s = this.s;
    s.stage = stage;
    s.at = Date.now();
    s.seconds = seconds;
    s.held = false;
    s.cutIns = [];
    s.done = [];
    if (!TURNS.includes(stage)) s.turn = null;
    const p = s.turn && this.player(s.turn);
    s.endsAt = s.at + (p && !p.connected ? Math.min(seconds, SECONDS.away) : seconds) * 1000;
    this.arm();
    this.table.changed();
  }

  // a timer that was replaced does nothing
  arm() {
    this.clear('stage');
    const seq = ++this.seq;
    this.timers.stage = this.table.setTimer(() => {
      if (this.seq !== seq || this.s.stage === 'over') return;
      // nobody is here (the site restarted, the network is down for all): wait for the first one back
      if (!this.table.here()) this.s.held = true;
      else this.next();
    }, Math.max(0, this.s.endsAt - Date.now()));
  }

  // Time for the pages to come back after a restart or a room without anybody. It counts as the step's
  // own time, so the speaker's return doesn't cut it short.
  grace() {
    const s = this.s;
    s.endsAt = Math.max(s.endsAt, Date.now() + SECONDS.away * 1000);
    s.at = Math.max(s.at, s.endsAt - s.seconds * 1000);
    this.arm();
  }

  // the connection of a player, or of someone who watches, came back or was lost
  presence(p) {
    const s = this.s;
    if (s.stage === 'over') return;
    const now = Date.now();
    if (p.connected) delete s.away[p.id];
    else if (this.player(p.id)) s.away[p.id] ||= now;
    if (s.held && p.connected) {
      s.held = false;
      for (const id of Object.keys(s.away)) s.away[id] = now; // nobody was here, so nobody is late yet
      this.grace();
    } else if (s.turn === p.id) {
      const full = s.at + s.seconds * 1000;
      s.endsAt = p.connected ? Math.max(full, now + 1000) : Math.min(full, now + SECONDS.away * 1000);
      this.arm();
    }
  }

  // ---------- what comes next ----------
  next() {
    const s = this.s;
    if (this.dropAbsent()) return undefined;
    switch (s.stage) {
      case 'deal': return this.to('plan');
      case 'plan': return this.beginDay();
      case 'news': return this[s.then]();
      case 'speech': return this.nextSpeaker();
      case 'defence': return this.nextDefence();
      case 'vote': return this.nextCandidate();
      case 'lift': return this.closeLift();
      case 'best': return this.closeBest();
      case 'words': return this.nextWords();
      case 'shot': return this.to('checks');
      case 'checks': return this.dawn();
      default: return undefined;
    }
  }

  tell(kind, then, params = {}) {
    this.s.news = { kind, ...params };
    this.s.then = then;
    this.to('news');
  }

  // whoever has been away too long leaves the game; true when that already moved the game on
  dropAbsent() {
    const s = this.s;
    for (const p of this.alive()) {
      if (s.away[p.id] && Date.now() - s.away[p.id] >= SECONDS.gone * 1000 && this.remove(p, 'left')) return true;
    }
    return false;
  }

  // "I've seen my role", or for the Mafia "we've agreed": no need to wait for the clock
  done(pid) {
    const s = this.s;
    const all = s.stage === 'deal' ? this.alive() : s.stage === 'plan' ? this.alive().filter(isMafia) : [];
    this.assert(all.some(p => p.id === pid), 'err.clubNotNow');
    if (!s.done.includes(pid)) s.done.push(pid);
    if (all.every(p => s.done.includes(p.id) || !p.connected)) this.next();
    else this.table.changed();
  }

  // ---------- the day ----------
  beginDay() {
    const s = this.s;
    s.day += 1;
    s.nominated = [];
    s.motions = {};
    const alive = this.alive();
    // the first day opens with seat 1, every later one with the next living player after that
    const first = Math.max(0, alive.findIndex(p => p.seat > s.starter));
    s.queue = alive.slice(first).concat(alive.slice(0, first)).map(p => p.id);
    s.starter = alive[first].seat;
    this.log('club.log.day', { day: s.day, ...this.tag(s.queue[0]) });
    this.nextSpeaker();
  }

  // the next living player of the queue, or null
  nextTurn() {
    const s = this.s;
    do s.turn = s.queue.shift() || null; while (s.turn && !this.player(s.turn).alive);
    return s.turn;
  }

  nextSpeaker() {
    const s = this.s;
    s.silent = false;
    if (!this.nextTurn()) return this.openVote();
    if (!s.muted[s.turn]) return this.to('speech');
    delete s.muted[s.turn];
    if (this.alive().length <= 4) return this.to('speech', SECONDS.short);
    s.silent = true;
    return this.to('speech', SECONDS.silent);
  }

  // the speaker is done before the clock
  endTurn(pid) {
    this.assert(TURNS.includes(this.s.stage) && this.s.turn === pid, 'err.clubNotYourTurn');
    this.next();
  }

  nominate(pid, targetId) {
    const s = this.s;
    this.assert(s.stage === 'speech' && s.turn === pid, 'err.clubNotYourTurn');
    this.assert(!s.nominated.some(x => x.by === pid), 'err.clubNominatedOnce');
    const t = this.target(targetId);
    this.assert(!s.nominated.some(x => x.target === t.id), 'err.clubAlreadyNominated');
    s.nominated.push({ by: pid, target: t.id });
    this.log('club.log.nominated', { by: this.tag(pid), target: this.tag(t.id) });
    this.table.changed();
  }

  // ---------- the vote ----------
  openVote() {
    const s = this.s;
    const candidates = s.nominated.map(x => x.target);
    if (s.noVote) { s.noVote = false; return this.noVote('removed'); }
    if (!candidates.length) return this.noVote('nobody');
    if (s.day === 1 && candidates.length === 1) return this.noVote('one');
    return this.ballot(candidates, 1);
  }

  noVote(why) {
    this.log('club.log.noVote.' + why);
    this.s.vote = this.s.lift = null;
    this.tell('noVote', 'beginNight', { why });
  }

  ballot(candidates, round) {
    this.s.vote = { candidates, index: 0, votes: {}, round };
    if (candidates.length === 1) return this.closeBallot();
    return this.to('vote', SECONDS.call);
  }

  // for the player being called now; can't be taken back. The page says whom it was showing: a press
  // that arrives a moment late must not count for the next name.
  castVote(pid, targetId) {
    const v = this.s.vote;
    this.assert(this.s.stage === 'vote', 'err.votingClosed');
    this.living(pid);
    this.assert(!v.votes[pid], 'err.clubVoted');
    this.assert(targetId === v.candidates[v.index], 'err.clubTooLate');
    v.votes[pid] = v.candidates[v.index];
    if (this.alive().every(p => v.votes[p.id])) this.closeBallot();
    else this.table.changed();
  }

  nextCandidate() {
    const v = this.s.vote;
    v.index += 1;
    // every vote that's left goes to the last name, so there is nothing to wait for
    if (v.index >= v.candidates.length - 1) return this.closeBallot();
    return this.to('vote');
  }

  closeBallot() {
    const s = this.s;
    const v = s.vote;
    const last = v.candidates.at(-1);
    for (const p of this.alive()) v.votes[p.id] ||= last;
    v.index = v.candidates.length;
    const tally = v.candidates.map(id => ({ id, n: Object.values(v.votes).filter(x => x === id).length }));
    const most = Math.max(...tally.map(x => x.n));
    const top = tally.filter(x => x.n === most).map(x => x.id);
    s.ballots.push({ day: s.day, round: v.round, candidates: v.candidates, votes: { ...v.votes } });
    this.log('club.log.tally', { tally: tally.map(x => ({ ...this.tag(x.id), votes: x.n })) });
    if (top.length === 1) return this.leave(top, 'votedOut');
    if (v.round > 1 && top.length === v.candidates.length) {
      // a whole table can't leave, and neither can three of nine
      const n = this.alive().length;
      if (top.length === n || (top.length === 3 && n === 9)) return this.stay(top);
      s.lift = { candidates: top, yes: [], voted: [] };
      return this.tell('tieAgain', 'openLift', { ids: top });
    }
    s.queue = top.slice();
    v.tied = top;
    return this.tell('tie', 'nextDefence', { ids: top });
  }

  nextDefence() {
    if (this.nextTurn()) return this.to('defence');
    return this.ballot(this.s.vote.tied, this.s.vote.round + 1);
  }

  openLift() { this.to('lift'); }

  liftVote(pid, yes) {
    const l = this.s.lift;
    this.assert(this.s.stage === 'lift', 'err.votingClosed');
    this.living(pid);
    this.assert(!l.voted.includes(pid), 'err.clubVoted');
    l.voted.push(pid);
    if (yes) l.yes.push(pid);
    if (this.alive().every(p => l.voted.includes(p.id))) this.closeLift();
    else this.table.changed();
  }

  closeLift() {
    const s = this.s;
    const { candidates, yes } = s.lift;
    s.ballots.push({ day: s.day, lift: true, candidates, yes });
    this.log('club.log.lift', { yes: yes.length, of: this.alive().length });
    if (yes.length * 2 > this.alive().length) return this.leave(candidates, 'lifted');
    return this.stay(candidates);
  }

  stay(ids) {
    this.s.vote = this.s.lift = null;
    this.log('club.log.stay', { who: ids.map(id => this.tag(id)) });
    this.tell('stay', 'beginNight', { ids });
  }

  // out by the vote: news, last words, night
  leave(ids, kind) {
    const s = this.s;
    s.vote = s.lift = null;
    for (const id of ids) this.takeOut(id, 'vote');
    s.decided = this.whoWon();
    this.log('club.log.' + kind, { who: ids.map(id => this.tag(id)) });
    s.queue = ids.slice();
    s.after = 'beginNight';
    this.tell(kind, 'nextWords', { ids });
  }

  takeOut(id, how) {
    const s = this.s;
    this.player(id).alive = false;
    s.out[id] = { day: s.day, how };
    s.leftSince = true;
    s.cutIns = s.cutIns.filter(c => c.pid !== id);
    // the Mafia can still pick someone else tonight
    if (s.stage === 'shot') for (const by of Object.keys(s.shots)) if (s.shots[by] === id) delete s.shots[by];
    if (s.motion && [s.motion.target, s.motion.by].includes(id)) this.dropMotion();
  }

  nextWords() {
    const s = this.s;
    s.turn = s.queue.shift() || null;
    if (s.turn) return this.to('words');
    if (s.decided) return this.finish(s.decided);
    return this[s.after]();
  }

  // ---------- the night ----------
  beginNight() {
    const s = this.s;
    s.shots = {};
    s.news = null;
    this.dropMotion();
    this.log('club.log.night', { day: s.day });
    this.to('shot');
  }

  // the Don's list for the coming nights, seen by the Mafia only
  setPlan(pid, ids) {
    this.assert(this.s.stage === 'plan' && this.living(pid).role === 'don', 'err.noActionTonight');
    this.assert(Array.isArray(ids) && ids.length <= PLAN_MAX && new Set(ids).size === ids.length, 'err.invalidTarget');
    this.s.plan = ids.map(id => this.target(id).id);
    this.table.changed();
  }

  shoot(pid, targetId) {
    this.assert(this.s.stage === 'shot', 'err.notNight');
    this.assert(isMafia(this.living(pid)), 'err.noActionTonight');
    this.s.shots[pid] = this.target(targetId).id;
    this.table.changed();
  }

  check(pid, targetId) {
    const s = this.s;
    this.assert(s.stage === 'checks', 'err.notNight');
    const p = this.living(pid);
    this.assert(p.role === 'don' || p.role === 'sheriff', 'err.noActionTonight');
    this.assert(!s.checks.some(c => c.by === pid && c.day === s.day), 'err.clubCheckedOnce');
    const t = this.target(targetId);
    this.assert(t.id !== pid, 'err.invalidTarget');
    s.checks.push({ day: s.day, by: pid, target: t.id, yes: p.role === 'don' ? t.role === 'sheriff' : isMafia(t) });
    this.table.changed();
  }

  dawn() {
    const s = this.s;
    const picks = this.alive().filter(isMafia).map(p => s.shots[p.id] || null);
    const agreed = picks[0] && picks.every(x => x === picks[0]) ? this.player(picks[0]) : null;
    const killed = agreed?.alive ? agreed.id : null; // they may have left the game since the shot
    s.nights.push({ day: s.day, shots: { ...s.shots }, killed });
    if (killed) {
      s.quiet = 0;
      this.takeOut(killed, 'shot');
      s.leftSince = false;
      s.decided = this.whoWon();
      this.log('club.log.killed', this.tag(killed));
      s.queue = [killed];
      s.after = 'beginDay';
      // the best move: only for the very first one killed, and not after a day that cost two players
      const first = s.day === 1 && Object.values(s.out).filter(o => o.how === 'vote').length < 2;
      return this.tell('killed', first ? 'openBest' : 'nextWords', { ids: [killed] });
    }
    s.quiet = s.leftSince ? 1 : s.quiet + 1;
    s.leftSince = false;
    this.log('club.log.miss');
    if (s.quiet >= QUIET_NIGHTS) return this.finish('draw');
    return this.tell('miss', 'beginDay');
  }

  openBest() {
    const s = this.s;
    s.turn = s.queue[0];
    s.best = { by: s.turn, ids: null };
    this.to('best');
  }

  // can be changed until the clock runs out or the player is done (endTurn)
  bestMove(pid, ids) {
    const s = this.s;
    this.assert(s.stage === 'best' && s.turn === pid, 'err.clubNotYourTurn');
    this.assert(Array.isArray(ids) && ids.length <= SUSPECTS && new Set(ids).size === ids.length, 'err.invalidTarget');
    this.assert(!ids.includes(pid), 'err.invalidTarget');
    s.best.ids = ids.map(id => { this.assert(this.player(id), 'err.invalidTarget'); return id; });
    this.table.changed();
  }

  closeBest() {
    const s = this.s;
    s.best.ids ||= [];
    if (s.best.ids.length) this.log('club.log.best', { ...this.tag(s.best.by), who: s.best.ids.map(id => this.tag(id)) });
    this.nextWords();
  }

  // ---------- fouls and order at the table ----------
  // a few seconds in someone else's speech, at the price of a foul
  cutIn(pid) {
    const s = this.s;
    this.assert(['speech', 'defence'].includes(s.stage) && s.turn !== pid, 'err.clubNoCutIn');
    this.living(pid);
    const fouls = s.fouls[pid] || 0;
    this.assert(fouls < MAX_FOULS, 'err.clubNoFoulsLeft', { n: MAX_FOULS });
    const now = Date.now();
    s.cutIns = s.cutIns.filter(c => c.until > now);
    this.assert(!s.cutIns.some(c => c.pid === pid), 'err.clubNoCutIn');
    s.fouls[pid] = fouls + 1;
    if (s.fouls[pid] === MAX_FOULS) s.muted[pid] = true;
    s.cutIns.push({ pid, until: now + SECONDS.cutIn * 1000 });
    this.log('club.log.foul', { ...this.tag(pid), fouls: s.fouls[pid], max: MAX_FOULS });
    this.armCutIns();
    this.table.changed();
  }

  // the pages go by what they were last told, so they hear of the end of each cut-in, not only of the last
  armCutIns() {
    const s = this.s;
    this.clear('cutIn');
    if (!s.cutIns.length) return;
    this.timers.cutIn = this.table.setTimer(() => {
      s.cutIns = s.cutIns.filter(c => c.until > Date.now());
      this.armCutIns();
      this.table.changed();
    }, Math.max(0, Math.min(...s.cutIns.map(c => c.until)) - Date.now()) + 50);
  }

  // The site can't judge what people say, so the table can: more than half of the living players
  // together remove someone. It costs the table its vote, so it's no second vote of the day.
  proposeRemoval(pid, targetId) {
    const s = this.s;
    this.assert(this.phase !== 'night' && s.stage !== 'over', 'err.clubNotNow');
    this.living(pid);
    const t = this.target(targetId);
    this.assert(t.id !== pid, 'err.invalidTarget');
    this.assert(!s.motion && !s.motions[pid], 'err.clubNotNow');
    s.motions[pid] = true;
    s.motion = { by: pid, target: t.id, yes: [pid], endsAt: Date.now() + SECONDS.motion * 1000 };
    this.armMotion();
    this.table.changed();
  }

  dropMotion() {
    this.clear('motion');
    this.s.motion = null;
  }

  armMotion() {
    this.clear('motion');
    this.timers.motion = this.table.setTimer(() => { this.s.motion = null; this.table.changed(); }, Math.max(0, this.s.motion.endsAt - Date.now()));
  }

  agreeRemoval(pid) {
    const m = this.s.motion;
    this.assert(m, 'err.clubNotNow');
    this.living(pid);
    this.assert(!m.yes.includes(pid) && pid !== m.target, 'err.clubVoted');
    m.yes.push(pid);
    const yes = m.yes.filter(id => this.player(id).alive).length;
    if (yes * 2 <= this.alive().length || !this.remove(this.player(m.target), 'table')) this.table.changed();
  }

  // Out at once and without last words: put out by the table, or gone. True when the game moved on.
  remove(p, how) {
    const s = this.s;
    if (s.stage === 'over' || !p?.alive) return false;
    this.takeOut(p.id, how);
    this.log('club.log.removed.' + how, this.tag(p.id));
    if (s.decided) return false; // the game was already won: this changes nothing
    s.decided = this.whoWon();
    if (s.decided) { this.finish(s.decided); return true; }
    if (s.vote) { this.noVote('removed'); return true; }
    s.noVote = true;
    if (s.stage === 'speech' && s.turn === p.id) { this.nextSpeaker(); return true; }
    return false;
  }

  // the player pressed "leave"
  quit(pid) {
    if (!this.remove(this.player(pid), 'left')) this.table.changed();
  }

  speakers() {
    const s = this.s;
    if (!['speech', 'defence', 'words'].includes(s.stage)) return [];
    const now = Date.now();
    return [...(s.turn && !s.silent ? [s.turn] : []), ...s.cutIns.filter(c => c.until > now).map(c => c.pid)];
  }

  // Who may be heard now, the same answer for the whole room, so it can't give a role away:
  // null is the room's usual rule (at night the Mafia among themselves), strict is only these players.
  floor() {
    return ['plan', 'over'].includes(this.s.stage) ? null : { ids: this.speakers(), strict: true };
  }

  // ---------- the end ----------
  whoWon() {
    const alive = this.alive();
    const mafia = alive.filter(isMafia).length;
    if (!mafia) return 'town';
    return mafia * 2 >= alive.length ? 'mafia' : null;
  }

  finish(winner) {
    const s = this.s;
    this.dispose();
    s.stage = 'over';
    s.winner = winner;
    s.vote = s.lift = s.motion = s.turn = null;
    s.cutIns = [];
    this.log('club.log.won.' + winner);
    this.table.ended();
  }

  // The score sheet, best first: 1 point for a win, and a part of a point for a good "best move".
  // Whoever was removed gets nothing.
  results() {
    const s = this.s;
    return this.table.players.map(p => {
      const team = TEAM[p.role];
      const won = team === s.winner;
      const removed = ['table', 'left'].includes(s.out[p.id]?.how);
      const hits = s.best?.by === p.id && team === 'town' ? (s.best.ids || []).filter(id => isMafia(this.player(id))).length : 0;
      const best = removed ? 0 : POINTS.best[hits] || 0;
      return {
        id: p.id, userId: p.userId || null, name: p.name, seat: p.seat, role: p.role, team, won: won && !removed,
        best, points: (won && !removed ? POINTS.win : 0) + best, fouls: s.fouls[p.id] || 0, out: s.out[p.id] || null,
      };
    }).sort((a, b) => b.points - a.points || a.seat - b.seat);
  }

  // for the game night archive, in the shape the casual game uses
  timeline(name) {
    const gone = how => Object.entries(this.s.out).filter(([, o]) => how(o));
    const days = Array.from({ length: this.s.day }, (_, i) => i + 1);
    return days.flatMap(day => {
      const left = gone(o => o.day === day && o.how !== 'shot').map(([id]) => name(id));
      const night = this.s.nights.find(x => x.day === day);
      return [
        ...(left.length ? left : [null]).map(out => ({ type: 'vote', day, out })), // a name each, as src/forget.js needs them
        ...(night ? [{ type: 'night', day, killed: night.killed ? name(night.killed) : null, saved: false }] : []),
      ];
    });
  }

  // ---------- what one player sees ----------
  viewFor(pid) {
    const s = this.s;
    const me = this.player(pid);
    const over = s.stage === 'over';
    const mafia = isMafia(me);
    const v = {
      stage: s.stage, endsAt: s.endsAt, length: s.seconds, held: s.held, day: s.day, seconds: SECONDS, maxFouls: MAX_FOULS,
      turn: s.turn, silent: s.silent, next: TURNS.includes(s.stage) ? s.queue.filter(id => s.stage === 'words' || this.player(id).alive) : [],
      nominated: s.nominated, noVote: s.noVote, news: s.stage === 'news' ? s.news : null,
      // the votes for a name are shown once its call is over; my own at once
      vote: s.vote && {
        candidates: s.vote.candidates, index: s.vote.index, round: s.vote.round, mine: s.vote.votes[pid] || null,
        votes: Object.fromEntries(Object.entries(s.vote.votes).filter(([, id]) => s.vote.candidates.indexOf(id) < s.vote.index)),
      },
      lift: s.lift && { candidates: s.lift.candidates, voted: s.lift.voted.includes(pid) },
      ballots: s.ballots, best: s.best?.ids && (s.stage !== 'best' || s.turn === pid) ? s.best : null,
      fouls: s.fouls, muted: Object.keys(s.muted), cutIns: s.cutIns, speakers: this.speakers(),
      motion: s.motion, canPropose: !!me?.alive && !s.motion && !s.motions[pid] && this.phase !== 'night' && !over,
      out: s.out, winner: s.winner,
      // mine alone
      done: s.done.includes(pid),
      plan: mafia || over ? s.plan : null,
      shot: s.stage === 'shot' && mafia ? s.shots[pid] || null : null,
      checks: over ? s.checks : s.checks.filter(c => c.by === pid),
    };
    if (over) { v.results = this.results(); v.nights = s.nights; }
    return v;
  }
}

module.exports = { ClubGame, addScores, SEATS, TEAM, DECK, SECONDS, MAX_FOULS, isMafia };
