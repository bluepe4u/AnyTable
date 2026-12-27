'use strict';

// Voice chat signalling for all the games. Audio goes browser to browser (WebRTC); the server only
// keeps who is in a room's voice chat, relays connection offers between them, and hands out
// STUN/TURN servers. Who may hear whom (Mafia at night, players who are out) is decided by
// each sender's browser from the game state, so a phone never even sends audio it shouldn't.

const crypto = require('crypto');

const SIGNAL_MAX_BYTES = 20000; // an SDP offer is a few KB
const SIGNALS_PER_10S = 600; // twelve people joining at once: eleven connections, a few dozen messages each
const TURN_TTL_S = 12 * 60 * 60;

// STUN always; TURN (relay for strict networks) when the server has a shared secret configured.
function iceServers(userId) {
  const servers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  const secret = process.env.TURN_SECRET;
  const host = process.env.TURN_HOST;
  if (secret && host) {
    // coturn's "use-auth-secret": username = expiry:user, password = base64(HMAC-SHA1(secret, username))
    const username = `${Math.floor(Date.now() / 1000) + TURN_TTL_S}:${userId}`;
    const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
    servers.push({ urls: [`turn:${host}:3478?transport=udp`, `turn:${host}:3478?transport=tcp`], username, credential });
  }
  return servers;
}

// One per namespace: presence per room code. Joining gives each browser a new number (`conn`), so
// what was meant for a connection that is gone never reaches the one that replaced it.
// strangers(room): people who don't know each other can meet there. Their browsers then connect
// through our relay only, and nobody learns another player's internet address. Every list of people
// says so, because a table can be opened to strangers while its players are talking.
function createVoiceHub(nsp, { strangers = () => false } = {}) {
  const rooms = new Map(); // code -> Map(pid -> { sid, conn, mic }), with the room and whether it needs the relay
  let conns = 0;

  const peersOf = code => [...(rooms.get(code) || [])].map(([id, m]) => ({ id, conn: m.conn, mic: m.mic }));
  // once strangers could come in, it stays so until everyone has left the voice chat
  const relayOf = code => { const m = rooms.get(code); return !!m && (m.relay ||= strangers(m.room)); };
  const announce = code => nsp.to(code).emit('voice:peers', { peers: peersOf(code), relay: relayOf(code) });
  const forget = socket => { socket.data.voiceRoom = socket.data.voicePid = null; };

  function leave(socket) {
    const code = socket.data.voiceRoom;
    const pid = socket.data.voicePid;
    if (!code) return;
    const members = rooms.get(code);
    if (members?.get(pid)?.sid === socket.id) members.delete(pid);
    if (members && !members.size) rooms.delete(code);
    forget(socket);
    announce(code);
  }

  // ctx() -> { room, pid } for the socket's current room (throws when not in one)
  function attach(socket, ctx, { onTranscript, allowed = () => true } = {}) {
    let window = { start: Date.now(), n: 0 };
    const quietAck = ack => typeof ack === 'function' && ack({ ok: true });
    socket.on('voice:join', (payload, ack) => {
      try {
        const { room, pid } = ctx();
        if (!allowed(room)) throw new Error('voice off');
        if (socket.data.voiceRoom && socket.data.voiceRoom !== room.code) leave(socket);
        if (!rooms.has(room.code)) rooms.set(room.code, Object.assign(new Map(), { room, relay: false }));
        const members = rooms.get(room.code);
        // the same player on another device: the voice chat moves here
        const before = members.get(pid);
        const other = before && before.sid !== socket.id && nsp.sockets.get(before.sid);
        if (other) { forget(other); other.emit('voice:off', { moved: true }); }
        const conn = ++conns;
        members.set(pid, { sid: socket.id, conn, mic: !!payload?.mic });
        socket.data.voiceRoom = room.code;
        socket.data.voicePid = pid;
        announce(room.code);
        if (typeof ack === 'function') ack({ ok: true, conn, relay: relayOf(room.code), peers: peersOf(room.code) });
      } catch {
        if (typeof ack === 'function') ack({ ok: false, error: { key: 'err.voiceOff', params: {} } });
      }
    });
    socket.on('voice:leave', (_p, ack) => { leave(socket); quietAck(ack); });
    // someone who only listened turned their microphone on, or lost it
    socket.on('voice:mic', payload => {
      const me = rooms.get(socket.data.voiceRoom)?.get(socket.data.voicePid);
      if (!me || me.mic === !!payload?.on) return;
      me.mic = !!payload?.on;
      announce(socket.data.voiceRoom);
    });
    // who is in the voice chat of the room I'm in, also before joining it
    socket.on('voice:peers', (_p, ack) => {
      if (typeof ack !== 'function') return;
      let code = null;
      try { code = ctx().room.code; } catch {}
      ack({ ok: true, peers: code ? peersOf(code) : [] });
    });
    socket.on('voice:signal', payload => {
      const { to, conn, data } = payload || {};
      const code = socket.data.voiceRoom;
      if (!code || !to) return;
      if (Date.now() - window.start > 10000) window = { start: Date.now(), n: 0 };
      if (++window.n > SIGNALS_PER_10S) return;
      if (JSON.stringify(data || null).length > SIGNAL_MAX_BYTES) return;
      const members = rooms.get(code);
      const me = members?.get(socket.data.voicePid);
      const them = members?.get(to);
      if (!me || !them || them.conn !== conn) return;
      nsp.sockets.get(them.sid)?.emit('voice:signal', { from: socket.data.voicePid, conn: me.conn, data });
    });
    if (onTranscript) {
      socket.on('voice:transcript', (payload, ack) => {
        try {
          const { text } = payload || {};
          const { room, pid } = ctx();
          onTranscript(room, pid, text);
          quietAck(ack);
        } catch (e) {
          if (typeof ack === 'function') ack({ ok: false, quiet: true, error: { key: e.key || 'err.server', params: {} } });
        }
      });
    }
    socket.on('disconnect', () => leave(socket));
  }

  // everyone out of a room's voice chat (the admin or the host turned it off)
  function closeRoom(code) {
    for (const { sid } of rooms.get(code)?.values() || []) {
      const s = nsp.sockets.get(sid);
      if (s) { forget(s); s.emit('voice:off', {}); }
    }
    rooms.delete(code);
    announce(code);
  }

  return { attach, leave, peersOf, closeRoom };
}

module.exports = { createVoiceHub, iceServers };
