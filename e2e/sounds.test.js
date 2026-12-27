'use strict';

// The games' sounds (public/sounds.js): the volume in the settings menu, whose moves are heard, and in
// Chromium the sound itself, measured on its way to the speakers. The other two browsers may have no
// sound device here.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

const SOUND = (process.argv[3] || 'chromium') === 'chromium'; // node-suite.js says which browser it is
process.env.TEST_SOFTWARE_WEBGL = '1'; // flat tables: nothing here needs the 3D
let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

// what goes to the speakers also goes to a meter, and every note's start is written down
const meter = () => {
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode) {
      window.meterNode = this.context.createAnalyser();
      meterNode.fftSize = 32768; // the last 0.7 s
      connect.call(this, meterNode);
    }
    return connect.call(this, to, ...rest);
  };
};
const loudest = page => page.evaluate(() => { const d = new Float32Array(32768); meterNode.getFloatTimeDomainData(d); return d.reduce((m, v) => Math.max(m, Math.abs(v)), 0); });

async function withBots(game, name, size = 'desktop') {
  const page = await guest(browser, server, name, size, { reducedMotion: 'reduce' });
  await page.context().addInitScript(meter);
  await page.context().addInitScript(() => localStorage.setItem('pk.age18', '1'));
  await page.goto(`${server.url}/${game}/`);
  await page.locator('#botsBtn').waitFor();
  await clearDialogs(page);
  await page.click('#botsBtn');
  await page.locator('#game').waitFor();
  return page;
}
// from here on the page only notes what it would play
const listen = page => page.evaluate(() => { window.played = []; Sounds.play = (id, { quiet = false } = {}) => played.push(quiet ? `${id} quietly` : id); });
const close = async page => { assert.deepEqual(page.errors, [], 'script errors on the page'); await page.context().close(); };

test('the volume is in the settings menu, and every game and visit keeps it', async () => {
  for (const [size, width] of [['desktop', 1280], ['phone', 320]]) {
    const page = await guest(browser, server, `volume${size}`, size, { reducedMotion: 'reduce', viewport: { width, height: 700 } });
    const state = () => page.evaluate(() => [Sounds.on, Sounds.volume, $('#volume').value, $('#alertsBtn').getAttribute('aria-pressed')]);
    await page.goto(`${server.url}/tycoon/`);
    await page.locator('#createBtn').waitFor();
    await clearDialogs(page);
    assert.deepEqual(await state(), [true, 70, '70', 'true']);
    await page.click('#settingsBtn');
    const box = await page.locator('#settingsMenu').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width, 'the menu fits');
    const bar = await page.locator('#volume').boundingBox();
    assert.ok(bar.width > 100, `room to move the slider: ${bar.width}`);
    await page.locator('#volume').fill('30');
    assert.deepEqual(await state(), [true, 30, '30', 'true']);
    await page.click('#alertsBtn');
    assert.deepEqual(await state(), [false, 30, '0', 'false'], 'switched off');

    await page.goto(`${server.url}/spy/`);
    await page.locator('#createBtn').waitFor();
    assert.deepEqual(await state(), [false, 30, '0', 'false'], 'off in the next game too');
    await page.click('#settingsBtn');
    await page.click('#alertsBtn');
    assert.deepEqual(await state(), [true, 30, '30', 'true'], 'as loud as before');
    await page.locator('#volume').fill('0');
    await page.click('#alertsBtn');
    assert.deepEqual(await state(), [true, 70, '70', 'true'], 'from silence the button leads back to the usual volume');
    await close(page);
  }
});

test('my own moves are heard, the others only a little', async () => {
  const [poker, kingdoms, tycoon] = await Promise.all([withBots('poker', 'EarA'), withBots('kingdoms', 'EarB'), withBots('tycoon', 'EarC')]);
  await Promise.all([poker, kingdoms, tycoon].map(listen));

  assert.deepEqual(await poker.evaluate(() => {
    const other = G().seats?.find?.(x => x && x !== myId()) || 'someone';
    const hand = actions => ({ ...state, game: { ...state.game, hand: { n: 1, actions } } });
    const after = (pid, a) => { played.length = 0; fxOnState(hand([]), hand([{ pid, a }])); return played.join() || '-'; };
    const moves = ['check', 'fold', 'call', 'bet', 'raise', 'allin'];
    return [moves.map(a => after(myId(), a)), moves.map(a => after(other, a))];
  }), [
    ['poker.check', 'poker.fold', 'poker.chips', 'poker.chips', 'poker.chips', 'poker.chips'],
    ['-', '-', '-', 'poker.chips quietly', 'poker.chips quietly', 'poker.chips quietly'],
  ]);

  assert.deepEqual(await kingdoms.evaluate(() => {
    const me = state.me.id, other = state.game.order.find(p => p !== me);
    const after = change => { const next = structuredClone(state); change(next.game.players); played.length = 0; fxOnState(state, next); return played.join() || '-'; };
    return [after(p => p[me].city.push('new')), after(p => p[other].city.push('new')), after(p => { p[me].gold += 2; }), after(p => { p[me].gold -= 1; }), after(p => { p[other].gold += 2; })];
  }), ['cit.build', 'cit.build quietly', 'cit.coin', '-', '-']);

  assert.deepEqual(await tycoon.evaluate(() => {
    const me = state.me.id, other = state.game.order.find(p => p !== me);
    let at = 1e15;
    const after = change => { const next = structuredClone(state); change(next.game); played.length = 0; fxOnState(state, next); return played.join() || '-'; };
    const roll = pid => g => { g.lastDice = { pid, dice: [2, 3], at: ++at }; };
    after(roll(other)); // the first one a page sees isn't played
    const square = Object.keys(state.game.props)[0] ?? 1;
    const house = owner => g => { g.props[square] = { ...(g.props[square] || {}), owner, houses: 1 }; };
    return [after(roll(me)), after(roll(other)), after(house(me)), after(house(other)), after(g => { g.players[me].cash += 5; }), after(g => { g.players[other].cash -= 5; })];
  }), ['mono.dice', 'mono.dice quietly', 'mono.build', 'mono.build quietly', 'mono.coin', '-']);
  await Promise.all([poker, kingdoms, tycoon].map(close));
});

test('every sound is heard, softly, and the switch silences them all', { skip: !SOUND }, async () => {
  await Promise.all(['mafia', 'tycoon', 'spy', 'kingdoms', 'poker'].map(async game => {
    const page = await withBots(game, `Hear ${game}`);
    // the game's own sounds must not mix in
    await page.evaluate(() => { window.playIt = Sounds.play; Sounds.play = () => {}; });
    await page.mouse.click(2, 2);
    const ids = await page.evaluate(() => Object.keys(Sounds.list).filter(id => !id.includes('.') || id.startsWith(`${Site.game}.`)));
    assert.ok(ids.length >= 3, game);
    await page.waitForFunction(() => audioCtx?.state === 'running');
    await page.waitForTimeout(1500); // the recordings, and what already rang
    for (const id of ids) {
      await page.evaluate(x => playIt(x), id);
      await page.waitForTimeout(450);
      const peak = await loudest(page);
      assert.ok(peak > 0.01 && peak < 0.3, `${id}: ${peak}`);
      await page.waitForTimeout(1000); // it ends, and leaves the meter
    }
    await page.evaluate(() => Sounds.setOn(false));
    await page.waitForTimeout(1500);
    await page.evaluate(x => playIt(x), ids[0]);
    await page.waitForTimeout(400);
    assert.equal(await loudest(page), 0, `${game} switched off`);
    await close(page);
  }));
});

test('sounds of one moment follow each other, "your turn" comes last, and speech pushes them back', { skip: !SOUND }, async () => {
  const page = await withBots('poker', 'Order');
  await page.evaluate(() => { window.playIt = Sounds.play; Sounds.play = () => {}; });
  await page.mouse.click(2, 2);
  await page.waitForFunction(() => audioCtx?.state === 'running');
  await page.waitForTimeout(1500);
  const starts = await page.evaluate(async () => {
    const list = [], begin = audioCtx.currentTime;
    const { start } = OscillatorNode.prototype, tape = AudioBufferSourceNode.prototype.start;
    OscillatorNode.prototype.start = function (at) { list.push(['note', at - begin]); return start.call(this, at); };
    AudioBufferSourceNode.prototype.start = function (at, ...rest) { if (this.buffer.duration !== 0.5) list.push(['tape', at - begin]); return tape.call(this, at, ...rest); };
    playIt('turn'); // asked for first
    playIt('poker.card'); playIt('poker.card'); playIt('poker.card'); // the flop
    playIt('poker.fold');
    await new Promise(r => setTimeout(r, 400));
    OscillatorNode.prototype.start = start; AudioBufferSourceNode.prototype.start = tape;
    return { tapes: list.filter(x => x[0] === 'tape').map(x => x[1]), turn: Math.min(...list.filter(x => x[0] === 'note').map(x => x[1])) };
  });
  assert.equal(starts.tapes.length, 2, 'three cards at once are one sound');
  assert.ok(starts.tapes[1] - starts.tapes[0] >= 0.24, `the fold waits: ${starts.tapes}`);
  assert.ok(starts.turn - starts.tapes[1] >= 0.24, `the turn comes last: ${starts.turn}`);

  const peak = async () => { await page.waitForTimeout(1800); await page.evaluate(() => playIt('turn')); await page.waitForTimeout(500); return loudest(page); };
  const usual = await peak();
  await page.evaluate(() => Sounds.duck(true));
  const under = await peak();
  assert.ok(under > usual * 0.2 && under < usual * 0.5, `${under} of ${usual} while someone talks`);
  await page.evaluate(() => Sounds.duck(false));
  assert.ok(await peak() > usual * 0.7, 'and back');
  await close(page);
});
