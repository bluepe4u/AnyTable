'use strict';

// A new guest finds a ready-made name in the field and can start with one press.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, guest, visitor, clearDialogs } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

/** The welcome screen of someone new to the site. */
async function newcomer(t, { locale = 'en-US', address = '/tycoon/', width = 390 } = {}) {
  const context = await browser.newContext({ locale, viewport: { width, height: 844 }, hasTouch: width < 1000, reducedMotion: 'reduce', extraHTTPHeaders: visitor() });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  await page.goto(server.url + address);
  await page.locator('#authCard').waitFor();
  return page;
}
const name = page => page.inputValue('#authUser');
const mode = (page, m) => page.click(`[data-auth-mode="${m}"]`);
const language = (page, l) => page.evaluate(l => { langSelect.value = l; langSelect.onchange(); }, l);
const LATIN = /^[A-Z][a-z]+ [A-Z][a-z]+$/, RUSSIAN = /^[А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+$/;

for (const [locale, words] of [['en-US', LATIN], ['ru-RU', RUSSIAN]]) {
  test(`${locale}: a guest starts with a single press`, async t => {
    const page = await newcomer(t, { locale });
    const offered = await name(page);
    assert.match(offered, words);
    await page.click('#authSubmit');
    await page.locator('#createBtn').waitFor();
    assert.equal(await page.evaluate(() => account.username), offered);
  });
}

test('another name with the button, and the page\'s language', async t => {
  const page = await newcomer(t);
  const first = await name(page);
  await page.getByRole('button', { name: 'Another name' }).click();
  const second = await name(page);
  assert.notEqual(second, first);
  assert.match(second, LATIN);
  // nobody touched it: it follows the language, there and back
  await language(page, 'ru');
  assert.match(await name(page), RUSSIAN);
  await language(page, 'en');
  assert.equal(await name(page), second);
});

test('a press on the field selects the whole name, and a typed one stays', async t => {
  const page = await newcomer(t, { address: '/' }); // here the field has no focus yet
  await page.click('#authUser');
  assert.equal(await page.evaluate(() => getSelection().toString() || $('#authUser').value.slice($('#authUser').selectionStart, $('#authUser').selectionEnd)), await name(page));
  await page.keyboard.type('Nina');
  assert.equal(await name(page), 'Nina');
  await language(page, 'ru');
  assert.equal(await name(page), 'Nina');
  await mode(page, 'register');
  assert.equal(await name(page), 'Nina');
  await mode(page, 'guest');
  assert.equal(await name(page), 'Nina');
});

test('a typed name stays, also when it is one of the ready-made ones', async t => {
  const page = await newcomer(t);
  for (const m of ['guest', 'login', 'register']) {
    await mode(page, m);
    await page.fill('#authUser', 'Sleepy Fox'); // a guest who kept it as an account logs in with it
    await language(page, 'ru');
    assert.equal(await name(page), 'Sleepy Fox', m);
    await language(page, 'en');
  }
});

test('logging in and signing up start with an empty field', async t => {
  const page = await newcomer(t);
  for (const m of ['register', 'login']) {
    await mode(page, m);
    assert.equal(await name(page), '');
    assert.equal(await page.isVisible('#guestNameBtn'), false);
    await mode(page, 'guest');
    assert.match(await name(page), LATIN);
  }
});

test('an invitation takes one press', async t => {
  const host = await guest(browser, server, 'Host', 'phone', { reducedMotion: 'reduce' });
  t.after(() => host.context().close());
  await host.goto(`${server.url}/tycoon/`);
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.click('#createBtn');
  await host.locator('#lobby').waitFor();
  const page = await newcomer(t, { address: `/tycoon/?room=${await host.evaluate(() => state.code)}` });
  const offered = await name(page);
  await page.click('#authSubmit');
  await page.locator('#lobby').waitFor();
  assert.deepEqual(await host.waitForFunction(() => state.players.length === 2 && state.players.map(p => p.name)).then(h => h.jsonValue()), ['Host', offered]);
});

test('the card fits every screen, and the button is big enough', async t => {
  for (const locale of ['en-US', 'ru-RU']) for (const width of [320, 390, 1280]) {
    const page = await newcomer(t, { locale, width });
    // the longest name there is
    await page.evaluate(() => { $('#authUser').value = lang === 'ru' ? 'Волшебная Черепаха' : 'Starry Hedgehog'; });
    const { over, cut, button } = await page.evaluate(() => {
      const field = $('#authUser'), { width, height } = $('#guestNameBtn').getBoundingClientRect();
      return { over: document.documentElement.scrollWidth - innerWidth, cut: field.scrollWidth - field.clientWidth, button: Math.min(width, height) };
    });
    if (process.env.PICTURES) await page.screenshot({ path: path.join(process.env.PICTURES, `guest-name-${locale}-${width}.png`) });
    assert.ok(over <= 0 && cut <= 0, `${locale}, ${width} px: ${over} and ${cut} too wide`);
    assert.ok(button >= 44, `${button} px`);
  }
});
