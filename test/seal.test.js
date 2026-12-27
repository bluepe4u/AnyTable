'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Sealer, sealerFrom, isSealed } = require('../src/seal');
const { dbFor, Saved, roomStore } = require('../src/db');
const { UserStore } = require('../src/users');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seal-'));
  const before = process.env.DATA_KEY_FILE;
  t.after(() => {
    if (before === undefined) delete process.env.DATA_KEY_FILE; else process.env.DATA_KEY_FILE = before;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  delete process.env.DATA_KEY_FILE;
  const useKey = name => {
    const file = path.join(dir, `${name}.key`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, `${crypto.randomBytes(32).toString('hex')}\n`);
    process.env.DATA_KEY_FILE = file;
  };
  const data = path.join(dir, 'data');
  const onDisk = () => fs.readdirSync(data).filter(f => f.startsWith('site.db')).map(f => fs.readFileSync(path.join(data, f), 'latin1')).join('');
  return { data, useKey, onDisk };
}

test('seal: opens only with the same key, under the same name, and unchanged', () => {
  const [a, b] = [new Sealer(crypto.randomBytes(32)), new Sealer(crypto.randomBytes(32))];
  const sealed = a.seal('records/users.users/1', 'Ада');
  assert.ok(isSealed(sealed));
  assert.equal(a.open('records/users.users/1', sealed).toString(), 'Ада');
  assert.throws(() => a.open('records/users.users/2', sealed), /could not decrypt records\/users\.users:/);
  assert.throws(() => b.open('records/users.users/1', sealed), /could not decrypt/);
  sealed[sealed.length - 1] ^= 1;
  assert.throws(() => a.open('records/users.users/1', sealed), /could not decrypt/);
});

test('seal: no key file set means off; a missing or broken one is an error', t => {
  const { data, useKey } = setup(t);
  assert.equal(sealerFrom(), null);
  assert.throws(() => sealerFrom(path.join(data, 'nowhere')), /ENOENT/);
  useKey('short');
  fs.writeFileSync(process.env.DATA_KEY_FILE, 'abc');
  assert.throws(() => sealerFrom(), /not a data key/);
});

test('database: old plain records are encrypted at the first start with a key, new ones as they are saved', t => {
  const { data, useKey, onDisk } = setup(t);
  const parts = { people: 'map', games: 'list', settings: 'value' };
  const first = { people: { a: { name: 'Persephone' } }, games: [{ id: 'g2' }, { id: 'g1', who: 'Persephone' }], settings: { by: 'Persephone' } };
  let store = new Saved(data, 'x', parts);
  store.load();
  store.save(first);
  store.save({ ...first, people: { ...first.people, old: { name: 'Persephone, deleted' } } });
  store.save(first);
  store.db.close();
  assert.match(onDisk(), /Persephone/);

  useKey('one');
  store = new Saved(data, 'x', parts);
  assert.deepEqual(store.load(), first);
  assert.doesNotMatch(onDisk(), /Persephone/);
  const next = { ...first, people: { a: { name: 'Persephone' }, b: { name: 'Demeter' } }, settings: { by: 'Demeter' } };
  store.save(next);
  assert.doesNotMatch(onDisk(), /Persephone|Demeter/);
  store.db.close();
  store = new Saved(data, 'x', parts);
  assert.deepEqual(store.load(), next);

  // nothing changed: nothing is written, though encrypting again would give other bytes
  const rows = () => store.db.sql.prepare('SELECT data FROM records ORDER BY part, id').all().map(r => Buffer.from(r.data).toString('hex'));
  const before = rows();
  store.save(next);
  assert.deepEqual(rows(), before);
  store.db.close();
});

test('database: without its key, or with another one, it refuses to open and stays as it was', t => {
  const { data, useKey } = setup(t);
  useKey('one');
  const rooms = roomStore(data, 'spy', 'none.json');
  rooms.load();
  rooms.save([{ code: 'ABCD', phase: 'playing' }]);
  dbFor(data).close();
  useKey('two');
  assert.throws(() => dbFor(data), /encrypted with the data key \w+, and the key given is/);
  delete process.env.DATA_KEY_FILE;
  assert.throws(() => dbFor(data), /no key is set/);
  useKey('one');
  assert.deepEqual(roomStore(data, 'spy', 'none.json').load(), [{ code: 'ABCD', phase: 'playing' }]);
  dbFor(data).close();
});

test('pictures: encrypted on the disk, readable through the store, and only under their own name', t => {
  const { data, useKey } = setup(t);
  const picture = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('pixels')]);
  let users = new UserStore(data);
  const { user } = users.register('Ada', 'password', null, { email: 'ada@example.org' });
  users.setAvatar(user, picture);
  assert.equal(users.openAvatar(user.avatar), null); // no key: the file is sent as it is
  users.saveNow();
  users.store.db.close();

  useKey('one');
  users = new UserStore(data);
  const ada = users.byName('Ada');
  const file = () => fs.readFileSync(path.join(users.avatarDir, ada.avatar));
  assert.ok(isSealed(file()));
  assert.deepEqual(users.openAvatar(ada.avatar), picture);
  users.setAvatar(ada, picture);
  assert.ok(isSealed(file()));
  assert.deepEqual(users.openAvatar(ada.avatar), picture);
  assert.equal(users.openAvatar('../site.db'), null);
  fs.writeFileSync(path.join(users.avatarDir, 'other.png'), file());
  assert.throws(() => users.openAvatar('other.png'), /could not decrypt/);
  users.saveNow();
  users.store.db.close();
});
