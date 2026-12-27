'use strict';

// Streamer mode in every game: the game window never tells what only the player may know, nor the
// room's code, and the player makes their secret moves in the secret window, also after a reload.
// PICTURES=<folder> also keeps pictures.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, clearDialogs, guest } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

const picture = (page, name) => process.env.PICTURES && page.screenshot({ path: path.join(process.env.PICTURES, `${name}.png`) });

// Runs in the page before its own scripts. shows(code): where a room code can be seen or read off a
// link; same(a, b): the game window, drawn from two different secrets the server could have sent;
// openly(a, b): the same without streamer mode, to see that the comparison notices a secret.
const inPage = () => {
  localStorage.setItem('pk.age18', '1');
  window.shows = code => [
    document.body.innerText.includes(code) && 'text',
    location.href.includes(code) && 'address',
    [...document.querySelectorAll('[href], [src], [title], [alt]')].some(e => ['href', 'src', 'title', 'alt'].some(a => (e.getAttribute(a) || '').includes(code))) && 'a link or picture',
    [...document.querySelectorAll('input')].some(i => i.value.includes(code) && getComputedStyle(i).webkitTextSecurity !== 'disc') && 'a field',
  ].filter(Boolean).join(', ');
  window.same = (a, b) => {
    const real = full;
    const [x, y] = [a, b].map(change => {
      full = structuredClone(real);
      change(full);
      state = seen(full);
      for (let i = 0; i < 2; i++) render();
      return ['.topbar', '#game', '.overlay:not(.hidden)'].flatMap(s => [...document.querySelectorAll(s)]).map(e => e.outerHTML).join('').replace(/\s+/g, ' ');
    });
    full = real;
    state = seen(full);
    render();
    if (x === y) return 'the same';
    const at = [...x].findIndex((c, i) => c !== y[i]);
    return `${x.slice(Math.max(0, at - 80), at + 80)} | ${y.slice(Math.max(0, at - 80), at + 80)}`;
  };
  window.openly = (a, b) => {
    const press = () => document.querySelector('#streamerBtn').click(); // the real switch also covers what was drawn openly
    press();
    const seenThen = same(a, b);
    press();
    return seenThen;
  };
};

// A streamer in a running game with bots: `seats` players in all
async function stream(game, seats, { settings, size = 'desktop', ...options } = {}) {
  const page = await guest(browser, server, `Streamer ${game}`, size, { reducedMotion: 'reduce', ...options });
  await page.context().addInitScript(inPage);
  await page.goto(`${server.url}/${game}/`);
  await page.locator('#createBtn').waitFor();
  await clearDialogs(page);
  await page.click('#settingsBtn');
  await page.click('#streamerBtn');
  await picture(page, `${game}-menu`);
  await page.click('#settingsBtn');
  await page.click('#createBtn');
  await page.locator('#lobby').waitFor();
  await clearDialogs(page);
  const code = await page.evaluate(() => state.code);
  assert.equal(await page.evaluate(c => shows(c), code), '', 'no room code in the lobby');
  await picture(page, `${game}-lobby`);
  for (let n = 2; n <= seats; n++) {
    await page.click('#addBot');
    await page.waitForFunction(count => state.players.length === count, n);
  }
  if (settings) await page.evaluate(s => send('settings', s), settings);
  await page.click('#startBtn');
  await page.locator('#game').waitFor();
  return { page, code };
}
async function openSecret(page, button) {
  const [secret] = await Promise.all([page.waitForEvent('popup', { timeout: 10000 }), page.click(button)]);
  secret.errors = [];
  secret.on('pageerror', e => secret.errors.push(e.message));
  await secret.locator('body:not(.lost)').waitFor();
  return secret;
}
// The page is loaded again: the window it opened finds it, and works
async function reload(page, secret) {
  await page.reload();
  await page.waitForFunction(() => window.state !== null && typeof state === 'object' && state && state.me);
  await secret.locator('body:not(.lost)').waitFor();
  await secret.locator('[data-part]').first().waitFor();
}
async function done(page, secret) {
  assert.deepEqual([...page.errors, ...secret.errors], [], 'script errors');
  await page.context().close();
}

test('spy: the card, the crossed out places and the final vote are only in the secret window', async () => {
  const { page, code } = await stream('spy', 4);
  const secret = await openSecret(page, '#spyCard');
  const card = await page.evaluate(() => ({ ...full.game.card, place: full.game.card.spy ? t('spy.youAreSpy') : locName(full.game.card.location) }));
  await secret.locator('[data-part="card"]').getByText(card.place, { exact: true }).waitFor();
  const hands = () => page.evaluate(() => same(s => { s.game.card = { spy: true }; }, s => { s.game.card = { location: s.game.deck[1], role: 2 }; }));
  assert.equal(await hands(), 'the same');
  // holding the card, which shows it without streamer mode
  await page.hover('#spyCard');
  await page.mouse.down();
  assert.equal(await hands(), 'the same');
  await page.mouse.up();

  const place = await page.evaluate(() => state.game.deck[3]);
  await secret.click(`[data-loc="${place}"]`);
  await secret.locator(`[data-loc="${place}"].out`).waitFor();
  assert.equal(await page.locator('#locGrid .out').count(), 0, 'what I cross out stays with me');
  await picture(page, 'spy-game');
  await picture(secret, 'spy-secret');

  await reload(page, secret);
  await secret.locator(`[data-loc="${place}"].out`).click();
  await secret.locator(`[data-loc="${place}"]:not(.out)`).waitFor();
  assert.equal(await page.evaluate(c => shows(c), code), '', 'no room code in the game');

  // the time is up: the vote is secret until it is counted (the bots vote after a pause)
  await server.room(code, room => { if (room.g.round.stage !== 'final') room.startFinal(); });
  await secret.locator('[data-part="vote"]').waitFor();
  assert.equal(await page.locator('#stageActs [data-final], #spySeats .pick').count(), 0);
  const [a, b] = await page.evaluate(() => state.players.map(p => p.id).filter(id => id !== state.me.id));
  const votes = how => page.evaluate(([f, x, y]) => window[f](s => { s.game.round.final.mine = x; }, s => { s.game.round.final.mine = y; }), [how, a, b]);
  assert.equal(await votes('same'), 'the same');
  assert.notEqual(await votes('openly'), 'the same');
  await picture(page, 'spy-game-final');
  await picture(secret, 'spy-secret-final');
  await secret.click(`[data-final="${a}"]`);
  await page.waitForFunction(id => state.game.round.stage !== 'final' || full.game.round.final.mine === id, a);
  await done(page, secret);
});

test('spy: the spy names the place in the secret window', async () => {
  const { page, code } = await stream('spy', 3, { settings: { rounds: 1 } });
  await server.room(code, room => {
    const r = room.g.round, me = room.players.find(p => !p.bot).id;
    if (r.spy !== me) { r.roles[r.spy] = 0; delete r.roles[me]; r.spy = me; }
    room.touch();
  });
  await page.waitForFunction(() => full.game.card.spy);
  const secret = await openSecret(page, '#spyCard');
  assert.equal(await page.locator('#nameBtn').isVisible(), false, 'the button of the game window would say so');
  const place = await server.room(code, room => room.g.round.location);
  await secret.click('[data-name="1"]');
  await secret.click(`[data-guess="${place}"]`);
  await picture(secret, 'spy-secret-name');
  await secret.click(`[data-sure="${place}"]`);
  await page.locator('#game[data-stage="reveal"]').waitFor();
  assert.equal(await page.evaluate(() => state.game.round.result.reason), 'guessed');
  await done(page, secret);
});

test('poker: my cards, their name and my early choices are only in the secret window', async () => {
  const { page, code } = await stream('poker', 2);
  await page.waitForFunction(() => full.game.hand && full.game.hand.hole[state.me.id]);
  const hands = (how = 'same') => page.evaluate(f => window[f](s => { s.game.hand.hole[s.me.id] = ['As', 'Ah']; }, s => { s.game.hand.hole[s.me.id] = ['7c', '2d']; }), how);
  assert.equal(await hands(), 'the same');
  assert.notEqual(await hands('openly'), 'the same');
  // a hand I'm in, before my turn
  await page.waitForFunction(() => { if (myTurn()) doAct(H().options.canCheck ? 'check' : 'call'); return canPre(); }, null, { polling: 200 });
  await page.click('#settingsBtn');
  const secret = await openSecret(page, '#streamerOpen');
  const mine = await page.evaluate(() => full.game.hand.hole[state.me.id]);
  for (const c of mine) await secret.locator(`[data-part="hand"] [data-card="${c}"]`).waitFor();
  assert.equal(await page.locator(mine.map(c => `:is(#pkSeats, #pkDock) [data-card="${c}"]`).join()).count(), 0);
  await picture(page, 'poker-game');
  await picture(secret, 'poker-secret');
  // the four-color deck, a player's own choice, has the same colors in both windows
  const diamonds = p => p.evaluate(() => getComputedStyle(document.body).getPropertyValue('--s-d').trim());
  const blue = await diamonds(page);
  assert.equal(await diamonds(secret), blue);
  await page.evaluate(() => { prefs.fourColor = false; render(); });
  assert.notEqual(await diamonds(page), blue);
  assert.equal(await diamonds(secret), await diamonds(page));
  await reload(page, secret);

  // play on: check or call from the game window until an early choice can be made, then make it.
  // It can be gone again before the press, when a bot was quick and it's my turn.
  const early = secret.locator('[data-pre="callany"]');
  let chosen = false;
  for (let i = 0; i < 60 && !chosen; i++) {
    await page.evaluate(() => { if (myTurn()) doAct(H().options.canCheck ? 'check' : 'call'); });
    if (await early.count()) chosen = await early.click({ timeout: 1000 }).then(() => secret.locator('[data-pre="callany"].on').waitFor({ timeout: 1000 })).then(() => true, () => false);
    else await page.waitForTimeout(250);
  }
  assert.ok(chosen, 'an early choice was made in the secret window');
  assert.equal(await page.locator('[data-pre]').count(), 0, 'the game window has no early choices');
  assert.equal(await hands(), 'the same');

  // the hand is over: my cards turn over in the game window only when I show them
  await page.waitForFunction(() => { if (myTurn()) doAct('fold'); const b = document.querySelector('#askYes'); if (b && b.getClientRects().length) b.click(); return H().stage === 'done'; }, null, { polling: 200, timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('[data-x="show"]') || H().shown[state.me.id], null, { timeout: 20000 });
  const last = await page.evaluate(() => ({ n: H().n, hole: full.game.hand.hole[state.me.id], shown: !!H().shown[state.me.id] }));
  if (!last.shown) {
    assert.equal(await page.locator('.pk-seat.me .pk-hole .up').count(), 0);
    await page.click('[data-x="show"]');
  }
  for (const c of last.hole) await page.locator(`.pk-seat.me .pk-hole .up[data-card="${c}"]`).waitFor({ timeout: 5000 });
  assert.equal(await page.evaluate(c => shows(c), code), '', 'no room code in the game');
  await done(page, secret);
});

test('kingdoms: the character, the hand and the drawn cards are only in the secret window', async () => {
  const { page, code } = await stream('kingdoms', 4, { settings: { turnSeconds: 0, pickSeconds: 0 } });
  await page.waitForFunction(() => full.game.sel && full.game.sel.options, null, { timeout: 60000 });
  // characters whose turn has come are known to everyone, so I can't be one of those in secret
  const compare = (how = 'same') => page.evaluate(f => window[f](s => {
    const g = s.game, secret = g.chars.filter(c => !g.revealed.includes(c));
    g.me.hand = g.me.hand.map((_, i) => `manor.${i}`);
    if (g.sel.options) g.sel.options = g.chars.slice(0, 3);
    if (!g.revealed.some(c => g.me.chars.includes(c))) g.me.chars = g.players[s.me.id].chars = secret.slice(0, 1);
    if (g.turn && g.turn.drawn) g.turn.drawn = ['manor.8', 'manor.9'];
  }, s => {
    const g = s.game, secret = g.chars.filter(c => !g.revealed.includes(c));
    g.me.hand = g.me.hand.map((_, i) => `temple.${i}`);
    if (g.sel.options) g.sel.options = g.chars.slice(-2);
    if (!g.revealed.some(c => g.me.chars.includes(c))) g.me.chars = g.players[s.me.id].chars = secret.slice(-1);
    if (g.turn && g.turn.drawn) g.turn.drawn = ['temple.8', 'temple.9'];
  }), how);
  assert.equal(await page.locator('#pickModal:not(.hidden)').count(), 0);
  assert.equal(await compare(), 'the same');
  const secret = await openSecret(page, '#actionPanel [data-secret-open]');
  await picture(page, 'kingdoms-game-pick');
  await picture(secret, 'kingdoms-secret-pick');
  const pick = async () => {
    const mine = await page.evaluate(() => full.game.sel.options.find(c => c !== 'witch')); // the Witch doesn't build in her own turn
    await secret.click(`[data-pick="${mine}"]`);
    await secret.locator('[data-part="chars"]').waitFor();
  };
  await pick();
  await reload(page, secret);
  await secret.locator('[data-part="chars"]').waitFor();
  assert.equal(await compare(), 'the same');
  assert.notEqual(await compare('openly'), 'the same');

  // my turn, in a round where no one kills or bewitches me: draw two cards, keep one, build
  const myTurnNow = stage => page.waitForFunction(s => myTurn() && G().turn.stage === s, stage, { timeout: 60000 });
  for (let now; now !== 'mine';) {
    now = await (await page.waitForFunction(() => (full.game.sel && full.game.sel.options ? 'pick' : myTurn() && G().turn.stage === 'gather' && (G().turn.bewitchedOnly ? 'bewitched' : 'mine')), null, { timeout: 60000 })).jsonValue();
    if (now === 'pick') await pick();
    if (now === 'bewitched') { await page.click('[data-act="gold"]'); await page.waitForFunction(() => !myTurn()); }
  }
  await page.click('[data-act="cards"]');
  await myTurnNow('draw');
  assert.equal(await page.locator('[data-keep]').count(), 0);
  assert.equal(await compare(), 'the same');
  await secret.locator('[data-keep]').first().waitFor();
  await picture(page, 'kingdoms-game-draw');
  await picture(secret, 'kingdoms-secret-draw');
  const held = await page.evaluate(() => full.game.me.hand.length);
  await secret.locator('[data-keep]').first().click();
  await myTurnNow('main');
  await page.waitForFunction(n => full.game.me.hand.length > n, held);
  await server.room(code, room => {
    const g = room.g, me = g.players[g.turn.pid];
    me.gold = 9;
    me.hand.push(g.deck.splice(g.deck.findIndex(c => c.startsWith('tavern.')), 1)[0] || 'tavern.77');
    room.touch();
  });
  await page.waitForFunction(() => full.game.players[state.me.id].gold === 9);
  const card = await page.evaluate(() => full.game.me.hand.find(c => !full.game.me.buildProblems[c]));
  await picture(page, 'kingdoms-game-main');
  await secret.click(`[data-part="hand"] [data-hand="${card}"]`);
  await secret.locator('[data-build="gold"]').waitFor();
  await picture(secret, 'kingdoms-secret-build');
  const limit = await page.evaluate(() => G().turn.limit);
  assert.ok(limit > 0);
  await secret.click('[data-build="gold"]');
  await page.locator(`#myBoard .city-row [data-card="${card}"]`).waitFor();
  assert.equal(await compare(), 'the same');

  // a choice from my hand that starts with a button of the game window
  await server.room(code, room => { const me = room.g.players[room.g.turn.pid]; me.city.push('laboratory.77'); room.touch(); });
  await page.click('[data-act="use:laboratory"]');
  assert.equal(await page.locator('#chooser:not(.hidden)').count(), 0);
  const count = await page.evaluate(() => full.game.me.hand.length);
  await secret.locator('[data-part="ask"] [data-ask="0"]').click();
  await page.waitForFunction(n => full.game.me.hand.length === n - 1, count);
  assert.equal(await page.evaluate(c => shows(c), code), '', 'no room code in the game');
  await done(page, secret);
});

test('tycoon: only the room code is secret', async () => {
  const { page, code } = await stream('tycoon', 2);
  assert.equal(await page.evaluate(c => shows(c), code), '', 'no room code in the game');
  await page.click('#settingsBtn');
  assert.equal(await page.locator('#streamerOpen').isVisible(), false, 'there is nothing for a secret window');
  await page.click('#streamerBtn');
  assert.match(await page.evaluate(c => shows(c), code), /text, address/, 'switched off, the code is back');
  await page.context().close();
});

test('mafia: the secret window works after the page was loaded again, and forgets the role with the room', async () => {
  const { page, code } = await stream('mafia', 4);
  await page.waitForFunction(() => state.phase === 'night');
  const role = await page.evaluate(() => t(`role.${state.me.role}`));
  const secret = await openSecret(page, '#secretNightBtn');
  await secret.locator('#sRole').getByText(role, { exact: true }).first().waitFor();
  await page.reload();
  await page.locator('#game').waitFor();
  await secret.locator('#sRole').getByText(role, { exact: true }).first().waitFor();
  assert.equal(await page.evaluate(c => shows(c), code), '', 'no room code in the game');
  const home = page.waitForResponse(r => r.url().endsWith('/api/active')); // WebKit calls it a script error if the next page cuts it off
  await page.evaluate(() => { send('leave').then(leftRoom); });
  await secret.locator('#secretRoot.idle').waitFor();
  assert.equal((await secret.locator('body').innerText()).includes(role), false);
  await (await home).finished();
  await page.goto(`${server.url}/terms/`);
  await secret.locator('body.lost').waitFor();
  await done(page, secret);
});

test('competitive mafia: the game window is the same for the Don and for a citizen, and the night is played in the secret window', async () => {
  const page = await guest(browser, server, 'Streamer club', 'desktop', { reducedMotion: 'reduce' });
  await page.goto(`${server.url}/mafia/`);
  await page.locator('#createBtn').waitFor();
  await clearDialogs(page);
  await page.click('#settingsBtn');
  await page.click('#streamerBtn');
  await page.click('#settingsBtn');
  await page.click('#clubBtn');
  await page.locator('#lobby').waitFor();
  await clearDialogs(page);
  const code = await page.evaluate(() => state.code);
  await page.click('#fillBots');
  await page.waitForFunction(() => state.players.length === 10);
  await page.click('#startBtn');
  await page.locator('#game').waitFor();
  await server.room(code, room => {
    const me = room.players.find(p => !p.bot), don = room.players.find(p => p.role === 'don');
    [me.role, don.role] = [don.role, me.role];
    room.touch();
  });
  // on to a step of the game, before a bot can nominate anybody
  const until = async stage => {
    await server.room(code, (room, to) => { for (let i = 0; i < 80 && room.club.s.stage !== to; i++) room.club.next(); }, stage);
    await page.waitForFunction(to => state.club.stage === to && state.me.role === 'don', stage);
  };
  // the page drawn from what the Don knows, and from what a citizen in the same seat would
  const alike = () => page.evaluate(() => {
    const real = state, clock = Date.now, now = Date.now();
    Date.now = () => now; // both at the same moment, or an animation could end in between
    const drawn = change => {
      state = structuredClone(real);
      change(state);
      for (let i = 0; i < 2; i++) render();
      return ['.topbar', '#game', '.overlay:not(.hidden)'].flatMap(q => [...document.querySelectorAll(q)]).map(e => e.outerHTML).join('').replace(/--fx-[a-z]+: [^;]+;|\d+:\d\d/g, '').replace(/\s+/g, ' '); // without the running animations and clock
    };
    const don = drawn(() => {}), citizen = drawn(x => {
      for (const p of x.players) p.role = null;
      Object.assign(x.me, { role: 'citizen' });
      Object.assign(x.club, { plan: null, shot: null, checks: [], done: false });
      Object.assign(x, { privateLog: [] });
      x.chat.mafia = null;
      x.chat.canPost.mafia = false;
    });
    state = real;
    Date.now = clock;
    render();
    const at = [...don].findIndex((c, i) => c !== citizen[i]);
    return don === citizen ? 'the same' : `${don.slice(Math.max(0, at - 80), at + 80)} | ${citizen.slice(Math.max(0, at - 80), at + 80)}`;
  });

  await until('plan');
  const secret = await openSecret(page, '#secretNightBtn');
  await secret.locator('#sNight [data-list]:not([disabled])').first().click();
  await page.waitForFunction(() => state.club.plan.length === 1);
  assert.equal(await alike(), 'the same', 'the plan');
  assert.match(await secret.title(), /^●/, 'the secret window waits for the Don');
  await secret.click('#sNight [data-club="done"]');
  await page.waitForFunction(() => state.club.done || state.club.stage !== 'plan');

  await until('shot');
  await secret.locator('#sNight [data-club="shoot"]:not([disabled])').first().click();
  await page.waitForFunction(() => state.club.shot);
  assert.equal(await alike(), 'the same', 'the shot');

  await until('checks');
  await secret.locator('#sNight [data-pick]:not([disabled])').first().click();
  await secret.click('#sNight [data-club="check"]');
  await secret.locator('#sPrivate li').waitFor();
  assert.equal(await alike(), 'the same', 'the check');
  assert.doesNotMatch(await secret.title(), /^●/);
  await picture(page, 'club-check');
  await picture(secret, 'club-check-secret');

  // also after the page was loaded again; without streamer mode the comparison does see the Don
  await page.reload();
  await page.locator('#game').waitFor();
  await secret.locator('body:not(.lost) #sPrivate li').waitFor();
  await until('speech');
  assert.equal(await alike(), 'the same', 'the next day');
  await until('shot');
  await page.evaluate(() => document.querySelector('#streamerBtn').click());
  await secret.locator('#secretRoot.idle').waitFor();
  assert.notEqual(await alike(), 'the same', 'the comparison notices a secret');
  await done(page, secret);
});

test('no room code on the pages before a game: an invitation, and the way back to a game', async () => {
  const { page, code } = await stream('tycoon', 2);
  for (const game of ['', 'mafia/', 'tycoon/']) {
    if (game === 'tycoon/') await page.evaluate(() => sessionStorage.clear());
    await page.goto(`${server.url}/${game}`);
    if (game === 'tycoon/') { await page.locator('#game').waitFor(); await page.waitForFunction(() => autoJoinDone); await page.evaluate(() => { homeView = true; render(); }); } // before that, the page goes straight back into the game
    await page.locator('[data-active]').waitFor();
    await clearDialogs(page);
    assert.equal(await page.evaluate(c => shows(c), code), '', `no room code on /${game}`);
    await picture(page, `active-${game.replace('/', '') || 'home'}`);
  }
  // the link without a code still leads back to the room
  await page.goto(`${server.url}/mafia/`);
  await page.locator('[data-active]').click();
  await page.waitForURL(`${server.url}/tycoon/`);
  await page.locator('#game').waitFor();
  assert.equal(await page.evaluate(() => state.code), code);

  // someone new opens an invitation, in streamer mode
  const context = await browser.newContext({ locale: 'en-US' });
  await context.addInitScript(inPage);
  await context.addInitScript(() => localStorage.setItem('mafia.streamer', 'on'));
  const other = await context.newPage();
  await other.goto(`${server.url}/tycoon/?room=${code}`);
  await other.locator('#inviteBanner').waitFor();
  assert.equal(await other.evaluate(c => shows(c), code), '');

  // a link to the room that is opened in a new tab (the middle button) leads there too, once
  await other.goto(`${server.url}/mafia/`);
  const press = () => other.evaluate(c => {
    document.body.insertAdjacentHTML('beforeend', `<a ${roomLink('mono', `room=${c}&join=1`)}>go</a>`);
    document.body.lastElementChild.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }));
  }, code);
  await press();
  const tab = await context.newPage();
  await tab.goto(`${server.url}/tycoon/`);
  await tab.locator('#inviteBanner').waitFor();
  assert.equal(await tab.evaluate(c => shows(c), code), '');
  await tab.waitForFunction(() => !store.get(ROOM_LINK_KEY));
  await tab.reload();
  await tab.locator('#authCard').waitFor();
  assert.equal(await tab.evaluate(() => inviteCode()), '');
  // an address with another room is opened as it is
  await press();
  await tab.goto(`${server.url}/tycoon/?room=ZZZZ`);
  await tab.locator('#authCard').waitFor();
  assert.deepEqual(await tab.evaluate(() => [qs.get('room'), qs.get('join')]), ['ZZZZ', null]);
  await tab.close();
  await other.goto(`${server.url}/tycoon/?room=${code}`);
  await other.locator('#inviteBanner').waitFor();
  await other.fill('#authUser', 'Invited');
  await other.click('#authSubmit');
  await other.waitForFunction(c => state && state.code === c, code);
  assert.equal(await other.evaluate(c => shows(c), code), '');
  await context.close();
  await page.context().close();
});
