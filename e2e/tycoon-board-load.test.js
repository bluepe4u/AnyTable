'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs, loadActiveRooms } = require('./helpers');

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
  await Promise.all([
    page.waitForRequest(board),
    loadActiveRooms(page, server, () => page.goto(`${server.url}/tycoon/`)),
  ]);
  await page.goto(`${server.url}/health`);
  assert.deepEqual(page.errors, [], 'script errors on the page');
});

test('Tycoon reports the error after three failed retries', async t => {
  const page = await guest(browser, server, 'Outage');
  t.after(() => page.context().close());
  const requests = [];
  await page.route('**/api/mono/board', async route => {
    requests.push(performance.now());
    if (requests.length === 1) return route.fulfill({ status: 503, response: await route.fetch() });
    if (requests.length === 2) return route.fulfill({ body: '{' });
    if (requests.length === 3) return route.fulfill({ json: { ok: true } });
    await route.abort();
  });

  await page.goto(`${server.url}/tycoon/`);
  await page.locator('#toast', { hasText: 'Server error' }).waitFor();
  assert.equal(requests.length, 4);
  for (const [i, delay] of [500, 1000, 2000].entries()) {
    assert.ok(requests[i + 1] - requests[i] >= delay, `waited at least ${delay} ms before retrying`);
  }
  assert.deepEqual(page.errors, [], 'script errors on the page');
});
