'use strict';

// The test copy's bots (deploy/test-copy) against the real server. The person here is a script on
// the same connection: it opens a room, waits for the bots, starts the game and plays its own seat.
const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer } = require('./helpers');
const { Bots } = require('../deploy/test-copy/bots');
const { GameSocket } = require('../deploy/test-copy/socket');
const { nextMoves } = require('../deploy/test-copy/moves');

const NAMESPACES = { mafia: '/', mono: '/monopoly', spy: '/spyfall', cit: '/citadels', poker: '/poker' };
// No page is opened here, so a run in three browsers would play the same games three times.
// The browser runner (node-suite.js) passes the browser's name; on its own, the file always runs.
const repeated = process.env.NODE_BROWSER_SUITE && process.argv[3] !== 'chromium';
const { test, before, after } = repeated ? { test() {}, before() {}, after() {} } : nodeTest;

let server, bots, stateDir, dataDir;
const logs = [];
const newBots = () => new Bots({ url: server.url, dataDir, stateDir, delay: [5, 40], pollMs: 200, awayMs: 1500, maxRooms: 5, log: m => logs.push(m) });

before(async () => {
  server = await startServer();
  dataDir = path.dirname(/Admin invite code is in (.+)/.exec(server.output())[1]);
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bots-'));
  bots = newBots();
  await bots.start();
});
after(async () => { bots?.stop(); await server?.stop(); if (stateDir) fs.rmSync(stateDir, { recursive: true, force: true }); });

async function until(what, check, ms = 60000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const got = await check();
    if (got) return got;
    await new Promise(r => setTimeout(r, 50));
  }
  assert.fail(`waited too long: ${what}\n${logs.join('\n')}`);
}

async function enter(game) {
  const { token } = await bots.api('guest', { body: { name: `Host ${game}` } });
  const p = { refused: [] };
  p.socket = new GameSocket(server.url, NAMESPACES[game], token, { onEvent: (e, data) => { if (e === 'state') p.view = data; }, onClose: () => {} });
  await p.socket.ready;
  p.send = async (event, payload) => { const r = await p.socket.send(event, payload); if (!r.ok) p.refused.push(`${event} ${r.error.key}`); return r; };
  await p.send('create');
  return p;
}

async function open(game, settings = {}, inLobby = () => {}) {
  const p = await enter(game);
  await until(`${game}: the bots join and are ready`, () => p.view?.players.length === 6 && p.view.players.every(x => x.id === p.view.me.id || x.ready));
  assert.equal((await p.send('settings', settings)).ok, true);
  await inLobby(p);
  assert.equal((await p.send('start')).ok, true, p.refused.at(-1));
  // the person's own seat, and the host's button in Spy
  p.play = async done => {
    await until(`${game}: ${done}`, async () => {
      if (done(p.view)) return true;
      if (game === 'spy' && p.view.game.round.stage === 'reveal') { await p.send('next'); return false; }
      for (const [event, payload] of nextMoves(game, p.view, bots.board)) if ((await p.send(event, payload)).ok) break;
      return false;
    }, 90000);
  };
  return p;
}
const ended = v => v.phase === 'ended';

test('one person plays each game with bots', { concurrency: true, timeout: 200000 }, async t => {
  await Promise.all([
    t.test('Mafia to the end, and again from the lobby', async () => {
      const p = await open('mafia');
      await p.play(ended);
      await p.send('restart');
      await until('the bots are ready for another game', () => p.view.phase === 'lobby' && p.view.players.filter(x => x.ready).length === 5);
      // someone who only watches still counts as here
      await p.send('watch', { on: true });
      await new Promise(r => setTimeout(r, 3000));
      assert.ok(bots.tables.has(`mafia:${p.view.code}`), 'the room is still open');
      p.socket.close();
    }),
    t.test('Spy to the end', async () => { const p = await open('spy', { rounds: 2 }); await p.play(ended); p.socket.close(); }),
    t.test('Kingdoms to the end, though the bots lose their connection on the way', async () => {
      const p = await open('cit', { districtsToEnd: 5, turnSeconds: 0, pickSeconds: 0 }); // no clock to move for them
      await p.play(v => v.game.round >= 2);
      for (const seat of bots.tables.get(`cit:${p.view.code}`).seats) seat.socket.close();
      await p.play(ended);
      p.socket.close();
    }),
    t.test('Tycoon for a few rounds', async () => { const p = await open('mono'); await p.play(v => v.game.round >= 4 || ended(v)); p.socket.close(); }),
    t.test('Poker for a few hands, and again with bots that lost their chips', async t => {
      // A guest has 600 chips, enough for all three hands even if they lose two stacks.
      const p = await open('poker', { startStack: 200 });
      t.after(() => p.socket.close());
      await p.play(v => v.game.handN >= 3);
      assert.equal((await p.send('finish')).ok, true, p.refused.at(-1));
      await p.play(ended);
      assert.equal(p.view.game.handN, 3);
      assert.equal((await p.send('restart')).ok, true, p.refused.at(-1));
      await until('back in the lobby', () => p.view.phase === 'lobby');
      assert.equal((await p.send('settings', { startStack: 590 })).ok, true, p.refused.at(-1));
      const enough = x => x.id === p.view.me.id || (x.ready && x.chips >= 590);
      await until('every bot can pay', () => p.view.players.length === 6 && p.view.players.every(enough));
    }),
  ]);
  // everyone has gone: the bots leave and the rooms are closed, also in the middle of a game
  await until('the rooms close', async () => !(await bots.api('admin/live', { token: bots.state.admin })).rooms.length, 15000);
  assert.deepEqual(logs.filter(l => /can't join|failed|Error/.test(l)), []);
});

test('a new room gets its bots though the person left rooms of other games behind', async () => {
  const { maxRooms, awayMs } = bots;
  Object.assign(bots, { maxRooms: 2, awayMs: 600000 });
  const left = [await open('spy'), await open('cit')];
  const third = await enter('poker');
  await until('the third room waits while people are in the other two', () => logs.some(l => /poker:.*has to wait/.test(l)));
  // a person who came back since the last look is in the room, though it was last seen long ago
  const { rooms } = await bots.api('admin/live', { token: bots.state.admin });
  for (const table of bots.tables.values()) table.seenAt = 0;
  assert.equal(await bots.makeSpace('poker:new', rooms), false);
  assert.equal(bots.tables.size, 2);
  third.socket.close();
  await bots.api('admin/endRoom', { token: bots.state.admin, body: { game: 'poker', code: third.view.code } });
  left[0].socket.close();
  const p = await open('poker');
  assert.deepEqual([...bots.tables.keys()].sort(), [`cit:${left[1].view.code}`, `poker:${p.view.code}`], 'the room with a person in it stays');
  await p.play(v => v.game.handN >= 2);
  Object.assign(bots, { maxRooms, awayMs });
  left[1].socket.close();
  p.socket.close();
  await until('the rooms close', async () => !(await bots.api('admin/live', { token: bots.state.admin })).rooms.length, 15000);
});

test('one new room closes only one of the rooms left empty', async () => {
  const { maxRooms, awayMs } = bots;
  Object.assign(bots, { maxRooms: 2, awayMs: 600000 });
  const left = [await enter('spy'), await enter('cit')];
  await until('the bots are in both lobbies', () => left.every(p => p.view?.players.length === 6));
  for (const p of left) p.socket.close();
  await until('the bots see that both are empty', () => [...bots.tables.values()].every(t => Date.now() - t.seenAt > bots.pollMs * 3));
  const p = await enter('poker');
  await until('the bots join the new room', () => p.view?.players.length === 6);
  assert.equal(bots.tables.size, 2, 'the other room is still open');
  Object.assign(bots, { maxRooms, awayMs });
  p.socket.close();
  await until('the rooms close', async () => !(await bots.api('admin/live', { token: bots.state.admin })).rooms.length, 15000);
});

test('after a restart the bots take their seats again, also under another name', async () => {
  const p = await open('cit', { turnSeconds: 0, pickSeconds: 0 }, async p => {
    await p.send('rename', { playerId: p.view.players[1].id, name: 'Vova' });
  });
  await p.play(v => v.game.round >= 2);
  await bots.newPlayer(1); // as when this bot ran out of chips in a poker room meanwhile
  bots.stop();
  bots = newBots();
  await bots.start();
  await p.play(v => v.game.round >= 4 || ended(v));
  p.socket.close();
  await until('the room closes', async () => !(await bots.api('admin/live', { token: bots.state.admin })).rooms.length, 15000);
});

test('bots whose accounts the site has removed are replaced', async () => {
  const lost = { token: 'gone', name: 'Bot gone' };
  Object.assign(bots.state, { players: bots.state.players.map(() => lost), replaced: [{ ...lost, i: 0 }] });
  const p = await open('spy'); // while the bots are running
  p.socket.close();
  bots.stop();
  bots.state.players = bots.state.players.map(() => lost);
  bots.saveState();
  bots = newBots(); // and when they start
  await bots.start();
  assert.ok(bots.state.players.every(x => x.token !== 'gone') && !bots.state.replaced.some(x => x.token === 'gone'));
});

test("the bots can't get into a site that already has accounts", async () => {
  const other = new Bots({ url: server.url, dataDir, stateDir: path.join(stateDir, 'other'), log: () => {} });
  await assert.rejects(other.start(), /ENOENT/);
});
