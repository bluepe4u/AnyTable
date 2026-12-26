'use strict';

// Poker in real browsers: hands played with the buttons on the page, and what other people's cards
// look like until they are turned over.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server, table = 0;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

// guests at a table with cards dealt; pages[0] is the host
async function play(count, { size = 'desktop', options } = {}) {
  table += 1;
  const pages = await Promise.all(Array.from({ length: count }, (_, i) => guest(browser, server, `K${table}${'abcdefgh'[i]}`, size, options)));
  await Promise.all(pages.map(p => p.context().addInitScript(() => localStorage.setItem('pk.age18', '1'))));
  const [host, ...others] = pages;
  await host.goto(`${server.url}/poker/`);
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.click('#createBtn');
  await host.locator('#lobby').waitFor();
  const code = (await host.textContent('#topCode')).trim();
  for (const p of others) {
    await p.goto(`${server.url}/poker/?room=${code}&join=1`);
    await p.locator('#lobby').waitFor();
    await clearDialogs(p);
  }
  await clearDialogs(host);
  await host.click('#startBtn');
  for (const p of pages) await p.locator('.pk-seat.me .pk-hole [data-card]').first().waitFor();
  const ids = await Promise.all(pages.map(p => p.evaluate(() => state.me.id)));
  return {
    pages,
    // whoever is to act, once their buttons are there
    async turn() {
      const to = await host.waitForFunction(() => state.game.hand?.stage === 'betting' && state.game.hand.toAct).then(x => x.jsonValue());
      const p = pages[ids.indexOf(to)];
      await p.locator('#pkDock [data-act="fold"]').waitFor();
      return p;
    },
    async close() {
      const errors = pages.flatMap(p => p.errors);
      await Promise.all(pages.map(p => p.context().close()));
      assert.deepEqual(errors, [], 'script errors on the page');
    },
  };
}
const moves = p => p.evaluate(() => state.game.hand.actions.length);
async function press(g, p, act) {
  const before = await moves(p);
  await p.click(`#pkDock [data-act="${act}"]`);
  await Promise.all(g.pages.map(x => x.waitForFunction(n => state.game.hand.actions.length > n, before)));
}
// cards of other players that a page shows or was told
const others = p => p.evaluate(() => ({
  told: state.game.hand.seats.filter(id => id !== state.me.id && state.game.hand.hole[id]).length,
  shown: document.querySelectorAll('.pk-seat:not(.me) .pk-hole [data-card]').length,
}));

test("poker: a hand to the showdown; nobody's cards show before it, and the session ends in the lobby", async () => {
  const g = await play(2);
  const [host] = g.pages;
  await press(g, await g.turn(), 'call');
  await press(g, await g.turn(), 'check');
  await host.waitForFunction(() => state.game.hand.board.length === 3);
  for (const p of g.pages) assert.deepEqual(await others(p), { told: 0, shown: 0 });
  // a reload in the middle of a turn comes back to the same decision
  const reloaded = await g.turn();
  await reloaded.reload();
  await reloaded.locator('#pkDock [data-act="check"]').waitFor();
  // everything in, then a call
  const p = await g.turn();
  await p.locator('#pkDock [data-preset]').last().click();
  await press(g, p, 'raise');
  await host.click('#finishBtn'); // the session ends after this hand
  await host.click('#askBox:not(.hidden) button.danger');
  await press(g, await g.turn(), 'call');
  await host.locator('.pk-res').first().waitFor({ timeout: 30000 });
  assert.equal(await host.locator('.pk-seat:not(.me) .pk-hole [data-card]').count(), 2, 'both hands are open');
  await host.waitForFunction(() => state.phase === 'ended');
  assert.equal(await host.evaluate(() => state.game.final.reduce((sum, x) => sum + x.net, 0)), 0, 'no chips made or lost');
  await host.waitForTimeout(3000); // the results and the offer to save the account come a moment later
  await host.evaluate(() => { for (const el of document.querySelectorAll('.overlay')) el.classList.add('hidden'); });
  await host.click('#pkDock #restartBtn');
  await host.locator('#lobby').waitFor();
  await g.close();
});

test('poker: someone watching sees the hands turned over, also after a reload', async () => {
  const g = await play(2);
  const [host] = g.pages;
  const code = (await host.textContent('#topCode')).trim();
  const watcher = await guest(browser, server, 'Watcher', 'phone');
  await watcher.context().addInitScript(() => localStorage.setItem('pk.age18', '1'));
  g.pages.push(watcher);
  await watcher.goto(`${server.url}/poker/?room=${code}&join=1`);
  await watcher.locator('#game').waitFor();
  assert.equal(await watcher.locator('.pk-seat.me').count(), 0);
  assert.equal((await others(watcher)).shown, 0);
  const p = await g.turn();
  await p.locator('#pkDock [data-preset]').last().click();
  await press(g, p, 'raise');
  await host.click('#pauseBtn'); // the cards stay on the table
  await press(g, await g.turn(), 'call');
  const open = () => watcher.waitForFunction(() => document.querySelectorAll('.pk-hole [data-card]').length === 4);
  await open();
  await watcher.locator('.pk-res').first().waitFor({ timeout: 30000 });
  await watcher.reload();
  await open();
  await g.close();
});

for (const [width, height] of [[390, 844], [320, 568], [844, 390], [667, 375]]) {
  test(`poker: my cards, buttons and everyone's names fit a ${width}×${height} phone in Russian`, async () => {
    const g = await play(3, { size: 'phone', options: { locale: 'ru-RU', viewport: { width, height } } });
    const p = await g.turn();
    const bad = await p.evaluate(([w, h]) => {
      const out = [];
      if (document.documentElement.scrollWidth > w) out.push('the page scrolls sideways');
      for (const el of document.querySelectorAll('.pk-seat.me .pc3, .pk-slot, #pkDock [data-act], #pkDock [data-preset], #raiseRange, #raiseInput')) {
        const r = el.getBoundingClientRect();
        if (r.width && (r.left < -1 || r.right > w + 1 || r.top < 0 || r.bottom > h + 1)) out.push(`${el.className || el.id} is off the screen`);
        if (el.dataset.act) {
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!el.contains(hit)) out.push(`${el.dataset.act} is covered`);
        }
      }
      if (w < 700) for (const seat of document.querySelectorAll('.pk-seat:not(.me)')) { // a name leaves its cards in view
        const name = seat.querySelector('.pk-id').getBoundingClientRect();
        if (name.left < 0 || name.right > w) out.push('a name is off the screen');
        for (const c of seat.querySelectorAll('.pc3')) {
          const r = c.getBoundingClientRect();
          if (Math.min(r.right, name.right) - Math.max(r.left, name.left) > 3 && Math.min(r.bottom, name.bottom) - Math.max(r.top, name.top) > 3) out.push('a name covers its cards');
        }
      }
      return out;
    }, [width, height]);
    assert.deepEqual(bad, []);
    await press(g, p, 'fold');
    await press(g, await g.turn(), 'fold');
    await p.locator('.pk-res').first().waitFor();
    if (width < 560) { // the result and the buttons fit the panel, which leaves my name in view
      const panel = await p.evaluate(() => {
        const box = document.querySelector('#pkDock').getBoundingClientRect();
        return { grew: box.height > parseFloat(getComputedStyle(document.body).getPropertyValue('--dock')) + 1, coversMe: document.querySelector('.pk-seat.me .pk-id').getBoundingClientRect().bottom > box.top, inside: document.querySelector('.pk-res').getBoundingClientRect().top > box.top };
      });
      assert.deepEqual(panel, { grew: false, coversMe: false, inside: true });
    }
    assert.deepEqual(await others(p), { told: 0, shown: 0 }, 'a hand won without a showdown stays closed');
    // that hand ended before any card was on the board; the next one is drawn and can be played
    await p.waitForFunction(() => state.game.hand.n === 2, null, { timeout: 30000 });
    await press(g, await g.turn(), 'fold');
    await g.close();
  });
}

test('poker: tables are for site chips only; an unpaid settlement from before shows to its two players', async () => {
  // Ann, Bob and Cid as the version with USDT tables saved them, Bob owing Ann
  const names = ['Ann', 'Bob', 'Cid'];
  const old = await startServer({ files: {
    'users.json': {
      users: Object.fromEntries(names.map(n => [`u${n}`, { id: `u${n}`, username: n, likes: 0, dislikes: 0, createdAt: 1, chips: 900, usdtAccess: true }])),
      sessions: Object.fromEntries(names.map(n => [createHash('sha256').update(`token${n}`).digest('hex'), `u${n}`])),
      invites: {}, ratingLog: [], features: {},
    },
    'pledges.json': { pledges: [
      { id: 'p1', kind: 'usdt', from: 'uBob', to: 'uAnn', cents: 1250, network: 'trc20', address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE', game: 'poker', code: 'ABCD', at: 1766000000000, status: 'owed', doneAt: null },
      { id: 'p2', kind: 'usdt', from: 'uBob', to: 'uCid', cents: 700, game: 'poker', code: 'ABCD', at: 1766000000000, status: 'received', doneAt: 1766000000000 },
    ] },
  } });
  const pages = [];
  try {
    for (const n of names) {
      const context = await browser.newContext({ locale: 'en-US', viewport: { width: 390, height: 844 } });
      await context.addInitScript(token => { localStorage.setItem('mafia.auth', token); localStorage.setItem('pk.age18', '1'); }, `token${n}`);
      const page = await context.newPage();
      page.errors = [];
      page.on('pageerror', e => page.errors.push(e.message));
      const asked = page.waitForResponse(r => r.url().endsWith('/api/pledges'));
      await page.goto(`${old.url}/poker/`);
      await asked;
      await clearDialogs(page);
      pages.push(page);
    }
    const [ann, bob, cid] = pages;
    // Bob pays and says so
    await bob.locator('#pledgeCount', { hasText: '1' }).waitFor();
    await bob.click('#homePledges');
    await bob.locator('.pk-pl').first().waitFor();
    assert.equal(await bob.locator('.pk-pl').count(), 1, 'the settled one is not listed');
    assert.equal(await bob.textContent('.pk-addr code'), 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE');
    await bob.fill('.pk-tx', 'ab'.repeat(32));
    await bob.click('[data-pl="p1:sent"]');
    await bob.locator('.pk-pl.st-sent').waitFor();
    // Ann confirms: nothing is left, and her button goes
    await ann.click('#homePledges');
    await ann.click('[data-pl="p1:received"]');
    await ann.locator('#pledgeBody .pk-pl').waitFor({ state: 'detached' });
    await ann.click('#pledgeClose');
    await ann.locator('#homePledges').waitFor({ state: 'hidden' });
    // Cid has nothing unpaid. A table asks for site chips, also when the page is told otherwise
    assert.equal(await cid.locator('#homePledges').isVisible(), false);
    await cid.click('#createBtn');
    await cid.locator('#lobby').waitFor();
    await cid.evaluate(() => send('settings', { bank: 'usdt', usdtBuyIn: 20, smallBlind: 6 }));
    await cid.waitForFunction(() => state.settings.smallBlind === 6);
    assert.equal(await cid.evaluate(() => 'bank' in state.settings || /usdt/i.test(document.querySelector('#lobby').textContent)), false);
    assert.deepEqual(pages.flatMap(p => p.errors), []);
  } finally {
    await Promise.all(pages.map(p => p.context().close()));
    await old.stop();
  }
});
