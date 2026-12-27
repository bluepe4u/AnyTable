'use strict';

// The voice chat with real sound: Chromium's pretend microphone beeps, and the browsers count what
// arrives from each player. Only Chromium has such a microphone here, so the other two run what
// doesn't need one.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

const SOUND = (process.argv[3] || 'chromium') === 'chromium'; // node-suite.js says which browser it is
let browser, server;
before(async () => {
  [browser, server] = await Promise.all([
    chromium.launch(SOUND ? { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } : {}),
    startServer(),
  ]);
});
after(async () => { await browser?.close(); await server?.stop(); });

const until = async (what, fn, ms = 15000) => {
  for (const end = Date.now() + ms; ;) {
    const got = await fn();
    if (got) return got;
    if (Date.now() > end) assert.fail(`waited in vain: ${what}`);
    await new Promise(r => setTimeout(r, 100));
  }
};
const idOf = page => page.evaluate(() => state.me.id);
const heard = (page, id) => page.evaluate(async pid => (await Voice.status()).find(p => p.pid === pid)?.received || 0, id);
// does sound from `from` arrive at `at` right now?
async function hears(at, from, ms = 1200) {
  const id = await idOf(from);
  const a = await heard(at, id);
  await at.waitForTimeout(ms);
  return (await heard(at, id)) - a > 500;
}
const talk = (page, on) => page.evaluate(x => Voice.press(x), on);
const connected = (page, n) => until(`${n} connections`, () => page.evaluate(async k => { const s = await Voice.status(); return s.length === k && s.every(p => p.state === 'connected'); }, n));

async function lobby(game, count, options = {}) {
  const pages = await Promise.all(Array.from({ length: count }, (_, i) => guest(browser, server, `${game}V${i}`, 'desktop', { reducedMotion: 'reduce', ...options })));
  const [host, ...others] = pages;
  await host.goto(`${server.url}/${game}/`);
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.click('#createBtn');
  await host.locator('#lobby').waitFor();
  const code = (await host.textContent('#topCode')).trim();
  await Promise.all(others.map(async p => { await p.goto(`${server.url}/${game}/?room=${code}&join=1`); await p.locator('#lobby').waitFor(); }));
  for (const p of pages) await clearDialogs(p);
  return { pages, code };
}
const joinVoice = async page => { await page.locator('.voice-join').click(); await page.locator('.voice-talk').waitFor({ state: 'attached' }); };
const close = pages => {
  assert.deepEqual(pages.flatMap(p => p.errors), [], 'script errors on the page');
  return Promise.all(pages.map(p => p.context().close()));
};

test('players hear each other only while someone talks, also after a lost connection', { skip: !SOUND }, async () => {
  const { pages } = await lobby('tycoon', 3);
  const [a, b, c] = pages;
  await joinVoice(a);
  await joinVoice(b);
  await Promise.all([connected(a, 1), connected(b, 1)]);
  assert.equal(await hears(b, a), false, 'nothing is sent while nobody talks');
  await b.evaluate(() => { const { duck } = Sounds; window.ducked = false; Sounds.duck = on => { ducked = on; duck(on); }; });
  await talk(a, true);
  assert.equal(await hears(b, a), true);
  await b.waitForFunction(() => ducked); // the game's sounds make room
  await b.waitForFunction(id => [...document.querySelectorAll('style')].some(s => s.textContent.includes(`[data-pid="${id}"] .avatar`)), await idOf(a));
  await talk(a, false);
  await a.waitForTimeout(300);
  assert.equal(await hears(b, a), false);
  assert.match(await c.textContent('.voice-who'), /tycoonV0, tycoonV1/, 'who is there is seen before joining');

  // the one who didn't want to hear a player doesn't; the player isn't told
  await b.locator('#voiceSlot [data-mute]').click();
  assert.equal(await b.evaluate(async () => (await Voice.status())[0].muted), true);
  await b.locator('#voiceSlot [data-mute]').click();
  assert.equal(await b.evaluate(async () => (await Voice.status())[0].muted), false);

  // the connection to the server drops: not a sound until it's back, then everything as before
  await talk(a, true);
  await a.evaluate(() => { socket.io.engine.close(); });
  assert.equal(await a.evaluate(() => Voice.live), false);
  await talk(a, false);
  await until('back in the voice chat', () => a.evaluate(() => Voice.joined && socket.connected));
  await Promise.all([connected(a, 1), connected(b, 1)]);
  await talk(a, true);
  assert.equal(await hears(b, a), true);
  await talk(a, false);
  await talk(b, true);
  assert.equal(await hears(a, b), true);
  await close(pages);
});

test('a second device takes the voice chat over, and a reload comes back into it', { skip: !SOUND }, async () => {
  const { pages, code } = await lobby('spy', 2);
  const [a, b] = pages;
  await b.context().grantPermissions(['microphone']);
  await joinVoice(a);
  await joinVoice(b);
  await connected(b, 1);
  const token = await a.evaluate(() => localStorage.getItem('mafia.auth'));
  const ctx = await browser.newContext({ locale: 'en-US' });
  await ctx.addInitScript(x => localStorage.setItem('mafia.auth', x), token);
  const phone = await ctx.newPage();
  phone.errors = [];
  phone.on('pageerror', e => phone.errors.push(e.message));
  await phone.goto(`${server.url}/spy/?room=${code}&join=1`);
  await phone.locator('#lobby').waitFor();
  await clearDialogs(phone);
  await joinVoice(phone);
  await until('the first device is out', () => a.evaluate(() => !Voice.joined));
  await connected(b, 1);
  await talk(phone, true);
  assert.equal(await hears(b, phone), true);
  await talk(phone, false);

  await b.reload();
  await until('back after the reload', () => b.evaluate(() => typeof Voice !== 'undefined' && Voice.joined));
  await Promise.all([connected(b, 1), connected(phone, 1)]);
  await talk(b, true);
  assert.equal(await hears(phone, b), true);
  await close([...pages, phone]);
});

test('without a microphone a player listens', { skip: !SOUND }, async () => {
  const { pages } = await lobby('kingdoms', 2);
  const [a, b] = pages;
  await b.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotFoundError'); }; });
  await joinVoice(a);
  await joinVoice(b);
  await b.locator('#voiceSlot .voice-key').getByText('only listening').waitFor();
  await a.locator('#voiceSlot .voice-people small').getByText('listening').waitFor();
  await Promise.all([connected(a, 1), connected(b, 1)]);
  await talk(a, true);
  assert.equal(await hears(b, a), true);
  await close(pages);
});

test('mafia: the night stays among the mafia, the morning cuts everyone off, the speaker has the floor', { skip: !SOUND }, async () => {
  const { pages } = await lobby('mafia', 5);
  const [host] = pages;
  await host.evaluate(() => send('settings', { roleCounts: { mafia: 2, cop: 0, doctor: 0, hooker: 0 }, firstNightKill: false }));
  for (const p of pages) await joinVoice(p);
  await Promise.all(pages.map(p => connected(p, 4)));
  await clearDialogs(host);
  await host.evaluate(() => send('start'));
  await Promise.all(pages.map(p => p.waitForFunction(() => state.phase === 'night')));
  const roles = await Promise.all(pages.map(p => p.evaluate(() => state.me.role)));
  const mafia = pages.filter((_, i) => roles[i] === 'mafia');
  const town = pages.filter((_, i) => roles[i] !== 'mafia');

  await talk(mafia[0], true);
  await talk(town[0], true);
  const night = await Promise.all([hears(mafia[1], mafia[0]), hears(town[0], mafia[0]), hears(town[1], mafia[0]), hears(town[2], mafia[0]), hears(mafia[0], town[0]), hears(town[1], town[0])]);
  assert.deepEqual(night, [true, false, false, false, false, false]);

  // the button is still held when the morning comes
  await host.evaluate(() => send('forceEndNight'));
  await Promise.all(pages.map(p => p.waitForFunction(() => state.phase === 'speech')));
  assert.deepEqual(await Promise.all([hears(mafia[1], mafia[0]), hears(town[1], mafia[0]), hears(town[1], town[0])]), [false, false, false]);
  await Promise.all(pages.map(p => talk(p, false)));

  // the speaker is heard, the others are not
  const ids = await Promise.all(pages.map(idOf));
  const speaker = pages[ids.indexOf(await host.evaluate(() => state.speech.current))];
  const [x, y] = pages.filter(p => p !== speaker);
  await talk(speaker, true);
  await talk(x, true);
  assert.deepEqual(await Promise.all([hears(y, speaker), hears(x, speaker), hears(y, x), hears(speaker, x)]), [true, true, false, false]);
  await Promise.all([talk(speaker, false), talk(x, false)]);
  // a speaker who isn't in the voice chat silences nobody
  await speaker.evaluate(() => document.querySelector('.voice-leave').click());
  await until('the floor is free', () => x.evaluate(() => Voice.blocked === null));
  await talk(x, true);
  assert.equal(await hears(y, x), true);
  await talk(x, false);

  // a room may be strict (Room.floor): then an absent speaker's time is silent, and so is an empty floor
  const floor = async f => { await Promise.all(pages.map(p => p.evaluate(v => { state.floor = v; Voice.update(true); }, f))); };
  await floor({ ids: [await idOf(speaker)], strict: true });
  await Promise.all([talk(x, true), talk(y, true)]);
  assert.deepEqual(await Promise.all([hears(y, x), hears(x, y)]), [false, false]);
  await floor({ ids: [await idOf(x)], strict: true });
  await Promise.all([talk(x, true), talk(y, true)]);
  assert.deepEqual(await Promise.all([hears(y, x), hears(x, y)]), [true, false]);
  await floor({ ids: [], strict: true });
  await Promise.all([talk(x, true), talk(y, true)]);
  assert.deepEqual(await Promise.all([hears(y, x), hears(x, y)]), [false, false]);
  await Promise.all([talk(x, false), talk(y, false)]);

  // at night with an open microphone: off in the morning until its owner turns it on
  await host.evaluate(() => send('skipToVote'));
  await host.waitForFunction(() => state.phase === 'vote');
  await host.evaluate(() => send('forceEndVote'));
  await Promise.all(pages.map(p => p.waitForFunction(() => state.phase === 'night')));
  const open = mafia.find(p => p !== speaker);
  await open.evaluate(() => document.querySelector('[data-vmode="open"]').click());
  await until('on air at night', () => open.evaluate(() => Voice.live));
  await host.evaluate(() => send('forceEndNight'));
  await Promise.all(pages.map(p => p.waitForFunction(() => state.phase !== 'night')));
  assert.equal(await open.evaluate(() => Voice.live), false);
  await close(pages);
});

test('spy: who watches a round is not heard at the table', { skip: !SOUND }, async () => {
  const { pages } = await lobby('spy', 4);
  const [host, player, , watcher] = pages;
  await watcher.click('#watchToggle');
  await watcher.waitForFunction(() => state.me.spectator);
  for (const p of [host, player, watcher]) await joinVoice(p);
  await Promise.all([host, player, watcher].map(p => connected(p, 2)));
  await host.evaluate(() => send('start'));
  await watcher.waitForFunction(() => state.phase === 'playing');
  await talk(watcher, true);
  await talk(host, true);
  assert.deepEqual(await Promise.all([hears(player, watcher), hears(player, host), hears(watcher, host)]), [false, true, true]);
  await close(pages);
});

test('a streamer connects through the relay or not at all', { skip: !SOUND }, async () => {
  const { pages } = await lobby('mafia', 2);
  const [a, b] = pages;
  await joinVoice(a);
  await b.evaluate(() => {
    localStorage.setItem('mafia.streamer', 'on');
    const Real = RTCPeerConnection;
    window.policies = [];
    window.RTCPeerConnection = function (config) { window.policies.push(config.iceTransportPolicy); return new Real(config); };
  });
  // this server has no relay
  await b.locator('.voice-join').click();
  await b.getByText('without showing your IP address').waitFor();
  assert.deepEqual(await b.evaluate(() => [Voice.joined, window.policies]), [false, []]);

  // the list of servers fails to load at first, then it names a relay
  await b.reload();
  await b.locator('#lobby').waitFor();
  await b.evaluate(() => {
    const Real = RTCPeerConnection;
    window.policies = [];
    window.RTCPeerConnection = function (config) { window.policies.push(config.iceTransportPolicy); return new Real(config); };
  });
  let asked = 0;
  await b.route('**/api/voice/ice', route => (++asked === 1 ? route.abort() : route.fulfill({ json: { ok: true, iceServers: [{ urls: ['turn:127.0.0.1:9?transport=udp'], username: 'u', credential: 'c' }] } })));
  await b.locator('.voice-join').click();
  await b.waitForFunction(() => window.policies.length > 0);
  assert.deepEqual(await b.evaluate(() => [Voice.joined, window.policies]), [true, ['relay']]);
  assert.equal(asked, 2);
  await close(pages);
});

test('a table opened to strangers while its players talk: whoever comes next is reached through the relay', { skip: !SOUND }, async () => {
  const names = ['Ann', 'Bob', 'Cid'];
  const own = await startServer({ files: {
    'users.json': {
      users: Object.fromEntries(names.map(n => [`u${n}`, { id: `u${n}`, username: n, likes: 0, dislikes: 0, createdAt: 1 }])),
      sessions: Object.fromEntries(names.map(n => [createHash('sha256').update(`token${n}`).digest('hex'), `u${n}`])),
      invites: {}, ratingLog: [], features: {},
    },
    'tables.json': { tables: { ABCDEFGH: { id: 'ABCDEFGH', name: 'Friends', ownerId: 'uAnn', members: ['uAnn', 'uBob'], createdAt: 1, current: null, history: [] } } },
  } });
  try {
    // Started before any page is open: an open page of a member goes to the new game by itself.
    const { code } = await (await fetch(`${own.url}/api/tables/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tokenAnn' },
      body: JSON.stringify({ id: 'ABCDEFGH', game: 'mafia' }),
    })).json();
    const [ann, bob, cid] = await Promise.all(names.map(async n => {
      const context = await browser.newContext({ locale: 'en-US', reducedMotion: 'reduce' });
      await context.addInitScript(token => {
        localStorage.setItem('mafia.auth', token);
        const Real = RTCPeerConnection;
        window.policies = [];
        window.RTCPeerConnection = function (config) { window.policies.push(config.iceTransportPolicy); return new Real(config); };
      }, `token${n}`);
      await context.route('**/api/voice/ice', route => route.fulfill({ json: { ok: true, iceServers: [{ urls: ['turn:127.0.0.1:9?transport=udp'], username: 'u', credential: 'c' }] } }));
      const page = await context.newPage();
      page.errors = [];
      page.on('pageerror', e => page.errors.push(e.message));
      await page.goto(`${own.url}/mafia/`);
      await page.locator('#createBtn').waitFor();
      return page;
    }));
    const enter = async page => {
      await page.goto(`${own.url}/mafia/?room=${code}&join=1`);
      await page.locator('#lobby').waitFor();
      await clearDialogs(page);
      await joinVoice(page);
    };
    const policies = (page, n) => page.waitForFunction(k => window.policies.length >= k && window.policies, n).then(h => h.jsonValue());
    await enter(ann);
    await enter(bob);
    assert.deepEqual([await policies(ann, 1), await policies(bob, 1)], [['all'], ['all']]);
    await ann.evaluate(() => api('tables/visibility', { id: 'ABCDEFGH', public: true }));
    await cid.evaluate(() => api('tables/join', { id: 'ABCDEFGH' }));
    await enter(cid);
    assert.deepEqual([await policies(ann, 2), await policies(bob, 2), await policies(cid, 2)], [['all', 'relay'], ['all', 'relay'], ['relay', 'relay']]);
    await close([ann, bob, cid]);
  } finally { await own.stop(); }
});

test('on a phone the button stays in reach while a window is open, and bots alone need no voice chat', async () => {
  const phone = await guest(browser, server, 'VoicePhone', 'phone', { reducedMotion: 'reduce' });
  await phone.addInitScript(() => {
    const getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream; // a silent microphone
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  });
  await phone.goto(`${server.url}/tycoon/`);
  await phone.locator('#createBtn').waitFor();
  await clearDialogs(phone);
  await phone.click('#createBtn');
  await phone.locator('#lobby').waitFor();
  await joinVoice(phone);
  assert.match(await phone.textContent('.voice-talk'), /Hold to talk/);
  assert.equal(await phone.locator('.voice-key').isVisible(), false, 'no key to hold on a phone');
  await phone.evaluate(async () => { await send('addBot', { lang: 'en' }); await send('start'); });
  await phone.locator('#game').waitFor();
  await phone.evaluate(() => document.querySelector('#rules').classList.remove('hidden'));
  const [bar, sheet] = await Promise.all([phone.locator('#talkBtn').boundingBox(), phone.locator('#rules .sheet').boundingBox()]);
  assert.ok(bar.y + bar.height <= sheet.y, 'the window starts below the button');
  await phone.click('#talkBtn'); // fails if the window covers it
  await phone.locator('#talkPop .voice-talk').waitFor();
  await phone.locator('#talkPop .voice-leave').click();
  await phone.waitForFunction(() => !Voice.joined);
  assert.equal(await phone.locator('#voiceDock').isVisible(), false);
  await close([phone]);
});
