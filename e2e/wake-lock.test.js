'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

// A browser can drop the lock itself when the tab goes into the background. Safari (mode 'pressed')
// grants one only just after a press.
function fakeWakeLock(mode) {
  const locks = new Set();
  const requests = [];
  let hidden = false, pressed = false;
  addEventListener('pointerup', () => { pressed = true; setTimeout(() => { pressed = false; }); }, true);
  Object.defineProperty(document, 'hidden', { get: () => hidden });
  Object.defineProperty(document, 'visibilityState', { get: () => hidden ? 'hidden' : 'visible' });
  window.wake = {
    releases: 0,
    status: () => ({ requests, held: locks.size }),
    pressed: () => pressed,
    drop: () => { for (const lock of locks) lock.release(); },
    hide(value) {
      hidden = value;
      if (hidden) wake.drop();
      document.dispatchEvent(new Event('visibilitychange'));
    },
  };
  async function request(type) {
    requests.push(type);
    if (mode === 'refused' || (mode === 'pressed' && !pressed)) throw new DOMException('Low battery', 'NotAllowedError');
    if (mode === 'late') await new Promise(resolve => { wake.grant = resolve; });
    const lock = new EventTarget();
    lock.released = false;
    lock.release = async () => {
      if (!locks.delete(lock)) return;
      wake.releases++;
      lock.released = true;
      lock.dispatchEvent(new Event('release'));
    };
    locks.add(lock);
    return lock;
  }
  Object.defineProperty(navigator, 'wakeLock', { value: mode === 'missing' ? undefined : { request } });
}

// A player in the lobby: of a new room, or of the one with this code.
async function lobby(t, game, mode = 'normal', code = '') {
  const page = await guest(browser, server, game + mode, 'phone', { reducedMotion: 'reduce' });
  t.after(async () => {
    await page.context().close();
    assert.deepEqual(page.errors, []);
  });
  page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
  page.on('request', r => { if (new URL(r.url()).pathname === '/api/err') page.errors.push(r.url()); });
  await page.addInitScript(fakeWakeLock, mode);
  await page.goto(`${server.url}/${game}/${code && `?room=${code}`}`);
  if (!code) {
    await page.locator('#createBtn').waitFor();
    await clearDialogs(page);
    await check(page, 'home', 0, 0);
    await page.click('#createBtn');
  }
  await page.locator('#lobby').waitFor();
  await clearDialogs(page);
  await check(page, 'lobby', 0, 0);
  return page;
}

// a press that does nothing in the game
const press = async page => {
  await page.touchscreen.tap(195, 3);
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve))); // it's over before anything else happens
};

async function check(page, phase, count, held) {
  await page.waitForFunction(p => document.body.dataset.phase === p, phase);
  assert.deepEqual(await page.evaluate(() => wake.status()), { requests: Array(count).fill('screen'), held }, phase);
}

test('Mafia spectators keep one lock through night, speech and vote, then leave', async t => {
  const page = await lobby(t, 'mafia');
  await page.evaluate(async () => {
    await send('watch', { on: true });
    for (let i = 0; i < 4; i++) await send('addBot');
    // No one acts on the first night. The host controls when it ends.
    await send('settings', { firstNightKill: false, roleCounts: { mafia: 1, cop: 0, doctor: 0, hooker: 0 } });
    await send('start');
  });
  await check(page, 'night', 1, 1);
  assert.equal(await page.evaluate(() => state.me.spectator), true);
  await page.evaluate(() => send('forceEndNight'));
  await check(page, 'speech', 1, 1);
  await page.evaluate(() => send('skipToVote'));
  await check(page, 'vote', 1, 1);
  await page.click('#leaveBtn');
  await page.click('#askYes');
  await check(page, 'home', 1, 0);
});

test('Tycoon renews a dropped lock when the player returns to a running game or presses something', async t => {
  const page = await lobby(t, 'tycoon');
  await page.click('#addBot');
  await page.click('#startBtn');
  await check(page, 'playing', 1, 1);
  await page.evaluate(() => { for (let i = 0; i < 20; i++) render(); });
  await check(page, 'playing', 1, 1);
  await page.evaluate(() => wake.hide(true));
  await check(page, 'playing', 1, 0);
  await page.evaluate(() => wake.hide(false));
  await check(page, 'playing', 2, 1);
  // the browser takes it back while the game is in view: the next press asks once more
  await page.evaluate(() => { wake.drop(); render(); });
  await check(page, 'playing', 2, 0);
  await press(page);
  await check(page, 'playing', 3, 1);
  await press(page);
  await check(page, 'playing', 3, 1);
  await page.evaluate(() => send('resign'));
  await check(page, 'ended', 3, 0);
  await page.evaluate(() => { wake.hide(true); wake.hide(false); });
  await press(page);
  await check(page, 'ended', 3, 0);
});

test('Tycoon asks again on the next press if the lock needs one, as in Safari', async t => {
  const host = await lobby(t, 'tycoon');
  const page = await lobby(t, 'tycoon', 'pressed', await host.evaluate(() => state.code));
  await press(page);
  await page.waitForFunction(() => !wake.pressed()); // a slow browser may still count that press
  await host.click('#startBtn');
  await check(page, 'playing', 1, 0); // the game began without a press on this phone
  await press(page);
  await check(page, 'playing', 2, 1);
  await press(page);
  await check(page, 'playing', 2, 1);
  await host.evaluate(() => send('resign'));
  await check(page, 'ended', 2, 0);
  await press(page);
  await check(page, 'ended', 2, 0);
});

for (const mode of ['late', 'missing', 'refused']) {
  test(`Tycoon plays to the end with a ${mode} wake lock`, async t => {
    const page = await lobby(t, 'tycoon', mode);
    let count = mode === 'missing' ? 0 : 1;
    await page.click('#addBot');
    await page.click('#startBtn');
    await check(page, 'playing', count, 0);
    await page.evaluate(() => { for (let i = 0; i < 20; i++) render(); });
    for (let i = 0; i < 3; i++) {
      await press(page);
      if (mode === 'refused') count++; // one request for each press
      await check(page, 'playing', count, 0);
    }
    await page.evaluate(() => send('resign'));
    await check(page, 'ended', count, 0);
    if (mode === 'late') {
      await page.evaluate(() => wake.grant());
      await check(page, 'ended', 1, 0);
      assert.equal(await page.evaluate(() => wake.releases), 1, 'the late grant was released');
    }
  });
}
