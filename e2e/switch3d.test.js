'use strict';

// The "3D table" switch in the settings menu: off gives the flat table, on brings the 3D back, the choice
// is remembered, and the table outside the game stays in 3D either way.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
// ?3d draws it in software where there is no graphics card
before(async () => { [browser, server] = await Promise.all([chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

for (const [game, count, table, seat] of [['mafia', 4, '#table', '#table .seat'], ['spy', 3, '#spyTable', '#spySeats .sp-seat'], ['kingdoms', 3, '#cities', '#opponents .opp']]) {
  test(`${game}: the 3D table switches off and on`, { timeout: 240000 }, async () => {
    const pages = await Promise.all(Array.from({ length: count }, (_, i) => guest(browser, server, `${game}${i}`, 'desktop', { reducedMotion: 'reduce' })));
    const [host, ...others] = pages;
    host.setDefaultTimeout(60000);
    await host.goto(`${server.url}/${game}/?3d`);
    await host.locator('#createBtn').waitFor();
    await clearDialogs(host);
    await host.click('#createBtn');
    await host.locator('#lobby').waitFor();
    const code = (await host.textContent('#topCode')).trim();
    for (const p of others) { await p.goto(`${server.url}/${game}/?room=${code}&join=1`); await p.locator('#lobby').waitFor(); }
    await host.locator('.table-stage.has-3d[data-stage="lobby"]').waitFor();
    const row = host.locator('#settingsMenu label:has(#table3dSwitch)'), on = host.locator(`${table}.has-3d canvas`);
    await host.click('#settingsBtn');
    assert.equal(await row.isVisible(), false, 'no switch in the lobby');
    await host.click('#settingsBtn');
    await clearDialogs(host);
    await host.click('#startBtn');
    await on.waitFor();
    // the role card opens by itself in Mafia, and the character choice for the first player in Kingdoms
    const ready = async () => {
      if (game === 'mafia') { await host.click('#revealCard'); await host.click('#revealDone'); }
      if (game === 'kingdoms') { await host.waitForTimeout(500); if (await host.locator('#pickModal').isVisible()) await host.click('#pickClose'); }
    };
    await ready();

    const flat = async () => {
      assert.equal(await host.locator(`${table}.has-3d, ${table} canvas`).count(), 0, 'the flat table is there');
      const seats = await host.locator(seat).all();
      assert.equal(seats.length, game === 'kingdoms' ? count - 1 : count);
      for (const s of seats) assert.ok(await s.isVisible(), 'every seat is on it');
    };
    await host.click('#settingsBtn');
    await row.click();
    await flat();
    await row.click();
    await on.waitFor();
    await row.click();
    await flat();

    // remembered after a reload
    await host.goto(`${host.url()}&3d`);
    await host.locator('#settingsMenu label:has(#table3dSwitch):not(.hidden)').waitFor({ state: 'attached' });
    assert.equal(await host.locator('#table3dSwitch').isChecked(), false);
    await flat();

    // outside the game the site's own table is still in 3D
    await host.evaluate(() => { send('leave'); leftRoom(); });
    await host.locator('.table-stage.has-3d[data-stage="home"]').waitFor();

    assert.deepEqual(pages.flatMap(p => p.errors), [], 'script errors on the page');
    await Promise.all(pages.map(p => p.context().close()));
  });
}
