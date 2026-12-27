'use strict';

// Mafia's big message for a new phase waits while the player's own role card is open.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

/** The host's phone in a running game with four bots that make no moves. */
async function play(t, name) {
  const page = await guest(browser, server, name, 'phone');
  t.after(async () => {
    await page.context().close();
    assert.deepEqual(page.errors, []);
  });
  // after every change of the page: which messages were shown, and was one over the role card?
  await page.addInitScript(() => {
    window.shown = [];
    window.both = false;
    addEventListener('DOMContentLoaded', () => {
      const message = document.querySelector('#phaseCard'), card = document.querySelector('#reveal');
      const open = el => !el.classList.contains('hidden');
      let was = false;
      new MutationObserver(() => {
        if (open(message) && !was) shown.push(document.querySelector('#phaseCardTitle').textContent);
        was = open(message);
        if (was && open(card)) both = true;
      }).observe(document.body, { attributes: true, attributeFilter: ['class'], subtree: true });
    });
  });
  await page.goto(`${server.url}/mafia/`);
  await page.locator('#createBtn').waitFor();
  await clearDialogs(page);
  await page.click('#createBtn');
  await page.locator('#lobby').waitFor();
  const code = await page.evaluate(() => state.code);
  await server.room(code, room => { room.nightAction = room.endSpeech = room.vote = () => {}; });
  for (let i = 0; i < 4; i++) await page.evaluate(() => send('addBot'));
  await page.evaluate(() => send('start'));
  await page.locator('#reveal').waitFor();
  return {
    page,
    is: phase => page.waitForFunction(p => state.phase === p, phase),
    seen: () => page.evaluate(() => ({ shown, both })),
    morning: () => server.room(code, room => { room.resolveNight(); }),
    vote: () => server.room(code, room => { room.beginVote(); }),
    end: () => server.room(code, room => {
      for (const p of room.players) if (p.role === 'mafia') p.alive = false;
      room.checkWin();
    }),
  };
}

for (const turned of [false, true]) {
  test(`the morning message waits for a role card that is open and ${turned ? 'turned over' : 'not turned over yet'}`, async t => {
    const { page, is, seen, morning } = await play(t, turned ? 'Turned' : 'Closed');
    if (turned) await page.click('#revealCard');
    await morning();
    await is('speech');
    assert.deepEqual(await seen(), { shown: [], both: false });
    if (!turned) await page.click('#revealCard');
    await page.click('#revealDone');
    await page.locator('#phaseCard').waitFor();
    assert.equal(await page.textContent('#phaseCardSub'), 'Morning 1: nobody died last night.');
    await page.locator('#phaseCard').waitFor({ state: 'hidden' });
    assert.deepEqual(await seen(), { shown: ['Morning 1'], both: false });
  });
}

test('after two changes of the phase only the latest message comes', async t => {
  const { page, is, seen, morning, vote } = await play(t, 'Two');
  await morning();
  await is('speech');
  await vote();
  await is('vote');
  await page.click('#revealCard');
  await page.click('#revealDone');
  await page.locator('#phaseCard').waitFor();
  assert.deepEqual(await seen(), { shown: ['Who should leave the town?'], both: false });
});

test('a game that ends meanwhile shows its end, and the next game nothing old', async t => {
  const { page, is, seen, morning, end } = await play(t, 'End');
  await morning();
  await is('speech');
  await end();
  await is('ended');
  await page.locator('#phaseCard').waitFor();
  assert.deepEqual(await seen(), { shown: ['Town wins!'], both: false });
  await page.locator('#phaseCard').waitFor({ state: 'hidden' });
  await page.evaluate(() => send('restart'));
  await is('lobby');
  await page.evaluate(() => send('start'));
  await page.locator('#reveal').waitFor();
  await page.click('#revealCard');
  await page.click('#revealDone');
  assert.deepEqual(await seen(), { shown: ['Town wins!'], both: false });
});

test('with the role card closed, every message comes at once', async t => {
  const { page, seen, morning, vote } = await play(t, 'Usual');
  await page.click('#revealCard');
  await page.click('#revealDone');
  assert.deepEqual(await seen(), { shown: [], both: false });
  await morning();
  await page.locator('#phaseCard').waitFor();
  await page.locator('#phaseCard').waitFor({ state: 'hidden' });
  await vote();
  await page.locator('#phaseCard').waitFor();
  assert.deepEqual(await seen(), { shown: ['Morning 1', 'Who should leave the town?'], both: false });
});
