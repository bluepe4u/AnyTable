'use strict';

// Deleting an account for good: what the site keeps about one person, and how each part goes.
//   gone       the account with its statistics and chips, its logins, its picture, its email links
//   let go of  tables, invites, ratings and badges that point at the account
//   renamed    finished games and open rooms stay for the others, with "Deleted player" as the name
// Whatever new the site starts to save about a player has to go here too. test/forget.test.js looks
// through everything saved for what is left of a deleted player.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { GameError } = require('./game');
const { dbFor, Saved, roomStore } = require('./db');

const DELETED = 'Deleted player'; // the pages show it in the reader's language (esc in public/common.js)

// ---------- names ----------
// Where finished games and a room's log and chat hold a player's name (alone or in a list); a chat
// message's `text` may mention one
const NAMES = new Set(['name', 'players', 'winners', 'from', 'to', 'by', 'out', 'killed', 'spy', 'accused', 'tally', 'owner', 'thief', 'king', 'other']);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// One player's name in a text. `others`: the names around it, as "Max" must leave "Max 2" alone. The
// label is left alone as well: a record can come by twice, and somebody may be called "Player".
function renameInText(text, name, label, others = []) {
  const names = [name, ...others].sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${DELETED}(?: \\d+)?|${names.join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
  return text.replace(re, m => (same(m, name) ? label : m));
}

// the same everywhere in a record; changes it in place
function rename(value, name, label, others = [], key = '') {
  if (typeof value === 'string') return key === 'text' ? renameInText(value, name, label, others) : NAMES.has(key) && value === name ? label : value;
  if (Array.isArray(value)) value.forEach((x, i) => { value[i] = rename(x, name, label, others, key); });
  else if (value && typeof value === 'object') {
    for (const k of Object.keys(value)) value[k] = rename(value[k], name, label, others, k);
    // Tycoon's graph: { name: worth }, in the players' order
    if (key === 'w' && name in value) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k === name ? label : k, v]));
  }
  return value;
}

// The names this person goes by in one game: the one the game holds, and today's (they may have
// been renamed since) unless somebody else has it there.
const namesOf = (user, theirs, others) => [...new Set([...theirs, user.username])].filter(n => !others.some(o => same(o, n)));

// "Deleted player", or "Deleted player 2" if a game of theirs has one already: two stay two
function labelFor(user, games, rooms) {
  const taken = new Set();
  const note = people => { if (people.some(p => p.userId === user.id)) for (const p of people) taken.add(p.name); };
  for (const g of games) note(g.players);
  for (const r of rooms) note([...r.players, ...(r.spectators || [])]);
  let label = DELETED;
  for (let n = 2; taken.has(label); n++) label = `${DELETED} ${n}`;
  return label;
}

// ---------- the parts, as they are saved ----------
// links to the account's id, wherever they are
function unlink(value, id) {
  if (Array.isArray(value)) {
    for (let i = value.length - 1; i >= 0; i--) if (value[i] === id) value.splice(i, 1); else unlink(value[i], id);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) if (k === id) delete value[k]; else if (v === id) value[k] = null; else unlink(v, id);
  }
}

function forgetInUsers({ users = {}, sessions = {}, invites = {}, ratingLog }, { id }) {
  delete users[id];
  for (const [hash, userId] of Object.entries(sessions)) if (userId === id) delete sessions[hash];
  for (const [code, inv] of Object.entries(invites)) {
    // an invite is good on the word of whoever made it: nobody can join with it any more
    if (inv.createdBy === id) { if (inv.uses) inv.maxUses = inv.uses; else delete invites[code]; }
  }
  if (ratingLog) ratingLog.splice(0, ratingLog.length, ...ratingLog.filter(r => r.from !== id && r.to !== id));
  unlink([users, invites], id); // badges given, invites made and used
}

function forgetInGames(games, user, label) {
  for (const game of games) {
    const theirs = game.players.filter(p => p.userId === user.id).map(p => p.name);
    const others = game.players.filter(p => p.userId !== user.id).map(p => p.name);
    if (!theirs.length) continue;
    for (const name of namesOf(user, theirs, others)) {
      rename(game, name, label, others);
      if (game.game !== 'mafia' && game.winner) game.winner = renameInText(game.winner, name, label, others); // "Max, Anna"
    }
    unlink(game, user.id);
  }
}

function forgetInTables(tables, user, label) {
  for (const table of Object.values(tables)) {
    const knows = JSON.stringify(table).includes(user.id); // a member, or once: whoever started a game there
    for (const [k, v] of Object.entries(table)) if (Array.isArray(v)) table[k] = v.filter(x => x !== user.id && x?.userId !== user.id);
    if (!table.members.length) { delete tables[table.id]; continue; }
    if (table.ownerId === user.id) table.ownerId = table.members[0]; // as when they leave it
    if (knows) table.name = renameInText(table.name, user.username, label); // "Max's table"
    unlink(table, user.id);
  }
}

// A room, live or as saved: the names in what's written there, and the seat. The rest of a room
// tells its players apart by their ids in the room, which mean nothing outside it.
function forgetInRoom(room, user, label) {
  if (Array.isArray(room.standings)) room.standings = room.standings.filter(x => x.userId !== user.id); // competitive Mafia's points; other games mean something else by it
  const people = [...room.players, ...(room.spectators || [])];
  const me = people.find(p => p.userId === user.id);
  const others = people.filter(p => p !== me).map(p => p.name);
  // Mafia notes who left, and names the host has changed. In rooms saved before it did, the name
  // tells, unless somebody else here has it
  const formerly = room.formerly || [];
  const mine = [...(me ? [me] : []), ...formerly.filter(p => p.userId === user.id)];
  const ids = new Set(mine.map(p => p.id));
  const theirs = name => name === user.username && !others.includes(name);
  const said = Object.values(room.chat || {}).flat().filter(l => ids.has(l.from) || theirs(l.name));
  if (!mine.length && !said.length && !(room.log || []).some(e => theirs(e.params?.name))) return false;
  const written = [room.log, room.privateLog, room.chat, room.g?.log, room.g?.fairLog];
  const around = [...others, ...formerly.filter(p => p.userId !== user.id).map(p => p.name)];
  for (const name of namesOf(user, [...mine, ...said].map(x => x.name), others)) for (const part of written) rename(part, name, label, around);
  for (const l of said) l.name = label;
  if (room.formerly) room.formerly = formerly.filter(p => p.userId !== user.id);
  // the token is what a browser takes its seat back with
  if (me) Object.assign(me, { name: label, userId: null, token: crypto.randomBytes(16).toString('hex') });
  return true;
}

// The JSON files from before the database are never read again, but they are still there (and in every
// backup): `change` those with one of these words in them.
function changeOldFiles(dataDir, words, change) {
  for (const file of fs.readdirSync(dataDir).filter(f => f.endsWith('.json.migrated'))) {
    const full = path.join(dataDir, file);
    const text = fs.readFileSync(full, 'utf8');
    if (!words.some(w => text.includes(w))) continue;
    const data = JSON.parse(text);
    change(data);
    fs.writeFileSync(`${full}.tmp`, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(`${full}.tmp`, full);
  }
}

// ---------- speech transcripts ----------
// Until December 2026 a Mafia table could have its talk turned into text, with notes an AI made of it.
// The owner had that removed, and what was saved of it goes too: at every start, as an older backup may
// have been restored. Finished games and rooms keep everything else.
const SPEECH = ['transcript', 'roundNotes', 'insights', 'named']; // named: who else the transcript mentions
function dropSpeech(records) {
  let found = false;
  for (const r of records) for (const k of SPEECH) if (k in r) { delete r[k]; found = true; }
  return found;
}

// `rooms`: the store of Mafia's saved rooms (roomStore in src/db.js), before they are opened
function forgetSpeech({ dataDir, archive, rooms }) {
  const saved = rooms.load();
  const inRooms = dropSpeech(saved);
  const inGames = dropSpeech(archive.games);
  if (inRooms) rooms.save(saved);
  if (inGames) archive.write();
  changeOldFiles(dataDir, SPEECH.map(k => `"${k}":`), data => dropSpeech(Array.isArray(data) ? data : data.games || []));
  if (inRooms || inGames) dbFor(dataDir).compact();
}

// ---------- poker debts ----------
// Until December 2026 private poker groups could play for USDT or a stake, and the site noted who owed
// whom. The owner had all of it deleted: the notes, the addresses to pay to and the marks of who could
// sit at such a table. At every start, as with the transcripts, and before poker opens its rooms.
function dropDebts({ users = [], rooms = [] }) {
  let found = false;
  for (const u of users) for (const k of ['usdt', 'usdtAccess']) if (k in u) { delete u[k]; found = true; }
  for (const { g } of rooms) {
    if (!g?.settlement) continue;
    delete g.settlement;
    delete g.usdt;
    g.offWallet = true; // see endGame in src/poker/game.js
    found = true;
  }
  return found;
}

function forgetDebts({ dataDir, users }) {
  const db = dbFor(dataDir);
  const notes = db.sql.prepare("DELETE FROM records WHERE part = 'pledges.pledges'").run().changes > 0;
  for (const file of ['pledges.json', 'pledges.json.migrated']) fs.rmSync(path.join(dataDir, file), { force: true });
  const inUsers = dropDebts({ users: Object.values(users.users) });
  if (inUsers) users.write();
  const saved = roomStore(dataDir, 'poker', 'poker-rooms.json');
  const rooms = saved.load();
  const inRooms = dropDebts({ rooms });
  if (inRooms) saved.save(rooms);
  changeOldFiles(dataDir, ['"usdt":', '"usdtAccess":', '"settlement":'], data => dropDebts(Array.isArray(data) ? { rooms: data } : { users: Object.values(data.users || {}) }));
  if (notes || inUsers || inRooms) db.compact();
}

// ---------- on the running site ----------
const out = (room, p) => !!(p.left || room.g?.seats?.[p.id]?.left); // left the game for good
const running = room => !['lobby', 'ended'].includes(room.phase);

/**
 * `games`: the five games, each { game, rooms: Map, voice, sockets(), saveRooms() }. `kv()`: rate
 * limits and email links (src/kv.js). `live`: the stream pictures (src/live.js).
 */
function createForget({ dataDir, users, tables, archive, blog, games, live, kv }) {
  const seated = userId => games.flatMap(({ game, rooms }) => [...rooms.values()]
    .filter(room => running(room) && room.players.some(p => p.userId === userId && !out(room, p)))
    .map(room => ({ game, code: room.code })));
  const lastAdmin = user => !!user.admin && !Object.values(users.users).some(u => u.admin && u !== user);

  // what the confirmation has to say
  function preview(user) {
    return {
      name: user.username, hasPassword: !!user.hash, discord: !!user.discordId, playing: seated(user.id), lastAdmin: lastAdmin(user),
      tables: Object.values(tables.tables).filter(tb => tb.ownerId === user.id).length,
    };
  }

  // every open page of theirs: signed out, and out of its room. Returns what to tell them: only at
  // the end, as a page says that the account is gone
  function signOut({ rooms, voice, sockets }, user) {
    const news = [];
    const seats = new Set([...rooms.values()].map(r => r.byUser(user.id)?.id).filter(Boolean));
    for (const sock of sockets()) {
      const seat = seats.has(sock.data.playerId); // a seat works without its account too (see "resume")
      if (sock.data.userId !== user.id && !seat) continue;
      if (seat) {
        voice.leave(sock);
        sock.leave(sock.data.roomCode);
        sock.data.playerId = null;
        news.push(() => sock.emit('kicked', { closed: true }));
      }
      if (sock.data.userId !== user.id) continue;
      sock.data.userId = null;
      news.push(() => sock.emit('loggedOut', { deleted: true }));
    }
    return news;
  }

  function leaveRooms({ rooms }, user, label) {
    for (const [code, room] of rooms) {
      const me = room.byUser(user.id);
      if (!forgetInRoom(room, user, label)) continue;
      if (me) {
        // in a running game they have left already, and the game goes on around the empty seat
        if (!running(room) || room.spectator(me.id)) room.leave(me.id);
        const rest = [...room.players, ...room.spectators].filter(p => p !== me && !p.bot);
        if (room.hostId === me.id) room.hostId = (rest.find(p => p.connected && !out(room, p)) || rest.find(p => !out(room, p)))?.id || null;
        if (!rest.length && room.withBots()) { room.dispose(); rooms.delete(code); continue; }
      }
      room.touch();
    }
  }

  // the old files that know the account forget it as well
  function forgetInOldFiles(user, label) {
    changeOldFiles(dataDir, [user.id, JSON.stringify(user.username)], data => {
      if (Array.isArray(data)) for (const room of data) forgetInRoom(room, user, label);
      if (data.users) forgetInUsers(data, user);
      if (data.games) forgetInGames(data.games, user, label);
      if (data.tables) forgetInTables(data.tables, user, label);
    });
  }

  // Who rated whom, from when games had likes: still stored, though the users' store doesn't read it.
  function forgetRatings({ id }) {
    const saved = new Saved(dataDir, 'users', { ratingLog: 'value' });
    const { ratingLog } = saved.load();
    if (ratingLog) saved.save({ ratingLog: ratingLog.filter(r => r.from !== id && r.to !== id) });
  }

  // What's kept for a while: email links and the counters of rate limits that name the account or its
  // address, and a Discord group's room. The links are dead without the account already; this is so
  // nothing of it stays.
  async function forgetLinks({ id, email, username }) {
    const theirs = text => text.includes(id) || (!!email && text.includes(email));
    for (const prefix of ['verify:', 'reset:']) for (const key of await kv().keys(prefix)) if (theirs(await kv().get(key) || '')) await kv().del(key);
    for (const key of await kv().keys('rl:')) if (theirs(key) || key === `rl:forgot:${username.toLowerCase()}`) await kv().del(key);
    // a group in Discord keeps its room, without who picked the game (see src/discord.js)
    for (const key of await kv().keys('discord:room:')) {
      const { by, ...room } = JSON.parse(await kv().get(key)) || {};
      if (by === id) await kv().set(key, JSON.stringify(room), 24 * 60 * 60);
    }
  }

  // Everything is saved at once, the account last: after a crash in the middle it is still there, and
  // deleting it again finishes the job. Up to the links nothing here waits, so no other request can
  // come in between.
  async function forget(user) {
    if (lastAdmin(user)) throw new GameError('err.delete.lastAdmin');
    if (seated(user.id).length) throw new GameError('err.delete.playing');
    const label = labelFor(user, archive.games, games.flatMap(g => [...g.rooms.values()]));
    const news = [];
    for (const g of games) { news.push(...signOut(g, user)); leaveRooms(g, user, label); g.saveRooms(); }
    forgetInGames(archive.games, user, label);
    archive.write();
    forgetInTables(tables.tables, user, label);
    tables.write();
    // articles by an admin; null would mean one that ships with the code (see seedFrom)
    for (const post of Object.values(blog.posts)) if (post.author === user.id) post.author = 'deleted';
    blog.write();
    forgetInOldFiles(user, label);
    forgetRatings(user);
    users.remove(user);
    console.log(`Account deleted: ${user.id}`);
    // a database file keeps what was deleted or replaced until its space is used again
    try { dbFor(dataDir).compact(); } catch (e) { console.error('Compacting the database failed:', e.message); }
    live.close(user.id);
    for (const tell of news) tell();
    await forgetLinks(user).catch(e => console.error('Removing the email links failed:', e.message));
  }

  return { preview, forget };
}

module.exports = { createForget, forgetSpeech, forgetDebts, forgetInUsers, forgetInGames, forgetInTables, forgetInRoom, labelFor, DELETED };
