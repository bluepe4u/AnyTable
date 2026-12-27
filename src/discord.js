'use strict';

// Houseruled inside Discord, as an Activity. Discord shows it in a frame at
// https://<client id>.discordsays.com and passes every request on to us. In Discord's developer
// portal the root mapping points at <our domain>/discord, so everything from Discord arrives under
// /discord/ and the website never sees any of this:
//   - listen() takes the /discord prefix off (WebSockets too) and marks the request;
//   - pages() lets Discord, and nobody else, frame those answers, and serves the frame's own page:
//     public/discord.js signs the player in and keeps the game's page in a frame inside it;
//   - routes() is the sign-in with a Discord account, and the room an Activity's players share.
// Without DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET all of it is off and /discord/ is a 404.

const crypto = require('crypto');
const { readFileSync } = require('fs');
const fs = require('fs/promises');
const path = require('path');
const { GameError } = require('./game');

// the clients that open an Activity: the usual app, the two early ones, their old address
const DISCORD_ORIGINS = ['https://discord.com', 'https://ptb.discord.com', 'https://canary.discord.com', 'https://discordapp.com', 'https://ptb.discordapp.com', 'https://canary.discordapp.com'];
// no poker here (the owner's decision: Discord doesn't list gambling-like games)
const GAMES = { mafia: '/mafia/', spy: '/spy/', mono: '/tycoon/', cit: '/kingdoms/' };
const GAME_PAGES = new Set(Object.values(GAMES));
const ROOM_TTL = 24 * 60 * 60; // seconds an Activity remembers its room
const RULES_TTL = 180 * 24 * 60 * 60; // and a channel its house rules
// what the page reports about its start, in order: the first byte, the page, the
// script, the page counting as loaded, first shown on screen, Discord's code, Discord's link, Discord's yes, our sign-in, the styles, the choice of games, a game asked for, a seat in it
const STEPS = ['byte', 'html', 'script', 'load', 'shown', 'sdk', 'ready', 'code', 'login', 'styles', 'picker', 'game', 'seat', 'gone'];
const STATUS = ['on', 'refused', 'failed'];
const HOST_FIRST = 8000; // ms the others wait for whoever picked the game to sit down first, as its host
const PREFIX = /^\/discord(?=[/?]|$)/;

// The page Discord opens. Until something of ours is drawn the player looks at a black box, so this
// page draws its first screen (the logo, a word on what's going on, a moving bar) from what's in it.
// A page counts as loaded only when all its files are, so it names one, discord.js; the others stay
// rel="later" until then. The script can't be inside the page: Discord puts its own security header in
// place of ours, and that one refuses it.
const OPENING = { en: ['Opening Houseruled…', 'This is taking longer than it should.', 'Try again'], ru: ['Открываем Houseruled…', 'Что-то слишком долго.', 'Попробовать снова'] };
const LOGO = readFileSync(path.join(__dirname, '..', 'public', 'logo.svg'), 'utf8').replace(/<!--[^]*?-->\s*/g, '').replace('<svg ', '<svg hidden ');
const SHELL = (clientId, lang) => `<!doctype html>
<html lang="${lang}" data-discord="${clientId}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex">
  <title>Houseruled</title>
  <style>
    html, body { height: 100%; margin: 0; background: #f7604f; color: #1b1530; }
    body { overflow: hidden; }
    [hidden] { display: none !important; }
    /* Discord's phone apps say how much their own buttons cover */
    #splash, #shell, #game { width: auto; position: fixed; inset: var(--discord-safe-area-inset-top, env(safe-area-inset-top, 0px)) var(--discord-safe-area-inset-right, env(safe-area-inset-right, 0px)) var(--discord-safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) var(--discord-safe-area-inset-left, env(safe-area-inset-left, 0px)); }
    #splash { z-index: 5; display: grid; place-content: center; justify-items: center; gap: 18px; padding: 24px; background: #f7604f; text-align: center; font: 600 17px/1.4 'Golos Text', system-ui, sans-serif; }
    #splash p { margin: 0; min-height: 1.4em; max-width: 26em; text-wrap: balance; }
    .wordmark { width: min(260px, 60vw); height: auto; display: block; } .wordmark .line { color: #ff5a3c; } #splash .line { color: #fff3dc; }
    #bar { width: min(260px, 60vw); height: 10px; border-radius: 5px; background: rgba(27, 21, 48, .2); overflow: hidden; }
    #bar i { display: block; height: 100%; width: calc(var(--done, 12) * 1%); border-radius: 5px; background: #1b1530; transition: width .5s; animation: bar 1.1s ease-in-out infinite alternate; }
    @keyframes bar { to { opacity: .55; } }
    #slow { display: grid; justify-items: center; gap: 12px; font-weight: 500; }
    #slow a { padding: 12px 22px; border-radius: 18px; background: #1b1530; color: #fff; font-weight: 700; text-decoration: none; }
    #slow { visibility: hidden; } html[data-slow] #slow { visibility: visible; }
    /* discord.js decides once it's here; if it never comes, there's still a way to try again */
    html:not([data-on]) #slow { animation: late 0s 10s forwards; }
    @keyframes late { to { visibility: visible; } }
    #game { border: 0; background: #fff3dc; }
    #game iframe { display: block; width: 100%; height: 100%; border: 0; }
    #shell { overflow: auto; display: flex; flex-direction: column; padding: clamp(16px, 4vw, 40px); }
    #shell > * { width: min(860px, 100%); margin-inline: auto; }
    #shell > :first-child { margin-top: auto; } #shell > :last-child { margin-bottom: auto; }
    #shell .wordmark { margin-bottom: 20px; } #shell .wordmark .line { color: var(--red); }
    #shell h1 { font-size: var(--t-1); margin-top: 0; margin-bottom: 8px; }
    #shell .lead { margin-top: 0; margin-bottom: 20px; }
  </style>
  <script src="/discord.js" defer></script>
  <link rel="later" data-as="sdk" href="/discord-sdk.js">
  <link rel="later" data-as="stylesheet" href="/style.css">
  <link rel="later" data-as="stylesheet" href="/ds/ds.css">
  <link rel="later" data-as="stylesheet" href="/ds/discord.css">
  <!-- every game needs these next: fetched while the player signs in and chooses -->
  <link rel="later" data-as="prefetch" href="/i18n.js">
  <link rel="later" data-as="prefetch" href="/common.js">
  <link rel="later" data-as="prefetch" href="/socket.io.min.js">
</head>
<body class="ds">
  ${LOGO}
  <div id="splash" role="status">
    <svg class="wordmark" viewBox="-3 20 681 108" role="img" aria-label="Houseruled"><use class="line" href="#line"/><use href="#name"/></svg>
    <div id="bar"><i></i></div>
    <p id="step">${OPENING[lang][0]}</p>
    <div id="slow"><span id="why">${OPENING[lang][1]}</span><a id="reload" href="" rel="noreferrer">${OPENING[lang][2]}</a></div>
  </div>
  <main id="shell" aria-live="polite"></main>
  <div id="game" hidden></div>
  <div id="toast" class="toast" role="status" hidden></div>
</body>
</html>
`;

// A game's page inside Discord: what can't work there, or belongs to the website, is out of sight.
// Voice: Discord blocks browser-to-browser audio, and its own voice channel is right there.
// Email, password and log out: the Discord account is the login.
const PAGE_HEAD = `<style>
.game-nav, .brand-switch, #siteFooter, #voiceSlot, #gameVoiceSlot, #inviteQr, #shareLink,
a[href^="/poker/"], [data-rules="poker"], [data-ptab="poker"], #emailForm, #passwordForm,
.player-section:has(> #recoveryBtn), #logoutBtn { display: none !important; }
</style><link rel="stylesheet" href="/ds/discord.css"><link rel="stylesheet" href="/ds/phone.css"><script src="/ds/pages.js"></script><script src="/discord.js"></script>`;

// Discord names can hold anything; ours are letters, digits, spaces and _ . -
function cleanName(...names) {
  for (const n of names) {
    const s = String(n || '').normalize('NFKC').replace(/[^\p{L}\p{N} _.-]|[\u{10000}-\u{10ffff}]/gu, '').replace(/\s+/g, ' ').trim();
    const cut = s.slice(0, 17).trim(); // a name is at most 20: room for " 2" when it's taken
    if (cut.length >= 2) return cut;
  }
  return 'Player';
}

// one at a time per key, so two people picking a game at once end up in one room
function queue() {
  const last = new Map();
  return (key, fn) => {
    const run = (last.get(key) || Promise.resolve()).then(fn);
    const tail = run.catch(() => {}).then(() => { if (last.get(key) === tail) last.delete(key); });
    last.set(key, tail);
    return run;
  };
}

const OFF = { enabled: false, pages: (_req, _res, next) => next(), routes() {}, listen() {}, started() {} };

function createDiscord({ users, kv, pagesDir, env = process.env, fetch = globalThis.fetch }) {
  const clientId = String(env.DISCORD_CLIENT_ID || '').trim();
  const secret = String(env.DISCORD_CLIENT_SECRET || '').trim();
  if (!clientId && !secret) return OFF;
  if (!/^\d{15,22}$/.test(clientId) || !secret) {
    console.error('Discord is off: it needs both DISCORD_CLIENT_ID (a number) and DISCORD_CLIENT_SECRET.');
    return OFF;
  }
  const activityHost = `${clientId}.discordsays.com`;

  // ---------- requests from Discord ----------
  // runs before everything else that listens (socket.io too)
  function listen(server) {
    const strip = req => {
      if (!PREFIX.test(req.url)) return;
      req.discord = true;
      const rest = req.url.replace(PREFIX, '');
      req.url = rest.startsWith('/') ? rest : `/${rest}`;
    };
    server.prependListener('request', strip);
    server.prependListener('upgrade', strip);
  }

  // after the site's own security headers: only the framing and the socket's address change
  async function pages(req, res, next) {
    if (!req.discord) return next();
    const csp = String(res.get('Content-Security-Policy') || '')
      .replace(/frame-ancestors [^;]*/, `frame-ancestors 'self' https://${activityHost} ${DISCORD_ORIGINS.join(' ')}`)
      .replace(/connect-src [^;]*/, `connect-src 'self' wss://${activityHost}`);
    res.set('Content-Security-Policy', csp);
    res.removeHeader('X-Frame-Options');
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const send = html => res.type('html').set('Cache-Control', 'no-cache').send(html);
    if (req.path === '/') {
      // Discord's id of the Activity holds the moment it was started: how long its own side took
      const started = /^i-(\d{17,20})-/.exec(req.query.instance_id || '');
      const ms = started && Date.now() - Number((BigInt(started[1]) >> 22n) + 1420070400000n);
      if (ms > 0 && ms < 120000) console.log(`Discord: opened ${ms} ms after the Activity was started`);
      return send(SHELL(clientId, /^ru\b/i.test(req.get('accept-language') || '') ? 'ru' : 'en'));
    }
    if (GAME_PAGES.has(req.path)) {
      try {
        const html = await fs.readFile(path.join(pagesDir, req.path, 'index.html'), 'utf8');
        return send(html.replace('</head>', () => `${PAGE_HEAD}</head>`));
      } catch (e) { return next(e); }
    }
    // the website's other pages (poker, the blog, the design page) aren't part of the Activity
    if (/^\/(poker|blog|design|terms|privacy)(\/([\w-]+\/)*(index\.html|fair\.html)?)?$/.test(req.path)) return res.redirect(302, '/');
    next();
  }

  // ---------- the sign-in ----------
  async function ask(url, options) {
    let res;
    try {
      res = await fetch(url, { ...options, signal: AbortSignal.timeout(8000) });
    } catch (e) {
      console.error(`Discord can't be reached: ${e.message}`);
      throw new GameError('err.discordDown');
    }
    const body = await res.json().catch(() => null);
    if (res.ok && body) return body;
    // 400: a used, old or made-up code. Anything else is worth a line in the log (never the code)
    if (res.status === 400 && body?.error === 'invalid_grant') throw new GameError('err.discordLogin');
    console.error(`Discord answered ${res.status}${body?.error ? ` (${body.error})` : ''} to ${new URL(url).pathname}`);
    throw new GameError('err.discordDown');
  }

  // the one-time code from Discord's window -> who that is, on Discord's word
  async function identify(code) {
    if (typeof code !== 'string' || !/^[\w.-]{8,512}$/.test(code)) throw new GameError('err.discordLogin');
    const grant = await ask('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: secret, grant_type: 'authorization_code', code }),
    });
    const me = await ask('https://discord.com/api/v10/users/@me', { headers: { Authorization: `Bearer ${grant.access_token}` } });
    if (!/^\d{15,22}$/.test(String(me.id || ''))) throw new GameError('err.discordDown');
    return { me, accessToken: grant.access_token };
  }

  // The account of a Discord player: made on the first visit, found by the Discord id after that.
  // It has no password and no email, so it opens from Discord only.
  function accountFor(me) {
    const known = Object.values(users.users).find(u => u.discordId === me.id);
    if (known) return known;
    const base = cleanName(me.global_name, me.username);
    let username = base;
    for (let n = 2; users.byName(username); n++) username = `${base} ${n}`;
    const user = { id: crypto.randomBytes(8).toString('hex'), username, discordId: me.id, avatar: null, createdAt: Date.now() };
    users.users[user.id] = user;
    users.claimDaily(user); // the welcome chips, as for everyone new
    users.saveNow();
    return user;
  }

  // The player's Discord picture, kept as our own copy like any uploaded photo: a page inside Discord
  // may load nothing from other addresses. A photo the player chose on Houseruled stays.
  async function picture(user, { id, avatar }) {
    const ours = user.avatar && user.avatar === user.discordPicture?.file;
    if (user.avatar && !ours) return false;
    if (!avatar && ours) { users.removeAvatar(user); delete user.discordPicture; return true; } // taken off there, gone here
    if (typeof avatar !== 'string' || !/^\w{8,64}$/.test(avatar)) return false;
    if (ours && user.discordPicture.hash === avatar) return false;
    const res = await fetch(`https://cdn.discordapp.com/avatars/${id}/${avatar}.webp?size=256`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Discord answered ${res.status}`);
    const image = Buffer.from(await res.arrayBuffer());
    if (user.avatar && user.avatar !== user.discordPicture?.file) return false; // the player was quicker
    users.setAvatar(user, image);
    user.discordPicture = { hash: avatar, file: user.avatar };
    users.save();
    return true;
  }

  // ---------- a channel's house rules: each game's settings as they last played it there ----------
  // An Activity ends when the last person leaves, so the next one starts from the channel. Its number
  // is in the Activity's id; we keep only what can't be read back without our secret.
  const rulesKey = instance => {
    const [, channel] = /^i-\d+-(gc-\d+-\d+|pc-\d+)$/.exec(instance) || [];
    return channel ? `discord:rules:${crypto.createHmac('sha256', secret).update(channel).digest('hex')}` : null;
  };
  const roomKey = (game, code) => `discord:channel:${game}:${code}`; // whose rules a room's game becomes
  const rulesAt = async key => JSON.parse((key && await kv().get(key)) || '{}');
  // a game has begun with these settings
  async function started(game, { code, settings }) {
    try {
      const key = await kv().get(roomKey(game, code));
      if (key) await kv().set(key, JSON.stringify({ ...await rulesAt(key), [game]: settings }), RULES_TTL);
    } catch (e) { console.error(`A channel's house rules weren't kept: ${e.message}`); }
  }

  // ---------- the room an Activity's players share ----------
  function routes({ app, api, currentUser, bearer, throttle, gameInfo, hasSeat, createRoom, refreshUser }) {
    const locked = queue();
    const instanceOf = v => {
      if (typeof v !== 'string' || !/^[\w-]{4,128}$/.test(v)) throw new GameError('err.invalidTarget');
      // Discord's id names the server and the channel: we keep what can't be read back
      return {
        key: `discord:room:${crypto.createHash('sha256').update(v).digest('hex')}`,
        // until 27 December 2026 the id itself was the key, for ROOM_TTL; can go in 2027
        old: `discord:room:${v}`,
      };
    };
    // `players`: the people there now (bots are always there). `join`: a room to go straight into;
    // a game everyone has left is one only for those who still have a seat in it. `wait`: whoever
    // picked this game isn't in yet, and the first one in is the host. `kept`: it began with the
    // channel's house rules. `seats`: people with a seat; `taken`: bots too, of `max`. The status on
    // a player's Discord profile is made from this answer: nothing in it may be a player's secret
    async function roomOf(instance, user) {
      const saved = JSON.parse((await kv().get(instance.key)) || (await kv().get(instance.old)) || 'null');
      const info = saved && GAMES[saved.game] && gameInfo(saved.game, saved.code);
      if (!info) return null;
      const { game, code, by, at, kept = false } = saved;
      const players = info.players.filter(p => p.connected && !p.bot).map(p => p.name);
      const join = info.phase === 'lobby' || players.length > 0 || (info.phase !== 'ended' && hasSeat(game, code, user.id));
      const wait = !!by && by !== user.id && !players.length && Date.now() - at < HOST_FIRST;
      const taken = info.players.filter(p => !p.left);
      return {
        game, code, path: GAMES[game], phase: info.phase, players, join, wait, kept,
        seats: taken.filter(p => !p.bot).length, taken: taken.length, max: info.max, round: info.round || 0, startedAt: info.startedAt || null,
      };
    }
    const running = room => !['lobby', 'ended'].includes(room.phase) && room.players.length > 0;

    app.post('/api/discord/login', api(async req => {
      // Discord's servers share a few addresses, so this only stops a flood
      await throttle(`discord:${req.ip}`, 300, 60);
      const instance = req.body.instance ? instanceOf(req.body.instance) : null;
      const { me, accessToken } = await identify(req.body.code);
      const user = accountFor(me);
      picture(user, me).then(isNew => isNew && refreshUser(user.id), e => console.error(`A Discord picture didn't load: ${e.message}`)); // nobody waits for it
      // the same browser again: keep its login instead of adding one per visit
      const old = bearer(req);
      const token = users.byToken(old) === user ? old : users.newSession(user);
      // Discord's own token goes back to the same player's app, which asks for it; we don't keep it
      return { token, user: users.selfProfile(user), accessToken, room: instance && await roomOf(instance, user) };
    }));

    // How long the start took, step by step: a line in the log, with no word on who it was. Nobody
    // can measure this from outside Discord.
    app.post('/api/discord/timing', api(async req => {
      await throttle(`discord:timing:${req.ip}`, 300, 60);
      const { end, marks = {}, device, status, code } = req.body;
      const where = device === 'mobile' ? 'mobile' : 'desktop';
      // whether Discord takes our status for the player's profile, and its error's number if not
      if (STATUS.includes(status)) {
        console.log(`Discord status (${where}): ${status}${Number.isInteger(code) ? ` ${code}` : ''}`);
        return {};
      }
      if (!/^[a-z]{1,20}$/.test(end ?? '')) throw new GameError('err.invalidTarget');
      const times = STEPS.filter(k => Number.isInteger(marks?.[k]) && marks[k] >= 0 && marks[k] < 3600000).map(k => `${k} ${marks[k]}`);
      console.log(`Discord start (${where}, ms): ${times.join(', ')}; ended at ${end}`);
      return {};
    }));

    app.get('/api/discord/room', api(async req => {
      const user = currentUser(req);
      return { room: await roomOf(instanceOf(req.query.instance), user) };
    }));

    // `was` is the room the player saw when they picked a game: if someone was quicker, they get
    // that room instead of a second one
    app.post('/api/discord/room', api(async req => {
      const user = currentUser(req);
      const instance = instanceOf(req.body.instance);
      const game = String(req.body.game || '');
      if (!Object.hasOwn(GAMES, game)) throw new GameError('err.invalidTarget');
      await throttle(`discord:room:${user.id}`, 20, 600);
      return locked(instance.key, async () => {
        const now = await roomOf(instance, user);
        if (now && now.code !== (req.body.was || null)) return { room: now };
        if (now && running(now)) throw new GameError('err.tableBusy');
        const channel = rulesKey(req.body.instance), rules = (await rulesAt(channel))[game];
        const code = createRoom(game, rules);
        if (channel) await kv().set(roomKey(game, code), channel, ROOM_TTL);
        await kv().set(instance.key, JSON.stringify({ game, code, by: user.id, at: Date.now(), kept: !!rules }), ROOM_TTL);
        return { room: await roomOf(instance, user) };
      });
    }));
  }

  return { enabled: true, pages, routes, listen, started };
}

module.exports = { createDiscord, cleanName };
