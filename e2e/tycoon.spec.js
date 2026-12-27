'use strict';

// Tycoon in a real browser: two or three guests on their own "devices" play on the real server.
// Run with `npm run test:browser`.
const assert = require('node:assert/strict');
const { test, SIZES, visitor, openPage, loadActiveRooms, clearDialogs } = require('./helpers');

const PATIENCE = 20000; // only a failing test waits this long, so slow machines get the time they need
const visible = (page, sel) => page.locator(sel).first().waitFor({ state: 'visible', timeout: PATIENCE });
const gone = (page, sel) => page.locator(sel).first().waitFor({ state: 'hidden', timeout: PATIENCE });
const waitFor = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: PATIENCE });

// WebKit can report "finished" while the previous frame's transform still applies.
// These animations have no fill, so wait until the browser drops them before measuring.
function waitForAnimations(page, selector) {
  return waitFor(page, sel => document.querySelector(sel).getAnimations({ subtree: true }).length === 0, selector);
}

// During a move the board is shown larger than its place (zoom.js), and goes back by itself.
const wholeBoard = page => waitFor(page, () => !document.body.classList.contains('board-close'));

// Mobile browsers can expand innerWidth to fit overflowing content. Keep
// the requested viewport as a hard limit and report what extended past it.
async function checkWidth(page, what) {
  const overflow = await page.evaluate(width => {
    const limit = Math.min(width, innerWidth);
    const actual = document.documentElement.scrollWidth;
    if (actual <= limit) return null;
    const outside = [...document.body.querySelectorAll('*')]
      .filter(el => el.getBoundingClientRect().right > limit)
      .map(el => el.id || el.getAttribute('class') || el.tagName);
    return { actual, limit, outside: outside.slice(0, 10) };
  }, page.viewportSize().width);
  assert.equal(overflow, null, `${what}: no sideways scroll`);
}

for (const path of ['/tycoon/', '/mafia/']) {
  test(`${path}: a signed-out visitor gets no script errors and can start with just a name`, async ({ browser, server }) => {
    const context = await browser.newContext({ locale: 'en-US', extraHTTPHeaders: visitor() });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await openPage(page, server.url + path);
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

test('the home page and the other games open without script errors when signed out', async ({ browser, server }) => {
  const context = await browser.newContext({ locale: 'en-US', extraHTTPHeaders: visitor() });
  for (const path of ['/', '/poker/', '/spy/', '/kingdoms/']) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await openPage(page, server.url + path);
    await visible(page, '#authCard');
    assert.deepEqual(errors, [], path);
  }
  await context.close();
});

for (const size of Object.keys(SIZES)) {
  test(`${size}: roll, buy, end the turn; the other player sees it`, async ({ play, server }) => {
    const g = await play({ size });
    const page = await g.turn(), other = await g.other();
    await server.dice(g.code, [1, 2]);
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

  test(`${size}: the controls never cover the board or fall outside the screen's width`, async ({ play, server }) => {
    const g = await play({ size, count: 3, settings: { turbo: true } });
    const page = await g.turn();
    const check = async what => {
      await checkWidth(page, what);
      await wholeBoard(page);
      const bad = await page.evaluate(() => {
        const rect = el => el.getBoundingClientRect();
        const squares = [...document.querySelectorAll('#squares .sq')].map(rect);
        const out = [];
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
    await server.dice(g.code, [1, 2, 'bus']);
    await page.click('#rollBtn');
    await visible(page, '[data-bus="2"]');
    await waitForAnimations(page, '#dice'); // the dice come to rest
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

test('an auction: a rival\'s bid keeps the amount being typed; bids above your cash are off', async ({ play, server }) => {
  const g = await play();
  const page = await g.turn(), rival = await g.other();
  await server.dice(g.code, [1, 2]);
  await page.click('#rollBtn');
  await visible(page, '#declineBtn');
  await server.room(g.code, room => { room.g.players[room.g.turn.pid].cash = 120; });
  await page.click('#declineBtn');
  await visible(rival, '#bidInput');
  await page.click('#bidInput');
  await page.fill('#bidInput', '75');
  await rival.click('#actions [data-bid="35"]');
  await waitFor(page, () => state.game.auction.bid === 35);
  assert.equal(await page.inputValue('#bidInput'), '75');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'bidInput');
  assert.equal(await page.locator('#actions [data-bid="135"]').isDisabled(), true);
  assert.equal(await page.locator('#actions [data-bid="85"]').isDisabled(), false);
  await page.keyboard.press('Enter');
  await waitFor(rival, () => state.game.auction.bid === 75);
  await server.room(g.code, room => room.closeAuction());
  await visible(page, '#endBtn');
  assert.equal(await page.evaluate(() => state.game.props[3].owner === state.me.id), true);
  await g.close();
});

test('Space keeps playing after a press on a switch or a closed window, and presses what Tab reached', async ({ play, server }) => {
  const g = await play();
  const page = await g.turn(), other = await g.other();
  const autoEnd = page.locator('#autoEndBtn');
  await visible(page, '#rollBtn');
  await server.dice(g.code, [1, 2], [1, 2]);
  // a switch inside its label, like "3D board" in the settings menu, which needs a graphics card to be there
  await page.evaluate(() => { $('#rulesBtn').insertAdjacentHTML('beforebegin', '<label class="set-row" id="testRow"><span>Test</span><input type="checkbox" class="switch"></label>'); });
  await page.click('#settingsBtn');
  await page.click('#testRow span');
  assert.equal(await page.isChecked('#testRow input'), true);
  await page.keyboard.press('Space');
  await visible(page, '#buyBtn');
  assert.equal(await page.isChecked('#testRow input'), true, 'Space rolled the dice and left the switch alone');
  // a button
  await page.click('#logBtn');
  await page.click('#logClose');
  await page.keyboard.press('b');
  await visible(page, '#endBtn');
  await autoEnd.click();
  await autoEnd.click();
  assert.equal(await autoEnd.getAttribute('aria-pressed'), 'false');
  // reached with the keyboard: Space is for that button, as anywhere on the web
  await autoEnd.focus();
  await page.keyboard.press('Space');
  assert.equal(await autoEnd.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Space');
  assert.equal(await autoEnd.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'autoEndBtn');
  assert.equal(await page.locator('#endBtn').isVisible(), true, 'the turn goes on');
  // the reactions, closed with Escape
  await page.click('#talkBtn');
  await visible(page, '#talkPop');
  await page.keyboard.press('Escape');
  await gone(page, '#talkPop');
  await page.keyboard.press('Space');
  await visible(other, '#rollBtn');
  assert.equal(await page.locator('#talkPop').isVisible(), false);
  await g.close();
});

test('money is in dollars in English and in rubles in Russian', async ({ play, server }) => {
  const g = await play();
  const page = await g.turn();
  await server.dice(g.code, [1, 2]);
  await page.click('#rollBtn');
  await visible(page, '#buyBtn');
  const texts = () => page.evaluate(() => {
    openRules('mono');
    return [document.querySelector('#game').innerText, document.querySelector('#rulesBody').innerText].join('\n');
  });
  const en = await texts();
  assert.match(en, /\$1,500/);
  assert.match(en, /Buy for \$\d+/);
  assert.doesNotMatch(en, /₽/);
  await page.evaluate(() => { langSelect.value = 'ru'; langSelect.dispatchEvent(new Event('change')); });
  const ru = await texts();
  assert.match(ru, /1\s500 ₽/);
  assert.match(ru, /Купить за \d+ ₽/);
  assert.doesNotMatch(ru, /\$/);
  // every text of the game, also the ones not on the screen now
  const wrong = await page.evaluate(() => [...Object.entries(DICT.en).filter(([, v]) => /₽/.test(v)), ...Object.entries(DICT.ru).filter(([k, v]) => /mono/.test(k) && typeof v === 'string' && /\$/.test(v))].map(([k]) => k));
  assert.deepEqual(wrong, []);
  await g.close();
});

test('buttons stay put when someone else\'s update arrives in the middle of a press', async ({ play, server }) => {
  const g = await play();
  const page = await g.turn();
  await visible(page, '#rollBtn');
  await server.dice(g.code, [1, 2]);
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
  test(`${size}: a trade is offered, accepted and changes hands`, async ({ play, server }) => {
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

test('a debt: mortgage a property on the board, then pay', async ({ play, server }) => {
  const g = await play({ size: 'phone' });
  const page = await g.turn();
  await server.room(g.code, room => {
    const pid = room.g.turn.pid;
    room.g.players[pid].cash = 100;
    room.g.props[39] = { owner: pid, houses: 0, mortgaged: false };
  });
  await server.dice(g.code, [1, 3]); // street cleaning: 150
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

test('building: one press in the list puts up a house for everyone to see', async ({ play, server }) => {
  const g = await play();
  const page = await g.turn(), other = await g.other();
  await server.room(g.code, room => {
    for (const sq of [1, 3]) room.g.props[sq] = { owner: room.g.turn.pid, houses: 0, mortgaged: false };
    room.touch();
  });
  await page.click('#buildBox [data-build="1"]');
  await visible(other, '#squares [data-sq="1"] .house');
  // the next one goes on the other street, in the same turn (each page gets the news in its own time)
  await visible(page, '#buildBox [data-build="1"]:disabled');
  await page.click('#buildBox [data-build="3"]');
  await visible(other, '#squares [data-sq="3"] .house');
  await g.close();
});

test('building with the one-per-turn limit on: the rest of the set waits for the next turn', async ({ play, server }) => {
  const g = await play({ settings: { buildLimit: true } });
  const page = await g.turn();
  await server.room(g.code, room => {
    for (const sq of [1, 3]) room.g.props[sq] = { owner: room.g.turn.pid, houses: 0, mortgaged: false };
    room.touch();
  });
  await page.click('#buildBox [data-build="1"]');
  await visible(page, '#buildBox .bl-set.done');
  await visible(page, '#buildBox [data-build="3"]:disabled');
  await g.close();
});

test('lobby: the host picks a quick game and the build limit, and the others see it', async ({ browser, server }) => {
  const contexts = [];
  const open = async name => {
    const context = await browser.newContext({ locale: 'en-US', viewport: SIZES.phone, extraHTTPHeaders: visitor() });
    contexts.push(context);
    const page = await context.newPage();
    await openPage(page, server.url + '/tycoon/');
    await page.fill('#authUser', name);
    await page.click('#authSubmit');
    await visible(page, '#createBtn');
    await clearDialogs(page);
    return page;
  };
  const host = await open('LobbyHost');
  await host.click('#createBtn');
  await visible(host, '#gameLength [data-rounds="0"].on');
  assert.equal(await host.inputValue('#mortgageTurns'), '0');
  assert.equal(await host.isChecked('[data-rule="buildLimit"]'), false);
  const code = (await host.textContent('#topCode')).trim();
  const friend = await open('LobbyFriend');
  await openPage(friend, `${server.url}/tycoon/?room=${code}&join=1`);
  await visible(friend, '#lobby');
  await host.click('#gameLength [data-rounds="20"]');
  await visible(host, '#gameLength [data-rounds="20"].on');
  assert.equal(await host.inputValue('#roundLimit'), '20');
  await host.locator('[data-rule="buildLimit"]').click();
  await visible(friend, '#setupSummary li:has-text("Quick game, 20 rounds")');
  await visible(friend, '#setupSummary li:has-text("One building per colour set per turn")');
  await host.click('#gameLength [data-rounds="0"]');
  await gone(friend, '#setupSummary li:has-text("Quick game")');
  await Promise.all(contexts.map(c => c.close()));
});

test('someone leaving doesn\'t take away the roll of whoever is to move', async ({ play }) => {
  const g = await play({ count: 3 });
  const page = await g.turn(), leaver = await g.other();
  await leaver.click('#resignBtn');
  await leaver.click('#askBox button.danger');
  await waitFor(page, () => Object.values(state.game.players).some(p => p.bankrupt));
  await visible(page, '#rollBtn');
  await g.close();
});

test('Leave the game still asks for confirmation when the host leaves during the press', async ({ play, server }) => {
  // Use the flat board so a 3D fallback can't also move the controls during the press.
  const flat = { cookies: [], origins: [{ origin: server.url, localStorage: [{ name: 'mono.flat', value: 'on' }] }] };
  const g = await play({ count: 3, options: { storageState: flat } });
  const [host, , third] = g.pages;
  await host.click('#leaveBtn');
  await third.evaluate(() => {
    document.addEventListener('pointerdown', e => { window.pressTarget = e.target.id; }, { capture: true, once: true });
  });
  await third.hover('#resignBtn');
  await third.mouse.down();
  assert.equal(await third.evaluate(() => window.pressTarget), 'resignBtn');
  await host.click('#askBox button.danger');
  // Release at the same spot once this player has seen the host leave.
  await visible(third, '#playerList .pcard.out');
  await third.mouse.up();
  assert.equal(await third.locator('#askBox button.danger').isVisible(), true, 'the press opens the confirmation');
  await g.close();
});

test('the host leaves mid-game: whoever stays can go back to the lobby, and no windows are left over', async ({ play, server }) => {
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

test('a reload in the middle of a turn comes back to the same decision', async ({ play, server }) => {
  const g = await play({ size: 'phone' });
  const page = await g.turn();
  await server.dice(g.code, [1, 2]);
  await page.click('#rollBtn');
  await visible(page, '#buyBtn');
  await page.reload();
  await visible(page, '#buyBtn');
  await page.click('#buyBtn');
  await visible(page, '#endBtn');
  await g.close();
});

// what's left of a phone's screen with the browser's own bars showing, a small phone, and sideways
const phones = [[390, 664], [360, 640], [360, 600], [320, 568], [844, 390]];
const cases = phones.flatMap(([width, height]) => ['en-US', 'ru-RU'].map(locale => ({ width, height, locale })));
for (const { width, height, locale } of cases) {
  test(`${locale} ${width}×${height}: every button of the turn and of a street's window can be pressed without hunting`, async ({ play, server }) => {
    const g = await play({ count: 4, size: 'phone', options: { viewport: { width, height }, locale } });
    const page = await g.turn();
    // nothing cut off by the screen and nothing else on top of it, with the page at the top
    const unreachableOn = (p, ...sels) => p.evaluate(list => {
      window.scrollTo(0, 0);
      return list.filter(sel => {
        const el = document.querySelector(sel), r = el.getBoundingClientRect();
        return [[0.1, 0.5], [0.5, 0.15], [0.5, 0.5], [0.5, 0.85], [0.9, 0.5]].some(([x, y]) => {
          const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y);
          if (hit && !el.contains(hit)) throw new Error(`${sel} is covered by ${hit.id || hit.tagName}`);
          return !hit;
        });
      });
    }, sels);
    const reachableOn = async (p, what, ...sels) => assert.deepEqual(await unreachableOn(p, ...sels), [], what);
    const reachable = (what, ...sels) => reachableOn(page, what, ...sels);
    await visible(page, '#rollBtn');
    assert.equal(await page.locator('html').getAttribute('lang'), locale.slice(0, 2));
    assert.ok((await page.textContent('#rollBtn')).includes(locale === 'ru-RU' ? 'Бросить кубики' : 'Roll the dice'));
    await reachable('the roll', '#rollBtn', '#leaveBtn');
    const leaveRight = await page.locator('#leaveBtn').evaluate(el => el.getBoundingClientRect().right);
    assert.ok(leaveRight <= width, 'the leave button fits the screen (#22)');
    // an offer that came in
    await server.room(g.code, room => {
      const [a, b] = room.g.order;
      room.g.props[5] = { owner: a, houses: 0, mortgaged: false };
      room.g.props[12] = { owner: b, houses: 0, mortgaged: false };
      room.proposeTrade(a, { to: b, give: { props: [5] }, take: { props: [12], cash: 50 } });
    });
    const asked = g.at(await server.room(g.code, room => room.g.order[1]));
    await visible(asked, '#dealSheet [data-deal="accept"]');
    await waitForAnimations(asked, '#dealSheet');
    await reachableOn(asked, 'an offer', '#dealSheet [data-deal="accept"]', '#dealSheet [data-deal="decline"]');
    await asked.click('#dealSheet [data-deal="decline"]');
    await gone(asked, '#dealSheet');
    await server.room(g.code, room => { room.g.players[room.g.turn.pid].pos = 26; });
    await server.dice(g.code, [1, 2]);
    await page.click('#rollBtn');
    await visible(page, '#declineBtn');
    await reachable('buying', '#buyBtn', '#declineBtn', '.mini-deed');
    await page.click('#declineBtn');
    await visible(page, '#bidBtn');
    await reachable('an auction', '#bidBtn', '#bidInput', '#actions [data-bid]');
    await server.room(g.code, room => {
      const pid = room.g.turn.pid;
      room.g.auction = null;
      for (const sq of [21, 23, 24]) room.g.props[sq] = { owner: pid, houses: 0, mortgaged: false };
      room.g.players[pid].cash = 10;
      room.charge(pid, 1000, null, 'tax');
      room.afterAction();
    });
    await visible(page, '#payDebtBtn');
    await reachable('a debt', '#payDebtBtn', '#bankruptBtn');
    const bankruptBottom = await page.locator('#bankruptBtn').evaluate(el => el.getBoundingClientRect().bottom);
    assert.ok(bankruptBottom <= height, 'the bankruptcy button fits the screen (#21)');
    // a street's window: all of it on the screen, or it scrolls
    await page.click('#squares [data-sq="21"]');
    await visible(page, '#sqClose');
    await waitForAnimations(page, '#sqCard');
    const card = await page.evaluate(() => { const r = document.querySelector('#sqCard').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; });
    assert.equal(card, true, 'the street window fits the screen');
    await page.click('#sqCard [data-act="mortgage"]');
    await page.click('#sqClose');
    await gone(page, '#sqInfo');
    // the card just drawn isn't under the top bar
    await server.room(g.code, room => {
      const pid = room.g.turn.pid;
      room.g.debts = [];
      room.g.players[pid].cash = 500;
      room.g.players[pid].pos = 4;
      room.g.decks.chance.unshift('r.tea');
      room.setStage('roll');
      room.touch();
    });
    await server.dice(g.code, [1, 2]);
    await page.click('#rollBtn');
    await visible(page, '#cardShow.in');
    assert.equal(await page.evaluate(() => document.querySelector('#cardShow').getBoundingClientRect().top >= document.querySelector('.topbar').getBoundingClientRect().bottom - 30), true);
    await checkWidth(page, 'after drawing a card');
    await g.close();
  });
}

test('an auction: the leader\'s bid buttons are off until someone else bids', async ({ play, server }) => {
  const g = await play();
  const page = await g.turn(), rival = await g.other();
  await server.dice(g.code, [1, 2]);
  await page.click('#rollBtn');
  await page.click('#declineBtn');
  await page.click('#actions [data-bid]');
  await waitFor(page, () => state.game.auction.bidder === state.me.id);
  assert.equal(await page.locator('#bidBtn').isDisabled(), true);
  assert.equal(await page.locator('#actions [data-bid]:not(:disabled)').count(), 0);
  await rival.click('#actions [data-bid]');
  await visible(page, '#bidBtn:not(:disabled)');
  await g.close();
});

test('the host removes a player who is gone; a game left for good is no longer offered', async ({ play, server }) => {
  const g = await play({ count: 4 });
  const [host, gonePage, leaver] = g.pages;
  await openPage(gonePage, `${server.url}/health`);
  await waitFor(host, () => state.players[1].connected === false);
  await server.room(g.code, room => { room.players[1].awaySince -= 60000; });
  await host.click(`#playerList [data-pid="${await host.evaluate(() => state.players[1].id)}"]`);
  await host.click('#playerMenu [data-menu="remove"]');
  await host.click('#askBox button.danger');
  await waitFor(host, () => state.game.players[state.players[1].id].bankrupt);
  await leaver.click('#leaveBtn');
  const rooms = await loadActiveRooms(leaver, server, () => leaver.click('#askBox button.danger'));
  assert.ok(!rooms.some(room => room.code === g.code), 'the room is absent from active games');
  await visible(leaver, '#home');
  await leaver.reload();
  await visible(leaver, '#createBtn');
  await leaver.waitForTimeout(500);
  assert.equal((await leaver.textContent('body')).includes(`Room ${g.code}`), false);
  await g.close();
});

for (const size of Object.keys(SIZES)) {
  // On the flat board: WebKit draws the 3D one in software here, a few pictures a second, and its camera may not
  // arrive in time to be measured. tycoon-3d.test.js checks where that camera goes.
  test(`${size}: the board comes closer for a move and a building, and goes back by itself`, async ({ play, server }) => {
    const flat = { cookies: [], origins: [{ origin: server.url, localStorage: [{ name: 'mono.flat', value: 'on' }] }] };
    const g = await play({ size, options: { storageState: flat } });
    const page = await g.turn();
    const pid = await page.evaluate(() => state.me.id);
    await server.room(g.code, room => {
      for (const sq of [1, 3]) room.g.props[sq] = { owner: room.g.turn.pid, houses: 0, mortgaged: false };
      room.touch();
    });
    // How big a square is, whether it is inside the board's frame, and whether the page grew.
    const look = sq => page.evaluate(sq => {
      const r = document.querySelector(`#squares [data-sq="${sq}"]`).getBoundingClientRect(), b = document.querySelector('#board').getBoundingClientRect();
      return { size: r.width / b.width, inside: r.left >= b.left - 1 && r.right <= b.right + 1 && r.top >= b.top - 1 && r.bottom <= b.bottom + 1, page: document.documentElement.scrollHeight };
    }, sq);
    const before = await look(7);
    // The page is as long as its panels are, and those change with the turn: only the board may not add to it.
    const settled = sq => waitFor(page, ([sq, size]) => {
      const r = document.querySelector(`#squares [data-sq="${sq}"]`).getBoundingClientRect(), b = document.querySelector('#board').getBoundingClientRect();
      return document.body.classList.contains('board-close') && r.width / b.width > size * 1.5 && r.top >= b.top - 1 && r.bottom <= b.bottom + 1;
    }, [sq, before.size]);
    await server.dice(g.code, [4, 5]);
    await page.click('#rollBtn');
    await waitFor(page, pid => document.querySelector(`#tokens [data-token="${pid}"].moving`), pid);
    await settled(9);
    await checkWidth(page, 'while the board is close');
    const { bottom, end } = await page.evaluate(() => ({ bottom: document.querySelector('#game').getBoundingClientRect().bottom + scrollY, end: document.documentElement.scrollHeight }));
    assert.ok(end <= Math.max(bottom, page.viewportSize().height) + 1, `the page got longer: ${end}, the game ends at ${bottom}`);
    await wholeBoard(page);
    assert.ok(Math.abs((await look(7)).size - before.size) < .005, 'the whole board is back');

    await page.click('#buildBox [data-build="1"]');
    await settled(1);
    await wholeBoard(page);
    await g.close();
  });
}

test('the whole board stays for whoever looks around on it, switches the zoom off or asks for less motion', async ({ play, server }) => {
  const g = await play();
  const page = await g.turn(), other = await g.other();
  const watch = p => p.evaluate(() => {
    window.wasClose = false;
    new MutationObserver(() => { if (document.body.classList.contains('board-close')) window.wasClose = true; }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  });
  const landed = (p, sq) => waitFor(p, sq => !Object.values(moving).some(Boolean) && Object.values(shownPos).includes(sq), sq);
  await other.emulateMedia({ reducedMotion: 'reduce' });
  await watch(other);
  await watch(page);
  // a mouse moving over the board, first
  const board = await page.locator('#board').boundingBox();
  await page.mouse.move(board.x + 200, board.y + 200);
  await server.dice(g.code, [2, 2], [2, 3]);
  await page.keyboard.press('Space');
  await waitFor(page, () => document.body.classList.contains('board-close'));
  await page.mouse.move(board.x + 260, board.y + 260);
  await wholeBoard(page);
  await landed(page, 4);
  // then the switch in the settings
  await page.click('#settingsBtn');
  await page.click('.zoom-row span');
  assert.equal(await page.isChecked('#zoomSwitch'), false);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.wasClose = false; });
  await page.click('#rollBtn');
  await landed(page, 9);
  assert.equal(await page.evaluate(() => window.wasClose), false, 'switched off');
  await landed(other, 9);
  assert.equal(await other.evaluate(() => window.wasClose), false, 'less motion');
  await page.reload();
  await visible(page, '#board');
  assert.equal(await page.isChecked('#zoomSwitch'), false, 'the choice is kept');
  await g.close();
});
