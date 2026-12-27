'use strict';

// Temporary experiment for #203. Use node-suites.spec.js's runner and limits,
// with a fresh Firefox, server and pair of players for every game.
const { test } = require('playwright/test');
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');

test.describe.configure({ mode: 'default' });
for (let i = 1; i <= 20; i++) {
  test(`#203 Tycoon phone game ${i}`, async ({ browserName }, info) => {
    if (browserName !== 'firefox') return;
    test.setTimeout(900000);
    const child = fork(require.resolve('./node-suite'), ['tycoon-3d.test.js', browserName, info.outputDir],
      { execArgv: ['--test-name-pattern=^Tycoon on a phone:'] });
    try {
      const [code, signal] = await once(child, 'exit');
      assert.equal(code, 0, `Tycoon phone game ${i} failed (${signal || code})`);
    } finally {
      if (child.exitCode === null && !child.signalCode) child.kill();
    }
  });
}
