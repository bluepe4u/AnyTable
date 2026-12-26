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
  function fill() {
    const { title, rows, more = '' } = page();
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
