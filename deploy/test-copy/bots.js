'use strict';

// Test bots for the private test copy of the site (see README.md here). They fill every room a
// person opens there and play until the person has been gone for a while; then they close the room.
// They need that copy's admin account to see its rooms, so they only work on a server of its own:
// never point them at the live site.
//
//   TEST_URL=http://127.0.0.1:3100 DATA_DIR=<the test copy's data> STATE_DIR=<bots' own> node bots.js

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { nextMoves } = require('./moves');
const { GameSocket } = require('./socket');

const NAMESPACES = { mafia: '/', mono: '/monopoly', spy: '/spyfall', cit: '/citadels', poker: '/poker' };
const NAMES = ['Bot Anna', 'Bot Boris', 'Bot Clara', 'Bot Dima', 'Bot Emma', 'Bot Felix', 'Bot Greta', 'Bot Hugo', 'Bot Irma', 'Bot Jonas', 'Bot Kira'];
const RETRY_MS = 4000; // after a move the server refused
const NEW_GUEST_CHIPS = 600; // what the site gives a guest on the first day

class Bots {
  constructor({ url, dataDir, stateDir, count = 5, maxRooms = 5, delay = [900, 2600], awayMs = 10 * 60 * 1000, pollMs = 1500, log = console.log }) {
    Object.assign(this, { url, dataDir, count: Math.min(count, NAMES.length), maxRooms, delay, awayMs, pollMs, log });
    this.stateFile = path.join(stateDir, 'bots.json');
    this.tables = new Map(); // "game:code" -> { seats: Set, seenAt }
    this.state = { admin: null, players: [], ids: [] }; // login tokens, for this copy only; ids: every bot account so far
    try { this.state = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }

  // The copy lets each address make 20 guests an hour. New bots come from made-up local addresses, as
  // players would from their own; the server takes this only from its own machine.
  async api(route, { token, body } = {}) {
    const res = await fetch(`${this.url}/api/${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(route === 'guest' ? { 'x-forwarded-for': `10.${crypto.randomBytes(3).join('.')}` } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const out = await res.json();
    if (!out.ok) throw Object.assign(new Error(`${route}: ${out.error?.key}`), { key: out.error?.key });
    return out;
  }

  saveState() {
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
    fs.writeFileSync(this.stateFile, JSON.stringify(this.state), { mode: 0o600 });
  }

  // The first account of a new site is its admin, made with the code the server left in its data
  // folder. A site that already has accounts gives no code, so the bots can't get into it.
  async signIn() {
    if (!this.state.admin) {
      const invite = fs.readFileSync(path.join(this.dataDir, 'admin-invite.txt'), 'utf8').trim();
      const { token } = await this.api('register', { body: { username: 'Test admin', password: crypto.randomBytes(18).toString('base64url'), invite } });
      this.state.admin = token;
      this.saveState();
    }
    this.board = await this.api('mono/board');
    await this.checkPlayers();
  }

  // an answer for one account, or null when the site has removed it: guests go after a quiet month
  async ask(route, player) {
    try { return await this.api(route, { token: player.token }); } catch (e) {
      if (e.key === 'err.loginRequired') return null;
      throw e;
    }
  }

  async checkPlayers() {
    for (let i = 0; i < this.count; i++) {
      const player = this.state.players[i];
      const found = player && await this.ask('me', player);
      if (found) this.remember(found.user.id);
      else await this.newPlayer(i);
    }
  }

  async newPlayer(i) {
    const { token, user } = await this.api('guest', { body: { name: NAMES[i] } });
    // the account it replaces may still be playing in another room
    if (this.state.players[i]) (this.state.replaced ||= []).push({ ...this.state.players[i], i });
    this.state.players[i] = { token, name: user.username };
    this.remember(user.id);
  }

  // by account, as the person may give a bot another name in the lobby
  remember(id) {
    this.state.ids = [...new Set([...(this.state.ids || []), id])];
    this.saveState();
  }

  // `bot`: the site's own bots (src/bots), which the person added
  isBot(p) { return p.bot || this.state.ids.includes(p.userId); }

  async start() {
    await this.signIn();
    await this.findEarlier();
    this.log(`${this.count} bots are waiting for a room on ${this.url}`);
    const tick = async () => {
      try { await this.look(); } catch (e) { this.log(`looking for rooms failed: ${e.message}`); }
      if (!this.stopped) this.timer = setTimeout(tick, this.pollMs);
    };
    await tick();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    for (const [key, table] of this.tables) this.forget(key, table);
  }

  // is a person at this table, playing or watching?
  attended(room, table) {
    const view = [...table.seats].find(seat => seat.view)?.view;
    if (view) return [...view.players, ...view.spectators].some(p => p.connected && !this.isBot(p));
    return room.players.some(p => p.connected); // no bot is in the room to look
  }

  // which rooms need bots, and which ones no person is in any more
  async look() {
    const { rooms } = await this.api('admin/live', { token: this.state.admin });
    const open = new Set(rooms.map(r => `${r.game}:${r.code}`));
    this.closed = new Set(); // rooms closed during this look are still in `rooms`
    for (const [key, table] of this.tables) if (!open.has(key)) this.forget(key, table);
    for (const room of rooms) {
      const key = `${room.game}:${room.code}`;
      if (this.closed.has(key)) continue;
      let table = this.tables.get(key);
      if (!table) {
        // a room from before the bots were restarted: they take their seats again
        const back = this.earlier.get(key);
        const wanted = room.phase === 'lobby' && room.players.some(p => p.connected);
        if (!back && !(wanted && await this.makeSpace(key, rooms))) continue;
        if (!back) {
          await this.checkPlayers();
          this.log(`${key}: joining`);
        }
        table = { seats: new Set(), seenAt: Date.now() };
        this.tables.set(key, table);
        this.earlier.delete(key);
        for (const [i, player] of back || this.state.players.entries()) this.seat(table, room, i, player);
      }
      if (this.attended(room, table)) table.seenAt = Date.now();
      else if (Date.now() - table.seenAt > this.awayMs) {
        await this.close(key, table);
        continue;
      }
      if (room.game === 'poker') for (const seat of [...table.seats]) {
        if (seat.refillAt > Date.now()) continue;
        try { await this.refill(table, room, seat); } catch (e) {
          seat.refillAt = Date.now() + 60000;
          this.log(`${key}: ${seat.player.name} is out of chips and could not be replaced: ${e.message}`);
        }
      }
    }
  }

  // Someone who tries one game after another leaves rooms behind that still wait for them. When the
  // bots have no room to spare, the one that has been empty longest closes for the new one.
  async makeSpace(key, rooms) {
    if (this.tables.size < this.maxRooms) return true;
    // someone may have come back since the last look, which seenAt doesn't show yet
    const isEmpty = ([k, table]) => Date.now() - table.seenAt > this.pollMs * 3
      && !this.attended(rooms.find(r => `${r.game}:${r.code}` === k), table);
    const empty = [...this.tables].filter(isEmpty).sort((a, b) => a[1].seenAt - b[1].seenAt)[0];
    if (empty) await this.close(...empty);
    else if (this.waiting !== key) this.log(`${key}: has to wait, there are people in all ${this.maxRooms} rooms the bots play in`);
    this.waiting = empty ? null : key;
    return !!empty;
  }

  async close(key, table) {
    this.log(`${key}: nobody is here any more, closing the room`);
    this.forget(key, table);
    this.closed.add(key);
    const [game, code] = key.split(':');
    await this.api('admin/endRoom', { token: this.state.admin, body: { game, code } });
  }

  // rooms the bots already sit in: key -> [[bot number, account], ...]
  async findEarlier() {
    this.earlier = new Map();
    const find = async (i, player) => {
      const { rooms } = await this.ask('active', player) || { rooms: [] };
      for (const r of rooms) {
        const key = `${r.game}:${r.code}`;
        this.earlier.set(key, [...(this.earlier.get(key) || []), [i, player]]);
      }
      return rooms.length;
    };
    for (const [i, player] of this.state.players.entries()) await find(i, player);
    const playing = [];
    for (const old of this.state.replaced || []) if (await find(old.i, old)) playing.push(old);
    this.state.replaced = playing;
    this.saveState();
  }

  seat(table, room, i, player = this.state.players[i]) {
    const seat = { game: room.game, code: room.code, i, player };
    table.seats.add(seat);
    this.connect(seat);
  }

  // a poker bot that can't pay the buy-in any more gives its place to a new guest
  async refill(table, room, seat) {
    const view = seat.view;
    if (seat.gone || view?.phase !== 'lobby') return;
    const me = view.players.find(p => p.id === view.me?.id);
    if (!me || me.chips >= Math.min(view.settings.startStack, NEW_GUEST_CHIPS)) return;
    if (this.state.players[seat.i] === seat.player) await this.newPlayer(seat.i);
    await seat.socket.send('leave');
    this.drop(seat);
    table.seats.delete(seat);
    this.seat(table, room, seat.i);
  }

  forget(key, table) {
    for (const seat of table.seats) this.drop(seat);
    this.tables.delete(key);
  }

  drop(seat) {
    seat.gone = true;
    seat.view = null;
    clearTimeout(seat.timer);
    seat.socket?.close();
  }

  connect(seat) {
    seat.view = null;
    const socket = seat.socket = new GameSocket(this.url, NAMESPACES[seat.game], seat.player.token, {
      onEvent: (event, data) => {
        if (event === 'state' && !seat.gone) { seat.view = data; this.plan(seat); }
        if (event === 'kicked') this.drop(seat); // removed by the person, who may want fewer players
      },
      onClose: () => {
        clearTimeout(seat.timer);
        seat.timer = null;
        if (!seat.gone) seat.timer = setTimeout(() => { seat.timer = null; this.connect(seat); }, 2000); // the server restarted
      },
    });
    socket.ready.then(() => socket.send('join', { code: seat.code })).then(r => {
      if (!r.ok && r.error.key !== 'disconnected') { this.log(`${seat.game}:${seat.code}: ${seat.player.name} can't join: ${r.error.key}`); this.drop(seat); }
    }, () => {});
  }

  // one move at a time, after a pause so a person can follow what happens
  plan(seat, wait) {
    if (seat.timer || seat.busy || seat.gone || !seat.view) return;
    const moves = nextMoves(seat.game, seat.view, this.board, p => this.isBot(p));
    if (!moves.length) return;
    wait ??= moves.wait;
    const [min, max] = this.delay;
    seat.timer = setTimeout(() => { seat.timer = null; this.act(seat).catch(e => this.log(`${seat.game}:${seat.code}: ${e.stack}`)); }, wait ?? min + Math.random() * (max - min));
  }

  async act(seat) {
    seat.busy = true;
    let refused = null;
    try {
      for (const [event, payload] of nextMoves(seat.game, seat.view, this.board, p => this.isBot(p))) {
        const r = await seat.socket.send(event, payload);
        refused = r.ok ? null : r.error.key;
        if (r.ok || refused === 'disconnected' || refused === 'err.slowDown') break;
      }
    } finally { seat.busy = false; }
    this.plan(seat, refused ? RETRY_MS : undefined);
  }
}

module.exports = { Bots };

if (require.main === module) {
  const { TEST_URL, DATA_DIR, STATE_DIR, BOTS } = process.env;
  if (!TEST_URL || !DATA_DIR || !STATE_DIR) { console.error('Set TEST_URL, DATA_DIR and STATE_DIR (see README.md).'); process.exit(1); }
  const bots = new Bots({ url: TEST_URL, dataDir: DATA_DIR, stateDir: STATE_DIR, count: Number(BOTS) || 5 });
  bots.start().catch(e => { console.error(e.message); process.exit(1); });
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { bots.stop(); process.exit(0); });
}
