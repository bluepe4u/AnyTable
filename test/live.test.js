'use strict';

// The stream picture (src/live.js): a real connection to it, while real rooms are played. What it
// receives ends up on a stream, so these tests are about what must never be in there.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const { tempStore } = require('./temp-store');
const { UserStore } = require('../src/users');
const { Room } = require('../src/game');
const { SpyRoom } = require('../src/spyfall/game');
const { createLive, mafiaView, spyView } = require('../src/live');
// the client the pages load
const { io: connect } = require(path.join(path.dirname(require.resolve('socket.io')), '..', 'client-dist', 'socket.io.js'));

const NAMES = ['Ann', 'Ben', 'Cid', 'Dee', 'Eva', 'Fay'];
const DEAL = ['mafia', 'cop', 'doctor', 'hooker', 'citizen', 'citizen'];

async function site(t) {
  const server = http.createServer(), io = new Server(server), clients = [];
  t.after(async () => {
    for (const c of clients) c.disconnect();
    await io.close();
  });

  const users = tempStore(t, 'live-').open(UserStore);
  const rooms = new Map(), spyRooms = new Map(), told = [];
  const live = createLive({ io, users, games: [{ rooms, view: mafiaView }, { rooms: spyRooms, view: spyView }], tell: (userId, open) => told.push([userId, open]) });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;

  return {
    users, rooms, spyRooms, live, told, url,
    user: name => users.createGuest(name).user,
    // a room with these players; the first one is the streamer
    room(people, code = 'WXYZ', [Kind, list] = [Room, rooms]) {
      const room = new Kind({ code, setTimer: () => 0, clearTimer: () => {}, rng: () => 0, onChange: r => live.update(r), profileOf: id => users.publicProfile(users.users[id]) });
      list.set(code, room);
      for (const u of people) room.join(u.username, { userId: u.id });
      return room;
    },
    spyRoom(people, code = 'SPYS') { return this.room(people, code, [SpyRoom, spyRooms]); },
    // a streaming program with this link: `seen` has every picture it got
    async obs(key) {
      const socket = connect(`${url}/live`, { auth: { key }, transports: ['websocket'], forceNew: true, reconnection: false });
      clients.push(socket);
      const seen = [], events = [], elsewhere = []; // elsewhere: the pictures that show another room than the one before
      socket.onAny((event, view, now, other) => { events.push(event); if (event === 'picture') { seen.push(view); elsewhere.push(other); } });
      const error = await new Promise(done => { socket.once('picture', () => done(null)); socket.once('connect_error', e => done(e.message)); });
      return { socket, seen, events, elsewhere, error, last: () => seen.at(-1) };
    },
  };
}
// messages in both directions have arrived
const settle = () => new Promise(done => setTimeout(done, 60));

function deal(room, roles) {
  const count = role => roles.filter(r => r === role).length;
  room.updateSettings(room.players[0].id, { roleCounts: { mafia: count('mafia'), cop: count('cop'), doctor: count('doctor'), hooker: count('hooker') } });
  room.start(room.players[0].id);
  room.players.forEach((p, i) => { p.role = roles[i]; });
}
// everyone with a night move makes it; the Mafia take `victim`
function playNight(room, victim) {
  const by = role => room.players.find(p => p.role === role && p.alive);
  const moves = [['cop', by('mafia')], ['doctor', by('mafia')], ['hooker', by('cop')], ['mafia', victim]];
  for (const [role, target] of moves) if (by(role) && room.phase === 'night') room.nightAction(by(role).id, target.id);
}
const talk = room => { while (room.phase === 'speech') room.endSpeech(room.speech.order[room.speech.index]); };

test('a whole game: no code, ids, chats or roles before the table may see them', async t => {
  const s = await site(t), people = NAMES.map(s.user), room = s.room(people);
  room.join('Watcher', { userId: s.user('Watcher').id, spectate: true });
  const obs = await s.obs(s.users.liveKey(people[0]));
  assert.strictEqual(obs.last().phase, 'lobby');
  assert.deepStrictEqual(obs.last().players.map(p => p.streamer), [true, false, false, false, false, false]);

  room.updateSettings(room.players[0].id, { revealRoleOnDeath: false });
  deal(room, DEAL);
  const [ann, ben, cid, , eva] = room.players;
  room.sendChat(ann.id, 'mafia', 'mafia-chat-secret');
  playNight(room, eva);
  room.sendChat(eva.id, 'dead', 'graveyard-chat-secret');
  room.sendChat(ben.id, 'town', 'town-chat-words');
  await settle();
  assert.strictEqual(obs.last().phase, 'speech');
  assert.strictEqual(obs.last().players[4].alive, false);
  assert.deepStrictEqual(obs.last().story.map(e => e.key), ['log.morningKilled']);
  talk(room);
  room.vote(ben.id, ann.id);
  room.vote(cid.id, 'skip');
  await settle();
  assert.deepStrictEqual(obs.last().votes, [{ from: 1, to: 0 }, { from: 2, to: 'skip' }]);

  assert.ok(obs.seen.every(v => v.players.every(p => p.role === null)), 'no role before the end');
  for (const p of room.players.filter(x => x.alive && x !== ben && x !== cid)) room.vote(p.id, p === ann ? 'skip' : ann.id);
  await settle();
  assert.strictEqual(obs.last().winner, 'town');
  assert.deepStrictEqual(obs.last().players.map(p => p.role), DEAL, 'the end shows every role');

  const all = JSON.stringify(obs.seen);
  const never = [room.code, 'secret', 'town-chat-words', 'Watcher', room.gameId, ...[...room.players, ...room.spectators].flatMap(p => [p.id, p.token, p.userId])];
  for (const text of never) assert.ok(text && !all.includes(text), `${text} is not in the picture`);
  assert.deepStrictEqual(new Set(obs.events), new Set(['picture']));
});

test('two deals that look the same at the table give the same pictures', async t => {
  const pictures = [];
  for (const roles of [DEAL, ['citizen', 'mafia', 'hooker', 'cop', 'citizen', 'doctor']]) {
    const s = await site(t), people = NAMES.map(s.user), room = s.room(people);
    room.updateSettings(room.players[0].id, { revealRoleOnDeath: false });
    const obs = await s.obs(s.users.liveKey(people[0]));
    deal(room, roles);
    playNight(room, room.players[4]);
    talk(room);
    room.vote(room.players[0].id, room.players[2].id);
    await settle();
    // the clocks run from when each game started
    pictures.push(obs.seen.map(v => ({ ...v, until: !!v.until })));
  }
  assert.strictEqual(pictures[0].at(-1).phase, 'vote');
  assert.deepStrictEqual(pictures[0], pictures[1]);
});

// a competitive game for ten; `room.club.next()` is its clock
const TEN = [...NAMES, 'Gus', 'Hal', 'Ida', 'Jon'];
const CLUB = ['don', 'mafia', 'mafia', 'sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen'];
async function clubTable(t, roles) {
  const s = await site(t), people = TEN.map(s.user), room = s.room(people);
  const obs = await s.obs(s.users.liveKey(people[0]));
  room.updateSettings(room.players[0].id, { club: true, revealRoleOnDeath: true });
  room.start(room.players[0].id);
  room.players.forEach((p, i) => { p.role = roles[i]; });
  return { s, room, obs, at: n => room.players[n - 1], to: stage => { for (let i = 0; i < 40 && room.club.s.stage !== stage; i++) room.club.next(); assert.strictEqual(room.club.s.stage, stage); } };
}

test('competitive: a vote is in the picture only when its call is over, and no role before the end', async t => {
  const { s, room, obs, at, to } = await clubTable(t, CLUB);
  await settle();
  assert.deepStrictEqual([obs.last().phase, obs.last().club.step, obs.last().family], ['night', 'deal', false]);
  room.clubMove(at(1).id, 'done');
  to('speech');
  for (const [by, target] of [[1, 5], [2, 6], [3, 7]]) { room.clubMove(at(by).id, 'nominate', at(target).id); room.club.next(); }
  await settle();
  assert.deepStrictEqual([obs.last().speaker, obs.last().next, obs.last().club.nominated], [3, 4, [4, 5, 6]]);
  to('vote');
  room.clubMove(at(4).id, 'castVote', at(5).id);
  await settle();
  assert.deepStrictEqual([obs.last().club.called, obs.last().votes], [4, []], 'nobody sees a vote during its call');
  room.club.next();
  await settle();
  assert.deepStrictEqual([obs.last().club.called, obs.last().votes], [5, [{ from: 3, to: 4 }]]);
  for (let n = 1; n <= 10; n++) if (n !== 4) room.clubMove(at(n).id, 'castVote', at(6).id);
  await settle();
  assert.deepStrictEqual([obs.last().club.news, obs.last().votes.length], [{ kind: 'votedOut', who: [5] }, 10]);
  to('shot');
  for (const n of [1, 2, 3]) room.clubMove(at(n).id, 'shoot', at(4).id);
  to('words');
  await settle();
  assert.deepStrictEqual([obs.last().speaker, obs.last().players[3].alive], [3, false]);
  assert.deepStrictEqual(obs.last().story, [
    { day: 1, key: 'club.log.votedOut', params: { who: [{ n: 6, name: at(6).name }] } },
    { day: 1, key: 'club.log.killed', params: { n: 4, name: at(4).name } },
  ]);
  assert.ok(obs.seen.every(v => v.players.every(p => p.role === null)), 'no role before the end, whatever the casual game is set to');
  for (const n of [5, 7, 8, 9, 10]) if (room.phase !== 'ended') room.leave(at(n).id);
  await settle();
  assert.strictEqual(obs.last().winner, 'mafia');
  assert.deepStrictEqual(obs.last().players.map(p => p.role), CLUB);
  const all = JSON.stringify(obs.seen);
  for (const text of [room.code, room.gameId, ...room.players.flatMap(p => [p.id, p.token, p.userId])]) assert.ok(text && !all.includes(text), `${text} is not in the picture`);
  assert.strictEqual(s.rooms.size, 1);
});

test('competitive: the picture and its traffic tell nothing about a secret move', async t => {
  const pictures = [];
  for (const roles of [CLUB, ['citizen', 'sheriff', 'don', 'citizen', 'mafia', 'citizen', 'mafia', 'citizen', 'citizen', 'citizen']]) {
    const { room, obs, at, to } = await clubTable(t, roles);
    const by = role => room.players.find(p => p.role === role);
    const quietly = async (what, move) => {
      await settle();
      const sent = obs.events.length;
      move();
      await settle();
      assert.strictEqual(obs.events.length, sent, `${what} sends nothing`);
    };
    to('plan');
    await quietly('the Don’s list', () => room.clubMove(by('don').id, 'setPlan', [at(9).id]));
    to('speech');
    for (const n of [1, 2]) { room.clubMove(at(n).id, 'nominate', at(n + 7).id); room.club.next(); }
    to('vote');
    await quietly('a vote', () => room.clubMove(at(3).id, 'castVote', at(8).id));
    to('shot');
    await quietly('a shot', () => room.clubMove(by('mafia').id, 'shoot', at(10).id));
    to('checks');
    await quietly('a check', () => room.clubMove(by('sheriff').id, 'check', at(1).id));
    to('speech');
    await settle();
    pictures.push(obs.seen.map(v => ({ ...v, until: !!v.until, players: v.players.map(p => ({ ...p, name: '', avatar: null, streamer: false })), story: v.story.map(e => ({ ...e, params: { ...e.params, name: '', who: e.params.who?.map(x => x.n) } })) }))); // the seats are drawn anew each time
  }
  assert.deepStrictEqual(pictures[0], pictures[1]);
});

test('a move at night sends nothing: the traffic does not tell who has a role', async t => {
  const s = await site(t), people = NAMES.map(s.user), room = s.room(people);
  const obs = await s.obs(s.users.liveKey(people[0]));
  deal(room, DEAL);
  await settle();
  const sent = obs.events.length;
  room.nightAction(room.players[1].id, room.players[0].id);
  room.nightAction(room.players[2].id, room.players[3].id);
  room.sendChat(room.players[0].id, 'mafia', 'hello');
  await settle();
  assert.strictEqual(room.phase, 'night');
  assert.strictEqual(obs.events.length, sent);
});

test('a role is shown for a player who is out only when the room reveals roles', async t => {
  for (const reveal of [true, false]) {
    const s = await site(t), people = NAMES.map(s.user), room = s.room(people);
    room.updateSettings(room.players[0].id, { revealRoleOnDeath: reveal });
    const obs = await s.obs(s.users.liveKey(people[0]));
    deal(room, DEAL);
    playNight(room, room.players[4]);
    await settle();
    assert.deepStrictEqual(obs.last().players.map(p => p.role), [null, null, null, null, reveal ? 'citizen' : null, null]);
    assert.strictEqual(obs.last().story[0].params.role, reveal ? 'citizen' : null);
  }
});

test('the link takes no moves, and its key is no login', async t => {
  const s = await site(t), people = NAMES.map(s.user), room = s.room(people);
  const key = s.users.liveKey(people[0]), obs = await s.obs(key);
  const before = JSON.stringify(room), members = [...s.rooms.keys()];
  for (const [event, payload] of [['create', {}], ['join', { code: room.code }], ['resume', { code: room.code }], ['start', {}], ['settings', { family: true }], ['chat', { channel: 'town', text: 'hi' }], ['leave', {}], ['kick', { playerId: room.players[1].id }]]) {
    obs.socket.emit(event, payload);
  }
  await settle();
  assert.strictEqual(JSON.stringify(room), before);
  assert.deepStrictEqual([...s.rooms.keys()], members);
  assert.ok(!s.users.byToken(key), 'nobody is signed in with it');
  for (const view of [s.users.publicProfile(people[0]), s.users.selfProfile(people[0]), s.users.adminView(people[0])]) assert.ok(!JSON.stringify(view).includes(key));
});

test('a new link switches the old one off, and a wrong one shows nothing', async t => {
  const s = await site(t), user = s.user('Ann'), old = s.users.liveKey(user);
  assert.strictEqual(s.users.liveKey(user), old, 'the link stays the same');
  const obs = await s.obs(old);
  assert.strictEqual(obs.last(), null, 'no game yet');
  const closed = new Promise(done => obs.socket.once('disconnect', done));
  const fresh = s.live.renew(user);
  await closed;
  assert.notStrictEqual(fresh, old);
  for (const key of [old, '', null, undefined, {}, 'constructor']) assert.strictEqual((await s.obs(key)).error, 'gone');
  assert.strictEqual((await s.obs(fresh)).error, null);
});

test('the picture follows the player from room to room', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const s = await site(t), [ann, ben] = ['Ann', 'Ben'].map(s.user);
  const obs = await s.obs(s.users.liveKey(ann));
  assert.strictEqual(obs.last(), null);
  const names = () => obs.last() && obs.last().players.map(p => p.name).join();

  const first = s.room([ben, ann], 'AAAA');
  await settle();
  assert.strictEqual(names(), 'Ben,Ann');
  // the page reloads: the picture stays
  const seat = first.byUser(ann.id);
  first.setConnected(seat.id, false);
  await settle();
  assert.strictEqual(names(), 'Ben,Ann');
  t.mock.timers.tick(31000);
  s.live.update(first);
  await settle();
  assert.strictEqual(obs.last(), null, 'after half a minute the player is gone');
  first.setConnected(seat.id, true);
  await settle();
  assert.strictEqual(names(), 'Ben,Ann');

  first.join('Cid');
  await settle();
  assert.deepStrictEqual([names(), obs.elsewhere.at(-1)], ['Ben,Ann,Cid', false], 'the same room goes on');

  t.mock.timers.tick(1000);
  const second = s.room([ann, ben], 'BBBB'), here = second.byUser(ann.id); // straight from one to the other
  second.setConnected(here.id, true);
  second.join('Dan');
  await settle();
  assert.deepStrictEqual([names(), obs.elsewhere.at(-1)], ['Ann,Ben,Dan', false], 'the room goes on after its first picture');
  assert.ok(obs.elsewhere.at(-2), 'the first picture of another room says so');
  first.leave(seat.id);
  await settle();
  assert.strictEqual(names(), 'Ann,Ben,Dan');
  s.rooms.delete('BBBB');
  s.live.update();
  await settle();
  assert.strictEqual(obs.last(), null, 'the room is gone');
});

// Going home and starting another room leaves the old seat connected (the socket only moves on).
test('the room the player came to last stays in the picture, whatever happens in an older one', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const s = await site(t), [ann, ben] = ['Ann', 'Ben'].map(s.user);
  const obs = await s.obs(s.users.liveKey(ann));
  const come = (room, user) => { t.mock.timers.tick(1000); room.setConnected(room.byUser(user.id).id, true); }; // as server.js does with every page that enters
  const old = s.room([ann, ben], 'AAAA');
  come(old, ann);
  const fresh = s.room([ann], 'BBBB');
  come(fresh, ann);
  await settle();
  assert.strictEqual(obs.last().players.length, 1);
  t.mock.timers.tick(1000);
  old.sendChat(old.byUser(ben.id).id, 'town', 'where are you?');
  come(old, ben);
  await settle();
  assert.strictEqual(obs.last().players.length, 1, 'still the new room');
  fresh.join('Cid', { userId: s.user('Cid').id });
  fresh.setSpectating(fresh.byUser(ann.id).id, true);
  await settle();
  assert.deepStrictEqual(obs.last().players.map(p => p.name), ['Cid'], 'watching the new room');
  // its page reloads, while another tab is still in the old room
  fresh.setConnected(fresh.byUser(ann.id).id, false);
  s.live.update(old);
  await settle();
  assert.deepStrictEqual(obs.last().players.map(p => p.name), ['Cid'], 'no jump to the old room');
  come(old, ann);
  await settle();
  assert.strictEqual(obs.last().players.length, 2, 'back in the old room');
});

test('the player hears when the picture opens and when the last one closes', async t => {
  const s = await site(t), user = s.user('Ann'), key = s.users.liveKey(user);
  const one = await s.obs(key), two = await s.obs(key);
  assert.ok(s.live.isOpen(user.id));
  one.socket.disconnect();
  await settle();
  assert.deepStrictEqual(s.told, [[user.id, true]]);
  two.socket.disconnect();
  await settle();
  assert.deepStrictEqual(s.told, [[user.id, true], [user.id, false]]);
  const many = await Promise.all(Array.from({ length: 12 }, () => s.obs(key)));
  assert.strictEqual(many.filter(o => o.error === 'full').length, 2);
});

// ---------- Find the spy ----------
// `spy` (whose turn in the order it is) and `place` instead of what was drawn, as a new deal would be
function dealSpy(room, spy, place) {
  const { g } = room, r = g.round;
  g.used = [place];
  Object.assign(r, { spy: g.order[spy], location: place, roles: Object.fromEntries(g.order.filter((_, i) => i !== spy).map((id, i) => [id, (i + spy) % 6])) });
}
const OPEN = ['end', 'votes', 'winners']; // only once a round is over

test('Find the spy, a whole game: nothing says who the spy is or where they are before the round is over', async t => {
  const s = await site(t), people = NAMES.map(s.user), room = s.spyRoom(people);
  room.join('Watcher', { userId: s.user('Watcher').id, spectate: true });
  const obs = await s.obs(s.users.liveKey(people[0]));
  assert.deepStrictEqual([obs.last().game, obs.last().phase, obs.last().players.map(p => p.streamer)], ['spy', 'lobby', [true, false, false, false, false, false]]);
  room.updateSettings(room.players[0].id, { rounds: 2, verdict: 'majority' });
  room.start(room.players[0].id);
  const { order, deck } = room.g, [a, b, c, d, e, f] = order, seat = id => room.players.findIndex(p => p.id === id);
  dealSpy(room, 3, deck[0]);
  await settle();
  assert.deepStrictEqual(obs.last().players.map(p => p.seat), order.map(seat), 'as they sit at the table');
  assert.strictEqual(obs.last().places.length, 30);
  assert.ok(obs.last().places.every(p => !p.played), 'the place of this round is not marked');

  room.ask(a, b);
  room.accuse(b, c);
  room.voteAccusation(a, true);
  await settle();
  assert.deepStrictEqual([obs.last().accused, obs.last().by, obs.last().answers], [seat(c), seat(b), [{ from: seat(b), yes: true }, { from: seat(a), yes: true }]]);
  for (const id of [d, e, f]) room.voteAccusation(id, false);
  await settle();
  assert.deepStrictEqual([obs.last().phase, obs.last().asker, obs.last().before, obs.last().letGo], ['talk', seat(b), seat(a), { by: seat(b), target: seat(c), yes: 2, of: 5 }]);
  room.startFinal();
  room.finalVote(a, d);
  await settle();
  assert.deepStrictEqual([obs.last().phase, obs.last().voted], ['final', [seat(a)]]);
  const sent = obs.events.length;
  room.finalVote(a, e);
  await settle();
  assert.strictEqual(obs.events.length, sent, 'a changed vote sends nothing');
  for (const id of [b, c, e, f]) room.finalVote(id, d);
  await settle();
  for (const view of obs.seen) for (const key of OPEN) assert.ok(!view[key], `${key} before the round is over`);

  room.finalVote(d, a);
  await settle();
  const { end, votes, places } = obs.last(), at = place => place && [place.en, place.ru];
  assert.deepStrictEqual([end.spy, end.winner, votes.length, end.roles.length], [seat(d), 'town', 6, 5]);
  assert.deepStrictEqual(places.filter(p => p.played).map(at), [at(end)]);
  room.next(room.players[0].id);
  await settle();
  assert.ok(OPEN.every(key => !obs.last()[key]), 'closed again in the next round');
  assert.strictEqual(obs.last().places.filter(p => p.played).length, 1, 'and only the place that was played is marked');
  room.spyGuess(room.round.spy, room.round.location);
  room.next(room.players[0].id);
  await settle();
  assert.strictEqual(obs.last().phase, 'ended');
  assert.deepStrictEqual(obs.last().winners, room.g.winners.map(seat));
  assert.strictEqual(obs.last().story.length, 2);

  const all = JSON.stringify(obs.seen);
  for (const text of [room.code, 'Watcher', room.gameId, ...[...room.players, ...room.spectators].flatMap(p => [p.id, p.token, p.userId])]) assert.ok(text && !all.includes(text), `${text} is not in the picture`);
  assert.deepStrictEqual(new Set(obs.events), new Set(['picture']));
});

test('Find the spy: two deals that look the same at the table give the same pictures', async t => {
  const pictures = [];
  for (const [spy, place] of [[0, 3], [4, 11]]) {
    const s = await site(t), room = s.spyRoom(NAMES.map(s.user)), obs = await s.obs(s.users.liveKey(s.users.users[room.players[0].userId]));
    room.start(room.players[0].id);
    const { order, deck } = room.g;
    dealSpy(room, spy, deck[place]);
    room.ask(order[0], order[1]);
    room.accuse(order[2], order[3]);
    for (const id of [order[0], order[1], order[4], order[5]]) room.voteAccusation(id, id !== order[1]);
    room.startFinal();
    for (const id of order.slice(1)) room.finalVote(id, order[0]);
    await settle();
    pictures.push(obs.seen.map(v => ({ ...v, until: !!v.until }))); // the clocks run from when each game started
  }
  assert.strictEqual(pictures[0].at(-1).voted.length, 5);
  assert.deepStrictEqual(pictures[0], pictures[1]);
});

test('one link for every game: the picture follows the player from Mafia to Find the spy and back', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const s = await site(t), [ann, ben] = ['Ann', 'Ben'].map(s.user), obs = await s.obs(s.users.liveKey(ann));
  const mafia = s.room([ann, ben]);
  await settle();
  assert.strictEqual(obs.last().game, 'mafia');
  t.mock.timers.tick(1000);
  mafia.setConnected(mafia.byUser(ann.id).id, false);
  const spy = s.spyRoom([ben, ann]);
  spy.setConnected(spy.byUser(ann.id).id, true);
  await settle();
  assert.strictEqual(obs.last().game, 'spy');
  t.mock.timers.tick(1000);
  mafia.setConnected(mafia.byUser(ann.id).id, true);
  await settle();
  assert.strictEqual(obs.last().game, 'mafia', 'the one they came to last');
  s.rooms.clear();
  s.live.update();
  await settle();
  assert.strictEqual(obs.last().game, 'spy');
});
