'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createAssets } = require('../src/assets');

const PUBLIC = path.join(__dirname, '..', 'public');

// a small site on a free port
async function site(t, files, { pages = {}, watch = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'assets-')), publicDir = path.join(root, 'public'), pagesDir = path.join(root, 'dist');
  const write = (dir, name, data) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  fs.mkdirSync(pagesDir, { recursive: true });
  for (const [name, data] of Object.entries(files)) write(publicDir, name, data);
  for (const [name, data] of Object.entries(pages)) write(pagesDir, name, data);
  const assets = createAssets({ pagesDir, publicDir, watch }), app = express();
  app.use(assets.send);
  app.get('/blog/', (_req, res) => res.type('html').send('<link rel="stylesheet" href="/a.css">'));
  app.use(assets.sendPage);
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (url, headers = {}) => { const res = await fetch(base + url, { headers }); return { status: res.status, headers: res.headers, text: await res.text() }; };
  // fetch() adds a "Cache-Control: no-cache" of its own to these, which asks for the whole file
  const recheck = (url, etag) => new Promise((resolve, reject) => http.get(base + url, { headers: { 'If-None-Match': etag } }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject));
  return { assets, get, recheck, write: (name, data) => write(publicDir, name, data) };
}

test('a file with its version is kept for good, without it or with an old one it is checked every time', async t => {
  const { assets, get, recheck } = await site(t, { 'a.css': 'body{}' });
  const v = assets.version('/a.css');
  assert.match((await get(`/a.css?v=${v}`)).headers.get('cache-control'), /immutable/);
  for (const url of ['/a.css', '/a.css?v=0123456789ab']) {
    const r = await get(url);
    assert.equal(r.headers.get('cache-control'), 'no-cache'); assert.equal(r.text, 'body{}');
    assert.equal(await recheck(url, r.headers.get('etag')), 304);
  }
  assert.equal((await get('/nothing.css')).status, 404);
});

test('a changed file changes the address of everything that names it', async t => {
  const files = { 'ds/pic.webp': 'one', 'ds/pieces/hat.glb': 'hat', 'ds/a.css': '.a{background:url(pic.webp)}.b{background:url("data:image/svg+xml,x")}', 'ds/stage.js': "load(`./pieces/${n}.glb`, 1)", 'game/table.js': "import { x } from '../ds/stage.js';\nconst y = import('/ds/stage.js');" };
  const { assets, get, write } = await site(t, files, { watch: true });
  const v = url => assets.version(url), before = Object.fromEntries(Object.keys(files).map(f => [f, v(`/${f}`)]));
  assert.equal((await get('/ds/a.css')).text, `.a{background:url(pic.webp?v=${v('/ds/pic.webp')})}.b{background:url("data:image/svg+xml,x")}`);
  // the name is put together in the script: one version for the folder, and a page asking early uses the same
  assert.equal((await get('/ds/stage.js')).text, `load(\`./pieces/\${n}.glb?v=${v('/ds/pieces/hat.glb')}\`, 1)`);
  assert.equal((await get('/game/table.js')).text, `import { x } from '../ds/stage.js?v=${v('/ds/stage.js')}';\nconst y = import('/ds/stage.js?v=${v('/ds/stage.js')}');`);
  write('ds/pieces/hat.glb', 'a new hat');
  assets.page('', 'en');
  for (const f of ['ds/pieces/hat.glb', 'ds/stage.js', 'game/table.js']) assert.notEqual(v(`/${f}`), before[f], f);
  for (const f of ['ds/pic.webp', 'ds/a.css']) assert.equal(v(`/${f}`), before[f], f);
});

test('pages name every file with its version, also those written elsewhere in the server', async t => {
  const { assets, get } = await site(t, { 'a.css': 'body{}', 'logo.svg': '<svg/>' }, { pages: { 'index.html': '<a href="/poker/">x</a><use href="/logo.svg#name"/><link href="/a.css"><link href="/gone.css">' } });
  const a = assets.version('/a.css');
  const r = await get('/');
  assert.equal(r.text, `<a href="/poker/">x</a><use href="/logo.svg?v=${assets.version('/logo.svg')}#name"/><link href="/a.css?v=${a}"><link href="/gone.css">`);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  assert.equal((await get('/blog/')).text, `<link rel="stylesheet" href="/a.css?v=${a}">`);
});

test('pages arrive in the language of the visitor', async t => {
  const i18n = fs.readFileSync(path.join(PUBLIC, 'i18n.js'), 'utf8');
  const { get } = await site(t, { 'i18n.js': i18n, 'ru.woff2': 'x', 'en.webp': 'x' }, { pages: { 'x/index.html': '<html lang="en"><link href="/ru.woff2" data-lang="ru"><link href="/en.webp" data-lang="en"><b class="a" data-i18n="ui.watch"></b><i data-i18n="no.such.key">kept</i><input data-i18n-placeholder="ui.roomCode"><s data-players="4–12">4–12 players</s>' } });
  const en = (await get('/x/')).text, ru = (await get('/x/', { 'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8' })).text;
  assert.match(en, /<html lang="en">/); assert.match(en, /data-i18n="ui.watch">Watch<\/b>/); assert.match(en, /placeholder="Room code"/i); assert.match(en, />4–12 players</);
  assert.match(ru, /<html lang="ru">/); assert.match(ru, /data-i18n="ui.watch">[А-Яа-я ]+<\/b>/); assert.match(ru, /data-players="4–12">4–12 [а-я]+</);
  for (const page of [en, ru]) assert.match(page, />kept</);
  assert.ok(en.includes('en.webp') && !en.includes('ru.woff2')); assert.ok(ru.includes('ru.woff2') && !ru.includes('en.webp'));
});

test('packed files come out as they went in, and only for browsers that can read them', async t => {
  const body = 'const a = 1;\n'.repeat(500), { assets, get } = await site(t, { 'a.js': body, 'm.glb': 'glTF'.repeat(500) });
  await assets.pack();
  for (const [url, text] of [['/a.js', body], ['/m.glb', 'glTF'.repeat(500)]]) {
    const br = await get(url, { 'Accept-Encoding': 'gzip, br' });
    assert.equal(br.headers.get('content-encoding'), 'br'); assert.match(br.headers.get('vary'), /Accept-Encoding/); assert.equal(br.text, text);
    const plain = await get(url, { 'Accept-Encoding': 'identity' });
    assert.equal(plain.headers.get('content-encoding'), null); assert.equal(plain.text, text);
  }
});

// every address in the site's own scripts and styles must lead to a file, or the 3D loads twice or not at all
test('the real files: every import and every model gets a version', () => {
  const assets = createAssets({ pagesDir: PUBLIC, publicDir: PUBLIC });
  for (const url of ['/ds/table.js', '/ds/mafia.js', '/kingdoms/table3d.js', '/poker/table3d.js', '/spy/table3d.js', '/tycoon/board3d.js', '/ds/pieces/hat.glb', '/kingdoms/models/castle.glb']) assert.match(assets.version(url), /^[0-9a-f]{12}$/, url);
  assert.equal(assets.version('/ds/pieces/hat.glb'), assets.version('/ds/pieces/crown.glb'), 'the pieces share one version: stage.js puts their names together');
  assert.equal(assets.version('/kingdoms/models/castle.glb'), assets.version('/kingdoms/models/tavern.glb'));
});
