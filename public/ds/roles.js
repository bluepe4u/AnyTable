// Mafia's five roles as pieces. On the table they stand only where the page already shows the role
// to everyone (mafia.js); the pictures in stills/role-*.webp are made from them (tools/pieces/stills.js).
import { T, C, piece, put } from './stage.js';

export const ROLE_PIECES = ['pawn', 'mafioso', 'doctor', 'magnifier', 'moon'];

/** A role standing at 0,0,0, about 2 units tall. `paint` is the player's colour. */
export function roleFigure(role, paint) {
  const g = new T.Group();
  if (role === 'mafia' || role === 'doctor') g.add(piece(role === 'mafia' ? 'mafioso' : 'doctor'));
  else g.add(piece('pawn', { red: paint }));
  if (role === 'cop') g.add(put(piece('magnifier'), .5, .62, .55, -.5, .62, 0, -.5));
  if (role === 'hooker') g.add(put(piece('moon'), .62, .4, .5, -.2, .56)); // the night visitor
  return g;
}
export const ROLE_PAINT = { citizen: C.ivo, cop: C.sky, hooker: C.pnk, mafia: C.ink, doctor: C.ivo };
