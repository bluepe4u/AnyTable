'use strict';

const crypto = require('crypto');
const { GameError } = require('./game');
const { Saved } = require('./db');

// The stars players give after a game, and the line they may add. Saved without the player's name,
// account, room or address, and with the day instead of the time, which a list of finished games would
// turn into a name. Gone after 90 days.

const DAY_MS = 86400000;
const KEEP_MS = 90 * DAY_MS;
const MAX_LINE = 200; // characters
const LINES_SHOWN = 50;

class Feedback {
  constructor(dir, { now = () => Date.now() } = {}) {
    this.store = new Saved(dir, 'feedback', { answers: 'map' });
    this.now = now;
    this.answers = this.store.load().answers || {}; // id -> { at, game, bots, lang, stars, line }
    // Who gave which answer about the game a room has just played, so another tap changes it instead of
    // adding one. Only in memory, and gone with the room: room -> { gameId, ids: Map(account -> answer) }
    this.given = new WeakMap();
    this.prune();
  }

  save() { this.store.save({ answers: this.answers }); }

  // noon, so it's the same date nearly everywhere
  today() { return (Math.floor(this.now() / DAY_MS) + 0.5) * DAY_MS; }

  prune() {
    const old = Object.keys(this.answers).filter(id => this.answers[id].at < this.now() - KEEP_MS);
    for (const id of old) delete this.answers[id];
    if (old.length) this.save();
  }

  // `line` is left out when only the stars change
  give(room, game, userId, { stars, line, lang }) {
    if (room?.phase !== 'ended' || !room.players.some(p => p.userId === userId)) throw new GameError('err.starsLate');
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new GameError('err.invalidTarget');
    this.prune();
    let given = this.given.get(room);
    if (given?.gameId !== room.gameId) this.given.set(room, given = { gameId: room.gameId, ids: new Map() });
    const id = given.ids.get(userId) || crypto.randomBytes(8).toString('hex');
    given.ids.set(userId, id);
    const answer = (this.answers[id] ||= { at: this.today(), game, bots: room.withBots(), lang: lang === 'ru' ? 'ru' : 'en', line: '' });
    answer.stars = stars;
    if (typeof line === 'string') answer.line = [...line.trim().replace(/\s+/g, ' ')].slice(0, MAX_LINE).join('');
    this.save();
  }

  // the admin's view: the average for each game, those with bots apart, and the latest lines
  summary() {
    this.prune();
    const all = Object.values(this.answers).reverse().sort((a, b) => b.at - a.at); // they are kept in the order they came
    const games = {};
    for (const { game, bots, stars } of all) {
      const g = (games[`${game}:${bots}`] ||= { game, bots, count: 0, stars: 0 });
      g.count += 1;
      g.stars += stars;
    }
    return {
      games: Object.values(games).map(g => ({ ...g, stars: g.stars / g.count })).sort((a, b) => a.bots - b.bots || b.stars - a.stars),
      lines: all.filter(a => a.line).slice(0, LINES_SHOWN),
    };
  }
}

module.exports = { Feedback, KEEP_MS };
