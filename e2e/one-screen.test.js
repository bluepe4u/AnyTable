'use strict';

// Nobody scrolls for what they need: a running game is one screen on a computer and on a phone, a lobby on
// a computer; on a phone its players come before the rules. And what a press aims at stays where it is.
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

// on a phone the parts of a table are tabs (public/ds/tabs.js): each is one screen, and what is pressed lies above the bar
const outOfSight = page => page.evaluate(() => {
  const tabs = document.querySelector('.game-tabs'), top = tabs.getBoundingClientRect().top;
  const floor = getComputedStyle(tabs).position === 'fixed' && top > innerHeight / 2 ? top : innerHeight;
  return [...document.querySelectorAll('#game :is(button, input, .seat, .dcard, .pcard)')]
    .filter(e => e.checkVisibility() && e.offsetHeight && !e.closest('.pk-side-body, .tab-panel, .side-more, .overlay'))
    .filter(e => { const r = e.getBoundingClientRect(); return r.bottom > floor + 2 || r.right > innerWidth + 2 || r.left < -2; })
    .map(e => e.id || e.className || e.textContent)
    .concat([['.seat > button', '.seat'], ['.seat > .meta', '.seat'], ['#myBoard .card-btn', '#myBoard'], ['.mboard', '.board-area']].flatMap(([what, where]) => [...document.querySelectorAll(what)]
      .map(e => [e, e.getBoundingClientRect().bottom - e.closest(where).getBoundingClientRect().bottom]).filter(([e, over]) => e.checkVisibility() && e.offsetHeight && over > 1)
      .map(([e, over]) => `${what} is ${Math.round(over)}px lower than its ${where} "${e.closest(where).innerText.replace(/\s+/g, ' ').slice(0, 60)}", ${document.body.dataset.phase}, the panel ${document.querySelector('.phase-panel')?.offsetHeight}`)));
});
const settled = async (page, what) => { let out; for (let i = 0; i < 20; i++) { out = await outOfSight(page); const over = await tooLong(page); if (over > 1) out.push(`the page is ${over}px too long`); if (!out.length) return; await page.waitForTimeout(100); } assert.deepEqual(out, [], what); };
test('tycoon: on a phone every kind of turn is one screen', { timeout: 90000 }, async () => {
  await Promise.all([3, 5, 7].map(async bots => {
    const host = await running('tycoon', bots, PHONE, 'ru-RU');
    await host.evaluate(() => {
      socket.disconnect();
      for (const el of document.querySelectorAll('.toast, .overlay')) el.classList.add('hidden');
      window.start = JSON.stringify(state.game);
    });
    for (const [width, height] of [[844, 340], [667, 331], [375, 553], [390, 664]]) {
      await host.setViewportSize({ width, height });
      for (const kind of ['roll', 'jail', 'buy', 'auction', 'debt', 'end']) {
        await host.evaluate(kind => {
          const g = state.game = JSON.parse(window.start), me = state.me.id, other = g.order.find(pid => pid !== me);
          const longest = BOARD.squares.map((s, i) => i).filter(i => BOARD.squares[i].price).sort((a, b) => sqName(b).length - sqName(a).length)[0];
          Object.assign(g.turn, { pid: me, dice: [6, 5], rolled: !['roll', 'jail'].includes(kind), stage: kind === 'jail' ? 'roll' : kind === 'buy' ? 'buy' : kind === 'roll' ? 'roll' : 'end' });
          if (kind === 'jail') Object.assign(gp(me), { inJail: true, jailCards: 1, jailTurns: 1 });
          if (kind === 'buy') { g.turn.offer = longest; gp(me).cash = 5; } // and what is missing
          if (kind === 'auction') g.auction = { square: longest, bid: 1110, bidder: other, min: 10, endsAt: Date.now() + 60000 };
          if (kind === 'debt') g.debts = [{ pid: me, amount: 1250, to: other }];
          if (kind === 'end') g.turn.mrPending = true;
          renderGame();
        }, kind);
        await settled(host, `${bots + 1} players, ${width} x ${height}, ${kind}`);
      }
      // everybody's money, five digits of it, and the windows of a trade: whole
      assert.deepEqual(await host.evaluate(async () => {
        const g = state.game = JSON.parse(window.start), me = state.me.id, other = g.order.find(pid => pid !== me), faults = [];
        for (const pid of g.order) gp(pid).cash = 12480;
        const sold = BOARD.squares.map((s, i) => i).filter(i => BOARD.squares[i].price && !g.props[i]).slice(0, 12);
        sold.forEach((sq, k) => { g.props[sq] = { owner: k % 2 ? me : other, houses: 0, mortgaged: false }; });
        const mine = key => ({ props: sold.filter((sq, k) => k % 2 === key).slice(0, 4), cash: 150, cards: 0 });
        Object.assign(g.turn, { pid: me, stage: 'roll', rolled: false });
        g.trades = [{ id: 'offer', from: other, to: me, give: mine(0), take: mine(1), endsAt: Date.now() + 60000 }];
        renderGame();
        openTrade(other);
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        for (const el of document.querySelectorAll('.pcard')) {
          const text = document.createRange();
          text.selectNodeContents(el.querySelector('.pc-cash'));
          if (text.getBoundingClientRect().right > el.getBoundingClientRect().right - 2) faults.push(`${el.textContent.trim()}: money is cut`);
        }
        for (const el of document.querySelectorAll('#tradeBody, #dealSheet')) {
          const foot = el.querySelector('#sendTrade, [data-deal="accept"]').getBoundingClientRect();
          if (foot.bottom > innerHeight || foot.right > innerWidth) faults.push(`${el.id}: the button is outside the screen`);
          if (innerHeight > 600 && el.scrollHeight > el.clientHeight + 2) faults.push(`${el.id} scrolls by ${el.scrollHeight - el.clientHeight}px`);
        }
        closeTrade();
        return faults;
      }), [], `${bots + 1} players, ${width} x ${height}, a trade`);
    }
    await host.context().close();
  }));
});
test('kingdoms: every turn and every choice is in sight, on a phone and on a laptop', { timeout: 90000 }, async () => {
  const host = await running('kingdoms', 7, PHONE, 'ru-RU');
  const [code, id] = await host.evaluate(() => [state.code, state.me.id]);
  await server.room(code, (room, id) => {
    room.gp(id).hand.push(...room.draw(4));
    for (const pid of room.g.order) { room.gp(pid).gold = 12; room.gp(pid).city.push(...room.draw(4)); } // the deck lasts for four each
    room.onChange(room);
  }, id);
  await host.waitForFunction(() => full.game.me.hand.length >= 8);
  await host.evaluate(() => { socket.disconnect(); window.start = JSON.stringify(full); });
  // a turn of this character, and what is pressed in it; then what a player can't see
  const turn = (stage, char, act, cards = 8) => host.evaluate(async ([stage, char, act, cards]) => {
    for (const el of document.querySelectorAll('.toast, .overlay')) el.classList.add('hidden');
    full = state = JSON.parse(window.start);
    const g = full.game;
    g.players[full.me.id].city = ['laboratory.0', 'smithy.0', 'museum.0', 'armory.0']; // each has a button
    // the three with the most to say
    const wonders = Object.keys(CARDS.districts).filter(kind => CARDS.districts[kind].color === 'unique').sort((a, b) => t(`d.${b}.text`).length - t(`d.${a}.text`).length).map(kind => `${kind}.0`);
    // and the hand that needs the most room: eight different ones, the wordiest first
    const words = kind => t(`d.${kind}`).length * 3 + (CARDS.districts[kind].color === 'unique' ? t(`d.${kind}.text`).length : 0);
    g.me.hand = Object.keys(CARDS.districts).sort((a, b) => words(b) - words(a)).slice(0, cards).map((kind, i) => `${kind}.${i}`);
    g.stage = 'turns';
    delete g.sel.options;
    g.turn = { pid: full.me.id, char, stage, limit: 1, built: 0, used: {}, endsAt: Date.now() + 60000, drawn: stage === 'draw' ? wonders.slice(0, 3) : undefined };
    g.me.income = 3;
    targeting = null;
    render();
    GameTabs.open(document.querySelector('#actionPanel'));
    if (act) document.querySelector(`#actionPanel [data-act="${act}"]`).click();
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const open = document.querySelector('.overlay:not(.hidden) .sheet-body') || document.querySelector('#actionPanel');
    const faults = open.scrollHeight > open.clientHeight + 2 && open.checkVisibility() ? [`${open.scrollHeight - open.clientHeight}px hidden in ${open.id || open.className}`] : [];
    const board = document.querySelector('.my-board').getBoundingClientRect();
    if ([...document.querySelectorAll('.my-board .dcard')].some(c => c.checkVisibility() && c.getBoundingClientRect().bottom > board.bottom + 1)) faults.push('the hand or the city hangs out of its board');
    return faults.concat([...open.querySelectorAll('button')].filter(b => b.checkVisibility() && b.getBoundingClientRect().bottom > innerHeight).map(b => `${b.textContent.trim()} below the screen`));
  }, [stage, char, act, cards]);
  for (const [width, height] of [[844, 340], [375, 553], [390, 664], [1366, 660]]) {
    await host.setViewportSize({ width, height });
    await host.waitForFunction(phone => document.body.classList.contains('fit') === phone, width < 900);
    for (const [stage, char, act] of [['gather', 'king'], ['draw', 'king'], ['main', 'magician'], ['main', 'king'], ['main', 'warlord'], ['main', 'assassin', 'kill'], ['main', 'thief', 'rob'], ['main', 'magician', 'swapHands'], ['main', 'magician', 'redraw']]) {
      assert.deepEqual(await turn(stage, char, act), [], `${width} x ${height}, ${char}, ${act || stage}`);
    }
    // a hand of fifteen may scroll, its button doesn't leave the screen
    await turn('main', 'magician', 'redraw', 15);
    assert.ok(await host.locator('#chooserOk').evaluate(b => b.getBoundingClientRect().bottom <= innerHeight), `${width} x ${height}, fifteen cards to discard`);
    // whose building to destroy: the cities come up by themselves, and the table comes back after the choice
    await turn('main', 'warlord', 'destroy');
    const target = host.locator('#cities .can-target:visible').first();
    await target.waitFor();
    await target.evaluate(el => el.click());
    assert.equal(await host.locator('#actionPanel').isVisible(), true);
  }
  await host.context().close();
});
for (const [game, few, many] of [['mafia', 7, 11], ['poker', 3, 5], ['tycoon', 3, 7], ['spy', 4, 11], ['kingdoms', 3, 7]]) {
  test(`${game}: on a phone every part of the table is one screen`, { timeout: 90000 }, async () => {
    await Promise.all([few, many].map(async bots => {
      const host = await running(game, bots, PHONE, 'ru-RU');
      if (game === 'mafia') { await host.locator('#revealCard').click(); await host.locator('#revealDone').click(); }
      for (const [width, height] of [[844, 340], [375, 553], [390, 664]]) {
        await host.setViewportSize({ width, height });
        await host.waitForFunction(() => document.body.classList.contains('fit'));
        const names = await host.locator('.game-tabs button').allTextContents();
        for (const [i, name] of names.entries()) {
          await host.evaluate(i => { for (const o of document.querySelectorAll('.overlay')) o.classList.add('hidden'); document.querySelectorAll('.game-tabs button')[i].click(); }, i);
          await settled(host, `${bots + 1} players, ${width} x ${height}, ${name}`);
        }
        await host.evaluate(() => document.querySelector('.game-tabs button').click());
      }
      // too low for a table and its buttons, or a computer: an ordinary page without tabs
      for (const size of [{ width: 390, height: 420 }, LAPTOP]) {
        await host.setViewportSize(size);
        await host.waitForFunction(() => !document.body.classList.contains('fit'));
        assert.equal(await host.locator('.game-tabs').isVisible(), false);
      }
      await host.context().close();
    }));
  });
}

test("mafia: on a phone a night and a vote leave every player's button whole", { timeout: 90000 }, async () => {
  await Promise.all([5, 7, 11].map(async bots => {
    const host = await running('mafia', bots, PHONE, 'ru-RU');
    await host.locator('#revealCard').click();
    await host.locator('#revealDone').click();
    await host.evaluate(() => { socket.disconnect(); for (const el of document.querySelectorAll('.toast, .overlay')) el.classList.add('hidden'); });
    // the fullest seats: a partner's choice, a check, a mark with a note, votes for everybody
    const scene = name => host.evaluate(name => {
      const me = state.me, others = state.players.filter(p => p.id !== me.id), [first, second, third] = others;
      for (const p of state.players) { p.alive = true; delete p.role; }
      state.votes = {};
      state.phase = name === 'vote' ? 'vote' : 'night';
      me.role = name === 'vote' ? 'cop' : name;
      notes.marks = { [second.id]: 'black' };
      notes.notes = { [second.id]: 'молчит второй день' };
      if (name === 'mafia') first.role = 'mafia';
      if (name === 'vote') { third.alive = false; third.role = 'citizen'; state.votes = Object.fromEntries(others.filter(p => p.alive).map((p, i, all) => [p.id, all[(i + 1) % all.length].id])); }
      else state.night = { hasAction: true, mafiaKills: true, validTargets: (name === 'doctor' ? state.players : others).filter(p => p.role !== 'mafia').map(p => p.id), myTarget: name === 'mafia' ? second.id : 'none', ...(name === 'mafia' && { mafiaVotes: { [me.id]: second.id, [first.id]: 'none' } }) };
      render();
    }, name);
    for (const [width, height] of [[844, 340], [375, 553], [390, 664]]) {
      await host.setViewportSize({ width, height });
      for (const name of ['mafia', 'doctor', 'cop', 'vote']) {
        await scene(name);
        await settled(host, `${bots + 1} players, ${width} x ${height}, ${name}`);
        assert.ok(await host.locator('#table .seat > button:not(.mark-btn)').count() >= bots - 1, `${name}: a button for each`);
      }
    }
    await host.context().close();
  }));
});

test('on a phone your turn leads back to the table, but never away from what you are writing', async () => {
  const host = await running('tycoon', 1, PHONE);
  const at = () => host.evaluate(() => document.querySelector('#game').dataset.at);
  await host.locator('#turnPanel .primary').first().waitFor(); // the host begins or the bot has had its turn
  await host.locator('.game-tabs button').last().click();
  assert.equal(await at(), '2');
  // the question is gone and comes again
  const ask = on => host.evaluate(on => { const p = document.querySelector('#turnPanel'); if (on) p.innerHTML = p.was; else { p.was = p.innerHTML; p.innerHTML = ''; } p.classList.toggle('mine', on); }, on);
  const frame = () => host.waitForTimeout(60);
  await ask(false); await frame(); await ask(true); await frame();
  assert.equal(await at(), '0', 'the table is back');
  await host.locator('.game-tabs button').last().click();
  await host.evaluate(() => { const i = document.createElement('input'); i.id = 'note'; document.querySelector('.news').append(i); i.focus(); });
  await ask(false); await frame(); await ask(true); await frame();
  assert.equal(await at(), '2', 'the player goes on writing');
  assert.ok(await host.locator('.game-tabs button').first().evaluate(b => b.classList.contains('new')), 'a dot says that the table waits');
  await host.context().close();
});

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
test('the end of a game on a phone: everybody\'s points are in sight without scrolling', { timeout: 90000 }, async () => {
  await Promise.all(['mafia', 'spy', 'poker', 'tycoon'].map(async game => {
    const host = await running(game, 5, PHONE, 'ru-RU');
    await server.room(await host.evaluate(() => state.code), room => {
      if (room.endGame) { room.endGame(room.players[0].id); room.touch(); return; }
      for (const p of room.players) if (p.role === 'mafia') p.alive = false; // Mafia's room
      room.checkWin();
    });
    await host.locator('#results').waitFor();
    for (const [width, height] of [[390, 664], [844, 340]]) {
      await host.setViewportSize({ width, height });
      assert.deepEqual(await host.evaluate(async () => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const box = document.querySelector('#resultsBody').getBoundingClientRect(), lines = [...document.querySelectorAll('#resultsBody .results li')];
        const foot = document.querySelector('#resultsFoot').getBoundingClientRect();
        return [...(lines.length === 6 ? [] : [`${lines.length} lines`]), ...(foot.bottom > innerHeight ? ['the button is below the screen'] : []),
          ...lines.filter(li => li.lastElementChild.getBoundingClientRect().bottom > box.bottom).map(li => `${li.textContent.trim()} is out of sight`)];
      }), [], `${game}, ${width} x ${height}`);
    }
    await host.context().close();
  }));
});
