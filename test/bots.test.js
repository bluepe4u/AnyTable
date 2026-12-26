'use strict';

// The site's own bots (src/bots): one person plays every game with them, on the real rooms.
const test = require('node:test');
const assert = require('node:assert');
const { Bots, PLAYERS } = require('../src/bots');
const { SQUARES, GROUPS } = require('../src/monopoly/board');

const MODULES = { mafia: '../src/game', spy: '../src/spyfall/game', cit: '../src/citadels/game', mono: '../src/monopoly/game', poker: '../src/poker/game' };
const CLASSES = { mafia: 'Room', spy: 'SpyRoom', cit: 'CitRoom', mono: 'MonoRoom', poker: 'PokerRoom' };
const board = { squares: SQUARES, groups: GROUPS };

// a room of one game with a person in it; `counted` collects what would reach the statistics
function table(t, game, opts = {}) {
  const mod = require(MODULES[game]);
  const Room = mod[CLASSES[game]];
  const counted = [];
  const wallet = { balance: () => 0, take: () => { counted.push('take'); return true; }, give: () => counted.push('give') };
  const s = { counted, open: true };
  // the wait between a poker hand and the next is the game's own
  const quick = { setTimer: (fn, ms) => setTimeout(fn, game === 'poker' ? Math.min(ms, 5) : ms), clearTimer: clearTimeout };
  const options = {
    ...quick, wallet, onChange: room => s.bots.update(room), onGameEnd: () => counted.push('stats'), onArchive: () => counted.push('archive'),
  };
  s.bots = new Bots({ game, max: mod.MAX_PLAYERS, isOpen: () => s.open, board, delay: [0, 1], retryMs: 2, ...opts });
  s.room = new Room({ code: 'TEST', ...options });
  s.me = s.room.join('Ann', { userId: 'ann' });
  s.restart = () => { s.room.dispose(); s.room = Room.restore(JSON.parse(JSON.stringify(s.room.toJSON())), options); };
  t.after(() => { s.open = false; s.room.dispose(); });
  return s;
}

// plays the person's seat until `done`
async function play(s, game, done, ms = 20000) {
  const seat = new Bots({ game, max: 12, isOpen: () => true, board, delay: [0, 0] });
  for (const end = Date.now() + ms; !done(s.room);) {
    assert.ok(Date.now() < end, `${game} stands still: ${s.room.phase} ${JSON.stringify(s.room.viewFor(s.me.id).game?.turn || {})}`);
    if (s.room.round?.stage === 'reveal') s.room.next(s.me.id);
    else if (seat.moves(s.room, s.me).length) seat.act(s.room, s.me);
    await new Promise(r => setTimeout(r, 1));
  }
}
const SETTINGS = { spy: { rounds: 2 }, cit: { districtsToEnd: 5, turnSeconds: 0, pickSeconds: 0 }, mono: { roundLimit: 5, turnSeconds: 0 }, mafia: { nightSeconds: 0, voteSeconds: 0 }, poker: {} };

for (const game of Object.keys(MODULES)) {
  test(`${game}: one person plays with bots to the end, nothing counts, and again`, async t => {
    const s = table(t, game);
    s.room.updateSettings(s.me.id, SETTINGS[game]);
    s.bots.fill(s.room, s.me.id, 'en');
    assert.equal(s.room.players.length, PLAYERS[game]);
    s.room.start(s.me.id);
    if (game === 'poker') {
      await play(s, game, r => r.g.handN >= 6);
      s.room.finish(s.me.id);
    }
    await play(s, game, r => r.phase === 'ended');
    assert.deepEqual(s.counted, []);
    if (game === 'mafia') assert.ok(s.room.viewFor(s.me.id).players.every(p => !p.rateable));
    assert.equal(s.room.hostId, s.me.id);
    s.room.restart(s.me.id);
    await new Promise(r => setTimeout(r, 30));
    assert.equal(s.room.players.filter(p => p.bot && p.ready).length, PLAYERS[game] - 1);
  });

  test(`${game}: bots rest while nobody is here and go on afterwards, also after a restart of the site`, async t => {
    const s = table(t, game);
    s.room.updateSettings(s.me.id, SETTINGS[game]);
    s.bots.fill(s.room, s.me.id, 'ru');
    s.room.start(s.me.id);
    s.room.setConnected(s.me.id, false);
    await new Promise(r => setTimeout(r, 20));
    let calls = 0;
    const act = s.bots.act;
    s.bots.act = function (...a) { calls++; return act.apply(this, a); };
    s.room.touch();
    await new Promise(r => setTimeout(r, 40));
    assert.equal(calls, 0);
    s.restart();
    assert.ok(s.room.players.every(p => p.connected === !!p.bot));
    s.room.setConnected(s.me.id, true);
    await play(s, game, () => calls > 8);
    // the site's update doesn't wait for it, and the host's part never goes to a bot
    assert.ok(s.room.toJSON().players.some(p => p.bot));
    s.room.leave(s.me.id);
    assert.ok(!s.room.players.find(p => p.id === s.room.hostId)?.bot);
  });

  test(`${game}: only the host adds bots, in the lobby, up to a full table; they keep their names`, t => {
    const s = table(t, game);
    const bob = s.room.join('Bot Anna', { userId: 'bob' }); // a person may have a bot's name
    assert.throws(() => s.bots.add(s.room, bob.id), /err.hostOnly/);
    while (s.room.players.length < s.bots.max && s.room.players.length < 11) s.bots.add(s.room, s.me.id, 'en');
    const made = s.room.players.filter(p => p.bot);
    assert.equal(new Set(made.map(p => p.name)).size, made.length);
    assert.ok(made.every(p => /^Bot /.test(p.name) && !p.userId));
    const seen = s.room.viewFor(bob.id).players.find(p => p.id === made[0].id);
    assert.equal(seen.bot, true);
    assert.match(seen.avatar, /^\/bots\/\d+\.svg$/);
    assert.throws(() => s.room.rename(s.me.id, made[0].id, 'Boris'), /err.invalidTarget/);
    s.room.kick(s.me.id, made[0].id);
    assert.equal(s.room.players.filter(p => p.bot).length, made.length - 1);
    if (s.room.players.length < s.bots.max) s.bots.add(s.room, s.me.id, 'en');
    s.room.kick(s.me.id, bob.id);
    while (s.room.players.length < s.bots.max) s.bots.add(s.room, s.me.id, 'en');
    assert.throws(() => s.bots.add(s.room, s.me.id, 'en'), /err.roomFull/);
    s.room.leave(s.me.id);
    assert.equal(s.room.hostId, null);
  });
}

test('poker: the same table without bots is played for site chips again', t => {
  const s = table(t, 'poker');
  s.room.wallet.balance = () => 1000;
  s.bots.add(s.room, s.me.id, 'en');
  s.room.start(s.me.id);
  s.room.finish(s.me.id);
  if (s.room.phase === 'playing') s.room.abandon();
  assert.deepEqual(s.counted, []);
  assert.equal(s.room.viewFor(s.me.id).game.siteChips, false);
  s.room.restart(s.me.id);
  s.room.kick(s.me.id, s.room.players.find(p => p.bot).id);
  s.room.join('Bob', { userId: 'bob' });
  s.room.start(s.me.id);
  assert.deepEqual(s.counted, ['take', 'take']);
});
