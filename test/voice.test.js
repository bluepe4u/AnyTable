'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { createVoiceHub, iceServers } = require('../src/voice');
const insights = require('../src/insights');

// a tiny stand-in for a Socket.IO namespace and its sockets
function fakeNsp() {
  const sockets = new Map();
  const sent = [];
  const nsp = { sockets, to: code => ({ emit: (ev, data) => sent.push({ code, ev, data }) }) };
  const connect = (id, room, pid) => {
    const s = new EventEmitter();
    s.id = id;
    s.data = {};
    s.got = [];
    s.emit = (ev, data) => s.got.push({ ev, data });
    s.fire = (ev, payload, ack) => EventEmitter.prototype.emit.call(s, ev, payload, ack);
    sockets.set(id, s);
    return { s, ctx: () => ({ room: { code: room }, pid }) };
  };
  return { nsp, connect, sent };
}

const join = (x, payload = {}) => { let got = null; x.s.fire('voice:join', payload, r => { got = r; }); return got; };

test('voice hub: presence per room, offers relayed only to someone in the same voice chat', () => {
  const { nsp, connect, sent } = fakeNsp();
  const hub = createVoiceHub(nsp);
  const a = connect('s1', 'ROOM', 'pa');
  const b = connect('s2', 'ROOM', 'pb');
  const c = connect('s3', 'OTHER', 'pc');
  for (const x of [a, b, c]) hub.attach(x.s, x.ctx);
  const [ja, jb, jc] = [join(a, { mic: true }), join(b), join(c)];
  const both = [{ id: 'pa', conn: ja.conn, mic: true }, { id: 'pb', conn: jb.conn, mic: false }];
  assert.deepStrictEqual(hub.peersOf('ROOM'), both);
  assert.deepStrictEqual(sent.at(-2).data.peers, both);
  assert.deepStrictEqual(jb.peers, both);
  const offer = { description: { type: 'offer', sdp: 'x' } };
  a.s.fire('voice:signal', { to: 'pb', conn: jb.conn, data: offer });
  assert.deepStrictEqual(b.s.got.at(-1), { ev: 'voice:signal', data: { from: 'pa', conn: ja.conn, data: offer } });
  a.s.fire('voice:signal', { to: 'pc', conn: jc.conn, data: {} }); // a different room: dropped
  assert.strictEqual(c.s.got.length, 0);
  a.s.fire('voice:signal', { to: 'pb', conn: jb.conn, data: { big: 'x'.repeat(30000) } }); // too big: dropped
  assert.strictEqual(b.s.got.length, 1);
  b.s.fire('disconnect');
  assert.deepStrictEqual(hub.peersOf('ROOM'), both.slice(0, 1));
});

test('voice hub: a message for a connection that is gone never reaches the one after it', () => {
  const { nsp, connect } = fakeNsp();
  const hub = createVoiceHub(nsp);
  const a = connect('s1', 'ROOM', 'pa');
  const b = connect('s2', 'ROOM', 'pb');
  for (const x of [a, b]) hub.attach(x.s, x.ctx);
  join(a);
  const first = join(b);
  b.s.fire('disconnect');
  const again = connect('s4', 'ROOM', 'pb');
  hub.attach(again.s, again.ctx);
  const second = join(again);
  assert.notStrictEqual(second.conn, first.conn);
  a.s.fire('voice:signal', { to: 'pb', conn: first.conn, data: {} });
  assert.strictEqual(again.s.got.length, 0);
  a.s.fire('voice:signal', { to: 'pb', conn: second.conn, data: {} });
  assert.strictEqual(again.s.got.length, 1);
});

test('voice hub: joining on a second device moves the voice chat there', () => {
  const { nsp, connect } = fakeNsp();
  const hub = createVoiceHub(nsp);
  const laptop = connect('s1', 'ROOM', 'pa');
  const phone = connect('s2', 'ROOM', 'pa');
  const b = connect('s3', 'ROOM', 'pb');
  for (const x of [laptop, phone, b]) hub.attach(x.s, x.ctx);
  join(laptop);
  const jb = join(b);
  const { conn } = join(phone);
  assert.deepStrictEqual(laptop.s.got.at(-1), { ev: 'voice:off', data: { moved: true } });
  laptop.s.fire('voice:signal', { to: 'pb', conn: jb.conn, data: {} }); // no longer in it
  assert.strictEqual(b.s.got.length, 0);
  laptop.s.fire('disconnect'); // closing the laptop doesn't take the phone out
  assert.deepStrictEqual(hub.peersOf('ROOM').find(p => p.id === 'pa'), { id: 'pa', conn, mic: false });
});

test('voice hub: a listener turns the microphone on; everyone out when the voice chat is closed', () => {
  const { nsp, connect, sent } = fakeNsp();
  const hub = createVoiceHub(nsp);
  const a = connect('s1', 'ROOM', 'pa');
  hub.attach(a.s, a.ctx);
  a.s.fire('voice:mic', { on: true }); // not in it yet
  assert.strictEqual(sent.length, 0);
  let seen = null;
  a.s.fire('voice:peers', {}, r => { seen = r.peers; });
  assert.deepStrictEqual(seen, []);
  join(a);
  a.s.fire('voice:mic', { on: true });
  assert.strictEqual(sent.at(-1).data.peers[0].mic, true);
  hub.closeRoom('ROOM');
  assert.deepStrictEqual(a.s.got.at(-1), { ev: 'voice:off', data: {} });
  assert.deepStrictEqual(sent.at(-1).data.peers, []);
});

test('voice hub: where strangers meet, browsers are told to use the relay only', () => {
  const { nsp, connect } = fakeNsp();
  const hub = createVoiceHub(nsp, { strangers: room => room.code === 'OPEN' });
  const a = connect('s1', 'OPEN', 'pa');
  const b = connect('s2', 'ROOM', 'pb');
  for (const x of [a, b]) hub.attach(x.s, x.ctx);
  assert.strictEqual(join(a).relay, true);
  assert.strictEqual(join(b).relay, false);
});

test('voice hub: a table opened to strangers while its players talk needs the relay from the next one who joins', () => {
  const { nsp, connect, sent } = fakeNsp();
  let open = false;
  const hub = createVoiceHub(nsp, { strangers: () => open });
  const [a, b, c] = ['pa', 'pb', 'pc'].map((pid, i) => connect(`s${i}`, 'ROOM', pid));
  for (const x of [a, b, c]) hub.attach(x.s, x.ctx);
  assert.strictEqual(join(a).relay, false);
  open = true;
  assert.strictEqual(join(b).relay, true);
  assert.strictEqual(sent.at(-1).data.relay, true); // and so does everyone already in it
  open = false; // the stranger is still there
  assert.strictEqual(join(c).relay, true);
  for (const x of [a, b, c]) x.s.fire('voice:leave');
  assert.strictEqual(join(a).relay, false);
});

test('voice hub: a message without its fields is ignored', () => {
  const { nsp, connect } = fakeNsp();
  const hub = createVoiceHub(nsp);
  const a = connect('s1', 'ROOM', 'pa');
  hub.attach(a.s, a.ctx, { onTranscript: (_room, _pid, text) => { assert.strictEqual(text, undefined); } });
  for (const joined of [false, true]) {
    if (joined) a.s.fire('voice:join', null);
    for (const ev of ['voice:signal', 'voice:transcript', 'voice:peers', 'voice:mic', 'voice:leave']) for (const payload of [null, undefined, 1, 'x']) assert.doesNotThrow(() => a.s.fire(ev, payload));
  }
});

test('ice servers: STUN always; TURN with time-limited credentials when configured', () => {
  delete process.env.TURN_SECRET;
  assert.strictEqual(iceServers('u1').length, 1);
  process.env.TURN_SECRET = 'shh';
  process.env.TURN_HOST = 'example.com';
  const turn = iceServers('u1')[1];
  assert.match(turn.username, /^\d+:u1$/);
  assert.strictEqual(turn.credential, crypto.createHmac('sha1', 'shh').update(turn.username).digest('base64'));
  delete process.env.TURN_SECRET;
  delete process.env.TURN_HOST;
});

test('insights: off without a key; with one, the reply is parsed and trimmed to real names', async () => {
  const record = {
    winner: 'town', timeline: [{ type: 'vote', day: 1, out: 'Ann' }],
    players: [{ name: 'Ann', role: 'mafia', survived: false }, { name: 'Bob', role: 'cop', survived: true }, { name: 'Cat', role: 'hooker', survived: true }],
    transcript: [1, 2, 3].map(i => ({ name: 'Bob', text: `line ${i}`, phase: 'speech', day: 1, channel: 'town' })),
  };
  delete process.env.ANTHROPIC_API_KEY;
  assert.strictEqual(await insights.analyzeMafia(record), null);
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const realFetch = global.fetch;
  let sentBody = null;
  global.fetch = async (url, opts) => {
    sentBody = JSON.parse(opts.body);
    const reply = { summary: 'Bob found her.', moments: ['m1'], players: [{ name: 'Bob', line: 'sharp', accused: ['Ann', 'Ghost'] }, { name: 'Ghost', line: 'x' }], mvp: 'Bob', bestBluff: 'Nobody' };
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Here: ' + JSON.stringify(reply) }] }) };
  };
  try {
    const ins = await insights.analyzeMafia(record, 'en');
    assert.strictEqual(ins.summary, 'Bob found her.');
    assert.deepStrictEqual(ins.players, [{ name: 'Bob', line: 'sharp', accused: ['Ann'] }]);
    assert.strictEqual(ins.mvp, 'Bob');
    assert.strictEqual(ins.bestBluff, null);
    assert.match(sentBody.messages[0].content, /Bob: line 2/);
    // the role's name on the players' screens, never our internal one
    assert.match(sentBody.messages[0].content, /Cat: singer/);
    await insights.analyzeMafia(record, 'ru');
    assert.match(sentBody.messages[0].content, /Cat: ночная бабочка/);
    assert.doesNotMatch(sentBody.messages[0].content, /hooker/);
  } finally {
    global.fetch = realFetch;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test('round note: parsed and kept to real names of players in that day', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const realFetch = global.fetch;
  let sent = '';
  global.fetch = async (url, opts) => {
    sent = JSON.parse(opts.body).messages[0].content;
    const reply = {
      summary: 'C pushed A.', accusations: [{ from: 'C', to: 'A', strength: 7, why: 'quiet' }, { from: 'C', to: 'Ghost', strength: 1 }, { from: 'A', to: 'A', strength: 1 }],
      defenses: [{ from: 'B', to: 'A' }], alliances: [{ players: ['A', 'B'], why: 'backed each other' }, { players: ['A'] }],
      suspects: [{ name: 'A', by: ['C', 'Ghost'] }], quotes: [{ name: 'A', text: 'это не я' }],
    };
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: JSON.stringify(reply) }] }) };
  };
  try {
    const note = await insights.analyzeRound({ day: 1, alive: ['A', 'B', 'C'], morning: null, earlier: [], lines: [{ name: 'C', text: 'подозреваю А' }], votes: [['C', 'A']], out: 'A' });
    assert.deepStrictEqual(note.accusations, [{ from: 'C', to: 'A', strength: 3, why: 'quiet' }]);
    assert.deepStrictEqual(note.alliances, [{ players: ['A', 'B'], why: 'backed each other' }]);
    assert.deepStrictEqual(note.suspects, [{ name: 'A', by: ['C'] }]);
    assert.match(sent, /C: подозреваю А/);
    assert.match(sent, /do NOT know anyone's role/);
  } finally {
    global.fetch = realFetch;
    delete process.env.ANTHROPIC_API_KEY;
  }
});
