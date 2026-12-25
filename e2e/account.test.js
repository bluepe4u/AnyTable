'use strict';

// The account window and the password reset in a real browser, on the real server.
// Run with `npm run test:browser`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { SIZES, visitor, startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
test.before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
test.after(async () => { await browser?.close(); await server?.stop(); });

const visible = (page, sel) => page.locator(sel).first().waitFor({ state: 'visible', timeout: 20000 });

// a browser signed in to a full account (a guest who saved it)
async function member(name, size) {
  const page = await guest(browser, server, name, size);
  await page.goto(server.url);
  const saved = await page.evaluate(n => api('guest/save', { username: n, email: `${n}@example.com`, password: 'old-password' }), name);
  assert.ok(saved.ok, JSON.stringify(saved));
  await page.reload();
  await visible(page, '#playCard');
  await page.waitForTimeout(500); // the welcome gift opens by itself
  await clearDialogs(page);
  return page;
}

// the reset link from the latest email to this address
async function resetLink(name) {
  for (let i = 0; i < 50; i++) {
    const mail = server.output().split('[mail, not sent').filter(m => m.includes(`to ${name}@example.com`)).pop();
    const token = mail && mail.match(/\?reset=([0-9a-f]{48})/);
    if (token) return `${server.url}/?reset=${token[1]}`;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('No reset email');
}

async function setNewPassword(page, name) {
  await page.goto(await resetLink(name));
  await visible(page, '#authPass');
  await page.fill('#authPass', 'new-password');
  await page.click('#authSubmit');
  await visible(page, '#playCard');
  const login = await page.request.post(`${server.url}/api/login`, { data: { username: name, password: 'new-password' } });
  assert.ok((await login.json()).ok, 'the new password works');
}

for (const size of Object.keys(SIZES)) {
  for (const button of ['#profileBtn', '#homeProfile']) {
    test(`${size}: ${button} on the home page opens the account`, async () => {
      const name = `${size}${button.slice(1, 5)}`;
      const page = await member(name, size);
      await page.click(button);
      await visible(page, '#passwordForm');
      assert.deepEqual(page.errors, []);
      await page.context().close();
    });
  }
}

test('the rules open from the home page', async () => {
  const page = await member('rulesfan');
  await page.click('#settingsBtn');
  await page.click('#rulesBtn');
  await visible(page, '#rulesBody h3');
  await page.context().close();
});

test('signed in: a reset link can be requested from the account window', async () => {
  const page = await member('forgetful');
  await page.click('#profileBtn');
  await page.click('#oldPassForgot');
  await page.click('#askYes');
  await page.locator('#askTitle', { hasText: 'Check your email' }).waitFor();
  await setNewPassword(page, 'forgetful');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('signed out: a reset link can be requested from the log-in form', async () => {
  await (await member('loggedout')).context().close();
  const page = await (await browser.newContext({ locale: 'en-US', extraHTTPHeaders: visitor() })).newPage();
  await page.goto(server.url);
  await page.click('[data-auth-mode="login"]');
  await page.click('#forgotBtn');
  await page.fill('#authEmail', 'loggedout@example.com');
  await page.click('#authSubmit');
  await visible(page, '#askBox');
  await setNewPassword(page, 'loggedout');
  await page.context().close();
});
