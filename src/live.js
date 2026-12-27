'use strict';

// The stream picture: a page for streaming programs such as OBS (public/live/). It shows an
// account's game the way it looks to everyone at the table, so a streamer can play in the normal
// page while the viewers see this one. Each account has one private link. It follows the account
// from room to room, and it only shows: the connection takes no moves and can't join anything.
//
// Whatever is sent here is on a stream, so a view lists what may be shown. Never build one from
// viewFor() with a few things taken out: the next secret added there would be on the stream too.
// Not in a view: room codes, chats, players' ids and tokens, and who has acted at night. (The address
// of an uploaded photo has its account's id in it, as on every page; nobody can sign in with that.)

const { PHASES } = require('./game');

const MAX_PICTURES = 10; // open at once for one account
const AWAY_MS = 30 * 1000; // a player whose page reloads or loses its connection keeps the picture

// what happened, for viewers who came late
const STORY = new Set(['log.morningKilled', 'log.morningNobody', 'log.votedOut', 'log.noneVotedOut',
  ...['killed', 'miss', 'votedOut', 'lifted', 'stay', 'noVote.removed', 'noVote.nobody', 'noVote.one', 'removed.table', 'removed.left'].map(k => `club.log.${k}`)]);

function mafiaView(room, userId) {
  const { phase, settings } = room;
  const seat = id => room.player(id)?.seat ?? null; // players are told apart by their seats
  const roleShown = p => phase === PHASES.ENDED || (phase !== PHASES.LOBBY && !room.club && !p.alive && settings.revealRoleOnDeath);
  const view = {
    game: 'mafia', phase, day: room.day, family: !!settings.family && !settings.club,
    players: room.players.map(p => ({
      seat: p.seat, name: p.name, alive: p.alive, online: p.connected, streamer: p.userId === userId,
      avatar: p.bot ? `/bots/${p.bot}.svg` : room.profileOf(p.userId)?.avatar || null,
      role: roleShown(p) ? p.role : null,
    })),
    story: room.log.filter(e => STORY.has(e.key)).slice(-8)
      .map(({ day, key, params: { n, name, role, tally, skips, who } }) => ({ day, key, params: { n, name, role, tally, skips, who: who?.map(x => ({ n: x.n, name: x.name })) } })),
    until: null, // when the clock runs out, and how many seconds it had
    seconds: null,
    winner: phase === PHASES.ENDED ? room.winner : null,
  };
  if (phase === PHASES.LOBBY) view.until = room.countdownEndsAt;
  if (room.club) return clubView(room.club, view, seat);
  if (phase === PHASES.NIGHT) Object.assign(view, { until: room.nightEndsAt, seconds: settings.nightSeconds });
  if (phase === PHASES.SPEECH) {
    const { order, index, endsAt } = room.speech;
    Object.assign(view, { until: endsAt, seconds: settings.speechSeconds, speaker: seat(order[index]), next: seat(order[index + 1]) });
  }
  if (phase === PHASES.VOTE) {
    Object.assign(view, {
      until: room.voteEndsAt, seconds: settings.voteSeconds,
      votes: Object.entries(room.votes).map(([from, to]) => ({ from: seat(from), to: to === 'skip' ? 'skip' : seat(to) })),
    });
  }
  return view;
}

// The competitive game (mafia-club.js): whose turn it is, who is nominated, and the votes for a name
// once its call is over, as the table sees them. Until then a vote is known only to whoever cast it.
function clubView(club, view, seat) {
  const { s } = club, seats = ids => ids.map(seat), told = s.stage === 'news' ? s.news : null;
  if (s.stage === 'over') return view;
  Object.assign(view, { until: s.held ? null : s.endsAt, seconds: s.seconds });
  view.club = {
    step: s.stage, silent: s.silent, again: s.vote?.round > 1,
    nominated: seats(s.nominated.map(x => x.target)),
    called: s.stage === 'vote' ? seat(s.vote.candidates[s.vote.index]) : null,
    news: told && { kind: told.kind, why: told.why, who: seats(told.ids || []) },
    leave: s.stage === 'lift' ? seats(s.lift.candidates) : null,
  };
  if (s.turn) Object.assign(view, { speaker: seat(s.turn), next: seat(s.queue.find(id => s.stage === 'words' || club.player(id).alive)) });
  // the last call ends the vote, so its result is shown with the news
  const ballot = s.vote ? { ...s.vote, over: s.vote.index } : told?.kind === 'votedOut' ? { ...s.ballots.at(-1), over: Infinity } : null;
  if (ballot) view.votes = Object.entries(ballot.votes).filter(([, to]) => ballot.candidates.indexOf(to) < ballot.over).map(([from, to]) => ({ from: seat(from), to: seat(to) }));
  return view;
}

/**
 * `rooms`: the Mafia rooms by code. `tell(userId, open)` is called when an account's picture is
 * opened somewhere, and when the last one is closed.
 */
function createLive({ io, users, rooms, tell }) {
  const live = io.of('/live');
  const open = userId => [...live.sockets.values()].filter(s => s.data.owner === userId);

  const cameAt = (room, userId) => room.cameAt.get(userId) || 0;
  // the room the account is at now; with several open, the one it came to last
  const roomOf = userId => [...rooms.values()].filter(room => room.byUser(userId)?.connected)
    .sort((a, b) => cameAt(b, userId) - cameAt(a, userId) || b.lastActivity - a.lastActivity)[0] || null;

  // Only a changed picture is sent: a message without a change would tell that someone at the table
  // has just made a secret move.
  function show(socket) {
    const { data } = socket, { owner, room: last } = data;
    clearTimeout(data.timer);
    let room = roomOf(owner);
    // gone from the room in the picture, but not to a newer one: maybe the page only reloads
    const seat = last && rooms.has(last.code) && last.byUser(owner);
    if (!seat || seat.connected || (room && cameAt(room, owner) > cameAt(last, owner))) data.awayAt = null;
    else {
      data.awayAt ||= Date.now();
      const left = data.awayAt + AWAY_MS - Date.now();
      if (left > 0) { room = last; data.timer = setTimeout(show, left, socket).unref(); }
    }
    const view = room && mafiaView(room, owner), text = JSON.stringify(view);
    data.room = room;
    if (text === data.sent) return;
    data.sent = text;
    socket.emit('picture', view, Date.now());
  }

  live.use((socket, next) => {
    const user = users.byLiveKey(socket.handshake.auth?.key);
    if (!user) return next(new Error('gone'));
    if (open(user.id).length >= MAX_PICTURES) return next(new Error('full'));
    socket.data.owner = user.id; // not userId: this isn't the player
    next();
  });
  live.on('connection', socket => {
    const { owner } = socket.data;
    if (open(owner).length === 1) tell(owner, true);
    socket.on('disconnect', () => {
      clearTimeout(socket.data.timer);
      if (!open(owner).length) tell(owner, false);
    });
    show(socket);
  });

  return {
    // `room` changed, or without one: a room is gone
    update(room) {
      for (const s of live.sockets.values()) if (!room || s.data.room === room || room.byUser(s.data.owner)) show(s);
    },
    isOpen: userId => open(userId).length > 0,
    // a new link: whoever has the old one sees nothing more
    renew(user) {
      const key = users.liveKey(user, true);
      this.close(user.id);
      return key;
    },
    close(userId) { for (const s of open(userId)) s.disconnect(true); },
  };
}

module.exports = { createLive, mafiaView };
