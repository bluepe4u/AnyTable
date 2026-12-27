'use strict';

// The competitive game of Mafia (src/mafia-club.js), played through the room with a clock that
// only moves when a test moves it.
const test = require('node:test');
const assert = require('node:assert');
const { Room } = require('../src/game');
const { Bots } = require('../src/bots');
const { SECONDS, DECK, TEAM } = require('../src/mafia-club');

// seat 1 is the Don, 2 and 3 the Mafia, 4 the Sheriff, 5 to 10 the townspeople
const ROLES = ['don', 'mafia', 'mafia', 'sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen'];
const options = extra => ({ code: 'CLUB', ...extra });

function table(t, { players = 10, start = true, extra = {} } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const g = { ended: [], archived: [] };
  const opts = options({ onClubEnd: (room, sheet) => { g.ended.push(sheet); }, onArchive: r => g.archived.push(r), onGameEnd: () => g.ended.push('casual'), ...extra });
  g.room = new Room(opts);
  for (let i = 1; i <= players; i++) g.room.join('P' + i, { userId: 'u' + i });
  g.host = g.room.hostId;
  g.room.updateSettings(g.host, { club: true });
  g.pass = seconds => { for (let i = 0; i < seconds * 10; i++) t.mock.timers.tick(100); };
  g.seat = n => g.room.players[n - 1]; // by the number on the seat
  g.called = () => { const p = g.room.player(g.s.vote?.candidates[g.s.vote.index]); return p && p.seat + 1; }; // whose turn it is in the vote
  g.move = (n, name, value = name === 'castVote' ? g.called() : undefined) => g.room.clubMove(g.seat(n).id, name, Array.isArray(value) ? value.map(x => g.seat(x).id) : typeof value === 'number' ? g.seat(value).id : value);
  g.view = n => g.room.viewFor(g.seat(n).id);
  g.is = (stage, turn) => {
    assert.equal(g.s.stage, stage);
    if (turn) assert.equal(g.room.player(g.s.turn).seat + 1, turn);
  };
  g.to = (stage, limit = 1200) => { for (let i = 0; g.s.stage !== stage; i++) { assert.ok(i < limit, `never got to ${stage}, still ${g.s.stage}`); g.pass(1); } };
  Object.defineProperty(g, 's', { get: () => g.room.club.s });
  // the speeches of one day: { 2: 5 } = seat 2 nominates seat 5
  g.speeches = (names = {}) => {
    const day = g.s.day;
    while (g.s.stage === 'speech' && g.s.day === day) {
      const n = g.room.player(g.s.turn).seat + 1;
      if (names[n]) g.move(n, 'nominate', names[n]);
      g.move(n, 'endTurn');
    }
  };
  // votes: { 5: [1, 2] } = seats 1 and 2 vote for seat 5; everyone else is left for the last name
  g.votes = votes => {
    g.is('vote');
    const round = g.s.vote.round;
    while (g.s.stage === 'vote' && g.s.vote.round === round) {
      const v = g.s.vote;
      const n = g.room.player(v.candidates[v.index]).seat + 1;
      for (const x of votes[n] || []) g.move(x, 'castVote');
      g.pass(g.s.seconds);
    }
  };
  // the whole night: who each Mafia picks, and what is checked
  g.night = ({ kill, shots = {}, don, sheriff } = {}) => {
    g.to('shot');
    for (const n of [1, 2, 3]) if (g.seat(n).alive && (shots[n] || kill)) g.move(n, 'shoot', shots[n] || kill);
    g.to('checks');
    if (don) g.move(1, 'check', don);
    if (sheriff) g.move(4, 'check', sheriff);
    g.pass(SECONDS.checks);
  };
  if (start) {
    g.room.start(g.host);
    g.room.players.forEach((p, i) => { p.role = ROLES[i]; });
  }
  return g;
}
// into the first day
const firstDay = g => { g.to('speech'); assert.equal(g.s.day, 1); };
// a day without a vote and the night after it
const quietDay = (g, night) => { g.to('speech'); g.speeches(); g.night(night); };

test('gentler words and transcripts, chosen for the casual game, are off here and kept for it', t => {
  const g = table(t, { start: false });
  Object.assign(g.room.settings, { family: true, transcripts: true });
  const seen = () => { const { family, transcripts } = g.room.viewFor(g.host).settings; return [family, transcripts]; };
  assert.deepEqual(seen(), [false, false]);
  g.room.updateSettings(g.host, { club: false });
  assert.deepEqual(seen(), [true, true]);
});

test('no page ever gets a half-dealt game', t => {
  const g = table(t, { start: false }), sent = [];
  g.room.onChange = room => { if (room.phase !== 'lobby') sent.push(room.players.map(p => room.viewFor(p.id))); };
  g.room.start(g.host);
  assert.ok(sent.length);
  for (const v of sent.flat()) assert.ok(v.club && v.me.role && v.roleInfo[v.me.role], `${v.me.role} without the competitive game`);
});

test('needs exactly ten players, draws the seats and deals the fixed roles', t => {
  const g = table(t, { players: 9, start: false });
  assert.throws(() => g.room.start(g.host), /err\.clubTen/);
  assert.equal(g.room.viewFor(g.host).roleCountsError.key, 'err.clubTen');
  g.room.join('P10');
  assert.equal(g.room.viewFor(g.host).roleCountsError, null);
  g.room.join('P11'); // the eleventh watches
  assert.equal(g.room.spectators.length, 1);
  const before = g.room.players.map(p => p.name);
  g.room.start(g.host);
  assert.deepEqual(g.room.players.map(p => p.role).sort(), DECK.slice().sort());
  assert.deepEqual(g.room.players.map(p => p.seat), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(g.room.players.map(p => p.name).sort(), before.sort());
});

test('seats are drawn at random', () => {
  const firsts = new Set();
  for (let i = 0; i < 40; i++) {
    const room = new Room({ code: 'X', setTimer: () => 0, clearTimer: () => {} });
    for (let k = 1; k <= 10; k++) room.join('P' + k);
    room.updateSettings(room.hostId, { club: true });
    room.start(room.hostId);
    firsts.add(room.players[0].name);
  }
  assert.ok(firsts.size > 3);
});

test('with more than ten in the lobby the competitive game can\'t be chosen', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const room = new Room({ code: 'X' });
  for (let k = 1; k <= 11; k++) room.join('P' + k);
  assert.throws(() => room.updateSettings(room.hostId, { club: true }), /err\.clubTen/);
  assert.equal(room.settings.club, false);
});

test('the host leads nothing, and the casual moves are closed', t => {
  const g = table(t);
  const h = g.host;
  for (const f of [r => r.forceEndNight(h), r => r.skipToVote(h), r => r.forceEndVote(h), r => r.extendSpeech(h), r => r.endSpeech(h), r => r.vote(h, 'skip'), r => r.nightAction(h, h)]) {
    assert.throws(() => f(g.room), /err\.clubNoSay/);
  }
  assert.throws(() => g.room.clubMove(h, 'finish', 'town'), /err\.invalidTarget/);
  assert.throws(() => g.room.clubMove('nobody', 'castVote'), /err\.deadCannotAct/);
});

test('first night: everyone sees their role, the Mafia meet, nobody is killed or checked', t => {
  const g = table(t);
  g.is('deal');
  assert.throws(() => g.move(5, 'shoot', 6), /err\.notNight/);
  for (let n = 1; n <= 10; n++) g.move(n, 'done');
  g.is('plan');
  assert.deepEqual(g.room.club.floor(), null); // the Mafia among themselves
  assert.ok(g.view(1).chat.canPost.mafia && g.view(3).chat.canPost.mafia);
  assert.ok(!g.view(4).chat.canPost.mafia && !g.view(4).chat.canPost.town);
  assert.throws(() => g.move(2, 'setPlan', [5, 6]), /err\.noActionTonight/);
  g.move(1, 'setPlan', [5, 6]);
  assert.deepEqual(g.view(3).club.plan, [g.seat(5).id, g.seat(6).id]);
  assert.equal(g.view(5).club.plan, null);
  assert.throws(() => g.move(5, 'done'), /err\.clubNotNow/); // only the Mafia end their minute early
  g.pass(SECONDS.plan - 1);
  g.is('plan');
  g.pass(1);
  g.is('speech', 1);
  assert.equal(g.room.phase, 'speech');
  assert.equal(g.s.day, 1);
  assert.ok(g.room.players.every(p => p.alive));
});

test('the Mafia end their minute early only when all of them agree', t => {
  const g = table(t);
  g.to('plan');
  g.move(1, 'done');
  g.move(2, 'done');
  g.is('plan');
  g.move(3, 'done');
  g.is('speech', 1);
});

test('speeches go round the table; each day opens one seat further', t => {
  const g = table(t);
  firstDay(g);
  for (let n = 1; n <= 10; n++) {
    g.is('speech', n);
    assert.deepEqual(g.room.club.floor(), { ids: [g.seat(n).id], strict: true });
    if (n === 1) { g.pass(SECONDS.speech - 1); g.is('speech', 1); g.pass(1); } else g.move(n, 'endTurn');
  }
  assert.deepEqual(g.room.club.floor(), { ids: [], strict: true }); // nobody talks between the steps
  g.night({ kill: 2 });
  g.to('speech');
  assert.equal(g.s.day, 2);
  g.is('speech', 3); // seat 2 is gone
  assert.throws(() => g.move(4, 'endTurn'), /err\.clubNotYourTurn/);
  const order = [];
  while (g.s.stage === 'speech') { const n = g.room.player(g.s.turn).seat + 1; order.push(n); g.move(n, 'endTurn'); }
  assert.deepEqual(order, [3, 4, 5, 6, 7, 8, 9, 10, 1]);
});

test('one nomination in one\'s own speech, and nobody twice', t => {
  const g = table(t);
  firstDay(g);
  assert.throws(() => g.move(2, 'nominate', 5), /err\.clubNotYourTurn/);
  g.move(1, 'nominate', 5);
  assert.throws(() => g.move(1, 'nominate', 6), /err\.clubNominatedOnce/);
  g.move(1, 'endTurn');
  assert.throws(() => g.move(2, 'nominate', 5), /err\.clubAlreadyNominated/);
  g.move(2, 'nominate', 6); // the refused one doesn't count
  assert.deepEqual(g.view(9).club.nominated.map(x => x.target), [g.seat(5).id, g.seat(6).id]);
});

test('no vote without a nomination, nor with a single one on the first day', t => {
  const g = table(t);
  firstDay(g);
  g.speeches({ 1: 5 });
  assert.equal(g.s.news.why, 'one');
  g.night();
  g.to('speech');
  g.speeches();
  assert.equal(g.s.news.why, 'nobody');
  g.night({ kill: 10 });
  g.to('speech');
  g.speeches({ 4: 1 }); // later a single one is voted on: every vote goes there
  assert.equal(g.s.news.kind, 'votedOut');
  assert.equal(g.seat(1).alive, false);
});

test('the vote goes in the order of nomination, is final, and stays hidden until the call is over', t => {
  const g = table(t);
  firstDay(g);
  g.speeches({ 1: 5, 2: 6, 3: 7 });
  g.is('vote');
  assert.equal(g.room.phase, 'vote');
  g.move(4, 'castVote');
  assert.throws(() => g.move(4, 'castVote'), /err\.clubVoted/);
  assert.equal(g.view(4).club.vote.mine, g.seat(5).id);
  assert.deepEqual(g.view(8).club.vote.votes, {});
  assert.throws(() => g.move(3, 'castVote', 6), /err\.clubTooLate/); // not the name being called
  g.pass(SECONDS.call);
  assert.deepEqual(g.view(8).club.vote.votes, { [g.seat(4).id]: g.seat(5).id });
  assert.throws(() => g.move(4, 'castVote'), /err\.clubVoted/);
  for (const n of [1, 2]) g.move(n, 'castVote');
  g.pass(SECONDS.vote); // seven are left: they go to the last name at once
  assert.equal(g.s.news.kind, 'votedOut');
  assert.deepEqual(g.s.news.ids, [g.seat(7).id]);
  assert.equal(Object.values(g.s.ballots[0].votes).filter(x => x === g.seat(7).id).length, 7);
  assert.equal(g.view(8).players.find(p => p.id === g.seat(7).id).role, null); // the role stays hidden
  g.to('words');
  g.is('words', 7);
  assert.deepEqual(g.room.club.floor().ids, [g.seat(7).id]); // out, and still heard by all
  g.move(7, 'endTurn');
  g.is('shot');
});

test('a tie: the tied speak, a second vote, then a vote on both leaving', t => {
  const g = table(t);
  firstDay(g);
  g.speeches({ 1: 5, 2: 6 });
  g.votes({ 5: [1, 2, 3, 4, 7] });
  assert.equal(g.s.news.kind, 'tie');
  g.to('defence');
  g.is('defence', 5);
  g.pass(SECONDS.defence);
  g.is('defence', 6);
  g.move(6, 'endTurn');
  g.votes({ 5: [1, 2, 3, 4, 7] });
  assert.equal(g.s.news.kind, 'tieAgain');
  g.to('lift');
  assert.throws(() => g.move(5, 'castVote'), /err\.votingClosed/);
  for (const n of [1, 2, 3, 4, 5]) g.move(n, 'liftVote', true); // half isn't enough
  g.pass(SECONDS.lift);
  assert.equal(g.s.news.kind, 'stay');
  assert.ok(g.seat(5).alive && g.seat(6).alive);
  g.to('shot');
});

test('more than half can send all the tied away, each with last words', t => {
  const g = table(t);
  firstDay(g);
  g.speeches({ 1: 5, 2: 6 });
  for (let i = 0; i < 2; i++) { g.votes({ 5: [1, 2, 3, 4, 7] }); if (!i) { g.to('defence'); g.move(5, 'endTurn'); g.move(6, 'endTurn'); } }
  g.to('lift');
  for (const n of [1, 2, 3, 4, 7, 8]) g.move(n, 'liftVote', true);
  g.pass(SECONDS.lift);
  assert.equal(g.s.news.kind, 'lifted');
  g.to('words');
  g.is('words', 5);
  g.move(5, 'endTurn');
  g.is('words', 6);
  g.move(6, 'endTurn');
  // two left on the first day: the first one killed has no best move
  g.night({ kill: 7 });
  g.to('words');
  g.is('words', 7);
  assert.equal(g.s.best, null);
});

test('a tie among fewer is another round of words and votes', t => {
  const g = table(t);
  firstDay(g);
  g.speeches({ 1: 5, 2: 6, 3: 7, 4: 8, 5: 9 });
  g.votes({ 5: [1, 2], 6: [3, 4], 7: [5, 6], 8: [7, 8] }); // and 9: [9, 10]
  g.to('defence');
  for (const n of [5, 6, 7, 8, 9]) g.move(n, 'endTurn');
  g.votes({ 5: [1, 2, 3, 4, 5], 6: [6, 7, 8, 9, 10] });
  assert.equal(g.s.news.kind, 'tie');
  assert.deepEqual(g.s.news.ids, [g.seat(5).id, g.seat(6).id]);
  g.to('defence');
  g.move(5, 'endTurn');
  g.move(6, 'endTurn');
  g.votes({ 5: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual(g.s.news, { kind: 'votedOut', ids: [g.seat(5).id] });
});

test('three of nine are never sent away together', t => {
  const g = table(t);
  quietDay(g, { kill: 10 });
  g.to('speech');
  g.speeches({ 2: 5, 3: 6, 4: 7 });
  const votes = { 5: [1, 2, 3], 6: [4, 5, 6] };
  g.votes(votes);
  g.to('defence');
  for (const n of [5, 6, 7]) g.move(n, 'endTurn');
  g.votes(votes);
  assert.equal(g.s.news.kind, 'stay');
});

test('the Mafia hit only when all of them pick the same player, blind', t => {
  const g = table(t);
  firstDay(g);
  g.speeches();
  g.to('shot');
  g.move(1, 'shoot', 5);
  assert.equal(g.view(1).club.shot, g.seat(5).id);
  assert.equal(g.view(2).club.shot, null);
  assert.ok(!JSON.stringify(g.view(2).club).includes('shots'));
  g.move(2, 'shoot', 5);
  g.move(3, 'shoot', 6);
  assert.throws(() => g.move(4, 'shoot', 6), /err\.noActionTonight/);
  g.pass(SECONDS.shot + SECONDS.checks);
  assert.equal(g.s.news.kind, 'miss');
  quietDay(g, { shots: { 1: 5, 2: 5 } }); // seat 3 doesn't shoot
  assert.equal(g.s.news.kind, 'miss');
});

test('the Don looks for the Sheriff, the Sheriff for the Mafia, once a night, and nobody else learns it', t => {
  const g = table(t);
  firstDay(g);
  g.speeches();
  g.to('shot');
  for (const n of [1, 2, 3]) g.move(n, 'shoot', 4);
  assert.throws(() => g.move(4, 'check', 1), /err\.notNight/);
  g.to('checks');
  g.move(4, 'check', 1); // killed this very night, and still gets an answer
  g.move(1, 'check', 4);
  assert.throws(() => g.move(1, 'check', 5), /err\.clubCheckedOnce/);
  assert.throws(() => g.move(5, 'check', 1), /err\.noActionTonight/);
  assert.deepEqual(g.view(4).club.checks.map(c => c.yes), [true]);
  assert.deepEqual(g.view(1).club.checks.map(c => c.yes), [true]);
  for (const n of [2, 5]) assert.deepEqual(g.view(n).club.checks, []);
  g.pass(SECONDS.checks);
  assert.deepEqual(g.s.news.ids, [g.seat(4).id]);
});

test('nights last equally long, whatever the players do', t => {
  const g = table(t);
  firstDay(g);
  g.speeches();
  g.to('shot');
  const start = Date.now();
  for (const n of [1, 2, 3]) g.move(n, 'shoot', 4);
  g.to('news');
  assert.equal(Date.now() - start, (SECONDS.shot + SECONDS.checks) * 1000);
});

test('whoever is killed first names three suspects, which is worth points', t => {
  const g = table(t);
  quietDay(g, { kill: 5 });
  g.to('best');
  g.is('best', 5);
  assert.throws(() => g.move(6, 'bestMove', [1]), /err\.clubNotYourTurn/);
  assert.throws(() => g.move(5, 'bestMove', [1, 1, 2]), /err\.invalidTarget/);
  g.move(5, 'bestMove', [1, 2, 3]);
  assert.equal(g.view(9).club.best, null); // the others see it when it's final
  assert.equal(g.view(5).club.best.ids.length, 3);
  g.move(5, 'endTurn');
  assert.equal(g.view(9).club.best.ids.length, 3);
  g.is('words', 5);
  quietDay(g, { kill: 6 });
  g.to('words'); // the next one has none
  g.is('words', 6);
  g.room.club.finish('mafia');
  const sheet = g.ended[0];
  assert.equal(sheet.length, 10);
  assert.equal(sheet.find(r => r.seat === 4).points, 0.5);
  assert.deepEqual(sheet.filter(r => r.points === 1).map(r => r.seat), [0, 1, 2]);
});

test('no best move when the first shooting night missed', t => {
  const g = table(t);
  quietDay(g);
  quietDay(g, { kill: 5 });
  g.to('words');
  g.is('words', 5);
  assert.equal(g.s.best, null);
});

test('cutting in costs a foul, the third one the next speech, and there is no fourth', t => {
  const g = table(t);
  firstDay(g);
  assert.throws(() => g.move(1, 'cutIn'), /err\.clubNoCutIn/); // it's their own speech
  for (let i = 1; i <= 3; i++) {
    g.move(5, 'cutIn');
    assert.deepEqual(g.room.club.floor().ids, [g.seat(1).id, g.seat(5).id]);
    assert.throws(() => g.move(5, 'cutIn'), /err\.club/);
    g.pass(SECONDS.cutIn + 1);
    assert.deepEqual(g.room.club.floor().ids, [g.seat(1).id]);
  }
  assert.equal(g.view(9).club.fouls[g.seat(5).id], 3);
  assert.throws(() => g.move(5, 'cutIn'), /err\.clubNoFoulsLeft/);
  for (const n of [1, 2, 3, 4]) g.move(n, 'endTurn');
  g.is('speech', 5);
  assert.deepEqual(g.room.club.floor(), { ids: [], strict: true }); // may nominate, can't be heard
  g.move(5, 'nominate', 1);
  g.pass(SECONDS.silent);
  g.is('speech', 6);
  assert.equal(g.s.muted[g.seat(5).id], undefined); // only that one speech
});

test('two cut-ins close together: each ends for the whole room after its own five seconds', t => {
  const heard = [], g = table(t, { extra: { onChange: room => room.club && heard.push(room.club.floor()?.ids) } });
  firstDay(g);
  const ids = (...seats) => seats.map(n => g.seat(n).id);
  g.move(5, 'cutIn');
  g.pass(4);
  g.move(6, 'cutIn');
  assert.deepEqual(heard.at(-1), ids(1, 5, 6));
  g.pass(1.5);
  assert.deepEqual(heard.at(-1), ids(1, 6)); // what the pages were last told, not what they'd get if they asked
  g.pass(4);
  assert.deepEqual(heard.at(-1), ids(1));
});

test('nobody cuts into last words or a vote', t => {
  const g = table(t);
  firstDay(g);
  g.speeches({ 1: 5, 2: 6 });
  assert.throws(() => g.move(9, 'cutIn'), /err\.clubNoCutIn/);
  g.votes({ 5: [1, 2, 3, 4, 7, 8] });
  g.to('words');
  assert.throws(() => g.move(9, 'cutIn'), /err\.clubNoCutIn/);
});

test('a player who leaves after being shot at has left, and nobody is killed that night', t => {
  for (const stage of ['shot', 'checks']) {
    const g = table(t);
    quietDay(g, {});
    g.to('speech');
    g.speeches();
    g.to('shot');
    for (const n of [1, 2, 3]) g.move(n, 'shoot', 5);
    g.to(stage);
    const id = g.seat(5).id;
    g.room.leave(id);
    if (stage === 'shot') assert.equal(g.view(1).club.shot, null); // there's still time to pick someone else
    g.to('news');
    assert.deepEqual([g.s.news.kind, g.s.nights.at(-1).killed], ['miss', null], stage);
    assert.equal(g.s.out[id].how, 'left');
    g.to('speech');
    assert.equal(g.s.quiet, 1, 'someone left, so the row of quiet nights starts again');
    g.room.club.finish('town');
    assert.equal(g.ended[0].find(r => r.seat === 4).points, 0); // gone: no points for the win
    t.mock.timers.reset();
  }
});

test('with four players left a lost speech is half a speech', t => {
  const g = table(t);
  firstDay(g);
  for (const n of [1, 2, 6, 7, 8, 9]) { g.seat(n).alive = false; g.s.out[g.seat(n).id] = { day: 1, how: 'vote' }; }
  g.s.muted[g.seat(3).id] = true;
  g.move(1, 'endTurn');
  g.is('speech', 3);
  assert.equal(g.s.seconds, SECONDS.short);
  assert.deepEqual(g.room.club.floor().ids, [g.seat(3).id]);
});

test('more than half of the table removes a player; the vote of the day goes with them', t => {
  const g = table(t);
  firstDay(g);
  g.move(1, 'nominate', 5);
  g.move(6, 'proposeRemoval', 1);
  assert.throws(() => g.move(7, 'proposeRemoval', 8), /err\.clubNotNow/); // one at a time
  assert.throws(() => g.move(1, 'agreeRemoval'), /err\.clubVoted/);
  for (const n of [2, 3, 4, 5]) g.move(n, 'agreeRemoval');
  assert.equal(g.seat(1).alive, true); // five of ten
  g.move(7, 'agreeRemoval');
  assert.equal(g.seat(1).alive, false);
  g.is('speech', 2); // the speech ended with them
  assert.throws(() => { g.move(6, 'proposeRemoval', 2); }, /err\.clubNotNow/); // once a day each
  g.speeches({ 2: 6, 3: 7 });
  assert.equal(g.s.news.why, 'removed');
  g.night();
  g.to('speech');
  g.speeches({ 3: 6, 4: 7 });
  g.is('vote'); // the next day votes again
});

test('a removal while voting stops the vote; after the vote it costs the next one', t => {
  const g = table(t);
  const remove = (who, by) => { g.move(by[0], 'proposeRemoval', who); for (const n of by.slice(1)) g.move(n, 'agreeRemoval'); };
  firstDay(g);
  g.speeches({ 1: 5, 2: 6 });
  g.move(1, 'castVote');
  remove(9, [1, 2, 3, 4, 5, 6]);
  assert.equal(g.s.news.why, 'removed');
  assert.ok(g.seat(5).alive && g.seat(6).alive);
  g.night({ kill: 10 });
  g.to('speech');
  g.speeches({ 3: 5, 4: 6 });
  g.votes({ 5: [1, 2, 3, 4, 6] });
  g.to('words');
  remove(3, [1, 2, 4, 6]); // four of the seven left
  assert.equal(g.seat(3).alive, false);
  g.is('words', 5); // whose last words go on
  g.night();
  g.to('speech');
  g.speeches({ 4: 6, 6: 7 });
  assert.equal(g.s.news.why, 'removed');
  g.night();
  g.to('speech');
  g.speeches({ 4: 6, 6: 7 });
  g.is('vote'); // only that one
});

test('a proposal to remove someone runs out', t => {
  const g = table(t);
  firstDay(g);
  g.move(6, 'proposeRemoval', 7);
  g.pass(SECONDS.motion);
  assert.equal(g.s.motion, null);
  assert.throws(() => g.move(5, 'agreeRemoval'), /err\.clubNotNow/);
});

test('someone who lost the connection has a short turn, and the full one when back', t => {
  const g = table(t);
  firstDay(g);
  g.room.setConnected(g.seat(2).id, false);
  g.move(1, 'endTurn');
  g.is('speech', 2);
  g.pass(SECONDS.away - 5);
  g.room.setConnected(g.seat(2).id, true);
  g.pass(20);
  g.is('speech', 2);
  g.pass(SECONDS.speech - SECONDS.away - 15);
  g.is('speech', 3);
  g.room.setConnected(g.seat(3).id, false); // lost in the middle of a speech
  g.pass(SECONDS.away);
  g.is('speech', 4);
});

test('away for two minutes is out of the game, and so is leaving', t => {
  const g = table(t);
  firstDay(g);
  g.room.setConnected(g.seat(9).id, false);
  g.pass(SECONDS.speech * 2 + 1);
  assert.deepEqual(g.s.out[g.seat(9).id], { day: 1, how: 'left' });
  g.room.leave(g.seat(10).id);
  assert.equal(g.seat(10).alive, false);
  g.speeches({ 4: 5, 5: 6 });
  assert.equal(g.s.news.why, 'removed');
  g.room.club.finish('town');
  assert.equal(g.ended[0].find(r => r.seat === 8).points, 0); // gone: no points for the win
});

test('three nights with nobody leaving are a draw', t => {
  const g = table(t);
  quietDay(g);
  quietDay(g);
  quietDay(g);
  g.is('over');
  assert.equal(g.room.winner, 'draw');
  assert.equal(g.room.phase, 'ended');
  assert.ok(g.ended[0].every(r => r.points === 0));
});

test('a player leaving starts the count of quiet nights again', t => {
  const g = table(t);
  quietDay(g);
  quietDay(g);
  g.to('speech');
  g.speeches({ 3: 5 }); // voted out
  g.night();
  assert.notEqual(g.s.stage, 'over');
  assert.equal(g.s.quiet, 1);
});

test('the Mafia win when they are half of the table, after the last words', t => {
  const g = table(t);
  for (const kill of [5, 6, 7]) quietDay(g, { kill });
  g.to('speech');
  assert.equal(g.room.alive().length, 7);
  g.speeches({ 4: 8, 8: 4 });
  const first = g.s.vote.candidates[0];
  g.votes(first === g.seat(4).id ? { 4: [1] } : { 8: [1] });
  assert.equal(g.room.phase, 'speech');
  assert.equal(g.room.winner, null); // 3 against 3, nobody is told yet
  g.to('words');
  assert.ok(!JSON.stringify(g.view(9)).includes('decided'));
  g.pass(SECONDS.words);
  g.is('over');
  assert.equal(g.room.winner, 'mafia');
  assert.ok(g.view(9).players.every(p => p.role));
  assert.equal(g.view(9).club.results.length, 10);
  assert.equal(g.archived[0].club, true);
  assert.equal(g.archived[0].winner, 'mafia');
  assert.deepEqual(g.archived[0].timeline.map(x => x.type), ['vote', 'night', 'vote', 'night', 'vote', 'night', 'vote']);
  assert.ok(!g.ended.includes('casual'));
  g.room.restart(g.host);
  assert.equal(g.room.club, null);
  assert.equal(g.room.phase, 'lobby');
  assert.equal(g.room.settings.club, true);
});

test('the town wins when the last Mafia leaves', t => {
  const g = table(t);
  g.to('speech');
  for (const black of [1, 2, 3]) {
    g.speeches(black === 1 ? { 4: 1, 5: 6 } : { 4: black });
    if (black === 1) g.votes({ 1: [4, 5, 6, 7, 8, 9] });
    g.to('words');
    g.pass(SECONDS.words);
    if (black < 3) { g.night(); g.to('speech'); }
  }
  g.is('over');
  assert.equal(g.room.winner, 'town');
  assert.deepEqual(g.ended[0].filter(r => r.points === 1).map(r => r.seat), [3, 4, 5, 6, 7, 8, 9]);
});

test('a group keeps its points from game to game, also after a restart of the site', t => {
  const g = table(t);
  firstDay(g);
  g.room.club.finish('mafia');
  const rows = () => g.view(9).standings.map(x => [x.name, x.games, x.wins, x.points]);
  const winners = [1, 2, 3].map(n => g.seat(n).name).sort((a, b) => a.localeCompare(b));
  assert.deepEqual(rows().slice(0, 3), winners.map(n => [n, 1, 1, 1]));
  assert.equal(rows().length, 10);
  assert.deepEqual(g.view(9).standings.filter(x => x.me).map(x => x.name), [g.seat(9).name]);
  assert.ok(g.view(9).standings.every(x => !('userId' in x)));
  g.room.restart(g.host);
  g.room = Room.restore(JSON.parse(JSON.stringify(g.room.toJSON())), options());
  assert.equal(rows()[0][3], 1);
  g.room.start(g.host);
  const who = g.room.players.find(p => p.name === winners[2]);
  g.room.players.forEach(p => { p.role = p === who ? 'sheriff' : 'mafia'; });
  g.room.club.finish('town');
  assert.deepEqual(rows()[0], [winners[2], 2, 2, 2]);
});

test('after a restart the speaker comes back to the time they were given, not to one second', t => {
  const left = g => (g.s.endsAt - Date.now()) / 1000;
  const restarted = (seconds, away) => {
    const g = table(t);
    firstDay(g);
    g.pass(seconds);
    const saved = JSON.parse(JSON.stringify(g.room.toJSON()));
    g.room.club.dispose();
    t.mock.timers.tick(away * 1000);
    g.room = Room.restore(saved, options());
    return g;
  };
  // back up after the speech should have ended
  let g = restarted(50, 60);
  g.pass(3);
  g.room.setConnected(g.seat(1).id, true);
  g.is('speech', 1);
  assert.equal(Math.round(left(g)), SECONDS.away - 3);
  t.mock.timers.reset();
  // nobody was back in that time, and someone else comes first
  g = restarted(50, 60);
  g.pass(SECONDS.away + 5);
  assert.equal(g.s.held, true);
  g.room.setConnected(g.seat(9).id, true);
  g.pass(3);
  g.room.setConnected(g.seat(1).id, true);
  g.is('speech', 1);
  assert.equal(Math.round(left(g)), SECONDS.away - 3);
  t.mock.timers.reset();
  // back up at once: the rest of the speech, no more
  g = restarted(20, 5);
  g.room.setConnected(g.seat(1).id, true);
  assert.equal(Math.round(left(g)), SECONDS.speech - 25);
});

test('when the connection was down for everybody, the first one back does not cost the others their seats', t => {
  const g = table(t);
  firstDay(g);
  for (let n = 1; n <= 10; n++) g.room.setConnected(g.seat(n).id, false);
  g.pass(600);
  assert.equal(g.s.held, true);
  g.room.setConnected(g.seat(9).id, true);
  g.pass(40); // two turns went by
  for (let n = 1; n <= 9; n++) g.room.setConnected(g.seat(n).id, true);
  assert.ok(g.room.players.every(p => p.alive));
  g.pass(SECONDS.gone); // whoever never came back is out as usual
  assert.deepEqual(g.room.players.filter(p => !p.alive).map(p => p.seat + 1), [10]);
});

test('ten bots and someone who only watches: the clock runs while anyone is there', t => {
  const g = table(t, { start: false, players: 1 });
  g.room.setSpectating(g.host, true);
  for (let i = 1; i <= 10; i++) g.room.join('Bot ' + i, { bot: i });
  g.room.start(g.host);
  g.to('speech');
  // the only watcher is gone: it waits, also for someone new
  g.room.setConnected(g.host, false);
  g.pass(600);
  assert.equal(g.s.held, true);
  assert.deepEqual(g.s.away, {}, 'a watcher has no seat to lose');
  g.room.setConnected(g.host, true);
  assert.equal(g.s.held, false);
  g.to('shot');
  g.room.leave(g.host);
  g.pass(600);
  assert.equal(g.s.held, true);
  g.room.join('Friend', { userId: 'friend' });
  assert.equal(g.s.held, false);
  g.to('over', 9000);
  assert.equal(g.room.winner, 'draw'); // nobody moved, only the clock
});

test('a restart of the site: the game waits for the first one back and goes on', t => {
  const g = table(t);
  firstDay(g);
  g.move(1, 'nominate', 5);
  const saved = JSON.parse(JSON.stringify(g.room.toJSON()));
  g.room.dispose();
  g.room = Room.restore(saved, options());
  g.pass(600);
  g.is('speech', 1);
  assert.equal(g.s.held, true);
  for (let n = 1; n <= 10; n++) g.room.setConnected(g.seat(n).id, true);
  g.is('speech', 1);
  assert.ok(g.room.players.every(p => p.alive)); // the time without the site isn't theirs
  g.pass(SECONDS.speech);
  g.is('speech', 2);
  assert.equal(g.s.nominated.length, 1);
});

test('a room saved before this mode existed still opens', () => {
  const room = new Room({ code: 'OLD', setTimer: () => 0, clearTimer: () => {} });
  for (let k = 1; k <= 6; k++) room.join('P' + k);
  room.start(room.hostId);
  const saved = JSON.parse(JSON.stringify(room.toJSON()));
  delete saved.club;
  delete saved.settings.club;
  const back = Room.restore(saved, { setTimer: () => 0, clearTimer: () => {} });
  assert.equal(back.club, null);
  assert.equal(back.settings.club, false);
  assert.equal(back.viewFor(back.players[0].id).club, null);
});

// ---------- whole games at random ----------
const rnd = seed => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

// what this player may know: their own role, for the Mafia their partners, for the Sheriff and Don what they checked
function mayKnow(room, me, other) {
  const checked = room.club.s.checks.some(c => c.by === me.id && c.target === other.id);
  return me.id === other.id || checked || (TEAM[me.role] === 'mafia' && TEAM[other.role] === 'mafia');
}

test('300 random games: each comes to an end, and no page ever tells a hidden role', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const winners = {};
  for (let seed = 1; seed <= 300; seed++) {
    const rng = rnd(seed);
    const pick = list => list[Math.floor(rng() * list.length)];
    let room = new Room(options({ rng }));
    for (let i = 1; i <= 10; i++) room.join('P' + i, { userId: 'u' + i });
    room.updateSettings(room.hostId, { club: true });
    room.start(room.hostId);
    let steps = 0;
    while (room.phase !== 'ended') {
      assert.ok(++steps < 4000, `game ${seed} never ends: ${room.club.s.stage}`);
      const s = room.club.s;
      const p = pick(room.players);
      const any = pick(room.players).id;
      const agreed = room.players.find(x => x.alive && TEAM[x.role] === 'town')?.id;
      const called = s.vote?.candidates[s.vote.index];
      const [move, value] = pick([
        ['done'], ['endTurn'], ['endTurn'], ['nominate', any], ['castVote', called], ['castVote', called], ['liftVote', rng() < 0.5], ['shoot', agreed], ['shoot', agreed], ['shoot', any],
        ['check', any], ['bestMove', room.players.slice(0, 3).map(x => x.id)], ['cutIn'], ['proposeRemoval', any], ['agreeRemoval'], ['setPlan', [any]],
      ]);
      const by = s.turn && rng() < 0.5 ? room.player(s.turn) : p;
      try { room.clubMove(by.id, move, value); } catch (e) { assert.match(e.key || String(e.stack), /^err\./); }
      if (rng() < 0.02) room.setConnected(p.id, !p.connected);
      if (rng() < 0.005) {
        const saved = JSON.parse(JSON.stringify(room.toJSON()));
        room.dispose();
        room = Room.restore(saved, options({ rng }));
        for (const x of room.players) room.setConnected(x.id, true);
      }
      t.mock.timers.tick(Math.floor(rng() * 6000));
      if (room.phase === 'ended') break;
      // the clock always runs, or waits for somebody to come back
      assert.ok(room.club.s.held || room.club.s.endsAt >= Date.now(), `game ${seed}: ${room.club.s.stage} is overdue`);
      if (steps % 7) continue;
      // swap the roles of two players this one knows nothing about: their page must stay the same
      const me = pick(room.players);
      const [a, b] = room.players.filter(x => !mayKnow(room, me, x)).sort(() => rng() - 0.5);
      if (!b) continue;
      const before = JSON.stringify(room.viewFor(me.id));
      [a.role, b.role] = [b.role, a.role];
      const after = JSON.stringify(room.viewFor(me.id));
      [a.role, b.role] = [b.role, a.role];
      assert.equal(after, before, `game ${seed}: seat ${me.seat + 1} can tell the roles apart in ${room.club.s.stage}`);
    }
    winners[room.winner] = (winners[room.winner] || 0) + 1;
    room.dispose();
  }
  assert.ok(winners.mafia > 20 && winners.town > 5, JSON.stringify(winners));
});

test('one person plays it with nine bots, and it counts for nothing', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  // the bots' timers can't keep a real process alive; the mocked ones don't know unref()
  const counted = [];
  let bots = null;
  const room = new Room(options({ onChange: r => bots?.update(r), onClubEnd: () => counted.push('club'), onArchive: () => counted.push('archive'), onGameEnd: () => counted.push('stats') }));
  bots = new Bots({ game: 'mafia', max: 12, isOpen: () => true, delay: [500, 1500] });
  const me = room.join('Ann', { userId: 'ann' });
  room.updateSettings(me.id, { club: true });
  bots.fill(room, me.id, 'en');
  assert.equal(room.players.length, 10);
  room.start(me.id);
  // Ann sleeps through the game; as one of the Mafia that would stop every shot
  const black = room.player(me.id).role;
  const quiet = room.players.find(p => p.role === 'citizen');
  [room.player(me.id).role, quiet.role] = [quiet.role, black];
  let nominated = 0;
  let killed = 0;
  for (let i = 0; room.phase !== 'ended'; i++) {
    assert.ok(i < 20000, `stands still in ${room.club.s.stage}`);
    t.mock.timers.tick(500);
    nominated = Math.max(nominated, room.club.s.nominated.length);
    killed = room.club.s.nights.filter(n => n.killed).length;
  }
  assert.ok(nominated > 1 && killed > 0);
  assert.deepEqual(counted, []);
});
