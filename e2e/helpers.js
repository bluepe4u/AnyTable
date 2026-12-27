'use strict';

const { test: base } = require('playwright/test');
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});

// The real server on a free port with an empty data folder. `files`: what an older version left in
// it, { 'users.json': data }. `dataDir`: the folder of a server stopped with `keep`, to go on with.
async function startServer({ files = {}, dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anytable-e2e-')) } = {}) {
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dataDir, name), JSON.stringify(data));
  const port = await freePort();
  const child = fork(path.join(ROOT, 'server.js'), [], {
    cwd: ROOT,
    execArgv: ['--require', path.join(__dirname, 'preload.js')],
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, REDIS_URL: '', SMTP_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 100) throw new Error(`The server didn't start:\n${output}`);
    if (await fetch(`${url}/health`).then(r => r.ok, () => false)) break;
    await new Promise(r => setTimeout(r, 100));
  }
  let seq = 0;
  const ask = msg => new Promise((resolve, reject) => {
    const id = ++seq;
    const on = m => {
      if (m.id !== id) return;
      child.off('message', on);
      if (m.error) reject(new Error(m.error)); else resolve(m.result);
    };
    child.on('message', on);
    child.send({ id, ...msg });
  });
  return {
    url,
    dataDir,
    // everything the server printed; with no SMTP_URL that includes the emails
    output: () => output,
    // the next rolls, in order
    dice: (code, ...rolls) => ask({ op: 'dice', code, body: rolls }),
    // run fn(room, args) on the live room in the server
    room: (code, fn, args) => ask({ op: 'room', code, body: { fn: fn.toString(), args } }),
    async stop({ keep = false } = {}) {
      const gone = new Promise(r => child.once('exit', r));
      child.kill();
      await gone;
      if (!keep) fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

let visitors = 0;
// every browser comes from its own address, as the server limits sign-ups per address
const visitor = () => ({ 'X-Forwarded-For': `10.0.0.${++visitors}` });

// A signed-in guest with their own browser session. Script errors are collected in `errors`.
async function guest(browser, server, name, size = 'desktop', options = {}) {
  const suite = process.env.NODE_BROWSER_SUITE;
  // Linux headless WebKit crashes even on a standalone animated blur
  // like Mafia's countdown. Use the same reduced-motion preference
  // as the full Mafia tests for this spectator game.
  const reduceMotion = suite === 'watching.test.js' && name.startsWith('mafia') &&
    process.platform === 'linux' && browser.browserType().name() === 'webkit';
  const context = await browser.newContext({
    reducedMotion: reduceMotion ? 'reduce' : 'no-preference',
    viewport: SIZES[size],
    hasTouch: size === 'phone',
    // Playwright supports touch and a small viewport in Firefox, but not isMobile.
    isMobile: size === 'phone' && browser.browserType().name() !== 'firefox',
    locale: 'en-US',
    extraHTTPHeaders: visitor(),
    ...options,
  });
  // Suites that request SwiftShader exercise both flat and 3D tables.
  // WebKit reports even software rendering as "Apple GPU". Emulate a phone
  // without WebGL for flat pages only. The ?3d host uses real WebGL.
  if (process.env.TEST_SOFTWARE_WEBGL) {
    await context.addInitScript(() => {
      if (new URLSearchParams(location.search).has('3d')) return;
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === 'webgl2' ? null : getContext.call(this, type, ...args);
      };
    });
  }
  const res = await (await context.request.post(`${server.url}/api/guest`, { data: { name } })).json();
  if (!res.ok) throw new Error(`Guest sign-in failed: ${JSON.stringify(res)}`);
  await context.addInitScript(token => { if (!localStorage.getItem('mafia.auth')) localStorage.setItem('mafia.auth', token); }, res.token);
  const page = await context.newPage();
  if (suite === 'poker.test.js') {
    // The account offer can appear after the results are dismissed and
    // before the host presses Back to the lobby. Use its real close button.
    await page.addLocatorHandler(page.locator('#saveSheet #saveClose'), button => button.click());
  }
  page.errors = [];
  // WebKit's note about a file it was still loading as the player went to the next page is no script error
  page.on('pageerror', e => { if (!e.message.endsWith('due to access control checks.')) page.errors.push(e.message); });
  return page;
}

// Presses that dismiss the welcome gift and similar windows of the site, not of the game.
async function clearDialogs(page) {
  for (let i = 0; i < 4; i++) {
    const b = page.locator('#giftBox:not(.hidden) button, #askBox:not(.hidden) button.primary').first();
    if (!(await b.isVisible().catch(() => false))) return;
    await b.click();
    await page.waitForTimeout(150);
  }
}

// In Playwright 1.63 Firefox can lose the navigation commit when COOP
// swaps the browsing context on the first visit from about:blank (#106).
// Skip that swap in test Firefox only. Keep the real response and load wait.
function launchOptionsFor(browserName, options) {
  if (browserName !== 'firefox') return options;
  return {
    ...options,
    firefoxUserPrefs: {
      ...options.firefoxUserPrefs,
      'browser.tabs.remote.useCrossOriginOpenerPolicy': false,
    },
  };
}

async function openPage(page, url) {
  await page.goto(url);
}

// Home is visible before the active-room request finishes. Reloading during
// that request produces a network error in WebKit.
async function loadActiveRooms(page, server, action) {
  const [response] = await Promise.all([
    page.waitForResponse(`${server.url}/api/active`),
    action(),
  ]);
  // An unchanged list comes back as 304, and Firefox won't give a test its body: ask once more, past the cache.
  const result = response.status() === 304
    ? await page.evaluate(() => fetch('/api/active', { cache: 'no-store', headers: { Authorization: `Bearer ${localStorage.getItem('mafia.auth')}` } }).then(r => r.json()))
    : await response.json();
  assert.ok(result.ok, 'guest active rooms loaded');
  return result.rooms;
}

// The first page opens a room, the others join it, and the host starts the game.
async function startGame(server, pages, settings = {}) {
  const [host, ...others] = pages;
  await openPage(host, `${server.url}/tycoon/`);
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.click('#createBtn');
  await host.locator('#lobby').waitFor();
  const code = (await host.textContent('#topCode')).trim();
  for (const p of others) {
    await openPage(p, `${server.url}/tycoon/?room=${code}&join=1`);
    await p.locator('#lobby').waitFor();
    await clearDialogs(p);
  }
  await server.room(code, (room, s) => { Object.assign(room.settings, s); }, settings);
  await clearDialogs(host);
  await host.click('#startBtn');
  for (const p of pages) await p.locator('#game').waitFor();
  return code;
}

let games = 0;
// `count` guests in a running game: pages[0] is the host, turn() is whoever is to move
async function playIn(browser, server, { count = 2, size = 'desktop', settings = {}, options } = {}) {
  games += 1;
  const names = Array.from({ length: count }, (_, i) => `P${games}${'abcdefgh'[i]}`);
  const pages = await Promise.all(names.map(name => guest(browser, server, name, size, options)));
  const code = await startGame(server, pages, settings);
  const ids = await Promise.all(pages.map(p => p.evaluate(() => state.me.id)));
  const turnId = () => server.room(code, room => room.g.turn.pid);
  return {
    pages, code,
    at: pid => pages[ids.indexOf(pid)],
    turn: async () => pages[ids.indexOf(await turnId())],
    other: async () => { const pid = await turnId(); return pages[ids.findIndex(x => x !== pid)]; },
    async close() {
      const errors = pages.flatMap(p => p.errors);
      await Promise.all(pages.map(p => p.context().close()));
      assert.deepEqual(errors, [], 'script errors on the page');
    },
  };
}

// One isolated server per worker. Rooms and scripted dice never cross workers.
const test = base.extend({
  launchOptions: async ({ browserName, launchOptions }, use) => {
    await use(launchOptionsFor(browserName, launchOptions));
  },
  server: [async ({}, use) => {
    const server = await startServer();
    try { await use(server); } finally { await server.stop(); }
  }, { scope: 'worker' }],
  play: async ({ browser, server }, use) => {
    await use(options => playIn(browser, server, options));
  },
});

module.exports = { test, launchOptionsFor, SIZES, visitor, startServer, guest, openPage, loadActiveRooms, clearDialogs, playIn };
