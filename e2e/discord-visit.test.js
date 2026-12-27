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

// Every screen with a full table: nothing scrolls, and what is too long has arrows under it that lead to
// all of it. On a phone, too, where the parts of a table are tabs.
const scrolling = () => {
  const out = [], name = e => (e.id ? `#${e.id}` : `${e.tagName.toLowerCase()}.${[...e.classList].join('.')}`);
  for (const e of [document.scrollingElement, ...document.querySelectorAll('body *')]) {
    if (e !== document.scrollingElement && (!e.checkVisibility() || !e.clientHeight)) continue;
    const s = getComputedStyle(e), y = e.scrollHeight - e.clientHeight, x = e.scrollWidth - e.clientWidth;
    if (e === document.scrollingElement ? y > 1 : (/auto|scroll/.test(s.overflowY) && y > 2) || (/auto|scroll/.test(s.overflowX) && x > 2)) out.push(`${name(e)} scrolls, ${y} px down, ${x} aside`);
    if (e.matches('.dc-fit') && !e.querySelector(':scope > .dc-fit') && (y > 2 || x > 2) && !e.parentElement.querySelector(':scope > .dc-pages')) out.push(`${name(e)} is cut and has no arrows`);
    // a box that leaves the turning to one inside it still has to show everything else
    if (e.matches('.dc-fit:not(.paged)') && e.querySelector(':scope > .dc-fit')) for (const c of e.children) if (c.checkVisibility() && c.getBoundingClientRect().bottom > e.getBoundingClientRect().bottom + 1) out.push(`${name(c)} is cut in ${name(e)}`);
  }
  return out;
};
// what is played with, and lies outside the window or under the tabs
const outside = () => {
  const tabs = document.querySelector('.game-tabs'), bar = tabs && tabs.checkVisibility() && getComputedStyle(tabs).position === 'fixed' ? tabs.offsetHeight : 0;
  return [...document.querySelectorAll(`#${document.body.dataset.phase === 'lobby' ? 'lobby' : 'game'} :is(button, li, .seat, .dcard, .pcard)`)]
    .filter(e => e.checkVisibility() && !e.closest('.overlay, .dc-fit.paged, .feed, .summary, .dc-pages'))
    .filter(e => { const r = e.getBoundingClientRect(); return r.height && (r.bottom > innerHeight - bar + 2 || r.right > innerWidth + 2 || r.left < -2 || r.top < -2); })
    .map(e => `${e.id || e.className || e.tagName} is outside`)
    // nothing hangs over the edge of its own place, under the panel next to it
    .concat([['.seat > button', '.seat'], ['.seat > .meta', '.seat'], ['#myBoard .card-btn', '#myBoard'], ['.mboard', '.board-area']].flatMap(([what, where]) => [...document.querySelectorAll(what)]
      .filter(e => e.checkVisibility() && e.offsetHeight && e.getBoundingClientRect().bottom > e.closest(where).getBoundingClientRect().bottom + 1).map(() => `${what} is lower than its ${where}`)));
};
const check = async (p, what) => { let out; for (let i = 0; i < 20; i++) { out = [...await p.inGame(scrolling), ...await p.inGame(outside)]; if (!out.length) return; await p.waitForTimeout(100); } assert.deepEqual(out, [], what); };
const fits = async (p, what, boxes = []) => {
  if (!boxes.length) return check(p, what);
  for (const box of boxes) {
    const { width, height } = stand.BOXES[box];
    await p.turn(box);
    await until(p, `innerWidth < innerHeight === ${width < height}`, `${what}: never turned`);
    await p.waitForTimeout(150);
    await check(p, `${what}, ${box}`);
  }
};
for (const [where, boxes] of [["in a computer's window", []], ['on a phone', ['sideways', 'small-phone', 'phone']]]) test(`nothing scrolls ${where}: the lobby, all house rules, the rules, a full table, the results`, { timeout: 240000 }, async () => {
  await Promise.all([['mafia', 11], ['spy', 11], ['mono', 7], ['cit', 7]].map(async ([game, bots]) => {
    const ann = await visit('Ann', `i-noscroll-${game}-${boxes.length}`, { box: boxes.at(-1) || 'laptop', context: { locale: game === 'cit' ? 'ru-RU' : 'en-US' } });
    const fitsNow = (p, what) => fits(p, what, boxes);
    await pick(ann, game);
    await fitsNow(ann, `${game}: the lobby`);
    for (let n = 0; n < bots; n++) assert.ok((await ann.inGame(() => send('addBot', { lang: 'en' }))).ok);
    await until(ann, `document.querySelectorAll('#lobbyPlayers > :not(.empty)').length === ${bots + 1}`, `${game}: not everybody came`);
    await fitsNow(ann, `${game}: the lobby with everybody`);
    assert.equal(await ann.inGame(inside, '#startBtn'), true, `${game}: the start`);
    // the rules of the table: every one of them can be reached
    await ann.game.locator('#openRules').click();
    await fitsNow(ann, `${game}: all house rules`);
    const last = ann.game.locator('#houseRules .sheet-body').locator('input:not([type=hidden]), select, button').filter({ visible: true }).last();
    // (pressed through the page: just after the phone is turned, the arrows may go, because everything fits now)
    const next = () => { const b = [...document.querySelectorAll('#houseRules .dc-pages button')].at(-1); if (!b || b.disabled) return false; b.click(); return true; };
    let seen = false;
    for (let i = 0; i < 50 && !seen; i++) {
      while (await ann.inGame(next));
      const [box, sheet] = [await last.boundingBox(), await ann.game.locator('#houseRules .sheet').boundingBox()];
      seen = box.y > sheet.y && box.y + box.height <= sheet.y + sheet.height;
      if (!seen) await ann.waitForTimeout(100);
    }
    assert.ok(seen, `${game}: the last rule is out of sight`);
    await ann.keyboard.press('Escape');
    await ann.game.locator('#houseRules').waitFor({ state: 'hidden' });
    await ann.inGame(() => openRules());
    await fitsNow(ann, `${game}: the rules`);
    await ann.keyboard.press('Escape');
    await ann.inGame(() => document.querySelector('#startBtn').click());
    await ann.game.locator('#game').waitFor();
    if (game === 'mafia') { await ann.game.locator('#revealCard').click(); await ann.game.locator('#revealDone').click(); }
    await fitsNow(ann, `${game}: the table`);
    // pressed through the page: at any time Kingdoms may open the choice of a character over the tabs,
    // and a question to Ann brings the table back
    if (boxes.length) for (const at of (await ann.inGame(() => [...document.querySelectorAll('.game-tabs button')].map((b, i) => b.checkVisibility() ? i : -1).filter(i => i >= 0))).reverse()) {
      await ann.inGame(i => document.querySelectorAll('.game-tabs button')[i].click(), at);
      await fitsNow(ann, `${game}: tab ${at} of the table`);
    }
    // a panel that grows takes its room from the board or from the city, and they shrink
    const panel = { mono: '#turnPanel', cit: '.cit-side' }[game];
    if (panel && boxes.length) {
      const grown = px => ann.inGame(([s, h]) => { document.querySelector(s).style.minHeight = h; }, [panel, px]);
      await grown('min(280px, 45vh)');
      await fitsNow(ann, `${game}: a high panel`);
      await grown('');
    }
    // the longest card of Tycoon, over the small board
    if (game === 'mono') for (const box of boxes) {
      await ann.turn(box);
      await ann.waitForTimeout(200);
      const [top, right, bottom, left] = await ann.inGame(() => {
        const cards = Object.keys(DICT.en).filter(k => k.startsWith('mono.card.') && k !== 'mono.card.close').sort((a, b) => DICT.en[b].length - DICT.en[a].length);
        showCard({ deck: 'chest', card: cards[0].slice('mono.card.'.length) });
        const bar = document.querySelector('.game-tabs'), r = document.querySelector('#cardShow').getBoundingClientRect();
        const low = getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().top : innerHeight;
        hideCard();
        return [r.top, innerWidth - r.right, low - r.bottom, r.left].map(Math.round);
      });
      assert.ok(Math.min(top, right, bottom, left) >= 0, `mono: a long card on a ${box} is ${JSON.stringify({ top, right, bottom, left })} from the edges`);
    }
    if (game === 'mafia' && boxes.length) await ann.inGame(() => document.querySelectorAll('.game-tabs button')[2].click());
    if (game === 'mafia') for (const tab of (await ann.inGame(() => [...document.querySelectorAll('[data-tab]')].map(b => b.dataset.tab))).reverse()) { await ann.inGame(name => document.querySelector(`[data-tab="${name}"]`).click(), tab); await fitsNow(ann, `mafia: ${tab}`); }
    if (game === 'spy' && boxes.length) await ann.inGame(() => document.querySelectorAll('.game-tabs button')[1].click());
    if (game === 'spy') for (const tab of [1, 0]) { await ann.inGame(at => document.querySelectorAll('.sp-tabs button')[at].click(), tab); await fitsNow(ann, `spy: tab ${tab}`); }
    // Kingdoms opens the choice of a character by itself when it's Ann's turn, over the button
    await ann.inGame(() => document.querySelector('#settingsBtn').click());
    await fitsNow(ann, `${game}: the settings menu`);
    if (game === 'mono') assert.equal(await ann.game.locator('#settingsMenu #resignBtn').isVisible(), true, 'giving up is in the menu');
    await ann.keyboard.press('Escape');
    // the game is over: everybody's result and the way on
    await server.room(await ann.inGame(() => state.code), room => {
      // (Kingdoms shows whole cities: seven districts each, one fewer from the fifth player on)
      const city = ['manor', 'watchtower', 'tradingPost', 'temple', 'dragonGate', 'hauntedQuarter', 'statue'].map(kind => `${kind}.0`);
      // and the first one gets points for everything and has the longest name, which takes the most text
      if (room.g?.players?.[room.g.order[0]]?.city) {
        room.g.crown = room.g.firstComplete = room.g.order[0];
        room.players.find(p => p.id === room.g.order[0]).name = 'Maximilian the Great';
        room.g.order.forEach((id, i) => { room.gp(id).city = city.slice(0, i < 4 ? 7 : 6); room.gp(id).hand = i ? [] : ['secretVault.0']; room.g.who[room.g.chars[i]] = id; });
      }
      if (room.finishByRounds) room.finishByRounds();
      else if (room.g?.round) { room.g.roundN = room.settings.rounds; room.endGame(); }
      else if (room.g) room.endGame();
      else { room.players.forEach(p => { if (p.role === 'mafia') p.alive = false; }); room.checkWin(); }
      (room.touch || room.onChange).call(room, room);
    });
    await ann.game.locator('#results').waitFor();
    await fitsNow(ann, `${game}: the results`);
    await ann.inGame(() => document.querySelector('[data-star="4"]').click());
    await ann.game.locator('#starsMore').waitFor();
    await fitsNow(ann, `${game}: the results with stars`);
    // in the computer's window they stand beside the buttons and take nothing from the list of players
    if (!boxes.length) assert.equal(await ann.inGame(() => {
      const [list, stars] = ['resultsBody', 'stars'].map(id => document.getElementById(id)), height = list.offsetHeight;
      stars.classList.add('hidden');
      return list.offsetHeight - height;
    }), 0, `${game}: the stars push the list together`);
    assert.equal(await ann.inGame(() => document.querySelectorAll('#results .results li').length), bots + 1, `${game}: everybody is in the results`);
    // a press on a player shows their city, in the same page
    if (game === 'cit') for (const [box, at] of (boxes.length ? boxes : ['']).flatMap(box => [[box, 7], [box, 0]])) {
      if (box) { await ann.turn(box); await until(ann, `innerWidth < innerHeight === ${stand.BOXES[box].width < stand.BOXES[box].height}`, 'never turned'); }
      await ann.game.locator('#results .results li').nth(at).click();
      const seen = await ann.inGame(async n => {
        await new Promise(done => setTimeout(done, 120)); // arrows come a frame later
        const li = document.querySelectorAll('#results .results li')[n], low = document.querySelector('#resultsBody').getBoundingClientRect().bottom;
        return { selected: [...document.querySelectorAll('#results [aria-selected="true"]')].map(e => e === li), city: state.game.scores[n].pid && gp(state.game.scores[n].pid).city.length, cards: [...document.querySelectorAll('.res-city .dcard')].filter(c => c.checkVisibility() && c.getBoundingClientRect().bottom <= low + 1).length, arrows: document.querySelectorAll('#results .dc-pages').length };
      }, at);
      assert.deepEqual(seen, { selected: [true], city: seen.city, cards: seen.city, arrows: 0 }, `the city of player ${at + 1} ${box}`);
      assert.ok(seen.city >= 6, 'a whole city');
    }
    // a phone has no room for the stars next to a city: they take turns, and a comment that was begun stays
    if (game === 'cit' && boxes.length) {
      const shown = () => ann.inGame(() => ['#stars', '#starsLine', '.res-hint', '.res-city'].map(sel => document.querySelector(sel).checkVisibility()));
      assert.deepEqual(await shown(), [false, false, false, true], 'the city has the place of the stars');
      await ann.game.locator('#results .results li').first().click();
      assert.deepEqual(await shown(), [true, true, true, false], 'the same press again brings the stars back');
      await ann.game.locator('#starsLine').fill('Half a line');
      await ann.game.locator('#results .results li').nth(3).click();
      await ann.game.locator('#results .results li').nth(3).click();
      assert.equal(await ann.game.locator('#starsLine').inputValue(), 'Half a line');
    }
    await done(ann);
  }));
});
test('a page of a long list never ends in the middle of a line', { timeout: 60000 }, async () => {
  const ann = await visit('Ann', 'i-pages-1');
  await pick(ann, 'mafia');
  // what a long evening leaves: twelve players and a recap of six nights
  await ann.inGame(() => {
    const step = n => `<section class="recap-step night"><h4>Night ${n}</h4><ul>${`<li>What somebody did, in night ${n}</li>`.repeat(3 + n % 3)}</ul></section>`;
    document.querySelector('#resultsBody').innerHTML = `<ol class="results">${'<li><span class="res-who"><b>Bot</b></span></li>'.repeat(12)}</ol><h3>Recap</h3><div class="recap-steps">${[1, 2, 3, 4, 5, 6].map(step).join('')}</div>`;
    // no game is over here, so the next message from the server would close the window
    Results.sync = () => {};
    document.querySelector('#results').classList.remove('hidden');
  });
  const nav = ann.game.locator('#results .dc-pages');
  await nav.waitFor();
  await fits(ann, 'the results');
  // the arrows are drawn once, not again and again
  const drawn = await ann.inGame(() => new Promise(done => {
    let n = 0;
    const seen = new MutationObserver(() => { n++; });
    seen.observe(document.querySelector('.res-more'), { attributes: true });
    setTimeout(() => { seen.disconnect(); done(n); }, 600);
  }));
  assert.ok(drawn < 5, `the pages were laid out ${drawn} times while nothing happened`);
  const shown = () => {
    const box = document.querySelector('.res-more'), r = box.getBoundingClientRect(), low = r.bottom - parseFloat(box.style.clipPath.split(' ')[2]);
    const steps = [...box.querySelectorAll('.recap-step')].map(e => e.getBoundingClientRect());
    return { whole: steps.map((s, i) => (s.top >= r.top - 7 && s.bottom <= low + 7 ? i : -1)).filter(i => i >= 0), cut: steps.filter(s => s.top < low - 1 && s.bottom > low + 7).length };
  };
  const seen = new Set();
  for (let turns = 0; ; turns++) {
    assert.ok(turns < 10, 'the pages never end');
    const page = await ann.inGame(shown);
    assert.equal(page.cut, 0, `page ${turns + 1} ends in the middle of a night`);
    page.whole.forEach(i => seen.add(i));
    if (await nav.locator('button').last().isDisabled()) break;
    if (turns % 2) await ann.game.locator('.res-more').hover().then(() => ann.mouse.wheel(0, 120)); else await nav.locator('button').last().click();
    await ann.waitForTimeout(350);
  }
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3, 4, 5], 'every night was on some page');
  // a text higher than a page is turned line by line: every word can be read, and none is cut
  await ann.turn('small-phone');
  await ann.inGame(() => { document.querySelector('#resultsBody').innerHTML = `<p>Before</p><p id="long">${Array.from({ length: 420 }, (_, i) => `word${i}`).join(' ')}</p><p>After</p>`; });
  await until(ann, () => innerWidth < innerHeight && document.querySelector('#results .dc-pages'), 'a long text got no pages');
  await ann.waitForTimeout(300);
  const words = () => {
    const box = document.querySelector('#resultsBody'), r = box.getBoundingClientRect(), low = r.bottom - parseFloat(box.style.clipPath.split(' ')[2]);
    const text = document.querySelector('#long').firstChild, out = [];
    for (const word of text.data.matchAll(/word(\d+)/g)) {
      const range = document.createRange();
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      const w = range.getBoundingClientRect(), middle = (w.top + w.bottom) / 2;
      if (w.top >= r.top - 3 && w.bottom <= low + 3) out.push(+word[1]); else if (middle > r.top && middle < low) return `${word[0]} is cut`;
    }
    return out;
  };
  const read = new Set();
  for (let turns = 0; ; turns++) {
    assert.ok(turns < 20, 'the pages of a long text never end');
    const page = await ann.inGame(words);
    assert.ok(Array.isArray(page), `page ${turns + 1} of a long text: ${page}`);
    page.forEach(n => read.add(n));
    if (await nav.locator('button').last().isDisabled()) break;
    await nav.locator('button').last().click();
    await ann.waitForTimeout(250);
  }
  assert.equal(read.size, 420, 'every word was on some page');
  await done(ann);
});

// On a phone the chat is behind a tab, so a message is read only once that tab is open
test('Mafia on a phone: a message behind another tab leaves a dot, and the chat opens at the newest one', { timeout: 60000 }, async () => {
  const ann = await visit('Ann', 'i-unread-1', { box: 'small-phone' });
  await pick(ann, 'mafia');
  await begin(ann, 5);
  await ann.game.locator('#revealCard').click();
  await ann.game.locator('#revealDone').click();
  await ann.inGame(() => { tab = 'chat'; renderTabs(); });
  const code = await ann.inGame(() => state.code);
  const write = (from, to) => server.room(code, (room, [first, last]) => {
    const bot = room.players.at(-1);
    for (let n = first; n <= last; n++) room.chat.town.push({ id: `m${n}`, from: bot.id, name: bot.name, text: `Message ${n}, long enough for a line of its own`, at: Date.now(), day: room.day, phase: room.phase });
    room.onChange(room);
  }, [from, to]);
  const dot = () => document.querySelectorAll('.game-tabs button')[2].classList.contains('new');
  assert.equal(await ann.inGame(dot), false, 'nothing is new yet');
  await write(1, 30);
  await until(ann, dot, 'no dot for thirty messages');
  assert.equal(await ann.inGame(() => chatSeen.town), 0, 'messages out of sight counted as read');
  // (a question to Ann may bring the table back in between, and a new phase another channel)
  const newest = n => {
    if (document.querySelector('#game').dataset.at !== '2') document.querySelectorAll('.game-tabs button')[2].click();
    if (chatChannel !== 'town') document.querySelector('[data-channel="town"]').click();
    const last = [...document.querySelectorAll('#chatList .bubble')].at(-1), box = document.querySelector('#chatList').getBoundingClientRect(), r = last?.getBoundingClientRect();
    return chatSeen.town === n && last.textContent.startsWith(`Message ${n},`) && r.top >= box.top && r.bottom <= box.bottom + 1 && !document.querySelectorAll('.game-tabs button')[2].classList.contains('new');
  };
  const reads = async n => { for (let i = 0; i < 50; i++) { if (await ann.inGame(newest, n)) return true; await ann.waitForTimeout(100); } return false; };
  assert.ok(await reads(30), 'the chat opened at old messages, or left them unread');
  await write(31, 33);
  assert.ok(await reads(33), 'the open chat stayed behind');
  await done(ann);
});

// The page itself didn't scroll, so nothing showed it: from seven cards on, the hand was below the window
test('Kingdoms: a hand of any size stays in the window', { timeout: 90000 }, async () => {
  await Promise.all([['laptop', 3], ['monitor', 6], ['phone', 6], ['small-phone', 6], ['sideways', 6]].map(async ([box, bots]) => {
    const ann = await visit('Ann', `i-hand-${box}`, { box });
    await pick(ann, 'cit');
    await begin(ann, bots);
    await ann.inGame(() => { for (const o of document.querySelectorAll('.overlay')) o.classList.add('hidden'); });
    const [code, id] = await ann.inGame(() => [state.code, state.me.id]);
    for (const size of [4, 7, 10]) {
      // on a phone the cards come while she reads the log
      await ann.inGame(() => { const last = [...document.querySelectorAll('.game-tabs button')].at(-1); if (last?.checkVisibility()) last.click(); });
      await server.room(code, (room, [id, n]) => { const { hand, city } = room.gp(id); hand.push(...room.draw(n - hand.length)); if (n > 4) city.push(...room.draw(2)); room.onChange(room); }, [id, size]);
      await until(ann, `document.querySelectorAll('#myBoard .hand .card-btn').length === ${size}`, `${box}: never got ${size} cards`);
      await ann.inGame(() => document.querySelector('.game-tabs button')?.click());
      const fits = () => { const low = document.querySelector('#myBoard').getBoundingClientRect().bottom; return low <= innerHeight + 1 && [...document.querySelectorAll('#cities .dcard, #myBoard .hand .card-btn')].every(c => !c.checkVisibility() || c.getBoundingClientRect().right <= innerWidth && c.getBoundingClientRect().bottom <= c.closest('.opp, .my-board').getBoundingClientRect().bottom + 1); };
      await until(ann, fits, `${box}: ${size} cards don't fit with ${bots + 1} players`);
    }
    // a font that comes late takes room from the hand, while the board keeps its size. The cards follow at
    // once, not at the next move, which may be her own
    await quiet(ann);
    const over = await ann.inGame(async () => {
      const style = document.createElement('style');
      style.textContent = '#myBoard .hand { margin-top: 12px !important; }';
      document.head.append(style);
      const over = () => { const low = document.querySelector('#myBoard .hand').getBoundingClientRect().bottom; return [...document.querySelectorAll('#myBoard .hand .card-btn')].filter(c => c.getBoundingClientRect().bottom > low + 1).length; };
      for (let i = 0; i < 20 && over(); i++) await new Promise(requestAnimationFrame);
      return over();
    });
    assert.equal(over, 0, `${box}: cards below the hand's place after it got lower`);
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
