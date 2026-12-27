'use strict';

// What a player needs first is in view and whole: the way in from an invitation, who sits where in
// Mafia, the cards to play in Kingdoms, the bet in Poker.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, browser3d, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser3d?.close(); await browser?.close(); await server?.stop(); });

const SMALL = { width: 390, height: 664 }; // what a phone's browser leaves of the screen
const adult = page => page.context().addInitScript(() => localStorage.setItem('pk.age18', '1'));

/** A player with an open room; `bots` join it and the game starts. */
async function table(game, { bots = 0, flat = false, three = false, button = '#createBtn', ...options } = {}) {
  const host = await guest(three ? browser3d : browser, server, 'Danil', 'phone', { viewport: SMALL, reducedMotion: 'reduce', ...options });
  await adult(host);
  if (flat) await host.addInitScript(() => { // a device that draws no 3D
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return type === 'webgl2' ? null : getContext.call(this, type, ...rest); };
  });
  await host.goto(`${server.url}/${game}/${three ? '?3d' : ''}`);
  await host.locator(button).waitFor();
  await clearDialogs(host);
  await host.click(button);
  await host.locator('#lobby').waitFor();
  if (bots) {
    for (let i = 0; i < bots; i++) await host.evaluate(() => send('addBot', { lang }));
    await host.evaluate(() => send('start'));
    await host.locator('#game').waitFor();
  }
  return { host, code: await host.evaluate(() => state.code) };
}

for (const game of ['mafia', 'spy', 'poker', 'tycoon', 'kingdoms']) {
  test(`${game}: an invitation leads straight to the table`, async () => {
    const { host, code } = await table(game);
    const link = `${server.url}/${game}/?room=${code}`;

    // somebody the site knows sits down at once, and once only
    const friend = await guest(browser, server, 'Friend', 'phone', { viewport: SMALL, reducedMotion: 'reduce' });
    await adult(friend);
    await friend.goto(link);
    await friend.locator('#lobby').waitFor();
    await friend.reload();
    await friend.locator('#lobby').waitFor();
    assert.equal(await friend.evaluate(() => state.players.length), 2);

    // somebody new sees where to type a name without scrolling
    const context = await browser.newContext({ viewport: SMALL, hasTouch: true, reducedMotion: 'reduce', locale: 'ru-RU', extraHTTPHeaders: { 'X-Forwarded-For': `10.1.0.${game.length}` } });
    const newcomer = await context.newPage();
    await adult(newcomer);
    await newcomer.goto(link);
    await newcomer.locator('#authUser').waitFor();
    const { y, height } = await newcomer.locator('#authSubmit').boundingBox();
    assert.ok(y + height <= SMALL.height, `the button ends at ${Math.round(y + height)} of ${SMALL.height}`);
    await newcomer.fill('#authUser', 'Нина');
    await newcomer.click('#authSubmit');
    await newcomer.locator('#lobby').waitFor();
    assert.equal(await newcomer.evaluate(() => state.players.length), 3);

    // a room that is gone: the welcome screen, and no old code left in the address
    await friend.evaluate(() => send('leave'));
    await friend.goto(`${server.url}/${game}/?room=ZZZZ`);
    await friend.waitForFunction(() => !location.search);
    await friend.locator('#createBtn').waitFor();

    assert.deepEqual([...host.errors, ...friend.errors], []);
    await Promise.all([host, friend, newcomer].map(p => p.context().close()));
  });
}

test('mafia: long names and lists of votes are whole on a phone', async () => {
  const { host } = await table('mafia', { bots: 7, locale: 'ru-RU' });
  await host.evaluate(() => {
    socket.disconnect();
    const names = ['Александра', 'Константин П', 'Ян', 'Екатерина Вторая', 'Максим Горький', 'Владислав', 'Christopher'];
    const others = state.players.filter(p => p.id !== state.me.id);
    others.forEach((p, i) => { p.name = names[i]; });
    state.phase = 'vote';
    state.votes = Object.fromEntries(others.slice(0, 6).map(p => [p.id, state.me.id]));
    render();
  });
  for (const width of [320, 360, 390, 430]) {
    await host.setViewportSize({ width, height: 844 });
    const cut = await host.evaluate(() => [...document.querySelectorAll('.seat .name, .seat .votes')]
      .filter(e => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2).map(e => e.textContent));
    assert.deepEqual(cut, [], `${width} px`);
    assert.equal(await host.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await host.context().close();
});

test('mafia: in the competitive game no seat number covers a name on a phone', async () => {
  const { host } = await table('mafia', { button: '#clubBtn' });
  await host.click('#fillBots');
  await host.waitForFunction(() => state.players.length === 10);
  await host.click('#startBtn');
  await host.locator('#game .seat .num').first().waitFor();
  const covered = await host.evaluate(() => [...document.querySelectorAll('#game .seat')].filter(seat => {
    const num = seat.querySelector('.num').getBoundingClientRect(), words = document.createRange();
    words.selectNodeContents(seat.querySelector('.name'));
    return [...words.getClientRects()].some(r => r.left < num.right - 1 && r.right > num.left + 1 && r.top < num.bottom - 1 && r.bottom > num.top + 1);
  }).map(seat => seat.innerText));
  assert.deepEqual(covered, []);
  await host.context().close();
});

test('mafia: the welcome screen fits a laptop while a game goes on, and leads back to it', async () => {
  const { host } = await table('mafia', { bots: 4, viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, locale: 'ru-RU' });
  await host.evaluate(() => { homeView = true; render(); });
  await host.locator('.active-game').waitFor();
  assert.equal(await host.evaluate(() => document.documentElement.scrollWidth), 1280);
  const [back, create] = await Promise.all(['.active-game', '#createBtn'].map(s => host.locator(s).boundingBox()));
  assert.ok(back.y < create.y, 'the game that goes on comes first');
  await host.context().close();
});

test('kingdoms: on a phone the cards I can play and the end of the turn are in view', async () => {
  const { host } = await table('kingdoms', { bots: 3, locale: 'ru-RU' });
  await host.evaluate(() => {
    socket.disconnect();
    const g = state.game;
    for (const p of Object.values(g.players)) p.chars = [];
    Object.assign(g, { stage: 'turns', called: 4, turn: { pid: state.me.id, char: 'king', stage: 'main', limit: 1, built: 0, used: {} } });
    g.players[state.me.id].chars = g.me.chars = ['king'];
    pickDismissed = true;
    render();
    for (const box of document.querySelectorAll('.overlay')) box.classList.add('hidden');
    scrollTo(0, 0);
  });
  const [card, end] = await Promise.all(['#myBoard .hand .dcard', '#actionPanel [data-act="endTurn"]'].map(s => host.locator(s).first().boundingBox()));
  assert.ok(card.y + card.height < end.y, `the cards end at ${Math.round(card.y + card.height)}, the button starts at ${Math.round(end.y)}`);
  assert.ok(card.width >= 56, `the cards are ${Math.round(card.width)} px wide`);
  assert.ok(end.y + end.height <= SMALL.height, 'the button is on the screen');
  await host.context().close();
});

test('poker: the bet fits its panel on a computer', async () => {
  const { host } = await table('poker', { bots: 2, viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, locale: 'ru-RU' });
  await host.locator('#raiseInput').waitFor({ timeout: 60000 });
  for (const width of [1440, 1280, 1100, 1000]) {
    await host.setViewportSize({ width, height: 800 });
    const spare = await host.evaluate(() => document.querySelector('#pkDock').getBoundingClientRect().right - document.querySelector('#raiseInput').getBoundingClientRect().right);
    assert.ok(spare >= 12, `${width} px: ${Math.round(spare)} px left`);
  }
  await host.context().close();
});

test('poker: at the showdown the names of the hands leave the cards uncovered on a computer', async () => {
  // on the flat table, whose cards the page can measure; the 3D ones are only in the picture
  const { host } = await table('poker', { bots: 3, flat: true, viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  await host.waitForFunction(() => H()?.stage === 'betting');
  // everybody turns their cards over at once: a hand that ends so would take many deals to come by
  const covered = await host.evaluate(() => {
    socket.removeAllListeners();
    const h = H();
    const cards = ['2c', '3d', '9h', '9s', 'Kd', '4c', '8h', '6s'];
    h.stage = 'done';
    h.board = ['4s', '7d', '7h', 'Qs', '7c'];
    h.folded = {};
    h.seats.forEach((pid, i) => { h.hole[pid] = cards.slice(i * 2, i * 2 + 2); h.shown[pid] = true; });
    const names = [['trips', { a: '7' }], ['full', { a: '7', b: '9' }], ['twoPair', { a: 'Q', b: '7' }], ['pair', { a: '7' }]];
    h.result = {
      pots: [{ amount: 40, winners: [h.seats[1]], eligible: h.seats }], net: { [h.seats[1]]: 30 }, labels: [],
      best: Object.fromEntries(h.seats.map((pid, i) => [pid, { cat: 3, cards: h.board, name: { key: `pk.h.${names[i][0]}`, params: names[i][1] } }])),
    };
    T.result = { n: h.n, at: 0, done: true };
    render();
    for (const a of document.querySelector('#pkTable').getAnimations({ subtree: true })) a.finish();
    const rect = el => el.getBoundingClientRect();
    const cards3 = [...document.querySelectorAll('.pk-hole .pc3')].map(rect);
    return [...document.querySelectorAll('.pk-seat:not(.me) .pk-hname.on')].map(el => {
      const a = rect(el);
      return { name: el.textContent, height: Math.max(...cards3.map(c => a.left < c.right && a.right > c.left ? Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) : 0)) };
    });
  });
  assert.equal(covered.length, 3);
  for (const { name, height } of covered) assert.ok(height <= 8, `"${name}" covers ${Math.round(height)} px of a card`);
  await host.context().close();
});

for (const three of [false, true]) for (const locale of ['en-US', 'ru-RU']) {
  test(`spy: whole names around the phone table (${locale}, ${three ? '3D' : 'flat'})`, async t => {
    if (three && browser.browserType().name() !== 'chromium') return t.skip('Chromium with SwiftShader');
    if (three) browser3d ??= await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const { host } = await table('spy', { bots: three ? 9 : 11, locale, three, flat: !three, viewport: { width: 360, height: 640 } });
    if (three) await host.locator('#spyTable.has-3d .placed').first().waitFor();
    const order = await host.evaluate(() => {
      socket.disconnect();
      return [state.me.id, ...state.game.order.filter(id => id !== state.me.id)];
    });
    for (const [width, height] of [[360, 640], [375, 553], [390, 844], [844, 340]]) {
      await host.setViewportSize({ width, height });
      for (let n = 3; n <= (three ? 10 : 12); n++) for (const myTurn of [false, true]) {
        await host.evaluate(async ({ ids, myTurn }) => {
          state.everybody ??= state.players;
          state.players = state.everybody.filter(p => ids.includes(p.id));
          state.game.order = ids;
          state.game.round.asker = ids[myTurn ? 0 : 1];
          const names = lang === 'ru' ? ['Бот Клара', 'Александрина', 'Константин П', 'Владиславичи'] : ['Bot Boris', 'Maximilian W', 'ChristopherW', 'WilliamJames'];
          ids.forEach((id, i) => { member(id).name = names[i % names.length]; });
          renderGame();
          await document.fonts.ready;
          // Reduced motion places the pawns immediately. Give the canvas resize and camera a frame each.
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        }, { ids: order.slice(0, n), myTurn });
        const problems = await host.evaluate(({ n, three, myTurn }) => {
          const place = el => document.querySelector(el).getBoundingClientRect();
          const hit = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
          const panels = ['.topbar', '.sp-status', '.sp-acts', '.spy-card-box'].map(place);
          if (hit(panels[2], panels[3])) return ['actions pushed down'];
          if (three && document.querySelectorAll('.has-3d .sp-seat.placed').length !== n) return ['missing 3D seats'];
          const tags = [...document.querySelectorAll('.sp-tag')];
          if (tags.length !== n) return ['missing seats'];
          // on the smallest screens the buttons to choose a player take the table's place
          if (myTurn && n > 7 && tags.every(el => !el.checkVisibility())) return [];
          const boxes = tags.map(el => el.getBoundingClientRect());
          return tags.filter((el, i) => {
            const b = el.querySelector('b'), a = boxes[i];
            return !a.width || !a.height || b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1 ||
              (n <= 6 && b.clientHeight > parseFloat(getComputedStyle(b).lineHeight) + 1) ||
              a.left < 0 || a.right > innerWidth || a.top < 0 || a.bottom > innerHeight ||
              panels.some(p => hit(a, p)) || boxes.some((r, j) => j !== i && hit(a, r));
          }).map(el => el.textContent);
        }, { n, three, myTurn });
        assert.deepEqual(problems, [], `${width} x ${height}, ${n} players, ${myTurn ? 'my' : 'another'} turn: ${problems}`);
      }
    }
    await host.context().close();
  });
}

test('spy: on a phone everybody I can ask is above my card', async () => {
  const { host } = await table('spy', { bots: 4 });
  const pick = host.locator('.sp-pick button');
  // the turn to ask comes round: until then somebody else is asking
  await pick.first().waitFor({ timeout: 90000 });
  const { last, bar } = await host.evaluate(() => ({
    last: Math.max(...[...document.querySelectorAll('.sp-pick button')].map(b => b.getBoundingClientRect().bottom)),
    bar: document.querySelector('.spy-card-box').getBoundingClientRect().top,
  }));
  assert.ok(last <= bar, `the names end at ${Math.round(last)}, my card begins at ${Math.round(bar)}`);
  await host.context().close();
});

test('tycoon: the names of a small group are whole on a phone', async () => {
  const { host } = await table('tycoon', { bots: 3 });
  const names = () => host.evaluate(() => {
    state.players.find(p => p.id === state.me.id).name = 'Alexandrina V';
    render();
    return [...document.querySelectorAll('.pc-name')].filter(el => el.scrollWidth > el.clientWidth).map(el => el.textContent);
  });
  assert.deepEqual(await names(), []);
  const strip = await host.evaluate(() => { const el = document.querySelector('.player-list'); return el.scrollWidth - el.clientWidth; });
  assert.ok(strip <= 0, 'all four fit without scrolling');
  await host.context().close();
});
