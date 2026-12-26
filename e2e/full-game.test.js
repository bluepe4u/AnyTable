'use strict';

// Whole games of Tycoon, every move made by pressing what's on the page.
const assert = require('node:assert/strict');
const { test } = require('./helpers');

// What a player would press next, by looking at the page.
const nextMove = () => {
  const on = sel => { const b = document.querySelector(sel); return b && !b.disabled && b.getClientRects().length ? sel : null; };
  const g = state.game;
  if (state.phase !== 'playing') return { over: true };
  if (g.auction) return { press: !g.auction.bidder ? on('#actions [data-bid]') : null };
  if (g.debts.length) {
    if (g.debts[0].pid !== state.me.id || on('#payDebtBtn')) return { press: on('#payDebtBtn') };
    const mine = Object.entries(g.props).filter(([, p]) => p.owner === state.me.id);
    const top = ([sq, p]) => p.houses && p.houses === Math.max(...BOARD.groups[BOARD.squares[sq].group].map(x => g.props[x].houses));
    const sq = (mine.find(top) || mine.find(([, p]) => !p.mortgaged) || [])[0];
    return sq === undefined ? { press: '#bankruptBtn' } : { raise: sq, houses: g.props[sq].houses };
  }
  return { press: ['#buildBox [data-build]:not(:disabled)', '#rollBtn', '#buyBtn', '#declineBtn', '#actions [data-bus="2"]', '#stayBtn', '#endBtn'].map(on).find(Boolean) };
};

const saleIssue = 'https://github.com/bluepe4u/AnyTable/issues/24';

// If a second sale is blocked, record the failure and open another square to refresh
// the card. The sale, payment and end of the game must still work through the UI.
async function raiseMoney(page, { raise, houses }, previousSale) {
  const square = page.locator(`#squares [data-sq="${raise}"]`);
  await square.click();
  const action = page.locator(`#sqCard [data-act="${houses ? 'sell' : 'mortgage'}"]`);
  await action.waitFor();
  const blocked = houses > 0 && previousSale === raise && await action.isDisabled();
  if (blocked) {
    await page.click('#sqClose');
    await page.click('#squares [data-sq="4"]'); // income tax
    await page.click('#sqClose');
    await square.click();
  }
  await action.click();
  await page.waitForFunction(({ raise, houses }) => {
    const property = state.game.props[raise];
    return houses ? property.houses < houses : property.mortgaged;
  }, { raise, houses });
  await page.click('#sqClose');
  return blocked;
}

test('a debtor can sell a second house on the same street', async ({ play, server }) => {
  const g = await play({ size: 'phone', settings: { turbo: true, turnSeconds: 0 } });
  const page = await g.turn();
  await server.room(g.code, room => {
    const pid = room.g.turn.pid;
    for (const sq of [16, 18, 19]) room.g.props[sq] = { owner: pid, houses: sq === 16 ? 2 : 0, mortgaged: false };
    room.g.housesLeft -= 2;
    room.g.players[pid].cash = 10;
    room.charge(pid, 100, null, 'tax');
    room.afterAction();
  });
  const pay = page.locator('#payDebtBtn');
  await pay.waitFor();
  await raiseMoney(page, { raise: '16', houses: 2 });
  assert.ok(await pay.isDisabled());
  const blocked = await raiseMoney(page, { raise: '16', houses: 1 }, '16');
  await pay.click();
  await page.waitForFunction(() => !state.game.debts.length);
  await g.close();
  test.fail(true, saleIssue);
  assert.equal(blocked, false, 'a second sale should not require opening another square');
});

for (const [size, settings] of [['desktop', { startingCash: 500 }], ['phone', { startingCash: 500, turbo: true, freeParking: true }]]) {
  test(`${size}: played through the page, a game reaches the results`, async ({ play, server }) => {
    test.setTimeout(900000);
    const g = await play({ size, settings: { ...settings, roundLimit: 12, turnSeconds: 0 }, options: { reducedMotion: 'reduce' } });
    // Slow is fine, stuck is not: it fails when nothing at all has happened for a minute. There is
    // no turn clock, which would play on for a player who can't.
    const lastSale = new Map();
    let blockedSale = false;
    let seen = '', since = Date.now();
    for (let over = false; !over;) {
      const now = await server.room(g.code, room => JSON.stringify([room.g.log.at(-1), room.g.turn, room.g.debts, room.g.auction, Object.values(room.g.players).map(p => p.cash)]));
      if (now !== seen) { seen = now; since = Date.now(); }
      assert.ok(Date.now() - since < 60000, `the game got stuck: ${now}`);
      for (const page of g.pages) {
        const move = await page.evaluate(nextMove);
        if (move.over) { over = true; break; }
        if (move.raise !== undefined) {
          if (await raiseMoney(page, move, lastSale.get(page))) blockedSale = true;
          lastSale.set(page, move.houses ? move.raise : undefined);
        } else if (move.press) {
          await page.click(move.press, { timeout: 3000 }).catch(e => { if (!/Timeout/.test(e.message)) throw e; }); // the turn moved on
          if (move.press === '#bankruptBtn') await page.click('#askBox button.danger');
        } else if (await server.room(g.code, room => !!room.g.auction?.bidder || (room.g.auction && Object.values(room.g.players).every(p => p.cash < room.g.auction.min)))) {
          await server.room(g.code, room => { if (room.g.auction) room.closeAuction(); }); // no need to sit out the clock
        }
      }
    }
    for (const page of g.pages) await page.locator('#results').waitFor();
    await g.close();
    test.fail(blockedSale, saleIssue);
    assert.equal(blockedSale, false, 'Sell stayed disabled after a sale on the same street');
  });
}
