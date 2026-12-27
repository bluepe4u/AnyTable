'use strict';

// The stream picture: the link from the settings, opened the way OBS does, during a real game.
// What the server sends to it is checked in test/live.test.js. PICTURES=<folder> also keeps pictures.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, clearDialogs, guest } = require('./helpers');
const { LOCATIONS } = require('../src/spyfall/locations');
const { DISTRICTS } = require('../src/citadels/cards');
const { SQUARES } = require('../src/monopoly/board');
const { seeded, table, wholeGame } = require('../test/play-kingdoms');
const town = require('../test/play-tycoon');

process.env.TEST_SOFTWARE_WEBGL = '1'; // flat tables: WebKit calls a 3D file cut off by going to another game a script error
let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

const picture = (page, name) => process.env.PICTURES && page.screenshot({ path: path.join(process.env.PICTURES, `${name}.png`) });

// a browser source: OBS puts this style on every page
async function obs(link, viewport = { width: 1920, height: 1080 }, reducedMotion = 'reduce') {
  const context = await browser.newContext({ viewport, reducedMotion });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(link);
  await page.addStyleTag({ content: 'body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }' });
  return page;
}

async function streamer(name, game = 'mafia') {
  const page = await guest(browser, server, name, 'desktop', { reducedMotion: 'reduce' });
  await page.context().addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
  });
  await page.goto(`${server.url}/${game}/`);
  await page.locator('#createBtn').waitFor();
  await clearDialogs(page);
  await page.click('#settingsBtn');
  await page.click('#liveOpen');
  await page.click('#liveCopy');
  return { page, link: await page.evaluate(() => window.copied) };
}

test('the copied link shows the game to the viewers, and the streamer keeps playing in one window', async () => {
  const { page, link } = await streamer('Streamer one');
  assert.match(link, /\/live\/\?lang=en#[\w-]{22}$/);
  assert.equal(await page.locator('#liveState').innerText(), 'Not connected yet.');
  const live = await obs(link);
  await live.locator('#wait h1').getByText('The next game starts soon').waitFor();
  await page.locator('body.on-air').waitFor();
  assert.equal(await page.locator('#liveState').innerText(), 'Connected: the picture is open.');
  await page.click('#liveClose');

  await page.click('#createBtn');
  await page.locator('#lobby').waitFor();
  await clearDialogs(page);
  for (let n = 2; n <= 4; n++) {
    await page.click('#addBot');
    await page.waitForFunction(count => state.players.length === count, n);
  }
  await live.waitForFunction(() => document.querySelectorAll('.seat').length === 4);
  const code = await page.evaluate(() => state.code);
  const hidden = async () => {
    const all = await live.evaluate(() => JSON.stringify(view) + document.documentElement.outerHTML);
    assert.equal(all.includes(code), false, 'no room code');
    return all;
  };
  await hidden();
  await picture(live, 'live-1-lobby');

  // everybody has a night move, so the game waits for the streamer's
  await page.evaluate(() => send('settings', { roleCounts: { mafia: 1, cop: 1, doctor: 1, hooker: 1 } }));
  await page.waitForFunction(() => state.roleCounts.hooker === 1 && !state.roleCountsError);
  await page.click('#startBtn');
  await page.waitForFunction(() => state.phase === 'night' && state.night.hasAction);
  await live.locator('#stage[data-phase="night"]').waitFor();
  assert.equal(await live.locator('#title').innerText(), 'The town sleeps…');
  assert.match(await live.locator('#clock').innerText(), /^\d:\d\d$/);
  assert.equal(/role-(mafia|cop|doctor|hooker|citizen)\.webp/.test(await hidden()), false, 'no roles');
  assert.deepEqual(await live.evaluate(() => view.players.map(p => p.role)), [null, null, null, null]);
  await picture(live, 'live-2-night');

  // to the end of the game, with whatever comes up
  await page.evaluate(() => {
    window.playing = setInterval(() => {
      const { phase, me, night, speech, votes, players } = state;
      if (phase === 'night' && night.hasAction && !night.myTarget) send('nightAction', { targetId: night.validTargets[0] });
      if (phase === 'speech' && speech.current === me.id) send('endSpeech');
      if (phase === 'vote' && me.alive && !votes[me.id]) send('vote', { targetId: players.find(p => p.alive && p.id !== me.id).id });
    }, 200);
  });
  await live.locator('#stage[data-phase="speech"], #stage[data-phase="ended"]').first().waitFor({ timeout: 30000 });
  await picture(live, 'live-3-day');
  await live.locator('#stage[data-phase="ended"]').waitFor({ timeout: 90000 });
  assert.match(await live.locator('#title').innerText(), /^(Town|Mafia) wins!$/);
  assert.equal(await live.locator('.piece img').count(), 4, 'every role is on the table');
  await hidden();
  await picture(live, 'live-4-end');
  assert.deepEqual(live.errors, []);
  assert.deepEqual(page.errors, []);
  await live.context().close();
  await page.locator('body:not(.on-air)').waitFor();
  await page.context().close();
});

test('a competitive game: whose turn it is, the nominated, the votes and the end', async () => {
  const { page, link } = await streamer('Streamer club');
  const live = await obs(link);
  await page.click('#liveClose');
  await page.click('#clubBtn');
  await page.locator('#lobby').waitFor();
  await clearDialogs(page);
  await page.click('#fillBots');
  await page.waitForFunction(() => state.players.length === 10);
  const code = await page.evaluate(() => state.code);
  await page.click('#startBtn');
  await live.locator('#stage[data-phase="night"]').waitFor();
  // on to a step of the game: `move` is made by the server, for players who are bots or the streamer
  const on = async (stage, count = 0) => {
    await server.room(code, (room, [to, n]) => {
      const c = room.club;
      for (let i = 0; i < 80 && (c.s.stage !== to || c.s.nominated.length < n); i++) {
        if (c.s.stage === 'speech' && c.s.nominated.length < 2) { const t = room.players.find(p => p.alive && !c.s.nominated.some(x => x.target === p.id)); if (!c.s.nominated.some(x => x.by === c.s.turn)) c.nominate(c.s.turn, t.id); }
        c.next();
      }
    }, [stage, count]);
    await live.waitForFunction(to => view.club && view.club.step === to, stage);
  };
  const text = sel => live.locator(sel).innerText();
  assert.equal(await text('#title'), 'The deal');
  await on('plan');
  assert.match(await text('#sub'), /^The Mafia are meeting/);
  await on('speech', 2);
  assert.equal(await live.locator('.seat.speaking').count(), 1);
  assert.equal(await live.locator('.tag', { hasText: 'nominated' }).count(), 2);
  assert.match(await text('#sub'), /^Day 1 · Speaking now · next: \d+\s/);
  await picture(live, 'live-club-1-speech');
  await on('vote');
  assert.match(await text('#title'), /^Who votes for \d+\s.+\?$/);
  await on('news');
  await picture(live, 'live-club-2-news');
  assert.equal(await live.locator('.votes .chip').count(), 10, 'every vote is there when the call is over');
  await on('shot');
  assert.equal(await text('#title'), 'The town sleeps…');
  await on('speech');
  await picture(live, 'live-club-3-day');
  assert.doesNotMatch(await live.evaluate(() => document.body.innerText + document.body.innerHTML), /[\uE000-\uE002]|undefined|club\.\w/, 'every text was drawn');
  assert.deepEqual(await live.evaluate(() => view.players.map(p => p.role)), Array(10).fill(null));
  await server.room(code, room => { for (const p of room.players) if (['don', 'mafia'].includes(p.role)) room.leave(p.id); });
  await live.locator('#stage[data-phase="ended"]').waitFor();
  assert.equal(await text('#title'), 'Town wins!');
  await live.waitForFunction(() => [...document.querySelectorAll('.piece img')].filter(i => i.complete && i.naturalWidth).length === 10);
  await picture(live, 'live-club-4-end');
  assert.deepEqual(live.errors, []);
  assert.deepEqual(page.errors, []);
  await Promise.all([live.context().close(), page.context().close()]);
});

test('a new link switches the old picture off', async () => {
  const { page, link } = await streamer('Streamer two');
  const live = await obs(link);
  await page.locator('body.on-air').waitFor();
  await page.click('#liveRenew');
  await live.locator('#wait h1').getByText('This link no longer works').waitFor();
  await page.locator('body:not(.on-air)').waitFor();
  await page.click('#liveCopy');
  const fresh = await page.evaluate(() => window.copied);
  assert.notEqual(fresh, link);
  await live.goto('about:blank');
  await live.goto(fresh);
  await live.locator('#wait h1').getByText('The next game starts soon').waitFor();
  await Promise.all([live.context().close(), page.context().close()]);
});

test('Find the spy: from the lobby to the final scores, and nothing secret on the way', async () => {
  const { page, link } = await streamer('Streamer spy', 'spy');
  const live = await obs(link);
  await page.locator('body.on-air').waitFor();
  await page.click('#liveClose');
  await page.click('#createBtn');
  await page.locator('#lobby').waitFor();
  await clearDialogs(page);
  const code = await page.evaluate(() => state.code);
  // players who only do what the test says: bots would move by themselves
  await server.room(code, room => { for (const name of ['Ann', 'Ben', 'Cid']) room.join(name); room.updateSettings(room.hostId, { rounds: 1, verdict: 'majority' }); });
  await live.waitForFunction(() => document.querySelectorAll('.seat').length === 4);
  await page.click('#startBtn');
  await live.locator('#stage[data-phase="talk"]').waitFor();
  const text = sel => live.locator(sel).innerText();
  const closed = async () => {
    const all = await live.evaluate(() => JSON.stringify(view) + document.documentElement.outerHTML);
    assert.equal(all.includes(code), false, 'no room code');
    assert.deepEqual(await live.evaluate(() => [view.end, view.votes, document.querySelectorAll('#places .answer, #places .played, .seat.spy').length]), [undefined, undefined, 0]);
  };
  assert.match(await text('#title'), / is asking$/);
  assert.equal(await text('#sub'), 'Round 1 of 1 · the first question of the round');
  assert.equal(await live.locator('#places li').count(), 30);
  await closed();

  const move = (fn, args) => server.room(code, fn, args);
  await move(room => { const { order } = room.g, [a, b] = order; room.round.asker = a; room.accuse(a, b); room.voteAccusation(order[2], false); });
  await live.locator('.seat.accused .plate').waitFor();
  assert.match(await text('#title'), /^Is .+ the spy\?$/);
  assert.deepEqual((await live.locator('.count:not(:empty)').allInnerTexts()).sort(), ['No', 'Yes']);
  await picture(live, 'live-spy-1-accuse');
  await closed();
  await move(room => { room.voteAccusation(room.g.order[3], false); room.startFinal(); for (const id of room.g.order.slice(1)) room.finalVote(id, room.g.order[0]); });
  await live.locator('.tag', { hasText: 'has voted' }).nth(2).waitFor();
  assert.equal(await live.locator('.votes .chip').count(), 0, 'who they voted for stays secret');
  await closed();
  await picture(live, 'live-spy-2-final');

  const { place, spy } = await move(room => { const { spy: id, location } = room.round; room.finalVote(room.g.order[0], room.g.order[1]); return { place: location, spy: room.nameOf(id) }; });
  await live.locator('.seat.spy .plate').waitFor();
  assert.equal(await text('.seat.spy .name'), spy);
  assert.equal(await text('#spot b'), await page.evaluate(id => locName(id), place));
  assert.equal(await text('#places .answer'), await text('#spot b'));
  assert.equal(await live.locator('.votes .chip').count(), 4, 'who voted for whom');
  await picture(live, 'live-spy-3-reveal');
  await page.click('#nextBtn');
  await live.locator('#stage[data-phase="ended"]').waitFor();
  assert.match(await text('#title'), /^(.+ wins!|Winners: .+|\d players win)$/);
  assert.equal(await live.locator('#story li').count(), 1);
  assert.ok(await live.locator('.seat.won').count() > 0);
  await picture(live, 'live-spy-4-end');
  assert.doesNotMatch(await live.evaluate(() => $('#stage').innerText + $('#stage').innerHTML), /undefined|spy\.\w/, 'every text was drawn');
  assert.deepEqual(page.errors, []);

  // the same link in another game, and back in the middle of a vote
  await page.goto(`${server.url}/mafia/`);
  await page.locator('#createBtn').click();
  await live.locator('#stage[data-game="mafia"][data-phase="lobby"]').waitFor();
  assert.equal(await live.locator('.seat .chip').count(), 1);
  await page.locator('#lobby').waitFor();
  await server.room(await page.evaluate(() => state.code), room => { for (const name of ['Ann', 'Ben', 'Cid']) room.join(name); room.start(room.hostId); room.beginVote(); room.vote(room.players[1].id, 'skip'); });
  await live.locator('#skips .chip').waitFor();
  await page.goto(`${server.url}/spy/`); // it comes back into the game that ended
  await live.locator('#stage[data-game="spy"][data-phase="ended"]').waitFor();
  assert.equal(await live.locator('#skips > *').count(), 0, 'nothing of the vote is left on the table');
  assert.deepEqual(live.errors, []);
  await Promise.all([live.context().close(), page.context().close()]);
});

// a Poker room of the streamer's, with players who only do what the test says, and no clock
async function pokerRoom(page, names) {
  await page.click('#createBtn');
  await page.locator('#lobby').waitFor();
  await clearDialogs(page);
  const code = await page.evaluate(() => state.code);
  await server.room(code, (room, others) => {
    room.withBots = () => true; // as with bots: nobody pays for their chips
    for (const name of others) room.join(name);
    room.updateSettings(room.hostId, { turnSeconds: 0, showEquity: true });
  }, names);
  await page.waitForFunction(n => state.players.length === n && state.settings.turnSeconds === 0, names.length + 1);
  return code;
}
// chosen cards for everybody and the board; the deck is dealt from its end, with a card burnt before each street
const rig = (code, holes, board) => server.room(code, (room, [own, [a, b, c, turn, river]]) => {
  const h = room.g.hand, used = [...Object.values(own).flat(), a, b, c, turn, river];
  const [x, y, z, ...rest] = [...'23456789TJQKA'].flatMap(r => [...'shdc'].map(s => r + s)).filter(card => !used.includes(card));
  for (const id of h.seats) h.hole[id] = own[room.nameOf(id)];
  h.deck = [...rest, river, z, turn, y, c, b, a, x];
  room.touch();
  return h.seats.map(id => room.nameOf(id));
}, [holes, board]);
// everybody stays in, to the next street
const calls = code => server.room(code, room => {
  const { hand } = room.g, { street } = hand;
  while (hand.stage === 'betting' && hand.street === street) room.act(hand.toAct, room.options(hand.toAct).canCheck ? 'check' : 'call');
});

test('Poker: closed cards stay closed, the last card turns over before the winner is named, and the session ends', async () => {
  const { page, link } = await streamer('Streamer poker', 'poker');
  const live = await obs(link);
  await page.locator('body.on-air').waitFor();
  await page.click('#liveClose');
  const code = await pokerRoom(page, ['Ann', 'Ben']);
  await live.waitForFunction(() => document.querySelectorAll('.seat .piece svg').length === 3);
  await picture(live, 'live-poker-1-lobby');
  // what was on the picture, change by change: the phase, and if anybody was named the winner
  await live.evaluate(() => {
    window.seen = [];
    new MutationObserver(() => {
      const now = `${stage.dataset.phase}${/\bwins?\b/.test($('#title').innerText + $('#story').innerText) ? ' told' : ''}`;
      if (seen.at(-1) !== now) seen.push(now);
    }).observe(stage, { subtree: true, childList: true, attributes: true });
  });
  await page.click('#startBtn');
  await live.locator('#stage[data-phase="betting"]').waitFor();
  const names = await rig(code, { 'Streamer poker': ['As', 'Ad'], Ann: ['Kc', 'Kh'], Ben: ['7d', '2c'] }, ['Ks', 'Qh', '3d', 'Ac', '5s']);
  assert.deepEqual(names.sort(), ['Ann', 'Ben', 'Streamer poker']);
  await page.waitForFunction(() => state.game.hand.hole[state.me.id]?.join() === 'As,Ad');
  const text = sel => live.locator(sel).innerText(), shown = sel => live.locator(`${sel} [data-card]`).evaluateAll(all => all.map(e => e.dataset.card));
  const closed = async board => {
    await live.waitForFunction(n => document.querySelectorAll('.board [data-card]').length === n, board.length);
    assert.deepEqual([await shown('.board'), await shown('.seat'), await live.locator('.seat .card.back').count()], [board, [], 6]);
    const all = await live.evaluate(() => JSON.stringify(view) + document.documentElement.outerHTML);
    for (const secret of [code, 'As', 'Kc', '7d', 'Ac', '5s']) assert.equal(new RegExp(`\\b${secret}\\b`).test(all), false, `${secret} is not there`);
  };
  await closed([]);
  assert.match(await text('#title'), /^.+ to act$/);
  assert.equal(await text('#sub'), 'Hand #1 · Preflop · Blinds 5/10');
  assert.deepEqual((await live.locator('.bet').allInnerTexts()).sort(), ['10', '5']);
  await calls(code);
  await closed(['Ks', 'Qh', '3d']);
  assert.equal(await text('.pot b'), '30');
  await picture(live, 'live-poker-2-flop');

  await server.room(code, room => { while (room.g.hand.stage === 'betting') room.act(room.g.hand.toAct, room.nameOf(room.g.hand.toAct) === 'Ben' ? 'fold' : 'allin'); });
  await live.locator('#stage[data-phase="runout"]').waitFor();
  assert.deepEqual((await shown('.seat')).sort(), ['Ad', 'As', 'Kc', 'Kh'], 'who is all in shows their cards, who folded does not');
  assert.equal(await live.locator('.score', { hasText: '%' }).count(), 2, 'their chances');
  await picture(live, 'live-poker-3-allin');
  await live.locator('#stage[data-phase="done"]').waitFor({ timeout: 20000 });
  assert.equal(await text('#title'), 'Streamer poker wins 1,010');
  assert.equal(await text('#sub'), 'Hand #1 · Three of a kind, Aces');
  assert.deepEqual((await live.locator('.card.lit').evaluateAll(all => all.map(e => e.dataset.card))).sort(), ['Ac', 'Ad', 'As']);
  assert.equal(await text('#story'), '#1\nStreamer poker wins 1,010 · Three of a kind');
  await picture(live, 'live-poker-4-done');
  assert.deepEqual(await live.evaluate(() => seen), ['betting', 'runout', 'show', 'done told']);
  await server.room(code, room => { if (room.phase === 'playing') room.finish(room.hostId); });
  await live.locator('#stage[data-phase="ended"]').waitFor();
  assert.equal(await text('#title'), 'Streamer poker wins!');
  assert.equal(await text('.seat.won .score'), '+510');
  assert.equal(await live.locator('.card').count(), 0, 'the cards are off the table');
  await picture(live, 'live-poker-5-end');
  assert.doesNotMatch(await live.evaluate(() => stage.innerText + stage.innerHTML), /undefined|NaN|(pk|poker)\.\w/, 'every text was drawn');
  assert.deepEqual([...page.errors, ...live.errors], []);
  await Promise.all([live.context().close(), page.context().close()]);
});

// a Kingdoms room of the streamer's, with players who only do what the test says, and no clock
async function kingdomsRoom(page, names) {
  await page.click('#createBtn');
  await page.locator('#lobby').waitFor();
  await clearDialogs(page);
  const code = await page.evaluate(() => state.code);
  await server.room(code, (room, others) => {
    for (const name of others) room.join(name);
    room.updateSettings(room.hostId, { turnSeconds: 0, pickSeconds: 0, districtsToEnd: 5, startGold: 9 });
  }, names);
  await page.waitForFunction(n => state.players.length === n && state.settings.turnSeconds === 0, names.length + 1);
  return code;
}
// Everybody has chosen, and this is what: `who` is { character: name }, `hands` { name: cards }.
const deal = (code, who, hands = {}) => server.room(code, (room, [chars, cards]) => {
  const { g } = room, id = name => room.players.find(p => p.name === name).id;
  while (g.stage === 'select') room.pick(room.actor(), room.pickOptions()[0]);
  Object.assign(g, { called: 0, turn: null, revealed: [], who: Object.fromEntries(Object.entries(chars).map(([char, name]) => [char, id(name)])) });
  for (const [name, hand] of Object.entries(cards)) g.players[id(name)].hand = hand;
  g.sel.faceUp = [];
  g.deck = g.deck.filter(c => !c.startsWith('secretVault')); // worth 3 points to whoever draws it
  room.callNext();
}, [who, hands]);

test('Kingdoms: the cities grow, nobody\u2019s hand or character is there before its time, and the best city wins', async () => {
  const me = 'Streamer king';
  const { page, link } = await streamer(me, 'kingdoms');
  const live = await obs(link);
  await page.locator('body.on-air').waitFor();
  await page.click('#liveClose');
  const code = await kingdomsRoom(page, ['Ann', 'Ben', 'Cid']);
  await live.waitForFunction(() => document.querySelectorAll('.seat .piece svg').length === 4);
  await picture(live, 'live-kingdoms-1-lobby');
  await page.click('#startBtn');
  await live.locator('#stage[data-phase="select"]').waitFor();
  const text = sel => live.locator(sel).innerText(), mat = name => live.locator('.land', { has: live.locator('.name', { hasText: name }) });
  const move = (fn, args) => server.room(code, fn, args);
  assert.match(await text('#title'), /^.+ is choosing a character$/);
  assert.match(await text('#sub'), /^Round 1 · Face up, out of this round: .+, .+$/);
  assert.equal(await live.locator('.hero.none').count(), 4);
  await move(room => { room.pick(room.actor(), room.pickOptions()[0]); });
  await live.locator('.hero.back').waitFor();
  // nothing in the picture or on the page tells it: a card in a hand, or who has a character that wasn't called
  const closed = async known => {
    const { heroes, players } = await live.evaluate(() => view), html = await live.evaluate(() => document.documentElement.outerHTML + JSON.stringify(view));
    assert.deepEqual([heroes.filter(h => h.who !== null).map(h => h.char), players.flatMap(p => p.heroes).sort()], [known, known.slice().sort()]);
    for (const secret of [code, 'secretVault', 'palace', 'library']) assert.equal(html.includes(secret), false, `${secret} is not there`);
  };
  await deal(code, { witch: 'Ann', king: me, merchant: 'Ben', architect: 'Cid' }, { [me]: ['castle.1', 'secretVault.0', 'palace.0'], Ann: ['library.0'], Ben: ['tavern.1', 'library.0'], Cid: ['harbor.0', 'docks.0', 'palace.1'] });
  await live.waitForFunction(() => $('#title').textContent === 'Ann is the Potion-maker');
  await closed(['witch']);
  await move(room => { const { pid } = room.g.turn; room.gather(pid, 'gold'); room.ability(pid, { target: 'merchant' }); });
  await live.waitForFunction(name => $('#title').textContent === `${name} is the King`, me);
  await closed(['witch', 'king']);
  assert.equal(await text('#heroes .mark'), 'bewitched');
  assert.equal(await mat(me).locator('.crown').count(), 1);
  await page.waitForFunction(() => state.game.turn?.pid === state.me.id && state.game.turn.stage === 'gather');
  await page.evaluate(() => send('gather', { choice: 'gold' }));
  await page.evaluate(() => send('build', { card: 'castle.1' }));
  await mat(me).locator('.place').waitFor();
  assert.deepEqual([await mat(me).locator('.place').innerText(), await mat(me).locator('.plot').count(), await mat(me).locator('.count').innerText()], ['4\nPrince’s Castle', 4, '4 pts']);
  assert.match(await text('#story li:last-child'), /Streamer king builds the Prince’s Castle for 4 gold$/);
  await closed(['witch', 'king']);
  await picture(live, 'live-kingdoms-2-turn');
  await page.evaluate(() => send('endTurn'));
  await live.waitForFunction(() => $('#title').textContent === 'Ben is the Guildmaster');
  assert.match(await text('#sub'), /bewitched/);
  await move(room => { const { pid } = room.g.turn; room.gather(pid, 'gold'); });
  await live.waitForFunction(() => $('#title').textContent === 'Ann plays the turn of the Guildmaster');
  await move(room => { room.endTurn(room.g.turn.pid); });
  await live.waitForFunction(() => $('#title').textContent === 'Cid is the Master Builder');
  assert.equal(await live.locator('.hero.back').count(), 0, 'everybody has been called');
  await picture(live, 'live-kingdoms-3-called');

  await move(room => { const { g } = room, cid = g.turn.pid; g.players[cid].city = ['manor.0', 'temple.0', 'tavern.0', 'prison.0']; room.gather(cid, 'gold'); room.build(cid, { card: 'docks.0' }); });
  await mat('Cid').locator('.tag.gold').waitFor();
  assert.equal(await mat('Cid').locator('.plot').count(), 0);
  assert.match(await text('#sub'), /^Round 1 · last round · /);
  await move(room => { room.endTurn(room.g.turn.pid); });
  await live.locator('#stage[data-phase="ended"]').waitFor();
  assert.equal(await text('#title'), 'Cid wins!');
  assert.equal(await mat('Cid').locator('.count').innerText(), '14 pts');
  assert.deepEqual((await live.locator('#heroes li').allInnerTexts()).slice(0, 2).map(x => x.replace(/\s+/g, ' ')), ['1 Cid 14 pts districts 10 · first complete +4', '2 Streamer king 7 pts districts 4 · Hidden Door +3']);
  await picture(live, 'live-kingdoms-4-end');
  assert.doesNotMatch(await live.evaluate(() => stage.innerText + stage.innerHTML), /undefined|NaN|(cit|char|live)\.\w/, 'every text was drawn');
  await move(room => room.restart(room.hostId));
  await live.locator('#stage[data-phase="lobby"]').waitFor();
  assert.deepEqual([await live.locator('.land').count(), await live.locator('.seat .piece svg').count(), await live.locator('#heroes li').count()], [0, await live.evaluate(() => view.players.length), 0], 'back at the table');
  assert.deepEqual([...page.errors, ...live.errors], []);
  await Promise.all([live.context().close(), page.context().close()]);
});

test('Tycoon: a piece walks before anything comes of its roll, then the streets, the rent, an auction, a deal, a debt and the end', async () => {
  const me = 'Streamer town';
  const { page, link } = await streamer(me, 'tycoon');
  const live = await obs(link, undefined, 'no-preference');
  await page.locator('body.on-air').waitFor();
  await page.click('#liveClose');
  await page.click('#createBtn');
  await page.locator('#lobby').waitFor();
  await clearDialogs(page);
  const code = await page.evaluate(() => state.code), move = (fn, args) => server.room(code, fn, args);
  await move(room => { for (const name of ['Ann', 'Ben']) room.join(name); room.updateSettings(room.hostId, { turnSeconds: 0 }); });
  await live.waitForFunction(() => document.querySelectorAll('.seat .piece svg').length === 3);
  await picture(live, 'live-tycoon-1-lobby');
  await move(room => { room.start(room.hostId); room.g.order = room.players.map(p => p.id); room.g.turnIdx = 0; room.beginTurn(room.g.order[0]); });
  const title = async text => { await live.waitForFunction(x => $('#title').textContent === x, text).catch(async () => assert.equal(await live.locator('#title').innerText(), text)); };
  const cash = name => live.locator('.seat', { has: live.locator('.name', { hasText: name }) }).locator('.count').innerText(), desk = () => live.locator('.desk').innerText().then(x => x.replace(/\s+/g, ' '));
  // what is drawn while the piece is on its way, seen at every frame, and the walk itself to look at afterwards
  const watch = () => live.evaluate(() => {
    window.frames = [];
    const look = () => { frames.push({ title: $('#title').textContent, cash: [...document.querySelectorAll('.seat .count')].map(e => e.textContent).join(), desk: $('.desk').innerText.trim() }); window.watching = requestAnimationFrame(look); };
    look();
    const { animate } = Element.prototype;
    Element.prototype.animate = function (...args) { const walk = animate.apply(this, args); if (this.matches('.walker')) window.walk = walk; return walk; };
  });
  const seen = () => live.evaluate(() => { cancelAnimationFrame(watching); return frames; });
  await title(`${me} is about to roll`);
  await live.locator('.brand').waitFor();
  await server.dice(code, [1, 2], [1, 2], [6, 6], [1, 3]);
  await watch();
  await page.evaluate(() => send('roll'));
  await title(`${me} is deciding: Chocolate Sq`);
  const way = (await seen()).filter(f => f.title === `${me} is on the move`);
  assert.ok(way.length && way.every(f => f.cash === '$1,500,$1,500,$1,500' && !f.desk), 'until it has come nobody sees where it goes');
  const steps = await live.evaluate(() => { // a slow machine draws only a few frames of it, so it's played again and stopped after each step
    const squares = [...$('.squares').children].slice(0, 11).map(e => e.getBoundingClientRect()); // the row it starts in
    walk.pause();
    return [0, 450, 900, 1070, 1240, 1410].map(ms => {
      walk.currentTime = ms;
      const { x, width } = walk.effect.target.getBoundingClientRect(), middle = x + width / 2;
      return squares.findIndex(r => middle > r.left && middle < r.right);
    });
  });
  assert.deepEqual(steps, [0, 0, 0, 1, 2, 3], 'it waits for the dice and goes from square to square');
  await live.evaluate(() => walk.cancel());
  assert.match(await desk(), /^Chocolate Square Price \$70 Rent \$5$/i);
  await picture(live, 'live-tycoon-2-buy');
  await page.evaluate(() => send('buy'));
  await title(`${me} is finishing the turn`);
  assert.equal(await cash(me), '$1,430');
  assert.equal(await live.locator('.sq.owned').count(), 1);
  assert.match(await live.locator('#story li:last-child').innerText(), /Streamer town bought Chocolate Square for \$70$/);

  await page.evaluate(() => send('endTurn'));
  await title('Ann is about to roll');
  await watch();
  await move(room => { room.roll(room.g.order[1]); });
  await title('Ann is finishing the turn');
  assert.ok((await seen()).filter(f => f.title === 'Ann is on the move').every(f => f.cash.startsWith('$1,430,$1,500')), 'the rent is paid when the piece is there');
  assert.deepEqual([await cash(me), await cash('Ann')], ['$1,435', '$1,495']);

  await move(room => { const [, ann, ben] = room.g.order; room.endTurn(ann); room.roll(ben); });
  await title('Ben is deciding: Wind Farm');
  await move(room => { const [me, ann, ben] = room.g.order; room.decline(ben); room.bid(ann, 90); room.bid(me, 120); });
  await title('Auction: Wind Farm');
  await live.waitForFunction(() => /120/.test($('.desk').innerText));
  await picture(live, 'live-tycoon-3-auction');
  await move(room => { room.closeAuction(); });
  await title('Ben is about to roll');
  assert.match(await live.locator('#sub').innerText(), /doubles, one more roll$/);

  await move(room => { const [me, , ben] = room.g.order; room.beginTurn(ben); room.proposeTrade(ben, { to: me, give: { cash: 200 }, take: { props: [12] } }); });
  await title(`Ben offers ${me} a deal`);
  assert.match(await desk(), /^B Ben gives \$200 S Streamer town gives Wind Farm$/i);
  await picture(live, 'live-tycoon-4-deal');
  await page.waitForFunction(() => state.game.trades?.length === 1);
  await page.evaluate(() => send('tradeRespond', { id: state.game.trades[0].id, accept: true }));
  await live.waitForFunction(() => /made a deal$/.test($('#story li:last-child').innerText));

  await move(room => {
    const { g } = room, [me, , ben] = g.order;
    for (const sq of [37, 39]) g.props[sq] = { owner: me, houses: 5, mortgaged: false };
    Object.assign(g.players[ben], { pos: 35, cash: 300 });
    room.touch();
    room.roll(ben);
  });
  await live.locator('#stage[data-phase="debt"]').waitFor();
  await live.locator('.owes').waitFor();
  assert.equal(await live.locator('.tower').count(), 3, 'two on the board and the one the bank counts');
  await picture(live, 'live-tycoon-5-debt');
  await move(room => { room.declareBankruptcy(room.g.order[2]); });
  await live.locator('.broke').waitFor();
  await move(room => { room.leave(room.g.order.find(id => room.players.find(p => p.id === id).name === 'Ann')); });
  await live.locator('#stage[data-phase="ended"]').waitFor();
  await title(`${me} wins!`);
  assert.equal(await live.locator('.chart .worth').count(), 3);
  await picture(live, 'live-tycoon-6-end');
  assert.doesNotMatch(await live.evaluate(() => stage.innerText + stage.innerHTML), /undefined|NaN|(mono|live)\.\w/, 'every text was drawn');
  for (const secret of [code, await page.evaluate(() => state.me.id)]) assert.equal(await live.evaluate(x => (document.documentElement.outerHTML + JSON.stringify(view)).includes(x), secret), false);
  await move(room => room.restart(room.hostId));
  await live.locator('#stage[data-phase="lobby"]').waitFor();
  assert.deepEqual([await live.locator('#town > *').count(), await live.locator('.seat .piece svg').count(), await live.locator('.sets').count()], [0, await live.evaluate(() => view.players.length), 0], 'back at the table');
  assert.deepEqual([...page.errors, ...live.errors], []);
  await Promise.all([live.context().close(), page.context().close()]);
});

test('Tycoon: from one running game to another, nothing is taken for a move at the same table', async () => {
  const { page, link } = await streamer('Streamer twice', 'tycoon');
  await page.click('#liveClose');
  const live = await obs(link, undefined, 'no-preference');
  await page.click('#createBtn');
  await page.locator('#lobby').waitFor();
  const big = await page.evaluate(() => state.code);
  const userId = await server.room(big, room => { // four at the table, and the last one has moved
    for (const name of ['Ann', 'Ben', 'Cid']) room.join(name);
    room.updateSettings(room.hostId, { turnSeconds: 0 });
    room.start(room.hostId);
    room.g.order = room.players.map(p => p.id).reverse();
    room.g.turnIdx = 0;
    room.beginTurn(room.g.order[0]);
    room.rollDice = () => [1, 2];
    room.roll(room.g.order[0]);
    return room.players[0].userId;
  });
  await live.waitForFunction(() => view?.players.length === 4 && $('#title').textContent === 'Cid is deciding: Chocolate Sq');
  const friend = await guest(browser, server, 'Friend twice', 'desktop', { reducedMotion: 'reduce' });
  await friend.goto(`${server.url}/tycoon/`);
  await clearDialogs(friend);
  await friend.click('#createBtn');
  await friend.locator('#lobby').waitFor();
  const come = (room, userId) => { const { id } = room.byUser(userId); room.setConnected(id, false); room.setConnected(id, true); };
  await server.room(await friend.evaluate(() => state.code), (room, userId) => { // the same account at a table for two
    const { id } = room.join('Streamer twice', { userId });
    room.start(room.hostId);
    for (const p of room.players) room.gp(p.id).cash = 700;
    room.setConnected(id, false);
    room.setConnected(id, true);
  }, userId);
  const seen = () => live.evaluate(() => [document.querySelectorAll('.seat').length, document.querySelectorAll('.change').length, !!view.trip, $('#moment').classList.contains('on')]);
  await live.waitForFunction(() => view.players.length === 2);
  assert.deepEqual(await seen(), [2, 0, false, false], 'another table: nobody lost any money');
  await server.room(big, come, userId);
  await live.waitForFunction(() => view.players.length === 4);
  assert.deepEqual(await seen(), [4, 0, false, false], 'and back');
  assert.equal(await live.locator('#title').innerText(), 'Cid is deciding: Chocolate Sq');
  assert.deepEqual([...page.errors, ...live.errors], []);
  await Promise.all([live, page, friend].map(p => p.context().close()));
});

// Every game leaves its things on the table, so a picture that came from another game must look like
// one that was opened a moment ago. A new game goes into `games`, and the way below passes every pair.
test('from one game to another in the middle of a round: nothing of the old one is left', async () => {
  const { page, link } = await streamer('Streamer moves', 'poker');
  await page.click('#liveClose');
  const live = await obs(link);
  const open = async game => {
    await page.goto(`${server.url}/${game}/`);
    await page.click('#createBtn');
    await page.locator('#lobby').waitFor();
    return page.evaluate(() => state.code);
  };
  const games = {
    async poker() {
      const code = await pokerRoom(page, ['Ann', 'Ben', 'Cid']);
      await page.click('#startBtn');
      await page.waitForFunction(() => state.game?.hand);
      await calls(code);
      await server.room(code, room => { room.act(room.g.hand.toAct, 'raise', 40); });
    },
    async mafia() {
      await server.room(await open('mafia'), room => { for (const name of ['Ann', 'Ben', 'Cid']) room.join(name); room.start(room.hostId); room.beginVote(); room.vote(room.players[1].id, 'skip'); room.vote(room.players[2].id, room.players[1].id); });
    },
    async spy() {
      await server.room(await open('spy'), room => { for (const name of ['Ann', 'Ben', 'Cid']) room.join(name); room.start(room.hostId); const { order } = room.g; room.round.asker = order[0]; room.accuse(order[0], order[1]); room.voteAccusation(order[2], false); });
    },
    async kingdoms() {
      await page.goto(`${server.url}/kingdoms/`);
      const code = await kingdomsRoom(page, ['Ann', 'Ben', 'Cid']);
      await page.click('#startBtn');
      await page.waitForFunction(() => state.game);
      await deal(code, { assassin: 'Ann', thief: 'Ben', king: 'Cid', merchant: 'Streamer moves' });
      await server.room(code, room => { const { pid } = room.g.turn; room.g.players[pid].city = ['manor.0', 'temple.0']; room.gather(pid, 'gold'); });
    },
    async tycoon() {
      await server.room(await open('tycoon'), room => { for (const name of ['Ann', 'Ben', 'Cid']) room.join(name); room.start(room.hostId); const { pid } = room.g.turn; room.g.props[3] = { owner: pid, houses: 2, mortgaged: false }; room.rollDice = () => [2, 4]; room.roll(pid); });
    },
  };
  // every thing that can be seen, and where
  const things = p => p.evaluate(() => [...stage.querySelectorAll('*')].filter(e => !e.closest('.clock, #moment') && e.getClientRects().length && getComputedStyle(e).opacity !== '0').map(e => {
    const r = e.getBoundingClientRect(), [x, y, w, h] = [r.x, r.y, r.width, r.height].map(Math.round);
    return `${e.tagName} ${e.getAttribute('class') || e.id} ${e.children.length ? '' : e.textContent} ${x},${y} ${w}x${h}`;
  }).sort());
  const been = new Set();
  let from = null;
  for (const game of ['poker', 'mafia', 'spy', 'poker', 'spy', 'mafia', 'poker', 'kingdoms', 'poker', 'spy', 'kingdoms', 'mafia', 'kingdoms', 'spy', 'tycoon', 'spy', 'tycoon', 'poker', 'tycoon', 'mafia', 'tycoon', 'kingdoms', 'tycoon']) {
    const back = been.has(game);
    if (back) await page.goto(`${server.url}/${game}/`); // into the running game
    else await games[game]();
    been.add(game);
    await live.locator(`#stage[data-game="${game}"]:not([data-phase="lobby"])`).waitFor();
    const fresh = await obs(link);
    await fresh.locator(`#stage[data-game="${game}"]`).waitFor();
    let was, now;
    for (let i = 0; i < 20; i++) { // the streamer's page comes back a moment later, and letters load
      [was, now] = await Promise.all([things(fresh), things(live)]);
      if (was.length > 20 && was.join() === now.join()) break;
      await live.waitForTimeout(200);
    }
    assert.deepEqual(now, was, `${game} after ${from}`);
    if (back) assert.equal(await live.locator('#moment.on').count(), 0, 'nothing is announced again');
    await fresh.context().close();
    from = game;
  }
  assert.deepEqual([...page.errors, ...live.errors], []);
  await Promise.all([live.context().close(), page.context().close()]);
});

for (const game of ['mafia', 'spy', 'poker', 'tycoon', 'kingdoms']) {
  test(`Home and a new room in ${game}: what happens in the old one reaches neither the page nor the picture`, async () => {
    const [{ page, link }, friend] = await Promise.all([streamer(`Streamer ${game}`, game), guest(browser, server, `Friend ${game}`, 'desktop', { reducedMotion: 'reduce' })]);
    const live = await obs(link);
    await page.click('#liveClose');
    await page.locator('#createBtn').waitFor();
    await clearDialogs(page);
    await page.click('#createBtn');
    await page.locator('#lobby').waitFor();
    await clearDialogs(page);
    const old = await page.evaluate(() => state.code);
    await friend.goto(`${server.url}/${game}/?room=${old}&join=1`);
    await friend.locator('#lobby').waitFor();
    await live.waitForFunction(() => view && view.players.length === 2);

    await page.evaluate(() => $('#homeBtn').click());
    await page.locator('#createBtn').waitFor();
    await page.evaluate(() => send('create'));
    await page.waitForFunction(code => state.code !== code, old);
    await live.waitForFunction(() => view && view.players.length === 1);
    await friend.waitForFunction(() => !state.players[0].connected); // the old seat is empty
    await friend.evaluate(() => send('ready', { ready: true }));
    await friend.waitForFunction(() => state.players[1].ready);
    await page.evaluate(() => send('ready', { ready: true })); // an answer from the server: anything sent before it is here
    assert.equal(await page.evaluate(code => state.code !== code && !!state.me, old), true, 'the page stays in the new room');
    assert.equal(await live.evaluate(() => view.players.length), 1, 'so does the picture');
    await Promise.all([live, page, friend].map(p => p.context().close()));
  });
}

// the longest names, a full table and every vote on one player, in the sizes OBS is used with
const LONG = ['Александра Великая', 'WWWWWWWWWWWWWWWWWWWW', 'Mo', 'Maximilian the Third', 'Bo', 'Константин Невский', 'Eva', 'Christopher Robinson', 'Ян', 'Wilhelmina Winterbottom'.slice(0, 20), 'Li', 'Аполлинария Иванова'];
const face = seat => `/bots/${seat % 11 + 1}.svg`;
// the other tests make up what happened; here every event is as the game itself writes it
for (const lang of ['en', 'ru']) {
  test(`Kingdoms: every picture of whole games can be drawn, ${lang}`, async () => {
    const page = await obs(`${server.url}/live/?lang=${lang}#wrong`), told = new Set();
    await page.locator('#stage[data-phase="gone"]').waitFor();
    for (const [n, chars] of [[3], [8], [4, { 1: 'assassin', 5: 'bishop', 8: 'warlord' }], [7, { 1: 'assassin', 5: 'bishop', 8: 'warlord' }]]) {
      const { room, seen } = table(n, { uniqueCount: 29, startGold: 6, ...(chars && { chars }) });
      wholeGame(room, seen, seeded(n * 31));
      for (const { story } of seen) for (const e of story || []) told.add(e.key.split('.')[2]);
      const wrong = await page.evaluate(pictures => pictures.flatMap((now, i) => {
        try { take(now); } catch (e) { return [`${now.phase} ${i}: ${e.message}`]; }
        return /[{}]|undefined|NaN|\[object|(cit|char|live)\.\w/.test(stage.innerText) ? [`${now.phase} ${i}: ${stage.innerText}`] : [];
      }).slice(0, 3), JSON.parse(JSON.stringify(seen)));
      assert.deepEqual(wrong, [], `${n} players`);
    }
    for (const key of ['kill', 'skipKilled', 'heir', 'bewitch', 'rob', 'robbed', 'crown', 'swapHands', 'tithe', 'exchange', 'destroy', 'armory', 'build', 'complete']) assert.ok(told.has(key), `${key} was played`);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}

for (const [lang, motion] of [['en', 'no-preference'], ['ru', 'reduce']]) {
  test(`Tycoon: every picture of whole games can be drawn, ${lang}, ${motion}`, async () => {
    const page = await obs(`${server.url}/live/?lang=${lang}#wrong`, undefined, motion), told = new Set();
    await page.locator('#stage[data-phase="gone"]').waitFor();
    for (const [n, settings] of [[2, {}], [4, { turbo: true, freeParking: true }], [8, { freeParking: true, roundLimit: 12 }]]) {
      const { room, seen } = town.table(n, settings);
      town.wholeGame(room, seen, town.seeded(n * 31));
      for (const { story } of seen) for (const e of story || []) told.add(e.key.split('.')[2]);
      const wrong = await page.evaluate(pictures => {
        const found = [], show = next => { const was = view; view = next; draw(was); };
        const drawn = (i, what) => { if (/[{}]|undefined|NaN|\[object|(mono|live|site)\.\w/.test(stage.innerText)) found.push(`${view.phase} ${i} ${what}: ${stage.innerText}`); };
        pictures.forEach((now, i) => {
          try {
            const held = view && TycoonPicture.before(view, now); // with motion: first the way, then what came of it
            if (held) { show(held.view); drawn(i, 'on the way'); }
            show(now);
          } catch (e) { found.push(`${now.phase} ${i}: ${e.stack}`); }
          drawn(i, 'there');
        });
        return found.slice(0, 3);
      }, JSON.parse(JSON.stringify(seen)));
      assert.deepEqual(wrong, [], `${n} players`);
    }
    for (const key of ['bought', 'rent', 'tax', 'card', 'house', 'hotel', 'mortgaged', 'auctionWon', 'tradeDone', 'jailed', 'pot', 'bankrupt', 'triples']) assert.ok(told.has(key), `${key} was played`);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}

async function measure(page, next) { // draws this picture and says where things are
  return page.evaluate(async now => {
    view = { until: Date.now() + 200000, ...now };
    draw(null);
    await document.fonts.ready; // measured in the page's own letters, which load when a text first needs them
    refit();
    const box = e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, text: e.innerText }; };
    const beside = getComputedStyle(document.querySelector('aside')).display !== 'none', list = s => { const e = document.querySelector(s); return beside && e.offsetHeight ? box(e) : null; };
    return {
      plates: [...document.querySelectorAll('.plate')].map(box), size: Math.min(...[...document.querySelectorAll('.name')].map(e => parseFloat(getComputedStyle(e).fontSize))),
      texts: ['#title', '#sub'].map(s => { const e = document.querySelector(s); return { ...box(e), over: e.scrollWidth - e.clientWidth }; }), banner: box(document.querySelector('.banner')),
      beside: [list('#story'), list('#places')].filter(Boolean),
      spot: (e => (e.offsetHeight ? { wide: e.scrollWidth - e.clientWidth, high: e.scrollHeight - e.clientHeight } : null))(document.querySelector('#spot b')),
    };
  }, next);
}
function fits({ plates, texts, banner, beside, size }, width, height, count = 12) {
  assert.equal(plates.length, count);
  for (const p of plates) assert.ok(p.x >= 0 && p.r <= width && p.y >= banner.b && p.b <= height, `on the picture: ${JSON.stringify(p)}`);
  for (const a of plates) for (const b of plates) assert.ok(a === b || a.r <= b.x || b.r <= a.x || a.b <= b.y || b.b <= a.y, `${a.text} covers ${b.text}`);
  for (const text of texts) assert.ok(text.r <= banner.r && text.b <= banner.b && text.over <= 1, `${text.text} fits`);
  // letters of at least 18 pixels on a 1080p picture
  assert.ok(size >= Math.floor(height * 18 / 1080), `the smallest name is ${size}px`);
  // the camera's corner: a quarter of the width, 16:9
  for (const list of beside) assert.ok(list.b <= height - width / 4 * 9 / 16, 'the corner for the camera is free');
}
// Tycoon's board and purses: what lies over something else, outside of its place, cut off or too small
function looks([what, top]) {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize), found = [], seen = (s, root = document) => [...root.querySelectorAll(s)].filter(e => e.offsetHeight), box = e => e.getBoundingClientRect();
  const deep = (a, b) => Math.min(a.right - b.left, b.right - a.left, a.bottom - b.top, b.bottom - a.top) / rem, inside = (a, b) => Math.min(a.left - b.left, b.right - a.right, a.top - b.top, b.bottom - a.bottom) / rem > -.15;
  const name = e => `${what}: ${e.className || e.tagName} "${e.innerText.slice(0, 30)}"`;
  const apart = (all, about, much = .15) => { all.forEach((a, i) => { for (const b of all.slice(i + 1)) if (!a.contains(b) && deep(box(a), box(b)) > much) found.push(`${name(a)} and ${name(b)} cover each other ${about}`); }); };
  const [town] = seen('#town'), purses = seen('.purse'), all = [...purses, town], scale = box(town).width / town.offsetWidth;
  if (purses.length !== view.players.length) found.push(`${what}: ${purses.length} purses`);
  apart(all, '');
  for (const e of all) if (!inside(box(e), { left: 0, right: seen('aside').length ? innerWidth * .75 : innerWidth, top, bottom: innerHeight })) found.push(`${name(e)} is not on the picture`);
  for (const p of purses) {
    const parts = [...seen('.chip.face, .plate > img, .name, .count, .tag, .set', p)];
    apart(parts, `in the purse of ${p.querySelector('.name').textContent}`);
    for (const e of parts) if (!inside(box(e), box(p))) found.push(`${name(e)} sticks out of its purse`);
    // only a name without a space may end in dots, and there has to be room for some of it
    const who = p.querySelector('.name'), text = document.createRange();
    text.selectNodeContents(who);
    if (/\s/.test(who.textContent) ? text.getBoundingClientRect().right > box(who).right + .1 || who.scrollHeight > who.clientHeight + 1 : who.clientWidth < 9 * rem && who.scrollWidth > who.clientWidth) found.push(`${name(who)} is cut off at ${(who.clientWidth / rem).toFixed(1)}rem`);
  }
  for (const sq of seen('.sq')) {
    apart(seen('.drawing, b, .strip, .price', sq), `on ${name(sq)}`);
    for (const e of seen('*', sq)) if (!e.closest('svg') && !inside(box(e), box(sq))) found.push(`${name(e)} sticks out of its square`);
  }
  const walkers = seen('.walker');
  for (const e of walkers) if (!inside(box(e), box(town))) found.push(`${name(e)} is not on the board`);
  const near = new Map(); // up to four on a square stand beside each other
  for (const e of walkers) { const { at, queue } = view.players.find(p => String(p.seat) === e.dataset.seat), key = `${at} ${!queue}`; near.set(key, [...(near.get(key) || []), e]); }
  for (const some of near.values()) apart(some, 'on the same square', some.length > 4 ? 2 : .9);
  const [mid] = seen('.mid');
  apart([...mid.children].filter(e => e.offsetHeight), 'in the middle');
  for (const e of seen('.mid *')) {
    if (e.closest('svg') || e.closest('.die')) continue;
    if (!inside(box(e), box(mid))) found.push(`${name(e)} sticks out of the middle`);
    if (e.childElementCount === 0 && e.clientWidth && e.scrollWidth > e.clientWidth + 1 && !/^\S{20}/.test(e.textContent)) found.push(`${name(e)} is cut off`);
  }
  for (const e of seen('#stage *')) { // 16 pixels on a 1080p picture
    if (e.closest('svg, .clock, #moment') || ![...e.childNodes].some(x => x.nodeType === 3 && x.data.trim())) continue;
    const size = parseFloat(getComputedStyle(e).fontSize) / rem * (town.contains(e) ? scale : 1);
    if (size < 1.59) found.push(`${name(e)} is only ${size.toFixed(2)}rem`);
  }
  return found;
}
for (const [width, height] of [[1920, 1080], [1280, 720], [800, 600]]) {
  for (const lang of ['en', 'ru']) {
    const open = async () => {
      const page = await obs(`${server.url}/live/?lang=${lang}#wrong`, { width, height });
      await page.locator('#stage[data-phase="gone"]').waitFor();
      return page;
    };
    test(`a full table is readable at ${width}x${height}, ${lang}`, async () => {
      const page = await open();
      const base = {
        game: 'mafia', phase: 'vote', day: 3, family: false, seconds: 360, winner: null,
        players: LONG.map((name, seat) => ({ seat, name, alive: seat !== 4, online: true, streamer: seat === 0, avatar: face(seat), role: null })),
        story: Array.from({ length: 8 }, (_, i) => ({ day: 1 + (i >> 1), key: i % 2 ? 'log.votedOut' : 'log.morningKilled', params: { name: LONG[i], role: null } })),
        votes: LONG.map((_, from) => ({ from, to: from === 9 ? 1 : 9 })),
      };
      const club = { nominated: [1, 3, 8], silent: true, called: null, news: null, leave: null };
      const story = ['votedOut', 'killed', 'stay', 'killed', 'noVote.one', 'miss', 'removed.table', 'killed'].map((key, i) => ({ day: 1 + (i >> 1), key: `club.log.${key}`, params: { n: 2, name: LONG[1], who: key === 'stay' ? [{ n: 2, name: 'W' }, { n: 4, name: 'M' }] : [{ n: 2, name: LONG[1] }] } }));
      for (const change of [{}, { phase: 'speech', votes: undefined, speaker: 1, next: 3 },
        { phase: 'speech', votes: undefined, speaker: 1, next: 3, story, club: { ...club, step: 'speech' } },
        { story, club: { ...club, step: 'vote', called: 1, again: true } }, { story, club: { ...club, step: 'lift', leave: [1, 3, 8] } },
        { phase: 'speech', votes: undefined, story, club: { ...club, step: 'news', news: { kind: 'votedOut', who: [1] } } }]) fits(await measure(page, { ...base, ...change }), width, height);
      await picture(page, `live-full-${width}-${lang}`);
      assert.deepEqual(page.errors, []);
      await page.context().close();
    });
    test(`Find the spy: a full table is readable at ${width}x${height}, ${lang}`, async () => {
      const page = await open();
      const all = LOCATIONS.map(({ en, ru }) => ({ en, ru, played: false }));
      const base = {
        game: 'spy', seconds: 480, round: 10, rounds: 10, all: true, winners: null, places: all.slice(0, 30),
        players: LONG.map((name, seat) => ({ seat, name, online: seat !== 4, streamer: seat === 0, avatar: seat % 3 ? face(seat) : null, score: seat * 2 })), story: [],
      };
      const longest = l => LOCATIONS.reduce((a, b) => (b[l].length > a[l].length ? b : a)), place = longest(lang);
      const end = { spy: 1, en: place.en, ru: place.ru, winner: 'town', reason: 'spyMissed', guess: place, points: LONG.map((_, seat) => ({ seat, n: 1 })).filter(x => x.seat !== 1), roles: LONG.map((_, seat) => ({ seat, ...place.roles[seat % 6] })).filter(x => x.seat !== 1) };
      for (const change of [{ phase: 'talk', asker: 1, before: 3, away: null }, { phase: 'talk', asker: 1, before: null, away: 7 }, { phase: 'talk', asker: 4, before: null, away: null },
        { phase: 'accuse', accused: 1, by: 3, answers: [3, 4, 5, 6, 9].map(from => ({ from, yes: from % 2 === 1 })), places: all.slice(0, 60) },
        { phase: 'final', voted: [0, 2, 3, 5, 11] },
        { phase: 'reveal', until: null, end, votes: LONG.map((_, from) => ({ from, to: from === 1 ? 3 : 1 })) },
        { phase: 'ended', until: null, winners: [1, 3], story: Array.from({ length: 10 }, (_, i) => ({ round: i + 1, en: place.en, ru: place.ru, spy: 1, winner: i % 2 ? 'spy' : 'town', reason: 'caught' })) },
        { phase: 'ended', until: null, winners: [0, 1, 3, 5], story: [] }]) {
        const was = await measure(page, { ...base, ...change });
        fits(was, width, height);
        if (change.phase === 'reveal') assert.ok(was.spot.wide <= 1 && was.spot.high <= 1, 'the place fits on its card');
        await picture(page, `live-spy-${change.phase}-${width}-${lang}`);
      }
      assert.deepEqual(page.errors, []);
      await page.context().close();
    });
    test(`Poker: a table of 2 to 9 is readable at ${width}x${height}, ${lang}`, async () => {
      const page = await open();
      const all = ['As', 'Td', 'Qh', '9c', 'Kd', 'Th', '2s', 'Jc', '7d', '8h', '3c', '6s', '5d', '4h', 'Qc', 'Ts', 'Ah', '9d'], board = ['Tc', 'Qs', '4d', 'Kh', '5c'];
      const wrong = [];
      const best = { key: 'pk.h.twoPair', params: { a: 'Q', b: 'T' } }, short = { key: 'pk.h.straightFlush', params: { r: 'Q' } };
      for (let n = 2; n <= 9; n++) {
        const on = (players, change) => ({
          game: 'poker', n: 128, street: 'river', blinds: { sb: 50000, bb: 100000, ante: 10000 }, button: 1, board, pot: 0, pots: [], rabbit: null, until: null, seconds: 60, turn: null, winners: null, biggest: null,
          story: Array.from({ length: 12 }, (_, i) => ({ n: 116 + i, name: best, pots: [{ amount: 899000, winners: [i % n] }] })), ...change,
          players: LONG.slice(0, n).map((name, seat) => ({ seat, name, online: true, streamer: seat === 0, avatar: face(seat), stack: 899000, away: null, ...players(seat) })),
        });
        const hand = (seat, change) => ({ cards: null, folded: false, allIn: false, bet: 0, did: null, chance: null, name: null, net: null, won: 0, ...change });
        const bets = seat => ({ hand: hand(seat, { bet: seat % 2 ? 888000 : 88888, did: { a: 'raise', n: 888000 + seat } }) });
        const pots = [899000, 540000, 320000], winners = LONG.slice(0, n).map((_, seat) => seat);
        for (const next of [
          on(bets, { phase: 'betting', turn: 1, until: true, pot: 899000 }),
          on(seat => (seat % 3 === 2 ? { away: 'sitOut' } : { ...bets(seat), stack: 0 }), { phase: 'betting', street: 'preflop', board: [], turn: 0, button: 0 }),
          on(seat => ({ stack: 0, hand: hand(seat, { cards: all.slice(seat * 2, seat * 2 + 2), allIn: true, chance: seat ? .034 : 1 }) }), { phase: 'runout', street: 'turn', board: board.slice(0, 4), pots, pot: 1759000 }),
          on(seat => ({ hand: hand(seat, { cards: all.slice(seat * 2, seat * 2 + 2), name: seat % 2 ? short : best, net: seat ? -20000 : 879000, won: seat ? 0 : 899000 }) }), { phase: 'done', button: n - 1,
            end: { uncontested: false, pots: [{ amount: 899000, winners: [0] }, { amount: 540000, winners: [1] }], name: best, lit: ['Qh', 'Qs', 'Tc', 'Td'], labels: [{ key: 'pk.lbl.runnerRunner', seat: 1, other: 0, pct: 4 }] } }),
          on(seat => ({ hand: hand(seat, { folded: seat > 0, net: seat ? -20000 : 879000, won: seat ? 0 : 899000 }) }), { phase: 'done', street: 'flop', board: board.slice(0, 3), rabbit: { cards: board.slice(3), by: 1 },
            end: { uncontested: true, pots: [{ amount: 899000, winners: [0] }], name: null, lit: [], labels: [] } }),
          on(seat => ({ net: seat ? -899000 : 899000 * (n - 1) }), { phase: 'ended', n: undefined, board: undefined, winners, biggest: { amount: 899000, seat: 1, n: 128 } }),
          on(() => ({ stack: 0 }), { phase: 'break', n: undefined, board: undefined }),
        ]) {
          if (next.until) next.until = Date.now() + 47000; else delete next.until;
          const was = await measure(page, next), what = `${n} players, ${next.phase} ${next.street}`;
          await picture(page, `live-poker-full-${n}-${next.phase}-${next.street}-${width}-${lang}`);
          fits(was, width, height, n);
          assert.doesNotMatch(await page.evaluate(() => stage.innerText), /[{}]|undefined|NaN|pk\./, `${what}: every text is whole`);
          const things = await page.evaluate(() => {
            const seen = [...document.querySelectorAll('.plate, .piece, .tags, .dealer, .bet, .pot, .board, .note')].filter(e => e.offsetHeight);
            return seen.map(e => { // the cards of a player are turned a little, so their corners reach out of the box
              const r = e.getBoundingClientRect();
              return { what: e.className, seat: e.closest('.seat') && [...document.querySelectorAll('.seat')].indexOf(e.closest('.seat')), x: r.left, y: r.top, r: r.right, b: r.bottom, over: e.scrollWidth - e.clientWidth };
            });
          });
          for (const a of things) {
            const is = `${what}: ${a.what} of ${a.seat}`;
            if (a.x < 0 || a.r > width || a.y < was.banner.b - 1 || a.b > height) wrong.push(`${is} is not on the picture`);
            if (/note|pot/.test(a.what) && a.over > 1) wrong.push(`${is} is too narrow for its text`);
            for (const b of things.slice(things.indexOf(a) + 1)) {
              const deep = Math.min(a.r - b.x, b.r - a.x, a.b - b.y, b.b - a.y); // in pixels
              if (deep > height / 540 && (a.seat === null || a.seat !== b.seat)) wrong.push(`${is} and ${b.what} of ${b.seat} cover each other, ${Math.round(deep)}px`);
            }
          }
        }
      }
      assert.deepEqual(wrong, []);
      assert.deepEqual(page.errors, []);
      await page.context().close();
    });
    test(`Kingdoms: 3 to 8 cities are readable at ${width}x${height}, ${lang}`, async () => {
      const page = await open();
      const wrong = [], kinds = Object.keys(DISTRICTS).filter(kind => !DISTRICTS[kind].unbuildable), chars = ['witch', 'thief', 'magician', 'king', 'abbot', 'merchant', 'architect', 'diplomat', 'queen'];
      const long = { name: LONG[1], other: LONG[3], thief: LONG[3], from: LONG[3], king: LONG[3], char: 'merchant', card: 'observatory', mine: 'laboratory', theirs: 'observatory', gold: 12, cards: 2, n: 7 };
      const story = ['exchange', 'robbed', 'swapHands', 'armory', 'skipKilled', 'build', 'complete', 'destroy'].map(key => ({ round: 12, key: `cit.log.${key}`, params: long }));
      for (let n = 3; n <= 8; n++) {
        const each = n === 3 ? 2 : 1;
        // `built` districts of `plots`, other ones at every table, so that all of them are looked at
        const on = (phase, built, plots, change = {}, more = () => ({})) => ({
          game: 'kingdoms', phase, round: 12, last: phase !== 'ended', each, until: phase === 'ended' ? null : true, seconds: 120, winners: null, story,
          heroes: chars.map((char, i) => ({ char, rank: i + 1, who: i < n * each ? i % n : null, is: ['called', 'called', 'now', 'out'][i] || null, marks: [['killed'], ['bewitched'], ['robbed']][i - 5] || [] })), ...change,
          players: LONG.slice(0, n).map((name, seat) => ({
            seat, name, online: seat !== 2, left: seat === 4, streamer: seat === 0, avatar: seat % 3 ? face(seat) : null, gold: 28, hand: 14, crown: seat === 3, points: 58, first: seat === 1, complete: seat < 3,
            city: Array.from({ length: built }, (_, i) => kinds[(n * 11 + seat * built + i) % kinds.length]).map((kind, i) => ({ card: `${kind}.${i}`, color: DISTRICTS[kind].color, cost: DISTRICTS[kind].cost })), free: plots - built,
            chosen: each, heroes: chars.filter((_, i) => i < n * each && i % n === seat), ...more(seat),
          })),
        });
        const score = seat => ({ place: seat + 1, score: { districts: 38, colors: 3, complete: 4, extras: seat < 4 ? { imperialTreasury: 12, wishingWell: 5 } : {} } });
        for (const next of [
          on('select', 3, 7, { picker: 1 }, seat => ({ heroes: [], chosen: seat ? 1 : 0 })),
          on('turns', 5, 7, { turn: { seat: 1, char: 'merchant', step: 'draw', witch: true, only: false } }),
          on('turns', 8, 8, { turn: { seat: 2, char: 'architect', step: 'gather', witch: false, only: true } }),
          on('turns', 5, 5, { turn: { seat: 0, char: 'king', step: 'main', witch: false, only: false } }),
          on('ended', 14, 14, { winners: [1] }, score),
        ]) {
          if (next.until) next.until = Date.now() + 100000;
          const { banner, beside, texts } = await measure(page, next), what = `${n} players, ${next.phase} ${next.players[0].city.length}`;
          await picture(page, `live-kingdoms-full-${n}-${next.phase}-${next.players[0].city.length}-${width}-${lang}`);
          for (const text of texts) assert.ok(text.r <= banner.r && text.b <= banner.b && text.over <= 1, `${what}: ${text.text} fits`);
          for (const list of beside) assert.ok(list.b <= height - width / 4 * 9 / 16, `${what}: the corner for the camera is free`);
          assert.doesNotMatch(await page.evaluate(() => stage.innerText), /[{}]|undefined|NaN|(cit|char|live)\.\w/, `${what}: every text is whole`);
          wrong.push(...await page.evaluate(([what, top]) => {
            const seen = s => [...document.querySelectorAll(s)].filter(e => e.offsetHeight), box = e => e.getBoundingClientRect(), found = [], rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
            const deep = (a, b) => Math.min(a.right - b.left, b.right - a.left, a.bottom - b.top, b.bottom - a.top) / rem, inside = (a, b) => Math.min(a.left - b.left, b.right - a.right, a.top - b.top, b.bottom - a.bottom) / rem > -.15;
            const name = e => `${what}: ${e.className || e.tagName} "${e.innerText.slice(0, 30)}"`;
            const apart = (all, about) => { all.forEach((a, i) => { for (const b of all.slice(i + 1)) if (deep(box(a), box(b)) > .15) found.push(`${name(a)} and ${name(b)} cover each other ${about}`); }); };
            const mats = seen('.land');
            if (mats.length !== view.players.length) found.push(`${what}: ${mats.length} mats`);
            apart(mats, '');
            for (const m of mats) {
              if (!inside(box(m), { left: 0, right: innerWidth, top, bottom: innerHeight })) found.push(`${name(m)} is not on the picture`);
              const all = s => [...m.querySelectorAll(s)].filter(e => e.offsetHeight), parts = [...all('.plate > :not(.crown)'), ...all('.count'), ...all('.hero'), ...all('.place, .plot')];
              apart(parts, `on the mat of ${m.querySelector('.name').textContent}`);
              for (const e of parts) if (!inside(box(e), box(m))) found.push(`${name(e)} sticks out of its mat`);
              // the tags and the crown lie on the edge of the mat, and on nothing that can be read
              apart([...all('.tag'), ...all('.crown')], '');
              for (const tag of all('.tag, .crown')) for (const e of seen('.name, .face, .stat, .count, .place, .rank, .banner')) if (deep(box(tag), box(e)) > .15) found.push(`${name(tag)} covers ${name(e)}`);
              for (const e of all('.hero > b, .place b, .mark')) {
                const own = e.closest('.hero, .place'), size = parseFloat(getComputedStyle(e).fontSize) / rem;
                if (e.scrollWidth > e.clientWidth + 1 || !inside(box(e), box(own))) found.push(`${name(e)} is cut off`);
                if (size < 1.6) found.push(`${name(e)} is only ${size.toFixed(2)}rem`);
              }
              // only a name without a space may end in dots, and there has to be room for some of it
              const who = m.querySelector('.name'), text = document.createRange();
              text.selectNodeContents(who);
              if (/\s/.test(who.textContent) ? text.getBoundingClientRect().right > box(who).right + .1 || who.scrollHeight > who.clientHeight + 1 : who.clientWidth < 10 * rem && who.scrollWidth > who.clientWidth) found.push(`${name(who)} is cut off at ${(who.clientWidth / rem).toFixed(1)}rem`);
              for (const img of all('.place > img')) if (box(img).height < box(img.parentNode).height * .4) found.push(`${name(img.parentNode)} has hardly a picture`);
            }
            const panel = seen('#heroes')[0];
            if (panel) for (const e of panel.querySelectorAll('*')) if (!inside(box(e), box(panel)) || (e.tagName === 'LI' && e.scrollWidth > e.clientWidth + 1)) found.push(`${name(e)} sticks out of the list`);
            return found;
          }, [what, banner.b]));
        }
      }
      assert.deepEqual([...new Set(wrong)], []);
      // the longest news still fits its card
      await page.evaluate(e => { view.story = []; const was = { ...view, phase: 'turns' }; view.phase = 'turns'; view.story = [e]; KingdomsPicture.moments(was); }, story[0]);
      const card = await page.locator('.moment-card').boundingBox();
      assert.ok(card.y > 0 && card.y + card.height < height && card.x + card.width < width, 'the news fits');
      await picture(page, `live-kingdoms-news-${width}-${lang}`);
      assert.deepEqual(page.errors, []);
      await page.context().close();
    });
    test(`Tycoon: the board and 2 to 8 players are readable at ${width}x${height}, ${lang}`, async () => {
      const page = await open(), wrong = [];
      const longest = list => list.reduce((a, b) => (b[lang === 'ru' ? 'name' : 'en'].length > a[lang === 'ru' ? 'name' : 'en'].length ? b : a));
      const streets = SQUARES.map((sq, i) => ({ ...sq, i })).filter(sq => sq.price), far = longest(streets).i, story = [];
      const cards = await page.evaluate(() => Object.keys(DICT.en).filter(key => key.startsWith('mono.card.')).sort((a, b) => t(b).length - t(a).length).slice(0, 2).map(key => key.slice(10)));
      for (let n = 2; n <= 8; n++) {
        const at = change => { // the same table, with something else going on
          const { room, last } = town.table(n, { freeParking: true, roundLimit: 100, turnSeconds: 90 }, undefined, LONG);
          room.start(room.hostId);
          const { g } = room, ids = g.order = room.players.map(p => p.id);
          Object.assign(g, { turnIdx: 1, round: 88, pot: 12880, lastDice: { dice: [6, 6], speed: 'bus', pid: ids[1], at: 1 } });
          room.beginTurn(ids[1]);
          for (const { i, group } of streets) if (i !== far) g.props[i] = { owner: ids[n > 4 && i % 5 === 0 ? 3 : i === 5 ? 0 : 1], houses: group && i % 4 ? i % 6 : 0, mortgaged: i % 13 === 0 };
          ids.forEach((id, k) => Object.assign(g.players[id], { cash: 28888 - k, jailCards: k < 2 ? ['c.pass'] : [], pos: 0 }));
          g.log = ['rent', 'auctionWon', 'tradeDone', 'bankrupt', 'hotel', 'card', 'bought', 'rent'].map(key => ({ key: `mono.log.${key}`, params: { name: LONG[1], owner: LONG[3], to: LONG[3], amount: 28888, square: far, deck: 'chest', card: cards[0] } }));
          change(g, ids, room);
          room.touch();
          return last();
        };
        const on = (g, ids, i, stage) => { g.players[ids[1]].pos = i; Object.assign(g.turn, { stage, rolled: true, offer: i }); };
        const all = {
          start: at(() => {}),
          buy: at((g, ids) => { g.lastMove = null; on(g, ids, far, 'buy'); }),
          rent: at((g, ids) => { ids.forEach((id, k) => { g.players[id].pos = [1, 1, 16, 24, 24, 37, 37, 37][k]; }); on(g, ids, 1, 'end'); }),
          auction: at((g, ids) => { on(g, ids, far, 'end'); g.auction = { square: far, bid: 28888, bidder: ids[1], min: 10, endsAt: Date.now() + 9000 }; }),
          debt: at((g, ids) => { g.debts = [{ pid: ids[1], to: ids[n > 3 ? 3 : 0], amount: 28888, endsAt: Date.now() + 90000 }]; }),
          deal: at((g, ids) => { const half = streets.map(x => x.i).filter(i => i !== far); g.trades = [{ id: 'x', from: ids[1], to: ids[n > 3 ? 3 : 0], give: { props: half.slice(0, 13), cash: 28888, cards: 1 }, take: { props: half.slice(13, 16), cash: 28888, cards: 1 }, endsAt: Date.now() + 30000 }]; }),
          card: at((g, ids) => { on(g, ids, 2, 'end'); g.lastCard = { deck: 'chest', id: cards[0], pid: ids[1] }; }),
          card2: at((g, ids) => { on(g, ids, 7, 'end'); g.lastCard = { deck: 'chance', id: cards[1], pid: ids[1] }; }),
          queue: at((g, ids) => { for (const id of ids) Object.assign(g.players[id], { inJail: true, pos: 10, jailTurns: 1 }); }),
          passing: at((g, ids) => { ids.forEach((id, k) => Object.assign(g.players[id], { inJail: k % 2 === 1, pos: 10, jailTurns: 1 })); on(g, ids, 10, 'end'); }),
          ended: at((g, ids, room) => {
            g.worth = Array.from({ length: 88 }, (_, i) => ({ round: i + 1, w: Object.fromEntries(ids.map((id, k) => [id, 1500 + i * 300 * (k + 1)])) }));
            Object.assign(g.highlights, { rent: { from: ids[1], to: ids[0], amount: 28888, square: far }, deal: { from: ids[1], to: ids[0], value: 28888 } });
            for (const id of ids.slice(2)) Object.assign(g.players[id], { bankrupt: true, bankruptAt: 80 });
            room.endGame(ids[1]);
          }),
        };
        for (const [name, next] of Object.entries(all)) {
          if (n > 2 && n < 8 && !['start', 'rent', 'queue', 'ended'].includes(name)) continue; // the others look the same for every number of players
          const what = `${n} players, ${name}`;
          if (name !== 'ended') assert.equal(next.phase, { start: 'roll', rent: 'end', card: 'end', card2: 'end', queue: 'roll', passing: 'end' }[name] || name, what);
          const { banner, beside, texts } = await measure(page, JSON.parse(JSON.stringify({ ...next, until: next.until && Date.now() + 80000 })));
          await picture(page, `live-tycoon-full-${n}-${name}-${width}-${lang}`);
          for (const text of texts) assert.ok(text.r <= banner.r && text.b <= banner.b && text.over <= 1, `${what}: ${text.text} fits`);
          for (const list of beside) assert.ok(list.b <= height - width / 4 * 9 / 16, `${what}: the corner for the camera is free`);
          assert.doesNotMatch(await page.evaluate(() => stage.innerText), /[{}]|undefined|NaN|(mono|live|site)\.\w/, `${what}: every text is whole`);
          wrong.push(...await page.evaluate(looks, [what, banner.b]));
        }
        if (n === 8) story.push(...all.rent.story);
      }
      assert.deepEqual([...new Set(wrong)].slice(0, 40), []);
      // the longest news still fits its card
      await page.evaluate(() => { const was = JSON.parse(JSON.stringify(view)); for (const sq of was.board) sq.houses = 0; view.phase = 'end'; TycoonPicture.moments(was); });
      const card = await page.locator('.moment-card').boundingBox();
      assert.ok(card.y > 0 && card.y + card.height < height && card.x + card.width < width, 'the news fits');
      await picture(page, `live-tycoon-news-${width}-${lang}`);
      assert.deepEqual(page.errors, []);
      await page.context().close();
    });
  }
}
