'use strict';

// Texas hold'em on the shared server: its own Socket.IO namespace (/poker) and room list, the
// same accounts as the other games. Rooms are saved to poker-rooms.json. Chips only, no money.

const fs = require('fs');
const path = require('path');
const { PokerRoom, MAX_PLAYERS } = require('./game');
const fair = require('./fair');
const { GameError } = require('../game');
const { limitSocket } = require('../ratelimit');
const { roomStore } = require('../db');
const { createVoiceHub } = require('../voice');
const { Bots, people, personHere } = require('../bots');

const ROOM_IDLE_MS = 60 * 60 * 1000;
const STICKERS = ['nh', 'gg', 'ship', 'fish', 'tilt', 'bluff', 'snap', 'cry', 'lucky', 'think', 'allin', 'cooler'];

function attachPoker({ io, app, users, api, currentUser, dataDir, codeTaken, strangers, onArchive = () => {}, onStart = () => {}, onSettle = () => {}, onRoom = () => {}, wallet }) {
  const voiceAllowed = room => users.features.voice && room.settings.voice !== false;
  const nsp = io.of('/poker');
  const voice = createVoiceHub(nsp, { strangers });
  const rooms = new Map(); // code -> PokerRoom
  const bots = new Bots({ game: 'poker', max: MAX_PLAYERS, isOpen: room => rooms.get(room.code) === room });
  const saved = roomStore(dataDir, 'poker', 'poker-rooms.json');
  let saveTimer = null;
  let shuttingDown = false;

  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      saved.save([...rooms.values()]);
    } catch (e) {
      console.error('Saving poker rooms failed:', e.message);
    }
  }
  const scheduleSave = () => { if (!saveTimer && !shuttingDown) saveTimer = setTimeout(saveNow, 1000); };

  function broadcast(room) {
    for (const s of nsp.adapter.rooms.get(room.code) || []) {
      const sock = nsp.sockets.get(s);
      if (sock?.data.playerId) sock.emit('state', room.viewFor(sock.data.playerId));
    }
  }

  // onRoom: `room` changed, or without one: a room is gone (the stream picture follows, src/live.js).
  // A room changes while it is restored too: it isn't in the list yet, and there is no picture either.
  function dropRoom(room) {
    room.dispose();
    rooms.delete(room.code);
    onRoom();
    scheduleSave();
  }

  const roomOptions = () => ({
    onChange: room => { broadcast(room); if (rooms.get(room.code) === room) onRoom(room); bots.update(room); scheduleSave(); },
    profileOf: userId => users.publicProfile(users.users[userId]),
    onGameEnd: results => users.recordPokerGame(results),
    onArchive,
    onStart,
    onSettle,
    wallet,
    features: () => users.features,
    fair,
  });

  function newCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code;
    do code = Array.from({ length: 4 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
    while (rooms.has(code) || codeTaken(code));
    return code;
  }

  try {
    for (const data of saved.load()) {
      try { rooms.set(data.code, PokerRoom.restore(data, roomOptions())); } catch (e) { console.error(`Could not restore poker room ${data.code}:`, e.message); }
    }
    console.log(`Restored ${rooms.size} poker room(s)`);
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Could not read poker rooms:', e.message);
  }

  nsp.use((socket, next) => {
    socket.data.userId = users.byToken(socket.handshake.auth?.token)?.id || null;
    next();
  });

  nsp.on('connection', socket => {
    limitSocket(socket);
    const me = () => {
      const user = users.users[socket.data.userId];
      if (!user) throw new GameError('err.loginRequired');
      return user;
    };
    // This page is no longer at its seat: the player is away, unless another page of theirs (a second
    // tab, a phone) is still there.
    const leaveSeat = () => {
      const room = rooms.get(socket.data.roomCode), pid = socket.data.playerId;
      if (!room || !pid) return;
      socket.leave(room.code);
      const stillHere = [...(nsp.adapter.rooms.get(room.code) || [])].some(s => nsp.sockets.get(s)?.data.playerId === pid);
      if (!stillHere) room.setConnected(pid, false);
    };
    const attach = (room, member) => {
      // coming from another room (Home, then a new one): its news must not reach this page any more
      if (socket.data.roomCode !== room.code) { voice.leave(socket); leaveSeat(); }
      socket.data.roomCode = room.code;
      socket.data.playerId = member.id;
      socket.join(room.code);
      socket.emit('session', { code: room.code, token: member.token });
      room.setConnected(member.id, true);
    };
    const ctx = () => {
      const room = rooms.get(socket.data.roomCode);
      if (!room || !socket.data.playerId) throw new GameError('err.notInRoom');
      return { room, pid: socket.data.playerId };
    };
    const on = (event, fn) => socket.on(event, (payload = {}, ack) => {
      try {
        const result = fn(payload || {});
        if (typeof ack === 'function') ack({ ok: true, ...(result && typeof result === 'object' ? { result } : {}) });
      } catch (e) {
        if (!(e instanceof GameError)) console.error(e);
        const error = e instanceof GameError ? { key: e.key, params: e.params } : { key: 'err.server', params: {} };
        if (typeof ack === 'function') ack({ ok: false, error });
      }
    });

    // withBots: a game against bots starts at once
    on('create', ({ withBots, lang }) => {
      const user = me();
      const room = new PokerRoom({ code: newCode(), ...roomOptions() });
      rooms.set(room.code, room);
      const host = room.join(user.username, { userId: user.id });
      if (withBots) bots.fill(room, host.id, lang);
      attach(room, host);
      if (withBots) room.start(host.id);
    });
    on('join', ({ code, spectate }) => {
      const user = me();
      const room = rooms.get(String(code || '').toUpperCase().trim());
      if (!room) throw new GameError('err.roomNotFound');
      attach(room, room.byUser(user.id) || room.join(user.username, { userId: user.id, spectate: !!spectate }));
    });
    on('resume', ({ code, token }) => {
      const room = rooms.get(String(code || '').toUpperCase());
      const member = room?.byToken(token);
      if (!member) throw new GameError('err.sessionExpired');
      attach(room, member);
    });
    voice.attach(socket, ctx, { allowed: voiceAllowed });

    on('leave', () => {
      const { room, pid } = ctx();
      voice.leave(socket);
      socket.leave(room.code);
      socket.data.playerId = null;
      room.leave(pid);
      // nobody can miss a room where only bots are left
      if (room.withBots() && !people(room).some(p => p.id !== pid)) dropRoom(room);
    });
    on('addBot', ({ lang }) => { const { room, pid } = ctx(); bots.add(room, pid, lang); });
    on('kick', ({ playerId }) => {
      const { room, pid } = ctx();
      room.kick(pid, playerId);
      for (const s of nsp.adapter.rooms.get(room.code) || []) {
        const sock = nsp.sockets.get(s);
        if (sock?.data.playerId === playerId) { voice.leave(sock); sock.data.playerId = null; sock.leave(room.code); sock.emit('kicked'); }
      }
    });

    const act = (event, method, args = () => []) => on(event, p => { const { room, pid } = ctx(); return room[method](pid, ...args(p)); });
    on('settings', p => {
      const { room, pid } = ctx();
      room.updateSettings(pid, p);
      if (!voiceAllowed(room)) voice.closeRoom(room.code);
    });
    act('ready', 'setReady', p => [p.ready]);
    act('watch', 'setSpectating', p => [p.on]);
    act('rename', 'rename', p => [p.playerId, p.name]);
    act('start', 'start');
    act('restart', 'restart');
    on('act', p => { const { room, pid } = ctx(); room.act(pid, String(p.type || ''), p.amount); });
    act('rabbit', 'rabbit');
    act('show', 'show');
    act('seed', 'setClientSeed', p => [p.seed]);
    on('fairLog', () => { const { room } = ctx(); return room.fairLog(); });
    act('sitOut', 'sitOut', p => [!!p.on]);
    act('rebuy', 'rebuy');
    act('sit', 'sit');
    act('pause', 'pause', p => [!!p.on]);
    act('finish', 'finish');
    // poker stickers instead of emoji (drawn on the client)
    on('react', ({ sticker }) => {
      const { room, pid } = ctx();
      if (!STICKERS.includes(sticker)) throw new GameError('err.invalidTarget');
      nsp.to(room.code).emit('reaction', { from: pid, sticker });
    });

    socket.on('disconnect', leaveSeat);
  });

  // the hand evaluator, shared with the browser: the table highlights what the server scores
  app.get('/poker/hand.js', (_req, res) => res.type('application/javascript').set('Cache-Control', 'no-cache').sendFile(path.join(__dirname, 'hand.js')));

  setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) if (!personHere(room) && now - room.lastActivity > ROOM_IDLE_MS) { room.abandon(); dropRoom(room); }
  }, 30 * 1000).unref();

  // a room as the admin and the "back to my game" button see it
  const summary = room => ({
    game: 'poker', code: room.code, phase: room.phase, lastActivity: room.lastActivity,
    players: room.players.map(p => ({ name: p.name, connected: p.connected })), spectators: room.spectators.length,
  });

  return {
    has: code => rooms.has(code),
    list: () => [...rooms.values()].map(summary),
    info: code => (rooms.has(code) ? summary(rooms.get(code)) : null),
    // the admin switched a feature off: turn it off in every room
    applyFeatures: f => {
      for (const room of rooms.values()) {
        if (!f.voice) voice.closeRoom(room.code); // the room's own choice stays for when it's back on
        room.touch();
      }
    },
    // an empty room for a table's next game: the first one in becomes the host
    create: (tableId = null, settings = null) => {
      const room = new PokerRoom({ code: newCode(), tableId, ...roomOptions() });
      // the table's house rules from last time (only settings this version knows)
      if (settings) for (const k of Object.keys(room.settings)) if (k in settings) room.settings[k] = settings[k];
      rooms.set(room.code, room);
      scheduleSave();
      return room.code;
    },
    userRooms: userId => [...rooms.values()].filter(r => r.byUser(userId)).map(summary),
    sockets: () => [...nsp.sockets.values()],
    // the admin closes a stuck room: everyone in it is sent back to the home screen
    end: code => {
      const room = rooms.get(code);
      if (!room) return false;
      for (const s of nsp.adapter.rooms.get(code) || []) {
        const sock = nsp.sockets.get(s);
        if (!sock) continue;
        voice.leave(sock);
        sock.data.playerId = null;
        sock.leave(code);
        sock.emit('kicked', { closed: true });
      }
      room.abandon();
      dropRoom(room);
      return true;
    },
    refreshUser: userId => { for (const room of rooms.values()) if (room.byUser(userId)) broadcast(room); },
    shutdown: () => { saveNow(); shuttingDown = true; },
    // for deleting an account (src/forget.js); saveRooms throws if it can't
    rooms, voice, saveRooms: () => saved.save([...rooms.values()]),
  };
}

module.exports = { attachPoker };
