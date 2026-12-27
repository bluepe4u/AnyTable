'use strict';

// The end of a game, the same in all five: a window with who won, everyone's result and what the game
// adds below, and in the game's own panel the way back to that window and to the lobby.
const Results = (() => {
  const box = $('#results');
  let page = null; // () => { title, rows, more }, from the game's script
  let wired = null; // (body) => {}: the game's own buttons in the window
  let shown = ''; // what the window holds now
  let last = null, timer = null;
  const over = () => document.body.dataset.phase === 'ended'; // set by the page's render()
  const close = () => box.classList.add('hidden');

  const place = n => ['🥇', '🥈', '🥉'][n - 1] || n;
  // who, note, value and icon are ready HTML
  const row = ({ n, icon, who, note = '', value, first }) => `<li class="${first ? 'first' : ''}">
    ${n ? `<span class="res-place">${place(n)}</span>` : ''}${icon}<div class="res-who"><b>${who}</b>${note}</div><span class="res-value">${value}</span></li>`;

  // the host takes everyone back; the others are told who they wait for
  function next(id) {
    if (isHost()) return `<button id="${id}" class="primary" type="button" data-to-lobby>${esc(t('end.toLobby'))}</button>`;
    const host = [...state.players, ...state.spectators].find(p => p.id === state.hostId);
    return `<p class="res-wait">${esc(host && host.connected !== false ? t('end.waitHost', { name: host.name }) : t('end.hostAway'))}</p>`;
  }

  // Stars for the game, and a line about it if the player likes (src/feedback.js). They stand outside
  // the parts that fill() draws again, so a half-typed line stays. Who only watched isn't asked.
  const stars = $('#stars'), line = $('#starsLine');
  const STARS_KEY = 'site.stars'; // the last game this browser gave stars for, and how many: "id:4"
  let given = {}; // { id: the game, stars, sent: with a line }
  let busy = false;
  function drawStars() {
    if (given.id !== state.gameId) {
      const [id, n] = (store.get(STARS_KEY) || '').split(':');
      given = { id: state.gameId, stars: id === state.gameId ? Number(n) : 0 };
      line.value = '';
    }
    stars.classList.toggle('hidden', !account || !state.me || state.me.spectator);
    const note = t(given.sent ? 'stars.sent' : given.stars ? 'stars.thanks' : 'stars.title');
    if ($('#starsNote').textContent !== note) $('#starsNote').textContent = note; // read aloud when it changes
    $('.stars-row').setAttribute('aria-label', t('stars.title'));
    for (const b of $$('[data-star]')) {
      const n = Number(b.dataset.star);
      b.classList.toggle('on', n <= given.stars);
      b.setAttribute('aria-pressed', String(n === given.stars));
      b.setAttribute('aria-label', t('stars.n', { n }));
    }
    line.setAttribute('aria-label', t('stars.line'));
    $('#starsMore').classList.toggle('hidden', !given.stars || !!given.sent);
  }
  async function give(change) {
    if (busy) return;
    busy = true;
    const mine = given, before = { sent: false, ...given };
    Object.assign(mine, change);
    drawStars();
    const r = await api('feedback', { game: Site.game, code: state.code, stars: mine.stars, lang, ...(change.sent && { line: line.value }) });
    busy = false;
    if (r.ok) store.set(STARS_KEY, `${mine.id}:${mine.stars}`);
    else Object.assign(mine, before);
    if (over()) drawStars();
  }
  stars.addEventListener('click', e => {
    const n = Number(e.target.closest('[data-star]')?.dataset.star);
    if (n && n !== given.stars) give({ stars: n });
  });
  stars.addEventListener('submit', e => {
    e.preventDefault();
    if (line.value.trim()) give({ sent: true });
  });

  function fill() {
    const { title, rows, more = '' } = page();
    drawStars();
    $('#resultsTitle').textContent = title;
    $('#resultsFoot').innerHTML = next('resultsLobby');
    const html = `<ol class="results">${rows.map(row).join('')}</ol>${Bots.note()}${more}`;
    if (html === shown) return;
    shown = html;
    $('#resultsBody').innerHTML = html;
    if (wired) wired($('#resultsBody'));
  }
  function open() { if (over()) { fill(); box.classList.remove('hidden'); } }

  document.addEventListener('click', e => {
    if (e.target.closest('[data-results]')) open();
    else if (e.target.closest('[data-to-lobby]')) { close(); send('restart'); }
  });
  $('#resultsClose').onclick = close;
  box.addEventListener('pointerdown', e => { if (e.target === box) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

  return {
    use(fn, onFill) { page = fn; wired = onFill; },
    names: list => t(list.length > 1 ? 'end.winners' : 'end.winner', { name: list.join(', ') }),
    // for the game's own panel once the game is over
    buttons: () => `<button class="${isHost() ? '' : 'primary'}" type="button" data-results>${esc(t('end.results'))}</button>${next('restartBtn')}`,
    // after every change: opens by itself when the game that was on the screen ends, `wait` ms later
    sync(wait = 900) {
      const key = state && state.me ? `${state.code}:${state.gameId}:${state.phase}` : '';
      const was = last;
      last = key;
      if (!over()) { clearTimeout(timer); return close(); }
      if (was && was !== key && was.split(':')[2] !== 'lobby') { clearTimeout(timer); timer = setTimeout(open, wait); }
      if (!box.classList.contains('hidden')) fill();
    },
  };
})();
