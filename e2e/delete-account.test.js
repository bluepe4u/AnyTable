'use strict';

// Deleting an account in a real browser on the real server, with made-up players: from the profile,
// by an admin, and what is refused. What it does to every place that stores a player is tested in
// test/forget.test.js, the way back in through Discord in discord.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, guest, visitor, openPage, clearDialogs, SIZES } = require('./helpers');

const today = new Date().toLocaleDateString('sv'); // had the daily chips: no message about them
const account = (id, username, more = {}) => {
  const salt = `salt-${id}`;
  return { id, username, email: `${username.toLowerCase()}@example.com`, emailVerified: true, salt, hash: crypto.scryptSync('secret1', salt, 64).toString('hex'), avatar: null, createdAt: 1, chips: 100, chipLog: [], daily: { last: today, streak: 1 }, ...more };
};
const IDS = { ada: 'a'.repeat(16), rob: 'b'.repeat(16), cleo: 'c'.repeat(16), dina: 'd'.repeat(16) };
// what an older version left behind: Rob was called Bertram when he played with Cleo
const files = {
  'users.json': { users: { [IDS.ada]: account(IDS.ada, 'Ada', { admin: true }), [IDS.rob]: account(IDS.rob, 'Robson'), [IDS.cleo]: account(IDS.cleo, 'Cleo'), [IDS.dina]: account(IDS.dina, 'Dina') }, sessions: {}, invites: {} },
  'archive.json': { games: [{ id: 'g1', game: 'spy', startedAt: 5, endedAt: 9, tableId: 'TTTTTTTT', winner: 'Bertram, Cleo', players: [{ userId: IDS.rob, name: 'Bertram', points: 3, won: true }, { userId: IDS.cleo, name: 'Cleo', points: 3, won: true }], rounds: [{ spy: 'Bertram', accused: 'Cleo', winner: 'spy' }] }] },
  'tables.json': { tables: { TTTTTTTT: { id: 'TTTTTTTT', name: 'Fridays', ownerId: IDS.rob, members: [IDS.rob, IDS.cleo], createdAt: 1, current: null, history: [] } } },
};

// Flat pages: these tests leave pages early, and WebKit reports a 3D file cut off that way as a script error.
process.env.TEST_SOFTWARE_WEBGL = '1';
let browser, server;
test.before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer({ files })]); });
test.after(async () => { await browser?.close(); await server?.stop(); });

const visible = (page, sel) => page.locator(sel).first().waitFor({ state: 'visible', timeout: 20000 });
const post = async (p, body, token) => {
  const res = await fetch(`${server.url}/api/${p}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...visitor(), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  return res.json();
};
const login = async username => (await post('login', { username, password: 'secret1' })).token;
// a browser logged in as one of the players above
async function signedIn(name, options = {}) {
  const context = await browser.newContext({ viewport: SIZES.phone, locale: 'en-US', reducedMotion: 'reduce', extraHTTPHeaders: visitor(), ...options });
  const token = await login(name);
  assert.ok(token, `${name} can log in`);
  await context.addInitScript(t => { if (!sessionStorage.getItem('in')) { localStorage.setItem('mafia.auth', t); localStorage.setItem('site.hadAccount', '1'); sessionStorage.setItem('in', '1'); } }, token);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.token = token;
  await openPage(page, server.url);
  await visible(page, '#playCard');
  await page.waitForTimeout(500);
  await clearDialogs(page);
  return page;
}
async function openDeletion(page) {
  await page.click('#profileBtn');
  await page.click('[data-ptab="account"]');
  await page.click('#deleteBtn');
  await visible(page, '#deleteSheet');
}
// the site's files as they are on the disk now
const stored = () => fs.readdirSync(server.dataDir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => f.name + fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')).join('\n');

test('from the profile: cancelling and a wrong password change nothing, the right one deletes it everywhere', { timeout: 90000 }, async () => {
  const cleo = await signedIn('Cleo', { locale: 'ru-RU' });
  const page = await signedIn('Robson');
  const second = await page.context().newPage(); // another tab, in a game's lobby
  await openPage(second, `${server.url}/spy/`);
  await second.waitForFunction(() => account && Site.socket.connected);
  await second.evaluate(() => send('create'));
  await visible(second, '#lobby');
  const before = stored();
  await openDeletion(page);
  assert.match(await page.locator('#deleteForm').innerText(), /can't be undone[^]*Tables go to their next member[^]*14 days/);
  await page.locator('#deleteForm .ghost').click();
  assert.equal(await page.locator('#deleteSheet').isVisible(), false);
  await page.click('#deleteBtn');
  await page.fill('#deleteForm [name="password"]', 'not it');
  await page.click('#deleteForm .danger');
  await page.waitForFunction(() => /wrong/.test(document.querySelector('#toast').textContent));
  assert.equal(await page.locator('#deleteSheet').isVisible(), true);
  assert.ok((await post('me', undefined, page.token)).ok, 'the account is still there');
  assert.ok(before.includes('Bertram') && before.includes('robson@example.com'));

  await page.fill('#deleteForm [name="password"]', 'secret1');
  await page.click('#deleteForm .danger');
  await visible(page, '#authCard');
  await page.waitForFunction(() => /is deleted/.test(document.querySelector('#toast').textContent));
  assert.equal(await page.locator('.overlay:not(.hidden)').count(), 0);
  // the other tab as well, and nothing is left in the browser to come back with
  await visible(second, '#authCard');
  assert.deepEqual(await second.evaluate(() => ['mafia.auth', 'spy.session', 'site.hadAccount'].map(k => localStorage.getItem(k))), [null, null, null]);
  assert.equal((await post('me', undefined, page.token)).ok, false);
  assert.equal((await post('login', { username: 'Robson', password: 'secret1' })).ok, false);
  const now = stored();
  for (const word of ['Robson', 'Bertram', 'robson@example.com', IDS.rob]) assert.ok(!now.includes(word), `${word} is still stored`);

  // the others: gone from the lists, the game still there under another name, in the reader's language
  assert.deepEqual((await post('leaderboard', undefined, cleo.token)).users.map(u => u.username).sort(), ['Ada', 'Cleo', 'Dina']);
  assert.equal((await post('tables', undefined, cleo.token)).tables[0].isOwner, true);
  await cleo.click('#profileBtn');
  await cleo.click('[data-ptab="account"]');
  await cleo.click('#myArchiveBtn');
  await visible(cleo, '#archiveBody');
  await cleo.waitForFunction(() => document.querySelector('#archiveBody').textContent.includes('Удалённый игрок'));
  assert.doesNotMatch(await cleo.locator('#archiveBody').innerText(), /Deleted player|Bertram/);
  for (const p of [page, second, cleo]) await p.context().close();
  assert.deepEqual([...page.errors, ...cleo.errors], []);
});

test('a guest types the name, and not while a game is running', { timeout: 90000 }, async () => {
  const page = await guest(browser, server, 'Gustav', 'phone');
  await openPage(page, `${server.url}/mafia/`);
  await page.waitForFunction(() => account && Site.socket.connected);
  await page.evaluate(() => send('create', { withBots: true, lang: 'en' }));
  await visible(page, '#game');
  const code = await page.evaluate(() => state.code);
  const token = await page.evaluate(() => localStorage.getItem('mafia.auth'));
  assert.equal((await post('account/delete', { name: 'Gustav' }, token)).error.key, 'err.delete.playing');
  await openPage(page, server.url);
  await visible(page, '#playCard');
  await page.waitForTimeout(500);
  await clearDialogs(page);
  await openDeletion(page);
  assert.equal(await page.locator('#deleteForm .danger').count(), 0, 'nothing to press');
  assert.match(await page.locator('#deleteForm a').getAttribute('href'), new RegExp(`room=${code}`));
  // on a stream the code stays hidden, and the way back to the game works all the same
  await page.evaluate(() => localStorage.setItem('mafia.streamer', 'on'));
  await openPage(page, server.url);
  await visible(page, '#playCard');
  await openDeletion(page);
  assert.ok(!(await page.locator('#deleteForm').innerHTML()).replace(/data-room-link="[^"]*"/, '').includes(code));
  await page.click('#deleteForm a');
  await visible(page, '#game');
  await page.evaluate(() => send('leave'));
  await openPage(page, server.url);
  await visible(page, '#playCard');
  await openDeletion(page);
  await page.fill('#deleteForm [name="name"]', 'Gus');
  await page.click('#deleteForm .danger');
  await page.waitForFunction(() => /not the name/.test(document.querySelector('#toast').textContent));
  await page.fill('#deleteForm [name="name"]', 'gustav');
  await page.click('#deleteForm .danger');
  await visible(page, '#authCard');
  assert.ok(!stored().includes('Gustav'));
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('nobody deletes someone else, but an admin does, with the name typed; the last admin stays', { timeout: 90000 }, async () => {
  const [ada, dina] = [await signedIn('Ada', { viewport: SIZES.desktop }), await login('Dina')];
  const cleo = { userId: IDS.cleo, name: 'Cleo' };
  const refused = async (p, body, token) => (await post(p, body, token)).error?.key;
  assert.equal(await refused('account/delete', { password: 'secret1' }), 'err.loginRequired');
  assert.equal(await refused('admin/delete', cleo), 'err.loginRequired');
  assert.equal(await refused('admin/delete', cleo, dina), 'err.adminOnly');
  assert.equal(await refused(`admin/delete/${IDS.cleo}`, undefined, dina), 'err.adminOnly');
  assert.equal(await refused('account/delete', { ...cleo, name: 'Dina' }, dina), 'err.badPassword', "whose it is comes from the login, and Dina's needs her password");
  assert.equal(await refused('admin/delete', { ...cleo, name: 'Dina' }, ada.token), 'err.delete.name');
  assert.equal(await refused('admin/delete', { userId: IDS.ada, name: 'Ada' }, ada.token), 'err.invalidTarget');
  assert.equal(await refused('account/delete', { password: 'secret1' }, ada.token), 'err.delete.lastAdmin');
  assert.ok(await login('Cleo') && await login('Ada'), 'all of them are still there');

  await openDeletion(ada);
  assert.match(await ada.locator('#deleteForm').innerText(), /only admin/);
  await ada.click('#deleteForm .ghost');
  await ada.click('#adminBtn');
  await ada.click('[data-admin-tab="users"]');
  assert.equal(await ada.locator(`[data-user="${IDS.ada}"] [data-delete]`).count(), 0);
  await ada.click(`[data-user="${IDS.cleo}"] [data-delete]`);
  await visible(ada, '#deleteSheet');
  assert.match(await ada.locator('#deleteForm').innerText(), /cleo@example\.com/, 'to check who asks');
  await ada.fill('#deleteForm [name="name"]', 'Cleo');
  await ada.click('#deleteForm .danger');
  await ada.locator(`[data-user="${IDS.cleo}"]`).waitFor({ state: 'detached' });
  assert.equal(await login('Cleo'), undefined);
  assert.deepEqual(ada.errors, []);
  await ada.context().close();
});

test('the confirmation fits narrow phones in both languages', { timeout: 90000 }, async () => {
  for (const [locale, width] of [['en-US', 320], ['ru-RU', 320], ['en-US', 390], ['ru-RU', 390]]) {
    const page = await signedIn('Dina', { locale, viewport: { width, height: 700 } });
    await page.click('#profileBtn');
    await page.click('[data-ptab="account"]');
    await page.locator('#deleteBtn').scrollIntoViewIfNeeded();
    await page.click('#deleteBtn');
    await visible(page, '#deleteSheet');
    const size = await page.evaluate(() => {
      const off = [...document.querySelectorAll('#deleteSheet *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.left < 0 || r.right > innerWidth); });
      const form = document.querySelector('#deleteForm');
      return { lang: document.documentElement.lang, off: off.map(e => e.outerHTML.slice(0, 80)), sideways: form.scrollWidth - form.clientWidth };
    });
    assert.deepEqual(size, { lang: locale.slice(0, 2), off: [], sideways: 0 });
    await page.locator('#deleteForm .danger').scrollIntoViewIfNeeded();
    const button = await page.locator('#deleteForm .danger').boundingBox();
    assert.ok(button.y + button.height <= 700, 'the last button can be reached');
    await page.context().close();
  }
});
