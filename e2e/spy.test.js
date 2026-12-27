'use strict';

// "Find the spy" in real browsers: a whole game through the screen, and what other people could
// see on a player's screen.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server, table = 0;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

// guests in a running game; pages[0] is the host
async function play(count, { size = 'desktop', options, rounds = 1 } = {}) {
  table += 1;
  const pages = await Promise.all(Array.from({ length: count }, (_, i) => guest(browser, server, `S${table}${'abcdefgh'[i]}`, size, options)));
  const [host, ...others] = pages;
  await host.goto(`${server.url}/spy/`);
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.click('#createBtn');
  await host.locator('#lobby').waitFor();
  const code = (await host.textContent('#topCode')).trim();
  for (const p of others) {
    await p.goto(`${server.url}/spy/?room=${code}&join=1`);
    await p.locator('#lobby').waitFor();
    await clearDialogs(p);
  }
  await host.click('#openRules');
  await host.fill('#roundsInput', String(rounds));
  await host.locator('#roundsInput').blur();
  await host.waitForFunction(n => state.settings.rounds === n, rounds);
  await host.click('#houseClose');
  await clearDialogs(host);
  await host.click('#startBtn');
  for (const p of pages) await p.locator('#game').waitFor();
  const ids = await Promise.all(pages.map(p => p.evaluate(() => state.me.id)));
  const spies = await Promise.all(pages.map(p => p.evaluate(() => !!state.game.card.spy)));
  return {
    pages, ids, code,
    at: id => pages[ids.indexOf(id)],
    spy: pages[spies.indexOf(true)],
    town: pages.filter((_, i) => !spies[i]),
    async close() {
      const errors = pages.flatMap(p => p.errors);
      await Promise.all(pages.map(p => p.context().close()));
      assert.deepEqual(errors, [], 'script errors on the page');
    },
  };
}
const stage = (p, s) => p.locator(`#game[data-stage="${s}"]`).waitFor();
const confirm = p => p.click('#askBox:not(.hidden) button.primary, #askBox:not(.hidden) button.danger');

test('spy: a round of questions, a failed accusation, the spy names the location, and back to the lobby', async () => {
  const g = await play(4);
  const [host] = g.pages;
  // the asker presses a seat at the table, and the question moves on
  const asker = await host.evaluate(() => state.game.round.asker);
  const next = g.ids.find(id => id !== asker);
  await g.at(asker).click(`#spySeats [data-pid="${next}"]`);
  await host.locator(`#spySeats .asking[data-pid="${next}"]`).waitFor();
  assert.equal(await g.at(next).locator(`[data-ask="${asker}"]`).count(), 0, 'no asking straight back');

  // an accusation that not everyone agrees with
  const by = g.at(g.ids[1]);
  await by.click('#accuseBtn');
  await by.click(`[data-accuse="${g.ids[2]}"]`);
  await confirm(by);
  await stage(host, 'accuse');
  assert.equal(await g.at(g.ids[2]).locator('#voteYes').count(), 0, 'the accused has no vote');
  await host.click('#voteNo');
  await host.locator(`#spySeats .no[data-pid="${g.ids[0]}"]`).waitFor();
  await g.at(g.ids[3]).click('#voteYes');
  await stage(host, 'talk');
  assert.equal(await by.locator('#accuseBtn').count(), 0, 'one accusation per round');

  // the spy names the right place
  const place = await g.town[0].evaluate(() => state.game.card.location);
  await g.spy.click('#nameBtn');
  await g.spy.click(`[data-guess="${place}"]`);
  await confirm(g.spy);
  for (const p of g.pages) await stage(p, 'reveal');
  assert.equal(await host.locator('#spySeats .spy').count(), 1);
  await host.click('#nextBtn');
  await stage(host, 'ended');
  // the window with the results opens for everyone; only the host can take them back
  for (const p of g.pages) await p.locator('#results .results li').nth(3).waitFor();
  const guest = g.pages[1];
  assert.equal(await guest.locator('[data-to-lobby]').count(), 0);
  await guest.locator('#resultsFoot').getByText(/^Waiting for/).waitFor();
  await guest.click('#resultsClose');
  await guest.click('[data-results]');
  await guest.locator('#results').waitFor();
  await host.locator('#acctNudge, .overlay:not(.hidden)').first().waitFor({ timeout: 3000 }).catch(() => {});
  await host.evaluate(() => { for (const el of document.querySelectorAll('.overlay')) el.classList.add('hidden'); });
  await host.click('#restartBtn');
  await host.locator('#lobby').waitFor();
  await guest.locator('#results').waitFor({ state: 'hidden' });
  await g.close();
});

test('spy: when the player asking leaves, the next one asks', async () => {
  const g = await play(4);
  const asker = await g.pages[0].evaluate(() => state.game.round.asker);
  const gone = g.at(asker), here = g.pages.filter(p => p !== gone), name = await gone.evaluate(() => state.me.name);
  await gone.click('#leaveBtn');
  await confirm(gone);
  await gone.locator('#home').waitFor();
  for (const p of here) await p.locator('#stagePanel').getByText(`${name} is away. In a moment`).waitFor();
  await here[0].waitForFunction(id => state.game.round.asker !== id, asker, { timeout: 25000 });
  const next = await here[0].evaluate(() => state.game.round.asker);
  assert.ok(g.ids.includes(next));
  for (const p of here) await p.locator('#stagePanel').getByText(`${name} is away, so`).waitFor();
  const other = g.ids.find(id => id !== next && id !== asker);
  await g.at(next).click(`#spySeats [data-pid="${other}"]`);
  await here[0].locator(`#spySeats .asking[data-pid="${other}"]`).waitFor();
  await g.close();
});

test("spy: until the end of the round nothing on a screen or in a request says who the spy is", async () => {
  const g = await play(4);
  const seen = async p => p.evaluate(() => ({
    card: document.querySelector('.spy-card-box').outerHTML, // yours, face down
    secrets: ['spy', 'location', 'roles'].filter(k => state.game.round[k] !== undefined),
    marked: document.querySelectorAll('#game :is(.spy, .answer, .tag.mafia)').length,
    files: [...new Set(performance.getEntriesByType('resource').map(r => new URL(r.name)).filter(u => !/^\/(socket\.io|api|qr)/.test(u.pathname)).map(u => u.pathname))].sort(),
  }));
  const spy = await seen(g.spy);
  for (const p of g.town) {
    const other = await seen(p);
    assert.equal(other.card, spy.card);
    assert.deepEqual(other.secrets, []);
    assert.equal(other.marked, 0);
  }
  assert.deepEqual(spy.files.filter(f => /spy|role|location/i.test(f) && !/^\/(spy\/|ds\/stills\/)/.test(f)), []);
  // the button for the spy is there for everyone, and does nothing for the others
  await g.town[0].click('#nameBtn');
  assert.ok(await g.town[0].locator('#guessSheet').evaluate(el => el.classList.contains('hidden')));
  await g.close();
});

for (const [width, height] of [[390, 844], [320, 568], [844, 390]]) {
  test(`spy: your card and the buttons fit a ${width}×${height} phone in Russian`, async () => {
    const g = await play(3, { size: 'phone', options: { locale: 'ru-RU', viewport: { width, height } } });
    const [host] = g.pages;
    const over = () => host.evaluate(w => Math.max(innerWidth, document.documentElement.scrollWidth) - w, width);
    assert.equal(await over(), 0);
    const box = await host.locator('#spyCard').boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= height, 'the card is within reach');
    await host.locator('#spyCard').dispatchEvent('keydown', { key: ' ' });
    await host.locator('#spyCard.open .card-big').waitFor();
    const open = await host.locator('#spyCard').boundingBox();
    assert.ok(open.y >= 0 && open.y + open.height <= height, 'the open card fits');
    await host.locator('#spyCard').dispatchEvent('keyup', { key: ' ' });
    assert.equal(await host.locator('#spyCard .card-big').count(), 0, 'hidden again');
    await g.spy.click('#nameBtn');
    await g.spy.click('[data-guess] >> nth=0');
    await confirm(g.spy);
    await stage(host, 'reveal');
    assert.equal(await over(), 0);
    await g.close();
  });
}
