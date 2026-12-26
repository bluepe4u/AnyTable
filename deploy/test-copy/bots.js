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
const { nextMoves, isBot } = require('./moves');
const { GameSocket } = require('./socket');

const NAMESPACES = { mafia: '/', mono: '/monopoly', spy: '/spyfall', cit: '/citadels', poker: '/poker' };
const NAMES = ['Bot Anna', 'Bot Boris', 'Bot Clara', 'Bot Dima', 'Bot Emma', 'Bot Felix', 'Bot Greta', 'Bot Hugo', 'Bot Irma', 'Bot Jonas', 'Bot Kira'];
const RETRY_MS = 4000; // after a move the server refused
const CHIPS_FOR_A_GAME = 500; // poker's usual buy-in

class Bots {
  constructor({ url, dataDir, stateDir, count = 5, maxRooms = 3, delay = [900, 2600], awayMs = 10 * 60 * 1000, pollMs = 1500, log = console.log }) {
    Object.assign(this, { url, dataDir, count: Math.min(count, NAMES.length), maxRooms, delay, awayMs, pollMs, log });
    this.stateFile = path.join(stateDir, 'bots.json');
    this.tables = new Map(); // "game:code" -> { seats: Map(username -> seat), seenAt }
    this.state = { admin: null, players: [] }; // login tokens, for this copy only
    try { this.state = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }

  async api(route, { token, body } = {}) {
    const res = await fetch(`${this.url}/api/${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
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
    for (let i = 0; i < this.count; i++) if (!this.state.players[i]) await this.newPlayer(i);
  }

  async newPlayer(i) {
    const { token, user } = await this.api('guest', { body: { name: NAMES[i] } });
    this.state.players[i] = { token, name: user.username };
    this.saveState();
  }

  async start() {
    await this.signIn();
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
    for (const table of this.tables.values()) for (const seat of table.seats.values()) this.drop(seat);
    this.tables.clear();
  }

  // which rooms need bots, and which ones no person is in any more
  async look() {
    const { rooms } = await this.api('admin/live', { token: this.state.admin });
    const open = new Set(rooms.map(r => `${r.game}:${r.code}`));
    for (const [key, table] of this.tables) {
      if (open.has(key)) continue;
      for (const seat of table.seats.values()) this.drop(seat);
      this.tables.delete(key);
    }
    for (const room of rooms) {
      const key = `${room.game}:${room.code}`;
      const person = room.players.some(p => p.connected && !isBot(p.name));
      let table = this.tables.get(key);
      if (!table) {
        // a new room, or one from before the bots were restarted: their seats are still there
        const back = room.players.some(p => isBot(p.name));
        if (!back && (!person || room.phase !== 'lobby' || this.tables.size >= this.maxRooms)) continue;
        table = { seats: new Map(), seenAt: Date.now() };
        this.tables.set(key, table);
        await this.fill(room, table, back);
      }
      // the room list only counts the people who are watching; a bot's own view names them
      const watching = [...table.seats.values()].some(seat => seat.view?.spectators.some(p => p.connected && !isBot(p.name)));
      if (person || watching) table.seenAt = Date.now();
      else if (Date.now() - table.seenAt > this.awayMs) {
        this.log(`${key}: nobody is here any more, closing the room`);
        for (const seat of table.seats.values()) this.drop(seat);
        this.tables.delete(key);
        await this.api('admin/endRoom', { token: this.state.admin, body: { game: room.game, code: room.code } });
      }
    }
  }

  async fill(room, table, back) {
    if (!back) this.log(`${room.game}:${room.code}: joining`);
    for (let i = 0; i < this.count; i++) {
      if (!back && room.game === 'poker') {
        const { user } = await this.api('me', { token: this.state.players[i].token });
        if (user.chips < CHIPS_FOR_A_GAME) await this.newPlayer(i);
      }
      const player = this.state.players[i];
      // a bot the person removed before a restart stays out
      if (back && !room.players.some(p => p.name === player.name)) continue;
      const seat = { game: room.game, code: room.code, player };
      table.seats.set(player.name, seat);
      this.connect(seat);
    }
  }

  drop(seat) {
    seat.gone = true;
    clearTimeout(seat.timer);
    seat.socket?.close();
  }

  connect(seat) {
    seat.view = null;
    const socket = seat.socket = new GameSocket(this.url, NAMESPACES[seat.game], seat.player.token, {
      onEvent: (event, data) => {
        if (event === 'state') { seat.view = data; this.plan(seat); }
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
    const moves = nextMoves(seat.game, seat.view, this.board);
    if (!moves.length) return;
    wait ??= moves.wait;
    const [min, max] = this.delay;
    seat.timer = setTimeout(() => { seat.timer = null; this.act(seat).catch(e => this.log(`${seat.game}:${seat.code}: ${e.stack}`)); }, wait ?? min + Math.random() * (max - min));
  }

  async act(seat) {
    seat.busy = true;
    let refused = null;
    try {
      for (const [event, payload] of nextMoves(seat.game, seat.view, this.board)) {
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
