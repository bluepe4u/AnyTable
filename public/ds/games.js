// The five games as 3D: which pieces stand for each one, and how they are arranged.
import { T, C, piece, put } from './stage.js';

export const COLORS = { mafia: '#4744db', poker: '#0f9f63', spy: '#ff8fc0', tycoon: '#ffc21a', kingdoms: '#5cc8ff' };
export const PIECES = { mafia: ['hat'], poker: ['chip', 'card'], spy: ['magnifier'], tycoon: ['house', 'tree'], kingdoms: ['crown'] };

/** The pieces that stand for a game, on a mat about 3.7 wide. Their files must be loaded first. */
export function hero(id) {
  const g = new T.Group();
  if (id === 'mafia') g.add(put(piece('hat'), 0, 0, 0, .75));
  if (id === 'poker') {
    const stack = (c, n, x, z) => { for (let i = 0; i < n; i++) g.add(put(piece('chip', { red: c }), x + Math.sin(i * 5 + n) * .035, i * .182, z + Math.cos(i * 3) * .035, i * 1.1, 1.12)); };
    g.add(put(piece('card'), .62, .98, -.72, -.16, 1.32, 1.18, -.1), put(piece('card', { ink: C.red }), -.28, .98, -.86, .12, 1.32, 1.18, .12));
    stack(C.red, 6, -.72, .42); stack(C.ink, 3, .74, .62); stack(C.yel, 1, .12, 1.22);
  }
  if (id === 'spy') g.add(put(piece('magnifier'), -.42, 1.14, -.2, -.78, 1.32, 0, -.5));
  if (id === 'tycoon') g.add(put(piece('house'), -.42, 0, -.1, .42, 1.38), put(piece('house', { red: C.grn, ink: C.ivo, ivo: '#ffffff' }), 1.02, 0, .72, -.35, .8), put(piece('tree'), .92, 0, -.75, 0, 1.15), put(piece('tree'), -1.3, 0, .95, .4, .72));
  if (id === 'kingdoms') g.add(put(piece('crown'), 0, .02, 0, .3, 1.2));
  return g;
}
