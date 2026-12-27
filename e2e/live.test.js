'use strict';

// The stream picture: the link from the settings, opened the way OBS does, during a real game.
// What the server sends to it is checked in test/live.test.js. PICTURES=<folder> also keeps pictures.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, clearDialogs, guest } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

const picture = (page, name) => process.env.PICTURES && page.screenshot({ path: path.join(process.env.PICTURES, `${name}.png`) });

// a browser source: OBS puts this style on every page
async function obs(link, viewport = { width: 1920, height: 1080 }) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(link);
  await page.addStyleTag({ content: 'body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }' });
  return page;
}

async function streamer(name) {
  const page = await guest(browser, server, name, 'desktop', { reducedMotion: 'reduce' });
  await page.context().addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
  });
  await page.goto(`${server.url}/mafia/`);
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

test('Home and a new room: what happens in the old one reaches neither the page nor the picture', async () => {
  const [{ page, link }, friend] = await Promise.all([streamer('Streamer three'), guest(browser, server, 'Friend', 'desktop', { reducedMotion: 'reduce' })]);
  const live = await obs(link);
  await page.click('#liveClose');
  await page.click('#createBtn');
  await page.locator('#lobby').waitFor();
  await clearDialogs(page);
  const old = await page.evaluate(() => state.code);
  await friend.goto(`${server.url}/mafia/?room=${old}&join=1`);
  await friend.locator('#lobby').waitFor();
  await live.waitForFunction(() => view && view.players.length === 2);

  await page.evaluate(() => $('#homeBtn').click());
  await page.locator('#createBtn').waitFor();
  await page.evaluate(() => send('create'));
  await page.waitForFunction(code => state.code !== code, old);
  await live.waitForFunction(() => view && view.players.length === 1);
  await friend.waitForFunction(() => !state.players[0].connected); // the old seat is empty
  await friend.evaluate(() => send('chat', { channel: 'town', text: 'where are you?' }));
  await friend.waitForFunction(() => state.chat.town.length === 1);
  await page.evaluate(() => send('ready', { ready: true })); // an answer from the server: anything sent before it is here
  assert.equal(await page.evaluate(code => state.code !== code && !!state.me, old), true, 'the page stays in the new room');
  assert.equal(await live.evaluate(() => view.players.length), 1, 'so does the picture');
  await Promise.all([live, page, friend].map(p => p.context().close()));
});

// the longest names, a full table and every vote on one player, in the sizes OBS is used with
for (const [width, height] of [[1920, 1080], [1280, 720], [800, 600]]) {
  for (const lang of ['en', 'ru']) {
    test(`a full table is readable at ${width}x${height}, ${lang}`, async () => {
      const page = await obs(`${server.url}/live/?lang=${lang}#wrong`, { width, height });
      await page.locator('#stage[data-phase="gone"]').waitFor();
      const show = change => page.evaluate(({ change: c }) => {
        const names = ['Александра Великая', 'WWWWWWWWWWWWWWWWWWWW', 'Mo', 'Maximilian the Third', 'Bo', 'Константин Невский', 'Eva', 'Christopher Robinson', 'Ян', 'Wilhelmina Winterbottom'.slice(0, 20), 'Li', 'Аполлинария Иванова'];
        view = {
          game: 'mafia', phase: 'vote', day: 3, family: false, until: Date.now() + 200000, seconds: 360, winner: null,
          players: names.map((name, seat) => ({ seat, name, alive: seat !== 4, online: true, streamer: seat === 0, avatar: `/bots/${seat % 11 + 1}.svg`, role: null })),
          story: Array.from({ length: 8 }, (_, i) => ({ day: 1 + (i >> 1), key: i % 2 ? 'log.votedOut' : 'log.morningKilled', params: { name: names[i], role: null } })),
          votes: names.map((_, from) => ({ from, to: from === 9 ? 1 : 9 })), ...c,
        };
        draw(null);
        const box = e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, text: e.innerText }; };
        return {
          plates: [...document.querySelectorAll('.plate')].map(box), size: Math.min(...[...document.querySelectorAll('.name')].map(e => parseFloat(getComputedStyle(e).fontSize))),
          texts: ['#title', '#sub'].map(s => box(document.querySelector(s))), banner: box(document.querySelector('.banner')),
          story: getComputedStyle(document.querySelector('aside')).display === 'none' ? null : box(document.querySelector('#story')),
        };
      }, { change });
      for (const change of [{}, { phase: 'speech', votes: undefined, speaker: 1, next: 3 }]) {
        const { plates, texts, banner, story, size } = await show(change);
        assert.equal(plates.length, 12);
        for (const p of plates) assert.ok(p.x >= 0 && p.r <= width && p.y >= banner.b && p.b <= height, `on the picture: ${JSON.stringify(p)}`);
        for (const a of plates) for (const b of plates) assert.ok(a === b || a.r <= b.x || b.r <= a.x || a.b <= b.y || b.b <= a.y, `${a.text} covers ${b.text}`);
        for (const text of texts) assert.ok(text.r <= banner.r && text.b <= banner.b, `${text.text} fits`);
        // letters of at least 18 pixels on a 1080p picture
        assert.ok(size >= Math.floor(height * 18 / 1080), `the smallest name is ${size}px`);
        // the camera's corner: a quarter of the width, 16:9
        if (story) assert.ok(story.b <= height - width / 4 * 9 / 16, 'the corner for the camera is free');
      }
      await picture(page, `live-full-${width}-${lang}`);
      assert.deepEqual(page.errors, []);
      await page.context().close();
    });
  }
}
