'use strict';

// What a player needs first is in view and whole: the way in from an invitation, who sits where in
// Mafia, the cards to play in Kingdoms, the bet in Poker.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

const SMALL = { width: 390, height: 664 }; // what a phone's browser leaves of the screen
const adult = page => page.context().addInitScript(() => localStorage.setItem('pk.age18', '1'));

/** A player with an open room; `bots` join it and the game starts. */
async function table(game, { bots = 0, ...options } = {}) {
  const host = await guest(browser, server, 'Danil', 'phone', { viewport: SMALL, reducedMotion: 'reduce', ...options });
  await adult(host);
  await host.goto(`${server.url}/${game}/`);
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.click('#createBtn');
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
  const [card, city, end] = await Promise.all(['#myBoard .hand .dcard', '#myBoard .city-row', '#actionPanel [data-act="endTurn"]'].map(s => host.locator(s).first().boundingBox()));
  assert.ok(card.y + card.height / 2 < end.y, `the cards start at ${Math.round(card.y)}, the button at ${Math.round(end.y)}`);
  assert.ok(end.y + end.height <= SMALL.height, 'the button is on the screen');
  assert.ok(city.y > card.y, 'the hand comes before the city');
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
