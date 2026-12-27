'use strict';

// A stand-in for Discord: a page at https://discord.com that frames https://<id>.discordsays.com and
// answers Discord's own SDK, and a proxy that passes that address on to our server under /discord, as
// the root mapping in Discord's portal does. Real names and TLS, so the browser applies the real
// framing rules. It can't show how Discord itself behaves.
// Set the environment (`prepare()`) before starting the server.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ID = '123456789012345678';
// The boxes Discord gives an Activity, in CSS pixels. `laptop` is measured from a screenshot of a
// 1512 pixel wide Mac; Discord keeps the box at 16:9 on a computer. The phones' insets are what their
// notch and home bar take, as Discord passes them on.
const BOXES = {
  laptop: { width: 1137, height: 636 },
  monitor: { width: 1500, height: 844 },
  small: { width: 640, height: 360 }, // Discord's own window made as small as it goes
  floating: { width: 400, height: 225, layout: 1 }, // the little window while you read another channel
  phone: { width: 390, height: 844, phone: true, insets: [59, 0, 34, 0] },
  'small-phone': { width: 360, height: 640, phone: true, insets: [28, 0, 0, 0] },
  sideways: { width: 844, height: 390, phone: true, insets: [0, 59, 21, 59] },
};

function prepare() {
  process.env.DISCORD_CLIENT_ID = ID;
  process.env.DISCORD_CLIENT_SECRET = 'test-secret';
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --require "${path.join(__dirname, 'discord-preload.js')}"`.trim();
}

// Discord's side of the SDK's messages: [opcode, payload]
const PAGE = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Discord</title><style>html,body{margin:0;height:100%;background:#000}iframe{border:0;width:100%;height:100%;display:block}</style>
<iframe id="activity" allow="autoplay; fullscreen; clipboard-write"></iframe><script>
const q = new URLSearchParams(location.search);
const frame = document.getElementById('activity');
const app = 'https://${ID}.discordsays.com';
window.asked = [];
const on = new Set(); // the events the Activity listens to
const STATUS = 'rpc.activities.write';
let scopes = [], known = false; // what the player agreed to, and whether the Activity has shown its token
let source, people = [], layout = Number(q.get('layout') || 0);
const hex = s => Array.from(new TextEncoder().encode(s), b => b.toString(16).padStart(2, '0')).join(''); // codes are plain ASCII
const tell = (evt, data) => { if (on.has(evt)) source.postMessage([1, { cmd: 'DISPATCH', evt, nonce: null, data }], app); };
// what a test does as Discord: the names of the people in the Activity, the way it is shown
window.setPeople = names => {
  people = names.map((global_name, i) => ({ id: String(200000000000000000n + BigInt(i)), username: 'someone' + i, discriminator: '0', global_name, avatar: null, avatar_decoration_data: null, bot: false, flags: 0, premium_type: 0 })); tell('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', { participants: people });
};
window.setLayout = n => { layout = n; tell('ACTIVITY_LAYOUT_MODE_UPDATE', { layout_mode: n }); };
let n = 0;
addEventListener('message', e => {
  if (e.origin !== app || !Array.isArray(e.data)) return;
  const [op, m] = e.data;
  source = e.source;
  const reply = p => e.source.postMessage([1, p], app);
  if (op === 0) return reply({ cmd: 'DISPATCH', evt: 'READY', nonce: null, data: { v: 1, config: { api_endpoint: '//discord.com/api', environment: 'production' } } });
  if (op !== 1) return;
  asked.push({ cmd: m.cmd, evt: m.evt, args: m.args });
  const no = message => reply({ cmd: m.cmd, evt: 'ERROR', nonce: m.nonce, data: { code: 4006, message } });
  if (m.cmd === 'AUTHORIZE') {
    if (q.get('deny') && n++ === 0) return no('denied');
    // an app that may not set a status, or a window for the permission that nobody answers
    if (m.args.scope.includes(STATUS) && q.get('status') === 'refused') return no('invalid_scope');
    if (m.args.scope.includes(STATUS) && q.get('status') === 'silent') return;
    scopes = m.args.scope;
  }
  if (m.cmd === 'SET_ACTIVITY' && !(known && scopes.includes(STATUS))) return no('not allowed');
  if (m.cmd === 'AUTHENTICATE') known = true;
  if (m.cmd === 'SUBSCRIBE') {
    on.add(m.evt);
    reply({ cmd: m.cmd, evt: null, nonce: m.nonce, data: { evt: m.evt } });
    if (m.evt === 'ACTIVITY_LAYOUT_MODE_UPDATE') tell(m.evt, { layout_mode: layout });
    return;
  }
  const data = {
    AUTHORIZE: { code: 'code-' + q.get('user') + '-' + hex(q.get('name')) + '-' + crypto.randomUUID() }, OPEN_EXTERNAL_LINK: { opened: true }, OPEN_INVITE_DIALOG: null,
    GET_ACTIVITY_INSTANCE_CONNECTED_PARTICIPANTS: { participants: people },
    AUTHENTICATE: { access_token: m.args?.access_token, user: { username: 'someone', discriminator: '0', id: q.get('user'), public_flags: 0 }, scopes, expires: '2030-01-01T00:00:00Z', application: { id: '${ID}', name: 'Houseruled', description: '' } },
    SET_ACTIVITY: m.args?.activity && { name: 'Houseruled', ...m.args.activity },
  }[m.cmd];
  data === undefined ? no('not here') : reply({ cmd: m.cmd, evt: null, nonce: m.nonce, data });
});
frame.src = app + '/?instance_id=' + q.get('instance') + '&frame_id=f-1&platform=' + (q.get('platform') || 'desktop') + '&guild_id=1&channel_id=' + (q.get('channel') || 2);
</script>`;

// `server`: from startServer() in helpers.js
async function startDiscord(server) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-tls-'));
  const [key, cert] = ['key.pem', 'cert.pem'].map(f => path.join(dir, f));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=discord.com', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const target = new URL(server.url);
  const onward = req => ({ host: target.hostname, port: target.port, method: req.method, path: `/discord${req.url}`, headers: { ...req.headers, host: 'houseruled.com' } });
  const discord = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    if (req.headers.host === 'discord.com') return res.setHeader('Content-Type', 'text/html').end(req.url.startsWith('/channels') ? PAGE : '');
    if (req.headers.host === 'stranger.example') return res.setHeader('Content-Type', 'text/html').end(`<!doctype html><iframe src="https://${ID}.discordsays.com/mafia/"></iframe>`);
    req.pipe(http.request(onward(req), r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }).on('error', () => res.destroy()));
  });
  discord.on('upgrade', (req, socket, head) => {
    const up = http.request(onward(req));
    up.on('upgrade', (r, s) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      if (head.length) s.write(head);
      s.pipe(socket).pipe(s);
      for (const x of [s, socket]) x.on('error', () => {}).on('close', () => { s.destroy(); socket.destroy(); });
    });
    up.on('error', () => socket.destroy());
    up.end();
  });
  await new Promise(r => discord.listen(0, '127.0.0.1', r));
  // every address the browser asks for ends up at the stand-in
  const tunnel = http.createServer().on('connect', (_req, socket) => {
    const s = net.connect(discord.address().port, '127.0.0.1', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); s.pipe(socket).pipe(s); });
    for (const x of [s, socket]) x.on('error', () => {}).on('close', () => { s.destroy(); socket.destroy(); });
  });
  await new Promise(r => tunnel.listen(0, '127.0.0.1', r));
  return {
    proxy: { server: `http://127.0.0.1:${tunnel.address().port}` },
    stop() {
      for (const s of [tunnel, discord]) { s.closeAllConnections(); s.close(); }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

let ids = 0;
// Someone who opens the Activity. `box`: a name in BOXES. `context`: more options for the browser's
// context. `before` can set up routes before navigation. Use `waitUntil: 'domcontentloaded'` to inspect
// the Activity while a route is stalled, before the outer page's load event.
// `draw`: the 3D too, on a machine without a graphics card (as ?3d does on the website; a game's
// page in Discord drops that from its address before the 3D reads it). The returned page has `shell` (the page Discord opens), `game` (the game's page inside it),
// inGame(fn, arg) and inShell(fn, arg), which run a function there, turn(box), asked(cmd) and `errors`.
async function open(browser, discord, name, instance, { box = 'laptop', query = '', context: options = {}, before, waitUntil = 'load', draw } = {}) {
  const { width, height, phone = false, insets, layout = 0 } = BOXES[box];
  const context = await browser.newContext({
    ignoreHTTPSErrors: true, proxy: discord.proxy, locale: 'en-US', reducedMotion: 'reduce',
    viewport: { width, height }, hasTouch: phone, isMobile: phone && browser.browserType().name() !== 'firefox', ...options,
  });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  // Discord's phone apps set these on the page they open
  if (insets) await page.addInitScript(sides => {
    if (!location.hostname.endsWith('.discordsays.com') || window.parent !== window.top) return;
    const set = () => ['top', 'right', 'bottom', 'left'].forEach((s, i) => document.documentElement.style.setProperty(`--discord-safe-area-inset-${s}`, `${sides[i]}px`));
    if (document.documentElement) set(); else document.addEventListener('DOMContentLoaded', set);
  }, insets);
  if (draw) await page.route('**/ds/stage.js*', async route => {
    const response = await route.fetch(), body = await response.text(), drawn = body.replace(/^const always = .*$/m, 'const always = true;');
    if (drawn === body) throw new Error('stage.js no longer has its "always" switch');
    await route.fulfill({ response, body: drawn });
  });
  if (before) await before(page);
  page.opens = who => page.goto(`https://discord.com/channels/1/2?user=${ID.slice(0, 14)}${1000 + ++ids}&name=${encodeURIComponent(who)}&instance=${instance}&layout=${layout}${phone ? '&platform=mobile' : ''}${query}`, { waitUntil });
  await page.opens(name);
  page.shell = page.frameLocator('#activity');
  page.game = page.shell.frameLocator('#game iframe');
  page.asked = cmd => page.evaluate(c => asked.filter(a => a.cmd === c), cmd);
  const inner = depth => page.frames().find(f => !f.isDetached() && (depth === 2 ? f.parentFrame()?.parentFrame() : f.parentFrame() && !f.parentFrame().parentFrame()));
  page.inShell = async (fn, arg) => inner(1).evaluate(fn, arg);
  page.inGame = async (fn, arg) => inner(2).evaluate(fn, arg);
  // the same visit in another of the BOXES: a phone turned on its side, whose safe edges move too
  page.turn = async to => {
    const { width, height, insets: sides = [0, 0, 0, 0] } = BOXES[to];
    await page.inShell(px => ['top', 'right', 'bottom', 'left'].forEach((s, i) => document.documentElement.style.setProperty(`--discord-safe-area-inset-${s}`, `${px[i]}px`)), sides);
    await page.setViewportSize({ width, height });
  };
  return page;
}

module.exports = { ID, BOXES, prepare, startDiscord, open };
