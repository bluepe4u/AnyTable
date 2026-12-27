'use strict';

// Deleting accounts for good. The stores and rooms here are the real ones on a folder of their own,
// with made-up players; a restart means reading that folder again. The routes and the pages are
// tested in e2e/delete-account.test.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Room } = require('../src/game');
const { MonoRoom } = require('../src/monopoly/game');
const { SpyRoom } = require('../src/spyfall/game');
const { CitRoom } = require('../src/citadels/game');
const { PokerRoom } = require('../src/poker/game');
const { UserStore } = require('../src/users');
const { TableStore } = require('../src/tables');
const { Archive } = require('../src/archive');
const { Pledges } = require('../src/pledges');
const { BlogStore } = require('../src/blog');
const { MemoryKv } = require('../src/kv');
const { roomStore, dbFor } = require('../src/db');
const { createForget, namesNow } = require('../src/forget');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)]);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'forget-'));
const copy = x => JSON.parse(JSON.stringify(x));
// no game moves on by itself here, and everyone can pay for a seat
const options = { setTimer: () => 0, clearTimer: () => {}, wallet: { balance: () => 1e6, take: () => true, give() {} } };

// the site's stores and rooms as the server puts them together, read from `dir`
function site(dir = tmp()) {
  const users = new UserStore(dir);
  const s = { dir, users, tables: new TableStore(dir), archive: new Archive(dir), pledges: new Pledges(dir), blog: new BlogStore(dir), kv: new MemoryKv(), sockets: [], closed: [] };
  s.games = [['mafia', Room], ['mono', MonoRoom], ['spy', SpyRoom], ['cit', CitRoom], ['poker', PokerRoom]].map(([game, Kind]) => {
    const saved = roomStore(dir, game, `${game}-rooms.json`);
    const rooms = new Map(saved.load().map(d => [d.code, Kind.restore(d, options)]));
    const add = code => { const room = new Kind({ code, ...options }); rooms.set(code, room); return room; };
    return { game, rooms, add, voice: { leave: sock => sock.left.push('voice') }, sockets: () => s.sockets.filter(x => x.game === game), saveRooms: () => saved.save([...rooms.values()]) };
  });
  [s.mafia, s.mono, s.spy, s.cit, s.poker] = s.games;
  Object.assign(s, createForget({ dataDir: dir, ...s, live: { close: id => s.closed.push(id) }, kv: () => s.kv }));
  s.save = () => { for (const x of [s.users, s.tables, s.archive, s.pledges, s.blog]) x.write(); for (const g of s.games) g.saveRooms(); };
  s.join = (room, user, how) => room.join(user.username, { userId: user.id, ...how });
  s.restart = () => { for (const g of s.games) for (const r of g.rooms.values()) r.dispose(); dbFor(dir).close(); return site(dir); };
  return s;
}
const socket = (game, userId, room, playerId) => {
  const sock = { game, data: { userId, playerId, roomCode: room?.code }, left: [], got: [], leave(code) { this.left.push(code); }, emit(event, data) { this.got.push([event, data]); } };
  return sock;
};
const member = (s, name, email = `${name.toLowerCase().replace(/\W/g, '')}@example.com`) => s.users.register(name, 'secret1', null, { email }).user;

// Everything the site saved, searched for words: each record of the database, the bytes of every
// file (that's where what was deleted could still be read) and the files' names.
function leftovers(dir, words) {
  const db = dbFor(dir);
  const { sql } = db;
  const rows = [
    ...sql.prepare('SELECT part, id, data FROM records').all().map(r => r.part + r.id + db.unwrap(`records/${r.part}/${r.id}`, r.data)),
    ...sql.prepare('SELECT key, value FROM kv').all().map(r => r.key + db.unwrap(`kv/${r.key}`, r.value)),
    ...sql.prepare('SELECT key || value AS x FROM meta').all().map(r => r.x),
  ];
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => f.name + fs.readFileSync(path.join(f.parentPath, f.name), 'utf8'));
  const all = [...rows, ...files].join('\n').toLowerCase();
  return words.filter(w => all.includes(String(w).toLowerCase()));
}

const line = (name, text, more = {}) => ({ name, text, at: 1, phase: 'speech', day: 1, channel: 'town', ...more });
const seat = (user, name = user.username) => ({ userId: user?.id || null, name, won: false });

// a player who has been everywhere: `user` with two friends, before anything is deleted
function busy(s, user, { was } = {}) {
  const ann = member(s, 'Ann');
  const bea = member(s, 'Bea');
  s.users.setAvatar(user, PNG);
  s.users.setAvatar(ann, PNG);
  s.users.recordGame([user, ann].map(u => ({ userId: u.id, role: 'cop', team: 'town', won: true, survived: true, players: 5 })));
  s.users.addBadge(ann, '🐸', 'Frog', user.id);
  // who rated whom, from when there were likes: still stored, though nothing reads it
  const ratingLog = [[user, ann], [ann, user], [ann, bea]].map(([from, to]) => ({ from: from.id, to: to.id }));
  dbFor(s.dir).q.set.run('users.ratingLog', JSON.stringify(ratingLog));
  s.users.addChips(ann, 5, 'gift', { from: user.id });
  const open = s.users.createInvite(user.id);
  const half = s.users.createInvite(user.id, { maxUses: 5 });
  s.users.register('Cid', 'secret1', half, { email: 'cid@example.com' });
  s.users.invites[s.users.createInvite(ann.id, { maxUses: 3 })].usedBy.push(user.id);
  // tables: one they own with Ann, one they joined, one all their own
  const owned = s.tables.create(user, `${user.username}'s table`);
  s.tables.join(owned.id, ann);
  s.tables.setCurrent(owned, 'spy', 'ABCD', user.id);
  const left = s.tables.create(user, `${user.username} & co`); // theirs once: they started a game there and left
  s.tables.join(left.id, bea);
  s.tables.setCurrent(left, 'spy', 'EFGH', user.id);
  s.tables.leave(left.id, user);
  const joined = s.tables.create(bea, 'Fridays');
  s.tables.join(joined.id, user);
  const alone = s.tables.create(user, 'Alone');
  // games: under an earlier name, with everything Mafia writes down; and one of each other shape
  const name = was || user.username;
  s.archive.add({
    game: 'mafia', tableId: owned.id, startedAt: Date.now(), endedAt: Date.now(), days: 1, winner: 'town', named: [seat(bea)],
    players: [seat(user, name), seat(ann), seat(null, 'Dot')],
    transcript: [line(name, 'I am the cop'), line('Ann', `${name}, you lie! ${name.toUpperCase()}!`), line('Bea', `poor ${name}`, { channel: 'dead' })],
    timeline: [{ type: 'night', day: 1, killed: name, saved: false }, { type: 'vote', day: 1, out: 'Dot' }],
    roundNotes: [{ day: 1, note: { summary: `${name} pushed Ann.`, accusations: [{ from: name, to: 'Ann', strength: 2, why: `${name} was sure` }], defenses: [{ from: 'Ann', to: name }], alliances: [{ players: ['Ann', name], why: 'x' }], suspects: [{ name, by: ['Ann'] }], quotes: [{ name, text: 'I am the cop' }] } }],
    insights: { summary: `${name} led the town.`, moments: [`${name} spoke first`], players: [{ name, line: `${name} shone`, accused: ['Ann'] }, { name: 'Ann', line: 'calm', accused: [name] }], rounds: [{ day: 1, note: `${name} was right` }], pairs: [{ players: [name, 'Ann'], note: 'x' }], mvp: name, bestBluff: null },
  });
  s.archive.add({ game: 'mono', endedAt: 2, winner: name, players: [seat(ann), seat(user, name)], worth: [{ r: 1, w: { Ann: 10, [name]: 20 } }], highlights: { rent: { from: 'Ann', to: name, amount: 5 }, deal: { from: name, to: 'Ann' } } });
  s.archive.add({ game: 'spy', endedAt: 3, winner: `Ann, ${name}`, players: [seat(user, name), seat(ann)], rounds: [{ spy: name, accused: 'Ann', winner: 'town' }] });
  s.archive.add({ game: 'poker', endedAt: 4, winner: name, players: [seat(user, name), seat(bea)], biggest: { name, pot: 100 } });
  s.archive.add({ game: 'cit', endedAt: 5, winner: 'Bea', players: [seat(ann), seat(bea)] });
  // rooms: a lobby they host, a finished game, one they watch, one they left after chatting
  const lobby = s.mafia.add('LOBB');
  const me = s.join(lobby, user);
  s.join(lobby, ann);
  lobby.sendChat(me.id, 'town', `hi, ${user.username} here`);
  const ended = s.spy.add('ENDD');
  s.join(ended, ann); s.join(ended, user); s.join(ended, bea);
  ended.phase = 'ended';
  const watched = s.mafia.add('WTCH');
  s.join(watched, ann);
  s.join(watched, user, { spectate: true });
  const past = s.mafia.add('PAST');
  const gone = s.join(past, bea) && s.join(past, user);
  past.sendChat(gone.id, 'town', 'bye');
  past.leave(gone.id);
  s.blog.upsert({ title: 'Hello', body: 'Text', lang: 'en', status: 'draft' }, user.id);
  s.pledges.add([
    { kind: 'lot', from: user.id, to: bea.id, title: 'long done', status: 'received' },
    { kind: 'lot', from: ann.id, to: bea.id, title: 'theirs' },
  ]);
  return { ann, bea, ratingLog, open, half, owned, left, joined, alone, lobby, ended, watched, past };
}

for (const [kind, make] of [
  ['a website account', s => { const u = member(s, 'Quibble', 'secret.person@example.com'); s.users.rename(u, 'Zorander'); return u; }],
  ['a guest', s => s.users.createGuest('Zorander').user],
  ['a Discord account', s => { const u = s.users.createGuest('Zorander').user; delete u.guest; u.discordId = '876543210987654321'; return u; }],
]) {
  test(`${kind}: nothing saved names it after a restart, and the others keep what's theirs`, async () => {
    const s = site();
    const user = make(s);
    const was = kind === 'a website account' ? 'Quibble' : undefined;
    const b = busy(s, user, { was });
    // the files from before the database, still lying there
    fs.writeFileSync(path.join(s.dir, 'users.json.migrated'), JSON.stringify({ users: copy(s.users.users), sessions: s.users.sessions, invites: s.users.invites, ratingLog: b.ratingLog }));
    fs.writeFileSync(path.join(s.dir, 'archive.json.migrated'), JSON.stringify({ games: s.archive.games }));
    fs.writeFileSync(path.join(s.dir, 'rooms.json.migrated'), JSON.stringify([...s.mafia.rooms.values()]));
    await s.kv.set('verify:aaa', JSON.stringify({ id: user.id, email: user.email }), 1000);
    await s.kv.set('reset:bbb', user.id, 1000);
    await s.kv.set('reset:ccc', b.ann.id, 1000);
    await s.kv.set('discord:room:d1', JSON.stringify({ game: 'spy', code: 'ENDD', by: user.id, at: 1 }), 1000);
    await s.kv.set('discord:room:d2', JSON.stringify({ game: 'spy', code: 'ABCD', by: b.ann.id, at: 1 }), 1000);
    s.save();
    const words = [user.id, 'Zorander', ...(was ? [was] : []), ...(user.email ? [user.email] : []), ...(user.discordId ? [user.discordId] : [])];
    assert.deepStrictEqual(leftovers(s.dir, words), words, 'the search finds them all while they are there');
    const before = copy({ users: s.users.users, games: s.archive.games, tables: s.tables.tables });

    await s.forget(user);
    const now = s.restart();
    assert.deepStrictEqual(leftovers(s.dir, words), []);
    assert.deepStrictEqual([...s.kv.map].map(([key, { value }]) => [key, value]), [
      ['reset:ccc', b.ann.id],
      ['discord:room:d1', JSON.stringify({ game: 'spy', code: 'ENDD', at: 1 })],
      ['discord:room:d2', JSON.stringify({ game: 'spy', code: 'ABCD', by: b.ann.id, at: 1 })],
    ]);
    assert.strictEqual(fs.readdirSync(now.users.avatarDir).length, 1, "Ann's picture is still there");

    // the others: the same accounts, but for the badge's giver
    const { [user.id]: _, ...rest } = before.users;
    rest[b.ann.id].badges[0].by = null;
    rest[b.ann.id].chipLog.find(x => x.from).from = null;
    assert.deepStrictEqual(now.users.users, rest);
    assert.deepStrictEqual(JSON.parse(dbFor(s.dir).unwrap('kv/users.ratingLog', dbFor(s.dir).q.get.get('users.ratingLog').value)), [{ from: b.ann.id, to: b.bea.id }]);
    // the same games, with another name in one place each
    const name = was || user.username;
    const swap = x => JSON.parse(JSON.stringify(x).replaceAll(user.id, '?').replace(new RegExp(name, 'gi'), 'Deleted player').replaceAll('"?"', 'null'));
    assert.deepStrictEqual(now.archive.games, swap(before.games));
    assert.deepStrictEqual(Object.keys(now.archive.games[1].worth[0].w), ['Ann', 'Deleted player'], "in the graph's order");
    // tables: Ann has the shared one, the empty one is gone
    assert.deepStrictEqual(Object.keys(now.tables.tables).sort(), [b.owned.id, b.left.id, b.joined.id].sort());
    assert.strictEqual(now.tables.get(b.left.id).name, 'Deleted player & co');
    assert.deepStrictEqual(now.tables.get(b.owned.id), { ...copy(before.tables[b.owned.id]), name: "Deleted player's table", ownerId: b.ann.id, members: [b.ann.id], current: { ...before.tables[b.owned.id].current, by: null }, history: [{ ...before.tables[b.owned.id].history[0], by: null }] });
    assert.deepStrictEqual(now.tables.get(b.joined.id).members, [b.bea.id]);
    // invites of theirs let nobody in
    assert.strictEqual(now.users.invites[b.open], undefined);
    assert.throws(() => now.users.register('Late', 'secret1', b.half, { email: 'late@example.com' }), /inviteInvalid/);
    // rooms: out of the lobby and off the watchers' bench, an empty seat in the finished game
    const names = room => [...room.players, ...room.spectators].map(p => p.name);
    assert.deepStrictEqual(names(now.mafia.rooms.get('LOBB')), ['Ann']);
    assert.deepStrictEqual(names(now.mafia.rooms.get('WTCH')), ['Ann']);
    assert.deepStrictEqual(names(now.spy.rooms.get('ENDD')), ['Ann', 'Deleted player', 'Bea']);
    assert.strictEqual(now.mafia.rooms.get('LOBB').hostId, now.mafia.rooms.get('LOBB').players[0].id);
    assert.deepStrictEqual(now.mafia.rooms.get('LOBB').chat.town.map(m => [m.name, m.text]), [['Deleted player', 'hi, Deleted player here']]);
    assert.strictEqual(now.mafia.rooms.get('PAST').chat.town[0].name, 'Deleted player');
    // an article isn't taken for one that ships with the code
    assert.strictEqual(Object.values(now.blog.posts)[0].author, 'deleted');
    // the name is free, and whoever takes it gets nothing old
    const next = now.users.createGuest('Zorander').user;
    assert.strictEqual(next.username, 'Zorander');
    assert.deepStrictEqual([now.archive.forUser(next.id), now.tables.mine(next.id), now.pledges.open(next.id)], [[], [], []]);
  });
}

test('only the names of the player who left change, however alike the others are called', async () => {
  const s = site();
  const max = member(s, 'Max');
  const max2 = member(s, 'Max 2');
  const player = member(s, 'Player');
  const stranger = member(s, 'Eve');
  const say = 'Max and Max 2 are Maximum fun, max! Макс? _Max_ (Max)';
  s.archive.add({ game: 'mafia', startedAt: 1, endedAt: 2, winner: 'mafia', players: [seat(stranger), seat(null, 'Max')], transcript: [line('Max', 'I am another Max')], timeline: [] });
  s.archive.add({ game: 'mafia', startedAt: Date.now(), endedAt: Date.now(), winner: 'town', players: [seat(max), seat(max2), seat(player)], transcript: [line('Max 2', say)], timeline: [{ type: 'vote', day: 1, out: 'Max 2' }] });
  s.archive.add({ game: 'poker', endedAt: 3, winner: 'Max 2, Max', players: [seat(max), seat(max2)] });
  const [old, game, poker] = s.archive.games;
  const asItWas = copy(old);
  await s.forget(max);
  assert.deepStrictEqual(old, asItWas, 'another Max, in a game from before');
  assert.strictEqual(game.transcript[0].text, 'Deleted player and Max 2 are Maximum fun, Deleted player! Макс? _Max_ (Deleted player)');
  assert.deepStrictEqual([game.transcript[0].name, game.timeline[0].out], ['Max 2', 'Max 2']);
  assert.strictEqual(poker.winner, 'Max 2, Deleted player');
  // two deleted players in one game stay two, and "Player" isn't taken for a part of the label
  await s.forget(player);
  assert.deepStrictEqual(game.players.map(p => p.name), ['Deleted player', 'Max 2', 'Deleted player 2']);
  assert.match(game.transcript[0].text, /^Deleted player and Max 2 /);
  await s.forget(max2);
  assert.deepStrictEqual(game.players.map(p => p.name), ['Deleted player', 'Deleted player 3', 'Deleted player 2']);
  assert.strictEqual(poker.winner, 'Deleted player 3, Deleted player');
});

test('someone who only watched is taken out of the transcript, whether they talked or were talked about', async () => {
  const s = site();
  const [ann, wil, zoe] = ['Ann', 'Wil', 'Zoe'].map(n => member(s, n));
  const room = s.mafia.add('TALK');
  Object.assign(room.settings, { transcripts: true });
  const a = s.join(room, ann);
  const w = s.join(room, wil, { spectate: true });
  const z = s.join(room, zoe);
  s.join(room, member(s, 'Hush'), { spectate: true });
  room.rename(a.id, z.id, 'Zuzu');
  room.leave(z.id);
  room.phase = 'speech';
  room.addTranscript(w.id, 'boo');
  room.addTranscript(a.id, 'Zuzu and Wil, Zoe is gone');
  room.leave(w.id);
  assert.deepStrictEqual(room.alsoNamed().map(p => p.name).sort(), ['Wil', 'Zoe', 'Zuzu'], 'and nobody it does not name');
  a.role = 'citizen';
  s.archive.add(room.archiveRecord('town'));
  const old = { game: 'mafia', winner: 'town', players: [seat(ann)], timeline: [] }; // before games noted it
  s.archive.add({ ...old, startedAt: Date.now(), endedAt: Date.now(), transcript: [line('Wil', 'boo')] });
  s.archive.add({ ...old, startedAt: 1, endedAt: 1, transcript: [line('Wil', 'an earlier Wil')] });
  await s.forget(wil);
  await s.forget(zoe);
  const [game, ...older] = s.archive.games;
  assert.deepStrictEqual(older.map(g => g.transcript[0].name), ['Deleted player', 'Wil']);
  for (const lines of [room.transcript, game.transcript]) assert.deepStrictEqual(lines.map(l => [l.name, l.text]), [['Deleted player', 'boo'], ['Ann', 'Deleted player 2 and Deleted player, Deleted player 2 is gone']]);
  assert.deepStrictEqual([room.formerly, room.alsoNamed(), game.named.filter(p => p.userId)], [[], [], []]);
});

test('a running game holds the account until its player leaves; the game goes on without them', async () => {
  const s = site();
  const people = ['Ann', 'Belinda', 'Cid', 'Dot', 'Eve'].map(n => member(s, n));
  const [ann, bea] = people;
  for (const [game, code] of [[s.mafia, 'MAFI'], [s.mono, 'MONO'], [s.spy, 'SPYS'], [s.cit, 'CITY'], [s.poker, 'POKR']]) {
    const room = game.add(code);
    const seats = people.map(u => s.join(room, u));
    room.start(seats[0].id);
    assert.deepStrictEqual(s.preview(bea).playing, [{ game: game.game, code }]);
    await assert.rejects(s.forget(bea), /err.delete.playing/);
    room.setConnected(seats[1].id, false); // a lost connection is no way out
    await assert.rejects(s.forget(bea), /err.delete.playing/);
    room.leave(seats[1].id);
    assert.deepStrictEqual(s.preview(bea).playing, []);
    room.setConnected(seats[1].id, true); // back again, which Kingdoms doesn't know
    assert.strictEqual(s.preview(bea).playing.length, game === s.cit ? 0 : 1);
    room.leave(seats[1].id);
  }
  assert.ok(s.users.users[bea.id] && s.mafia.rooms.get('MAFI').players[1].name === 'Belinda', 'refusing changes nothing');
  s.users.users[ann.id].admin = true;
  await assert.rejects(s.forget(ann), /err.delete.lastAdmin/);
  const token = s.mono.rooms.get('MONO').players[1].token;
  await s.forget(bea);
  const now = s.restart();
  assert.deepStrictEqual(leftovers(s.dir, ['Belinda', bea.id]), []);
  for (const g of now.games) {
    const [room] = g.rooms.values();
    assert.deepStrictEqual(room.players.map(p => p.name), ['Ann', 'Deleted player', 'Cid', 'Dot', 'Eve']);
    assert.ok(!['lobby', 'ended'].includes(room.phase), `${g.game} goes on`);
    room.dispose();
  }
  assert.strictEqual(now.mono.rooms.get('MONO').byToken(token), undefined, 'the seat is nobody’s');
});

test('competitive Mafia: the points, the log and the archive forget a player, during a game and after it', async () => {
  const s = site();
  const people = ['Ann', 'Belinda', 'Cid', 'Dot', 'Eve', 'Fay', 'Gus', 'Hal', 'Ida', 'Zorander'].map(n => member(s, n));
  const [ann, bea] = people, zor = people.at(-1);
  const group = s.tables.create(ann, 'Club night');
  for (const u of people.slice(1)) s.tables.join(group.id, u);
  const play = (code, tableId, ...leavers) => {
    const room = s.mafia.add(code);
    Object.assign(room, { tableId, onArchive: r => s.archive.add(r), onClubEnd: (r, results) => (tableId ? s.tables.addScores(tableId, results) : null) });
    const host = s.join(room, ann);
    for (const u of people.slice(1)) if (s.users.users[u.id]) s.join(room, u);
    room.updateSettings(host.id, { club: true });
    room.start(host.id);
    const at = name => room.players.find(p => p.name === name);
    const step = stage => { for (let i = 0; i < 80 && room.club.s.stage !== stage; i++) room.club.next(); };
    step('speech');
    // names in the log of one day: who nominated whom, the votes, and who leaves
    room.clubMove(room.club.s.turn, 'nominate', at('Zorander').id);
    room.club.next();
    room.clubMove(room.club.s.turn, 'nominate', at('Belinda').id);
    for (const name of leavers) room.leave(at(name).id);
    return { room, end: () => { for (let i = 0; i < 400 && room.phase !== 'ended'; i++) room.club.next(); assert.strictEqual(room.phase, 'ended'); } };
  };
  play('FREE', null, 'Cid', 'Zorander').end(); // two on one day
  play('GRUP', group.id).end();
  const open = play('OPEN', group.id, 'Zorander');
  s.save();
  assert.deepStrictEqual(leftovers(s.dir, ['Zorander', zor.id]), ['Zorander', zor.id]);
  await s.forget(zor);
  open.end(); // the game went on without them
  s.save();
  const now = s.restart();
  assert.deepStrictEqual(leftovers(s.dir, ['Zorander', zor.id]), []);
  const names = list => list.map(x => x.name).sort();
  const rest = people.slice(0, -1).map(u => u.username);
  assert.deepStrictEqual(names(now.tables.get(group.id).standings), rest);
  for (const code of ['FREE', 'GRUP', 'OPEN']) assert.deepStrictEqual(names(now.mafia.rooms.get(code).standings), rest, code);
  assert.strictEqual(now.archive.games.length, 3);
  assert.ok(now.archive.games.every(g => g.players.some(p => p.name === 'Deleted player')));
  await now.forget(now.users.users[bea.id]);
  assert.deepStrictEqual(leftovers(s.dir, ['Belinda', bea.id]), []);
});

test('every page they have open is signed out, and nobody else’s', async () => {
  const s = site();
  const [ann, bea] = ['Ann', 'Bea'].map(n => member(s, n));
  const room = s.mafia.add('LOBB');
  const [a, b] = [s.join(room, ann), s.join(room, bea)];
  const theirs = [socket('mafia', bea.id, room, b.id), socket('spy', bea.id), socket('mafia', null, room, b.id)];
  const other = socket('mafia', ann.id, room, a.id);
  s.sockets.push(...theirs, other);
  const session = s.users.newSession(bea);
  theirs[1].emit = function (event) { this.got.push([event]); this.saved = leftovers(s.dir, [bea.id]); }; // a page says that it's done: so it has to be
  await s.forget(bea);
  assert.deepStrictEqual([theirs[1].saved, s.closed], [[], [bea.id]]);
  assert.deepStrictEqual(theirs.map(x => x.got.map(([e]) => e)), [['kicked', 'loggedOut'], ['loggedOut'], ['kicked']]);
  assert.deepStrictEqual(theirs.map(x => [x.data.userId, x.data.playerId || null]), [[null, null], [null, null], [null, null]]);
  assert.deepStrictEqual(theirs[0].left, ['voice', 'LOBB']);
  assert.deepStrictEqual([other.got, other.data.userId, other.data.playerId], [[], ann.id, a.id]);
  assert.strictEqual(s.users.byToken(session), null);
  // what a request that was still waiting would do
  assert.throws(() => s.users.setAvatar(bea, PNG), /loginRequired/);
});

test('stopped halfway, the account is still there, and deleting it again finishes the job', async () => {
  const s = site();
  const user = member(s, 'Zorander', 'secret.person@example.com');
  busy(s, user);
  s.save();
  const real = s.users.write;
  s.users.write = () => { throw new Error('disk full'); };
  s.sockets.push(socket('spy', user.id));
  await assert.rejects(s.forget(user), /disk full/);
  assert.deepStrictEqual(s.sockets[0].got, [], 'no page is told that it worked');
  s.users.write = real;
  const again = s.restart();
  assert.strictEqual(again.archive.games[0].players[0].name, 'Deleted player', 'the archive went first');
  const back = again.users.users[user.id];
  assert.strictEqual(back.username, 'Zorander');
  await again.forget(back);
  const now = again.restart();
  assert.deepStrictEqual(leftovers(s.dir, ['Zorander', user.id, 'secret.person@example.com']), []);
  assert.deepStrictEqual(now.archive.games[0].players.map(p => p.name), ['Deleted player', 'Ann', 'Dot']);
});

test('an unpaid settlement keeps the name for the other player until it is settled', async () => {
  const s = site();
  const [ann, bea] = ['Ann', 'Bea'].map(n => member(s, n));
  bea.usdt = { network: 'ton', address: 'EQbea' };
  s.pledges.add([
    { kind: 'usdt', from: ann.id, to: bea.id, cents: 500 }, { kind: 'lot', from: bea.id, to: ann.id, title: 'a pizza' },
    { kind: 'lot', from: bea.id, to: ann.id, title: 'eaten', status: 'received' },
    { kind: 'lot', from: ann.id, to: bea.id, title: 'brought, not confirmed', status: 'sent' },
  ]);
  assert.strictEqual(s.preview(bea).unpaid, 3);
  // the file from before the database knows nothing of what was paid since, and nobody reads it
  const old = path.join(s.dir, 'pledges.json.migrated');
  fs.writeFileSync(old, JSON.stringify({ pledges: [{ id: '1', from: ann.id, to: bea.id, status: 'owed' }, { id: '2', from: ann.id, to: 'x', status: 'owed' }] }));
  await s.forget(bea);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(old, 'utf8')).pledges.map(p => p.id), ['2']);
  const { pledges } = s.restart();
  assert.deepStrictEqual(pledges.list.map(({ id, at, doneAt, ...p }) => p), [
    { status: 'owed', kind: 'usdt', from: ann.id, to: null, cents: 500, address: 'EQbea', network: 'ton', toName: 'Bea' },
    { status: 'owed', kind: 'lot', from: null, to: ann.id, title: 'a pizza', fromName: 'Bea' },
  ]);
  const [money, pizza] = pledges.list;
  assert.throws(() => pledges.mark(pizza.id, ann.id, 'sent'), /invalidTarget/);
  pledges.mark(money.id, ann.id, 'sent', 'ab'.repeat(32));
  pledges.mark(pizza.id, ann.id, 'received');
  assert.deepStrictEqual(pledges.list, [], 'then it goes');
});

test('an unpaid settlement between two deleted players goes with the second', async () => {
  const s = site();
  const [ann, bea] = ['Ann', 'Bea'].map(n => member(s, n));
  s.pledges.add([{ kind: 'lot', from: ann.id, to: bea.id, title: 'a pizza' }]);
  await s.forget(bea);
  await s.forget(ann);
  assert.deepStrictEqual(s.pledges.list, []);
});

test('the password, or the name for an account without one; wrong ones run out', () => {
  const { users } = site();
  const user = users.register('Big Max', 'secret1', null, { email: 'max@example.com' }).user;
  const guest = users.createGuest('Gus').user;
  assert.strictEqual(users.selfProfile(user).hasPassword, true);
  assert.strictEqual(users.selfProfile(guest).hasPassword, false);
  users.confirm(user, { password: 'secret1' });
  assert.throws(() => users.confirm(user, { name: 'Big Max' }), /badPassword/, 'the name is not enough');
  assert.throws(() => users.confirm(user, {}), /badPassword/);
  users.confirm(guest, { name: '  gus ' });
  for (const wrong of [{}, { name: '' }, { name: 'Gu' }, { password: 'x' }]) assert.throws(() => users.confirm(guest, wrong), /err.delete.name/);
  for (let i = 0; i < 8; i++) assert.throws(() => users.confirm(user, { password: `no${i}` }), /badPassword/);
  assert.throws(() => users.confirm(user, { password: 'secret1' }), /tooManyLogins/);
  assert.throws(() => users.login('Big Max', 'secret1'), /tooManyLogins/, 'one count for both');
});

test('what the AI is still writing, or transcribing, comes back without the name', async () => {
  const s = site();
  const max = member(s, 'Max');
  const wil = member(s, 'Wil');
  const room = s.mafia.add('LATE');
  Object.assign(room.settings, { transcripts: true });
  const seats = [s.join(room, max), s.join(room, member(s, 'Max 2'))];
  const watcher = s.join(room, wil, { spectate: true });
  const now = namesNow([...room.players, ...room.spectators]);
  const notes = () => ({ summary: 'Max fooled Max 2, says Wil.', mvp: 'Max', players: [{ name: 'Max', line: 'max shone', accused: ['Max 2'] }] });
  assert.deepStrictEqual(now(notes()), notes());
  room.phase = 'ended';
  await s.forget(max);
  // a clip somebody sent before that: its text reaches the room, and is saved with it
  room.addTranscript(seats[0].id, now({ text: 'Max here' }).text);
  assert.deepStrictEqual([room.transcript[0].name, room.transcript[0].text], ['Deleted player', 'Deleted player here']);
  room.leave(watcher.id); // the room knows nothing of them any more when they delete their account
  await s.forget(wil);
  assert.deepStrictEqual(now(notes()), { summary: 'Deleted player fooled Max 2, says Deleted player.', mvp: 'Deleted player', players: [{ name: 'Deleted player', line: 'Deleted player shone', accused: ['Max 2'] }] });
  assert.strictEqual(now(null), null);
});

test('a lobby forgets who was there and left, whatever the host called them', async () => {
  for (const saved of ['now', 'before rooms noted who left']) {
    const s = site();
    const user = member(s, 'Zorander');
    const room = s.mafia.add('LEFT');
    const owner = s.join(room, member(s, 'Ann'));
    const me = s.join(room, user);
    const other = s.join(room, member(s, 'Zorander 2'));
    for (const name of ['Bo', 'Cy']) room.join(name);
    const act = () => { // stops the start, and is talked about
      room.startCountdown(owner.id);
      room.cancelCountdown(me.id);
      room.lastChatAt = {};
      room.sendChat(owner.id, 'town', `${room.member(me.id).name}, wait for Zorander 2`);
    };
    act();
    if (saved === 'now') for (const name of ['Zed', 'Zip']) { room.rename(owner.id, me.id, name); act(); room.sendChat(me.id, 'town', 'Zorander here'); }
    room.leave(me.id);
    if (saved === 'now') room.leave(other.id); // still told apart by the name
    else delete room.formerly;
    s.save();
    await s.forget(user);
    assert.ok(room.log.length && room.log.every(e => e.params.name === 'Deleted player'), saved);
    assert.ok(room.chat.town.every(l => l.from === owner.id ? l.text === 'Deleted player, wait for Zorander 2' : l.name === 'Deleted player' && l.text === 'Deleted player here'), saved);
    assert.deepStrictEqual([leftovers(s.dir, ['zed', 'zip', user.id]), leftovers(s.dir, ['zorander"', 'zorander,', 'zorander here'])], [[], []], saved);
    if (saved === 'now') assert.deepStrictEqual(room.formerly.map(p => p.name), ['Zorander 2']);
    assert.ok(!('formerly' in room.viewFor(owner.id)), 'nobody is told');
  }
});
