'use strict';

// Existing node:test files (Spy and Kingdoms) have their own hooks and nested
// tests. Run each intact in a fresh process for each Playwright project.
const { test } = require('playwright/test');
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { readdirSync } = require('node:fs');

for (const file of readdirSync(__dirname).filter(name => name.endsWith('.test.js'))) {
  test(file, async ({ browserName }, info) => {
    test.setTimeout(900000);
    const child = fork(require.resolve('./node-suite'), [file, browserName, info.outputDir], { execArgv: [] });
    try {
      const [code, signal] = await once(child, 'exit');
      assert.equal(code, 0, `${file} failed in ${browserName} (${signal || code}). See the Node test results above.`);
    } finally {
      if (child.exitCode === null && !child.signalCode) child.kill();
    }
  });
}
