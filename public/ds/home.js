// The home page in 3D. The links to the games are plain HTML (site/components/Mats.astro) over one
// picture of the mats; this puts the live mats exactly where they are in the picture, and leaves the
// picture alone where the browser can't.
import { light, floorC, mount, load, frame, hold, warm, settled, onFail, go, ease, calm, wait } from './stage.js';
import { PIECES } from './games.js';
import { mats, lay, words, fonts, kind } from './mats.js';
import { picker, drawn } from './pick.js';

const heroEl = document.querySelector('.home-hero'), strip = document.querySelector('.mats'), still = strip.querySelector('.mats-still'), links = [...strip.querySelectorAll('.mat')];
const canvas = document.createElement('canvas');

// Where the mats slide, the canvas lies inside the strip and is as long as all five: the browser moves
// one finished picture under the finger, and nothing is drawn while it does.
function place() {
  const n = kind() === 'phone', home = n ? strip : heroEl, [a, z] = [links[0], links[4]], room = Math.min(40, a.offsetLeft);
  if (canvas.parentNode !== home) home.prepend(canvas);
  canvas.style.cssText = n ? `left:${a.offsetLeft - room}px;width:${z.offsetLeft + z.offsetWidth - a.offsetLeft + 2 * room}px` : '';
}
// the mats in the picture: it has a margin around them, which ds.css scales past its own box
function space() {
  const r = still.getBoundingClientRect(), k = still.offsetWidth / r.width, x = r.width * (1 - k) / 2, y = r.height * (1 - k) / 2;
  return { left: r.left + x, right: r.right - x, top: r.top + y, bottom: r.bottom - y };
}
let seenAs = '', view = null, gone = false, shown = false; // gone: the 3D broke or was too slow, the picture is back
const pick = picker({ canvas, space, view: () => view }); // "Start a room" borrows the mats
const shape = () => [kind(), innerWidth, strip.offsetWidth, strip.offsetHeight, links[0].offsetWidth].join();
function look() {
  if (gone) return;
  if (!view || seenAs.split(',')[0] !== kind()) view = lay(words(), kind());
  if (pick.open) { seenAs = shape(); pick.pose(); return; }
  place(); seenAs = shape(); frame({ el: strip, rect: space, cut: true, ...view });
}
function hop(i) {
  if (!shown || calm) return;
  const { h, y } = mats[i]; if (h.userData.up) return; h.userData.up = true; const r = h.rotation.y;
  go(620, t => { h.position.y = y + Math.sin(Math.PI * t) * .75; h.rotation.y = r + Math.sin(t * Math.PI * 2) * .22; if (t === 1) { h.position.y = y; h.rotation.y = r; h.userData.up = false; } }, ease.lin);
}
async function relabel() {
  await fonts(words()).catch(() => {}); // print in the spare font rather than keep the old language
  view = null; look();
}

// What hub.js needs for "Start a room". The picture of the mats stands in while the canvas is away.
const room = {
  ...pick,
  step() { look(); return pick.step(); }, // a turned phone may need the mats laid anew first
  show(...a) { shown = false; heroEl.classList.remove('has-3d'); return pick.show(...a); },
  async leave() { pick.leave(); if (gone) return; look(); await back(); },
};
// the picture goes once the same one is drawn behind it
async function back() { await settled(); if (gone || pick.open) return; shown = true; heroEl.classList.add('has-3d'); }

async function start() {
  if (navigator.connection?.saveData) return;
  canvas.className = 'stage3d'; canvas.setAttribute('aria-hidden', 'true');
  place(); floorC.set('#f7604f'); light.ext = 12;
  try {
    mount(canvas);
    await Promise.all([load([...new Set(Object.values(PIECES).flat())]), fonts(words())]);
  } catch (e) { console.warn('No 3D here, the picture stays:', e.message); canvas.remove(); return; }
  onFail(() => { gone = true; heroEl.classList.remove('has-3d'); canvas.remove(); pick.leave(); Site.mats = null; document.dispatchEvent(new Event('site:flat')); });
  view = lay(words(), kind()); seenAs = shape(); await warm().catch(() => {}); // without it the first frame just takes longer
  look();
  for (const el of [strip, window]) el.addEventListener('scroll', () => hold(), { passive: true });
  // a phone also reports a resize when its address bar hides, and then there's nothing to redraw
  const check = () => { if (shape() !== seenAs) look(); };
  addEventListener('resize', check); new ResizeObserver(check).observe(strip);
  document.addEventListener('site:lang', relabel);
  links.forEach((a, i) => { a.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') hop(i); }); a.addEventListener('focus', () => hop(i)); });
  await Promise.race([drawn(1), wait(1500)]); if (gone) return; // off the screen nothing is drawn
  Site.mats = room; back();
}
start();
