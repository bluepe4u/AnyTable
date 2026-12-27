'use strict';

// Plays whole visits inside a stand-in for Discord and takes pictures: picking a game, the lobby,
// every new moment of the game, the results, the way to the next game. See README.md here.
//   node tools/rehearsal/run.js tycoon,laptop spy,phone,ru,3 ...   (game,box[,language[,people]])
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..');
const { chromium } = require('playwright');
const stand = require('../../e2e/discord-stand-in');
const { startServer, clearDialogs } = require('../../e2e/helpers');
const { nextMoves } = require('../../src/bots/moves');
const { SQUARES, GROUPS } = require('../../src/monopoly/board');
const check = require('./check');

const OUT = path.resolve(process.env.OUT || path.join(ROOT, 'data', 'rehearsal'));
const SCALE = Number(process.env.SCALE || 1); // 2 for pictures someone will look at
const FLAT = !!process.env.FLAT; // without the 3D: much faster
const SHOTS = Number(process.env.SHOTS || 14); // pictures of the game itself
const KIND = { mafia: 'mafia', tycoon: 'mono', spy: 'spy', kingdoms: 'cit' };
// short games, so a rehearsal reaches the end
const SHORT = { tycoon: { roundLimit: Number(process.env.ROUNDS || 4), turnSeconds: 60 }, kingdoms: { citySize: 4 }, spy: { rounds: 1 } };
const BOTS = { mafia: 5, tycoon: 3, spy: 3, kingdoms: 3 };

// what makes a moment new, from the player's own view of the room
const moment = (game, s) => {
  const g = s.game || {};
  if (game === 'mafia') return [s.phase, s.day, s.phase === 'speech' && s.speech.current === s.me.id, s.phase === 'night' && (s.night.myTarget ? 'done' : s.night.hasAction ? 'act' : ''), s.me.alive].join('-');
  if (game === 'tycoon') return [s.phase, g.turn?.stage, g.turn?.pid === s.me.id, !!g.auction, !!g.debts?.length, !!g.trades?.length].join('-');
  if (game === 'spy') return [s.phase, g.round?.stage, g.round?.asker === s.me.id].join('-');
  return [s.phase, g.stage, g.turn?.stage, g.turn?.pid === s.me.id, !!g.sel?.options].join('-');
};

async function visit(browser, discord, spec) {
  const [game, box, lang = 'en', people = 1] = spec.split(',');
  const tag = [game, box, lang, people].join('-');
  const names = lang === 'ru' ? ['Даниил', 'Анна-Мария', 'Константин', 'Оля'] : ['bluepeau.', 'Anna Marie', 'Constantine', 'Ben'];
  const notes = [];
  const note = x => { if (!notes.includes(x)) notes.push(x); };
  const instance = `i-${tag}`;
  const context = { locale: lang === 'ru' ? 'ru-RU' : 'en-US', deviceScaleFactor: SCALE };
  const before = async page => {
    if (!FLAT) await page.addInitScript(() => { if (/^\/(mafia|spy|tycoon|kingdoms)\//.test(location.pathname) && !/3d/.test(location.search)) history.replaceState(null, '', `${location.href}&3d`); });
  };
  const join = (name, i) => stand.open(browser, discord, name, instance, { box: i ? 'laptop' : box, context, before });
  const me = await join(names[0], 0);
  let n = 0;
  const shot = async name => {
    await me.waitForTimeout(FLAT ? 500 : 1500);
    await me.screenshot({ path: path.join(OUT, `${tag}-${String(++n).padStart(2, '0')}-${name}.jpg`), type: 'jpeg', quality: 86, timeout: 60000 });
    const inGame = await me.shell.locator('#game').isVisible();
    for (const x of await (inGame ? me.inGame(check) : me.inShell(check)).catch(e => [`CHECK ${e.message}`])) note(`${name}: ${x}`);
  };
  const quiet = page => clearDialogs({ locator: s => page.game.locator(s), waitForTimeout: ms => page.waitForTimeout(ms) });

  await me.shell.locator('.dc-game').first().waitFor();
  await shot('choice');
  await me.shell.locator(`[data-game="${KIND[game]}"]`).click();
  await me.game.locator('#lobby').waitFor();
  await quiet(me);
  await shot('lobby');
  const all = [me];
  for (let i = 1; i < people; i++) {
    all.push(await join(names[i], i));
    await all[i].game.locator('#lobby').waitFor();
    await quiet(all[i]);
  }
  if (SHORT[game]) await me.inGame(s => send('settings', s), SHORT[game]);
  for (let i = people - 1; i < BOTS[game]; i++) {
    await me.inGame(() => send('addBot', { lang }));
    await me.waitForTimeout(250);
  }
  await me.waitForTimeout(700);
  await shot('lobby-full');
  await me.inGame(() => document.querySelector('#startBtn').click());
  await Promise.all(all.map(p => p.game.locator('#game').waitFor()));
  if (game === 'mafia') {
    await shot('role');
    for (const p of all) { await p.game.locator('#revealCard').click(); await p.waitForTimeout(400); if (p === me) await shot('role-open'); await p.game.locator('#revealDone').click(); }
  }
  const seen = new Set();
  const until = Date.now() + Number(process.env.SECS || 150) * 1000;
  for (let s; (s = await me.inGame(() => state)).phase !== 'ended' && Date.now() < until;) {
    const key = moment(game, s);
    if (!seen.has(key) && seen.size < SHOTS) { seen.add(key); await shot(key); }
    for (const p of all) {
      const view = await p.inGame(() => state);
      for (const [event, payload] of nextMoves(KIND[game], view, { squares: SQUARES, groups: GROUPS }, () => true).slice(0, 4)) {
        const r = await p.inGame(([e, x]) => send(e, x), [event, payload || {}]);
        if (r && r.ok !== false && !r.error) break;
      }
    }
    await me.waitForTimeout(seen.size < SHOTS ? 500 : 150);
  }
  note(`ended: ${await me.inGame(() => state.phase)}`);
  await me.waitForTimeout(1500);
  await shot('results');
  await quiet(me);
  await me.waitForTimeout(3000);
  await shot('after');
  for (const p of all) for (const e of p.errors) note(`ERROR ${e}`);
  fs.writeFileSync(path.join(OUT, `${tag}.txt`), `${notes.join('\n')}\n`);
  console.log(`== ${tag}\n${notes.join('\n')}`);
  await Promise.all(all.map(p => p.context().close()));
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  stand.prepare();
  process.env.NODE_OPTIONS += ` --require "${path.join(__dirname, 'fast-bots.js')}"`;
  const server = await startServer();
  const discord = await stand.startDiscord(server);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const jobs = process.argv.slice(2);
  const worker = async () => { for (let job; (job = jobs.shift());) await visit(browser, discord, job).catch(e => console.log(`== ${job} FAILED ${e.stack}`)); };
  await Promise.all(Array.from({ length: Number(process.env.WORKERS || 2) }, worker));
  await browser.close();
  discord.stop();
  await server.stop();
})();
