'use strict';

// Stars after a game: giving them in the results window, what the server refuses, and the admin's list.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, guest, visitor, clearDialogs } = require('./helpers');

// Flat pages: 3D takes long to load, and this is about the window over it.
process.env.TEST_SOFTWARE_WEBGL = '1';
const ADMIN = { id: 'a'.repeat(16), username: 'Ada', admin: true, email: 'ada@example.com', emailVerified: true, salt: 's', hash: crypto.scryptSync('secret1', 's', 64).toString('hex'), avatar: null, createdAt: 1, chips: 100, chipLog: [], daily: { last: new Date().toLocaleDateString('sv'), streak: 1 } };
let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer({ files: { 'users.json': { users: { [ADMIN.id]: ADMIN }, sessions: {}, invites: {} } } })]); });
after(async () => { await browser?.close(); await server?.stop(); });

const enter = async (page, address, sel) => { await page.goto(server.url + address); await page.locator(sel).waitFor(); await clearDialogs(page); };
/** A room of this game with the people named and some bots, and the game running. */
async function play(t, game, names, { bots = 0, watcher = '', ...options } = {}) {
  const pages = [];
  for (const name of names) pages.push(await guest(browser, server, name, 'phone', { reducedMotion: 'reduce', ...options }));
  t.after(async () => {
    const errors = pages.flatMap(p => p.errors);
    await Promise.all(pages.map(p => p.context().close()));
    assert.deepEqual(errors, []);
  });
  const [host, ...others] = pages;
  await enter(host, `/${game}/`, '#createBtn');
  await host.click('#createBtn');
  await host.locator('#lobby').waitFor();
  const code = await host.evaluate(() => state.code);
  for (const p of others) await enter(p, `/${game}/?room=${code}`, '#lobby');
  await host.waitForFunction(n => state.players.length === n, names.length);
  for (let i = 0; i < bots; i++) await host.evaluate(() => send('addBot', { lang }));
  if (watcher) {
    pages.push(await guest(browser, server, watcher, 'phone', { reducedMotion: 'reduce' }));
    await enter(pages.at(-1), `/${game}/?room=${code}`, '#lobby');
    await pages.at(-1).evaluate(() => send('watch', { on: true }));
  }
  const start = async () => { await host.evaluate(() => send('start')); for (const p of pages) await p.waitForFunction(() => !['lobby', 'ended'].includes(state.phase)); };
  await start();
  return { host, pages, code, start };
}
const end = async (code, pages) => {
  await server.room(code, room => {
    if (room.endGame) { room.endGame(room.players[0].id); room.touch(); return; }
    for (const p of room.players) if (p.role === 'mafia') p.alive = false; // Mafia's room
    room.checkWin();
  });
  for (const p of pages) await p.locator('#results').waitFor();
};
const answers = () => adminPage.evaluate(() => api('admin/feedback'));
const pressed = page => page.locator('#stars [aria-pressed="true"]').getAttribute('data-star');
const note = (page, text) => page.locator('#starsNote', { hasText: text }).waitFor();

let adminPage;
test('the admin has an empty list, and nobody else may read it', async () => {
  const context = await browser.newContext({ locale: 'en-US', reducedMotion: 'reduce', extraHTTPHeaders: visitor() });
  const { token } = await (await context.request.post(`${server.url}/api/login`, { data: { username: 'Ada', password: 'secret1' } })).json();
  await context.addInitScript(v => localStorage.setItem('mafia.auth', v), token);
  adminPage = await context.newPage();
  await enter(adminPage, '/', '#playCard');
  assert.deepEqual(await answers(), { ok: true, games: [], lines: [] });
  const other = await guest(browser, server, 'Curious');
  const refused = async (path, data, p = other) => (await (data ? p.request.post(`${server.url}/api/${path}`, { data, headers: { Authorization: p.token } }) : p.request.get(`${server.url}/api/${path}`, { headers: { Authorization: p.token } }))).json();
  await other.goto(server.url);
  other.token = `Bearer ${await other.evaluate(() => localStorage.getItem('mafia.auth'))}`;
  assert.equal((await refused('admin/feedback')).error.key, 'err.adminOnly');
  assert.equal((await refused('feedback', { game: 'constructor', code: 'AAAA', stars: 5 })).error.key, 'err.invalidTarget');
  assert.equal((await refused('feedback', { game: 'spy', code: 'AAAA', stars: 5 })).error.key, 'err.starsLate');
  other.token = '';
  assert.equal((await refused('feedback', { game: 'spy', code: 'AAAA', stars: 5 })).error.key, 'err.loginRequired');
  await other.context().close();
});

test('tycoon: stars and a line, while the game goes on changing', async t => {
  const { host, pages, code, start } = await play(t, 'tycoon', ['Hanna', 'Omar'], { watcher: 'Wanda' });
  const [, friend, watcher] = pages;
  await end(code, pages);
  await note(host, 'How was this game?');
  assert.equal(await watcher.locator('#stars').isVisible(), false, 'who only watched is not asked');
  assert.equal((await watcher.evaluate(() => api('feedback', { game: 'mono', code: state.code, stars: 1 }))).ok, false);

  await host.click('[data-star="4"]');
  await note(host, 'Thanks! No name attached.');
  await host.click('#starsLine');
  await host.keyboard.type('<img src=x onerror="hacked=1"> fun');
  // the window is drawn again under the player's hands
  for (const name of ['Omar B', 'Omar C']) {
    await server.room(code, (room, name) => { room.players[1].name = name; room.touch(); }, name);
    await host.locator('#resultsBody', { hasText: name }).waitFor();
  }
  assert.equal(await pressed(host), '4');
  assert.equal(await host.evaluate(() => document.activeElement.id), 'starsLine');
  await host.keyboard.type(', once more');
  await host.keyboard.press('Enter');
  await note(host, 'We’ll read it');
  await host.waitForFunction(() => !document.querySelector('#starsMore').getClientRects().length);
  await host.click('[data-star="5"]'); // a second thought
  await friend.click('[data-star="2"]');
  await note(friend, 'Thanks!');
  let list;
  for (let i = 0; i < 50 && (list = await answers()).games[0]?.stars !== 3.5; i++) await host.waitForTimeout(100);
  assert.deepEqual(list.games, [{ game: 'mono', bots: false, count: 2, stars: 3.5 }]);
  assert.deepEqual(list.lines.map(({ stars, line, lang }) => ({ stars, line, lang })), [{ stars: 5, line: '<img src=x onerror="hacked=1"> fun, once more', lang: 'en' }]);

  // a reload doesn't ask again, the next game does
  await host.reload();
  await host.locator('[data-results]').click();
  assert.equal(await pressed(host), '5');
  await host.click('#resultsLobby');
  await host.locator('#lobby').waitFor();
  await start();
  await end(code, pages);
  await note(host, 'How was this game?');
  assert.equal(await host.locator('#stars [aria-pressed="true"]').count(), 0);
  assert.equal(await host.inputValue('#starsLine'), '');
});

test('spy with bots: stars with the keyboard, and the list in the admin panel', async t => {
  const { host, code } = await play(t, 'spy', ['Keys'], { bots: 3 });
  await end(code, [host]);
  await host.focus('[data-star="1"]');
  await host.keyboard.press('Tab');
  await host.keyboard.press('Tab');
  await host.keyboard.press('Enter');
  await note(host, 'Thanks!');
  assert.equal(await pressed(host), '3');
  assert.equal(await host.evaluate(() => document.activeElement.dataset.star), '3');
  assert.equal(await host.getByRole('group', { name: 'How was this game?' }).getByRole('button', { name: '3 stars' }).getAttribute('aria-pressed'), 'true');

  await adminPage.evaluate(() => { adminTab = 'stats'; openAdmin(); });
  const body = adminPage.locator('#adminBody');
  await body.locator('li', { hasText: 'with bots' }).first().waitFor();
  const rows = await body.locator('.admin-stat-list li').allInnerTexts();
  assert.deepEqual(rows.slice(0, 2).map(r => r.replace(/\s+/g, ' ')), ['Tycoon 3.5 ★ · 2', 'Find the spy, with bots 3.0 ★ · 1']);
  assert.match(await body.innerText(), /<img src=x onerror="hacked=1"> fun, once more\s*★★★★★ · Tycoon/);
  assert.deepEqual(await adminPage.evaluate(() => [document.querySelectorAll('#adminBody img').length, typeof hacked]), [0, 'undefined']);
  if (process.env.PICTURES) await adminPage.locator('#admin .sheet').screenshot({ path: path.join(process.env.PICTURES, 'stars-admin.png') });
});

for (const locale of ['en-US', 'ru-RU']) {
  test(`${locale}: the window fits a phone with twelve players`, async t => {
    const { host, code } = await play(t, 'mafia', [`Long ${locale[0]}`], { bots: 11, locale });
    await end(code, [host]);
    for (const given of [false, true]) {
      if (given) { await host.click('[data-star="4"]'); await host.locator('#starsLine').waitFor(); }
      for (const [width, height] of [[320, 568], [390, 664], [390, 844], [844, 390], [1280, 800]]) {
        await host.setViewportSize({ width, height });
        const seen = await host.evaluate(() => {
          const box = s => document.querySelector(s).getBoundingClientRect(), sheet = box('#results .sheet');
          const parts = [...document.querySelectorAll('#stars button, #starsLine, #starsNote, #resultsLobby, #resultsClose')].filter(e => e.getClientRects().length).map(e => ({ is: e.id || e.dataset.star || e.type, box: e.getBoundingClientRect() }));
          return {
            out: parts.filter(p => p.box.left < sheet.left || p.box.right > sheet.right || p.box.top < sheet.top || p.box.bottom > innerHeight).map(p => p.is),
            star: Math.min(box('[data-star="1"]').width, box('[data-star="1"]').height), list: box('#resultsBody').height, wide: document.documentElement.scrollWidth - innerWidth,
          };
        });
        if (process.env.PICTURES) await host.screenshot({ path: path.join(process.env.PICTURES, `stars-${locale}-${width}x${height}-${given}.png`) });
        const what = `${width}x${height}, ${given ? 'answered' : 'asked'}`;
        assert.deepEqual(seen.out, [], what);
        assert.ok(seen.star >= 44, `${what}: ${seen.star} px`);
        assert.ok(seen.wide <= 0, what);
        t.diagnostic(`${what}: ${Math.round(seen.list)} px for the results`);
      }
    }
  });
}
