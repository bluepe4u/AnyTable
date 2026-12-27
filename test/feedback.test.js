'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { tempStore } = require('./temp-store');
const { Feedback } = require('../src/feedback');

const DAY = 86400000;
const room = (over = {}) => ({ phase: 'ended', gameId: 'g1', players: [{ userId: 'ann' }, { userId: 'ben' }, { userId: null }], spectators: [{ userId: 'watcher' }], withBots: () => false, ...over });
const rows = fb => JSON.stringify(fb.store.db.sql.prepare('SELECT id, data FROM records').all());

test('stars: a player answers once for each game played, and can change the answer', t => {
  const { open } = tempStore(t, 'feedback-');
  let now = Date.parse('2026-12-27T10:00:00Z');
  const fb = open(Feedback, { now: () => now });
  const played = room();
  fb.give(played, 'spy', 'ann', { stars: 2, lang: 'ru' });
  fb.give(played, 'spy', 'ben', { stars: 5, lang: 'en' });
  now += 60000;
  fb.give(played, 'spy', 'ann', { stars: 4, lang: 'ru', line: `  good\n\nfun ${'🎲'.repeat(300)}` });
  fb.give(played, 'spy', 'ann', { stars: 3, lang: 'ru' }); // other stars, the same line
  const line = `good fun ${'🎲'.repeat(191)}`;
  const expected = { games: [{ game: 'spy', bots: false, count: 2, stars: 4 }], lines: [{ at: Date.parse('2026-12-27T12:00:00Z'), game: 'spy', bots: false, lang: 'ru', line, stars: 3 }] };
  assert.deepStrictEqual(fb.summary(), expected);

  // the next game in the same room is a new answer; games with bots count apart
  Object.assign(played, { gameId: 'g2', withBots: () => true });
  fb.give(played, 'spy', 'ann', { stars: 1 });
  assert.deepStrictEqual(fb.summary().games, [expected.games[0], { game: 'spy', bots: true, count: 1, stars: 1 }]);

  // nothing says who it was or at what time, and all of it is there after a restart
  for (const secret of ['ann', 'ben', 'g1', 'g2']) assert.ok(!rows(fb).includes(secret), secret);
  assert.deepStrictEqual(open(Feedback, { now: () => now }).summary(), fb.summary());
});

test('stars: only from those who played a game that has ended, and only one to five', t => {
  const fb = tempStore(t, 'feedback-').open(Feedback);
  const refused = (r, user, answer, key) => assert.throws(() => fb.give(r, 'spy', user, answer), { key });
  refused(room(), 'watcher', { stars: 5 }, 'err.starsLate');
  refused(room(), 'stranger', { stars: 5 }, 'err.starsLate');
  refused(room({ phase: 'playing' }), 'ann', { stars: 5 }, 'err.starsLate');
  refused(room({ phase: 'lobby' }), 'ann', { stars: 5 }, 'err.starsLate');
  refused(undefined, 'ann', { stars: 5 }, 'err.starsLate');
  for (const stars of [0, 6, 2.5, '5', null, undefined, NaN]) refused(room(), 'ann', { stars }, 'err.invalidTarget');
  fb.give(room(), 'spy', 'ann', { stars: 5, line: { toString: 1 }, lang: 'xx' });
  assert.deepStrictEqual(Object.values(fb.answers).map(({ line, lang }) => ({ line, lang })), [{ line: '', lang: 'en' }]);
});

test('stars: the admin sees the latest lines, also of a day with many', t => {
  const { open } = tempStore(t, 'feedback-');
  const fb = open(Feedback);
  for (let i = 0; i < 60; i++) fb.give(room({ gameId: `g${i}` }), 'spy', 'ann', { stars: 5, line: `line ${i}` });
  const latest = Array.from({ length: 50 }, (_, i) => `line ${59 - i}`);
  for (const store of [fb, open(Feedback)]) assert.deepStrictEqual(store.summary().lines.map(a => a.line), latest);
});

test('stars: answers go after 90 days', t => {
  const { open } = tempStore(t, 'feedback-');
  let now = Date.parse('2026-12-27T10:00:00Z');
  const fb = open(Feedback, { now: () => now });
  fb.give(room(), 'spy', 'ann', { stars: 2, line: 'old' });
  now += 89 * DAY;
  fb.give(room(), 'cit', 'ann', { stars: 5, line: 'new' });
  assert.strictEqual(fb.summary().lines.length, 2);
  now += 2 * DAY;
  fb.prune();
  assert.deepStrictEqual(fb.summary().lines.map(a => a.line), ['new']);
  assert.ok(!rows(fb).includes('old'));
  now += 90 * DAY;
  assert.deepStrictEqual(open(Feedback, { now: () => now }).summary(), { games: [], lines: [] });
});
