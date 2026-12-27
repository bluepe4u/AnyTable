'use strict';

// The home page: the five games, joining any room by its code, and the shared account (log in,
// tables, the game you were in). It has no game of its own; the socket is only there for the
// shared code (common.js) and talks to the main namespace like the Mafia page does.

const socket = io('/', { auth: cb => cb({ token: store.get(AUTH_KEY) }) });

function renderGames() {
  for (const el of $$('[data-players]')) el.textContent = t('hub.players', { n: el.dataset.players });
  document.dispatchEvent(new Event('site:lang')); // the 3D mats (ds/home.js) carry the names too
}

// "Start a room": pick the game, and its page opens the room (startRoomAt() in common.js)
const newRoom = $('#newRoom'), newRoomGames = newRoom.querySelectorAll('[data-path]');
$('#createBtn').onclick = () => newRoom.showModal();
newRoom.onclick = e => { if (e.target === newRoom || e.target.closest('.sheet-head button')) newRoom.close(); }; // the dialog itself is only hit beside its sheet
for (const b of newRoomGames) {
  b.onclick = () => {
    for (const x of newRoomGames) x.disabled = true; // a second press must not change the game on the way there
    b.setAttribute('aria-busy', 'true');
    startRoomAt(b.dataset.path);
  };
}
// back from the game with the browser's button: the page is as we left it
addEventListener('pageshow', e => {
  if (!e.persisted) return;
  newRoom.close();
  for (const b of newRoomGames) { b.disabled = false; b.removeAttribute('aria-busy'); }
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
