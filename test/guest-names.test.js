'use strict';

// Every ready-made name a guest can be offered (guestName() in public/common.js), in both languages.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { UserStore } = require('../src/users');
const { LOCATIONS } = require('../src/spyfall/locations');
const { tempStore } = require('./temp-store');

const read = file => fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
const page = vm.createContext({ document: { documentElement: {} }, navigator: { language: 'en' }, localStorage: { getItem: () => null, setItem: () => {} } });
vm.runInContext(read('i18n.js'), page);
vm.runInContext(read('common.js').match(/^function guestName\([\s\S]*?^}/m)[0], page);
const DICT = vm.runInContext('DICT', page);
const words = lang => ['guest.adjectives', 'guest.animals'].map(k => DICT[lang][k].split(' '));

test('ready-made names: enough of them, all different, and the server takes each one as it is', t => {
  const users = tempStore(t, 'guest-names-').open(UserStore);
  for (const lang of ['en', 'ru']) {
    const [adjectives, animals] = words(lang);
    const names = adjectives.flatMap((_, a) => animals.map((_, n) => page.guestName({ a, n }, lang)));
    assert.ok(names.length >= 400, `${lang}: ${names.length}`);
    assert.strictEqual(new Set(names).size, names.length);
    for (const name of names) {
      assert.ok(name.length <= 18, `${name}: ${name.length}`);
      assert.strictEqual(users.createGuest(name).user.username, name);
    }
  }
  // a name stays the same one when the language changes
  assert.deepStrictEqual(words('ru').map(list => list.length), words('en').map(list => list.length));
});

test('Russian adjectives agree with the animal', () => {
  const [adjectives, animals] = words('ru');
  assert.ok(adjectives.every(w => /^[А-ЯЁ][а-яё]+(ый|ий|ой)\/[А-ЯЁ][а-яё]+ая$/.test(w)), adjectives.join(' '));
  const at = word => animals.indexOf(word);
  assert.strictEqual(page.guestName({ a: 0, n: at('Лиса') }, 'ru'), 'Сонная Лиса');
  assert.strictEqual(page.guestName({ a: 0, n: at('Заяц') }, 'ru'), 'Сонный Заяц');
});

test('no ready-made name gives somebody a role of our games', () => {
  for (const lang of ['en', 'ru']) {
    const roles = [...Object.entries(DICT[lang]).filter(([k]) => /^(role|char)\.\w+$/.test(k)).map(([, v]) => v), ...LOCATIONS.flatMap(l => l.roles.map(r => r[lang]))];
    assert.ok(roles.length > 100);
    const taken = new Set(roles.map(r => r.toLowerCase().replace(/^the /, '')));
    assert.deepStrictEqual(words(lang).flat().flatMap(w => w.split('/')).filter(w => taken.has(w.toLowerCase())), []);
  }
});
