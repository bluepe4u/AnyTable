'use strict';

// Bots on the site itself: a visitor alone can play any of the five games. A bot is a player of the
// room without an account and without a connection ({ bot: 3 }: its name and picture); it sees what a
// player's page would see (viewFor) and calls the same room methods a player's page causes.
//
// Bots move only while a person is in the room, playing or watching, so an abandoned game rests.
// A game with bots counts for nothing: no statistics, no chips, no archive (see withBots() in the
// games), and it doesn't hold back an update of the site (deploy/update-tools.js).

const { GameError } = require('../game');
const { nextMoves } = require('./moves');

const NAMES = {
  en: ['Bot Anna', 'Bot Boris', 'Bot Clara', 'Bot Dima', 'Bot Emma', 'Bot Felix', 'Bot Greta', 'Bot Hugo', 'Bot Irma', 'Bot Jonas', 'Bot Kira'],
  ru: ['Бот Аня', 'Бот Боря', 'Бот Клара', 'Бот Дима', 'Бот Эмма', 'Бот Федя', 'Бот Грета', 'Бот Гоша', 'Бот Ира', 'Бот Женя', 'Бот Кира'],
};
const PLAYERS = { mafia: 6, mono: 4, spy: 5, cit: 4, poker: 5 }; // at the table after "Play with bots"
const DELAY = [900, 2600]; // ms before a move, so a person can follow what happens
const RETRY_MS = 4000; // after a move the game refused

// the bots' moves (src/bots/moves.js) as calls to the room
const ACTIONS = {
  mafia: {
    ready: (r, id, p) => r.setReady(id, p.ready), nightAction: (r, id, p) => r.nightAction(id, p.targetId),
    endSpeech: (r, id) => r.endSpeech(id), vote: (r, id, p) => r.vote(id, p.targetId), club: (r, id, p) => r.clubMove(id, p.move, p.value),
  },
  spy: {
    ready: (r, id, p) => r.setReady(id, p.ready), ask: (r, id, p) => r.ask(id, p.target), voteAccusation: (r, id, p) => r.voteAccusation(id, p.yes),
    finalVote: (r, id, p) => r.finalVote(id, p.target), spyGuess: (r, id, p) => r.spyGuess(id, p.location),
  },
  mono: {
    ready: (r, id, p) => r.setReady(id, p.ready), roll: (r, id) => r.roll(id), buy: (r, id) => r.buy(id), decline: (r, id) => r.decline(id),
    bus: (r, id, p) => r.busMove(id, p.choice), pick: (r, id, p) => r.pickSquare(id, p.square), bid: (r, id, p) => r.bid(id, p.amount),
    endTurn: (r, id) => r.endTurn(id), payBail: (r, id) => r.payBail(id), useJailCard: (r, id) => r.useJailCard(id),
    build: (r, id, p) => r.buildHouse(id, p.square), sell: (r, id, p) => r.sellHouse(id, p.square),
    mortgage: (r, id, p) => r.mortgage(id, p.square), unmortgage: (r, id, p) => r.unmortgage(id, p.square),
    payDebt: (r, id) => r.payDebt(id), bankrupt: (r, id) => r.declareBankruptcy(id), tradeRespond: (r, id, p) => r.respondTrade(id, p.id, p.accept),
  },
  cit: {
    ready: (r, id, p) => r.setReady(id, p.ready), pick: (r, id, p) => r.pick(id, p.char), gather: (r, id, p) => r.gather(id, p.choice),
    keep: (r, id, p) => r.keep(id, p.card), ability: (r, id, p) => r.ability(id, p), income: (r, id, p) => r.income(id, p),
    build: (r, id, p) => r.build(id, p), endTurn: (r, id) => r.endTurn(id),
  },
  poker: {
    ready: (r, id, p) => r.setReady(id, p.ready), act: (r, id, p) => r.act(id, p.type, p.amount),
    rebuy: (r, id) => r.rebuy(id), sitOut: (r, id, p) => r.sitOut(id, p.on),
  },
};

const people = room => [...room.players, ...room.spectators].filter(p => !p.bot);
const personHere = room => people(room).some(p => p.connected);

class Bots {
  // isOpen(room): is it still one of the site's rooms? board: Tycoon's squares and groups
  constructor({ game, max, isOpen, board = null, delay = DELAY, retryMs = RETRY_MS }) {
    Object.assign(this, { game, max, isOpen, board, delay, retryMs });
    this.timers = new WeakMap(); // room -> Map(bot's player id -> its next move)
  }

  // the host adds one bot in the lobby (removing one is the usual kick)
  add(room, pid, lang) {
    room.requireHost(pid);
    room.assert(room.phase === 'lobby', 'err.settingsLobbyOnly');
    const max = room.seats || this.max; // Mafia's competitive game has fewer seats
    room.assert(room.players.length < max, 'err.roomFull', { max });
    const names = NAMES[lang === 'ru' ? 'ru' : 'en'];
    const taken = [...room.players, ...room.spectators].map(p => p.name.toLowerCase());
    const n = names.findIndex((name, i) => !room.players.some(p => p.bot === i + 1) && !taken.includes(name.toLowerCase())) + 1;
    room.assert(n, 'err.roomFull', { max });
    room.join(names[n - 1], { bot: n });
  }

  // "Play with bots": the usual number of players for this game
  fill(room, pid, lang) {
    while (room.players.length < (room.settings.club ? room.seats : PLAYERS[this.game])) this.add(room, pid, lang);
  }

  // after every change in a room: each bot that has something to do gets a time to do it
  update(room) {
    if (!room.withBots() || !personHere(room)) return;
    for (const p of room.players) if (p.bot) this.plan(room, p);
  }

  plan(room, bot, wait) {
    if (!this.timers.has(room)) this.timers.set(room, new Map());
    const timers = this.timers.get(room);
    if (timers.has(bot.id) || !this.moves(room, bot).length) return;
    const [min, max] = this.delay;
    timers.set(bot.id, setTimeout(() => {
      timers.delete(bot.id);
      if (this.isOpen(room) && personHere(room) && room.player(bot.id)) this.act(room, bot);
    }, wait ?? min + Math.random() * (max - min)).unref());
  }

  moves(room, bot) { return nextMoves(this.game, room.viewFor(bot.id), this.board, p => !!p.bot); }

  // the first move the game takes; its change of the room plans what comes next
  act(room, bot) {
    for (const [event, payload] of this.moves(room, bot)) {
      try {
        ACTIONS[this.game][event](room, bot.id, payload || {});
        return;
      } catch (e) {
        if (!(e instanceof GameError)) console.error(`Bot in ${this.game}:${room.code}:`, e);
      }
    }
    this.plan(room, bot, this.retryMs);
  }
}

module.exports = { Bots, personHere, people, PLAYERS };
