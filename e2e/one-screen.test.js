'use strict';

// Nobody scrolls for what they need: on a computer a lobby and a running game are one screen, on a
// phone the players come before the rules. And what a press aims at stays where it is.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

const LAPTOP = { width: 1366, height: 660 }, PHONE = { width: 390, height: 664 }; // what the browser leaves of the screen
const GAMES = ['mafia', 'poker', 'tycoon', 'spy', 'kingdoms'];

async function lobby(game, bots, viewport, locale = 'en-US') {
  const host = await guest(browser, server, 'Danil', viewport === PHONE ? 'phone' : 'desktop', { viewport, locale, reducedMotion: 'reduce' });
  await host.addInitScript(() => {
    localStorage.setItem('pk.age18', '1');
    const { getContext } = HTMLCanvasElement.prototype; // a device that draws no 3D
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return type === 'webgl2' ? null : getContext.call(this, type, ...rest); };
  });
  await host.goto(`${server.url}/${game}/`);
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.click('#createBtn');
  await host.locator('#lobby').waitFor();
  for (let i = 0; i < bots; i++) await host.evaluate(() => send('addBot', { lang }));
  await host.waitForFunction(n => document.querySelectorAll('#lobby [data-kick]').length === n, bots);
  return host;
}
async function running(game, bots, viewport, locale) {
  const host = await lobby(game, bots, viewport, locale);
  await host.evaluate(() => send('start'));
  await host.locator('#game').waitFor();
  return host;
}
const tooLong = page => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
const bottom = async (page, selector) => page.locator(selector).last().evaluate(e => e.getBoundingClientRect().bottom + scrollY);

for (const game of GAMES) {
  test(`${game}: the lobby is one screen on a laptop, with everybody in reach`, async () => {
    const host = await lobby(game, 5, LAPTOP, 'ru-RU');
    const over = await tooLong(host);
    assert.ok(over <= 12, `${over}px below the screen`);
    assert.ok(await bottom(host, '#lobby [data-kick]') <= LAPTOP.height, 'the last player can be removed without scrolling');

    // all the rules are one press away, and Escape leads back
    await host.click('#openRules');
    await host.locator('#houseRules .sheet').waitFor();
    // and each of its pages shows every setting, none over another
    const pages = await host.locator('#houseRules .tabs button').count();
    for (let page = 0; page < Math.max(pages, 1); page++) {
      if (pages) await host.locator('#houseRules .tabs button').nth(page).click();
      const faults = await host.evaluate(() => {
        const body = document.querySelector('#houseRules .sheet-body'), found = body.scrollHeight - body.clientHeight > 2 ? [`scrolls ${body.scrollHeight - body.clientHeight}px`] : [];
        const all = [...body.querySelectorAll('input, select, button, label')].filter(e => e.checkVisibility() && e.offsetHeight).map(e => [e, e.getBoundingClientRect()]);
        for (const [a, p] of all) for (const [b, q] of all) {
          if (a !== b && !a.contains(b) && !b.contains(a) && Math.min(p.right, q.right) - Math.max(p.left, q.left) > 2 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 2) found.push(`${a.textContent || a.id} lies over ${b.textContent || b.id}`);
        }
        return found;
      });
      assert.deepEqual(faults, [], `the rules, page ${page + 1}`);
    }
    await host.keyboard.press('Escape');
    await host.locator('#houseRules').waitFor({ state: 'hidden' });
    await host.context().close();
  });

  test(`${game}: on a phone the players come before the rules`, async () => {
    const host = await lobby(game, 5, PHONE, 'ru-RU');
    const [last, rules] = [await bottom(host, '#lobby [data-kick]'), await host.locator('.lobby-setup').evaluate(e => e.getBoundingClientRect().top + scrollY)];
    assert.ok(last < rules, `the last player ends at ${last}, the rules begin at ${rules}`);
    const screens = await host.evaluate(() => document.documentElement.scrollHeight / innerHeight);
    assert.ok(screens < 2.8, `${screens.toFixed(1)} screens long`);
    await host.context().close();
  });
}

for (const [game, bots, needed] of [['spy', 11, '.sp-acts button, #nameBtn, .sp-tabs button'], ['mafia', 9, '#hostButtons button'], ['tycoon', 7, '#logBtn, #settingsBtn']]) {
  test(`${game}: a full table is one screen on a laptop`, async () => {
    const host = await running(game, bots, LAPTOP, 'ru-RU');
    const over = await tooLong(host);
    assert.ok(over <= 2, `${over}px below the screen`);
    const low = await host.locator(needed).evaluateAll((all, h) => all.filter(e => e.offsetParent && e.getBoundingClientRect().bottom > h).map(e => e.textContent), LAPTOP.height);
    assert.deepEqual(low, [], 'the buttons are in sight');
    await host.context().close();
  });
}

test("spy: the points come up when a round is over, and the locations are back for the next one", async () => {
  const host = await running('spy', 3, LAPTOP);
  const shown = () => host.locator('.sp-tabbed').getAttribute('data-show');
  assert.equal(await shown(), 'places');
  await host.click('.sp-tabs [data-tab="points"]');
  assert.equal(await host.locator('#spyPlayers').isVisible(), true);
  assert.equal(await host.locator('#locGrid').isVisible(), false);
  await host.click('.sp-tabs [data-tab="places"]');
  const at = async stage => { await host.evaluate(s => { state.game.round.stage = s; followTabs(s); }, stage); return shown(); };
  assert.equal(await at('reveal'), 'points');
  await host.click('.sp-tabs [data-tab="places"]');
  assert.equal(await at('ended'), 'points', 'the end has no locations to show');
  assert.equal(await at('talk'), 'places');
  await host.context().close();
});

for (const locale of ['en-US', 'ru-RU']) {
  test(`kingdoms: a name is whole beside "first complete" and the character (${locale})`, async () => {
    const host = await running('kingdoms', 3, { width: 1500, height: 844 }, locale);
    for (const viewport of [{ width: 1500, height: 844 }, LAPTOP, PHONE]) {
      await host.setViewportSize(viewport);
      const cut = await host.evaluate(() => {
        const g = state.game, others = g.order.filter(id => id !== state.me.id), cut = [];
        others.forEach((id, i) => { member(id).name = ['Sam', 'Konstantin', 'Alexandra'][i]; });
        for (const c of Object.keys(CARDS.characters)) for (const first of others) {
          g.firstComplete = g.crown = first;
          for (const id of others) { g.players[id].chars = [c]; g.players[id].complete = true; }
          render();
          for (const b of document.querySelectorAll('.opp .city-name b')) if (b.scrollWidth > b.clientWidth) cut.push(`${b.textContent} (${c}) ${b.clientWidth} of ${b.scrollWidth}`);
        }
        return cut;
      });
      assert.deepEqual(cut, [], `${viewport.width} wide`);
    }
    await host.context().close();
  });
}

test("tycoon: a press on \"Leave the game\" counts although somebody else leaves during it", async () => {
  const host = await lobby('tycoon', 1, LAPTOP), code = await host.evaluate(() => state.code);
  const friend = await guest(browser, server, 'Friend', 'desktop', { viewport: LAPTOP, locale: 'en-US', reducedMotion: 'reduce' });
  await friend.goto(`${server.url}/tycoon/?room=${code}`);
  await friend.locator('#lobby').waitFor();
  await host.evaluate(() => send('start'));
  await Promise.all([host, friend].map(p => p.locator('#game').waitFor()));
  await friend.click('#settingsBtn');
  await friend.hover('#resignBtn');
  await friend.mouse.down();
  await host.evaluate(() => send('resign'));
  await friend.locator('#playerList .pcard.out').waitFor(); // the panels on the left change their height
  await friend.mouse.up();
  await friend.locator('#askBox button.danger').waitFor();
  assert.equal(await friend.locator('#settingsMenu').isVisible(), false, 'the menu is out of the way of the question');
  await Promise.all([host, friend].map(p => p.context().close()));
});

test('an address that leads nowhere shows the way back, in the language of the browser', async () => {
  for (const [locale, title] of [['en-US', 'Nobody is at this table'], ['ru-RU', 'За этим столом никого']]) {
    const context = await browser.newContext({ viewport: PHONE, locale }), page = await context.newPage();
    const res = await page.goto(`${server.url}/nowhere/at/all`);
    assert.equal(res.status(), 404);
    assert.equal(await page.locator('h1').textContent(), title);
    assert.equal(await page.locator('nav a').count(), 5);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing is wider than a phone');
    await page.click('main a.primary');
    assert.equal(new URL(page.url()).pathname, '/');
    await context.close();
  }
  const api = await fetch(`${server.url}/api/nowhere`);
  assert.equal(api.status, 404);
  assert.doesNotMatch(await api.text(), /at this table/);
});
