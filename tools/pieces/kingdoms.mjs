// The pictures on the Kingdoms cards, as 3D scenes: a small world for each type of district with the
// same building that stands in the cities, and an object for each character. Players never load this
// file: cards.js, next to it, runs it in a browser and saves the pictures to public/kingdoms/cards/.
import { T } from '/ds/stage.js';
import { RoomEnvironment } from '/ds/three/environments/RoomEnvironment.js';
import { shapes, make, bareShape } from '/kingdoms/buildings.js';

const { add, extrude, poly, box, cyl, ball, dome, ring, beam, star, UP } = shapes;

// ---------- the characters: x and z from -.5 to .5, about 1 tall ----------
// Each one's own colour, then the sky from the top down, then the ground
export const PALETTE = {
  witch: ['#8f5cf2', '#3b1a86', '#8f5cf2', '#d9c2ff', '#6b46c9'],
  assassin: ['#64708f', '#232a3f', '#5d6a8c', '#c3ccdf', '#7e89a6'],
  thief: ['#2a8c8c', '#0f4a52', '#2a8c8c', '#b5e6da', '#4aa79d'],
  magician: ['#5b6cff', '#2331a8', '#5b6cff', '#c4ccff', '#7a88ff'],
  king: ['#ffb80f', '#ff9d3d', '#ffc84a', '#fff0bd', '#e79a1c'],
  abbot: ['#2f86dd', '#12528f', '#2f86dd', '#bfe2ff', '#5fa8ee'],
  bishop: ['#2f86dd', '#12528f', '#2f86dd', '#bfe2ff', '#5fa8ee'],
  merchant: ['#0b9a5e', '#056240', '#13a868', '#c1f2d8', '#3fbf83'],
  architect: ['#ff8630', '#d9591a', '#ff8e3d', '#ffe0c2', '#f0813a'],
  diplomat: ['#f2402b', '#a81f12', '#f2503b', '#ffcabd', '#e8604c'],
  warlord: ['#f2402b', '#a81f12', '#f2503b', '#ffcabd', '#e8604c'],
  queen: ['#ff6aa9', '#c22a72', '#ff6aa9', '#ffd3e6', '#f283b4'],
};
const coin = (x, y, z, n=1, r=.1) => { for (let i = 0; i<n; i++) cyl(r, r, .045, x, y+i*.047, z, 'g', 22); };
const cross = (x, y, z, h, t=.05) => { box(t, h, .04, x, y, z, 'g', .008); box(h*.62, t, .04, x, y+h*.58, z, 'g', .008); };
const CHARACTERS = {
  witch() { cyl(.5, .52, .05, 0, UP, 0, 'c', 34); cyl(.24, .31, .3, 0, UP+.04, 0, 'c', 28); cyl(.275, .315, .1, 0, UP+.05, 0, 'k', 28); box(.15, .12, .04, 0, UP+.045, .3, 'g', .01); box(.08, .055, .05, 0, UP+.077, .305, 'k', .004); cyl(.13, .24, .28, .02, UP+.33, 0, 'c', 28, [0, 0, -.12]); cyl(.0, .13, .34, .06, UP+.59, 0, 'c', 28, [0, 0, -.55]); star(.09, -.4, UP+.72, 0); star(.06, .42, UP+.55, 0); },
  assassin() { box(.7, .14, .5, 0, UP, 0, 'c', .03); box(.46, .1, .34, 0, UP+.13, 0, 'd', .02); add(extrude(poly([[-.09, .52], [.09, .52], [.09, .1], [0, -.02], [-.09, .1]]), .05, .018), 's', 0, UP+.2, -.025); box(.02, .36, .07, 0, UP+.34, 0, 'd', .004); box(.42, .08, .11, 0, UP+.7, 0, 'g', .025); cyl(.045, .045, .22, 0, UP+.77, 0, 'c', 16); for (const y of [.81, .87, .93]) cyl(.053, .053, .022, 0, UP+y, 0, 'k', 16); ball(.075, 0, UP+1.04, 0, 'g'); },
  thief() { const s = new T.Shape(); s.moveTo(-.5, .16); s.bezierCurveTo(-.42, .34, -.16, .3, 0, .22); s.bezierCurveTo(.16, .3, .42, .34, .5, .16); s.bezierCurveTo(.5, -.1, .3, -.2, .14, -.1); s.bezierCurveTo(.06, -.04, -.06, -.04, -.14, -.1); s.bezierCurveTo(-.3, -.2, -.5, -.1, -.5, .16); for (const x of [-.23, .23]) { const h = new T.Path(); h.absellipse(x, .08, .115, .07, 0, Math.PI*2, true); s.holes.push(h); } add(extrude(s, .08, .02, 18), 'k', 0, UP+.48, .02, [-.16, 0, 0]); beam([.47, UP+.62, 0], [.62, UP+.4, -.05], .03, 'c'); beam([.47, UP+.62, 0], [.66, UP+.6, -.08], .03, 'c'); ball(.29, 0, UP+.24, -.18, 'c', .85); coin(-.33, UP, .12, 3); coin(.32, UP, .16, 2); coin(.12, UP, .3, 1); coin(-.1, UP, .24, 1); },
  magician() { cyl(.24, .34, .1, 0, UP, 0, 'c', 28); cyl(.15, .2, .1, 0, UP+.1, 0, 'g', 28); ball(.37, 0, UP+.54, 0, 'b'); star(.15, -.02, UP+.52, .35, 'p'); star(.07, .17, UP+.72, .29, 'g'); star(.06, -.5, UP+.9, 0, 'g'); star(.045, .5, UP+.95, 0, 'g'); },
  king() { cyl(.36, .34, .16, 0, UP, 0, 'g', 34); cyl(.375, .375, .04, 0, UP-.005, 0, 'g', 34); ball(.31, 0, UP+.2, 0, 'r', .95); for (let i = 0; i<8; i++) { const a = i*Math.PI/4+Math.PI/8, X=Math.cos(a), Z=Math.sin(a); add(extrude(poly([[-.13, 0], [.13, 0], [0, .34]]), .05, .012), 'g', X*.35, UP+.14, Z*.35, [0, Math.PI/2-a, 0]); ball(.05, X*.37, UP+.5, Z*.37, 'g'); } for (let i = 0; i<8; i++) { const a = i*Math.PI/4+Math.PI/8; ball(.04, Math.cos(a)*.36, UP+.09, Math.sin(a)*.36, i%2?'b':'r'); } ball(.06, 0, UP+.52, 0, 'g'); cross(0, UP+.56, 0, .17, .045); },
  abbot() { box(.66, .88, .05, 0, UP, .14, 'c', .02); box(.66, .88, .05, 0, UP, -.14, 'c', .02); box(.05, .88, .3, -.31, UP, 0, 'c', .02); box(.58, .8, .24, .01, UP+.04, 0, 'p', .01); cross(.02, UP+.2, .185, .5, .09); for (const [x, y] of [[.26, .05], [.26, .75]]) box(.1, .1, .35, x, UP+y, 0, 'g', .01); box(.07, .2, .02, .12, UP-.02, .19, 'r', .004); },
  bishop() { const p = poly([[-.3, 0], [.3, 0], [.38, .42], [0, .98], [-.38, .42]]); add(extrude(p, .09, .03), 'p', 0, UP, .1, [-.08, 0, 0]); add(extrude(p, .09, .03), 's', 0, UP, -.2, [.08, 0, 0]); box(.64, .14, .36, 0, UP, 0, 'c', .03); cross(0, UP+.26, .175, .46, .085); for (const x of [-.2, 0, .2]) ball(.035, x, UP+.07, .185, 'g'); },
  merchant() { ball(.38, 0, UP+.3, 0, 'c', .85); cyl(.12, .24, .16, 0, UP+.52, 0, 'c', 24); cyl(.145, .145, .06, 0, UP+.66, 0, 'g', 24); cyl(.23, .11, .16, 0, UP+.71, 0, 'c', 11); cyl(.17, .17, .05, 0, UP+.33, .335, 'g', 26, [Math.PI/2, 0, 0]); box(.05, .17, .05, 0, UP+.245, .375, 'k', .01); coin(.43, UP, .18, 4); coin(-.42, UP, .22, 2); coin(.22, UP, .44, 1); },
  architect() { add((() => { const s = poly([[-.46, 0], [.4, 0], [-.46, .8]]); s.holes.push(new T.Path([[-.34, .12], [-.34, .5], [.07, .12]].map(q=>new T.Vector2(...q)))); return extrude(s, .07, .012); })(), 'c', .03, UP, -.16); for (const [x, c] of [[-.26, 's'], [.3, 's']]) { beam([.05, UP+.92, .08], [x, UP+.16, .14], .036, c); beam([x, UP+.16, .14], [x*1.17-.01, UP, .15], .017, 'k'); } beam([-.1, UP+.52, .11], [.18, UP+.52, .11], .018, 'g'); cyl(.085, .085, .14, .05, UP+.92, .02, 'g', 22, [Math.PI/2, 0, 0]); cyl(.03, .03, .12, .05, UP+.98, .08, 'k', 14); },
  diplomat() { box(.62, .74, .04, 0, UP+.08, 0, 'w', .008); for (const y of [.06, .82]) { cyl(.075, .075, .66, -.33, UP+y, 0, 'w', 20, [0, 0, -Math.PI/2]); for (const x of [-.4, .33]) cyl(.05, .05, .07, x, UP+y, 0, 'c', 16, [0, 0, -Math.PI/2]); } for (const [y, w] of [[.66, .42], [.57, .42], [.48, .42], [.39, .26]]) box(w, .028, .02, (w-.42)/2, UP+y, .025, 'd', .004); box(.06, .2, .02, .1, UP+.04, .05, 'c', .004, [0, 0, -.15]); box(.06, .2, .02, .2, UP+.04, .05, 'c', .004, [0, 0, .15]); cyl(.13, .13, .05, .15, UP+.27, .03, 'c', 24, [Math.PI/2, 0, 0]); star(.07, .15, UP+.27, .075); },
  warlord() { cyl(.33, .36, .4, 0, UP+.08, 0, 's', 30); cyl(.4, .42, .07, 0, UP, 0, 'd', 30); dome(.33, 0, UP+.47, 0, 's', 1); box(.5, .075, .12, 0, UP+.38, .27, 'k', .01); box(.07, .46, .08, 0, UP+.12, .33, 'g', .012); box(.68, .05, .05, 0, UP+.5, .3, 'g', .012); for (const x of [-.16, -.1, .1, .16]) box(.025, .12, .03, x, UP+.17, .335, 'k', .004); for (let i = 0; i<13; i++) { const a = -.85+i*.2; ball(.1+.05*Math.sin(i/12*Math.PI), 0, UP+.5+Math.cos(a)*.42, -Math.sin(a)*.44, 'c', 1); } },
  queen() { box(.86, .2, .62, 0, UP, 0, 'c', .09); for (const x of [-.4, .4]) for (const z of [-.28, .28]) ball(.055, x, UP+.1, z, 'g'); ring(.3, .035, 0, UP+.24, 0, 'p', Math.PI*2, [Math.PI/2, 0, 0]); for (let i = -3; i<=3; i++) { const a = Math.PI/2+i*.42, h=.42-Math.abs(i)*.085, X=Math.cos(a)*.3, Z=Math.sin(a)*.3; add(extrude(poly([[-.075, 0], [.075, 0], [0, h]]), .035, .008), 'p', X, UP+.24, Z, [0, Math.PI/2-a, 0]); ball(.045, X, UP+.26+h, Z, i%2?'g':'c'); } ball(.06, 0, UP+.36, .33, 'r'); },
};

// ---------- the worlds: time of day, land, and what stands around ----------
const WORLD = {
  noble: { sky: ['#ff9d6b', '#ffd985', '#fff0c4'], land: '#8fbf4d', far: '#c9a14c', sun: '#fff6d8' },
  religious: { sky: ['#16155c', '#3d3bc4', '#8f9bff'], land: '#dfe6ff', far: '#5c63d8', sun: '#fff8dc', night: true },
  trade: { sky: ['#4fc3e8', '#a8ebe0', '#eafff0'], land: '#49b86f', far: '#2f9c86', sun: '#ffffff' },
  military: { sky: ['#8e1a2e', '#ef5a3c', '#ffc06e'], land: '#b5764c', far: '#7d2a35', sun: '#ffe2a0' },
  unique: { sky: ['#1f0b45', '#5a22b8', '#d07bf2'], land: '#6a55c9', far: '#3c1b85', sun: '#ffe9a8', night: true },
};
// the same "random" numbers for the same card every time
const dice = seed => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const hash = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

function sky(w, W, H, rnd) {
  const c = Object.assign(document.createElement('canvas'), { width: W, height: H }), x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 0, H * .72);
  const dot = (px, py, r) => { x.beginPath(); x.arc(px, py, r, 0, 7); x.fill(); };
  w.sky.forEach((k, i) => g.addColorStop(i / 2, k)); x.fillStyle = g; x.fillRect(0, 0, W, H);
  if (w.night) { x.fillStyle = '#fff'; for (let i = 0; i < 34; i++) { x.globalAlpha = .35 + rnd() * .6; dot(rnd() * W, rnd() * H * .5, 1.2 + rnd() * 2.6); } x.globalAlpha = 1; }
  if (w.sun) { // the sun, or a crescent moon
    const sx = W * (rnd() > .5 ? .76 : .7), sy = H * .2; x.fillStyle = w.sun; dot(sx, sy, w.night ? 34 : 52);
    if (w.night) { x.fillStyle = w.sky[0]; x.globalAlpha = .88; dot(sx + 15, sy - 9, 30); }
  }
  return Object.assign(new T.CanvasTexture(c), { colorSpace: T.SRGBColorSpace });
}

/** Looks at a shape from `view` so that it fills `part` of the picture; `low` moves it down (below 0: up). */
function aim(cam, g, view, part, shape, low) {
  const mid = g.boundingBox.getCenter(new T.Vector3()), dir = new T.Vector3(...view).normalize(), v = new T.Vector3(), p = g.attributes.position;
  let dist = 9;
  for (let k = 0; k < 30; k++) {
    cam.position.copy(mid).addScaledVector(dir, dist); cam.lookAt(mid); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (let i = 0; i < p.count; i += 5) { v.fromBufferAttribute(p, i).project(cam); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
    const s = Math.max((x1 - x0) / 2, (y1 - y0) / 2) / part; dist *= s;
    const half = Math.tan(cam.fov * Math.PI / 360) * dist;
    mid.addScaledVector(v.setFromMatrixColumn(cam.matrix, 0), (x0 + x1) / 2 * half * shape * .8);
    mid.addScaledVector(v.setFromMatrixColumn(cam.matrix, 1), ((y0 + y1) / 2 + low) * half * .8);
    if (Math.abs(s - 1) < .002 && k > 12) break;
  }
}

const canvas = document.createElement('canvas'), renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
const room = new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture;
const paint = new T.MeshPhysicalMaterial({ vertexColors: true, roughness: .42, clearcoat: .35, clearcoatRoughness: .25 });

/** One picture as a data: address. `type` is a district's type, or 'character'; `low` is the wide one. */
export function picture(kind, type, low) {
  const [W, H] = low ? [620, 440] : [500, 640], person = type === 'character', rnd = dice(hash(kind));
  const [own, ...tones] = person ? PALETTE[kind] : [], w = person ? { sky: tones.slice(0, 3), land: tones[3] } : WORLD[type];
  const s = new T.Scene(), g = person ? make(own, CHARACTERS[kind], false) : bareShape(kind, type);
  g.translate(0, -UP, 0); g.computeBoundingBox();
  const solid = m => { m.castShadow = m.receiveShadow = true; s.add(m); return m; };
  solid(new T.Mesh(g, paint));
  renderer.setSize(W, H, false); s.background = sky(w, W, H, dice(hash(kind)));

  s.environment = room; s.environmentIntensity = .3;
  const sun = new T.DirectionalLight(w.night ? '#fff0dc' : '#ffe9c4', w.night ? 2.3 : 3);
  sun.position.set(...(w.night ? [-4, 5, 6] : [-5, 5, 5])); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.normalBias = .012; sun.shadow.bias = -.0004; sun.shadow.radius = 6;
  Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 25 });
  s.add(sun, w.night ? new T.HemisphereLight('#b9c4ff', '#8a7bd8', 1.1) : new T.HemisphereLight('#eef2ff', '#ffffff', 1.35));

  const globe = new T.SphereGeometry(1, 40, 24), cone = new T.ConeGeometry(1, 1, 7), drum = new T.CylinderGeometry(1, 1.04, .3, 64);
  const put = (geo, c, x, y, z, sx = 1, sy = 1, sz = 1) => { const m = solid(new T.Mesh(geo, new T.MeshPhysicalMaterial({ color: c, roughness: .75 }))); m.position.set(x, y, z); m.scale.set(sx, sy, sz); };
  if (person) { put(drum, w.land, 0, -.152, 0, 1.05, 1, .8); put(new T.CylinderGeometry(1, 1, .3, 64), '#fff3dc', 0, -.36, 0, 1.25, 1, 1); }
  else {
    put(drum, w.land, 0, -.152, 0, .98, 1, .86);
    put(globe, w.land, -1.2, -1.05, -1.6, 1.7, 1.25, 1.1); put(globe, w.land, 1.3, -1.1, -2.1, 1.7, 1.25, 1.1); put(globe, w.far, .2, -1.3, -4, 3.4, 1.75, 1); put(globe, w.land, 0, -1.35, 1.1, 2.8, 1.05, 1.7);
    if (type === 'trade') put(new T.CylinderGeometry(1, 1, .02, 64), '#45bdff', .1, -.31, 2.05, 2.6, 1, 1.15);
    if (type === 'military') for (let i = 0; i < 5; i++) put(cone, w.far, -1.9 + i * .95, .25, -3.2 - rnd(), .6, 1.2 + rnd() * .9, .6);
    else for (let i = 0; i < 7; i++) {
      const x = (i % 2 ? 1 : -1) * (.86 + rnd() * .5), z = -.75 - rnd() * .6, h = .26 + rnd() * .2;
      if (type === 'unique') put(cone, i % 3 ? '#8b3df0' : '#c76bf0', x, h * .8 - .02, z, .09, h * 1.6, .09);
      else put(cone, type === 'religious' ? '#6f86d8' : '#2f8f56', x, h * .75, z, .15, h * 1.3, .15);
    }
  }
  const cam = new T.PerspectiveCamera(24, W / H, .5, 80);
  aim(cam, g, person ? [.3, .3, 1.5] : [.5, .36, 1.35], low ? (person ? .72 : .8) : .66, W / H, low ? (person ? 0 : -.03) : person ? -.02 : -.08);
  renderer.render(s, cam);
  return canvas.toDataURL('image/webp', .86);
}
