'use strict';

const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const { afterEach } = require('node:test');
const playwright = require('playwright');

const [file, browserName, output] = process.argv.slice(2);
process.env.NODE_TEST_BROWSER = browserName;
// These suites call chromium.launch() directly. Only in this child process,
// give that entry point the project's launcher. Keep the real browser and
// its contexts so touch, viewports and navigation use the correct engine.
const engine = playwright[browserName];
const launch = engine.launch.bind(engine);
let browser;
playwright.chromium.launch = async options => {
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
    await page.screenshot({ path: path.join(output, `failure-${++screenshot}.png`) }).catch(console.error);
  }
});

require(path.join(__dirname, file));
