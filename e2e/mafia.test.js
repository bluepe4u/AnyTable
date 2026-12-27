'use strict';

// Whole games of Mafia, every move made by pressing what's on the page, with and without 3D.
// It also checks what a player could learn about the others from their own page.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
// Keep compositing asynchronous but rasterize ordinary page content on the CPU.
// Let Chromium check button positions between slow SwiftShader frames (#63).
test.before(async () => {
  const args = [
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-rasterization',
    '--disable-gpu-vsync', '--disable-frame-rate-limit',
  ];
  [browser, server] = await Promise.all([chromium.launch({ args }), startServer()]);
});
test.after(async () => { await browser?.close(); await server?.stop(); });

const FIRST = { flat: '', '3d': '&3d' };
async function open(size, look, locale) {
  const names = ['Ann', 'Ben', 'Cat', 'Dan', 'Eve'].map(n => `${n}${size[0]}${look[0]}`);
  const pages = await Promise.all(names.map(n => guest(browser, server, n, size, { reducedMotion: 'reduce', locale })));
  for (const p of pages) { p.asked = []; p.on('request', r => p.asked.push(new URL(r.url()).pathname)); }
  const [host, ...others] = pages;
  await host.goto(`${server.url}/mafia/?x${FIRST[look]}`); // only the host's page draws in 3D: the processor does the work here
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.click('#createBtn');
  await host.locator('#lobby').waitFor();
  const code = (await host.textContent('#topCode')).trim();
  for (const p of others) {
    await p.goto(`${server.url}/mafia/?room=${code}&join=1`);
    await p.locator('#lobby').waitFor();
    await clearDialogs(p);
  }
  await host.waitForFunction(() => state.players.length === 5);
  await host.evaluate(() => send('settings', { roleCounts: { mafia: 1, cop: 1, doctor: 1, hooker: 1 } }));
  await host.click('#startBtn');
  await Promise.all(pages.map(p => p.locator('#game').waitFor()));
  return pages;
}

// What a player would press next. The living vote for `out`, who votes for the first other player.
const nextPress = out => {
  const on = sel => { const b = document.querySelector(sel); return b && !b.disabled && b.getClientRects().length ? sel : null; };
  if (state.phase === 'night' && state.night.hasAction && !state.night.myTarget) return on('[data-night]');
  if (state.phase === 'speech') return on('#endSpeech');
  if (state.phase === 'vote' && state.me.alive && !state.votes[state.me.id]) return on(`[data-vote="${out}"]`) || on('[data-vote]');
  return null;
};

// With all 15 pages sharing SwiftShader the 3D host went 24.8 s without a timer
// callback, versus 7.6 s with five (#63). Use the same order here and in Playwright.
test('whole games', async t => {
  const games = [['desktop', 'flat', 'en-US'], ['phone', 'flat', 'ru-RU'], ['desktop', '3d', 'en-US']];
  for (const [size, look, locale] of games) await t.test(`${size}, ${look}, ${locale}: played to the end, and nobody's role shows early`, { timeout: 240000 }, async () => {
    const pages = await open(size, look, locale), [host] = pages;
    // has-3d means the canvas is attached. The first desktop frame hides the game tags.
    if (look === '3d') await host.locator('#table.has-3d:has(.game-tags[hidden])').waitFor({ timeout: 60000 });
    else assert.equal(await host.locator('#table.has-3d').count(), 0);

    // each player looks at their own card
    for (const p of pages) { await p.click('#revealCard'); await p.click('#revealDone'); }
    const seen = await Promise.all(pages.map(p => p.evaluate(() => ({
      role: state.me.role,
      pieces: tableView().players.map(x => x.role), // what the table may draw
      tags: [...document.querySelectorAll('#table .tag.mafia, #table .tag.town, #table img[src*="role-"]')].length,
      colours: Object.fromEntries(tableView().players.map(x => [x.id, x.paint])),
    }))));
    for (const s of seen) {
      assert.deepEqual(s.pieces, Array(5).fill(null));
      assert.equal(s.tags, 0);
      assert.deepEqual(s.colours, seen[0].colours, 'everyone sees the same colours');
    }
    // a narrower window (or a turned tablet) moves the table above the player cards, and the pieces go with it
    if (look === '3d') {
      const { width, height } = host.viewportSize();
      const fits = wide => host.waitForFunction(wide => {
        const t = document.querySelector('#table'), canvas = t.querySelector('canvas');
        // CSS resizes first. At this viewport's 1x scale the next frame sizes the buffer to match.
        if (seatsAround() !== wide || !canvas || canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) return false;
        const room = wide ? t.clientHeight : parseFloat(getComputedStyle(t).paddingTop);
        return state.players.every(p => { const at = MafiaTable.point(p.id); return at && at.x > 0 && at.x < t.clientWidth && at.y - at.h >= 0 && at.y + at.h <= room; });
      }, wide, { timeout: 15000 });
      await fits(true);
      await host.setViewportSize({ width: 800, height: 900 }); await fits(false);
      await host.setViewportSize({ width, height }); await fits(true);
    }
    // the files a page asks for are the same whatever the role
    const pictures = pages.map(p => [...new Set(p.asked.filter(u => u.includes('/stills/role-')))].sort());
    for (const list of pictures) assert.deepEqual(list, ['citizen', 'cop', 'doctor', 'hooker', 'mafia'].map(r => `/ds/stills/role-${r}.webp`));

    const mafia = await pages[seen.findIndex(s => s.role === 'mafia')].evaluate(() => state.me.id);
    let calm = 0;
    while (await host.evaluate(() => state.phase !== 'ended')) {
      let pressed = false;
      for (const p of pages) {
        const sel = await p.evaluate(nextPress, mafia);
        if (!sel) continue;
        await p.click(sel, { timeout: 5000 }); pressed = true;
        // wait until the server has taken it, or the same button would be pressed twice
        for (let i = 0; await p.evaluate(nextPress, mafia) === sel; i++) { assert.ok(i < 100, `${sel} did nothing`); await p.waitForTimeout(50); }
      }
      calm = pressed ? 0 : calm + 1;
      assert.ok(calm < 100, `the game got stuck: ${await host.evaluate(() => `${state.phase} ${state.day}`)}`);
      if (!pressed) await host.waitForTimeout(100);
    }
    for (const p of pages) await p.locator('#results .results li').nth(4).waitFor(); // who won and everyone's role
    assert.deepEqual((await host.evaluate(() => tableView().players.map(x => x.role))).sort(), ['citizen', 'cop', 'doctor', 'hooker', 'mafia']);
    assert.equal(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing sticks out sideways');
    await host.click('#resultsClose');
    await host.click('#saveClose'); // guests are offered an account a moment after a game

    // a reload brings the same table back, and the host can take everyone to the lobby again
    await host.goto(`${host.url()}${FIRST[look]}`); // the page takes ?3d out of its address
    await host.locator('[data-results]').waitFor();
    if (look === '3d') await host.locator('#table.has-3d').waitFor({ timeout: 60000 });
    await host.click('#restartBtn');
    await Promise.all(pages.map(p => p.locator('#lobby').waitFor()));
    if (look === '3d') await host.locator('.table-stage.has-3d[data-stage="lobby"]').waitFor({ timeout: 60000 });
    assert.equal(await host.evaluate(() => document.body.style.getPropertyValue('--floor')), '');
    assert.deepEqual(pages.flatMap(p => p.errors), [], 'script errors on the page');
    await Promise.all(pages.map(p => p.context().close()));
  });
});
