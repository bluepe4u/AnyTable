// The home page in 3D: five mats with a game's pieces on each. The links to the games are plain
// HTML (site/pages/index.astro) with a still picture each; this draws over the pictures once the
// pieces have loaded, and leaves them alone where the browser can't.
import { scene, light, floorC, mount, load, slab, decal, frame, onFail, onFrame, project, T, go, ease, touch, calm } from './stage.js';
import { COLORS, PIECES, hero } from './games.js';

const PITCH = 3.95, INK = '#1b1530';
const heroEl = document.querySelector('.home-hero'), strip = document.querySelector('.mats'), links = [...strip.children];
const narrow = () => strip.scrollWidth > strip.clientWidth + 40; // the mats don't fit: they slide
const mats = [];

function lettering(c, W, H, i) {
  const name = links[i].querySelector('.mat-name').textContent, sub = links[i].querySelector('.mat-players').textContent;
  c.clearRect(0, 0, W, H); c.textAlign = 'center'; c.fillStyle = links[i].dataset.game === 'mafia' ? '#fff' : INK;
  let s = 104; do c.font = `${s -= 2}px "Dela Gothic One", Impact, sans-serif`; while (c.measureText(name).width > W * .94);
  c.fillText(name, W / 2, H * .52); c.font = '700 46px "Golos Text", sans-serif'; c.fillText(sub, W / 2, H * .88);
}
function build(id, i) {
  const m = slab(3.72, 6.1, .36, .62, COLORS[id]), h = hero(id), d = decal(3.5, 1.2, 190, (c, W, H) => lettering(c, W, H, i));
  h.position.set(id === 'spy' ? -.1 : 0, id === 'spy' ? .3 : .36, id === 'poker' ? -.75 : -.42); h.scale.setScalar(1.1);
  d.position.set(0, .366, 2.2); m.position.x = (i - 2) * PITCH; m.add(h, d); scene.add(m);
  mats.push({ m, h, d, y: h.position.y });
}
// The camera sees the row in perspective, so a mat's front edge isn't where its link is: put the text under it
let placed = true;
function placeText() {
  if (placed) return; placed = true;
  const n = narrow(), left = heroEl.querySelector('.stage3d').getBoundingClientRect().left;
  const edges = mats.map(({ m }) => [-1.7, 1.7].map(x => left + project(new T.Vector3(m.position.x + x, 0, 3.05))[0]));
  const at = links.map(a => a.getBoundingClientRect().left);
  links.forEach((a, i) => {
    const [l, r] = edges[i];
    a.style.setProperty('--mat-w', n ? 'auto' : `${r - l}px`); a.style.setProperty('--mat-x', n ? '0px' : `${l - at[i]}px`);
  });
}
const picture = i => links[i].querySelector('.mat-pic').getBoundingClientRect();
function look() {
  const n = narrow();
  if (n) slide(); else mats.forEach(({ m }, i) => { m.position.x = (i - 2) * PITCH; });
  frame({
    el: strip, dir: [0, 1.06, 1],
    box: n ? [[-1.86, 0, -3.05], [1.86, 1.4, 3.05]] : [[-2 * PITCH - 1.9, 0, -3.1], [2 * PITCH + 1.9, 1.2, 3.1]],
    rect: () => { // the pictures these mats replace: all five, or the one in the middle of the strip
      const a = picture(0), z = picture(4); if (!n) return { left: a.left, right: z.right, top: a.top, bottom: a.bottom };
      const s = strip.getBoundingClientRect(), mid = (s.left + s.right) / 2; return { left: mid - a.width / 2, right: mid + a.width / 2, top: a.top, bottom: a.bottom };
    },
  });
  placed = false; touch();
}
// on a phone the strip scrolls and the mats follow it
function slide() {
  const step = links[1].offsetLeft - links[0].offsetLeft, at = strip.scrollLeft / step;
  for (const [i, { m }] of mats.entries()) m.position.x = (i - at) * PITCH;
  touch();
}
function hop(i) {
  const { h, y } = mats[i]; if (h.userData.up || calm) return; h.userData.up = true; const r = h.rotation.y;
  go(620, t => { h.position.y = y + Math.sin(Math.PI * t) * .75; h.rotation.y = r + Math.sin(t * Math.PI * 2) * .22; if (t === 1) { h.position.y = y; h.rotation.y = r; h.userData.up = false; } }, ease.lin);
}
export function relabel() {
  mats.forEach(({ d }, i) => { const cv = d.material.map.image; lettering(cv.getContext('2d'), cv.width, cv.height, i); d.material.map.needsUpdate = true; });
  touch();
}

async function start() {
  if (navigator.connection?.saveData) return;
  const canvas = document.createElement('canvas'); canvas.className = 'stage3d'; canvas.setAttribute('aria-hidden', 'true');
  heroEl.prepend(canvas); floorC.set('#f7604f'); light.ext = 12;
  try {
    mount(canvas);
    const text = [...links].map(a => a.textContent).join('');
    await Promise.all([load([...new Set(Object.values(PIECES).flat())]), document.fonts.load('40px "Dela Gothic One"', text), document.fonts.load('700 40px "Golos Text"', text)]);
  } catch (e) { console.warn('No 3D here, the pictures stay:', e.message); canvas.remove(); return; }
  links.forEach((a, i) => build(a.dataset.game, i));
  // the pictures go once a frame is on the screen, and come back if the 3D breaks
  onFrame.push(function once() { onFrame.splice(onFrame.indexOf(once), 1); requestAnimationFrame(() => heroEl.classList.add('has-3d')); });
  onFail(() => { heroEl.classList.remove('has-3d'); canvas.remove(); });
  onFrame.push(placeText); look();
  mats.forEach(({ h, y }, i) => { h.visible = false; go(640, t => { h.visible = true; h.position.y = y + (1 - t) * 4.5; }, ease.bounce, 120 + i * 110); });
  strip.addEventListener('scroll', () => { if (narrow()) slide(); }, { passive: true });
  addEventListener('resize', look);
  document.addEventListener('site:lang', relabel);
  links.forEach((a, i) => { a.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') hop(i); }); a.addEventListener('focus', () => hop(i)); });
}
start();
