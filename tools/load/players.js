'use strict';

// One worker owns whole rooms, so it can time both ends of a broadcast on one clock.
const { monitorEventLoopDelay, performance } = require('node:perf_hooks');
const { setTimeout: sleep } = require('node:timers/promises');
const { nextMoves } = require('../../deploy/test-copy/moves');
const { GameSocket } = require('../../deploy/test-copy/socket');

const namespaces = { mafia: '/', spy: '/spyfall', mono: '/monopoly', cit: '/citadels', poker: '/poker' };
const games = Object.keys(namespaces);
const timeout = 5000;
const now = () => performance.now();
let url, board, guestId;
let from = Infinity, until = Infinity;
const counts = { create: 0, join: 0, start: 0, restart: 0, refused: 0, unanswered: 0 };
const samples = [];
const tables = [];

async function api(route, options) {
  const response = await fetch(url + '/api/' + route, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!result.ok) throw new Error(`${route}: ${result.error.key}`);
  return result;
}

async function deadline(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise(resolve => {
      timer = setTimeout(resolve, ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function setup(seat, event, payload) {
  const reply = await deadline(seat.socket.send(event, payload), 15000);
  if (!reply?.ok) throw new Error(`${event}: ${reply?.error.key || 'no answer'}`);
  if (event in counts) counts[event]++;
}

class Room {
  constructor(game) {
    this.game = game;
    this.seats = [];
  }

  async connect(index) {
    const id = ++guestId;
    const { token } = await api('guest', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.${id >> 16}.${id >> 8 & 255}.${id & 255}` },
      body: JSON.stringify({ name: 'Player ' + id }),
    });
    const seat = this.seats[index] = { index };
    seat.socket = new GameSocket(url, namespaces[this.game], token, {
      onEvent: (event, view) => {
        if (event !== 'state') return;
        seat.view = view;
        if (view.phase === 'lobby') return;
        this.times[index].push(now());
        this.plan(seat);
      },
      onClose: () => {
        if (this.seats[index] === seat) throw new Error(`${this.game}: player disconnected`);
      },
    });
    if (!await deadline(seat.socket.ready.then(() => true), 15000)) throw new Error('Socket connection timed out');
    return seat;
  }

  async open() {
    const [host, ...others] = await Promise.all(Array.from({ length: 6 }, (_, i) => this.connect(i)));
    await setup(host, 'create');
    this.code = host.view.code;
    await Promise.all(others.map(s => setup(s, 'join', { code: this.code })));
    if (this.game === 'poker') await setup(host, 'settings', { rebuy: false });
  }

  async start(host = this.seats[0]) {
    this.times = this.seats.map(() => []);
    await setup(host, 'start');
  }

  async restart(host) {
    await setup(host, 'restart');
    if (this.game === 'poker') {
      // Cash-outs can leave even the host unable to pay the next buy-in.
      const { players, settings } = host.view;
      for (const player of players.filter(p => p.chips < settings.startStack)) {
        const seat = this.seats.find(s => s.view.me.id === player.id);
        await setup(seat, 'leave');
        this.seats[seat.index] = null;
        seat.socket.close();
        const replacement = await this.connect(seat.index);
        await setup(replacement, 'join', { code: this.code });
        host = this.seats.find(s => s.view.me.id === replacement.view.hostId);
      }
    }
    await this.start(host);
  }

  choices(seat) {
    const s = seat.view;
    if (s.phase === 'lobby') return [];
    // End the session on a bust so all six seats can play again.
    if (this.game === 'poker' && s.phase === 'playing' && s.game.hand?.stage === 'done'
        && Object.values(s.game.seats).some(p => !p.stack)) {
      return s.hostId === s.me.id ? [['finish']] : [];
    }
    return nextMoves(this.game, s, board);
  }

  plan(seat, alternatives) {
    if (seat.busy || now() >= until || !this.choices(seat).length) return;
    seat.busy = true;
    const view = seat.view;
    setTimeout(async () => {
      if (now() >= until) return;
      const choices = view === seat.view && alternatives?.length ? alternatives : this.choices(seat);
      const [action, ...rest] = choices;
      let refused = false;
      if (action) {
        const [event, payload] = action;
        if (event === 'restart') await this.restart(seat);
        else if (event === 'finish') await setup(seat, event);
        else refused = await this.move(seat, event, payload);
      }
      seat.busy = false;
      this.plan(seat, refused && view === seat.view ? rest : null);
    }, 900 + Math.random() * 1700);
  }

  async move(seat, event, payload) {
    const times = this.times;
    const own = times[seat.index];
    const before = own.length;
    const sent = now();
    const measured = sent >= from && sent < until;
    const sample = { sent, game: this.game };
    if (measured) samples.push(sample);
    const reply = await deadline(seat.socket.send(event, payload), timeout);
    const ms = now() - sent;
    if (reply?.error?.key === 'err.slowDown') throw new Error('err.slowDown: players sent events too fast');
    if (reply?.error?.key === 'disconnected') throw new Error('Player disconnected');
    if (reply?.error?.key === 'err.server') throw new Error(`${this.game}: server error on ${event}`);
    if (!reply || ms >= timeout) {
      if (measured) counts.unanswered++;
      sample.ack = timeout;
    } else if (!reply.ok) {
      if (measured) counts.refused++;
      sample.refused = true;
      return true;
    } else {
      sample.ack = ms;
      if (measured) this.moved = true;
      // The server broadcasts synchronously before the ack. All six sockets see
      // the same broadcasts in order from start, even for simultaneous votes.
      // Match the sender's last broadcast, including peers that beat the ack.
      if (own.length > before) {
        sample.peers = times.filter(t => t !== own);
        sample.sequence = own.length - 1;
      }
    }
    return false;
  }
}

function complete(s) {
  return s.refused || (s.ack !== undefined && (!s.peers || s.peers.every(t => t.length > s.sequence)));
}

// Bound setup concurrency. Waiting for all lobbies before starting play keeps
// early rooms from saturating the server while later guests are still joining.
async function forEachRoom(action) {
  const queue = tables.values();
  async function work() {
    for (const table of queue) await action(table);
  }
  await Promise.all(Array.from({ length: 4 }, work));
  process.send('ready');
}

async function join({ port, offset, workers, rooms }) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
  url = 'http://127.0.0.1:' + port;
  guestId = offset << 16;
  board = await api('mono/board');
  for (let i = offset; i < rooms; i += workers) tables.push(new Room(games[i % games.length]));
  await forEachRoom(room => room.open());
}

async function measure(seconds) {
  const delay = monitorEventLoopDelay({ resolution: 10 });
  delay.enable();
  from = now();
  until = from + seconds * 1000;
  await sleep(seconds * 1000);
  delay.disable();
  const lag = Math.max(0, delay.percentile(95) / 1e6 - 10);
  // Drain sends made just before the cutoff. Never discard a slow last move.
  while (now() < until + timeout && !samples.every(complete)) await sleep(10);
  const ack = Object.fromEntries(games.map(game => [game, []]));
  const state = [];
  for (const s of samples) {
    if (s.refused) continue;
    if (s.ack === undefined) counts.unanswered++;
    ack[s.game].push(s.ack ?? timeout);
    if (s.peers) {
      const last = Math.max(...s.peers.map(t => t[s.sequence] ?? Infinity));
      state.push(Math.min(timeout, last - s.sent));
    } else state.push(timeout);
  }
  counts.idle = tables.filter(t => !t.moved).length;
  process.send({ ack, state, counts, lag });
}

process.on('message', request => {
  if (request === 'start') return forEachRoom(room => room.start());
  if (request.seconds) return measure(request.seconds);
  return join(request);
});
process.on('disconnect', () => process.exit(1));
