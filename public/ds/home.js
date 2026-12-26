// The home page in 3D: five mats with a game's pieces on each. The links to the games are plain
// HTML (site/pages/index.astro) with a still picture each; this draws over the pictures once the
// pieces have loaded, and leaves them alone where the browser can't.
import { scene, light, floorC, mount, load, slab, decal, frame, lands, hold, warm, onFail, onFrame, go, ease, touch, calm, T } from './stage.js';
import { COLORS, PIECES, hero } from './games.js';

const PITCH = 3.95, INK = '#1b1530', WIDE = 2 * PITCH + 1.9;
const BACK = -3.05, NAMES = 2.94, SQUASH = .74; // a mat's back edge, where its name ends, and how flat the camera sees what lies on it
const heroEl = document.querySelector('.home-hero'), strip = document.querySelector('.mats'), links = [...strip.children];
const narrow = () => strip.scrollWidth > strip.clientWidth + 40; // the mats don't fit: they slide
const mats = [], canvas = document.createElement('canvas');

const ink = i => links[i].dataset.game === 'mafia' ? '#fff' : INK;
function lettering(c, W, H, i) {
  const name = links[i].querySelector('.mat-name').textContent, sub = links[i].querySelector('.mat-players').textContent;
  c.clearRect(0, 0, W, H); c.textAlign = 'center'; c.fillStyle = ink(i);
  let s = 104; do c.font = `${s -= 2}px "Dela Gothic One", Impact, sans-serif`; while (c.measureText(name).width > W * .94);
  c.fillText(name, W / 2, H * .52); c.font = '700 46px "Golos Text", sans-serif'; c.fillText(sub, W / 2, H * .88);
}
function build(id, i) {
  const m = slab(3.72, 6.1, .36, .62, COLORS[id]), h = hero(id), d = decal(3.5, 1.2, 190, (c, W, H) => lettering(c, W, H, i));
  h.position.set(id === 'spy' ? -.1 : 0, id === 'spy' ? .3 : .36, id === 'poker' ? -.75 : -.42); h.scale.setScalar(1.1);
  d.position.set(0, .366, 2.2); m.position.x = (i - 2) * PITCH; m.add(h, d); scene.add(m);
  mats.push({ m, h, d, y: h.position.y });
}

// The description is printed below the name, and the mats are as long as the longest one needs.
// Its letters are sized for the screen, not the mat, so they stay readable when the mats get small.
const LINE = 1.3, FONT = px => `600 ${px}px "Golos Text", sans-serif`, pen = document.createElement('canvas').getContext('2d');
function wrap(text, width) { // even lines, `width` in letter heights
  pen.font = FONT(100);
  const words = text.replace(/ —/g, '\u00a0—').split(' '), fits = (l, w) => pen.measureText(l).width <= w * 100;
  const lines = w => words.reduce((out, x) => { const l = out.length ? `${out.at(-1)} ${x}` : x; if (out.length && fits(l, w)) out[out.length - 1] = l; else out.push(x); return out; }, []);
  const best = lines(width); let even = best;
  for (let w = width - .25; w > 4; w -= .25) { const l = lines(w); if (l.length > best.length || !l.every(x => fits(x, width))) break; even = l; }
  return even;
}
let front = 3.05, printed = '';
function printTexts() {
  const texts = links.map(a => a.querySelector('.mat-text').textContent), { left, right, top, bottom } = space(), across = narrow() ? 3.72 : 2 * WIDE;
  // longer mats are drawn smaller where the window is low, which takes larger letters again: a few rounds settle it
  let size, all, deep;
  for (let i = 0, scale = (right - left) / across; i < 6; i++) {
    size = Math.min(.4, Math.max(.2, 15.5 / scale)); all = texts.map(t => wrap(t, 3.24 / size));
    deep = Math.max(...all.map(l => l.length)) * size * LINE / SQUASH + .4;
    scale = Math.min((right - left) / across, (bottom - top) / ((NAMES + deep - BACK) * .7 + .8));
  }
  const now = size.toFixed(3) + JSON.stringify(all); if (now === printed) return; printed = now;
  front = NAMES + deep;
  mats.forEach((mat, i) => {
    const { m } = mat, base = slab(3.72, front - BACK, .36, .62, COLORS[links[i].dataset.game]).geometry; base.translate(0, 0, (front + BACK) / 2);
    m.geometry.dispose(); m.geometry = base;
    if (mat.text) { m.remove(mat.text); mat.text.geometry.dispose(); mat.text.material.map.dispose(); mat.text.material.dispose(); }
    const high = (all[i].length + .3) * size * LINE / SQUASH, px = 190 * size;
    mat.text = decal(3.5, high, 190, (c, W) => { c.scale(1, 1 / SQUASH); c.textAlign = 'center'; c.fillStyle = ink(i); c.font = FONT(px); all[i].forEach((l, k) => c.fillText(l, W / 2, (k * LINE + 1) * px)); });
    Object.assign(mat.text.material, { roughness: 1, envMapIntensity: 0 }); mat.text.position.set(0, .366, NAMES + high / 2); m.add(mat.text);
  });
}
const picture = i => links[i].querySelector('.mat-pic').getBoundingClientRect();
// the part of the page the mats fill, pictures and texts
function space() {
  const bottom = Math.max(...links.map(l => l.querySelector('.mat-text').getBoundingClientRect().bottom));
  return { left: picture(0).left, right: picture(4).right, top: picture(0).top, bottom };
}
// Where the mats slide, the canvas lies inside the strip and is as long as all five: the browser moves
// one finished picture under the finger, and nothing is drawn while it does.
function lay() {
  const n = narrow(), home = n ? strip : heroEl, [a, z] = [links[0], links[4]], room = Math.min(40, a.offsetLeft);
  if (canvas.parentNode !== home) home.prepend(canvas);
  canvas.style.cssText = n ? `left:${a.offsetLeft - room}px;width:${z.offsetLeft + z.offsetWidth - a.offsetLeft + 2 * room}px` : '';
}
let seenAs = '', gone = false; // gone: the 3D broke or was too slow, the pictures are back
const shape = () => [innerWidth, strip.offsetWidth, strip.offsetHeight, links[0].offsetWidth].join();
function look() {
  if (gone) return;
  lay(); printTexts(); seenAs = shape();
  if (narrow()) return along();
  mats.forEach(({ m }, i) => { m.position.x = (i - 2) * PITCH; });
  frame({ el: strip, dir: [0, 1.06, 1], box: [[-WIDE, 0, BACK], [WIDE, 1.2, front]], rect: space });
}
// Every mat over its own link: set them apart until their front edges are as far from each other as the
// links. The lens is long, so that the outer mats aren't seen from the side.
function along() {
  const step = links[1].offsetLeft - links[0].offsetLeft, edge = i => lands(new T.Vector3(mats[i].m.position.x, 0, front))[0];
  for (let i = 0, pitch = PITCH; i < 5; i++) {
    mats.forEach(({ m }, k) => { m.position.x = (k - 2) * pitch; });
    const w = 2 * pitch + 1.9; frame({ el: strip, dir: [0, 1.06, 1], box: [[-w, 0, BACK], [w, 1.4, front]], rect: space, fov: 4, cut: true });
    const now = (edge(4) - edge(0)) / 4; if (Math.abs(now - step) < .5) break; pitch *= step / now;
  }
}
function hop(i) {
  const { h, y } = mats[i]; if (h.userData.up || calm) return; h.userData.up = true; const r = h.rotation.y;
  go(620, t => { h.position.y = y + Math.sin(Math.PI * t) * .75; h.rotation.y = r + Math.sin(t * Math.PI * 2) * .22; if (t === 1) { h.position.y = y; h.rotation.y = r; h.userData.up = false; } }, ease.lin);
}
// the browser fetches a font's Cyrillic part only when asked, and a canvas doesn't wait for it
function fonts() {
  const text = links.map(a => a.textContent).join('');
  return Promise.all(['40px "Dela Gothic One"', '700 40px "Golos Text"'].map(f => document.fonts.load(f, text)));
}
export async function relabel() {
  await fonts().catch(() => {}); // print in the spare font rather than keep the old language
  mats.forEach(({ d }, i) => { const cv = d.material.map.image; lettering(cv.getContext('2d'), cv.width, cv.height, i); d.material.map.needsUpdate = true; });
  look();
}

async function start() {
  if (navigator.connection?.saveData) return;
  canvas.className = 'stage3d'; canvas.setAttribute('aria-hidden', 'true');
  lay(); floorC.set('#f7604f'); light.ext = 12;
  try {
    mount(canvas);
    await Promise.all([load([...new Set(Object.values(PIECES).flat())]), fonts()]);
  } catch (e) { console.warn('No 3D here, the pictures stay:', e.message); canvas.remove(); return; }
  onFail(() => { gone = true; heroEl.classList.remove('has-3d'); canvas.remove(); });
  links.forEach((a, i) => build(a.dataset.game, i));
  lay(); printTexts(); await warm().catch(() => {}); // without it the first frame just takes longer
  // the pictures fade once a frame is on the screen, and come back if the 3D breaks
  onFrame.push(function once() { onFrame.splice(onFrame.indexOf(once), 1); requestAnimationFrame(() => heroEl.classList.add('has-3d')); });
  look();
  for (const el of [strip, window]) el.addEventListener('scroll', () => hold(), { passive: true });
  // a phone also reports a resize when its address bar hides, and then there's nothing to redraw
  const check = () => { if (shape() !== seenAs) look(); };
  addEventListener('resize', check); new ResizeObserver(check).observe(strip);
  document.addEventListener('site:lang', relabel);
  links.forEach((a, i) => { a.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') hop(i); }); a.addEventListener('focus', () => hop(i)); });
}
start();
