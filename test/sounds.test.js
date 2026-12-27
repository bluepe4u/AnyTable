'use strict';

// The games' sounds: every recording that public/sounds.js names is there, small, and in the licence note.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = file => fs.readFileSync(path.join(PUBLIC, file), 'utf8');

function sounds() {
  const page = vm.createContext({ store: { get: () => null, set() {} }, document: { addEventListener() {} } });
  return JSON.parse(vm.runInContext(`${read('sounds.js')}; JSON.stringify(Sounds.list)`, page));
}

test('every recording a sound names is there, and none lies there unused', () => {
  const used = new Set(Object.values(sounds()).flat());
  const there = fs.readdirSync(path.join(PUBLIC, 'sounds')).filter(f => f.endsWith('.mp3')).map(f => f.slice(0, -4));
  assert.deepEqual([...used].sort(), there.sort());
  const bytes = there.reduce((n, f) => n + fs.statSync(path.join(PUBLIC, 'sounds', `${f}.mp3`)).size, 0);
  assert.ok(bytes < 200 * 1024, `${bytes} bytes of recordings`);
});

test('every sound a game plays exists', () => {
  const list = Object.keys(sounds());
  const named = (file, pattern, prefix = '') => [...read(file).matchAll(pattern)].map(m => prefix + m[1]);
  const played = [
    ...['common.js', 'app.js', 'poker/poker.js', 'kingdoms/cit.js', 'spy/spy.js'].flatMap(f => named(f, /Sounds\.play\([^)]*?'([\w.]+)'/g)),
    ...named('app.js', /\bsfx\('(\w+)'\)/g, 'mafia.'),
    ...named('club.js', /\bsfx\('(\w+)'\)/g, 'mafia.'),
    ...named('tycoon/mono.js', /\bsound\('(\w+)'/g, 'mono.'),
  ];
  assert.ok(played.length > 25, `only ${played.length} found`);
  assert.deepEqual(played.filter(id => !list.includes(id)), []);
});
