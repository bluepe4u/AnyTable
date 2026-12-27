'use strict';

// The game pages tell streamers about streamer mode, and Mafia's steps work in a real game against
// bots: nothing secret is in the game window. PICTURES=<folder> also keeps pictures.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, clearDialogs, guest } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

const picture = (target, name) => process.env.PICTURES && target.screenshot({ path: path.join(process.env.PICTURES, `${name}.png`) });

const TITLES = { 'en-US': 'Playing on stream?', 'ru-RU': 'Играете на стриме?' };
for (const [size, viewport] of [['phone', { width: 320, height: 568 }], ['computer', { width: 1280, height: 800 }]]) {
  for (const locale of ['en-US', 'ru-RU']) {
    test(`the steps for streamers are on the games' pages: ${size}, ${locale}`, async () => {
      const context = await browser.newContext({ viewport, locale, reducedMotion: 'reduce' });
      const page = await context.newPage();
      for (const game of ['mafia', 'spy', 'poker', 'kingdoms']) {
        await page.goto(`${server.url}/${game}/`);
        const part = page.locator('#streaming');
        await part.scrollIntoViewIfNeeded();
        assert.equal(await part.locator('h2').textContent(), TITLES[locale]);
        assert.equal(await part.locator('li').count(), 4);
        assert.equal(await page.evaluate(() => Math.max(innerWidth, document.documentElement.scrollWidth) - innerWidth), 0, 'the page fits');
        await picture(part, `streaming-${game}-${size}-${locale}`);
      }
      await context.close();
    });
  }
}

// A streamer on their own page: streamer mode on, a room with three bots, the first night. Every
// player has a night move, so the game waits for the streamer's.
async function firstNight(name, options) {
  const page = await guest(browser, server, name, 'desktop', { reducedMotion: 'reduce', ...options });
  // Firefox and WebKit don't let a test read the clipboard: keep what the page copies
  await page.context().addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
  });
  await page.goto(`${server.url}/mafia/`);
  await page.locator('#createBtn').waitFor();
  await clearDialogs(page);

  // step 1: streamer mode, in the gear menu
  await page.click('#settingsBtn');
  await page.click('#streamerBtn');
  assert.equal(await page.locator('#streamerBtn').getAttribute('aria-pressed'), 'true');
  await picture(page, 'streamer-1-menu');
  await page.click('#settingsBtn');

  // step 2: a room. Its code is hidden, and the link can still be copied
  await page.click('#createBtn');
  await page.locator('#lobby').waitFor();
  await clearDialogs(page);
  const code = await page.evaluate(() => state.code);
  assert.equal((await page.locator('body').innerText()).includes(code), false, 'no room code on the page');
  assert.equal(page.url().includes(code), false, 'no room code in the address');
  await page.click('#copyLink');
  assert.ok((await page.evaluate(() => window.copied)).includes(code), 'the copied link opens the room');
  await picture(page, 'streamer-2-lobby');

  for (let n = 2; n <= 4; n++) {
    await page.click('#addBot');
    await page.waitForFunction(count => state.players.length === count, n);
  }
  await page.evaluate(() => send('settings', { roleCounts: { mafia: 1, cop: 1, doctor: 1, hooker: 1 } }));
  await page.waitForFunction(() => state.roleCounts.hooker === 1 && !state.roleCountsError);
  await page.click('#startBtn');
  await page.locator('#game').waitFor();
  await page.waitForFunction(() => state.phase === 'night' && state.night.hasAction);
  // the bots' moves redraw the role card: wait until they are done
  await page.evaluate(() => new Promise(done => {
    let quiet = setTimeout(done, 2500);
    new MutationObserver(() => { clearTimeout(quiet); quiet = setTimeout(done, 2500); }).observe(document.querySelector('#roleCard'), { childList: true });
  }));
  return page;
}

for (const [how, press, options] of [
  ['the mouse', page => page.click('#secretBtn')],
  ['a finger', page => page.tap('#secretBtn'), { hasTouch: true }],
  ['the keyboard', page => page.press('#secretBtn', 'Enter')],
]) {
  test(`the steps work with ${how}: the role and the night move are only in the secret window`, async () => {
    const page = await firstNight(`Streamer ${how.split(' ')[1]}`, options);

    // step 3: the secret window, from the role card
    const role = await page.evaluate(() => t(`role.${state.me.role}`));
    assert.equal(await page.locator('#reveal').isVisible(), false, 'no role is dealt on the stream');
    assert.equal((await page.locator('#roleCard').innerText()).includes(role), false, 'no role on the role card');
    const [secret] = await Promise.all([page.waitForEvent('popup', { timeout: 10000 }), press(page)]);
    await secret.locator('#sRole').getByText(role, { exact: true }).first().waitFor();

    // step 4: the night move is made there
    assert.deepEqual(await page.locator('#phasePanel button').evaluateAll(all => all.map(b => b.id)), ['secretNightBtn'], 'no night moves in the game window');
    await picture(page, 'streamer-3-game');
    await picture(secret, 'streamer-4-secret');
    await secret.locator('[data-s-night]').first().click();
    await page.waitForFunction(() => state.phase !== 'night' || state.night.myTarget);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}
