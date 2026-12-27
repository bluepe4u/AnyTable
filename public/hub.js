'use strict';

// The home page: the five games, joining any room by its code, and the shared account (log in,
// tables, the game you were in). It has no game of its own; the socket is only there for the
// shared code (common.js) and talks to the main namespace like the Mafia page does.

const socket = io('/', { auth: cb => cb({ token: store.get(AUTH_KEY) }) });

function renderGames() {
  for (const el of $$('[data-players]')) el.textContent = t('hub.players', { n: el.dataset.players });
  for (const [id, key] of [['newRoomClose', 'ui.close'], ['newRoomBack', 'hub.prev'], ['newRoomNext', 'hub.next']]) $('#' + id).setAttribute('aria-label', t(key));
  document.dispatchEvent(new Event('site:lang')); // the 3D mats (ds/home.js) carry the names too
}

// ---------- "Start a room": one game in front, the others to its sides ----------
// The strip is a plain sideways scroller, so fingers, trackpads and screen readers work as anywhere. Where the page
// has its live 3D (Site.mats, from ds/home.js), its mats follow the strip and the tiles in it can't be seen.
const picker = $('#newRoom'), strip = $('.nr-strip'), tiles = $$('.nr-game'), dots = $$('.nr-dots i');
let mats = null, front = 0, goal = null, leaving = false; // goal: where the strip is going by itself
const step = () => tiles[1].offsetLeft - tiles[0].offsetLeft;

function bring(i) {
  const other = i !== front; front = i;
  tiles.forEach((x, k) => x.classList.toggle('front', k === i));
  dots.forEach((x, k) => x.classList.toggle('on', k === i));
  $('#newRoomBack').disabled = i === 0;
  $('#newRoomNext').disabled = i === tiles.length - 1;
  $('#newRoomNow').textContent = tiles[i].textContent.trim().replace(/\s+/g, ' ');
  if (other && picker.open) mats?.greet(i);
}
function turnTo(i, glide = true) {
  goal = Math.max(0, Math.min(tiles.length - 1, i));
  bring(goal);
  strip.scrollTo({ left: goal * step(), behavior: mats || !glide || reducedMotion() ? 'instant' : 'smooth' });
  if (glide) mats?.to(goal);
}
strip.addEventListener('scroll', () => {
  const at = strip.scrollLeft / step();
  if (goal !== null) { if (Math.abs(at - goal) < .02) goal = null; return; }
  mats?.slide(at);
  bring(Math.max(0, Math.min(tiles.length - 1, Math.round(at))));
}, { passive: true });
for (const ev of ['pointerdown', 'touchstart']) strip.addEventListener(ev, () => { goal = null; }, { passive: true });
// a mouse drags the strip as a finger does, and its wheel turns one game at a time
let dragged = false, wheeled = 0;
strip.addEventListener('pointerdown', e => {
  dragged = false;
  if (e.pointerType !== 'mouse' || e.button) return;
  const from = strip.scrollLeft;
  const move = m => {
    if (!dragged && Math.abs(m.clientX - e.clientX) < 6) return;
    dragged = true;
    strip.classList.add('dragged');
    strip.scrollLeft = from - (m.clientX - e.clientX);
  };
  const drop = () => {
    removeEventListener('pointermove', move);
    for (const ev of ['pointerup', 'pointercancel']) removeEventListener(ev, drop);
    const at = strip.scrollLeft / step(), way = strip.scrollLeft - from; // before the strip snaps to a game again
    strip.classList.remove('dragged');
    if (!dragged || leaving) return;
    turnTo(Math.abs(way) < 30 ? Math.round(at) : way > 0 ? Math.ceil(at) : Math.floor(at));
  };
  addEventListener('pointermove', move);
  for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, drop);
});
picker.addEventListener('wheel', e => {
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { goal = null; return; }
  e.preventDefault(); // the page behind stays where it is
  if (e.timeStamp - wheeled > 160 && !leaving) turnTo(front + Math.sign(e.deltaY));
  wheeled = e.timeStamp;
}, { passive: false });

async function openPicker() {
  if (picker.open) return;
  mats = Site.mats || null;
  leaving = false;
  picker.classList.remove('leaving', 'closing');
  picker.classList.toggle('flat', !mats);
  document.body.classList.add('picking');
  picker.showModal();
  // the mat that is in the middle of the page's own strip on a phone, otherwise the first
  const row = $('.mats'), [a, b] = row.querySelectorAll('.mat');
  const first = Math.min(tiles.length - 1, Math.round(row.scrollLeft / (b.offsetLeft - a.offsetLeft)));
  const ready = mats?.show(first, picker, $('.nr-view'));
  measure();
  turnTo(first, false);
  await ready;
}
function measure() {
  if (mats) strip.style.setProperty('--w', `${mats.step()}px`); else strip.style.removeProperty('--w');
}
new ResizeObserver(() => { if (picker.open && !leaving) { measure(); turnTo(front, false); } }).observe(strip);

async function closePicker() {
  if (!picker.open || leaving) return;
  leaving = true;
  picker.classList.add('closing');
  const row = $('.mats'), [a, b] = row.querySelectorAll('.mat');
  row.scrollTo({ left: front * (b.offsetLeft - a.offsetLeft), behavior: 'instant' }); // a phone's page shows the game seen last
  const broken = new Promise(done => document.addEventListener('site:flat', done, { once: true })); // the way back never ends then
  await (mats ? Promise.race([mats.hide(), broken]) : new Promise(done => setTimeout(done, reducedMotion() ? 0 : 180)));
  picker.close();
}
picker.addEventListener('cancel', e => { e.preventDefault(); closePicker(); });
picker.addEventListener('close', () => { document.body.classList.remove('picking'); mats?.leave(); mats = null; });
document.addEventListener('site:flat', () => { mats = null; picker.classList.remove('live'); picker.classList.add('flat'); if (picker.open) { measure(); turnTo(front, false); } });

function startRoom() {
  if (leaving) return;
  leaving = true; // a second press must not change the game on the way there
  const { path, floor } = tiles[front].dataset;
  picker.style.setProperty('--next', floor); // the game's page has this floor: we dive into it
  const bar = $('meta[name="theme-color"]');
  bar.dataset.floor ??= bar.content;
  bar.content = floor;
  picker.classList.add('leaving');
  mats?.dive();
  startRoomAt(path);
}
$('#createBtn').onclick = openPicker;
$('#newRoomClose').onclick = closePicker;
$('#newRoomGo').onclick = startRoom;
$('#newRoomBack').onclick = () => turnTo(front - 1);
$('#newRoomNext').onclick = () => turnTo(front + 1);
tiles.forEach((x, i) => { x.onclick = () => { if (!dragged) (i === front ? startRoom : turnTo)(i); }; });
document.addEventListener('keydown', e => {
  if (!picker.open || leaving) return;
  const to = { ArrowLeft: front - 1, ArrowRight: front + 1, Home: 0, End: tiles.length - 1 }[e.key];
  if (to !== undefined) { e.preventDefault(); turnTo(to); }
  else if (e.key === 'Enter' && !document.activeElement.closest('button')) startRoom();
});
// back from the game with the browser's button: the page is as we left it
addEventListener('pageshow', e => {
  if (!e.persisted || !picker.open) return;
  picker.close();
  const bar = $('meta[name="theme-color"]');
  bar.content = bar.dataset.floor || bar.content;
});

// a room code from any game: find which game it belongs to and go there
async function joinByCode() {
  const code = $('#joinCode').value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) return toast(t('err.roomNotFound'));
  const res = await fetch(`/api/whereis?code=${encodeURIComponent(code)}`).then(r => r.json()).catch(() => null);
  if (!res || !res.path) return toast(t('err.roomNotFound'));
  const search = `room=${code}&join=1`;
  keepRoomLink(res.path, search);
  location.href = res.path + (streamerOn() ? '' : `?${search}`);
}
$('#joinBtn').onclick = joinByCode;
$('#joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') joinByCode(); });

$('#newRoomClose').innerHTML = svgIcon('<path d="M6 6l12 12M18 6L6 18"/>');
$('#newRoomBack').innerHTML = svgIcon('<path d="M15 5l-7 7 7 7"/>');
$('#newRoomNext').innerHTML = svgIcon('<path d="M9 5l7 7-7 7"/>');

$('#profileBtn').onclick = () => openProfile();
$('#homeProfile').onclick = () => openProfile();

Site.setHome(true);
Site.init({
  game: 'hub',
  socket,
  urlRoom: () => '',
  hooks: { onLang: renderGames },
});
applyStaticTranslations();
renderGames();
