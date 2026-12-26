'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Pledges } = require('../src/pledges');

const TX = 'ab'.repeat(32);

test('USDT debts: marked paid with a hash, confirmed or disputed; nothing is enforced', () => {
  const store = new Pledges(fs.mkdtempSync(path.join(os.tmpdir(), 'pledges-')));
  store.add([{ kind: 'usdt', from: 'bob', to: 'ann', cents: 1250 }]);
  const p = store.list[0];
  assert.throws(() => store.mark(p.id, 'ann', 'sent', TX), /invalidTarget/); // only the payer marks it paid
  assert.throws(() => store.mark(p.id, 'bob', 'sent', 'nope'), /usdt.tx/);
  store.mark(p.id, 'bob', 'sent', TX);
  // the money didn't come: unpaid again
  assert.throws(() => store.mark(p.id, 'bob', 'disputed'), /invalidTarget/);
  store.mark(p.id, 'ann', 'disputed');
  assert.strictEqual(p.status, 'owed');
  store.mark(p.id, 'bob', 'sent', TX);
  store.mark(p.id, 'ann', 'received');
  assert.strictEqual(p.status, 'received');
  assert.throws(() => store.mark(p.id, 'ann', 'disputed'), /invalidTarget/);
});

test('only unpaid settlements show, only to their two players, and none is deleted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pledges-'));
  const store = new Pledges(dir);
  store.add([{ kind: 'usdt', from: 'bob', to: 'ann', cents: 1250 }, { kind: 'usdt', from: 'cid', to: 'ann', cents: 300 }, { from: 'bob', to: 'cid', title: 'a pizza' }]);
  const [p, q] = store.list;
  const cents = id => store.open(id).map(x => x.cents || x.title).sort();
  assert.deepStrictEqual(cents('ann'), [1250, 300]);
  assert.deepStrictEqual(cents('bob'), [1250, 'a pizza']);
  assert.deepStrictEqual(cents('dan'), []);
  store.mark(p.id, 'bob', 'sent', TX);
  assert.deepStrictEqual(cents('ann'), [1250, 300], 'sent, not confirmed yet');
  store.mark(p.id, 'ann', 'received');
  store.mark(q.id, 'ann', 'forgiven');
  assert.deepStrictEqual(cents('ann'), []);
  // settled long ago, and still kept
  p.doneAt -= 365 * 24 * 60 * 60 * 1000;
  store.add([{ kind: 'usdt', from: 'bob', to: 'ann', cents: 1 }]);
  store.saveNow();
  assert.strictEqual(new Pledges(dir).list.length, 4);
});
