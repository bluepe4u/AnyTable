'use strict';

// Loaded into the server process (node --require) by the browser tests only. It keeps track of the
// Tycoon rooms and lets the test, which forked the server, set the dice and arrange a position.
const { MonoRoom } = require('../src/monopoly/game');

const rooms = new Map();
const touch = MonoRoom.prototype.touch;
MonoRoom.prototype.touch = function () { rooms.set(this.code, this); return touch.call(this); };

const dice = []; // rolls to come: [2, 3], or [2, 3, 'bus'] in a turbo game
const { rollDice, rollSpeed } = MonoRoom.prototype;
let speed;
MonoRoom.prototype.rollDice = function () {
  if (!dice.length) return rollDice.call(this);
  const next = dice.shift();
  speed = next[2];
  return next.slice(0, 2);
};
MonoRoom.prototype.rollSpeed = function () {
  const s = speed;
  speed = undefined;
  return s === undefined ? rollSpeed.call(this) : s;
};

process.on('message', ({ id, op, code, body }) => {
  try {
    let result;
    if (op === 'dice') { dice.length = 0; dice.push(...body); }
    // `body` is the source of a function (room, args) run on the live room
    if (op === 'room') result = new Function('room', 'args', `return (${body.fn})(room, args)`)(rooms.get(code), body.args);
    process.send({ id, result });
  } catch (e) {
    process.send({ id, error: e.stack });
  }
});
