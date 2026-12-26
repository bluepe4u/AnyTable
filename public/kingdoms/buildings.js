// The districts of Kingdoms as small toy buildings, put together from simple shapes, so there is
// nothing to download. Each stands on a tile in the colour of its type, about 1.1 wide and .9 deep,
// facing +z. A building is one mesh with coloured corners: a full table is one draw per building.
import { T } from '../ds/stage.js';
import { mergeGeometries } from '../ds/three/utils/BufferGeometryUtils.js';

export const TYPES = { noble: '#ffb80f', religious: '#3d39d6', trade: '#0b9a5e', military: '#f2402b', unique: '#8b3df0' };
// c, the type's own colour, is added per building; e is a paler shade of it, for the tile
const PAINT = { w: '#fff3dc', k: '#1b1530', g: '#ffb52e', s: '#cfc8de', d: '#9d94b5', n: '#b9733c', b: '#45bdff', l: '#22a866', r: '#f2402b', p: '#ffffff' };
const UP = .08; // the top of the tile

let parts, paint;
const add = (geo, c, x, y, z, turn) => {
  let g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  if (turn) g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...turn)));
  g.translate(x, y, z);
  const { r, g: gr, b } = new T.Color(paint[c]), n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([r, gr, b], i * 3);
  g.setAttribute('color', new T.BufferAttribute(col, 3));
  parts.push(g);
};
const extrude = (shape, depth, r, curve = 8) => new T.ExtrudeGeometry(shape, { depth: Math.max(.001, depth - 2 * r), bevelSize: r, bevelThickness: r, bevelOffset: -r, bevelSegments: 2, curveSegments: curve });
const poly = pts => new T.Shape(pts.map(p => new T.Vector2(...p)));

// ---------- shapes; y is where they stand ----------
const box = (w, h, d, x, y, z, c, r = .018, turn) => { const g = extrude(poly([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]), h, r); g.rotateX(-Math.PI / 2); g.translate(0, r, 0); add(g, c, x, y, z, turn); };
// a roof: `side` puts the triangle on the left and right, else it faces the front
const roof = (w, h, d, x, y, z, c = 'c', side = true) => { const a = side ? d : w, l = side ? w : d, g = extrude(poly([[-a / 2, 0], [a / 2, 0], [0, h]]), l, .015); g.translate(0, 0, -l / 2 + .015); if (side) g.rotateY(Math.PI / 2); add(g, c, x, y, z); };
const cyl = (top, bottom, h, x, y, z, c, n = 22, turn) => { let g = new T.CylinderGeometry(top, bottom, h, n, 1); g.translate(0, h / 2, 0); if (n < 9) { g = g.toNonIndexed(); g.rotateY(Math.PI / n); g.computeVertexNormals(); } add(g, c, x, y, z, turn); };
const cone = (r, h, x, y, z, c = 'c', n = 22) => cyl(0, r, h, x, y, z, c, n);
const ball = (r, x, y, z, c, flat = 1) => { const g = new T.SphereGeometry(r, 18, 12); g.scale(1, flat, 1); add(g, c, x, y, z); };
const dome = (r, x, y, z, c = 'c', tall = 1) => { const g = new T.SphereGeometry(r, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(1, tall, 1); add(g, c, x, y, z); };
const ring = (r, t, x, y, z, c, arc = Math.PI * 2, turn) => add(new T.TorusGeometry(r, t, 8, 24, arc), c, x, y, z, turn);
// a door or window with a round top, on a wall that faces the front at z
const arch = (w, h, x, y, z, c = 'k') => { const s = new T.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, h - w / 2); s.absarc(0, h - w / 2, w / 2, 0, Math.PI, false); s.lineTo(-w / 2, 0); add(new T.ExtrudeGeometry(s, { depth: .03, bevelEnabled: false, curveSegments: 8 }), c, x, y, z - .012); };
const pane = (w, h, x, y, z, c = 'k') => box(w, h, .03, x, y, z, c, .004);
const teeth = (x1, x2, y, z, n, c = 'w', d = .09) => { const w = (x2 - x1) / (n * 2 - 1); for (let i = 0; i < n; i++) box(w, .075, d, x1 + w / 2 + i * 2 * w, y, z, c, .01); };
const crown = (r, y, x, z, n = 7, c = 'w') => { for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2 + .2; box(.07, .08, .07, x + Math.cos(a) * (r - .03), y, z + Math.sin(a) * (r - .03), c, .01); } };
const flag = (x, y, z, c = 'c', h = .3) => { cyl(.012, .012, h, x, y, z, 'k', 8); box(.17, .11, .02, x + .09, y + h - .12, z, c, .006); };
const tower = (r, h, x, z, c = 'w') => { cyl(r, r * 1.06, h, x, UP, z, c); cyl(r * 1.16, r * 1.16, .06, x, UP + h - .03, z, c); crown(r * 1.16, UP + h + .02, x, z, 7, c); };
const tree = (x, z, s = 1) => { cyl(.03 * s, .035 * s, .16 * s, x, UP, z, 'n', 10); ball(.15 * s, x, UP + .27 * s, z, 'l'); };
const columns = (n, w, h, x, y, z, c = 'w', r = .032) => { for (let i = 0; i < n; i++) cyl(r, r, h, x - w / 2 + i * w / (n - 1), y, z, c, 12); };
const water = () => box(1.02, .03, .3, 0, UP - .005, .27, 'b', .01);
const grave = (x, z, h, w = .17) => arch3(w, h, x, z, 's');
const arch3 = (w, h, x, z, c, d = .1) => { const s = new T.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, h - w / 2); s.absarc(0, h - w / 2, w / 2, 0, Math.PI, false); s.lineTo(-w / 2, 0); const g = extrude(s, d, .012); g.translate(0, 0, -d / 2); add(g, c, x, UP, z); };
const beam = (a, b, r, c) => { const A = new T.Vector3(...a), B = new T.Vector3(...b), v = B.clone().sub(A), g = new T.CylinderGeometry(r, r, v.length(), 8); g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), v.clone().normalize())); add(g, c, ...A.add(B).multiplyScalar(.5).toArray()); };
const star = (r, x, y, z, c = 'g') => { const p = []; for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * .45 : r; p.push([Math.cos(a) * q, Math.sin(a) * q]); } add(extrude(poly(p), .06, .012), c, x, y, z); };

// ---------- the districts ----------
const DRAW = {
  // yellow
  manor() { box(.7, .36, .46, 0, UP, 0, 'w'); roof(.82, .32, .6, 0, UP + .35, 0); box(.09, .26, .09, .22, UP + .46, -.05, 'w'); arch(.13, .22, 0, UP, .23); pane(.11, .12, -.22, UP + .13, .235, 'k'); pane(.11, .12, .22, UP + .13, .235, 'k'); },
  castle() { box(.56, .36, .3, 0, UP, 0, 'w'); teeth(-.27, .27, UP + .35, .11, 4); tower(.17, .58, -.33, .02); tower(.17, .58, .33, .02); arch(.18, .25, 0, UP, .15); arch(.06, .14, -.33, UP + .3, .19); arch(.06, .14, .33, UP + .3, .19); cone(.17, .28, -.33, UP + .62, .02); cone(.17, .28, .33, UP + .62, .02); },
  palace() { box(.98, .3, .4, 0, UP, -.04, 'w'); box(1, .05, .44, 0, UP + .29, -.04, 'c', .01); box(.42, .44, .48, 0, UP, 0, 'w'); dome(.22, 0, UP + .44, 0, 'c', 1.1); ball(.04, 0, UP + .72, 0, 'g'); columns(4, .34, .34, 0, UP, .26); arch(.12, .24, 0, UP, .24); for (const x of [-.4, -.28, .28, .4]) arch(.07, .15, x, UP + .08, .16); cone(.09, .2, -.42, UP + .33, -.04); cone(.09, .2, .42, UP + .33, -.04); },
  // blue
  temple() { box(.92, .06, .66, 0, UP, 0, 'w'); box(.82, .06, .56, 0, UP + .06, 0, 'w'); box(.5, .32, .3, 0, UP + .12, -.06, 's'); columns(5, .66, .32, 0, UP + .12, .2); columns(2, .66, .32, 0, UP + .12, -.18); box(.8, .06, .54, 0, UP + .43, 0, 'w'); roof(.84, .22, .58, 0, UP + .49, 0, 'c', false); },
  church() { box(.6, .32, .4, -.14, UP, 0, 'w'); roof(.66, .28, .52, -.14, UP + .31, 0); box(.24, .58, .26, .31, UP, .04, 'w'); cone(.21, .42, .31, UP + .57, .04, 'c', 4); beam([.31, UP + .95, .04], [.31, UP + 1.13, .04], .014, 'g'); beam([.25, UP + 1.06, .04], [.37, UP + 1.06, .04], .014, 'g'); arch(.11, .2, .31, UP, .17); arch(.08, .17, .31, UP + .32, .17); for (const x of [-.32, -.12]) arch(.08, .18, x, UP + .08, .2); },
  monastery() { box(.94, .26, .3, 0, UP, -.12, 'w'); roof(.98, .2, .42, 0, UP + .25, -.12); box(.24, .26, .4, -.34, UP, .12, 'w'); roof(.32, .18, .46, -.34, UP + .25, .12, 'c', false); box(.2, .6, .2, .3, UP, -.1, 'w'); cone(.17, .26, .3, UP + .59, -.1, 'c', 4); for (const x of [-.08, .07, .22]) arch(.09, .17, x, UP, .035); arch(.1, .17, -.34, UP, .32); arch(.07, .13, .3, UP + .4, .005); tree(.4, .24, .7); },
  cathedral() { box(.44, .5, .52, 0, UP, -.02, 'w'); roof(.5, .3, .56, 0, UP + .49, -.02, 'c', false); for (const x of [-.31, .31]) { box(.21, .66, .24, x, UP, .1, 'w'); cone(.18, .5, x, UP + .65, .1, 'c', 4); arch(.07, .22, x, UP + .36, .22); ball(.025, x, UP + 1.15, .1, 'g'); } ring(.075, .02, 0, UP + .4, .245, 'g'); cyl(.07, .07, .03, 0, UP + .4, .225, 'b', 20, [Math.PI / 2, 0, 0]); arch(.15, .25, 0, UP, .24); },
  // green
  tavern() { box(.6, .34, .44, -.1, UP, -.02, 'w'); roof(.7, .3, .56, -.1, UP + .33, -.02); arch(.12, .22, -.1, UP, .2); pane(.1, .11, -.29, UP + .12, .205, 'g'); pane(.1, .11, .09, UP + .12, .205, 'g'); beam([.2, UP + .4, .16], [.44, UP + .4, .16], .014, 'k'); box(.15, .15, .03, .37, UP + .22, .16, 'g', .008); for (const [x, z] of [[.36, .06], [.4, .28]]) { cyl(.085, .085, .17, x, UP, z, 'n', 16); cyl(.09, .09, .025, x, UP + .1, z, 'k', 16); } },
  market() { for (const [x, z, c] of [[-.26, .06, 'c'], [.27, -.06, 'c']]) { box(.42, .16, .26, x, UP, z, 'n'); for (const q of [-.18, .18]) beam([x + q, UP, z + .16], [x + q, UP + .42, z + .16], .013, 'k'); for (let i = 0; i < 5; i++) box(.09, .03, .42, x - .18 + i * .09, UP + .42, z + .04, i % 2 ? 'p' : c, .006, [.34, 0, 0]); for (const [q, k] of [[-.12, 'r'], [0, 'g'], [.12, 'l']]) ball(.05, x + q, UP + .19, z + .08, k); } },
  tradingPost() { box(.6, .34, .44, -.16, UP, -.04, 'w'); roof(.68, .3, .54, -.16, UP + .33, -.04, 'c', false); box(.24, .24, .03, -.16, UP, .185, 'n', .005); beam([-.27, UP + .01, .21], [-.05, UP + .22, .21], .012, 'k'); beam([-.05, UP + .01, .21], [-.27, UP + .22, .21], .012, 'k'); box(.2, .2, .2, .3, UP, .02, 'n'); box(.2, .2, .2, .33, UP, .26, 'n'); box(.17, .17, .17, .31, UP + .2, .08, 'g'); },
  docks() { water(); box(.72, .06, .5, -.14, UP + .05, .04, 'n'); for (const x of [-.44, -.14, .16]) cyl(.03, .03, .14, x, UP, .26, 'k', 10); beam([.12, UP + .1, -.12], [.12, UP + .86, -.12], .032, 'c'); beam([-.02, UP + .8, -.12], [.46, UP + .8, -.12], .026, 'c'); beam([.12, UP + .62, -.12], [.3, UP + .8, -.12], .016, 'c'); beam([.42, UP + .8, -.12], [.42, UP + .42, -.12], .008, 'k'); box(.17, .15, .15, .42, UP + .28, -.12, 'g'); box(.2, .18, .18, -.36, UP + .11, -.04, 'r'); box(.18, .16, .16, -.14, UP + .11, .02, 'c'); box(.15, .14, .14, -.35, UP + .29, -.04, 'p'); },
  harbor() { water(); cyl(.1, .14, .62, .32, UP, -.1, 'w'); cyl(.125, .13, .12, .32, UP + .2, -.1, 'c'); cyl(.13, .13, .03, .32, UP + .62, -.1, 'k'); cyl(.075, .075, .12, .32, UP + .65, -.1, 'g'); cone(.12, .14, .32, UP + .77, -.1); { const g = extrude(poly([[-.3, .13], [-.2, 0], [.16, 0], [.28, .13]]), .2, .02); g.translate(0, 0, -.1); add(g, 'n', -.2, UP + .02, .16); } beam([-.2, UP + .1, .16], [-.2, UP + .76, .16], .015, 'k'); add(extrude(poly([[0, 0], [.27, 0], [0, .5]]), .03, .008), 'p', -.17, UP + .2, .15); add(extrude(poly([[0, 0], [-.2, 0], [0, .42]]), .03, .008), 'c', -.23, UP + .2, .15); },
  townHall() { box(.92, .3, .42, 0, UP, -.04, 'w'); roof(.98, .18, .52, 0, UP + .29, -.04); box(.28, .66, .3, 0, UP, .06, 'w'); cone(.25, .32, 0, UP + .65, .06, 'c', 4); ball(.03, 0, UP + .98, .06, 'g'); cyl(.085, .085, .03, 0, UP + .52, .2, 'g', 20, [Math.PI / 2, 0, 0]); beam([0, UP + .52, .24], [0, UP + .58, .24], .01, 'k'); beam([0, UP + .52, .24], [.04, UP + .5, .24], .01, 'k'); arch(.12, .22, 0, UP, .21); for (const x of [-.36, -.23, .23, .36]) arch(.07, .14, x, UP + .08, .17); },
  // red
  watchtower() { cyl(.15, .2, .72, 0, UP, 0, 'w'); cyl(.23, .19, .09, 0, UP + .7, 0, 'c'); crown(.23, UP + .78, 0, 0, 8); flag(0, UP + .78, 0, 'c', .34); arch(.11, .2, 0, UP, .185); arch(.06, .14, 0, UP + .42, .165); ball(.09, .34, UP + .04, .16, 's', .7); ball(.07, -.33, UP + .03, .2, 's', .7); },
  prison() { box(.84, .44, .48, 0, UP, 0, 's'); box(.88, .05, .52, 0, UP + .43, 0, 'c', .01); teeth(-.42, .42, UP + .47, .2, 6, 's'); teeth(-.42, .42, UP + .47, -.2, 6, 's'); for (const x of [-.27, .27]) { pane(.2, .17, x, UP + .17, .245, 'k'); for (const q of [-.05, 0, .05]) beam([x + q, UP + .17, .265], [x + q, UP + .34, .265], .009, 'p'); } arch(.17, .27, 0, UP, .245, 'c'); },
  barracks() { box(.96, .26, .44, 0, UP, -.02, 'w'); roof(1.02, .24, .56, 0, UP + .25, -.02); arch(.14, .2, 0, UP, .2); for (const x of [-.3, .3]) { cyl(.075, .075, .03, x, UP + .14, .2, 'c', 20, [Math.PI / 2, 0, 0]); ball(.025, x, UP + .14, .235, 'g'); } flag(-.4, UP + .34, -.02, 'c', .4); flag(.32, UP + .34, -.02, 'c', .4); },
  fortress() { box(1, .28, .14, 0, UP, .24, 's'); teeth(-.5, .5, UP + .27, .24, 8, 's'); for (const x of [-.43, .43]) { box(.14, .28, .56, x, UP, -.02, 's'); box(.2, .46, .2, x, UP, .24, 's'); teeth(x - .1, x + .1, UP + .45, .3, 2, 's', .07); teeth(x - .1, x + .1, UP + .45, .18, 2, 's', .07); } box(.44, .66, .36, 0, UP, -.12, 's'); box(.48, .05, .4, 0, UP + .64, -.12, 'c', .01); teeth(-.23, .23, UP + .69, .03, 4, 's'); teeth(-.23, .23, UP + .69, -.27, 4, 's'); arch(.2, .23, 0, UP, .31, 'c'); arch(.08, .18, 0, UP + .38, .06); flag(0, UP + .69, -.12, 'c', .32); },
  // purple: one of each
  hauntedQuarter() { box(.32, .5, .32, -.28, UP, -.08, 'd', .018, [0, .1, .05]); roof(.4, .3, .4, -.3, UP + .5, -.08); pane(.08, .1, -.3, UP + .28, .09, 'g'); cyl(.17, .19, .3, .2, UP + .12, .06, 'p'); dome(.17, .2, UP + .42, .06, 'p', 1.1); for (const a of [0, 1, 2, 3, 4, 5]) ball(.065, .2 + Math.cos(a * 1.05) * .125, UP + .12, .06 + Math.sin(a * 1.05) * .125, 'p'); ball(.035, .14, UP + .44, .21, 'k'); ball(.035, .27, UP + .44, .21, 'k'); },
  stables() { box(.8, .32, .44, 0, UP, -.02, 'w'); roof(.9, .3, .56, 0, UP + .31, -.02); for (const x of [-.2, .2]) { pane(.26, .24, x, UP, .205, 'n'); beam([x - .12, UP + .02, .235], [x + .12, UP + .22, .235], .013, 'p'); beam([x + .12, UP + .02, .235], [x - .12, UP + .22, .235], .013, 'p'); } ring(.07, .022, 0, UP + .44, .2, 'g', Math.PI * 1.3, [-.7, 0, -.45]); },
  keep() { box(.5, .74, .46, 0, UP, 0, 's'); box(.56, .06, .52, 0, UP + .72, 0, 'c', .01); teeth(-.28, .28, UP + .77, .2, 4, 's'); teeth(-.28, .28, UP + .77, -.2, 4, 's'); arch(.16, .26, 0, UP, .235); arch(.1, .2, 0, UP + .42, .235, 'g'); },
  armory() { box(.66, .36, .4, 0, UP, -.08, 'w'); roof(.76, .24, .52, 0, UP + .35, -.08); beam([-.3, UP + .02, .24], [.24, UP + .62, .16], .022, 's'); beam([.3, UP + .02, .24], [-.24, UP + .62, .16], .022, 's'); { const g = extrude(poly([[-.15, .3], [.15, .3], [.15, .12], [0, -.04], [-.15, .12]]), .06, .015); add(g, 'c', 0, UP + .1, .2); } star(.075, 0, UP + .27, .25); },
  framework() { for (const x of [-.36, 0, .36]) for (const z of [-.2, .2]) beam([x, UP, z], [x, UP + .74, z], .02, 'n'); for (const y of [.26, .5, .74]) { for (const z of [-.2, .2]) beam([-.42, UP + y, z], [.42, UP + y, z], .018, 'n'); } box(.4, .03, .44, -.18, UP + .27, 0, 'g', .006); box(.4, .03, .44, .18, UP + .51, 0, 'g', .006); beam([-.36, UP, .2], [0, UP + .26, .2], .014, 'c'); beam([0, UP + .26, .2], [.36, UP + .5, .2], .014, 'c'); box(.3, .22, .3, -.18, UP, 0, 'c'); },
  statue() { box(.5, .1, .5, 0, UP, 0, 's'); box(.34, .22, .34, 0, UP + .1, 0, 'w'); cyl(.08, .15, .34, 0, UP + .32, 0, 'c'); ball(.095, 0, UP + .74, 0, 'c'); beam([.06, UP + .58, 0], [.26, UP + .86, .04], .032, 'c'); beam([-.06, UP + .58, 0], [-.18, UP + .42, .06], .03, 'c'); star(.09, .28, UP + .96, .02); },
  basilica() { box(.9, .3, .46, 0, UP, 0, 'w'); box(.94, .05, .5, 0, UP + .29, 0, 'c', .01); cyl(.24, .24, .1, 0, UP + .33, 0, 'w'); dome(.24, 0, UP + .43, 0); beam([0, UP + .66, 0], [0, UP + .84, 0], .014, 'g'); beam([-.05, UP + .77, 0], [.05, UP + .77, 0], .014, 'g'); arch(.16, .25, 0, UP, .235); for (const x of [-.34, -.2, .2, .34]) arch(.08, .19, x, UP + .04, .235); },
  museum() { box(.96, .07, .62, 0, UP, 0, 's'); box(.66, .34, .34, 0, UP + .07, -.08, 'w'); columns(6, .76, .34, 0, UP + .07, .2); box(.92, .07, .6, 0, UP + .41, 0, 'w'); roof(.94, .24, .6, 0, UP + .48, 0, 'c', false); arch(.14, .24, 0, UP + .07, .1); },
  monument() { box(.56, .09, .56, 0, UP, 0, 's'); box(.4, .1, .4, 0, UP + .09, 0, 'w'); cyl(.09, .16, .74, 0, UP + .19, 0, 'c', 4); cone(.092, .13, 0, UP + .93, 0, 'g', 4); },
  poorHouse() { box(.5, .28, .38, -.16, UP, -.04, 'n', .018, [0, 0, .04]); roof(.6, .26, .5, -.17, UP + .28, -.04, 'd'); arch(.12, .2, -.16, UP, .155); box(.16, .12, .03, -.02, UP + .4, .13, 'c', .006, [-.85, 0, .2]); cyl(.18, .1, .13, .3, UP, .14, 'c'); cyl(.15, .15, .02, .3, UP + .12, .14, 'g'); },
  observatory() { cyl(.31, .33, .32, 0, UP, 0, 'w'); cyl(.34, .34, .05, 0, UP + .31, 0, 'k'); dome(.31, 0, UP + .35, 0); cyl(.075, .06, .44, .06, UP + .5, .1, 'g', 18, [.55, 0, -.6]); arch(.13, .21, 0, UP, .32); },
  ivoryTower() { cyl(.13, .19, .86, 0, UP, 0, 'w'); for (const y of [.26, .56]) cyl(.18 - y * .035, .185 - y * .035, .04, 0, UP + y, 0, 'c'); cyl(.19, .14, .07, 0, UP + .84, 0, 'w'); cone(.2, .36, 0, UP + .91, 0); arch(.1, .19, 0, UP, .175); arch(.06, .14, 0, UP + .36, .155); arch(.06, .14, 0, UP + .64, .14); },
  laboratory() { cyl(.09, .3, .42, 0, UP, 0, 'c'); cyl(.075, .09, .22, 0, UP + .42, 0, 'p'); cyl(.11, .11, .04, 0, UP + .63, 0, 'p'); ball(.055, .02, UP + .77, 0, 'c'); ball(.035, .12, UP + .88, 0, 'c'); ball(.045, -.1, UP + .9, 0, 'e'); cyl(.05, .05, .24, .38, UP, .16, 'b', 14); cyl(.05, .05, .17, -.38, UP, .18, 'l', 14); },
  smithy() { cyl(.17, .2, .24, 0, UP, .02, 'n'); box(.2, .12, .16, 0, UP + .24, .02, 'k'); box(.5, .12, .22, -.02, UP + .35, .02, 'c'); cyl(.0, .075, .2, .22, UP + .41, .02, 'c', 16, [0, 0, -Math.PI / 2]); beam([-.1, UP + .5, .02], [.18, UP + .78, .02], .022, 'n'); box(.22, .12, .12, .19, UP + .74, .02, 's', .012, [0, 0, -.8]); box(.3, .2, .3, -.32, UP, -.2, 's'); ball(.09, -.32, UP + .22, -.2, 'r'); },
  factory() { box(.96, .32, .46, 0, UP, 0, 'w'); for (const x of [-.32, 0, .32]) { const g = extrude(poly([[-.15, 0], [.15, 0], [.15, .22]]), .48, .012); g.translate(0, 0, -.24); add(g, 'c', x, UP + .31, 0); } cyl(.055, .07, .5, .36, UP + .36, -.14, 'k', 16); ball(.08, .4, UP + .94, -.14, 'p'); ball(.055, .46, UP + 1.05, -.14, 'p'); for (const x of [-.34, -.17, .17, .34]) pane(.1, .12, x, UP + .1, .235, 'g'); arch(.13, .2, 0, UP, .235); },
  quarry() { box(.94, .16, .62, 0, UP, -.04, 's'); box(.7, .18, .46, -.1, UP + .15, -.1, 'd'); box(.42, .2, .3, -.2, UP + .32, -.16, 's'); box(.16, .13, .16, .32, UP + .16, .06, 'w'); box(.14, .12, .14, .16, UP, .36, 'w'); beam([.06, UP + .33, .06], [.26, UP + .72, .02], .02, 'n'); beam([.12, UP + .74, .02], [.38, UP + .64, .02], .026, 'c'); },
  capitol() { box(.96, .07, .56, 0, UP, 0, 's'); box(.88, .26, .4, 0, UP + .07, -.04, 'w'); columns(6, .74, .26, 0, UP + .07, .2); box(.92, .06, .52, 0, UP + .33, 0, 'c', .01); cyl(.2, .2, .14, 0, UP + .38, 0, 'w'); dome(.21, 0, UP + .52, 0, 'c', 1.05); flag(0, UP + .73, 0, 'g', .26); },
  mapRoom() { cyl(.2, .24, .08, 0, UP, 0, 'n'); cyl(.03, .03, .16, 0, UP + .08, 0, 'k', 12); ball(.27, 0, UP + .5, 0, 'b'); ball(.12, -.1, UP + .6, .17, 'l', .8); ball(.1, .13, UP + .44, .185, 'l', .9); ball(.09, .06, UP + .68, .1, 'l', .7); ring(.31, .022, 0, UP + .5, 0, 'c', Math.PI * 2, [0, 0, .35]); },
  imperialTreasury() { box(.7, .26, .42, 0, UP, -.04, 'c'); { const g = new T.CylinderGeometry(.21, .21, .7, 22, 1, false, 0, Math.PI); g.rotateZ(Math.PI / 2); g.rotateX(Math.PI); add(g, 'c', 0, UP + .27, -.04, [Math.PI, 0, 0]); } for (const x of [-.24, .24]) { box(.07, .27, .45, x, UP, -.04, 'g', .008); } box(.12, .13, .05, 0, UP + .18, .17, 'g'); for (const [x, z, n] of [[-.38, .3, 2], [.36, .28, 3], [.16, .32, 1]]) for (let i = 0; i < n; i++) cyl(.075, .075, .035, x, UP + i * .037, z, 'g', 18); },
  wishingWell() { cyl(.27, .29, .26, 0, UP, .04, 's'); cyl(.22, .22, .02, 0, UP + .25, .04, 'b'); for (const x of [-.24, .24]) beam([x, UP + .2, .04], [x, UP + .72, .04], .025, 'n'); beam([-.24, UP + .6, .04], [.24, UP + .6, .04], .02, 'n'); roof(.66, .24, .46, 0, UP + .7, .04); cyl(.06, .045, .1, 0, UP + .4, .04, 'n', 14); beam([0, UP + .48, .04], [0, UP + .6, .04], .008, 'k'); },
  necropolis() { grave(-.3, .16, .36, .22); grave(.32, .2, .3, .2); grave(.1, .3, .22, .16); box(.42, .36, .32, 0, UP, -.18, 's'); roof(.52, .2, .42, 0, UP + .35, -.18, 'c', false); arch(.15, .26, 0, UP, -.015); ball(.1, .38, UP + .8, -.2, 'g'); },
  greatWall() { box(1.02, .36, .2, 0, UP, 0, 's'); teeth(-.5, .5, UP + .35, .07, 9, 's', .05); teeth(-.5, .5, UP + .35, -.07, 9, 's', .05); for (const x of [-.27, .27]) { box(.26, .56, .34, x, UP, 0, 's'); box(.3, .05, .38, x, UP + .55, 0, 'c', .01); teeth(x - .15, x + .15, UP + .59, .15, 3, 's', .06); teeth(x - .15, x + .15, UP + .59, -.15, 3, 's', .06); arch(.08, .16, x, UP + .26, .175); } arch(.16, .24, 0, UP, .105); },
  library() { let y = UP; for (const [w, c, a] of [[.78, 'c', .06], [.7, 'g', -.09], [.74, 'r', .04]]) { box(w, .13, .5, 0, y, 0, c, .015, [0, a, 0]); box(w - .05, .08, .49, .035, y + .025, .02, 'p', .004, [0, a, 0]); y += .135; } box(.13, .4, .3, -.18, y, 0, 'c', .015); box(.11, .34, .3, -.05, y, 0, 'b', .015); box(.12, .42, .3, .08, y, 0, 'l', .015, [0, 0, -.16]); },
  schoolOfMagic() { cyl(.4, .42, .06, 0, UP, 0, 'c'); cyl(.2, .27, .3, 0, UP + .05, 0, 'c'); cyl(.275, .285, .07, 0, UP + .06, 0, 'g'); cyl(.1, .2, .3, 0, UP + .35, 0, 'c'); cone(.1, .3, .03, UP + .63, 0); star(.1, .02, UP + .36, .2); star(.07, .36, UP + .6, 0); star(.055, -.32, UP + .76, 0); },
  dragonGate() { for (const x of [-.32, .32]) { box(.16, .1, .24, x, UP, 0, 's'); cyl(.055, .065, .62, x, UP + .1, 0, 'c'); } box(.9, .08, .14, 0, UP + .5, 0, 'c'); box(1.02, .07, .24, 0, UP + .72, 0, 'k'); roof(1.08, .14, .32, 0, UP + .78, 0); for (const x of [-.52, .52]) ball(.05, x, UP + .84, 0, 'g'); box(.2, .15, .05, 0, UP + .57, .02, 'g'); },
  goldMine() { ball(.43, 0, UP - .02, -.06, 'd', 1.2); ball(.26, .3, UP, .04, 's', 1); arch(.3, .32, -.04, UP, .345); box(.05, .3, .06, -.2, UP, .36, 'n', .008); box(.05, .3, .06, .12, UP, .36, 'n', .008); box(.42, .05, .07, -.04, UP + .29, .36, 'n', .008); for (const [x, y, z, r] of [[.38, .07, .32, .08], [.27, .05, .39, .055], [-.34, .06, .32, .07], [-.02, .52, .08, .07], [.2, .4, .1, .05]]) ball(r, x, UP + y, z, 'g'); },
  park() { box(.98, .03, .76, 0, UP - .01, 0, 'l', .01); tree(-.28, -.1, 1.5); tree(.3, -.16, 1.2); tree(.02, -.24, 1); cyl(.17, .18, .05, .16, UP + .02, .2, 's'); cyl(.14, .14, .02, .16, UP + .06, .2, 'b'); box(.24, .03, .09, -.24, UP + .1, .28, 'c', .006); for (const x of [-.33, -.15]) box(.03, .1, .08, x, UP + .01, .28, 'k', .004); },
  thievesDen() { cone(.34, .56, -.16, UP, -.04, 'c', 6); arch(.15, .26, -.16, UP, .23); cone(.22, .36, .3, UP, -.14, 'd', 6); cyl(.07, .08, .03, .28, UP, .24, 'k', 12); for (const a of [0, 1.05, 2.1]) beam([.28 - Math.cos(a) * .1, UP + .03, .24 - Math.sin(a) * .1], [.28 + Math.cos(a) * .1, UP + .06, .24 + Math.sin(a) * .1], .018, 'n'); cone(.06, .16, .28, UP + .06, .24, 'g', 12); },
  secretVault() { box(.62, .6, .46, 0, UP, 0, 'c'); box(.5, .48, .04, 0, UP + .06, .23, 's'); ring(.13, .022, 0, UP + .3, .27, 'g'); beam([-.12, UP + .3, .27], [.12, UP + .3, .27], .016, 'g'); beam([0, UP + .18, .27], [0, UP + .42, .27], .016, 'g'); },
};

/** The shapes above, for tools/pieces/kingdoms.mjs, which makes the characters on the cards from them. */
export const shapes = { add, extrude, poly, box, cyl, ball, dome, ring, beam, star, UP };
/** Puts one figure together: `c` is its own colour; `tile` false leaves out the tile under it. */
export function make(c, draw, tile = true) {
  parts = []; paint = { ...PAINT, c, e: '#' + new T.Color(c).lerp(new T.Color('#fff'), .5).getHexString() };
  if (tile) box(1.1, UP, .9, 0, 0, 0, 'e', .03);
  draw();
  const g = mergeGeometries(parts); parts = null;
  return g;
}
const made = {}, drawing = kind => DRAW[kind] || DRAW.manor;
/** The shape of a district, `kind` as in src/citadels/cards.js. */
export const shapeOf = (kind, type) => made[kind] ||= make(TYPES[type], drawing(kind));
/** The same building without its tile, for its card. */
export const bareShape = (kind, type) => make(TYPES[type], drawing(kind), false);
