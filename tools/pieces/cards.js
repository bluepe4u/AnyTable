'use strict';

// Draws the pictures on the Kingdoms cards (kingdoms.mjs) into public/kingdoms/cards/: for every
// district and character a tall one and a wide one, -low, for low cards and the row of characters.
// Run after changing a building or a character: node tools/pieces/cards.js [castle king ...]
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const { DISTRICTS, CHARACTERS } = require('../../src/citadels/cards');

const PUBLIC = path.join(__dirname, '..', '..', 'public'), OUT = path.join(PUBLIC, 'kingdoms', 'cards');
const only = process.argv.slice(2);
const cards = [...Object.entries(DISTRICTS).map(([kind, d]) => [kind, d.color]), ...Object.keys(CHARACTERS).map(c => [c, 'character'])].filter(([kind]) => !only.length || only.includes(kind));

(async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html>');
    const file = req.url === '/kingdoms.mjs' ? path.join(__dirname, 'kingdoms.mjs') : path.join(PUBLIC, path.normalize(req.url));
    fs.readFile(file, (err, data) => res.writeHead(err ? 404 : 200, { 'content-type': 'text/javascript' }).end(data));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  fs.mkdirSync(OUT, { recursive: true });
  for (const [kind, type] of cards) for (const low of [false, true]) {
    const src = await page.evaluate(async args => (await import('/kingdoms.mjs')).picture(...args), [kind, type, low]);
    fs.writeFileSync(path.join(OUT, `${kind}${low ? '-low' : ''}.webp`), Buffer.from(src.split(',')[1], 'base64'));
  }
  console.log(`${cards.length} cards`);
  await browser.close();
  server.close();
})().catch(e => { console.error(e); process.exit(1); });
