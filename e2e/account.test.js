'use strict';

// The account window and the password reset in a real browser, on the real server.
// Run with `npm run test:browser`.
const assert = require('node:assert/strict');
const { test, SIZES, visitor, guest, openPage, clearDialogs } = require('./helpers');

const visible = (page, sel) => page.locator(sel).first().waitFor({ state: 'visible', timeout: 20000 });

// https://github.com/bluepe4u/AnyTable/issues/36: drawing the 3D home page in
// software can keep the browser too busy to open the account or submit a reset.
test('the home page does not run live 3D on a software renderer', async ({ page, server }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await openPage(page, server.url);
  await visible(page, '#authCard');
  const renderer = await page.evaluate(() => {
    const gl = document.querySelector('canvas.stage3d')?.getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
  });
  assert.deepEqual(errors, []);
  assert.doesNotMatch(renderer, /swiftshader|llvmpipe|softpipe|software|basic render/i);
});

// a browser signed in to a full account (a guest who saved it)
async function member(browser, server, name, size) {
  const page = await guest(browser, server, name, size);
  // The home page fetches active rooms after load. Reloading mid-request
  // surfaces a network error in WebKit, so finish guest startup first.
  const [active] = await Promise.all([
    page.waitForResponse(`${server.url}/api/active`),
    openPage(page, server.url),
  ]);
  assert.ok((await active.json()).ok, 'guest active rooms loaded');
  const saved = await page.evaluate(n => api('guest/save', { username: n, email: `${n}@example.com`, password: 'old-password' }), name);
  assert.ok(saved.ok, JSON.stringify(saved));
  await page.reload();
  await visible(page, '#playCard');
  await page.waitForTimeout(500); // the welcome gift opens by itself
  await clearDialogs(page);
  return page;
}

// the reset link from the latest email to this address
async function resetLink(server, name) {
  for (let i = 0; i < 50; i++) {
    const mail = server.output().split('[mail, not sent').filter(m => m.includes(`to ${name}@example.com`)).pop();
    const token = mail && mail.match(/\?reset=([0-9a-f]{48})/);
    if (token) return `${server.url}/?reset=${token[1]}`;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('No reset email');
}

async function setNewPassword(server, page, name) {
  await openPage(page, await resetLink(server, name));
  await visible(page, '#authPass');
  await page.fill('#authPass', 'new-password');
  await page.click('#authSubmit');
  await visible(page, '#playCard');
  const login = await page.request.post(`${server.url}/api/login`, { data: { username: name, password: 'new-password' } });
  assert.ok((await login.json()).ok, 'the new password works');
}

for (const size of Object.keys(SIZES)) {
  for (const button of ['#profileBtn', '#homeProfile']) {
    test(`${size}: ${button} on the home page opens the account`, async ({ browser, server }) => {
      const name = `${size}${button.slice(1, 5)}`;
      const page = await member(browser, server, name, size);
      await page.click(button);
      await visible(page, '#passwordForm');
      assert.deepEqual(page.errors, []);
      await page.context().close();
    });
  }
}

test('the rules open from the home page', async ({ browser, server }) => {
  const page = await member(browser, server, 'rulesfan');
  await page.click('#settingsBtn');
  await page.click('#rulesBtn');
  await visible(page, '#rulesBody h3');
  await page.context().close();
});

test('signed in: a reset link can be requested from the account window', async ({ browser, server }) => {
  const page = await member(browser, server, 'forgetful');
  await page.click('#profileBtn');
  await page.click('#oldPassForgot');
  await page.click('#askYes');
  await page.locator('#askTitle', { hasText: 'Check your email' }).waitFor();
  await setNewPassword(server, page, 'forgetful');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('signed out: a reset link can be requested from the log-in form', async ({ browser, server }) => {
  await (await member(browser, server, 'loggedout')).context().close();
  const page = await (await browser.newContext({ locale: 'en-US', extraHTTPHeaders: visitor() })).newPage();
  await openPage(page, server.url);
  await page.click('[data-auth-mode="login"]');
  await page.click('#forgotBtn');
  await page.fill('#authEmail', 'loggedout@example.com');
  await page.click('#authSubmit');
  await visible(page, '#askBox');
  await setNewPassword(server, page, 'loggedout');
  await page.context().close();
});
