// The five mats of the home page: a slab per game with its pieces, its name and its description
// printed on it. home.js shows them live, tools/pieces/stills.js draws the pictures that stand in
// for them. After a change here, or to the words, run it again: the two have to be the same.
import { scene, slab, decal, T } from './stage.js';
import { COLORS, hero } from './games.js';

export const PITCH = 3.95, BACK = -3.05; // from one mat to the next, and a mat's back edge
const INK = '#1b1530', NAMES = 2.94; // where a mat's name ends
const SQUASH = .74, LINE = 1.3; // how flat the camera sees what lies on a mat
// How large the descriptions are, in scene units, and how far the camera stands. The widths are also in
// ds.css, which picks the picture. On a phone the camera is far away, so no mat is seen from the side.
export const KINDS = { phone: { text: .22, dist: 110 }, mid: { text: .32, dist: 32 }, big: { text: .24, dist: 32 }, far: { text: .1, dist: 110 } }; // far: Discord's phones, names only
export const kind = () => matchMedia('(max-width: 900px)').matches ? 'phone' : matchMedia('(max-width: 1279px)').matches ? 'mid' : 'big';

/** The words on the page, in its language now. */
export const words = () => [...document.querySelectorAll('.mats .mat')].map(a => ({ id: a.dataset.game, name: a.querySelector('.mat-name').textContent, sub: a.querySelector('.mat-players').textContent, text: a.querySelector('.mat-text').textContent }));
// the browser fetches a font's Cyrillic part only when asked, and a canvas doesn't wait for it
export const fonts = all => Promise.all(['40px "Dela Gothic One"', '700 40px "Golos Text"', '600 40px "Golos Text"'].map(f => document.fonts.load(f, all.map(w => w.name + w.sub + w.text).join(''))));

const ink = id => id === 'mafia' ? '#fff' : INK;
const FONT = px => `600 ${px}px "Golos Text", sans-serif`, pen = document.createElement('canvas').getContext('2d');
function lettering(c, W, H, { id, name, sub }) {
  c.textAlign = 'center'; c.fillStyle = ink(id);
  let s = 104; do c.font = `${s -= 2}px "Dela Gothic One", Impact, sans-serif`; while (c.measureText(name).width > W * .94);
  c.fillText(name, W / 2, H * .52); c.font = '700 46px "Golos Text", sans-serif'; c.fillText(sub, W / 2, H * .88);
}
function wrap(text, width) { // even lines, `width` in letter heights
  pen.font = FONT(100);
  const parts = text.replace(/ —/g, '\u00a0—').split(' '), fits = (l, w) => pen.measureText(l).width <= w * 100;
  const lines = w => parts.reduce((out, x) => { const l = out.length ? `${out.at(-1)} ${x}` : x; if (out.length && fits(l, w)) out[out.length - 1] = l; else out.push(x); return out; }, []);
  const best = lines(width); let even = best;
  for (let w = width - .25; w > 4; w -= .25) { const l = lines(w); if (l.length > best.length || !l.every(x => fits(x, width))) break; even = l; }
  return even;
}
const drop = (m, o) => { if (o) { m.remove(o); o.geometry.dispose(); o.material.map.dispose(); o.material.dispose(); } };

export const mats = []; // { id, m, h, y }: the game, its slab, its pieces and how high they stand
/** Puts the mats in the scene, or prints new words on them. Returns what frame() needs to show them. */
export function lay(all, size) {
  const { text, dist } = KINDS[size], lines = all.map(w => wrap(w.text, 3.24 / text));
  const front = NAMES + Math.max(...lines.map(l => l.length)) * text * LINE / SQUASH + .4; // all as long as the longest needs
  all.forEach((w, i) => {
    let mat = mats[i]; const base = slab(3.72, front - BACK, .36, .62, COLORS[w.id]); base.geometry.translate(0, 0, (front + BACK) / 2);
    if (!mat) {
      const h = hero(w.id); h.position.set(w.id === 'spy' ? -.1 : 0, w.id === 'spy' ? .3 : .36, w.id === 'poker' ? -.75 : -.42); h.scale.setScalar(1.1);
      base.position.x = (i - (all.length - 1) / 2) * PITCH; base.add(h); scene.add(base); mat = mats[i] = { id: w.id, m: base, h, y: h.position.y };
    } else { mat.m.geometry.dispose(); mat.m.geometry = base.geometry; }
    drop(mat.m, mat.name); drop(mat.m, mat.text);
    mat.name = decal(3.5, 1.2, 190, (c, W, H) => lettering(c, W, H, w)); mat.name.position.set(0, .366, 2.2);
    const high = (lines[i].length + .3) * text * LINE / SQUASH, px = 190 * text;
    mat.text = decal(3.5, high, 190, (c, W) => { c.scale(1, 1 / SQUASH); c.textAlign = 'center'; c.fillStyle = ink(w.id); c.font = FONT(px); lines[i].forEach((l, k) => c.fillText(l, W / 2, (k * LINE + 1) * px)); });
    Object.assign(mat.text.material, { roughness: 1, envMapIntensity: 0 }); mat.text.position.set(0, .366, NAMES + high / 2);
    mat.m.add(mat.name, mat.text);
  });
  const w = (all.length - 1) / 2 * PITCH + 1.9; return { box: [[-w, 0, BACK], [w, 1.4, front]], dir: [0, 1.06, 1], dist };
}
/** Two neighbouring points on the front edge, for whoever has to know how far apart the mats are. */
export const edge = view => [0, PITCH].map(x => new T.Vector3(x, 0, view.box[1][2]));
