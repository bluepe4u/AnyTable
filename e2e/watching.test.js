'use strict';

// Someone watching, in every game: they come in after the start, on a phone, and see a working table.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

const width = p => p.evaluate(() => Math.max(innerWidth, document.documentElement.scrollWidth));
const PHONE = { width: 320, height: 568 };

// game, players it needs, and what shows that the table is drawn
for (const [game, count, table] of [['mafia', 4, '#table .seat'], ['poker', 2, '#pkSeats .pk-id'], ['spy', 3, '#spySeats .sp-seat'], ['tycoon', 2, '#playerList > *'], ['kingdoms', 3, '#opponents .opp']]) {
  test(`${game}: someone watching sees the table and gets the rules`, async () => {
    const players = await Promise.all(Array.from({ length: count }, (_, i) => guest(browser, server, `${game}${i}`)));
    const watcher = await guest(browser, server, `${game}W`, 'phone', { viewport: PHONE, locale: 'ru-RU' });
    const pages = [...players, watcher];
    await Promise.all(pages.map(p => p.context().addInitScript(() => localStorage.setItem('pk.age18', '1'))));
    const [host, ...others] = players;
    await host.goto(`${server.url}/${game}/`);
    await host.locator('#createBtn').waitFor();
    await clearDialogs(host);
    await host.click('#createBtn');
    await host.locator('#lobby').waitFor();
    const code = (await host.textContent('#topCode')).trim();
    for (const p of others) { await p.goto(`${server.url}/${game}/?room=${code}&join=1`); await p.locator('#lobby').waitFor(); }

    // the lobby's top bar holds the widest code on the narrowest phone
    await watcher.goto(`${server.url}/${game}/?room=${code}&join=1`);
    await watcher.locator('#lobby').waitFor();
    await clearDialogs(watcher);
    await watcher.click('#watchToggle');
    await watcher.evaluate(() => { document.querySelector('#topCode').textContent = 'WWWW'; });
    assert.equal(await width(watcher), PHONE.width, 'the lobby is as wide as the phone');

    await clearDialogs(host);
    await host.click('#startBtn');
    await watcher.locator('#game').waitFor({ timeout: 15000 });
    await watcher.locator(table).first().waitFor();
    assert.equal(await watcher.locator(table).count(), count, 'everyone is at the table');
    await watcher.locator('#game').getByText(/вы зритель/i).first().waitFor();
    assert.equal(await watcher.locator('#revealBtn:visible').count(), 0, 'no role to reveal');

    // on a phone the settings menu is the only way to the rules
    await watcher.click('#settingsBtn');
    await watcher.click('#rulesBtn');
    await watcher.locator('#rulesBody h3').first().waitFor();

    assert.deepEqual(pages.flatMap(p => p.errors), [], 'script errors on the page');
    await Promise.all(pages.map(p => p.context().close()));
  });
}
