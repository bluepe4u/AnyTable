'use strict';

// Whole games of Tycoon, every move made by pressing what's on the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, playIn } = require('./helpers');

let browser, server;
test.before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
test.after(async () => { await browser?.close(); await server?.stop(); });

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
    return sq === undefined ? { press: '#bankruptBtn' } : { raise: sq, act: g.props[sq].houses ? 'sell' : 'mortgage' };
  }
  return { press: ['#buildBox [data-build]:not(:disabled)', '#rollBtn', '#buyBtn', '#declineBtn', '#actions [data-bus="2"]', '#stayBtn', '#endBtn'].map(on).find(Boolean) };
};

test('whole games', { concurrency: 2 }, async t => {
  await Promise.all([['desktop', { startingCash: 500 }], ['phone', { startingCash: 500, turbo: true, freeParking: true }]].map(([size, settings]) => t.test(`${size}: played through the page, a game reaches the results`, { timeout: 900000 }, async () => {
    const g = await playIn(browser, server, { size, settings: { ...settings, roundLimit: 12, turnSeconds: 0 }, options: { reducedMotion: 'reduce' } });
    // Slow is fine, stuck is not: it fails when nothing at all has happened for a minute. There is
    // no turn clock, which would play on for a player who can't.
    let seen = '', since = Date.now();
    for (let over = false; !over;) {
      const now = await server.room(g.code, room => JSON.stringify([room.g.log.at(-1), room.g.turn, room.g.debts, room.g.auction, Object.values(room.g.players).map(p => p.cash)]));
      if (now !== seen) { seen = now; since = Date.now(); }
      assert.ok(Date.now() - since < 60000, `the game got stuck: ${now}`);
      for (const page of g.pages) {
        const move = await page.evaluate(nextMove);
        if (move.over) { over = true; break; }
        if (move.raise !== undefined) {
          await page.click(`#squares [data-sq="${move.raise}"]`);
          await page.click(`#sqCard [data-act="${move.act}"]`);
          await page.click('#sqClose');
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
  })));
});
