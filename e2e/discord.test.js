'use strict';

// Houseruled as a Discord Activity, with a stand-in for Discord: a page at https://discord.com that
// frames https://<id>.discordsays.com and answers Discord's own SDK, and a proxy that passes that
// address on to our server under /discord, as the root mapping in Discord's portal does. Real names
// and TLS, so the browser applies the real framing rules. It can't show how Discord itself behaves.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const ID = '123456789012345678';
process.env.DISCORD_CLIENT_ID = ID;
process.env.DISCORD_CLIENT_SECRET = 'test-secret';
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --require "${path.join(__dirname, 'discord-preload.js')}"`.trim();
const { startServer, clearDialogs } = require('./helpers');

// Discord's side of the SDK's messages: [opcode, payload]
const DISCORD_PAGE = `<!doctype html><title>Discord</title><style>html,body{margin:0;height:100%;background:#313338}iframe{border:0;width:100%;height:100%}</style>
<iframe id="activity" allow="autoplay; fullscreen; clipboard-write"></iframe><script>
const q = new URLSearchParams(location.search);
const frame = document.getElementById('activity');
const app = 'https://${ID}.discordsays.com';
window.asked = [];
const hex = s => Array.from(new TextEncoder().encode(s), b => b.toString(16).padStart(2, '0')).join(''); // codes are plain ASCII
let n = 0;
addEventListener('message', e => {
  if (e.origin !== app || !Array.isArray(e.data)) return;
  const [op, m] = e.data;
  const reply = p => e.source.postMessage([1, p], app);
  if (op === 0) return reply({ cmd: 'DISPATCH', evt: 'READY', nonce: null, data: { v: 1, config: { api_endpoint: '//discord.com/api', environment: 'production' } } });
  if (op !== 1) return;
  asked.push({ cmd: m.cmd, args: m.args });
  const no = message => reply({ cmd: m.cmd, evt: 'ERROR', nonce: m.nonce, data: { code: 4006, message } });
  if (m.cmd === 'AUTHORIZE' && q.get('deny') && n++ === 0) return no('denied');
  const data = { AUTHORIZE: { code: 'code-' + q.get('user') + '-' + hex(q.get('name')) + '-' + crypto.randomUUID() }, OPEN_EXTERNAL_LINK: { opened: true }, OPEN_INVITE_DIALOG: null }[m.cmd];
  data === undefined ? no('not here') : reply({ cmd: m.cmd, evt: null, nonce: m.nonce, data });
});
frame.src = app + '/?instance_id=' + q.get('instance') + '&frame_id=f-1&platform=' + (q.get('platform') || 'desktop') + '&guild_id=1&channel_id=2';
</script>`;

let browser, server, discord, tunnel, dir;
test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-tls-'));
  const [key, cert] = ['key.pem', 'cert.pem'].map(f => path.join(dir, f));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=discord.com', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  [browser, server] = await Promise.all([chromium.launch(), startServer()]);
  const target = new URL(server.url);
  const onward = req => ({ host: target.hostname, port: target.port, method: req.method, path: `/discord${req.url}`, headers: { ...req.headers, host: 'houseruled.com' } });
  discord = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    if (req.headers.host === 'discord.com') return res.setHeader('Content-Type', 'text/html').end(req.url.startsWith('/channels') ? DISCORD_PAGE : '');
    if (req.headers.host === 'stranger.example') return res.setHeader('Content-Type', 'text/html').end(`<!doctype html><iframe src="https://${ID}.discordsays.com/mafia/"></iframe>`);
    req.pipe(http.request(onward(req), r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }).on('error', () => res.destroy()));
  });
  discord.on('upgrade', (req, socket, head) => {
    const up = http.request(onward(req));
    up.on('upgrade', (r, s) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      if (head.length) s.write(head);
      s.pipe(socket).pipe(s);
      for (const x of [s, socket]) x.on('error', () => {}).on('close', () => { s.destroy(); socket.destroy(); });
    });
    up.on('error', () => socket.destroy());
    up.end();
  });
  await new Promise(r => discord.listen(0, '127.0.0.1', r));
  // every address the browser asks for ends up at the stand-in
  tunnel = http.createServer().on('connect', (_req, socket) => {
    const s = net.connect(discord.address().port, '127.0.0.1', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); s.pipe(socket).pipe(s); });
    for (const x of [s, socket]) x.on('error', () => {}).on('close', () => { s.destroy(); socket.destroy(); });
  });
  await new Promise(r => tunnel.listen(0, '127.0.0.1', r));
});
test.after(async () => {
  await browser?.close();
  for (const s of [tunnel, discord]) { s?.closeAllConnections(); s?.close(); }
  await server?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

let ids = 0;
async function visitor({ phone = false, ...options } = {}) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true, proxy: { server: `http://127.0.0.1:${tunnel.address().port}` }, locale: 'en-US', reducedMotion: 'reduce',
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, ...options,
  });
  return { context, page: await context.newPage() };
}
async function player(name, instance, { query = '', slow, ...options } = {}) {
  const { page } = await visitor(options);
  // slow: { address, ms }, a request that takes its time
  if (slow) await page.route(slow.address, async route => { await new Promise(r => setTimeout(r, slow.ms)); await route.continue().catch(() => {}); });
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.opens = who => page.goto(`https://discord.com/channels/1/2?user=${ID.slice(0, 14)}${1000 + ++ids}&name=${encodeURIComponent(who)}&instance=${instance}${options.phone ? '&platform=mobile' : ''}${query}`);
  await page.opens(name);
  page.shell = page.frameLocator('#activity');
  page.game = page.shell.frameLocator('#game iframe');
  page.asked = cmd => page.evaluate(c => asked.filter(a => a.cmd === c), cmd);
  // a function run on the game's own page
  page.inGame = async (fn, arg) => page.frames().find(f => f.parentFrame()?.parentFrame() && !f.isDetached()).evaluate(fn, arg);
  return page;
}
const close = pages => Promise.all(pages.map(p => p.context().close()));
const noErrors = pages => { for (const p of pages) assert.deepEqual(p.errors, []); };

// what a player would press next (as in mafia.test.js); the living vote for `out`, who votes for the first other player
const nextPress = out => {
  const on = sel => { const b = document.querySelector(sel); return b && !b.disabled && b.getClientRects().length ? sel : null; };
  if (state.phase === 'night' && state.night.hasAction && !state.night.myTarget) return on('[data-night]');
  if (state.phase === 'speech') return on('#endSpeech');
  if (state.phase === 'vote' && state.me.alive && !state.votes[state.me.id]) return on(`[data-vote="${out}"]`) || on('[data-vote]');
  return null;
};

test('friends open the Activity and play Mafia without a form', { timeout: 240000 }, async () => {
  const ann = await player('Ann', 'i-mafia-1');
  await ann.shell.locator('.dc-game').first().waitFor();
  assert.equal(await ann.shell.locator('.dc-game').count(), 4, 'poker is not among them');
  await ann.shell.locator('[data-game="mafia"]').click();
  await ann.game.locator('#lobby').waitFor();
  assert.equal(await ann.game.locator('#authCard').isVisible(), false);
  // the others press nothing at all
  const others = await Promise.all([player('Ben', 'i-mafia-1'), player('Cat', 'i-mafia-1', { phone: true }), player('🔥 Дан 🔥', 'i-mafia-1', { phone: true, locale: 'ru-RU' })]);
  const all = [ann, ...others];
  await Promise.all(others.map(p => p.game.locator('#lobby').waitFor()));
  await ann.game.locator('#profileBtn img.avatar[src^="/avatars/"]').waitFor(); // the picture from Discord
  await ann.game.locator('#lobbyPlayers li').nth(3).waitFor();
  assert.deepEqual(await ann.inGame(() => state.players.map(p => p.name).sort()), ['Ann', 'Ben', 'Cat', 'Дан']);
  // the leaderboards show players from Discord to themselves only
  for (const board of ['leaderboard', 'mono/leaderboard']) {
    assert.deepEqual(await ann.inGame(async p => (await (await fetch(`/api/${p}`, { headers: { Authorization: `Bearer ${localStorage.getItem('mafia.auth')}` } })).json()).users.map(u => u.username), board), ['Ann']);
  }
  // another channel is another table
  const eve = await player('Eve', 'i-elsewhere');
  await eve.shell.locator('.dc-game').first().waitFor();
  assert.equal(await eve.shell.locator('.dc-now').count(), 0);

  for (const p of all) await clearDialogs({ locator: s => p.game.locator(s), waitForTimeout: ms => p.waitForTimeout(ms) });
  // what can't work in Discord isn't there, and inviting goes through Discord
  for (const sel of ['.game-nav', '#inviteQr', '#voiceSlot', '#siteFooter']) assert.equal(await ann.game.locator(sel).first().isVisible(), false, sel);
  assert.equal(await ann.game.locator('#copyLink').innerText(), 'Invite friends');
  assert.equal(await others[2].game.locator('#copyLink').innerText(), 'Позвать друзей');
  await ann.game.locator('#copyLink').click();
  await ann.waitForFunction(() => asked.some(a => a.cmd === 'OPEN_INVITE_DIALOG'));
  // nothing runs off the side of a phone
  for (const p of others.slice(1)) assert.equal(await p.inGame(() => document.documentElement.scrollWidth - innerWidth), 0);

  await ann.inGame(() => send('settings', { roleCounts: { mafia: 1, cop: 1, doctor: 1, hooker: 0 } }));
  await ann.game.locator('#startBtn').click();
  await Promise.all(all.map(p => p.game.locator('#game').waitFor()));
  // someone new can't take the table away from a running game
  const late = await player('Fay', 'i-mafia-1');
  await late.game.locator('#game').waitFor();
  assert.equal(await late.inGame(() => !!state.spectators.find(s => s.id === state.me.id)), true, 'they watch');
  await late.inGame(() => document.querySelector('.site-brand').click());
  await late.shell.locator('#joinNow').waitFor();
  assert.equal(await late.shell.locator('.dc-game:not([disabled])').count(), 0);

  for (const p of all) { await p.game.locator('#revealCard').click(); await p.game.locator('#revealDone').click(); }
  const roles = await Promise.all(all.map(p => p.inGame(() => state.me.role)));
  const mafia = await all[roles.indexOf('mafia')].inGame(() => state.me.id);
  let calm = 0;
  while (await ann.inGame(() => state.phase !== 'ended')) {
    let pressed = false;
    for (const p of all) {
      const sel = await p.inGame(nextPress, mafia);
      if (!sel) continue;
      await p.game.locator(sel).first().click({ timeout: 5000 });
      pressed = true;
      // wait until the server has taken it, or the same button would be pressed twice
      for (let i = 0; await p.inGame(nextPress, mafia) === sel; i++) { assert.ok(i < 100, `${sel} did nothing`); await p.waitForTimeout(50); }
    }
    calm = pressed ? 0 : calm + 1;
    assert.ok(calm < 100, 'the game got stuck');
    if (!pressed) await ann.waitForTimeout(100);
  }
  // the news reaches each player in their own time
  for (const p of all) for (let i = 0; await p.inGame(() => state.phase) !== 'ended'; i++) { assert.ok(i < 100, 'not everyone saw the end'); await p.waitForTimeout(50); }
  noErrors([...all, eve, late]);
  await close([...all, eve, late]);
});

test('a slow connection does not throw a player who got a seat back to the games', { timeout: 90000 }, async () => {
  await Promise.all([
    ['i-slow-page', { address: '**/ds/*.js', ms: 5000 }], // seated before the page has finished loading
    ['i-slow-seat', { address: '**/api/me', ms: 12000 }], // seated after the page stopped waiting
  ].map(async ([instance, slow]) => {
    const ann = await player('Ann', instance, { slow });
    await ann.shell.locator('[data-game="mafia"]').click();
    await ann.game.locator('#lobby').waitFor({ timeout: 40000 });
    await ann.inGame(() => new Promise(r => { if (document.readyState === 'complete') r(); else addEventListener('load', r); }));
    await ann.waitForTimeout(11000); // longer than the page waits for a seat
    assert.equal(await ann.shell.locator('#game').isVisible(), true, `${instance}: the game is on screen`);
    noErrors([ann]);
    await close([ann]);
  }));
});

test('something of ours shows at once, says what it waits for, and offers another try', { timeout: 90000 }, async () => {
  await Promise.all([
    // [what never comes, what the player reads]
    ['i-stuck-script', '**/discord.js*', 'Opening Houseruled'],
    ['i-stuck-sdk', '**/discord-sdk.js*', 'Connecting to Discord'],
    ['i-stuck-login', '**/api/discord/login', 'Signing you in'],
    ['i-stuck-game', '**/api/me', 'Opening Tycoon'],
  ].map(async ([instance, address, words]) => {
    const { page } = await visitor();
    let stuck = true;
    const waiting = [];
    await page.route(address, route => (stuck ? waiting.push(route) : route.continue()));
    await page.route('**/*.css*', async route => { await new Promise(r => setTimeout(r, 3000)); await route.continue().catch(() => {}); });
    const began = Date.now();
    const loaded = page.goto(`https://discord.com/channels/1/2?user=${ID.slice(0, 14)}${1000 + ++ids}&name=Kim&instance=${instance}`);
    const shell = page.frameLocator('#activity');
    if (address.includes('/api/me')) await shell.locator('[data-game="mono"]').click();
    await shell.locator('#step', { hasText: words }).waitFor();
    if (instance !== 'i-stuck-game') assert.ok(Date.now() - began < 2900, 'it did not wait for the styles');
    assert.equal(await shell.locator('#reload').isVisible(), false);
    await shell.locator('#reload').waitFor({ timeout: 15000 });
    stuck = false;
    for (const route of waiting) route.abort().catch(() => {}); // or the browser keeps the next one in line behind it
    await loaded.catch(() => {});
    await shell.locator('#reload').click();
    await (address.includes('/api/me') ? shell.frameLocator('#game iframe').locator('#lobby') : shell.locator('.dc-game').first()).waitFor().catch(async e => { throw new Error(`${instance}: ${e.message}\n${await shell.locator('body').innerText()}\n${page.frames().map(f => f.url())}`); });
    await shell.locator('#splash').waitFor({ state: 'hidden' });
    await page.context().close();
  }));
});

test('leaving goes back to the games, and the group follows to the next one', { timeout: 90000 }, async () => {
  const [ann, ben] = [await player('Ann', 'i-next-1'), await player('Ben', 'i-next-1')];
  await ann.shell.locator('[data-game="spy"]').click();
  // Ben was still choosing: he is taken along
  await Promise.all([ann, ben].map(p => p.game.locator('#lobby').waitFor()));
  for (const p of [ann, ben]) await clearDialogs({ locator: s => p.game.locator(s), waitForTimeout: ms => p.waitForTimeout(ms) });
  await ann.game.locator('#homeBtn').click();
  // drawn at once from what Ann knew when she picked the game, then with who sits there now
  await ann.shell.locator('.dc-now', { hasText: 'Ben' }).waitFor();
  await ann.shell.locator('[data-game="cit"]').click();
  await ann.game.locator('#lobby').waitFor();
  await ben.shell.locator('iframe[src^="/kingdoms/"]').waitFor();
  await ann.game.locator('#lobbyPlayers li').nth(1).waitFor();
  // the page's own way home is the same choice of games
  await ann.game.locator('#homeBtn').click();
  await ann.shell.locator('#joinNow').click();
  await ann.game.locator('#lobby').waitFor();
  noErrors([ann, ben]);
  await close([ann, ben]);
});

test('one person and bots: a reload keeps the seat, and an empty game does not block the channel', { timeout: 90000 }, async () => {
  const ann = await player('Ann', 'i-bots-1');
  await ann.shell.locator('[data-game="mafia"]').click();
  await ann.game.locator('#lobby').waitFor();
  await clearDialogs({ locator: s => ann.game.locator(s), waitForTimeout: ms => ann.waitForTimeout(ms) });
  for (let n = 1; n < 4; n++) {
    await ann.game.locator('#addBot').click();
    await ann.game.locator('#lobbyPlayers li').nth(n).waitFor();
  }
  await ann.game.locator('#startBtn').click();
  await ann.game.locator('#game').waitFor();
  const code = await ann.inGame(() => state.code);
  await ann.reload();
  await ann.game.locator('#game').waitFor();
  assert.equal(await ann.inGame(() => state.players.some(p => p.id === state.me.id)), true, 'playing, not watching');
  // fully connected: a page closed before that is only missed after the socket's timeout
  for (let i = 0; (await ann.inGame(() => socket.io.engine.transport.name)) !== 'websocket'; i++) { assert.ok(i < 100, 'no WebSocket through Discord'); await ann.waitForTimeout(100); }
  noErrors([ann]);
  await close([ann]);

  const cat = await player('Cat', 'i-bots-2'); // someone signed in, to ask the server
  await cat.shell.locator('.dc-game').first().waitFor();
  const annGone = () => cat.frames()[1].evaluate(() => fetch('/api/discord/room?instance=i-bots-1', { headers: { Authorization: `Bearer ${localStorage.getItem('mafia.auth')}` } }).then(r => r.json()).then(r => r.room));
  for (let i = 0; (await annGone()).players.length; i++) { assert.ok(i < 50, 'the server never saw Ann leave'); await cat.waitForTimeout(100); }
  assert.equal((await annGone()).code, code);
  await close([cat]);
  const ben = await player('Ben', 'i-bots-1');
  await ben.shell.locator('.dc-game:not([disabled])').first().waitFor();
  await ben.shell.locator('[data-game="spy"]').click();
  await ben.game.locator('#lobby').waitFor();
  noErrors([ben]);
  await close([ben]);
});

test('another Discord account in the same browser does not get the seat of the one before', { timeout: 60000 }, async () => {
  const ann = await player('Ann', 'i-switch-1');
  const cat = await player('Cat', 'i-switch-1');
  await ann.shell.locator('[data-game="mafia"]').click();
  await Promise.all([ann, cat].map(p => p.game.locator('#lobby').waitFor()));
  await clearDialogs({ locator: s => ann.game.locator(s), waitForTimeout: ms => ann.waitForTimeout(ms) });
  for (let n = 2; n < 4; n++) {
    await ann.game.locator('#addBot').click();
    await ann.game.locator('#lobbyPlayers li').nth(n).waitFor();
  }
  await ann.game.locator('#startBtn').click();
  await Promise.all([ann, cat].map(p => p.game.locator('#game').waitFor()));
  // every seat the page holds from now on, however briefly
  await ann.context().exposeFunction('held', name => ann.held.push(name));
  ann.held = [];
  await ann.addInitScript(() => {
    let io, last;
    const note = s => { const now = s.me && [...s.players, ...s.spectators].find(p => p.id === s.me.id)?.name; if (now && now !== last) held(last = now); };
    // listening from the moment the page makes its socket. WebKit can run this twice in one window: in the
    // empty page a frame starts with, and in the real one
    Object.defineProperty(window, 'io', { configurable: true, set(v) { io = v; }, get: () => io && ((...args) => io(...args).on('state', note)) });
  });
  await ann.opens('Zoe');
  await ann.game.locator('#game').waitFor();
  await ann.waitForTimeout(1000);
  assert.deepEqual(ann.held, ['Zoe']);
  assert.equal(await ann.inGame(() => state.spectators.find(s => s.id === state.me.id)?.name), 'Zoe', 'Zoe watches');
  assert.equal(await ann.inGame(() => state.me.role ?? null), null, "Ann's role stays hers");
  noErrors([ann, cat]);
  await close([ann, cat]);
});

test('an account is deleted from inside Discord, and only starting again makes a new one', { timeout: 60000 }, async () => {
  const dora = await player('Dora', 'i-delete-1', { phone: true });
  const kit = await player('Kit', 'i-delete-1');
  await dora.shell.locator('[data-game="spy"]').click();
  await Promise.all([dora, kit].map(p => p.game.locator('#lobby').waitFor()));
  await clearDialogs({ locator: s => dora.game.locator(s), waitForTimeout: ms => dora.waitForTimeout(ms) });
  const id = await dora.inGame(() => account.id);
  await dora.game.locator('#profileBtn').click();
  await dora.game.locator('[data-ptab="account"]').click();
  await dora.game.locator('#deleteBtn').click();
  // there is no password to ask for: the name
  await dora.game.locator('#deleteForm [name="name"]').fill('Dora');
  assert.match(await dora.game.locator('#deleteForm').innerText(), /Discord ID/);
  await dora.game.locator('#deleteForm .danger').click();
  await dora.shell.locator('#reload', { hasText: 'Start again' }).waitFor();
  assert.match(await dora.shell.locator('#splash').innerText(), /account is deleted/);
  assert.deepEqual(await kit.inGame(() => state.players.map(p => p.name)), ['Kit']);
  await dora.waitForTimeout(5000); // longer than it takes to look for the group's room again
  assert.equal(await dora.shell.locator('#reload').innerText(), 'Start again', 'still out');
  await dora.shell.locator('#reload').click();
  await dora.game.locator('#lobby').waitFor();
  assert.notEqual(await dora.inGame(() => account.id), id);
  assert.equal(await dora.inGame(() => account.username), 'Dora', 'the name was free');
  noErrors([dora, kit]);
  await close([dora, kit]);
});

test('saying no to Discord explains why, and trying again works', { timeout: 60000 }, async () => {
  const ann = await player('Ann', 'i-deny-1', { query: '&deny=1' });
  await ann.shell.locator('#splash', { hasText: 'Discord name' }).waitFor();
  await ann.shell.locator('#reload').click();
  await ann.shell.locator('.dc-game').first().waitFor();
  noErrors([ann]);
  await close([ann]);
});

test('nobody but Discord can frame it, and the website sends its visitors home', { timeout: 60000 }, async () => {
  const web = await (await browser.newContext()).newPage();
  await web.goto(`${server.url}/discord/`);
  await web.locator('#games').waitFor();
  assert.equal(new URL(web.url()).pathname, '/');
  await web.context().close();

  const { page, context } = await visitor();
  // a refused page never gets to ask for its script (the frame's address can't tell: Firefox keeps it)
  const asked = [];
  page.on('request', r => asked.push(new URL(r.url())));
  await page.goto('https://stranger.example/');
  await page.waitForTimeout(1500);
  assert.deepEqual(asked.filter(u => u.host.endsWith('.discordsays.com')).map(u => u.pathname), ['/mafia/'], 'the browser refuses the frame');
  await context.close();
});
