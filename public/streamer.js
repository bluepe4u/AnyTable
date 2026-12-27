'use strict';

// Streamer mode, for playing on stream: one switch in the settings menu, for every game on this
// device. The game window then shows only what someone watching the game would see. The player's own
// secrets (role, card, hand) and the moves that would give them away are in a separate "secret
// window", which stays out of the capture. Room codes are hidden, so viewers can't join.
//
// A game keeps its secrets off its page itself, says how with Streamer.use(), and calls
// Streamer.update() on every render. (streamerOn() and the links without codes are in common.js:
// the home page needs them too.)
const Streamer = (() => {
  const ICON = svgIcon('<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19.1 4.9a10 10 0 0 1 0 14.2M4.9 19.1a10 10 0 0 1 0-14.2"/>');
  // room(): the code of the room I'm in; render(): draw the page again. Games with secrets also have
  // secrets(): is there something of mine to hide now; draw(root, fresh): fills the secret window
  // (fresh: it is empty); press(dataset): a button in it was pressed; waiting(): what it waits for
  let cfg = null;
  let win = null; // the secret window, once it's ours
  let fresh = true;
  const isOpen = () => !!(win && !win.closed);
  const hides = () => secretsAway() && !!cfg && !!cfg.draw && cfg.secrets();

  // ---------- the switch ----------
  $('#settingsMenu').insertAdjacentHTML('beforeend', `<div class="set-row"><span data-i18n="streamer.title"></span><button id="streamerBtn" class="icon-btn" type="button">${ICON}</button></div>
    <button id="streamerOpen" class="set-row set-link" type="button" data-secret-open><span data-i18n="streamer.openSecret"></span></button>`);
  function paint() {
    const b = $('#streamerBtn');
    b.setAttribute('aria-pressed', String(streamerOn()));
    b.title = t('streamer.hint');
    b.setAttribute('aria-label', t('streamer.title'));
    document.body.classList.toggle('streamer', streamerOn());
    $('#streamerOpen').classList.toggle('hidden', !(streamerOn() && cfg && cfg.draw));
  }
  $('#streamerBtn').onclick = () => {
    store.set(STREAMER_KEY, streamerOn() ? null : 'on');
    if (streamerOn()) toast(t(cfg.draw ? 'streamer.on' : 'streamer.onCode'), 'info');
    if (cfg.room()) address(cfg.room());
    cfg.render();
    renderInvite();
    renderActive();
    renderTables();
  };

  // ---------- the stream picture ----------
  // The better way for whoever has OBS: play here as usual, and the viewers get a page of their own
  // (public/live/, src/live.js). Only for the games it can draw: Streamer.use({ picture: true }).
  let picture = { link: '', open: false };
  $('#streamerBtn').parentNode.insertAdjacentHTML('beforebegin', '<button id="liveOpen" class="set-row set-link hidden" type="button"><span data-i18n="live.title"></span><i class="live-dot"></i></button>');
  document.body.insertAdjacentHTML('beforeend', `<div id="liveSheet" class="overlay hidden" role="dialog" aria-modal="true" aria-labelledby="liveTitle">
    <div class="sheet live-sheet"><div class="sheet-head"><h2 id="liveTitle" data-i18n="live.title"></h2><button id="liveClose" class="ghost small" type="button" data-i18n="ui.close"></button></div>
    <div class="sheet-body">
      <p data-i18n="live.lead"></p>
      <p id="liveState" class="live-state" role="status"><i class="live-dot"></i><span></span></p>
      <div class="live-acts"><button id="liveCopy" class="primary" type="button" data-i18n="live.copy"></button><a id="liveSee" target="_blank" rel="noopener" data-i18n="live.see"></a></div>
      <input id="liveLink" class="hidden" readonly>
      <ol><li data-i18n="live.st1"></li><li data-i18n="live.st2"></li><li data-i18n="live.st3"></li></ol>
      <p id="liveOff" class="live-note"><span data-i18n="live.modeOn"></span> <button class="small" type="button" data-i18n="live.modeOff"></button></p>
      <p class="live-note"><span data-i18n="live.private"></span> <button id="liveRenew" class="ghost small" type="button" data-i18n="live.renew"></button></p>
    </div></div></div>`);
  const sheet = $('#liveSheet');
  function paintPicture() {
    document.body.classList.toggle('on-air', picture.open);
    $('#liveOpen').classList.toggle('hidden', !(cfg && cfg.picture && account));
    $('#liveState span').textContent = t(picture.open ? 'live.open' : 'live.closed');
    $('#liveOff').classList.toggle('hidden', !streamerOn());
    if (picture.link) $('#liveSee').href = picture.link.replace('#', '&layer-name=Houseruled#'); // its name when it's dragged into OBS
  }
  async function ask(fresh) {
    const r = await api('live', { lang, fresh });
    if (r.ok) picture = { link: r.link, open: r.open };
    paintPicture();
    return r.ok;
  }
  $('#liveOpen').onclick = async () => {
    $('#settingsMenu').classList.add('hidden');
    $('#liveLink').classList.add('hidden');
    if (!await ask()) return;
    sheet.classList.remove('hidden');
    $('#liveCopy').focus();
  };
  const closeSheet = () => sheet.classList.add('hidden');
  $('#liveClose').onclick = closeSheet;
  sheet.addEventListener('pointerdown', e => { if (e.target === sheet) closeSheet(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
  $('#liveCopy').onclick = () => navigator.clipboard.writeText(picture.link).then(() => toast(t('live.copied'), 'info'), () => {
    // no access to the clipboard: the link itself, ready to copy by hand
    const box = $('#liveLink');
    box.classList.remove('hidden');
    box.value = picture.link;
    box.select();
  });
  $('#liveRenew').onclick = async () => { if (await ask(true)) toast(t('live.renewed'), 'info'); };
  $('#liveOff button').onclick = () => { $('#streamerBtn').click(); paintPicture(); };
  function listen() { // once the game's script has run: Site.init(), which says what the socket is, can be further down in it
    Site.socket.on('connect', () => { picture.open = false; paintPicture(); }); // if it's open, the server says so next
    Site.socket.on('live', ({ open }) => { picture.open = open; paintPicture(); });
  }

  // ---------- room codes ----------
  // the lobby's code and QR picture; `game` is the name /qr.svg knows it by, none for Mafia
  function invite(room, game) {
    $('#shareCode').innerHTML = esc(t('ui.shareCode', { code: '\u0000' })).replace('\u0000', `<strong class="code">${esc(codeText(room))}</strong>`);
    const qr = $('#inviteQr'), src = `/qr.svg?room=${room}${game ? `&game=${game}` : ''}`;
    qr.classList.toggle('hidden', streamerOn());
    if (streamerOn()) qr.removeAttribute('src');
    else if (qr.getAttribute('src') !== src) qr.src = src;
  }
  const address = room => history.replaceState(null, '', location.pathname + (room && !streamerOn() ? `?room=${room}` : ''));

  // ---------- the secret window ----------
  function open() {
    if (isOpen()) return win.focus();
    // a press on a window that is there already loads it again, and it finds us (public/secret.js)
    if (!window.open('/secret.html', 'mafiaSecret', 'popup=yes,width=480,height=760')) toast(t('streamer.popupBlocked'));
  }
  // The window asks for this twice a second, so it is ours again after this page was reloaded.
  function adopt(w) {
    if (!cfg) return false;
    if (w === win && w.document.getElementById('secretRoot').dataset.page) return true;
    win = w;
    const d = w.document, root = d.getElementById('secretRoot');
    // this page's own look
    const have = new Set([...d.querySelectorAll('link[rel="stylesheet"]:not([data-game])')].map(l => l.href));
    for (const l of d.querySelectorAll('link[data-game]')) l.remove();
    for (const l of document.querySelectorAll('link[rel="stylesheet"]')) {
      if (have.has(l.href)) continue;
      const copy = d.createElement('link');
      copy.rel = 'stylesheet';
      copy.href = l.href;
      copy.dataset.game = Site.game;
      d.getElementById('look').before(copy);
    }
    d.body.className = ['ds', 'secret-window', ...[...document.body.classList].filter(c => /^(ds-game|on-.+|spyfall|cit|poker)$/.test(c))].join(' ');
    root.dataset.page = Site.game;
    root.onclick = e => {
      const b = e.target.closest('button');
      if (b && !b.disabled && cfg.press) cfg.press(b.dataset);
    };
    fresh = true;
    draw();
    return true;
  }
  function draw() {
    if (!isOpen()) return;
    const d = win.document, root = d.getElementById('secretRoot');
    if (!root) return;
    if (d.documentElement.lang !== lang) fresh = true;
    d.documentElement.lang = lang;
    d.body.classList.toggle('four-color', document.body.classList.contains('four-color')); // Poker's four-color deck
    d.getElementById('secretTitle').textContent = `🔒 ${t('streamer.secretTitle')}`;
    d.getElementById('secretHint').textContent = t('streamer.secretHint');
    d.getElementById('secretLost').textContent = t('streamer.lost');
    if (hides()) {
      if (root.classList.contains('idle')) fresh = true;
      if (fresh) root.innerHTML = '';
      root.classList.remove('idle');
      cfg.draw(root, fresh);
      fresh = false;
    } else {
      root.classList.add('idle');
      root.innerHTML = `<p class="card">${esc(t('streamer.idle'))}</p>`;
    }
    const waiting = hides() && cfg.waiting && cfg.waiting();
    d.title = waiting ? `● ${waiting}` : `🔒 ${t('streamer.secretTitle')}`;
  }
  // For draw(): parts = { name: html }, in this order; an empty one is left out. A part changes only
  // when its text does, so a button isn't replaced under a finger.
  function parts(root, list) {
    let after = null;
    for (const [name, html] of Object.entries(list)) {
      let el = root.querySelector(`[data-part="${name}"]`);
      if (!html) { if (el) el.remove(); continue; }
      if (!el) {
        el = root.ownerDocument.createElement('section');
        el.className = 'card';
        el.dataset.part = name;
        if (after) after.after(el); else root.prepend(el);
      }
      if (el.filled !== html) {
        const at = el.contains(el.ownerDocument.activeElement) ? JSON.stringify(el.ownerDocument.activeElement.dataset) : null;
        el.filled = html;
        el.innerHTML = html;
        const again = at && [...el.querySelectorAll('button')].find(b => JSON.stringify(b.dataset) === at);
        if (again) again.focus({ preventScroll: true });
      }
      after = el;
    }
  }
  // a move made in the secret window: what went wrong is said there, not on the stream
  let noteTimer = null;
  function note(text) {
    if (!isOpen()) return;
    const el = win.document.getElementById('toast');
    el.textContent = text;
    el.className = 'toast';
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => el.classList.add('hidden'), 3500);
  }
  const move = (event, payload = {}) => new Promise(resolve => {
    Site.socket.emit(event, payload, res => {
      if (res && !res.ok && !res.quiet) note(t(res.error.key, res.error.params));
      resolve(res);
    });
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('[data-secret-open]')) return;
    $('#settingsMenu').classList.add('hidden');
    open();
  });
  // its buttons are ours: it looks for this page again before it shows them
  window.addEventListener('pagehide', () => { if (isOpen()) win.document.body.classList.add('lost'); });

  return {
    use(options) { cfg = options; paint(); if (cfg.picture) queueMicrotask(listen); },
    update() {
      paint();
      paintPicture();
      if (streamerOn() && location.search.includes('room=')) address(); // the code came with the link
      draw();
    },
    redraw: () => cfg && cfg.render(), // Discord's little window has come or gone
    hides, open, adopt, draw, parts, note, move, invite, address,
    button: (id = '', cls = '') => `<button class="${cls}" ${id ? `id="${id}"` : ''} type="button" data-secret-open>${esc(t('streamer.openSecret'))}</button>`,
    icon: ICON,
  };
})();
window.Streamer = Streamer; // for the secret window
