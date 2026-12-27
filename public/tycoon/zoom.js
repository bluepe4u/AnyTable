'use strict';

// Tycoon: the board comes closer while something happens on it, and goes back by itself.
// mono.js tells what goes on: a roll, every step of a piece, what changed. This file picks the part of the
// board to show and for how long. The 3D board moves its camera there (look() in board3d.js), the flat one is
// enlarged by the styles. A player's own look at the board comes first: see free().
/* global $, store, t, esc, reducedMotion, gridPos, BOARD, view3d, moveBacklog, skipAnim */
const Zoom = (() => {
  const KEY = 'mono.whole'; // 'on': always the whole board
  const SIZE = 12.4; // the board in squares: nine of 1 between two corners of 1.7
  const MOST = 10.8; // more than this much of it is the whole board
  const PIECE = [6.6, 1], BUILDING = [5.2, .5]; // how much to show at least, and how much around the squares it is about
  const STAY = 1500, GLIDE = 900; // ms: how long it stays after the last event, how long the way takes
  const board = $('#board'), body = document.body;

  const row = document.createElement('label');
  row.className = 'set-row zoom-row';
  row.innerHTML = `<span data-i18n="mono.zoom">${esc(t('mono.zoom'))}</span><input type="checkbox" class="switch" id="zoomSwitch">`;
  $('#rulesBtn').before(row);
  const box = row.lastElementChild;
  box.checked = store.get(KEY) !== 'on';
  box.onchange = () => { store.set(KEY, box.checked ? null : 'on'); if (!box.checked) out(); };

  // ---------- parts of the board: [left, top, right, bottom] in squares ----------
  const DICE = [4.6, 5.6, 7.8, 8];
  function cell(i) {
    const [row, col] = gridPos(i), from = n => (n === 1 ? 0 : n - .3), wide = n => (n === 1 || n === 11 ? 1.7 : 1);
    return [from(col), from(row), from(col) + wide(col), from(row) + wide(row)];
  }
  /** A square part of the board, { x, y, size }, with all of `cells` in it; null when that is nearly the whole board. */
  function part(cells, [least, around]) {
    const [l, t, r, b] = cells.reduce((a, c) => [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[2], c[2]), Math.max(a[3], c[3])]);
    const size = Math.max(least, Math.max(r - l, b - t) + 2 * around);
    if (size > MOST) return null;
    const at = (from, to) => Math.max(-.3, Math.min(SIZE + .3 - size, (from + to - size) / 2)); // no more than the rim beside the board
    return { x: at(l, r), y: at(t, b), size };
  }

  // ---------- going there and back ----------
  let close = false, back = null, ended = null, diceUntil = 0;
  function aim(p) {
    if (!p && !close) return;
    close = !!p;
    clearTimeout(ended);
    if (p) body.classList.add('board-close');
    else ended = setTimeout(() => body.classList.remove('board-close'), GLIDE + 100);
    // the flat board: its rim is 1.5% wide, and the part never reaches past the edge
    const s = p ? SIZE / p.size : 1, unit = 97 / SIZE, move = v => (p ? Math.min(0, Math.max(100 - 100 * s, -(1.5 + v * unit) * s)) : 0);
    board.style.setProperty('--zoom', p ? `translate(${move(p.x).toFixed(2)}cqw, ${move(p.y).toFixed(2)}cqw) scale(${s.toFixed(3)})` : 'none');
    if (view3d) view3d.look(p);
  }
  function out() { clearTimeout(back); aim(null); }
  function show(cells, stay = STAY, how = PIECE) {
    if (!free()) return out();
    const now = performance.now();
    aim(part(now < diceUntil ? [...cells, DICE] : cells, how));
    clearTimeout(back); back = setTimeout(out, stay);
  }

  // Whoever moves the mouse over the board or taps it wants to look around: the whole board, for a while.
  let alone = 0, last = '';
  const leave = () => { alone = performance.now() + 3000; out(); };
  board.addEventListener('pointermove', e => {
    const at = `${e.screenX},${e.screenY}`; // browsers also report a still mouse when the page moves under it
    if (e.pointerType === 'mouse' && last && last !== at) leave();
    last = at;
  });
  board.addEventListener('click', leave);
  /** Nothing asks for the whole board: the switch, less motion, a skipped move, the player's own look, a card lying on it. */
  const free = () => box.checked && !skipAnim && !reducedMotion() && !document.hidden && innerWidth && performance.now() > alone && $('#cardShow').classList.contains('hidden');

  return {
    out,
    /** The dice are thrown: they and whoever threw them. */
    roll(from) { diceUntil = performance.now() + 1500; show([cell(from)]); },
    /** A piece is on its way: where it is and where it goes, so the board comes closer with every step. */
    move(from, to) { show([cell(from), cell(to)]); },
    /** It has come to rest: stay with it, but don't come back for it after a flight across the board. */
    land(i) { if (close) show([cell(i)]); },
    /** What the news changed on the board: a building goes up among its street's set, a square just bought is kept in view. */
    changes(before, after) {
      if (!BOARD || moveBacklog > 0) return; // the camera is with a moving piece
      const now = Object.keys(after.props).map(Number), was = i => before.props[i] || {};
      const built = now.filter(i => (after.props[i].houses || 0) > (was(i).houses || 0));
      const sold = now.filter(i => after.props[i].owner !== was(i).owner);
      if (built.length && new Set(built.map(i => BOARD.squares[i].group)).size === 1) show(BOARD.groups[BOARD.squares[built[0]].group].map(cell), 1900, BUILDING);
      else if (sold.length === 1 && close) show([cell(sold[0])]);
    },
  };
})();
