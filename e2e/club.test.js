'use strict';

// A whole competitive game of Mafia (public/club.js): two people and eight bots, every move of the
// people made by pressing what's on the page. The server skips the bots' speeches and the news, and
// ends a step that nobody has anything left to do in, as its clock would.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
test.before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
test.after(async () => { await browser?.close(); await server?.stop(); });

const fits = async (page, where) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${where}: nothing sticks out sideways`);
const step = page => page.evaluate(() => [state.club.stage, state.club.day, state.club.turn, state.club.vote ? `${state.club.vote.round}.${state.club.vote.index}` : ''].join(':'));

// On a busy machine Firefox's driver sometimes reports a press that never reached the page
// (issue 152). So what counts is the page's answer, and without one the press is repeated.
const press = async (p, sel, answered) => {
  let error = null;
  for (let i = 0; i < 6; i++) {
    error = await p.click(sel, { timeout: 5000 }).then(() => null, e => e.message);
    if (await p.waitForFunction(answered, null, { timeout: 2000 }).then(() => true, () => false)) return;
  }
  assert.fail(`${sel} was pressed again and again without an answer${error ? `: ${error}` : ''}`);
};

// What a player would press next, or null. The Don names the players 1 to 5 who aren't Mafia and
// shoots them in that order; both people nominate and check bots only, so they stay in the game.
const nextPress = () => {
  const BOT = state.players.filter(p => p.bot).map(p => `#phasePanel [data-pick][data-to="${p.id}"]`).join();
  const g = state.club, on = sel => [...document.querySelectorAll(sel)].find(b => !b.disabled && b.getClientRects().length);
  const mine = document.querySelector('#phasePanel');
  let b = null;
  if (g.stage === 'plan') b = g.plan && state.me.role === 'don' && g.plan.length < 5 ? on('#phasePanel [data-list]:not(.on)') : on('#phasePanel [data-club="done"]');
  else if (g.stage === 'shot' && !g.shot) b = [...g.plan || []].filter(id => state.players.find(p => p.id === id).alive).map(id => on(`#phasePanel [data-club="shoot"][data-to="${id}"]`))[0];
  else if (g.stage === 'speech' && g.turn === state.me.id && !g.nominated.some(x => x.by === state.me.id)) b = on('[data-club="nominate"]') || on(BOT) || on('[data-club="endTurn"]');
  else if (g.stage === 'best' && g.turn === state.me.id && !(g.best && g.best.ids.length === 2)) b = on('#phasePanel [data-list]:not(.on)');
  else b = on('[data-club="check"]') || on(BOT) || on('[data-club="castVote"]') || on('[data-club="liftVote"]') || on('[data-club="endTurn"]');
  if (!b || !mine.contains(b)) return null;
  const { club, pick, list, to } = b.dataset;
  return `#phasePanel ${club ? `[data-club="${club}"]` : pick ? '[data-pick]' : `[data-list="${list}"]`}${to ? `[data-to="${to}"]` : ''}${b.dataset.yes ? '[data-yes]' : ''}`;
};

const looks = [
  { name: 'computer and phone, in English', first: 'desktop', second: 'phone', locale: 'en-US', button: 'Competitive table for ten', winner: /wins!|draw/i },
  { name: 'phone and computer, in Russian', first: 'phone', second: 'desktop', locale: 'ru-RU', button: 'Спортивный стол на десятерых', winner: /Победа|Ничья/ },
];
test('competitive Mafia', async t => {
  // one after the other: with six windows at once they take the focus from each other, and what's held is let go
  for (const look of looks) await t.test(look.name, { timeout: 240000 }, async () => {
    const tag = look.locale.slice(0, 2);
    const [don, sheriff, watcher] = await Promise.all([['Ann', look.first], ['Ben', look.second], ['Wes', 'desktop']]
      .map(([n, size]) => guest(browser, server, n + tag, size, { reducedMotion: 'reduce', locale: look.locale })));
    const everyone = [don, sheriff, watcher];

    // the lobby: the button on the game's page opens it in this mode
    await don.goto(`${server.url}/mafia/`);
    await don.locator('#clubBtn').waitFor();
    await clearDialogs(don);
    assert.equal(await don.textContent('#clubBtn'), look.button);
    await don.click('#clubBtn');
    await don.locator('#lobby').waitFor();
    const code = (await don.textContent('#topCode')).trim();
    // the invitation seats a player at once; who wants to watch types the code on the game's page
    await sheriff.goto(`${server.url}/mafia/?room=${code}`);
    await watcher.goto(`${server.url}/mafia/`);
    await watcher.locator('#joinCode').waitFor();
    await clearDialogs(watcher);
    await watcher.fill('#joinCode', code);
    await watcher.click('#watchBtn');
    for (const p of [sheriff, watcher]) {
      await p.locator('#lobby').waitFor();
      await clearDialogs(p);
    }
    assert.equal(await sheriff.locator('#gameMode [data-mode="club"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await sheriff.locator('#gameMode [data-mode="casual"]').isDisabled(), true, 'only the host changes the mode');
    assert.equal(await don.locator('#startBtn').isDisabled(), true, 'not with two players');
    await don.click('#fillBots');
    await don.waitForFunction(() => state.players.length === 10);
    for (const p of everyone) await fits(p, 'the lobby');
    await don.click('#startBtn');
    await Promise.all(everyone.map(p => p.locator('#game').waitFor()));

    // the two people get the roles this test is about
    await server.room(code, room => {
      for (const [name, role] of [['Ann', 'don'], ['Ben', 'sheriff']]) {
        const me = room.players.find(p => p.name.startsWith(name)), other = room.players.find(p => p.role === role);
        [me.role, other.role] = [other.role, me.role];
      }
      room.touch();
    });
    await don.waitForFunction(() => state.me.role === 'don');
    await sheriff.waitForFunction(() => state.me.role === 'sheriff');
    for (const p of [don, sheriff]) {
      await press(p, '#revealCard', () => document.querySelector('#revealCard').classList.contains('flipped'));
      await press(p, '#revealDone', () => document.querySelector('#reveal').classList.contains('hidden'));
    }

    // whose roles a page knows, in the data and on the seats
    const known = p => p.evaluate(() => ({
      data: state.players.filter(x => x.role && x.id !== state.me.id).map(x => x.role).sort(),
      seats: document.querySelectorAll('#table .seat .tag.mafia, #table .seat .tag.town').length,
      pieces: tableView().players.filter(x => x.role).length,
      allies: state.club.plan ? 'plan' : '',
    }));
    const secret = async when => {
      assert.deepEqual((await known(don)).data, ['mafia', 'mafia'], `${when}: the Don knows the two Mafia`);
      for (const p of [sheriff, watcher]) {
        const k = await known(p);
        assert.deepEqual([k.data, k.pieces, k.allies], [[], 0, ''], `${when}: nobody else knows a role`);
      }
      // who sits next to a player sees the page too: nothing on it gives a side away by itself
      for (const p of everyone) assert.equal((await known(p)).seats, 0, `${when}: no seat shows a role or a check`);
    };
    // the role card, and the answer of a check, tell only while they're held
    const held = async (p, sel, look) => {
      const tab = of => p.evaluate(([sel, of]) => { // on a phone it lies under a tab
        const nav = document.querySelector('.game-tabs');
        if (nav.checkVisibility()) nav.children[of ?? document.querySelector(sel).closest('[data-of]').dataset.of].click();
      }, [sel, of]);
      await tab();
      const closed = await look();
      // here too the page's answer counts, and it can take a moment
      const until = async (open, act) => {
        for (let i = 0; i < 4 && !!(await look()) !== open; i++) {
          await act();
          for (let j = 0; j < 20 && !!(await look()) !== open; j++) await p.waitForTimeout(50);
        }
        return look();
      };
      const open = await until(true, async () => { await p.hover(sel); await p.mouse.up(); await p.mouse.down(); }); // hover waits until it stands still
      const again = await until(false, () => p.mouse.up());
      await tab(0);
      return [closed, open, again];
    };
    await secret('the deal');
    const mates = await held(don, '#roleCard', () => don.locator('#roleCard .allies .club-no').count());
    assert.deepEqual(mates, [0, 2, 0], 'the Don sees the two Mafia on the held role card only');

    const seen = new Set(), pressed = new Set();
    let last = '', since = Date.now();
    while (true) {
      const now = await step(don), stage = now.split(':')[0];
      if (stage === 'over') break;
      if (now !== last) { last = now; since = Date.now(); }
      if (!seen.has(stage)) {
        seen.add(stage);
        await secret(stage);
        for (const p of everyone) await fits(p, stage);
      }
      let busy = false;
      for (const p of [don, sheriff]) {
        const sel = await p.evaluate(nextPress);
        if (!sel) continue;
        busy = true;
        // a step can end by its clock just before the press; three pages at once take their time on a slow machine
        const error = await p.click(sel, { timeout: 8000 }).then(() => null, e => e.message);
        if (error && await step(don) === now) assert.fail(`${sel} can't be pressed during ${now}: ${error}`);
        const check = sel.includes('"check"');
        const done = !error && (!check || await p.locator('#phasePanel [data-peek]').waitFor({ timeout: 3000 }).then(() => true, () => false)); // no answer: the next round presses again
        if (done && check && !pressed.has('check')) {
          const answer = await held(p, '#phasePanel [data-peek]', () => p.locator('#phasePanel [data-peek] b').isVisible());
          assert.deepEqual(answer, [false, true, false], 'the answer of a check shows while it is held');
          assert.deepEqual(await held(p, '#roleCard', () => p.locator('#roleCard .club-notes li').count()), [0, 1, 0], 'and stays on the role card');
          assert.match(await p.evaluate(() => Club.plain(clubName({ n: 7, name: 'Bot Clara' }))), /^Bot Clara \((seat|место) 7\)$/);
        }
        if (done) pressed.add(sel.match(/data-(?:club|pick|list)(?:="(\w+)")?/)[1] || 'pick');
      }
      if (!busy) await server.room(code, (room, wait) => {
        const c = room.club, p = room.player(c.s.turn);
        if (p ? p.bot : c.s.stage === 'news' || wait) c.next();
      }, Date.now() - since > 2500);
      assert.ok(Date.now() - since < 20000, `the game got stuck: ${now}`);
      await don.waitForTimeout(60);
    }
    for (const s of ['speech', 'shot', 'checks', 'news']) assert.ok(seen.has(s), `the game had a ${s}`);
    for (const s of ['setPlan', 'done', 'pick', 'nominate', 'endTurn', 'shoot', 'check']) assert.ok(pressed.has(s), `${s} was pressed, not only ${[...pressed]}`);

    // the end: all ten with their roles, the points and the story of the game
    for (const p of everyone) {
      await p.locator('#results .results li').nth(9).waitFor();
      assert.doesNotMatch(await p.evaluate(() => document.body.innerText + document.body.innerHTML), /[\uE000-\uE002]/, 'every name was drawn');
      assert.match(await p.locator('#results h2').first().textContent(), look.winner);
      assert.ok(await p.locator('#results .recap-step.night').count());
      assert.deepEqual(await p.evaluate(() => state.players.map(x => x.role).sort().join()), 'citizen,citizen,citizen,citizen,citizen,citizen,don,mafia,mafia,sheriff');
      await fits(p, 'the results');
    }
    const checked = await sheriff.evaluate(() => state.club.checks.filter(c => c.by === state.me.id).every(c => c.yes === ['don', 'mafia'].includes(state.players.find(p => p.id === c.target).role)));
    assert.equal(checked, true, 'what the Sheriff was told is true');

    // back in the lobby the mode is still chosen
    await don.click('#results button.primary');
    await sheriff.locator('#lobby').waitFor();
    assert.equal(await sheriff.locator('#gameMode [data-mode="club"]').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(everyone.flatMap(p => p.errors), [], 'script errors on the page');
    await Promise.all(everyone.map(p => p.context().close()));
  });
});
