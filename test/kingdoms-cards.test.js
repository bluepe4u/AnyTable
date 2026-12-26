'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DISTRICTS, CHARACTERS } = require('../src/citadels/cards');

test('every Kingdoms card has its tall and its wide picture', () => {
  const files = new Set(fs.readdirSync(path.join(__dirname, '..', 'public', 'kingdoms', 'cards')));
  const wanted = [...Object.keys(DISTRICTS), ...Object.keys(CHARACTERS)].flatMap(k => [`${k}.webp`, `${k}-low.webp`]);
  assert.deepEqual([...files].sort(), wanted.sort(), 'draw them with: node tools/pieces/cards.js');
});
