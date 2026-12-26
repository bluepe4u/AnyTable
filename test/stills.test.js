'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const words = require('../tools/pieces/words');

// The home page's mats are pictures with the words printed on them (public/ds/stills/mats-*.webp).
test('the pictures of the home page mats carry the words the site uses now', async () => {
  assert.deepEqual(await words(), require('../tools/pieces/words.json'),
    'The words on the mats changed: run `node tools/pieces/stills.js mats` and put the --a it prints into public/ds/ds.css.');
});
