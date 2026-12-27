'use strict';

// Whole games of Kingdoms, every move made by pressing what's on the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
test.before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
test.after(async () => { await browser?.close(); await server?.stop(); });

// What a player would press next, by looking at the page.
const nextMove = () => {
  const on = sel => { const b = document.querySelector(sel); return b && !b.disabled && b.getClientRects().length ? sel : null; };
  if (state.phase === 'ended') return { over: true };
  const choice = '#chooser:not(.hidden) [data-i]:not(:disabled)'; // how the Abbot takes the income
  if (on(choice)) return { press: choice };
  const card = [...document.querySelectorAll('#cardModal:not(.hidden) [data-build="gold"]:not(:disabled)')].length;
  if (card) return { press: '#cardActions [data-build="gold"]' };
  const g = state.game;
  if (g.stage === 'select') return { press: on('#pickBody [data-pick]') || on('#actionPanel [data-act="openPick"]') };
  if (!g.turn || g.turn.pid !== state.me.id) return {};
  const poor = !g.me.hand.some(c => !g.me.buildProblems[c]);
  const affordable = g.me.hand.find(c => !g.me.buildProblems[c] && g.me.buildCosts[c] <= g.players[state.me.id].gold);
  if (g.turn.stage === 'main' && affordable && g.turn.built < g.turn.limit) return { press: on(`#myBoard [data-hand="${affordable}"]`) };
  return { press: (poor ? ['#actionPanel [data-act="cards"]'] : []).concat(['#actionPanel [data-act="gold"]', '#actionPanel [data-keep]', '#actionPanel [data-act="income"]:not(:disabled)', '#actionPanel [data-act="endTurn"]']).map(on).find(Boolean) };
};

let games = 0;
async function play({ size, locale, viewport, on = browser }) {
  games += 1;
  const names = ['a', 'b', 'c'].map(x => `K${games}${x}`);
  const pages = await Promise.all(names.map(n => guest(on, server, n, size, { locale, reducedMotion: 'reduce', ...(viewport ? { viewport } : {}) })));
  const [host, ...others] = pages;
  await host.goto(`${server.url}/kingdoms/`);
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.click('#createBtn');
  await host.locator('#lobby').waitFor();
  const code = (await host.textContent('#topCode')).trim();
  for (const p of others) {
    await p.goto(`${server.url}/kingdoms/?room=${code}&join=1`);
    await p.locator('#lobby').waitFor();
    await clearDialogs(p);
  }
  await host.evaluate(() => send('settings', { districtsToEnd: 5, turnSeconds: 0, pickSeconds: 0 }));
  await clearDialogs(host);
  await host.click('#startBtn');
  for (const p of pages) await p.locator('#game').waitFor();
  return pages;
}

// The bar at the top must hold the widest room code there can be, whatever code this table got.
const widestCode = () => { document.querySelector('#topCode').textContent = 'WWWW'; };

// Nothing of a player's city, hand or turn may stick out of the screen, and a phone doesn't scroll sideways.
const sticksOut = () => {
  const wide = document.documentElement.scrollWidth - screen.width;
  const out = [...document.querySelectorAll('#myBoard .dcard, .opp .dcard, #actionPanel button, .topbar button')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.left < -1 || r.right > screen.width + 1); });
  return wide > 0 && screen.width < 1000 ? `${wide}px wider` : out.map(e => e.className).join() || null;
};

test('whole games of Kingdoms', { concurrency: 2 }, async t => {
  await Promise.all([{ size: 'desktop', locale: 'en-US' }, { size: 'phone', locale: 'ru-RU' }].map(o => t.test(`${o.size}, ${o.locale}: a game reaches the results`, { timeout: 600000 }, async () => {
    const pages = await play(o);
    let seen = '', since = Date.now();
    for (let over = false; !over;) {
      const now = await pages[0].evaluate(() => JSON.stringify([state.phase, state.game.round, state.game.stage, state.game.sel && state.game.sel.step, state.game.turn, state.game.log.at(-1)]));
      if (now !== seen) { seen = now; since = Date.now(); assert.equal(await pages[1].evaluate(sticksOut), null); }
      if (Date.now() - since >= 60000) {
        const players = await Promise.all(pages.map(p => p.evaluate(() => ({
          id: state.me.id, sel: state.game.sel, pickDismissed,
          pickHidden: document.querySelector('#pickModal').classList.contains('hidden'),
        }))));
        assert.fail(`the game got stuck: ${now} players: ${JSON.stringify(players)}`);
      }
      for (const page of pages) {
        const move = await page.evaluate(nextMove);
        if (move.over) { over = true; break; }
        if (move.press) await page.locator(move.press).first().click({ timeout: 3000 }).catch(e => { if (!/Timeout/.test(e.message)) throw e; }); // the turn moved on
      }
    }
    for (const page of pages) await page.locator('#results').waitFor();
    assert.deepEqual(pages.flatMap(p => p.errors), [], 'script errors on the page');
    await Promise.all(pages.map(p => p.context().close()));
  })));
});

test('a small phone fits the table, and other hands stay secret', async () => {
  const pages = await play({ size: 'phone', locale: 'ru-RU', viewport: { width: 320, height: 568 } });
  for (const p of pages) assert.equal(await p.evaluate(sticksOut), null);
  for (const width of [320, 360, 381, 390]) {
    await pages[0].setViewportSize({ width, height: 844 });
    await pages[0].evaluate(widestCode);
    assert.equal(await pages[0].evaluate(sticksOut), null, `${width}px wide`);
  }
  // only my own cards and character are anywhere on the page
  const hands = await Promise.all(pages.map(p => p.evaluate(() => state.game.me.hand)));
  for (const [i, p] of pages.entries()) {
    const html = await p.evaluate(() => document.body.innerHTML + JSON.stringify(state));
    for (const card of hands.filter((_, j) => j !== i).flat()) assert.ok(!html.includes(`"${card}"`), `${card} shows to another player`);
  }
  await Promise.all(pages.map(p => p.context().close()));
});

test('kingdoms: characters to choose from fit after the window changes between phone and computer size', async () => {
  const pages = await play({ size: 'phone', viewport: { width: 390, height: 844 } });
  const picking = '#pickBody [data-pick]';
  const page = await Promise.any(pages.map(p => p.locator(picking).first().waitFor({ timeout: 10000 }).then(() => p)));
  const spills = () => [...document.querySelectorAll('#pickBody .ccard')].filter(c => {
    const box = c.getBoundingClientRect();
    return [...c.querySelectorAll('.cc-name, .cc-text, .cc-income')].some(e => { const r = e.getBoundingClientRect(); return r.right > box.right + 1 || e.scrollWidth > e.clientWidth + 1; });
  }).map(c => c.querySelector('.cc-name').textContent);
  for (const [width, strips] of [[1440, false], [390, true]]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForFunction(on => [...document.querySelectorAll('#pickBody .ccard')].every(c => c.classList.contains('strip') === on), strips);
    assert.deepEqual(await page.evaluate(spills), [], `${width} px`);
  }
  await Promise.all(pages.map(p => p.context().close()));
});

test('kingdoms: after the last build of a turn no card in the hand says it can be built', async () => {
  const pages = await play({ size: 'phone', viewport: { width: 390, height: 844 } });
  const built = () => state.phase === 'playing' && state.game.turn?.pid === state.me.id && state.game.turn.stage === 'main' && state.game.turn.built >= state.game.turn.limit && state.game.turn.built > 0 && state.game.me.hand.some(c => kindOf(c) !== 'stables');
  let page;
  for (const until = Date.now() + 60000; !page && Date.now() < until;) {
    for (const p of pages) {
      if (await p.evaluate(built)) { page = p; break; }
      const move = await p.evaluate(nextMove);
      if (move.press) await p.locator(move.press).first().click({ timeout: 3000 }).catch(() => {});
    }
  }
  assert.ok(page, 'nobody built anything');
  // with every price covered, only the used-up build is in the way
  const notes = await page.evaluate(() => {
    const g = state.game;
    g.players[state.me.id].gold = 99; g.me.buildProblems = {};
    render();
    return [...document.querySelectorAll('#myBoard [data-hand]')].filter(b => kindOf(b.dataset.hand) !== 'stables').map(b => b.querySelector('.hand-note').textContent);
  });
  assert.ok(notes.length, 'an empty hand shows nothing');
  assert.deepEqual([...new Set(notes)], ['not this turn']);
  assert.match(await page.textContent('#actionPanel'), /built all you can this turn/);
  await Promise.all(pages.map(p => p.context().close()));
});

test('kingdoms: in 3D a city is a town, its districts can be pressed, and switching 3D off brings the cards back', async t => {
  if (browser.browserType().name() !== 'chromium') return t.skip('only Chromium draws 3D without a graphics card here');
  const drawing = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-rasterization'] });
  t.after(() => drawing.close());
  const pages = await play({ size: 'phone', viewport: { width: 390, height: 844 }, on: drawing });
  const busy = await Promise.all(pages.map(p => p.evaluate(() => state.game.sel.seq[state.game.sel.step] === state.me.id)));
  const page = pages[busy.indexOf(false)]; // someone whose table isn't covered by the characters to choose from
  await page.goto(`${page.url()}${page.url().includes('?') ? '&' : '?'}3d`);
  await page.locator('#game').waitFor();
  await clearDialogs(page);
  await page.locator('.cities.has-3d').waitFor({ timeout: 60000 });
  await page.evaluate(() => { state.game.players[state.me.id].city = ['tavern.1', 'castle.1', 'harbor.1', 'keep.1', 'market.1']; render(); });
  const town = '#myBoard .city-row.town';
  assert.equal(await page.locator(`${town} .dcard`).count(), 5);
  assert.equal(await page.evaluate(sticksOut), null);
  // every town's ground lies under its cards, also after a city lower on the page grows and the canvas with it
  const astray = () => page.evaluate(async () => {
    const { T, scene, lands } = await import(document.querySelector('[href^="/ds/stage.js"]').href), canvas = document.querySelector('.cities-3d').getBoundingClientRect(), grounds = [];
    scene.updateMatrixWorld();
    scene.traverse(o => { if (o.geometry?.type === 'PlaneGeometry' && o.material.map?.isCanvasTexture) grounds.push(lands(new T.Vector3().setFromMatrixPosition(o.matrixWorld))); });
    return [...document.querySelectorAll('.city-row')].filter(row => row.checkVisibility()).map(row => {
      const r = row.getBoundingClientRect(), x = r.left + r.width / 2 - canvas.left, y = r.top + r.height / 2 - canvas.top;
      return Math.round(Math.min(...grounds.map(g => Math.hypot(g[0] - x, g[1] - y))));
    });
  });
  assert.ok(Math.max(...await astray()) < 6, `towns off their cards by ${await astray()} px`);
  await page.locator('.game-tabs button').nth(1).click(); // the others' cities
  await page.waitForTimeout(300);
  assert.equal((await astray()).length, pages.length - 1);
  assert.ok(Math.max(...await astray()) < 6, `the others' towns are off their cards by ${await astray()} px`);
  await page.evaluate(() => { const last = [...document.querySelectorAll('#cities [data-pid]')].filter(e => e.offsetParent).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).at(-1).dataset.pid; state.game.players[last].city = ['tavern.2', 'castle.2', 'harbor.2', 'keep.2', 'market.2', 'temple.2', 'manor.2']; render(); });
  await page.waitForFunction(() => [...document.querySelectorAll('.city-row.town')].some(r => r.querySelectorAll('.dcard').length === 7));
  await page.waitForTimeout(1500); // the new models load
  assert.ok(Math.max(...await astray()) < 6, `after a city grew, towns are off their cards by ${await astray()} px`);
  await page.locator('.game-tabs button').first().click();
  await page.locator(`${town} .dcard`).first().click();
  await page.locator('#cardModal').waitFor();
  await clearDialogs(page);
  await page.evaluate(() => document.getElementById('table3dSwitch').click());
  await page.locator('.cities:not(.has-3d)').waitFor();
  assert.equal(await page.locator('.city-row.town').count(), 0);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#myBoard .city-row .dcard')].filter(e => e.style.left || e.getBoundingClientRect().height < 30).length), 0);
  assert.deepEqual(page.errors, [], 'script errors on the page');
});
