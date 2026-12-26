'use strict';
// TEMPORARY: finds out why WebKit's trade test hangs (#73). Removed before the pull request is ready.
const { test, SIZES } = require('./helpers');

const watch = () => {
  const w = window.__w = { raf: 0, lastRaf: 0, timer: 0, polls: 0, unsignaled: 0, draws: 0, events: [], start: performance.now() };
  const tick = () => { w.raf++; w.lastRaf = performance.now(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  setInterval(() => { w.timer++; }, 100);
  for (const type of ['pointerdown', 'pointerup', 'click']) document.addEventListener(type, e => w.events.push([type, e.target.id || e.target.className || e.target.tagName, Math.round(performance.now())]), true);
  const gl = window.WebGL2RenderingContext && WebGL2RenderingContext.prototype;
  if (gl) {
    const get = gl.getSyncParameter, fence = gl.fenceSync;
    gl.getSyncParameter = function (...a) { const r = get.apply(this, a); w.polls++; if (r === this.UNSIGNALED) w.unsignaled++; return r; };
    gl.fenceSync = function (...a) { w.draws++; return fence.apply(this, a); };
  }
  document.addEventListener('webglcontextlost', () => w.events.push(['contextlost', '', Math.round(performance.now())]), true);
};
const read = page => Promise.race([
  page.evaluate(() => {
    const w = window.__w, b = document.querySelector('#sendTrade'), m = document.querySelector('#tradeModal'), r = b && b.getBoundingClientRect();
    return { now: Math.round(performance.now()), raf: w.raf, sinceRaf: Math.round(performance.now() - w.lastRaf), timer: w.timer, polls: w.polls, unsignaled: w.unsignaled, draws: w.draws,
      visibility: document.visibilityState, focus: document.hasFocus(), modalHidden: m.classList.contains('hidden'), send: b && { disabled: b.disabled, y: r.y, h: r.height },
      board3d: document.body.classList.contains('board-3d'), events: w.events.slice(-8), offers: JSON.stringify(state.game.trades ?? state.game.deals ?? state.game.offers ?? null)?.slice(0, 300) };
  }),
  new Promise(r => setTimeout(() => r('evaluate() gave no answer in 5 s'), 5000)),
]).catch(e => 'evaluate failed: ' + e.message.slice(0, 200));
const pause = ms => new Promise(r => setTimeout(r, ms));

const CSS = {
  none: '',
  backdrop: '*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
  filter: '*,*::before,*::after{filter:none!important}',
  motion: '*,*::before,*::after{animation:none!important;transition:none!important}',
  shadow: '*,*::before,*::after{box-shadow:none!important;text-shadow:none!important}',
  overflow: '.deed-tile{overflow:visible!important}',
}[process.env.DIAG_CSS || 'none'];

for (const size of Object.keys(SIZES)) {
  test(`${size}: diag trade`, async ({ play, server }) => {
    test.setTimeout(150000);
    const g = await play({ size });
    const page = await g.turn(), other = await g.other();
    for (const p of [page, other]) { p.on('crash', () => console.log('DIAG page crashed')); p.context().browser().on('disconnected', () => console.log('DIAG browser gone')); }
    for (const p of [page, other]) { await p.evaluate(watch); if (CSS) await p.evaluate(css => { const e = new CSSStyleSheet(); e.replaceSync(css); document.adoptedStyleSheets = [e]; }, CSS); }
    let step = 'start';
    const did = [];
    const run = async (name, f) => { step = name; const t = Date.now(); await f(); did.push(`${name} ${Date.now() - t}ms`); };
    try {
      await server.room(g.code, room => {
        const [a, b] = [room.g.turn.pid, room.g.order.find(p => p !== room.g.turn.pid)];
        room.g.props[1] = { owner: a, houses: 0, mortgaged: false };
        room.g.props[6] = { owner: b, houses: 0, mortgaged: false };
        room.touch();
      });
      const o = { timeout: 12000 };
      await run('open', () => page.click('#actions [data-deal-with]', o));
      await run('give', () => page.click('#tradeBody [data-tile="give"][data-sq="1"]', o));
      await run('take', () => page.click('#tradeBody [data-tile="take"][data-sq="6"]', o));
      await run('send', () => page.click('#sendTrade', o));
      await run('closed', () => page.locator('#tradeModal').waitFor({ state: 'hidden', timeout: 12000 }));
      await run('accept', () => other.click(size === 'phone' ? '#dealSheet [data-deal="accept"]' : '#dealsBox [data-deal="accept"]', o));
      await run('swapped', () => page.waitForFunction(() => state.game.props[6].owner === state.me.id, null, o));
      console.log('DIAG ok', size, did.join(', '));
    } catch (e) {
      console.log('DIAG FAILED at', step, '|', did.join(', '), '|', e.message.split('\n')[0]);
      for (let i = 0; i < 1; i++) {
        for (const [who, p] of [['page', page], ['other', other]]) console.log('DIAG', who, i, JSON.stringify(await read(p)));
        await pause(1000);
      }
      const shot = await page.screenshot({ timeout: 8000 }).then(() => 'made', x => x.message.split('\n')[0]);
      await pause(1000);
      console.log('DIAG after screenshot', shot, JSON.stringify(await read(page)));
      await page.bringToFront().catch(() => {});
      await pause(1000);
      console.log('DIAG after bringToFront', JSON.stringify(await read(page)));
      throw e;
    }
    await g.close();
  });
}
