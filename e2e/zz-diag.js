'use strict';
// TEMPORARY: why a room link kept for a new tab doesn't arrive in WebKit. Deleted again before the merge.
const playwright = require('playwright');
const { startServer, clearDialogs, guest, launchOptionsFor } = require('./helpers');
(async () => {
  const name = process.argv[2];
  const [browser, server] = await Promise.all([playwright[name].launch(launchOptionsFor(name, {})), startServer()]);
  const page = await guest(browser, server, 'Host', 'desktop', { reducedMotion: 'reduce' });
  await page.goto(`${server.url}/tycoon/`);
  await page.locator('#createBtn').waitFor();
  await clearDialogs(page);
  await page.click('#createBtn');
  await page.locator('#lobby').waitFor();
  const code = await page.evaluate(() => state.code);
  const asked = [];
  for (const variant of ['as is', 'wait 1 s', 'same page', 'on the context', 'as is', 'wait 1 s', 'same page', 'on the context', 'as is', 'as is']) {
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(() => { window.linkAtStart = localStorage.getItem('site.roomLink'); localStorage.setItem('mafia.streamer', 'on'); localStorage.setItem('log', (localStorage.getItem('log') || '') + `${location.pathname}@${Date.now() % 1e6}:${window.linkAtStart ? 'link' : '-'}:${localStorage.getItem('canary') || 'x'} `); });
    const other = await context.newPage();
    const early = variant === 'on the context' ? await context.newPage() : null;
    await other.goto(`${server.url}/tycoon/?room=${code}`);
    await other.locator('#inviteBanner').waitFor();
    await other.goto(`${server.url}/mafia/`);
    const kept = await other.evaluate(c => {
      document.body.insertAdjacentHTML('beforeend', `<a ${roomLink('mono', `room=${c}&join=1`)}>go</a>`);
      document.body.lastElementChild.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }));
      localStorage.setItem('canary', 'C');
      return localStorage.getItem('site.roomLink');
    }, code);
    asked.length = 0;
    if (variant === 'wait 1 s') await other.waitForTimeout(1000);
    const tab = variant === 'same page' ? other : early || await context.newPage();
    const said = [];
    context.on('request', r => { if (/tycoon\/$|common\.js/.test(r.url().split('?')[0])) asked.push(new URL(r.url()).pathname); });
    tab.on('console', m => said.push(m.text())); tab.on('pageerror', e => said.push(String(e)));
    const t0 = Date.now();
    await tab.goto(`${server.url}/tycoon/`);
    const banner = await tab.locator('#inviteBanner').waitFor({ timeout: 6000 }).then(() => true, () => false);
    console.log(JSON.stringify({ name, variant, banner, ms: Date.now() - t0, kept, ...await tab.evaluate(() => ({ atStart: window.linkAtStart, now: localStorage.getItem('site.roomLink'), log: localStorage.getItem('log'), streamer: streamerOn(), qs: qs.toString(), urlRoom, invite: inviteCode(), mode: typeof authMode === 'undefined' ? '' : authMode, clock: Date.now() })), otherSees: await other.evaluate(() => [localStorage.getItem('site.roomLink'), localStorage.getItem('log')]), asked, said: said.length }));
    await context.close();
  }
  await browser.close(); await server.stop();
})().catch(e => { console.error(e); process.exit(1); });
