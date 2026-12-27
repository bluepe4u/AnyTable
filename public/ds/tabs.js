'use strict';

// On a phone a game's table doesn't fit in one screen, so its parts are tabs: at the bottom, or in the
// bar when the phone lies on its side (phone.css). On a computer everything stays side by side.
// Inside Discord as well: public/discord.js moves the tabs into its own bar.
const GameTabs = (() => {
  // game: what asks its player for something, then each tab's name, its parts, and what is news there
  const TABS = {
    'on-mafia': ['#table .seat > button:not(:disabled), .pp-acts .primary', ['part.table', '.table-wrap'], ['ui.yourRole', '.role-box, #clubPanel, #privateBox', '#privateLog li'], ['tab.chat', '.tabs-card', '.badge:not(.hidden)'], ['part.host', '#hostPanel']],
    mono: ['#turnPanel.mine, #turnPanel .primary', ['part.board', '.player-list, .board-area, .turn-panel'], ['mono.streets.title', '.side-more', '#buildBox:not(.hidden) button:not(:disabled), #dealsBox .deal-card'], ['part.news', '.news']],
    spyfall: ['.sp-pick button, .sp-vote button, #nextBtn', ['part.table', '.sp-left'], ['spy.locations', '.sp-tabbed']],
    cit: ['#actionPanel.mine', ['part.table', '.char-track, .action-panel, .my-board'], ['part.cities', '.opponents'], ['tab.log', '.log-card']],
    poker: ['#pkDock .pk-actions', ['part.table', '.pk-table, .pk-dock'], ['part.more', '.pk-side']],
  };
  const game = Object.keys(TABS).find(c => document.body.classList.contains(c));
  if (!game) return null;
  const [asks, ...parts] = TABS[game], page = document.getElementById('game'), nav = document.createElement('div');
  nav.className = 'game-tabs';
  nav.setAttribute('role', 'tablist');

  function show(at) {
    page.dataset.at = at;
    [...nav.children].forEach((b, i) => { b.setAttribute('aria-selected', i === at); b.classList.toggle('active', i === at); if (i === at) b.classList.remove('new'); });
    dispatchEvent(new Event('resize')); // the game measures what it draws
  }
  parts.forEach(([key, what], i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.i18n = key;
    b.textContent = t(key);
    b.setAttribute('role', 'tab');
    b.onclick = () => show(i);
    nav.append(b);
    for (const el of page.querySelectorAll(what)) el.dataset.of = i;
  });
  document.querySelector('.topbar .spacer').before(nav);
  show(0);

  // your turn: back to the table, unless you're writing. News on another tab: a dot on it
  let asked = false, due = false;
  const had = parts.map(() => 0);
  function look() {
    due = false;
    parts.forEach(([, , news], i) => {
      if (!news) return; // the table's own dot: below
      const n = page.querySelectorAll(news).length;
      const dot = nav.children[i].classList;
      if (n > had[i] && page.dataset.at !== String(i)) dot.add('new');
      else if (!n && dot.contains('new')) dot.remove('new'); // (removing nothing would count as a change, too)
      had[i] = n;
    });
    const now = !!page.querySelector(asks);
    if (now && !asked && page.dataset.at !== '0') { if (document.activeElement?.matches('input, textarea')) nav.firstChild.classList.add('new'); else show(0); }
    if (!now && nav.firstChild.classList.contains('new')) nav.firstChild.classList.remove('new');
    asked = now;
  }
  new MutationObserver(() => { if (!due) { due = true; setTimeout(look); } }).observe(page, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'disabled'] });

  // one screen while a game runs; on the website the welcome page, the lobby and a computer have their own ways,
  // and a screen too low for a table and its buttons scrolls as an ordinary page
  const phone = matchMedia('(max-width: 900px) and (min-height: 480px), (min-width: 640px) and (max-height: 500px) and (min-height: 300px)');
  let last = null;
  function phase() {
    const now = document.body.dataset.phase || 'home', table = !['home', 'lobby'].includes(now), { classList } = document.body;
    if (now === 'lobby' && last !== now) show(0);
    last = now;
    if (classList.contains('dc') || (table && classList.contains('fit') && document.activeElement?.matches('input, textarea'))) return; // a phone's keyboard may take half the screen
    if (classList.toggle('fit', table && phone.matches)) scrollTo(0, 0);
  }
  new MutationObserver(phase).observe(document.body, { attributes: true, attributeFilter: ['data-phase'] });
  phone.addEventListener('change', () => { phase(); dispatchEvent(new Event('resize')); });
  addEventListener('focusout', () => setTimeout(phase, 300));
  phase();
  return { nav, open: el => show(+el.closest('[data-of]').dataset.of) };
})();
