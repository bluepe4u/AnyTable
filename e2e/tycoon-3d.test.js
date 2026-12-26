'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, openPage, clearDialogs } = require('./helpers');

let browser, server;
before(async () => {
  [browser, server] = await Promise.all([
    chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }),
    startServer(),
  ]);
});
after(async () => { await browser?.close(); await server?.stop(); });

test('Tycoon on a phone: play on the 3D board and switch views', { timeout: 240000 }, async () => {
  const host = await guest(browser, server, 'Host', 'phone', { reducedMotion: 'reduce' });
  const rival = await guest(browser, server, 'Rival', 'phone');
  host.setDefaultTimeout(60000);
  const url = server.url + '/tycoon/';
  await openPage(host, url + '?3d');
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.tap('#createBtn');
  await host.locator('#lobby').waitFor();
  const code = (await host.textContent('#topCode')).trim();
  await openPage(rival, url + '?room=' + code + '&join=1');
  await rival.locator('#lobby').waitFor();
  await clearDialogs(rival);
  await clearDialogs(host);
  await host.tap('#startBtn');

  const view = host.locator('#viewBtn');
  const board3d = async () => {
    await host.locator('body.board-3d:not(.board-soon) #board canvas').waitFor();
    assert.equal(await view.getAttribute('aria-pressed'), 'true');
  };
  const flat = async () => {
    await view.waitFor();
    assert.equal(await view.getAttribute('aria-pressed'), 'false');
    assert.equal(await host.locator('body.board-3d, #board canvas').count(), 0);
    await host.tap('#squares [data-sq="3"]');
    await host.locator('#sqInfo').waitFor();
    assert.equal(await host.textContent('#sqCard .sq-head'), await host.evaluate(() => BOARD.squares[3].en));
    await host.tap('#sqClose');
  };
  // The page rewrites the URL. Always allow software WebGL, even when expecting flat.
  const reload = () => openPage(host, url + '?room=' + code + '&3d');
  await board3d();
  await view.tap();
  await flat();
  await reload();
  await flat();
  await view.tap();
  await board3d();
  await reload();
  await board3d();

  assert.deepEqual([...host.errors, ...rival.errors], [], 'script errors on the page');
});
