'use strict';

// Tycoon in a real browser: two or three guests on their own "devices" play on the real server.
// Run with `npm run test:browser`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { SIZES, visitor, startServer, playIn, clearDialogs } = require('./helpers');

let browser, server;
const play = options => playIn(browser, server, options);
test.before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
test.after(async () => { await browser?.close(); await server?.stop(); });

const PATIENCE = 20000; // only a failing test waits this long, so slow machines get the time they need
const visible = (page, sel) => page.locator(sel).first().waitFor({ state: 'visible', timeout: PATIENCE });
const gone = (page, sel) => page.locator(sel).first().waitFor({ state: 'hidden', timeout: PATIENCE });
const waitFor = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: PATIENCE });

for (const path of ['/tycoon/', '/mafia/']) {
  test(`${path}: a signed-out visitor gets no script errors and can start with just a name`, async () => {
    const context = await browser.newContext({ locale: 'en-US', extraHTTPHeaders: visitor() });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(server.url + path);
    await visible(page, '#authCard');
    await page.fill('#authUser', `Guest${path.length}`);
    await page.click('#authSubmit');
    await visible(page, '#createBtn');
    await clearDialogs(page);
    await page.click('#createBtn');
    await visible(page, '#lobby');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('the home page and the other games open without script errors when signed out', async () => {
  const context = await browser.newContext({ locale: 'en-US', extraHTTPHeaders: visitor() });
  for (const path of ['/', '/poker/', '/spy/', '/kingdoms/']) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(server.url + path);
    await visible(page, '#authCard');
    assert.deepEqual(errors, [], path);
  }
  await context.close();
});

for (const size of Object.keys(SIZES)) {
  test(`${size}: roll, buy, end the turn; the other player sees it`, async () => {
    const g = await play({ size });
    const page = await g.turn(), other = await g.other();
    await server.dice([1, 2]);
    await page.click('#rollBtn');
    // the very first roll of a game tumbles like any other
    await waitFor(page, () => document.querySelector('#dice').classList.contains('bounce'));
    await visible(page, '#buyBtn');
    await page.click('#buyBtn');
    await visible(page, '#endBtn');
    await waitFor(other, () => state.game.props[3] && document.querySelector('#squares [data-sq="3"]').classList.contains('owned'));
    await page.click('#endBtn');
    await visible(other, '#rollBtn');
    await g.close();
  });

  test(`${size}: the controls never cover the board or fall outside the screen's width`, async () => {
    const g = await play({ size, count: 3, settings: { turbo: true } });
    const page = await g.turn();
    const check = async what => {
      const bad = await page.evaluate(() => {
        const rect = el => el.getBoundingClientRect();
        const squares = [...document.querySelectorAll('#squares .sq')].map(rect);
        const out = [];
        if (document.documentElement.scrollWidth > window.innerWidth) out.push('the page scrolls sideways');
        for (const el of document.querySelectorAll('#actions button, #actions input, #turnInfo, #dice, #logBtn')) {
          const r = rect(el);
          if (!r.width) continue;
          if (squares.some(s => r.left < s.right - 1 && r.right > s.left + 1 && r.top < s.bottom - 1 && r.bottom > s.top + 1)) out.push(`${el.id || el.className} covers the board`);
        }
        return out;
      });
      assert.deepEqual(bad, [], what);
    };
    await visible(page, '#rollBtn');
    await check('before the roll');
    await server.dice([1, 2, 'bus']);
    await page.click('#rollBtn');
    await visible(page, '[data-bus="2"]');
    await waitFor(page, () => document.querySelector('#dice').getAnimations({ subtree: true }).every(a => a.playState !== 'running')); // the dice come to rest
    await check('the bus');
    await page.click('[data-bus="2"]');
    await visible(page, '#declineBtn');
    await check('buying');
    await page.click('#declineBtn');
    await visible(page, '#bidInput');
    await check('an auction');
    await server.room(g.code, room => {
      const pid = room.g.turn.pid;
      room.g.auction = null;
      room.g.players[pid].cash = 10;
      room.g.turn.mrPending = true;
      room.charge(pid, 50, null, 'tax');
      room.afterAction();
    });
    await visible(page, '#payDebtBtn');
    await check('a debt');
    await g.close();
  });
}

test('an auction: a rival\'s bid keeps the amount being typed; bids above your cash are off', async () => {
  const g = await play();
  const page = await g.turn(), rival = await g.other();
  await server.dice([1, 2]);
  await page.click('#rollBtn');
  await visible(page, '#declineBtn');
  await server.room(g.code, room => { room.g.players[room.g.turn.pid].cash = 120; });
  await page.click('#declineBtn');
  await visible(rival, '#bidInput');
  await page.click('#bidInput');
  await page.fill('#bidInput', '75');
  await rival.click('#actions [data-bid="30"]');
  await waitFor(page, () => state.game.auction.bid === 30);
  assert.equal(await page.inputValue('#bidInput'), '75');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'bidInput');
  assert.equal(await page.locator('#actions [data-bid="130"]').isDisabled(), true);
  assert.equal(await page.locator('#actions [data-bid="80"]').isDisabled(), false);
  await page.keyboard.press('Enter');
  await waitFor(rival, () => state.game.auction.bid === 75);
  await server.room(g.code, room => room.closeAuction());
  await visible(page, '#endBtn');
  assert.equal(await page.evaluate(() => state.game.props[3].owner === state.me.id), true);
  await g.close();
});

test('buttons stay put when someone else\'s update arrives in the middle of a press', async () => {
  const g = await play();
  const page = await g.turn();
  await visible(page, '#rollBtn');
  await server.dice([1, 2]);
  await page.hover('#rollBtn');
  await page.mouse.down();
  const before = await page.evaluate(() => state.serverNow);
  await server.room(g.code, room => room.touch());
  await waitFor(page, t => state.serverNow > t, before);
  await page.mouse.up();
  await visible(page, '#buyBtn');
  await g.close();
});

for (const size of Object.keys(SIZES)) {
  test(`${size}: a trade is offered, accepted and changes hands`, async () => {
    const g = await play({ size });
    const page = await g.turn(), other = await g.other();
    await server.room(g.code, room => {
      const [a, b] = [room.g.turn.pid, room.g.order.find(p => p !== room.g.turn.pid)];
      room.g.props[1] = { owner: a, houses: 0, mortgaged: false };
      room.g.props[6] = { owner: b, houses: 0, mortgaged: false };
      room.touch();
    });
    await page.click('#actions [data-deal-with]');
    await page.click('#tradeBody [data-tile="give"][data-sq="1"]');
    await page.click('#tradeBody [data-tile="take"][data-sq="6"]');
    await page.click('#sendTrade');
    await gone(page, '#tradeModal');
    await other.click(size === 'phone' ? '#dealSheet [data-deal="accept"]' : '#dealsBox [data-deal="accept"]');
    await waitFor(page, () => state.game.props[6].owner === state.me.id && state.game.props[1].owner !== state.me.id);
    await gone(other, '#dealSheet');
    await visible(page, '#rollBtn');
    await g.close();
  });
}

test('a debt: mortgage a property on the board, then pay', async () => {
  const g = await play({ size: 'phone' });
  const page = await g.turn();
  await server.room(g.code, room => {
    const pid = room.g.turn.pid;
    room.g.players[pid].cash = 150;
    room.g.props[39] = { owner: pid, houses: 0, mortgaged: false };
  });
  await server.dice([1, 3]); // income tax: 200
  await page.click('#rollBtn');
  await visible(page, '#payDebtBtn');
  assert.equal(await page.locator('#payDebtBtn').isDisabled(), true);
  await page.click('#squares [data-sq="39"]');
  await page.click('#sqCard [data-act="mortgage"]');
  await visible(page, '#sqCard [data-act="unmortgage"]');
  await page.click('#sqClose');
  await page.click('#payDebtBtn');
  await visible(page, '#endBtn');
  await g.close();
});

test('building: one press in the list puts up a house for everyone to see', async () => {
  const g = await play();
  const page = await g.turn(), other = await g.other();
  await server.room(g.code, room => {
    for (const sq of [1, 3]) room.g.props[sq] = { owner: room.g.turn.pid, houses: 0, mortgaged: false };
    room.touch();
  });
  await page.click('#buildBox [data-build="1"]');
  await visible(other, '#squares [data-sq="1"] .house');
  await visible(page, '#buildBox [data-build="3"]:disabled'); // one per set per turn (each page gets the news in its own time)
  await g.close();
});

test('someone leaving doesn\'t take away the roll of whoever is to move', async () => {
  const g = await play({ count: 3 });
  const page = await g.turn(), leaver = await g.other();
  await leaver.click('#resignBtn');
  await leaver.click('#askBox button.danger');
  await waitFor(page, () => Object.values(state.game.players).some(p => p.bankrupt));
  await visible(page, '#rollBtn');
  await g.close();
});

test('the host leaves mid-game: whoever stays can go back to the lobby, and no windows are left over', async () => {
  const g = await play({ count: 3 });
  const [host, second, third] = g.pages;
  await host.click('#leaveBtn');
  await host.click('#askBox button.danger');
  await visible(host, '#home');
  await third.click('#resignBtn');
  await third.click('#askBox button.danger');
  await visible(second, '#results');
  await visible(third, '#results');
  const boss = await server.room(g.code, room => room.hostId);
  const page = g.at(boss), guestPage = page === second ? third : second;
  // guests are offered to save their account a moment after a game
  for (const p of [second, third]) await p.click('#saveClose');
  await page.click('#resultsClose');
  await page.click('#restartBtn');
  await visible(guestPage, '#lobby');
  assert.equal(await guestPage.locator('#results').isVisible(), false);
  // the next game has the pieces of its own players only
  await page.click('#startBtn');
  await visible(page, '#game');
  assert.equal(await page.locator('#tokens .token').count(), 2);
  await g.close();
});

test('a reload in the middle of a turn comes back to the same decision', async () => {
  const g = await play({ size: 'phone' });
  const page = await g.turn();
  await server.dice([1, 2]);
  await page.click('#rollBtn');
  await visible(page, '#buyBtn');
  await page.reload();
  await visible(page, '#buyBtn');
  await page.click('#buyBtn');
  await visible(page, '#endBtn');
  await g.close();
});
