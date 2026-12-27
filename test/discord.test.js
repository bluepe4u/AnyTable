'use strict';

// Discord itself is never asked here: `discordSays` stands in for its two answers, so these tests
// cover our side only (who gets which account, what may frame the site, the shared room).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const { tempStore } = require('./temp-store');
const { UserStore } = require('../src/users');
const { MemoryKv } = require('../src/kv');
const { GameError } = require('../src/game');
const { createDiscord, cleanName } = require('../src/discord');

const ID = '123456789012345678';
const env = { DISCORD_CLIENT_ID: ID, DISCORD_CLIENT_SECRET: 'shh' };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

// a code "code-<id>-<name>" belongs to that Discord account; every request is kept in `asked`
// (`pictures`: the avatar an account has there, by id)
function discordSays(asked = [], pictures = {}) {
  return async (url, options) => {
    asked.push({ url, options });
    if (url.endsWith('/oauth2/token')) {
      const code = options.body.get('code');
      return code.startsWith('code-') ? json(200, { access_token: `at.${code}` }) : json(400, { error: 'invalid_grant' });
    }
    if (url.startsWith('https://cdn.discordapp.com/')) return { ok: true, status: 200, arrayBuffer: async () => PNG };
    const [, id, name] = options.headers.Authorization.split('-');
    return json(200, { id, username: 'someone', global_name: name, avatar: pictures[id] ?? null });
  };
}

async function site(t, { fetch = discordSays(), env: e = env } = {}) {
  const app = express();
  const server = http.createServer(app);
  t.after(() => new Promise(done => server.close(done)));
  const { dir, open } = tempStore(t, 'discord-');
  const pagesDir = path.join(dir, 'dist');
  for (const p of ['mafia', 'poker']) {
    fs.mkdirSync(path.join(pagesDir, p), { recursive: true });
    fs.writeFileSync(path.join(pagesDir, p, 'index.html'), `<head></head><body>${p}</body>`);
  }
  const users = open(UserStore);
  const kv = new MemoryKv();
  const rooms = new Map(), refreshed = [];
  const discord = createDiscord({ users, kv: () => kv, pagesDir, env: e, fetch });
  app.use((_req, res, next) => {
    res.set({ 'Content-Security-Policy': "default-src 'self'; connect-src 'self' wss://x; frame-ancestors 'none'; base-uri 'none'", 'X-Frame-Options': 'DENY' });
    next();
  });
  app.use(discord.pages);
  app.use(express.static(pagesDir));
  app.use(express.json());
  const bearer = req => (req.get('authorization') || '').replace(/^Bearer /, '');
  discord.routes({
    app, bearer,
    api: fn => async (req, res) => {
      try { res.json({ ok: true, ...(await fn(req)) }); } catch (err) {
        if (!(err instanceof GameError)) throw err;
        res.status(400).json({ ok: false, error: err.key });
      }
    },
    currentUser: req => { const u = users.byToken(bearer(req)); if (!u) throw new GameError('err.loginRequired'); return u; },
    throttle: async () => {},
    refreshUser: id => refreshed.push(id),
    gameInfo: (game, code) => rooms.get(`${game}:${code}`) || null,
    hasSeat: (game, code, userId) => !!rooms.get(`${game}:${code}`)?.seats?.includes(userId),
    createRoom: (game, rules) => { const code = `R${rooms.size}`; rooms.set(`${game}:${code}`, { phase: 'lobby', players: [], rules }); return code; },
  });
  discord.listen(server);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const get = p => globalThis.fetch(url + p, { redirect: 'manual' });
  const call = async (p, token, body) => (await globalThis.fetch(`${url}/discord/api/discord/${p}`, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  })).json();
  return { users, rooms, refreshed, kv, get, call, started: discord.started };
}

test('without its keys Discord is off, and the site answers as before', async t => {
  for (const e of [{}, { DISCORD_CLIENT_ID: ID }, { DISCORD_CLIENT_ID: 'x', DISCORD_CLIENT_SECRET: 'shh' }]) {
    const { get } = await site(t, { env: e });
    assert.strictEqual((await get('/discord/')).status, 404);
    assert.strictEqual((await get('/mafia/')).headers.get('x-frame-options'), 'DENY');
  }
});

test('only what comes through /discord may be framed, and only by Discord', async t => {
  const { get } = await site(t);
  const web = await get('/mafia/');
  assert.strictEqual(web.headers.get('x-frame-options'), 'DENY');
  assert.match(web.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.doesNotMatch(await web.text(), /discord/);

  const page = await get('/discord/mafia/?room=ABCD');
  assert.strictEqual(page.headers.get('x-frame-options'), null);
  const csp = page.headers.get('content-security-policy');
  const ancestors = /frame-ancestors ([^;]*)/.exec(csp)[1].split(' ');
  assert.ok(ancestors.includes('https://discord.com') && ancestors.includes(`https://${ID}.discordsays.com`));
  assert.ok(!ancestors.some(a => a.includes('*')), 'no other Activity can frame it');
  assert.match(csp, /default-src 'self';/);
  assert.match(csp, /base-uri 'none'/);
  assert.match(await page.text(), /<script src="\/discord\.js"><\/script><\/head><body>mafia/);

  for (const p of ['/discord', '/discord/', '/discord?instance_id=i-1']) {
    const shell = await get(p);
    assert.strictEqual(shell.status, 200);
    assert.match(await shell.text(), new RegExp(`data-discord="${ID}"`));
  }
  assert.strictEqual((await get('/discord/poker/')).headers.get('location'), '/', 'no poker in Discord');
  assert.strictEqual((await get('/discordant/')).status, 404);
});

test('a Discord account gets one account here, whatever it is called later', async t => {
  const asked = [];
  const { users, call } = await site(t, { fetch: discordSays(asked) });
  users.createGuest('Dana');
  const first = await call('login', null, { code: 'code-111111111111111111-Dana' });
  assert.strictEqual(first.user.username, 'Dana 2');
  assert.strictEqual(first.user.guest, false, 'kept, unlike a guest');
  assert.ok(first.user.chips > 0);
  assert.ok(!JSON.stringify(first.user).includes('111111111111111111'), 'the Discord id stays on the server');
  assert.strictEqual(asked[0].options.body.get('client_secret'), 'shh');
  assert.ok(!JSON.stringify(first).includes('shh'));

  const again = await call('login', first.token, { code: 'code-111111111111111111-Renamed' });
  assert.strictEqual(again.user.id, first.user.id);
  assert.strictEqual(again.token, first.token, 'the same browser keeps its login');
  const phone = await call('login', null, { code: 'code-111111111111111111-Dana' });
  assert.strictEqual(phone.user.id, first.user.id);
  assert.notStrictEqual(phone.token, first.token);
  // someone else on the same computer
  const other = await call('login', first.token, { code: 'code-222222222222222222-Eve' });
  assert.notStrictEqual(other.user.id, first.user.id);
  assert.notStrictEqual(other.token, first.token);
  assert.throws(() => users.login('Dana 2', ''), /err\.badLogin/, 'no password opens it');
});

test('after deleting their account the same Discord player starts afresh', async t => {
  const { users, call } = await site(t);
  const first = await call('login', null, { code: 'code-444444444444444444-Anna' });
  users.users[first.user.id].chips = 5;
  users.remove(users.users[first.user.id]);
  assert.strictEqual(users.byToken(first.token), null);
  const again = await call('login', null, { code: 'code-444444444444444444-Anna' });
  assert.notStrictEqual(again.user.id, first.user.id);
  assert.strictEqual(again.user.username, 'Anna', 'the name was free again');
  assert.notStrictEqual(users.users[again.user.id].chips, 5);
  assert.deepStrictEqual(Object.values(users.users).map(u => u.discordId), ['444444444444444444']);
});

test('no account without a yes from Discord', async t => {
  const asked = [];
  const { users, call } = await site(t, { fetch: discordSays(asked) });
  assert.strictEqual((await call('login', null, { code: 'made-up-code' })).error, 'err.discordLogin');
  for (const code of [undefined, '', 'a b', { a: 1 }, 'x'.repeat(600)]) assert.strictEqual((await call('login', null, { code })).error, 'err.discordLogin');
  assert.strictEqual(asked.length, 1, 'nonsense is not passed on');
  t.mock.method(console, 'error', () => {});
  const down = await site(t, { fetch: async () => { throw new Error('no network'); } });
  assert.strictEqual((await down.call('login', null, { code: 'code-111111111111111111-Dana' })).error, 'err.discordDown');
  const refused = await site(t, { fetch: async () => json(401, { error: 'invalid_client' }) });
  assert.strictEqual((await refused.call('login', null, { code: 'code-111111111111111111-Dana' })).error, 'err.discordDown');
  assert.deepStrictEqual([users, down.users, refused.users].map(u => Object.keys(u.users).length), [0, 0, 0]);
});

test("a player's Discord picture becomes theirs here, unless they chose another", async t => {
  const asked = [], pictures = { '111111111111111111': 'a'.repeat(32) };
  const { users, refreshed, call } = await site(t, { fetch: discordSays(asked, pictures) });
  const fetched = () => asked.filter(a => a.url.startsWith('https://cdn.discordapp.com/')).map(a => a.url);
  const login = async () => { const r = await call('login', null, { code: 'code-111111111111111111-Dana' }); await new Promise(done => setTimeout(done, 50)); return users.users[r.user.id]; };
  const dana = await login();
  assert.deepStrictEqual(fetched(), [`https://cdn.discordapp.com/avatars/111111111111111111/${'a'.repeat(32)}.webp?size=256`]);
  assert.deepStrictEqual(fs.readFileSync(path.join(users.avatarDir, dana.avatar)), PNG);
  assert.deepStrictEqual(refreshed, [dana.id], 'the tables they sit at show it');
  const first = dana.avatar;
  await login();
  assert.strictEqual(fetched().length, 1, 'the same picture is not fetched again');
  pictures['111111111111111111'] = 'b'.repeat(32);
  await login();
  assert.notStrictEqual(dana.avatar, first);
  await new Promise(done => setTimeout(done, 50));
  assert.deepStrictEqual(fs.readdirSync(users.avatarDir), [dana.avatar], 'no old copy stays');
  pictures['111111111111111111'] = null; // taken off in Discord
  await login();
  await new Promise(done => setTimeout(done, 50));
  assert.deepStrictEqual([dana.avatar, fs.readdirSync(users.avatarDir)], [null, []]);
  users.setAvatar(dana, PNG); // uploaded here
  const own = dana.avatar;
  pictures['111111111111111111'] = 'c'.repeat(32);
  await login();
  assert.strictEqual(dana.avatar, own);
  assert.strictEqual(fetched().length, 2);
  // nothing but Discord's own kind of name goes into the address
  await call('login', null, { code: 'code-222222222222222222-Eve' });
  pictures['222222222222222222'] = '../../x';
  await call('login', null, { code: 'code-222222222222222222-Eve' });
  assert.strictEqual(fetched().length, 2);
});

test('the start is written to the log as times only', async t => {
  const lines = [];
  t.mock.method(console, 'log', l => lines.push(l));
  const { get, call } = await site(t);
  const launch = (BigInt(Date.now() - 5000 - 1420070400000) << 22n).toString();
  await get(`/discord/?instance_id=i-${launch}-gc-1-2`);
  await get('/discord/?instance_id=i-1');
  assert.strictEqual(lines.length, 1);
  assert.match(lines[0], /^Discord: opened 5\d{3} ms after/);
  await call('timing', null, { end: 'picker', device: 'desktop', marks: { ready: 300, script: 120, login: 'x', name: 5, seat: -1 } });
  assert.strictEqual(lines[1], 'Discord start (desktop, ms): script 120, ready 300; ended at picker');
  assert.strictEqual((await call('timing', null, { end: 'x\ny', marks: null })).ok, false);
  assert.strictEqual(lines.length, 2);
  // and whether Discord takes the status for the player's profile
  await call('timing', null, { status: 'refused', code: 5000, device: 'mobile' });
  await call('timing', null, { status: 'on', code: 'x\ny' });
  assert.deepStrictEqual(lines.slice(2), ['Discord status (mobile): refused 5000', 'Discord status (desktop): on']);
  assert.strictEqual((await call('timing', null, { status: 'x\ny' })).ok, false);
  assert.strictEqual(lines.length, 4);
});

test('names: ours are letters and digits, up to 20 with a number added', () => {
  assert.strictEqual(cleanName('🔥 Дана 🔥', 'dana'), 'Дана');
  assert.strictEqual(cleanName('𝓓𝓪𝓷𝓪', 'dana'), 'Dana');
  assert.strictEqual(cleanName('🔥🔥', 'dana.b'), 'dana.b');
  assert.strictEqual(cleanName('<b>x</b>', 'dana'), 'bxb');
  assert.strictEqual(cleanName(null, '🔥'), 'Player');
  assert.ok(cleanName('a'.repeat(32)).length <= 17);
});

test('an Activity shares one room, also when two people pick at once', async t => {
  const { users, rooms, kv, call } = await site(t);
  const { token } = await call('login', null, { code: 'code-111111111111111111-Dana' });
  const { token: eve } = await call('login', null, { code: 'code-222222222222222222-Eve' });
  const instance = 'i-1234-gc-5678-9012';
  assert.strictEqual((await call(`room?instance=${instance}`)).error, 'err.loginRequired');
  assert.strictEqual((await call(`room?instance=${instance}`, token)).room, null);
  assert.strictEqual((await call('room', token, { instance, game: 'poker' })).error, 'err.invalidTarget');
  assert.strictEqual((await call('room', token, { instance, game: 'constructor' })).error, 'err.invalidTarget');
  assert.strictEqual((await call('room', token, { instance: '../x', game: 'mafia' })).error, 'err.invalidTarget');

  const [a, b] = await Promise.all([call('room', token, { instance, game: 'mafia' }), call('room', eve, { instance, game: 'spy' })]);
  assert.strictEqual(a.room.code, b.room.code);
  assert.strictEqual(rooms.size, 1);
  assert.ok(![...kv.map.keys()].some(k => /5678|9012/.test(k) && !/^discord:(room|rules):[0-9a-f]{64}$/.test(k)), "the server's and the channel's numbers are not kept");
  assert.strictEqual((await call(`room?instance=${instance}`, eve)).room.code, a.room.code);
  assert.strictEqual((await call('login', null, { code: 'code-222222222222222222-Eve', instance })).room.code, a.room.code, 'the sign-in already tells');
  assert.deepStrictEqual(await Promise.all([token, eve].map(async who => (await call(`room?instance=${instance}`, who)).room.wait)), [false, true], 'whoever picked the game sits down first and is the host');
  assert.strictEqual((await call('room?instance=i-another', eve)).room, null);

  // the status on a player's Discord profile is made from this answer, so it holds what the whole table
  // sees, the same for both: anything new here must not be a secret
  rooms.set(`${a.room.game}:${a.room.code}`, {
    phase: 'night', round: 2, startedAt: 1767225600000, max: 12, secret: 'x',
    players: [{ name: 'Dana', connected: true, role: 'mafia' }, { name: 'Eve', connected: false }, { name: 'Bot Anna', connected: true, bot: true }, { name: 'Gone', connected: false, left: true }],
  });
  const answers = await Promise.all([token, eve].map(async who => { const { join, wait, ...shared } = (await call(`room?instance=${instance}`, who)).room; return shared; }));
  assert.deepStrictEqual(answers[0], { game: a.room.game, code: a.room.code, path: a.room.path, phase: 'night', players: ['Dana'], kept: false, seats: 2, taken: 3, max: 12, round: 2, startedAt: 1767225600000 });
  assert.deepStrictEqual(answers[1], answers[0]);
  rooms.set(`${a.room.game}:${a.room.code}`, { phase: 'lobby', players: [] });

  // a game that's on can't be taken from under its players; one they all left can
  const live = rooms.get(`${a.room.game}:${a.room.code}`);
  live.phase = 'night';
  live.players = [{ name: 'Dana', connected: true }, { name: 'Eve', connected: false }];
  assert.deepStrictEqual((await call(`room?instance=${instance}`, eve)).room.players, ['Dana']);
  assert.strictEqual((await call(`room?instance=${instance}`, eve)).room.seats, 2, 'Eve still has her seat');
  const pick = { instance, game: 'mono', was: a.room.code };
  assert.strictEqual((await call('room', eve, pick)).error, 'err.tableBusy');
  live.players[0].connected = false;
  live.players.push({ name: 'Bot Anna', connected: true, bot: true }); // bots don't hold a table
  const seen = async who => (await call(`room?instance=${instance}`, who)).room;
  assert.strictEqual((await seen(eve)).seats, 2, 'bots are not counted');
  live.players[1].left = true;
  assert.strictEqual((await seen(eve)).seats, 1, 'nor who left for good');
  assert.deepStrictEqual([(await seen(eve)).players, (await seen(eve)).join], [[], false], 'a game nobody is in is not opened by itself');
  live.seats = [Object.values(users.users).find(u => u.username === 'Dana').id];
  assert.strictEqual((await seen(token)).join, true, 'but Dana, back after a reload, goes to her seat');
  assert.strictEqual((await seen(eve)).join, false);
  const next = (await call('room', eve, pick)).room;
  assert.strictEqual(next.path, '/tycoon/');
  // Dana still had the old room on screen
  assert.strictEqual((await call('room', token, { instance, game: 'cit', was: a.room.code })).room.code, next.code);
  rooms.clear();
  assert.strictEqual((await call(`room?instance=${instance}`, token)).room, null, 'a room that is gone is forgotten');
});

test("a channel gets its house rules back in its next Activity, another channel doesn't", async t => {
  const { rooms, kv, call, started } = await site(t);
  const { token } = await call('login', null, { code: 'code-111111111111111111-Dana' });
  const pick = async (instance, game, was) => (await call('room', token, { instance, game, was })).room;
  const rules = room => rooms.get(`${room.game}:${room.code}`).rules;
  const first = await pick('i-1-gc-5678-9012', 'mono');
  assert.deepStrictEqual([first.kept, rules(first)], [false, undefined]);
  await started('mono', { code: first.code, settings: { startCash: 2000 } });
  await started('mono', { code: 'WEB1', settings: { startCash: 1 } }); // a room of the website
  // a new Activity in the same channel, and another game there
  const again = await pick('i-2-gc-5678-9012', 'mono');
  assert.deepStrictEqual([again.kept, rules(again)], [true, { startCash: 2000 }]);
  const other = await pick('i-2-gc-5678-9012', 'spy', again.code);
  assert.deepStrictEqual([other.kept, rules(other)], [false, undefined]);
  await started('spy', { code: other.code, settings: { rounds: 3 } });
  assert.deepStrictEqual(rules(await pick('i-3-gc-5678-9012', 'mono')), { startCash: 2000 }, 'each game keeps its own');
  assert.strictEqual((await pick('i-4-gc-5678-9013', 'mono')).kept, false);
  assert.strictEqual((await pick('i-odd-instance', 'mono')).kept, false);
  assert.ok(![...kv.map].some(e => /gc-|"?5678-9012/.test(JSON.stringify(e))), "the channel's number is not kept");
});

test('an Activity that was open before its id was hashed keeps its table', async t => {
  const { rooms, kv, call } = await site(t);
  const { token } = await call('login', null, { code: 'code-111111111111111111-Dana' });
  const instance = 'i-1234-gc-5678-9012';
  rooms.set('spy:OLD1', { phase: 'lobby', players: [] });
  await kv.set(`discord:room:${instance}`, JSON.stringify({ game: 'spy', code: 'OLD1' }), 60);
  assert.strictEqual((await call(`room?instance=${instance}`, token)).room.code, 'OLD1');
  assert.strictEqual((await call('room', token, { instance, game: 'mafia' })).room.code, 'OLD1', 'no second table beside it');
  const next = (await call('room', token, { instance, game: 'mafia', was: 'OLD1' })).room;
  assert.strictEqual(next.game, 'mafia');
  assert.strictEqual((await call(`room?instance=${instance}`, token)).room.code, next.code, 'the new one counts from then on');
});
