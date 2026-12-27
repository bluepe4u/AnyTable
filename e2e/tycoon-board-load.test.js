'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
before(async () => {
  browser = await chromium.launch();
  server = await startServer();
});
after(async () => { await browser?.close(); await server?.stop(); });

test('Tycoon draws the board after the first request fails, even if play has started', async t => {
  const page = await guest(browser, server, 'Retry');
  t.after(() => page.context().close());
  let attempts = 0;
  const started = Promise.withResolvers();
  await page.route('**/api/mono/board', async route => {
    if (++attempts === 1) return route.abort();
    await started.promise;
    await route.continue();
  });

  await page.goto(`${server.url}/tycoon/`);
  await page.locator('#botsBtn').waitFor();
  await clearDialogs(page);
  await page.click('#botsBtn');
  await page.locator('#game').waitFor();
  started.resolve();
  await page.locator('#squares [data-sq="39"]').waitFor({ timeout: 15000 });
  assert.equal(await page.locator('#squares [data-sq]').count(), 40);
  assert.equal(attempts, 2);
  assert.deepEqual(page.errors, [], 'script errors on the page');
});

test('leaving Tycoon while the board is loading causes no script error', async t => {
  const page = await guest(browser, server, 'Leaving');
  t.after(() => page.context().close());
  const board = `${server.url}/api/mono/board`;
  await page.route(board, () => {}); // Keep the request pending until navigation cancels it.
  await Promise.all([page.waitForRequest(board), page.goto(`${server.url}/tycoon/`)]);
  await page.goto(`${server.url}/health`);
  assert.deepEqual(page.errors, [], 'script errors on the page');
});
