'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { DISTRICTS, CHARACTERS } = require('../src/citadels/cards');

const KINGDOMS = path.join(__dirname, '..', 'public', 'kingdoms');
const kinds = Object.keys(DISTRICTS);
const planner = import(pathToFileURL(path.join(KINGDOMS, 'plan.js')).href);

test('every Kingdoms card has its tall and its wide picture', () => {
  const wanted = [...kinds, ...Object.keys(CHARACTERS)].flatMap(k => [`${k}.webp`, `${k}-low.webp`]);
  assert.deepEqual(fs.readdirSync(path.join(KINGDOMS, 'cards')).sort(), wanted.sort());
});

test('every district has its 3D building, its kind of edge and a join to every other', async () => {
  const { edgeOf, between } = await planner;
  const models = new Set(fs.readdirSync(path.join(KINGDOMS, 'models')).map(f => path.basename(f, '.glb')));
  assert.deepEqual(kinds.filter(k => !models.has(k)), []);
  assert.deepEqual(Object.keys(edgeOf).sort(), [...kinds].sort());
  for (const a of kinds) for (const b of kinds) {
    assert.match(between(a, b), /^(bridge|wall|trees|houses)$/);
    assert.equal(between(a, b), between(b, a), `${a} and ${b}`);
  }
});

test('a town has a plot for every district, inside its box and apart from the others', async () => {
  const { plan } = await planner;
  for (const W of [140, 180, 270, 304, 374, 480, 700, 1300]) for (const H of [0, 70, 130, 220, 420]) for (let n = 0; n <= 20; n++) {
    const city = Array.from({ length: n }, (_, i) => kinds[(i * 7 + W) % kinds.length]), p = plan(city, W, H, 'player'), where = `${n} districts in ${W}x${H}`;
    assert.deepEqual(p.taken.map(q => q.kind), city, where);
    assert.deepEqual(plan(city, W, H, 'player'), p, `${where}: not the same twice`);
    assert.ok(p.left >= -1 && p.right <= W + 1, `${where}: ${p.left} to ${p.right}`);
    if (H) assert.ok(p.top >= -1 && p.bottom <= H + 1, `${where}: ${p.top} to ${p.bottom} high`);
    for (const [i, a] of p.taken.entries()) for (const b of p.taken.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) > p.w || Math.abs(a.y - b.y) > p.w * .8, `${where}: ${a.kind} and ${b.kind} stand in one place`);
  }
});
