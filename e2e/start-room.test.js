'use strict';

// "Start a room" on the home page: pick a game, and its lobby opens with nothing else to press.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

const adult = page => page.context().addInitScript(() => localStorage.setItem('pk.age18', '1'));
async function home(t, size = 'desktop', options = {}) {
  const page = await guest(browser, server, 'Danil', size, { reducedMotion: 'reduce', ...options });
  t.after(() => page.context().close());
  await page.goto(server.url + '/');
  await page.locator('#createBtn').waitFor();
  return page;
}
const game = (page, id) => page.locator(`#newRoom [data-path="/${id}/"]`);
/** The lobby is open and the player is its host. Returns the room's code. */
async function lobby(page, id) {
  await page.waitForURL(`**/${id}/**`);
  await page.locator('#lobby').waitFor();
  assert.deepEqual(await page.evaluate(() => [state.players.length, isHost()]), [1, true]);
  return page.evaluate(() => state.code);
}
const rooms = page => page.evaluate(async () => (await (await fetch('/api/active', { headers: { Authorization: `Bearer ${store.get(AUTH_KEY)}` } })).json()).rooms.length);

for (const [i, id] of ['mafia', 'poker', 'spy', 'tycoon', 'kingdoms'].entries()) {
  test(`${id}: two presses lead to the lobby, and a reload opens no second room`, async t => {
    const phone = i % 2 === 1;
    const page = await home(t, phone ? 'phone' : 'desktop', { locale: phone ? 'ru-RU' : 'en-US' });
    await adult(page);
    const press = selector => (phone ? selector.tap() : selector.click());
    await press(page.locator('#createBtn'));
    await press(game(page, id));
    const code = await lobby(page, id);
    await page.reload();
    assert.equal(await lobby(page, id), code);
    assert.equal(await rooms(page), 1);
  });
}

// The game's page finds the seat saved in the room before. Whichever answer is late, the new room wins.
for (const [i, id] of ['mafia', 'poker', 'spy', 'tycoon', 'kingdoms'].entries()) {
  const late = i % 2 ? '**/socket.io/**' : '**/api/me';
  test(`${id}: a new room opens also while a seat in another is saved (${late} is late)`, async t => {
    const page = await home(t);
    await adult(page);
    const start = async () => { await page.click('#createBtn'); await game(page, id).click(); return lobby(page, id); };
    const first = await start();
    await page.goto(server.url + '/');
    await page.locator('#activeGames a').waitFor();
    await page.route(late, async route => { await new Promise(r => setTimeout(r, 500)); await route.continue(); });
    await start();
    await page.waitForTimeout(700); // an answer that comes after the lobby must not lead back
    assert.notEqual(await page.evaluate(() => state.code), first);
    assert.equal(await rooms(page), 2);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });
}

test('with the keyboard: Escape closes the window, Enter opens the room', async t => {
  const page = await home(t);
  await page.focus('#createBtn');
  await page.keyboard.press('Enter');
  await page.locator('#newRoom').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#newRoom').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'createBtn');
  await page.keyboard.press('Enter');
  await game(page, 'spy').focus();
  await page.keyboard.press('Enter');
  await lobby(page, 'spy');
});

test('the window closes with its button and with a press beside it', async t => {
  const page = await home(t);
  for (const close of [() => page.click('#newRoom .sheet-head button'), () => page.mouse.click(5, 5)]) {
    await page.click('#createBtn');
    await page.locator('#newRoom').waitFor();
    await close();
    await page.locator('#newRoom').waitFor({ state: 'hidden' });
  }
  assert.equal(await rooms(page), 0);
});

test('the games below still lead to their pages, not to a room', async t => {
  const page = await home(t);
  await page.locator('.mat[data-game="spy"]').click();
  await page.waitForURL('**/spy/');
  await page.locator('#createBtn').waitFor();
  assert.equal(await rooms(page), 0);
});

test('poker opens the room only after the question about age', async t => {
  const page = await home(t);
  const answer = async button => {
    await page.click('#createBtn');
    await game(page, 'poker').click();
    await page.waitForURL('**/poker/');
    await page.locator('#askBox').waitFor();
    assert.equal(await rooms(page), 0);
    await page.click(button);
  };
  await answer('#askNo');
  await page.waitForURL(server.url + '/');
  await page.locator('#createBtn').waitFor();
  assert.equal(await rooms(page), 0);
  await answer('#askYes');
  await lobby(page, 'poker');
});

for (const [width, height] of [[320, 520], [390, 664], [740, 360], [820, 1180], [1440, 900]]) {
  test(`all five games fit in the window at ${width} by ${height}`, async t => {
    const page = await home(t, 'desktop', { viewport: { width, height }, locale: 'ru-RU' });
    await page.click('#createBtn');
    await game(page, 'kingdoms').waitFor();
    const wrong = await page.evaluate(() => {
      const box = el => el.getBoundingClientRect(), body = document.querySelector('#newRoom .sheet-body'), out = [];
      if (body.scrollHeight > body.clientHeight) out.push(`scrolls by ${body.scrollHeight - body.clientHeight}`);
      for (const b of document.querySelectorAll('.nr-game')) {
        const range = document.createRange(), [name, players] = ['b', 'span'].map(s => { range.selectNodeContents(b.querySelector(s)); return range.getBoundingClientRect(); });
        const own = box(b), what = b.dataset.path;
        for (const r of [name, players]) if (r.left < own.left || r.right > own.right || r.bottom > own.bottom) out.push(`${what} is cut`);
        if (name.right > players.left && players.right > name.left && name.bottom > players.top + 6 && players.bottom > name.top + 6) out.push(`${what}: its words overlap`);
        if (own.bottom > innerHeight || own.height < 44) out.push(`${what} is out of reach`);
      }
      return out;
    });
    assert.deepEqual(wrong, []);
  });
}
