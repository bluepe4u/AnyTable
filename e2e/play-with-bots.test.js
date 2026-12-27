'use strict';

// A visitor alone, on a phone: a name, "Play with bots", and the game runs. In the lobby the host adds
// and removes bots. PICTURES=<folder> also keeps a picture of every step.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, clearDialogs, guest } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

const PLAYERS = { mafia: 6, tycoon: 4, spy: 5, kingdoms: 4, poker: 5 };
const picture = (page, name) => process.env.PICTURES && page.screenshot({ path: path.join(process.env.PICTURES, `${name}.png`) });
const fits = async (page, what) => assert.equal(await page.evaluate(() => Math.max(innerWidth, document.documentElement.scrollWidth) - innerWidth), 0, `${what} fits the phone`);

for (const [i, game] of Object.keys(PLAYERS).entries()) {
  test(`${game}: a new visitor is in a game with bots within 30 seconds`, async () => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'en-US', reducedMotion: 'reduce', extraHTTPHeaders: { 'X-Forwarded-For': `10.9.0.${i + 1}` },
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const from = Date.now();
    await page.goto(`${server.url}/${game}/`);
    if (game === 'poker') await page.click('#askBox button.primary'); // 18 or older
    await page.fill('#authUser', `Visitor ${i}`);
    await page.click('#authSubmit');
    await page.locator('#botsBtn').waitFor();
    await clearDialogs(page);
    await picture(page, `${game}-home`);
    await fits(page, 'the welcome screen');
    await page.click('#botsBtn');
    await page.locator('#game').waitFor();
    assert.ok(Date.now() - from < 30000, 'within 30 seconds');
    const players = await page.evaluate(() => state.players);
    assert.equal(players.length, PLAYERS[game]);
    assert.equal(players.filter(p => p.bot && /^Bot /.test(p.name)).length, PLAYERS[game] - 1);
    const code = await page.evaluate(() => state.code);
    await page.waitForTimeout(3500);
    await picture(page, `${game}-game`);
    await fits(page, 'the game');
    // the results say that the game doesn't count, and no one offers to keep it
    if (game === 'poker') {
      // the visitor ends the session and folds whenever the bots have played on to them
      await page.evaluate(() => send('finish'));
      await page.waitForFunction(() => {
        if (state.game.hand?.options && state.phase === 'playing') send('act', { type: 'fold' });
        return state.phase === 'ended';
      }, null, { polling: 300, timeout: 60000 });
      await page.locator('#results:not(.hidden)').waitFor();
      await page.locator('#results').getByText("doesn't count for stats").waitFor();
      await picture(page, `${game}-results`);
      await page.click('#resultsClose');
      await page.waitForTimeout(3500);
      assert.equal(await page.locator('#saveSheet:not(.hidden)').count(), 0);
    } else {
      // leaving takes the room with it: only bots were left
      await page.evaluate(() => send('leave'));
      const { path: found } = await (await page.request.get(`${server.url}/api/whereis?code=${code}`)).json();
      assert.equal(found, null);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${game}: the host adds and removes bots in the lobby, in Russian on the narrowest phone`, async () => {
    const page = await guest(browser, server, `Хозяин ${i}`, 'phone', { viewport: { width: 320, height: 568 }, locale: 'ru-RU', reducedMotion: 'reduce' });
    await page.context().addInitScript(() => localStorage.setItem('pk.age18', '1'));
    await page.goto(`${server.url}/${game}/`);
    await page.locator('#createBtn').waitFor();
    await clearDialogs(page);
    await page.click('#createBtn');
    await page.locator('#lobby').waitFor();
    await clearDialogs(page);
    assert.equal(await page.locator('#botsNote').isVisible(), false);
    for (let n = 2; n <= 4; n++) {
      await page.click('#addBot');
      await page.waitForFunction(count => state.players.length === count, n);
    }
    assert.match(await page.locator('#lobbyPlayers li').nth(1).textContent(), /Бот /);
    // the list is drawn anew with every bot, so the picture may still be loading
    await page.locator('#lobbyPlayers li').nth(1).scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('#lobbyPlayers li:nth-child(2) img.avatar')?.naturalWidth > 0);
    assert.equal(await page.locator('#lobbyPlayers li').nth(1).locator('[data-rename]').count(), 0);
    await page.locator('#botsNote').waitFor();
    await page.locator('#botsNote').scrollIntoViewIfNeeded();
    await picture(page, `${game}-lobby`);
    await fits(page, 'the lobby');
    await page.locator('#lobbyPlayers [data-kick]').last().click();
    await page.waitForFunction(() => state.players.length === 3);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}
