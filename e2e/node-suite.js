'use strict';

const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const { beforeEach, afterEach } = require('node:test');
const playwright = require('playwright');

const [file, browserName, output] = process.argv.slice(2);
process.env.NODE_TEST_BROWSER = browserName;
// These suites call chromium.launch() directly. Only in this child process,
// give that entry point the project's launcher. Keep the real browser and
// its contexts so touch, viewports and navigation use the correct engine.
const engine = playwright[browserName];
const launch = engine.launch.bind(engine);
let browser;
playwright.chromium.launch = async (options = {}) => {
  // The Mafia suite requests software WebGL for its 3D host. SwiftShader
  // flags are Chromium-only. Linux Firefox needs a display to use Mesa.
  if (browserName !== 'chromium' && options.args?.includes('--use-angle=swiftshader')) {
    const args = options.args.filter(a => !['--use-angle=swiftshader', '--enable-unsafe-swiftshader'].includes(a));
    options = { ...options, args };
    if (browserName === 'firefox' && process.platform === 'linux') options.headless = false;
    if (browserName === 'webkit') process.env.TEST_SOFTWARE_WEBGL = '1';
  }
  browser = await launch(options);
  assert.equal(browser.browserType().name(), browserName);
  console.log(`${file} running in ${browserName} ${browser.version()}`);
  return browser;
};

let screenshot = 0;
afterEach(async t => {
  if (t.passed || !browser) return;
  mkdirSync(output, { recursive: true });
  for (const page of browser.contexts().flatMap(context => context.pages())) {
    await page.screenshot({ path: path.join(output, `failure-${++screenshot}.png`), timeout: 5000 }).catch(console.error);
  }
});

// Mafia starts three five-player games at once. On a software renderer
// the 15 windows can stall a click (#63). Run these sibling games in
// order without changing the actions or time limits inside each game.
if (file === 'mafia.test.js') {
  let next = Promise.resolve();
  const release = new WeakMap();
  beforeEach(async t => {
    if (t.fullName === t.name) return; // the parent starts the games
    const previous = next;
    next = new Promise(resolve => release.set(t, resolve));
    await previous;
  });
  afterEach(t => release.get(t)?.());
}

require(path.join(__dirname, file));
