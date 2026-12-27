'use strict';

// The status on a player's Discord profile: what it says in each game, that it gives nothing away, and
// that nobody is kept out when Discord or the player doesn't want it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const stand = require('./discord-stand-in');

stand.prepare();
const { startServer, clearDialogs } = require('./helpers');

let browser, server, discord;
test.before(async () => {
  server = await startServer();
  discord = await stand.startDiscord(server);
  browser = await chromium.launch();
});
test.after(async () => { await browser?.close(); discord?.stop(); await server?.stop(); });

// without the pause between two statuses, which is there for Discord's sake
const quick = page => page.route('**/discord.js*', async route => {
  const response = await route.fetch(), body = await response.text(), now = body.replace('STATUS_GAP = 15000', 'STATUS_GAP = 0');
  if (now === body) throw new Error('discord.js no longer has its STATUS_GAP');
  await route.fulfill({ response, body: now });
});
const visit = (name, instance, { ru, ...options } = {}) => stand.open(browser, discord, name, instance, { before: quick, context: { locale: ru ? 'ru-RU' : 'en-US' }, ...options });
const quiet = p => clearDialogs({ locator: s => p.game.locator(s), waitForTimeout: ms => p.waitForTimeout(ms) });
const done = async (...pages) => { for (const p of pages) assert.deepEqual(p.errors, []); await Promise.all(pages.map(p => p.context().close())); };
const told = async p => (await p.asked('SET_ACTIVITY')).map(a => a.args.activity);
const scopes = async p => (await p.asked('AUTHORIZE')).map(a => a.args.scope.join(' '));
const BOTH = 'identify rpc.activities.write', NAME = 'identify';
// waits until the last status says this in its first line
async function says(p, line) {
  for (let i = 0; ; i++) {
    const last = (await told(p)).at(-1);
    if (last?.details === line) return last;
    assert.ok(i < 150, `"${line}" never came, but ${JSON.stringify(last)}`);
    await p.waitForTimeout(100);
  }
}
const inTurn = (all, fn) => Promise.all(all.map(fn));

test('Mafia: the same status for everyone at the table, and no secret in it', { timeout: 240000 }, async () => {
  const ann = await visit('Ann', 'i-status-1');
  assert.deepEqual(await says(ann, 'Choosing a game'), { type: 0, details: 'Choosing a game', assets: { large_image: 'houseruled', large_text: 'Houseruled' } });
  await ann.shell.locator('[data-game="mafia"]').click();
  await ann.game.locator('#lobby').waitFor();
  const all = [ann, ...await Promise.all(['Ben', 'Cat'].map(n => visit(n, 'i-status-1'))), await visit('Dan', 'i-status-1', { ru: true })];
  await inTurn(all, p => p.game.locator('#lobby').waitFor());
  await inTurn(all, quiet);
  const looks = { large_image: 'mafia', large_text: '4–12 players', small_image: 'houseruled', small_text: 'Houseruled' };
  const seated = n => async p => { for (let i = 0; (await told(p)).at(-1)?.party?.size[0] !== n; i++) { assert.ok(i < 150, 'the seats never came'); await p.waitForTimeout(100); } return (await told(p)).at(-1); };
  const lobby = await inTurn(all, seated(4));
  for (const s of lobby.slice(0, 3)) assert.deepEqual(s, { type: 0, details: 'Mafia', state: 'Waiting for players', party: { size: [4, 12] }, assets: looks });
  assert.deepEqual([lobby[3].details, lobby[3].state, lobby[3].party.size, lobby[3].assets.large_text], ['Мафия', 'Ждём игроков', [4, 12], '4–12 игроков']);

  await ann.inGame(() => send('settings', { roleCounts: { mafia: 1, cop: 1, doctor: 1, hooker: 0 } }));
  await ann.game.locator('#startBtn').click();
  await inTurn(all, p => p.game.locator('#revealCard').click());
  await inTurn(all, p => p.game.locator('#revealDone').click());

  // the whole table, compared while the game stands still
  const compare = async (en, ru) => {
    const four = await inTurn(all, (p, i) => says(p, i < 3 ? en : ru));
    for (const s of four) assert.ok(Math.abs(Date.now() - s.timestamps.start) < 200000, 'the time the game began');
    const { start } = four[0].timestamps;
    for (const s of four.slice(0, 3)) assert.deepEqual(s, { type: 0, details: en, state: '4 at the table', timestamps: { start }, assets: looks });
    assert.deepEqual([four[3].details, four[3].state, four[3].timestamps.start], [ru, '4 за столом', start]);
  };
  const act = async (what, more) => { for (const p of all) await p.inGame(what, more); };
  await compare('Mafia: night 1', 'Мафия: ночь 1');
  const roles = await inTurn(all, p => p.inGame(() => state.me.role));
  const mafia = await all[roles.indexOf('mafia')].inGame(() => state.me.id);
  // someone has acted and someone hasn't: still the same
  const press = () => { const b = document.querySelector('[data-night]:not([disabled])'); if (state.phase === 'night' && b) b.click(); };
  await all[roles.indexOf('mafia')].inGame(press);
  await ann.waitForTimeout(4500); // longer than it takes to look at the room again
  await compare('Mafia: night 1', 'Мафия: ночь 1');
  for (let i = 0; await ann.inGame(() => state.phase === 'night'); i++) { assert.ok(i < 100, 'the night never ended'); await act(press); await ann.waitForTimeout(100); }
  await compare('Mafia: day 1', 'Мафия: день 1');
  for (let i = 0; await ann.inGame(() => state.phase !== 'ended'); i++) {
    assert.ok(i < 400, 'the game never ended');
    await act(out => {
      const b = state.phase === 'night' ? document.querySelector('[data-night]:not([disabled])') : state.phase === 'speech' ? document.querySelector('#endSpeech:not([disabled])')
        : state.phase === 'vote' && !state.votes[state.me.id] ? document.querySelector(`[data-vote="${out}"]:not([disabled])`) || document.querySelector('[data-vote]:not([disabled])') : null;
      if (b) b.click();
    }, mafia);
    await ann.waitForTimeout(100);
  }
  const ended = await inTurn(all, async (p, i) => { for (let k = 0; !/Between|Между/.test((await told(p)).at(-1).state); k++) { assert.ok(k < 150, 'the end never came'); await p.waitForTimeout(100); } return (await told(p)).at(-1); });
  assert.deepEqual(ended.slice(0, 3).map(s => [s.details, s.state, s.timestamps]), Array(3).fill(['Mafia', 'Between games', undefined]));

  // everything any of them ever sent: only these fields, only these words
  const code = await ann.inGame(() => state.code);
  for (const p of all) for (const s of await told(p)) {
    assert.deepEqual(Object.keys(s).filter(k => !['type', 'details', 'state', 'party', 'timestamps', 'assets'].includes(k)), []);
    assert.match(s.details, /^(Choosing a game|Mafia|Mafia: (night|day) \d+|Выбирает игру|Мафия|Мафия: (ночь|день) \d+)$/);
    if (s.state) assert.match(s.state, /^(Waiting for players|Between games|\d+ at the table|Ждём игроков|Между играми|\d+ за столом)$/);
    if (s.party) assert.deepEqual(Object.keys(s.party), ['size']);
    assert.ok(!JSON.stringify(s).includes(code), 'the room code stays out');
  }
  await done(...all);
});

test('the other games, alone with bots, in both languages', { timeout: 120000 }, async () => {
  await Promise.all([
    ['spy', 2, 'spy', 12, 'Find the spy', 'Find the spy: round 1', false], ['mono', 1, 'tycoon', 8, 'Магнат', 'Магнат: круг 1', true], ['cit', 2, 'kingdoms', 8, 'Kingdoms', 'Kingdoms: round 1', false],
  ].map(async ([game, bots, picture, max, name, line, ru]) => {
    const p = await visit('Kim', `i-status-${game}`, { ru });
    await p.shell.locator(`[data-game="${game}"]`).click();
    await p.game.locator('#lobby').waitFor();
    await quiet(p);
    const lobby = await says(p, name);
    assert.deepEqual([lobby.party.size, lobby.assets.large_image, lobby.timestamps], [[1, max], picture, undefined], game);
    for (let n = 0; n < bots; n++) assert.ok((await p.inGame(() => send('addBot', { lang: 'en' }))).ok);
    await p.inGame(() => document.querySelector('#startBtn').click());
    const running = await says(p, line);
    assert.deepEqual([running.state, running.party, running.assets.large_image], [ru ? 'С ботами' : 'With bots', undefined, picture], game);
    assert.ok(Math.abs(Date.now() - running.timestamps.start) < 60000, `${game}: when it began`);
    // back at the choice of games the table still stands, and so does the status; leaving ends it
    await p.inGame(() => document.querySelector('.site-brand').click());
    await p.shell.locator('#joinNow').waitFor();
    await p.waitForTimeout(4500);
    assert.equal((await told(p)).at(-1).assets.large_image, picture, `${game}: still at the table`);
    await done(p);
  }));
});

test('two statuses are at least 15 seconds apart, and the last one counts', { timeout: 60000 }, async () => {
  const ann = await visit('Ann', 'i-status-gap', { before: undefined });
  await says(ann, 'Choosing a game');
  const first = Date.now();
  await ann.shell.locator('[data-game="spy"]').click();
  await ann.game.locator('#lobby').waitFor();
  await ann.waitForTimeout(8000);
  assert.equal((await told(ann)).length, 1);
  for (let i = 0; (await told(ann)).length < 2; i++) { assert.ok(i < 200, 'the second never came'); await ann.waitForTimeout(100); }
  assert.ok(Date.now() - first > 13000);
  assert.equal((await told(ann)).at(-1).details, 'Find the spy');
  await done(ann);
});

test('without the permission everyone still gets in', { timeout: 90000 }, async () => {
  await Promise.all([
    // Discord refuses our app the status: asked for the name alone at once, and again both next time
    (async () => {
      const ann = await visit('Ann', 'i-status-no', { query: '&status=refused' });
      await ann.shell.locator('.dc-game').first().waitFor();
      assert.deepEqual(await scopes(ann), [BOTH, NAME]);
      await ann.waitForTimeout(4500);
      assert.deepEqual(await told(ann), [], 'nothing it may not send');
      await done(ann);
    })(),
    // the player says no: the next try asks for the name alone, and so does every visit after it
    (async () => {
      const ben = await visit('Ben', 'i-status-deny', { query: '&deny=1' });
      await ben.shell.locator('#splash', { hasText: 'leaves your status alone' }).waitFor();
      await ben.shell.locator('#reload').click();
      await ben.shell.locator('.dc-game').first().waitFor();
      assert.deepEqual(await scopes(ben), [BOTH, NAME]);
      await ben.goto(ben.url().replace('&deny=1', ''));
      await ben.shell.locator('.dc-game').first().waitFor();
      assert.deepEqual(await scopes(ben), [NAME]);
      assert.deepEqual(await told(ben), []);
      await done(ben);
    })(),
    // Discord never answers: the next visit gets in, and the one after asks for the status again
    (async () => {
      const cat = await visit('Cat', 'i-status-silent', { query: '&status=silent' });
      await cat.shell.locator('#splash', { hasText: 'confirm your name' }).waitFor();
      await cat.waitForFunction(() => asked.some(a => a.cmd === 'AUTHORIZE'));
      await cat.goto(cat.url());
      await cat.shell.locator('.dc-game').first().waitFor();
      assert.deepEqual(await scopes(cat), [NAME]);
      await cat.goto(cat.url().replace('&status=silent', ''));
      await says(cat, 'Choosing a game');
      assert.deepEqual(await scopes(cat), [BOTH]);
      await done(cat);
    })(),
  ]);
});
