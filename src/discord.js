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
const fs = require('fs/promises');
const path = require('path');
const { GameError } = require('./game');

// the clients that open an Activity: the usual app, the two early ones, their old address
const DISCORD_ORIGINS = ['https://discord.com', 'https://ptb.discord.com', 'https://canary.discord.com', 'https://discordapp.com', 'https://ptb.discordapp.com', 'https://canary.discordapp.com'];
// no poker here (the owner's decision: Discord doesn't list gambling-like games)
const GAMES = { mafia: '/mafia/', spy: '/spy/', mono: '/tycoon/', cit: '/kingdoms/' };
const GAME_PAGES = new Set(Object.values(GAMES));
const ROOM_TTL = 24 * 60 * 60; // seconds an Activity remembers its room
const PREFIX = /^\/discord(?=[/?]|$)/;

const SHELL = clientId => `<!doctype html>
<html lang="en" data-discord="${clientId}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex">
  <title>Houseruled</title>
  <link rel="stylesheet" href="/style.css">
  <link rel="stylesheet" href="/ds/ds.css">
  <style>
    html, body { height: 100%; margin: 0; }
    body { overflow: hidden; }
    /* Discord's phone apps say how much their own buttons cover */
    #shell, #game { position: fixed; inset: var(--discord-safe-area-inset-top, env(safe-area-inset-top, 0px)) var(--discord-safe-area-inset-right, env(safe-area-inset-right, 0px)) var(--discord-safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) var(--discord-safe-area-inset-left, env(safe-area-inset-left, 0px)); }
    #game { border: 0; background: var(--ivory); }
    #game iframe { display: block; width: 100%; height: 100%; border: 0; }
    #shell { overflow: auto; display: flex; flex-direction: column; padding: clamp(16px, 4vw, 40px); }
    #shell > * { width: min(860px, 100%); margin-inline: auto; }
    #shell > :first-child { margin-top: auto; } #shell > :last-child { margin-bottom: auto; }
    #shell .wordmark { width: min(260px, 60vw); height: auto; display: block; margin-bottom: 20px; } #shell .wordmark .line { color: var(--red); }
    #shell h1 { font-size: var(--t-1); margin-top: 0; margin-bottom: 8px; }
    #shell .lead { margin-top: 0; margin-bottom: 20px; }
    .dc-now { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; padding: 18px 20px; margin-bottom: 24px; }
    .dc-now p { flex: 1 1 200px; margin: 0; font-weight: 700; }
    .dc-games { display: grid; grid-template-columns: repeat(2, 1fr); gap: 18px 14px; }
    .ds .dc-game { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 0 0 14px; overflow: hidden; border-radius: var(--r-3); background: var(--mat); box-shadow: 0 var(--edge) 0 var(--edge-ink); text-align: left; }
    .ds .dc-game:hover:not(:disabled) { background: var(--mat); }
    .ds .dc-game:active:not(:disabled) { transform: translateY(5px); box-shadow: 0 1px 0 var(--edge-ink); }
    .ds .dc-game:disabled { background: var(--mat); color: var(--ink); opacity: .55; }
    .dc-game img { width: 100%; height: clamp(84px, 21vh, 180px); object-fit: cover; object-position: 50% 60%; }
    .dc-game :is(b, span) { padding-inline: 16px; }
    .dc-game b { font: 400 clamp(1.05rem, 3vw, 1.5rem)/1.15 var(--title); }
    .dc-game span { font-size: var(--t-small); font-weight: 600; }
    @media (min-width: 720px) and (max-height: 620px) { .dc-games { grid-template-columns: repeat(4, 1fr); } }
  </style>
</head>
<body class="ds">
  <main id="shell" aria-live="polite"></main>
  <div id="game" hidden></div>
  <div id="toast" class="toast hidden" role="status"></div>
  <script src="/i18n.js"></script>
  <script src="/discord.js"></script>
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
</style><script src="/discord.js"></script>`;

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

const OFF = { enabled: false, pages: (_req, _res, next) => next(), routes() {}, listen() {} };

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
    if (req.path === '/') return send(SHELL(clientId));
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
    const user = { id: crypto.randomBytes(8).toString('hex'), username, discordId: me.id, avatar: null, likes: 0, dislikes: 0, createdAt: Date.now() };
    users.users[user.id] = user;
    users.claimDaily(user); // the welcome chips, as for everyone new
    users.saveNow();
    return user;
  }

  // ---------- the room an Activity's players share ----------
  function routes({ app, api, currentUser, bearer, throttle, gameInfo, hasSeat, createRoom }) {
    const locked = queue();
    const instanceOf = v => {
      if (typeof v !== 'string' || !/^[\w-]{4,128}$/.test(v)) throw new GameError('err.invalidTarget');
      return `discord:room:${v}`;
    };
    // `players`: the people there now (bots are always there). `join`: a room to go straight into;
    // a game everyone has left is one only for those who still have a seat in it
    async function roomOf(key, user) {
      const saved = JSON.parse((await kv().get(key)) || 'null');
      const info = saved && GAMES[saved.game] && gameInfo(saved.game, saved.code);
      if (!info) return null;
      const { game, code } = saved;
      const players = info.players.filter(p => p.connected && !p.bot).map(p => p.name);
      const join = info.phase === 'lobby' || players.length > 0 || (info.phase !== 'ended' && hasSeat(game, code, user.id));
      return { game, code, path: GAMES[game], phase: info.phase, players, join };
    }
    const running = room => !['lobby', 'ended'].includes(room.phase) && room.players.length > 0;

    app.post('/api/discord/login', api(async req => {
      // Discord's servers share a few addresses, so this only stops a flood
      await throttle(`discord:${req.ip}`, 300, 60);
      const { me, accessToken } = await identify(req.body.code);
      const user = accountFor(me);
      // the same browser again: keep its login instead of adding one per visit
      const old = bearer(req);
      const token = users.byToken(old) === user ? old : users.newSession(user);
      // Discord's own token goes back to the same player's app, which asks for it; we don't keep it
      return { token, user: users.selfProfile(user), accessToken };
    }));

    app.get('/api/discord/room', api(async req => {
      const user = currentUser(req);
      return { room: await roomOf(instanceOf(req.query.instance), user) };
    }));

    // `was` is the room the player saw when they picked a game: if someone was quicker, they get
    // that room instead of a second one
    app.post('/api/discord/room', api(async req => {
      const user = currentUser(req);
      const key = instanceOf(req.body.instance);
      const game = String(req.body.game || '');
      if (!Object.hasOwn(GAMES, game)) throw new GameError('err.invalidTarget');
      await throttle(`discord:room:${user.id}`, 20, 600);
      return locked(key, async () => {
        const now = await roomOf(key, user);
        if (now && now.code !== (req.body.was || null)) return { room: now };
        if (now && running(now)) throw new GameError('err.tableBusy');
        await kv().set(key, JSON.stringify({ game, code: createRoom(game) }), ROOM_TTL);
        return { room: await roomOf(key, user) };
      });
    }));
  }

  return { enabled: true, pages, routes, listen };
}

module.exports = { createDiscord, cleanName };
