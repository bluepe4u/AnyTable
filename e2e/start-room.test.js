'use strict';

// "Start a room" on the home page: the games come close, one of them in front, and a press opens its lobby.
// Without a graphics card there are tiles with pictures; ?3d draws the live mats anyway.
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
const GAMES = ['mafia', 'poker', 'spy', 'tycoon', 'kingdoms'];
const front = page => page.evaluate(() => document.querySelector('.nr-game.front').dataset.path.slice(1, -1));
/** Opens the choice, brings `id` to the front with the arrow and starts the room. `press` is a click or a tap. */
async function start(page, id, press = l => l.click()) {
  await press(page.locator('#createBtn'));
  await page.locator('#newRoom').waitFor();
  assert.equal(await front(page), 'mafia');
  for (let i = 0; i < GAMES.indexOf(id); i++) await press(page.locator('#newRoomNext'));
  assert.equal(await front(page), id);
  await press(page.locator('#newRoomGo'));
}
/** The lobby is open and the player is its host. Returns the room's code. */
async function lobby(page, id) {
  await page.waitForURL(`**/${id}/**`);
  await page.locator('#lobby').waitFor();
  assert.deepEqual(await page.evaluate(() => [state.players.length, isHost()]), [1, true]);
  return page.evaluate(() => state.code);
}
const rooms = page => page.evaluate(async () => (await (await fetch('/api/active', { headers: { Authorization: `Bearer ${store.get(AUTH_KEY)}` } })).json()).rooms.length);

for (const [i, id] of GAMES.entries()) {
  test(`${id}: from the home page to the lobby, and a reload opens no second room`, async t => {
    const phone = i % 2 === 1;
    const page = await home(t, phone ? 'phone' : 'desktop', { locale: phone ? 'ru-RU' : 'en-US' });
    await adult(page);
    await start(page, id, phone ? l => l.tap() : undefined);
    const code = await lobby(page, id);
    await page.reload();
    assert.equal(await lobby(page, id), code);
    assert.equal(await rooms(page), 1);
  });
}

// The game's page finds the seat saved in the room before. Whichever answer is late, the new room wins.
for (const [i, id] of GAMES.entries()) {
  const late = i % 2 ? '**/socket.io/**' : '**/api/me';
  test(`${id}: a new room opens also while a seat in another is saved (${late} is late)`, async t => {
    const page = await home(t);
    await adult(page);
    await start(page, id);
    const first = await lobby(page, id);
    await page.goto(server.url + '/');
    await page.locator('#activeGames a').waitFor();
    await page.route(late, async route => { await new Promise(r => setTimeout(r, 500)); await route.continue(); });
    await start(page, id);
    await lobby(page, id);
    await page.waitForTimeout(700); // an answer that comes after the lobby must not lead back
    assert.notEqual(await page.evaluate(() => state.code), first);
    assert.equal(await rooms(page), 2);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });
}

test('with the keyboard: arrows turn, Escape goes back, Enter opens the room', async t => {
  const page = await home(t);
  const isOpen = () => page.locator('#newRoom').isVisible();
  await page.focus('#createBtn');
  await page.keyboard.press('Enter');
  await page.locator('#newRoom').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'newRoomGo');
  for (const [key, id] of [['ArrowLeft', 'mafia'], ['ArrowRight', 'poker'], ['ArrowRight', 'spy'], ['End', 'kingdoms'], ['ArrowRight', 'kingdoms'], ['ArrowLeft', 'tycoon'], ['Home', 'mafia'], ['ArrowRight', 'poker']]) {
    await page.keyboard.press(key);
    assert.equal(await front(page), id, key);
  }
  assert.match(await page.textContent('#newRoomNow'), /^Poker 2–9 players/); // what a screen reader says
  await page.keyboard.press('Escape');
  await page.locator('#newRoom').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'createBtn');
  await page.keyboard.press('Enter');
  await page.locator('#newRoom').waitFor();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.ok(await isOpen());
  await page.keyboard.press('Enter');
  await lobby(page, 'spy');
});

test('sideways: a finger, a game beside the one in front, a drag and the wheel', async t => {
  const page = await home(t);
  await page.click('#createBtn');
  await page.locator('#newRoom').waitFor();
  const inFront = id => page.waitForFunction(id => document.querySelector('.nr-game.front').dataset.path === `/${id}/` && Math.abs(strip.scrollLeft / step() - front) < .02, id);
  await inFront('mafia');
  // what a finger does: the strip scrolls and stops at a game
  await page.evaluate(() => { strip.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' })); strip.scrollLeft = step() * 2; });
  await inFront('spy');
  const beside = async i => { const r = await page.locator('.nr-game').nth(i).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  await page.mouse.click(...await beside(3));
  await inFront('tycoon');
  const [x, y] = await beside(3);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 3 });
  await page.mouse.move(x + 150, y, { steps: 3 });
  await page.mouse.up();
  await inFront('spy');
  await page.mouse.wheel(0, 100);
  await inFront('tycoon');
  assert.equal(await page.evaluate(() => scrollY), 0); // the page behind didn't move
  await page.mouse.click(...await beside(3)); // the one in front
  await lobby(page, 'tycoon');
});

test('the cross leads back to the page, and nothing was opened', async t => {
  const page = await home(t, 'phone');
  await page.locator('#createBtn').tap();
  await page.locator('#newRoomNext').tap();
  await page.locator('#newRoomClose').tap();
  await page.locator('#newRoom').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.home-play')).opacity === '1');
  assert.equal(await rooms(page), 0);
  // the page's own row of games stands at the one seen last, and the choice starts there
  assert.ok(await page.evaluate(() => document.querySelector('.mats').scrollLeft) > 100);
  await page.locator('#createBtn').tap();
  await page.locator('#newRoom').waitFor();
  assert.equal(await front(page), 'poker');
});

test('with its animations on, a press at once still opens the right room', async t => {
  const page = await home(t, 'desktop', { reducedMotion: 'no-preference' });
  await page.click('#createBtn');
  for (const id of ['#newRoomNext', '#newRoomNext', '#newRoomNext', '#newRoomBack', '#newRoomGo']) await page.locator(id).dispatchEvent('click');
  await lobby(page, 'spy');
});

/** The home page with its live 3D, drawn without a graphics card. */
async function home3d(t, options) {
  const own = browser.browserType().name() === 'chromium'; // the others draw it as they are
  const b = own ? await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }) : browser;
  const page = await guest(b, server, 'Danil', 'desktop', { viewport: { width: 640, height: 480 }, reducedMotion: 'reduce', ...options });
  t.after(() => own ? b.close() : page.context().close());
  await adult(page);
  await page.goto(server.url + '/?3d');
  await page.waitForFunction(() => Site.mats, null, { timeout: 60000 });
  return page;
}
const lose3d = () => document.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();

test('with the live 3D: the mats come into the choice and go back', async t => {
  const page = await home3d(t);
  await page.click('#createBtn');
  await page.locator('#newRoom.live > canvas').waitFor();
  await page.click('#newRoomNext');
  await page.click('#newRoomNext');
  assert.equal(await front(page), 'spy');
  // the mat in front stands in the middle, over its (unseen) tile
  await page.waitForFunction(async () => {
    const [{ lands, T }, { mats }] = await Promise.all(['stage', 'mats'].map(x => import(performance.getEntriesByType('resource').find(r => r.name.includes(`/ds/${x}.js`)).name)));
    return Math.abs(lands(mats[2].m.getWorldPosition(new T.Vector3()))[0] - innerWidth / 2) < 20;
  });
  await page.keyboard.press('Escape');
  await page.locator('#newRoom').waitFor({ state: 'hidden' });
  await page.locator('.home-hero canvas').waitFor({ state: 'attached' }); // with the dialog's close event, a moment later
  await page.click('#createBtn');
  await page.locator('#newRoom.live > canvas').waitFor();
});

for (const when of ['opens', 'is open', 'closes']) {
  test(`the 3D breaks while the choice ${when}: tiles take over, and nothing is stuck`, async t => {
    const page = await home3d(t, { reducedMotion: 'no-preference' });
    const broken = page.evaluate(() => new Promise(done => document.addEventListener('site:flat', () => done(), { once: true })));
    if (when === 'opens') await page.evaluate(`document.querySelector('#createBtn').click(); (${lose3d})()`);
    else {
      await page.click('#createBtn');
      await page.locator('#newRoom.live > canvas').waitFor();
      if (when === 'is open') await page.evaluate(lose3d);
      else {
        await page.evaluate(`document.querySelector('#newRoomClose').click(); (${lose3d})()`);
        await page.locator('#newRoom').waitFor({ state: 'hidden', timeout: 5000 });
        await page.click('#createBtn');
      }
    }
    await broken;
    await page.waitForTimeout(1200); // whatever the opening still waited for is over
    assert.equal(await page.locator('#newRoom canvas').count(), 0);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.front .nr-tile')).opacity), '1');
    assert.equal(await page.evaluate(() => document.querySelector('#newRoom').className), 'new-room flat');
    await page.click('#newRoomNext');
    const id = await front(page);
    await page.click('#newRoomGo');
    await lobby(page, id);
  });
}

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
    await start(page, 'poker');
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
  test(`everything fits at ${width} by ${height}`, async t => {
    const page = await home(t, 'desktop', { viewport: { width, height }, locale: 'ru-RU' });
    await page.click('#createBtn');
    await page.locator('#newRoom').waitFor();
    const wrong = await page.evaluate(() => {
      const box = el => el.getBoundingClientRect(), view = box(document.querySelector('.nr-view')), out = [];
      const outside = (r, w) => r.left < w.left - 1 || r.right > w.right + 1 || r.top < w.top - 1 || r.bottom > w.bottom + 1;
      for (const id of ['newRoomClose', 'newRoomBack', 'newRoomGo', 'newRoomNext']) {
        const r = box(document.getElementById(id));
        if (outside(r, { left: 0, top: 0, right: innerWidth, bottom: innerHeight }) || r.height < 44 || r.width < 44) out.push(`${id} is out of reach`);
      }
      const go = document.getElementById('newRoomGo');
      if (go.scrollWidth > go.clientWidth) out.push('the button is too narrow for its words');
      if (document.querySelector('#newRoom').classList.contains('flat')) for (let i = 0; i < 5; i++) {
        turnTo(i, false);
        const tile = document.querySelector('.front .nr-tile'), own = box(tile);
        if (outside(own, view)) out.push(`tile ${i} is cut`);
        for (const x of tile.children) { const range = document.createRange(); range.selectNodeContents(x); if (x.matches('img') ? outside(box(x), own) : outside(range.getBoundingClientRect(), own)) out.push(`tile ${i}: ${x.tagName} sticks out`); }
      }
      return out;
    });
    assert.deepEqual(wrong, []);
  });
}
