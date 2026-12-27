'use strict';

// Some browsers keep drawing a page nobody sees, about once a second. The home page must not take
// that for a slow computer and give up its 3D, but still give it up on a computer that is slow.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer } = require('./helpers');

let server, browser;
test.before(async () => {
  server = await startServer();
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
});
test.after(async () => { await browser?.close(); await server?.stop(); });

// Runs in the page: a graphics card that takes no time (nothing is drawn), and one frame a second.
function throttled(hidden) {
  const getContext = HTMLCanvasElement.prototype.getContext, gl = WebGL2RenderingContext.prototype, { getParameter } = gl;
  HTMLCanvasElement.prototype.getContext = function (kind, o) { return getContext.call(this, kind, o && { ...o, failIfMajorPerformanceCaveat: false }); };
  gl.getParameter = function (x) { return x === 37446 ? 'A graphics card' : getParameter.call(this, x); };
  for (const f of ['drawElements', 'drawArrays', 'drawElementsInstanced']) gl[f] = () => {};
  const frame = window.requestAnimationFrame.bind(window); let held = true;
  window.requestAnimationFrame = f => held ? setTimeout(() => f(performance.now()), 1000) : frame(f);
  Object.defineProperty(document, 'hidden', { get: () => hidden && held });
  window.comeBack = () => { held = false; document.dispatchEvent(new Event('visibilitychange')); };
}

for (const hidden of [true, false]) test(hidden ? 'a page loaded in a hidden tab keeps its 3D' : 'a computer that draws one frame a second gets the pictures', { timeout: 90000 }, async () => {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  let stopped = false; page.on('console', m => { stopped ||= m.text().startsWith('3D stopped'); });
  await page.addInitScript(throttled, hidden);
  await page.goto(server.url);
  await page.locator('.home-hero canvas').waitFor({ state: 'attached' });
  for (let i = 0; i < 25 && !stopped; i++) { // something moves all the time
    await page.evaluate(async () => (await import(document.querySelector('[href^="/ds/stage.js"]').href)).touch()); await page.waitForTimeout(500);
  }
  assert.equal(stopped, !hidden);
  if (hidden) {
    await page.evaluate(() => window.comeBack());
    await page.locator('.home-hero.has-3d').waitFor({ timeout: 20000 });
    assert.equal(await page.evaluate(async () => (await import(document.querySelector('[href^="/ds/stage.js"]').href)).state.settled), true, 'the soft light is in');
  }
  await page.context().close();
});
