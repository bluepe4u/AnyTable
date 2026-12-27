'use strict';

// A whole visit inside Discord, at the sizes of its windows: choosing a game, the lobby, the table, the
// little window, someone late, someone leaving, someone reloading, the results and the next game.
// Signing in and Discord's framing rules are in discord.test.js. tools/rehearsal plays longer visits
// and takes pictures.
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

const visit = (name, instance, options) => stand.open(browser, discord, name, instance, options);
const quiet = p => clearDialogs({ locator: s => p.game.locator(s), waitForTimeout: ms => p.waitForTimeout(ms) });
const done = async (...pages) => { for (const p of pages) assert.deepEqual(p.errors, []); await Promise.all(pages.map(p => p.context().close())); };
async function pick(p, game) {
  await p.shell.locator(`[data-game="${game}"]`).click();
  await p.game.locator('#lobby').waitFor();
  await quiet(p);
}
async function begin(p, bots) {
  for (let n = 0; n < bots; n++) assert.ok((await p.inGame(() => send('addBot', { lang: 'en' }))).ok);
  await p.inGame(() => document.querySelector('#startBtn').click());
  await p.game.locator('#game').waitFor();
}
const until = async (p, fn, what) => { for (let i = 0; !(await p.inGame(fn)); i++) { assert.ok(i < 100, what); await p.waitForTimeout(100); } };
// how much of the page is out of sight, in pixels: [sideways, down]
const hidden = () => { const e = document.scrollingElement; return [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]; };
const inside = sel => { const r = document.querySelector(sel).getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1; };

test('the choice of games fits every window of Discord', { timeout: 90000 }, async () => {
  await Promise.all(Object.keys(stand.BOXES).filter(b => b !== 'floating').map(async box => {
    const ann = await visit('Ann', `i-choice-${box}`, { box, context: { locale: box === 'phone' ? 'ru-RU' : 'en-US' } });
    await ann.shell.locator('.dc-game').nth(3).waitFor();
    await ann.evaluate(() => setPeople(['Ann', 'Ben', 'Cat']));
    await ann.shell.locator('.dc-here li').nth(2).waitFor();
    const found = await ann.inShell(async () => {
      await Promise.all([...document.images].map(i => i.decode()));
      const shell = document.getElementById('shell'), edge = shell.getBoundingClientRect();
      return {
        scrolls: [shell.scrollWidth - shell.clientWidth, shell.scrollHeight - shell.clientHeight],
        out: [...shell.querySelectorAll('.dc-game, .dc-top button, .dc-foot a')].filter(e => { const r = e.getBoundingClientRect(); return r.width < 20 || r.left < edge.left - 1 || r.right > edge.right + 1 || r.top < edge.top - 1 || r.bottom > edge.bottom + 1; }).map(e => e.outerHTML.slice(0, 80)),
        names: [...shell.querySelectorAll('.dc-game')].map(b => b.getAttribute('aria-label')).join('; '),
      };
    });
    assert.deepEqual([found.scrolls, found.out], [[0, 0], []], box);
    assert.equal(found.names, box === 'phone' ? 'Мафия, 4–12 игроков; Шпион, 3–12 игроков; Магнат, 2–8 игроков; Королевства, 3–8 игроков' : 'Mafia, 4–12 players; Find the spy, 3–12 players; Tycoon, 2–8 players; Kingdoms, 3–8 players');
    await done(ann);
  }));
});

test('inviting, the terms and reporting a problem go through Discord', { timeout: 60000 }, async () => {
  const ann = await visit('Ann', 'i-links-1');
  await ann.shell.locator('#inviteNow').click();
  for (const link of await ann.shell.locator('.dc-foot a').all()) await link.click();
  await ann.waitForFunction(() => asked.filter(a => a.cmd === 'OPEN_EXTERNAL_LINK').length === 3);
  assert.equal((await ann.asked('OPEN_INVITE_DIALOG')).length, 1);
  assert.deepEqual((await ann.asked('OPEN_EXTERNAL_LINK')).map(a => a.args.url), ['https://houseruled.com/terms/', 'https://houseruled.com/privacy/', 'mailto:hello@houseruled.com']);
  assert.match(await ann.shell.locator('.dc-foot').innerText(), /hello@houseruled\.com/); // readable even if no mail program opens
  await done(ann);
});

test('every game fits the box, from the lobby to the table', { timeout: 120000 }, async () => {
  await Promise.all(['mafia', 'spy', 'mono', 'cit'].map(async game => {
    const ann = await visit('Ann', `i-fits-${game}`);
    await pick(ann, game);
    assert.deepEqual(await ann.inGame(hidden), [0, 0], `${game}: the lobby`);
    for (const sel of ['#startBtn', '#homeBtn', '#copyLink', '.lobby-players']) assert.equal(await ann.inGame(inside, sel), true, `${game}: ${sel}`);
    // the website's ways: the room's code, the way out, the leaderboard
    for (const sel of ['#topRoom', '#leaveBtn', '#boardBtn', '.invite']) assert.equal(await ann.game.locator(sel).first().isVisible(), false, `${game}: ${sel}`);
    await ann.game.locator('#settingsBtn').click();
    await ann.game.locator('#settingsMenu').waitFor();
    assert.equal(await ann.game.locator('#streamerBtn').isVisible(), false, `${game}: streamer mode needs a second window`);
    await ann.game.locator('#settingsBtn').click();
    await ann.game.locator('#settingsMenu').waitFor({ state: 'hidden' });
    await begin(ann, 4);
    if (game === 'mafia') { await ann.game.locator('#revealCard').click(); await ann.game.locator('#revealDone').click(); }
    if (game === 'cit') await ann.inGame(() => { for (const o of document.querySelectorAll('.overlay')) o.classList.add('hidden'); });
    assert.deepEqual(await ann.inGame(hidden), [0, 0], `${game}: the table`);
    // the reactions stay in the bar, beside their button, off the players
    // (pressed through the page: Kingdoms opens the choice of a character over the button when it's her turn)
    await ann.inGame(() => document.querySelector('#talkBtn').click());
    const [strip, button, bar] = await ann.inGame(() => ['.talk-pop', '#talkBtn', '.topbar'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom }; }));
    assert.ok(strip.right <= button.left && strip.bottom <= bar.bottom + 4 && strip.left > 200, `${game}: the reactions at ${JSON.stringify([strip, button, bar])}`);
    // a small box gets the layout of a phone held sideways instead of tiny letters
    await ann.setViewportSize(stand.BOXES.small);
    await until(ann, () => innerWidth < 760, `${game}: still laid out for a big box`);
    assert.equal((await ann.inGame(hidden))[0], 0, `${game}: sideways in the small box`);
    await done(ann);
  }));
});

// The page itself didn't scroll, so nothing showed it: from seven cards on, the hand was below the window
test('Kingdoms: a hand of any size stays in the window', { timeout: 90000 }, async () => {
  await Promise.all([['laptop', 3], ['monitor', 6]].map(async ([box, bots]) => {
    const ann = await visit('Ann', `i-hand-${box}`, { box });
    await pick(ann, 'cit');
    await begin(ann, bots);
    await ann.inGame(() => { for (const o of document.querySelectorAll('.overlay')) o.classList.add('hidden'); });
    const [code, id] = await ann.inGame(() => [state.code, state.me.id]);
    for (const size of [4, 7, 10]) {
      await server.room(code, (room, [id, n]) => { const hand = room.gp(id).hand; hand.push(...room.draw(n - hand.length)); room.onChange(room); }, [id, size]);
      await until(ann, `document.querySelectorAll('#myBoard .hand .card-btn').length === ${size}`, `${box}: never got ${size} cards`);
      const fits = () => { const low = document.querySelector('#myBoard').getBoundingClientRect().bottom; return low <= innerHeight + 1 && [...document.querySelectorAll('#cities .dcard, #myBoard .hand .card-btn')].every(c => c.getBoundingClientRect().bottom <= c.closest('.opp, .my-board').getBoundingClientRect().bottom + 1); };
      await until(ann, fits, `${box}: ${size} cards don't fit with ${bots + 1} players`);
    }
    await done(ann);
  }));
});

test("the screen is kept on only where Discord's frame allows it", { timeout: 60000 }, async () => {
  const chromium = browser.browserType().name() === 'chromium'; // the others can't tell a page what its frame allows
  await Promise.all([false, true].map(async allowed => {
    const before = async page => {
      await page.addInitScript(() => {
        window.lockAsked = 0;
        const lock = Object.assign(new EventTarget(), { released: false, release: async () => {} });
        Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { lockAsked++; return lock; } } });
      });
      if (allowed) await page.route('https://discord.com/channels/**', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('allow="', 'allow="screen-wake-lock; ') });
      });
    };
    const ann = await visit('Ann', `i-awake-${allowed}`, { before });
    await pick(ann, 'mono');
    await begin(ann, 1);
    await ann.game.locator('.turn-info').click();
    assert.equal(await ann.inGame(() => lockAsked), allowed && chromium ? 1 : 0, allowed ? 'allowed' : 'not allowed');
    await done(ann);
  }));
});

test("the 3D board doesn't make the page longer than Discord's window", { timeout: 60000 }, async () => {
  const ann = await visit('Ann', 'i-tall-1', { draw: true });
  await pick(ann, 'mono');
  await begin(ann, 1);
  await ann.game.locator('.board-3d').waitFor({ timeout: 40000 });
  assert.deepEqual(await ann.inGame(hidden), [0, 0]);
  await done(ann);
});

test('the little window shows the table, and the bar comes back with the big one', { timeout: 60000 }, async () => {
  const ann = await visit('Ann', 'i-little-1');
  await pick(ann, 'mono');
  await begin(ann, 2);
  await ann.evaluate(() => setLayout(1));
  await ann.setViewportSize(stand.BOXES.floating);
  await ann.game.locator('.topbar').waitFor({ state: 'hidden' });
  assert.equal(await ann.inGame(inside, '.board-area'), true);
  assert.equal(await ann.inGame(inside, '.turn-info'), true);
  await ann.evaluate(() => setLayout(0));
  await ann.setViewportSize(stand.BOXES.laptop);
  await ann.game.locator('.topbar').waitFor();
  await done(ann);
});

test('the little window tells nobody a role in Mafia', { timeout: 60000 }, async () => {
  const pages = [await visit('Ann', 'i-secret-1')];
  await pick(pages[0], 'mafia');
  for (const n of ['Ben', 'Cat', 'Dan']) pages.push(await visit(n, 'i-secret-1'));
  await Promise.all(pages.map(p => p.game.locator('#lobby').waitFor()));
  await pages[0].inGame(() => send('settings', { roleCounts: { mafia: 1, cop: 1, doctor: 1, hooker: 0 } }));
  await begin(pages[0], 0);
  await until(pages[0], () => state.phase === 'night', 'no night');
  // the Mafia has already picked someone; the others haven't, or the night would be over
  const mafia = pages[(await Promise.all(pages.map(p => p.inGame(() => state.me.role)))).indexOf('mafia')];
  await mafia.inGame(() => send('nightAction', { targetId: state.night.validTargets[0] }));
  await until(mafia, () => !!document.querySelector('.seat.selected') && tableView().players.some(p => p.selected), 'the pick never showed');
  const seen = await Promise.all(pages.map(async p => {
    await p.game.locator('#game').waitFor();
    await quiet(p);
    await p.inGame(() => { for (const o of document.querySelectorAll('.overlay')) o.classList.add('hidden'); });
    await p.evaluate(() => setLayout(1));
    await p.setViewportSize(stand.BOXES.floating);
    await p.game.locator('.topbar').waitFor({ state: 'hidden' });
    return p.inGame(() => ({
      buttons: [...document.querySelectorAll('button')].filter(b => b.checkVisibility()).map(b => b.outerHTML.slice(0, 80)),
      rings: [...document.querySelectorAll('.seat-head')].map(e => getComputedStyle(e).boxShadow).sort(), marks: tableView().players.filter(p => p.selected).length, // on the page, and on the 3D table
      words: document.querySelector('.pp-text').innerText.replace(/\s+/g, ' ').trim(), names: [...document.querySelectorAll('.seat')].map(e => e.innerText.replace(/\s+/g, ' ')).sort().join(),
    }));
  }));
  assert.deepEqual(seen[0].buttons, []);
  for (const other of seen.slice(1)) assert.deepEqual(other, seen[0]); // four roles, one picture
  await mafia.evaluate(() => setLayout(0)); // back in the big window the pick is there again
  await until(mafia, () => tableView().players.some(p => p.selected), 'the pick is gone');
  await done(...pages);
});

test('competitive Mafia: its ten seats can be filled from the lobby, and the little window gives no Don away', { timeout: 90000 }, async () => {
  const boxes = ['laptop', 'phone', 'sideways'];
  const [ann, ...others] = await Promise.all(boxes.map(async box => {
    const p = await visit('Ann', `i-club-${box}`, { box });
    await pick(p, 'mafia');
    await p.inGame(() => send('settings', { club: true }));
    await p.game.locator('#fillBots').waitFor();
    assert.equal(await p.inGame(inside, '#fillBots'), true, `${box}: the button that fills the seats is out of sight`);
    return p;
  }));
  await done(...others);
  assert.deepEqual(await ann.inGame(hidden), [0, 0]);
  await ann.game.locator('#fillBots').click();
  await until(ann, () => state.players.length === 10, 'the bots never came');
  await begin(ann, 0);
  // Ann is the Don, and the Mafia are meeting
  await server.room(await ann.inGame(() => state.code), room => {
    const me = room.players.find(p => !p.bot), don = room.players.find(p => p.role === 'don');
    [me.role, don.role] = [don.role, me.role];
    for (let i = 0; i < 20 && room.club.s.stage !== 'plan'; i++) room.club.next();
    room.touch();
  });
  await until(ann, () => state.club.stage === 'plan' && state.me.role === 'don', 'the Mafia never met');
  await quiet(ann);
  const card = () => ann.inGame(() => ({ secret: document.querySelector('#phasePanel').textContent.includes(t('club.plan.title')), buttons: [...document.querySelectorAll('button')].filter(b => b.checkVisibility()).map(b => b.outerHTML.slice(0, 120)) }));
  assert.equal((await card()).secret, true);
  await ann.evaluate(() => setLayout(1));
  await ann.setViewportSize(stand.BOXES.floating);
  await ann.game.locator('.topbar').waitFor({ state: 'hidden' });
  let now = await card();
  assert.equal(now.secret, false);
  for (let i = 0; i < 20 && now.buttons.length; i++) { await ann.waitForTimeout(100); now = await card(); } // the window is still shrinking
  assert.deepEqual(now, { secret: false, buttons: [] });
  await done(ann);
});

test('the little window shows nothing of the player\'s own cards', { timeout: 90000 }, async () => {
  // the game's part of the page, drawn from two different secrets the server could have sent
  const drawn = changes => {
    const real = full;
    const pages = changes.map(change => {
      full = structuredClone(real);
      const g = full.game;
      if (g.card) g.card = change ? { spy: true } : { location: g.deck[1], role: 2 };
      else {
        g.me.hand = g.me.hand.map((_, i) => `${change ? 'manor' : 'temple'}.${i}`);
        if (g.sel?.options) g.sel.options = change ? g.chars.slice(0, 3) : g.chars.slice(-2);
        const secret = g.chars.filter(c => !g.revealed.includes(c));
        g.me.chars = g.players[full.me.id].chars = secret.slice(change ? 0 : -1).slice(0, 1);
      }
      state = seen(full);
      for (let i = 0; i < 2; i++) render();
      return document.querySelector('#game').outerHTML.replace(/\s+/g, ' ');
    });
    full = real; state = seen(full); render();
    return pages[0] === pages[1];
  };
  await Promise.all(['cit', 'spy'].map(async game => {
    const ann = await visit('Ann', `i-cards-${game}`);
    await pick(ann, game);
    if (game === 'cit') await ann.inGame(() => send('settings', { turnSeconds: 0, pickSeconds: 0 }));
    await begin(ann, 3);
    await until(ann, () => !!(full.game.card || full.game.me?.hand), `${game}: no cards`);
    if (game === 'spy') await ann.inGame(() => peek(true)); // the card is held up
    assert.equal(await ann.inGame(drawn, [0, 1]), false, `${game}: the big window shows them`);
    await ann.evaluate(() => setLayout(1));
    await ann.setViewportSize(stand.BOXES.floating);
    await until(ann, () => document.body.classList.contains('dc-glance'), 'never little');
    assert.equal(await ann.inGame(drawn, [0, 1]), true, `${game}: the little one doesn't`);
    assert.equal(await ann.game.locator('button').filter({ visible: true }).count(), 0, `${game}: nor a button`);
    await ann.evaluate(() => setLayout(0));
    await until(ann, () => (state.game.card ? !state.game.card.hidden : !!state.game.me.hand), `${game}: the cards didn't come back`);
    await done(ann);
  }));
});

test('one comes late, one reloads, one leaves, and everybody goes on to the next game', { timeout: 120000 }, async () => {
  // names nobody else has in these tests: a taken one gets a number
  const [nora, omar, pia] = await Promise.all(['Nora', 'Omar', 'Pia'].map(n => visit(n, 'i-evening-1')));
  await pick(nora, 'spy');
  await Promise.all([omar, pia].map(async p => { await p.game.locator('#lobby').waitFor(); await quiet(p); }));
  await nora.inGame(() => send('settings', { rounds: 1 }));
  await begin(nora, 1);
  await Promise.all([omar, pia].map(p => p.game.locator('#game').waitFor()));
  // Quin comes in the middle: he watches
  const quin = await visit('Quin', 'i-evening-1', { box: 'phone' });
  await quin.game.locator('#game').waitFor();
  assert.equal(await quin.inGame(() => state.spectators.some(s => s.id === state.me.id)), true);
  // Omar's page starts over: the same seat
  const seat = await omar.inGame(() => state.me.id);
  await omar.reload();
  await omar.game.locator('#game').waitFor();
  assert.equal(await omar.inGame(() => state.me.id), seat);
  // Pia has to go. Asked once, and "no" changes nothing
  await pia.game.locator('#homeBtn').click();
  await pia.shell.locator('#leaveNow').waitFor();
  assert.equal(await pia.shell.locator('.dc-game:not([disabled])').count(), 0, 'nobody can take the table away');
  await pia.shell.locator('#leaveNow').click();
  await pia.shell.locator('[data-no]').click();
  assert.equal(await pia.inGame(() => !!state.me), true);
  await pia.shell.locator('#leaveNow').click();
  await pia.shell.locator('[data-yes]').click();
  await pia.shell.locator('#leaveNow').waitFor({ state: 'detached' });
  assert.match(await pia.shell.locator('.dc-now').innerText(), /Nora.*Find the spy/s);
  await until(nora, () => !state.players.some(p => p.name === 'Pia' && p.connected !== false && !p.left), 'Pia never left');
  // the game is over, however the bot would have voted
  await server.room(await nora.inGame(() => state.code), room => room.endRound({ winner: 'spy', reason: 'guessed', guess: room.round.location }));
  await nora.game.locator('#nextBtn').click();
  await nora.game.locator('#resultsFoot [data-games]').click();
  await pick(nora, 'cit');
  await Promise.all([omar, quin].map(p => p.shell.locator('iframe[src^="/kingdoms/"]').waitFor()));
  await until(nora, () => ['Nora', 'Omar', 'Quin'].every(n => state.players.some(p => p.name === n)), 'not everybody came along');
  await done(nora, omar, pia, quin);
});

test('the next evening in the same channel starts with its house rules', { timeout: 60000 }, async () => {
  const ann = await visit('Ann', 'i-1001-gc-70-80');
  await pick(ann, 'mono');
  assert.equal(await ann.game.locator('[data-i18n="dc.kept"]').count(), 0);
  await ann.inGame(() => send('settings', { startingCash: 2500 }));
  await begin(ann, 1);
  await done(ann); // everybody has gone, and Discord ends the Activity
  const ben = await visit('Ben', 'i-2002-gc-70-80');
  await pick(ben, 'mono');
  assert.deepEqual(await ben.inGame(() => [state.settings.startingCash, state.settings.voice]), [2500, false]);
  assert.equal(await ben.game.locator('[data-i18n="dc.kept"]').innerText(), 'House rules from last time');
  await done(ben);
});

test('alone with bots: another game is asked about, then the table changes', { timeout: 60000 }, async () => {
  const ann = await visit('Ann', 'i-alone-1');
  await pick(ann, 'mono');
  await begin(ann, 2);
  const code = await ann.inGame(() => state.code);
  await ann.game.locator('#homeBtn').click();
  await ann.shell.locator('[data-game="spy"]').click();
  await ann.shell.locator('.dc-ask').waitFor();
  await ann.keyboard.press('Escape');
  await ann.shell.locator('.dc-ask').waitFor({ state: 'detached' });
  await ann.shell.locator('#joinNow').click(); // back to the same game
  await ann.game.locator('#game').waitFor();
  assert.equal(await ann.inGame(() => state.code), code);
  await ann.game.locator('#homeBtn').click();
  await ann.shell.locator('[data-game="spy"]').click();
  await ann.shell.locator('[data-yes]').click();
  await ann.shell.locator('iframe[src^="/spy/"]').waitFor();
  await ann.game.locator('#lobby').waitFor();
  assert.notEqual(await ann.inGame(() => state.code), code);
  await done(ann);
});

test('a friend who left a game for good no longer keeps the others from changing it', { timeout: 90000 }, async () => {
  await Promise.all(Object.entries({ mafia: 2, mono: 1, spy: 1, cit: 1 }).map(async ([game, bots]) => {
    const [ann, ben] = [await visit('Ann', `i-left-${game}`), await visit('Ben', `i-left-${game}`, { box: 'phone' })];
    await pick(ann, game);
    await ben.game.locator('#lobby').waitFor();
    await begin(ann, bots);
    await ben.game.locator('#game').waitFor();
    await ann.inGame(() => document.querySelector('#homeBtn').click());
    await ann.shell.locator('.dc-now').waitFor();
    assert.equal(await ann.shell.locator('.dc-game:not([disabled])').count(), 0, `${game}: Ben is still playing`);
    assert.ok((await ben.inGame(() => send('leave', {}))).ok);
    await ann.shell.locator('.dc-game:not([disabled])').nth(3).waitFor();
    await done(ann, ben);
  }));
});

test("a friend whose connection drops doesn't lose the game to another one", { timeout: 60000 }, async () => {
  const [rosa, sam] = await Promise.all(['Rosa', 'Sam'].map(n => visit(n, 'i-dropped-1')));
  await pick(rosa, 'mono');
  await sam.game.locator('#lobby').waitFor();
  let answers;
  const held = new Promise(done => { answers = done; });
  await sam.route(/\/api\/discord\/room\?/, async r => { await held; await r.continue(); });
  await quiet(sam);
  await begin(rosa, 1);
  await sam.game.locator('#game').waitFor();
  const code = await rosa.inGame(() => state.code);
  // what the page knew of the table before the game began decides nothing
  const open = () => sam.shell.locator('.dc-game:not([disabled])').filter({ visible: true }).count();
  await sam.game.locator('#homeBtn').click();
  await sam.waitForTimeout(300);
  assert.equal(await open(), 0, 'nothing to pick before the server has answered');
  answers();
  await sam.shell.locator('.dc-game').first().waitFor();
  assert.equal(await open(), 0, 'the game has begun');
  const address = sam.url(); // the same account when he is back
  await sam.goto('about:blank');
  await until(rosa, () => state.players.some(p => p.name === 'Sam' && !p.connected), 'Sam is still there');
  await rosa.game.locator('#homeBtn').click();
  await rosa.shell.locator('#leaveNow').waitFor(); // her own seat she can give up
  assert.equal(await rosa.shell.locator('.dc-game:not([disabled])').count(), 0, "not Sam's game");
  await sam.goto(address);
  await sam.game.locator('#game').waitFor();
  assert.deepEqual(await sam.inGame(() => [state.code, state.players.find(p => p.id === state.me.id).name]), [code, 'Sam']);
  // he leaves for good: Rosa is alone with the bots, and free to pick
  await sam.game.locator('#homeBtn').click();
  await sam.shell.locator('#leaveNow').click();
  await sam.shell.locator('[data-yes]').click();
  await rosa.shell.locator('.dc-game:not([disabled])').first().waitFor();
  await done(rosa, sam);
});
