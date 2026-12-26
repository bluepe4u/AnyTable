'use strict';

// Run separately with node --test tools/load/check.js. No server is started.
const test = require('node:test');
const assert = require('node:assert/strict');
const { percentile, search } = require('./run');

test('the 95th percentile includes unanswered moves at the five-second cap', () => {
  const times = Array(19).fill(100);
  times.push(5000);
  assert.equal(percentile(times, 95), 100);
  times[18] = 5000;
  assert.equal(percentile(times, 95), 5000);
});

test('narrow in groups of five and repeat the passing side', async () => {
  const steps = [];
  const answer = await search(async n => {
    assert.ok(steps.length < 20 && n > 0 && n % 5 === 0);
    steps.push(n);
    return { fast: n <= 1100 };
  });
  assert.deepEqual(steps.slice(-2), [1100, 1100]);
  assert.match(answer, /1100 rooms passed twice.*1200 rooms exceeded/);
});

test('a failed repeat lowers the estimate', async () => {
  let passedOnce = false;
  const answer = await search(async n => {
    if (n !== 800) return { fast: n < 800 };
    const fast = !passedOnce;
    passedOnce = true;
    return { fast };
  });
  assert.match(answer, /750 rooms passed twice.*800 rooms exceeded/);
});

test('slow player processes give only the last reliable lower bound', async () => {
  const answer = await search(async n => ({ fast: true, limited: n > 400 }));
  assert.match(answer, /At least 400 rooms.*Player/);
});

test('even the minimum load must fail twice', async () => {
  const steps = [];
  const answer = await search(async n => {
    steps.push(n);
    return { fast: false };
  });
  assert.deepEqual(steps.slice(-2), [5, 5]);
  assert.match(answer, /Fewer than 5 rooms/);
});
