'use strict';

// Loaded into the server process (node --require) by the browser tests only. It keeps track of the
// Tycoon rooms and lets the test, which forked the server, set the dice and arrange a position.
const { MonoRoom } = require('../src/monopoly/game');

const rooms = new Map();
const touch = MonoRoom.prototype.touch;
MonoRoom.prototype.touch = function () { rooms.set(this.code, this); return touch.call(this); };

// Earlier games can still roll on a timer. Only the intended room gets these dice.
function setDice(room, rolls) {
  let speed;
  room.rollDice = () => {
    const next = rolls.shift(); // [2, 3], or [2, 3, 'bus'] in a turbo game
    speed = next?.[2];
    return next ? next.slice(0, 2) : MonoRoom.prototype.rollDice.call(room);
  };
  room.rollSpeed = () => {
    const s = speed;
    speed = undefined;
    return s === undefined ? MonoRoom.prototype.rollSpeed.call(room) : s;
  };
}

process.on('message', ({ id, op, code, body }) => {
  try {
    let result;
    if (op === 'dice') setDice(rooms.get(code), body);
    // `body` is the source of a function (room, args) run on the live room
    if (op === 'room') result = new Function('room', 'args', `return (${body.fn})(room, args)`)(rooms.get(code), body.args);
    process.send({ id, result });
  } catch (e) {
    process.send({ id, error: e.stack });
  }
});

// the rooms of the other games, for op 'room'
const others = [require('../src/game').Room, require('../src/spyfall/game').SpyRoom, require('../src/poker/game').PokerRoom, require('../src/citadels/game').CitRoom];
for (const { prototype } of others) {
  const { touch: changed } = prototype;
  prototype.touch = function () { rooms.set(this.code, this); return changed.call(this); };
}
