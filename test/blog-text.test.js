'use strict';

// The articles that ship with the site: no filler text, and their numbers match the games.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { read, check, checkAll } = require('../tools/blog/check');

const article = name => read(path.join(__dirname, '..', 'content', 'blog', name));
// the rows of the article's tables, header rows left out
const rows = (a, header) => {
  const lines = a.body.split('\n');
  const from = lines.findIndex(l => l.startsWith('|') && header.test(l));
  assert.ok(from >= 0, `${a.file} has the table ${header}`);
  const out = [];
  for (let i = from + 2; lines[i]?.startsWith('|'); i++) out.push(lines[i].split('|').slice(1, -1).map(c => c.trim()));
  return out;
};
const num = s => Number(s.replace(/[^\d.-]/g, ''));

test('articles: no filler text', () => {
  assert.deepStrictEqual(checkAll().map(p => `${p.file}:${p.line} ${p.what} ${p.quote}`), []);
});

test('articles: the check catches filler text in both languages', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-text-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bad = (lang, body) => {
    const file = path.join(dir, `${lang}.md`);
    fs.writeFileSync(file, `---\nlang: ${lang}\ntitle: Some title\ndescription: ${'A plain description of the page. '.repeat(3)}\n---\n${body}\n`);
    return check(read(file)).map(p => p.what);
  };
  const en = bad('en', "In today's fast-paced world, game night is more than just fun — it's a vibrant tapestry!\n\nExperts agree it isn't just a game, it's an experience.\n\n## Conclusion\n\nRemember, have fun.");
  for (const what of ['stock phrase', 'claim without a source', 'long dash', 'exclamation mark', 'a closing section that repeats the article']) assert.ok(en.includes(what), `${what}: ${en}`);
  const ru = bad('ru', 'В современном мире игры — это не просто развлечение, а неотъемлемая часть вечера.\n\nКак известно, это уникальный опыт!\n\n## Заключение\n\nПодводя итог, приятной игры.');
  for (const what of ['stock phrase', 'claim without a source', 'exclamation mark', 'a closing section that repeats the article']) assert.ok(ru.includes(what), `${what}: ${ru}`);
});

test('articles: the Mafia odds come out of the model, and the lobby still suggests what the text says', () => {
  const { townWins } = require('../tools/blog/mafia-odds');
  const { defaultRoleCounts } = require('../src/game');
  const a = article('mafia-how-many.md');
  const near = (setup, w, said, what) => {
    const got = 100 * townWins(setup, w, 30000);
    assert.ok(Math.abs(got - said) < 2.5, `${what}: the article says ${said}%, the model ${got.toFixed(1)}%`);
  };
  const has = s => ({ cop: +/Cop/.test(s), doctor: +/Doctor/.test(s), hooker: +/Singer/.test(s) });
  for (const [n, mafia, others, blind, sharp] of rows(a, /Other roles/)) {
    const setup = { n: num(n), mafia: num(mafia), ...has(others) };
    near(setup, 1, num(blind), `${n} players, ${mafia} Mafia`);
    near(setup, 2, num(sharp), `${n} players, ${mafia} Mafia, sharp vote`);
  }
  for (const [n, mafia, night, blind, sharp] of rows(a, /First night/)) {
    const setup = { n: num(n), mafia: num(mafia), cop: 1, doctor: 1, hooker: 0, firstKill: night === 'Kill' };
    near(setup, 1, num(blind), `${n} players, first night: ${night}`);
    near(setup, 2, num(sharp), `${n} players, first night: ${night}, sharp vote`);
  }
  for (const [others, blind] of rows(a, /Roles in play/)) near({ n: 10, mafia: 3, ...has(others) }, 1, num(blind), `10 players with ${others}`);
  near({ n: 10, mafia: 3, cop: 0, doctor: 1, hooker: 1 }, 1, 13, '10 players without a Cop');
  // the test with one believed lie in two
  for (const [n, mafia, firstKill, blind, sharp] of [[6, 1, true, 50, 60], [7, 1, true, 48, 59], [6, 2, false, 35, 44], [8, 2, true, 33, 46]]) {
    const setup = { n, mafia, cop: 1, doctor: 1, hooker: 0, firstKill, bluff: 0.5 };
    assert.match(a.body, new RegExp(`${blind}% to ${sharp}%`));
    near(setup, 1, blind, `${n} players, ${mafia} Mafia who lie`);
    near(setup, 2, sharp, `${n} players, ${mafia} Mafia who lie, sharp vote`);
  }
  for (const [n, said] of [[8, 23], [9, 16], [10, 30]]) near({ n, mafia: 2, cop: 0, doctor: 0, hooker: 0 }, 1, said, `${n} players without roles`);
  // the lobby's suggestion for every size it seats is in the table, with the split the text describes
  const table = rows(a, /Other roles/).map(r => ({ n: num(r[0]), mafia: num(r[1]), ...has(r[2]) }));
  for (let n = 4; n <= 12; n++) {
    const { mafia, cop, doctor, hooker } = defaultRoleCounts(n);
    assert.strictEqual(mafia, n < 8 ? 1 : n < 12 ? 2 : 3, `${n} players`);
    assert.ok(table.some(r => JSON.stringify(r) === JSON.stringify({ n, mafia, cop, doctor, hooker })), `the table has the lobby's set for ${n} players`);
  }
});

test('articles: the spy questions count the places right, and the rules are the game\'s', () => {
  const { LOCATIONS } = require('../src/spyfall/locations');
  const { SpyRoom, POINTS } = require('../src/spyfall/game');
  const classic = LOCATIONS.filter(l => l.pack === 'classic').map(l => l.id);
  const yes = {
    'Does it move?': ['plane', 'train', 'pirates', 'space', 'submarine', 'liner'],
    'Do you buy a ticket to get in?': ['plane', 'theater', 'circus', 'train', 'liner', 'zoo', 'museum', 'stadium'],
    'Do people spend the night there?': ['hospital', 'hotel', 'base', 'train', 'pirates', 'polar', 'space', 'submarine', 'liner'],
  };
  const table = rows(article('spy-questions.md'), /Places left/);
  assert.strictEqual(table.length, 3);
  for (const [q, left, rest] of table) {
    assert.ok(yes[q].every(id => classic.includes(id)), q);
    assert.deepStrictEqual([num(left), num(rest)], [yes[q].length, classic.length - yes[q].length], q);
  }
  assert.strictEqual(classic.length, 30);
  assert.deepStrictEqual([POINTS.spyGuessed, POINTS.spyTime], [4, 2]);
  const { roundMinutes, verdict } = new SpyRoom({ code: 'T' }).settings;
  assert.deepStrictEqual([roundMinutes, verdict], [8, 'unanimous']);
  for (const f of ['spy-questions.md', 'spy-questions.ru.md']) {
    const asked = article(f).body.match(/^\d+\. .+\?$/gm);
    assert.deepStrictEqual(asked.map(l => parseInt(l, 10)), Array.from({ length: 40 }, (_, i) => i + 1), f);
    assert.strictEqual(new Set(asked.map(l => l.replace(/^\d+\. /, ''))).size, 40, f);
  }
});

test('articles: the poker chips add up and the blinds are the table\'s', () => {
  const { PokerRoom } = require('../src/poker/game');
  const a = article('poker-night-at-home.md');
  const chips = rows(a, /Chips per player/), total = chips.pop();
  let count = 0, worth = 0;
  for (const [value, each, sum, six, nine] of chips) {
    assert.deepStrictEqual([num(sum), num(six), num(nine)], [value * each, each * 6, each * 9], `${value} chips`);
    count += num(each); worth += num(sum);
  }
  assert.deepStrictEqual(total.slice(1).map(num), [count, worth, count * 6, count * 9]);
  for (const f of ['poker-night-at-home.md', 'poker-night-at-home.ru.md']) {
    const line = article(f).body.split('\n').find(l => /\b44\b.*\b66\b/.test(l));
    for (const n of [2, 3, 4, 5, 7, 8]) assert.ok(new RegExp(`\\b${n * count}\\b`).test(line), `${f}: chips for ${n} players`);
  }
  // each level can be paid with the chips handed out: no fives needed from level 8 on
  const blinds = rows(a, /Small blind/).map(r => r.map(num));
  for (const [level, sb, bb] of blinds) assert.ok(bb === sb * 2 && sb % 5 === 0 && (level < 8 || sb % 25 === 0), `level ${level}`);
  // play the table's own levels
  const room = new PokerRoom({ code: 'T', setTimer: () => 0, clearTimer: () => {} });
  const ps = [0, 1].map(i => room.join(`P${i}`, { userId: `u${i}` }));
  const { startStack, smallBlind, bigBlind, turnSeconds } = room.settings;
  assert.deepStrictEqual([startStack, smallBlind, bigBlind, turnSeconds], [500, 5, 10, 30]);
  room.updateSettings(ps[0].id, { levelHands: 1 });
  room.start(ps[0].id);
  const levels = [];
  while (levels.length < 11) {
    levels.push([room.g.blinds.sb, room.g.blinds.bb]);
    for (const p of ps) room.g.seats[p.id].stack = 5000;
    while (room.g.hand.stage === 'betting') room.act(room.g.hand.toAct, 'fold');
    room.onDeadline();
  }
  assert.deepStrictEqual(levels.splice(1, 1), [[8, 15]]);
  assert.deepStrictEqual(levels, blinds.map(([, sb, bb]) => [sb, bb]));
});

test('articles: Tycoon has the rules the house rules article talks about', () => {
  const { MonoRoom } = require('../src/monopoly/game');
  const { settings } = new MonoRoom({ code: 'T', setTimer: () => 0, clearTimer: () => {} });
  assert.strictEqual(settings.startingCash, 1500);
  for (const k of ['doubleGo', 'freeParking', 'auctions', 'noRentInJail', 'turbo', 'roundLimit']) assert.ok(k in settings, k);
  const { RULES } = require('../tools/blog/house-rules');
  assert.strictEqual(rows(article('house-rules-tested.md'), /Rule changed/).length, RULES.length);
  // the difference from the standard game is worked out from the turns
  const [standard, ...changed] = rows(article('house-rules-tested.md'), /Rule changed/);
  for (const [rule, turns, diff] of changed) if (/%/.test(diff)) assert.strictEqual(num(diff), Math.round(100 * (num(turns) / num(standard[1]) - 1)), rule);
});
