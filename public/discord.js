'use strict';

// Houseruled inside Discord (see src/discord.js). The same file does two jobs:
//  - on the page Discord opens (<html data-discord>), it signs the player in with their Discord
//    account, finds the room this Activity shares and shows the game's page in a frame. That page
//    stays put, because Discord's address parameters and its link to us live there;
//  - on a game's page in that frame, it hands over what only the outer page can do: inviting
//    through Discord, opening links, picking another game.
(() => {
  // same address, so the pages can call each other; anywhere else reading it throws
  const outer = (() => { try { return window.parent !== window && window.parent.houseruled ? window.parent.houseruled : null; } catch { return null; } })();
  if (document.documentElement.dataset.discord) shell(document.documentElement.dataset.discord);
  else gamePage();

  // ---------- a game's page ----------
  function gamePage() {
    // opened on its own (an address someone copied): there's no Discord around it
    if (!outer) return void location.replace('/');
    const site = 'https://houseruled.com';
    // a script's load event comes right after it has run
    document.addEventListener('load', e => { if (/\/i18n\.js/.test(e.target.src || '')) words(); }, true);
    // before the page's own handlers
    document.addEventListener('click', e => {
      const talk = e.target.closest?.('#talkBtn'); // the reactions open to its left, inside the bar
      if (talk) document.body.style.setProperty('--talk-w', `${talk.offsetWidth}px`);
      const el = e.target.closest?.('a[href], #copyLink, #topRoom, #homeBtn, [data-games]');
      if (!el) return;
      const handled = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (el.id === 'copyLink' || el.id === 'topRoom') { handled(); return outer.invite(); }
      if (el.id === 'homeBtn' || el.dataset.games !== undefined) { handled(); return outer.pick(); }
      const url = new URL(el.href, location.href);
      if (url.origin !== location.origin) { handled(); return outer.open(url.href); }
      if (url.pathname === '/') { handled(); return outer.pick(); }
      if (/^\/(blog|terms|privacy)\//.test(url.pathname)) { handled(); return outer.open(site + url.pathname + url.search); }
    }, true);
    document.addEventListener('account:deleted', () => outer.deleted());
    document.addEventListener('DOMContentLoaded', () => {
      furnish();
      // out of the room (left, removed, or it couldn't be joined): back to the choice of games,
      // not to the page's own welcome screen
      const floor = () => { const c = getComputedStyle(document.body).getPropertyValue('--floor').trim(); if (c && document.body.dataset.phase !== 'home') outer.floor(c); };
      let last = document.body.dataset.phase || 'home';
      if (last !== 'home') { floor(); outer.seated(); }
      // the seat can come before the page has finished loading: then there's nothing to wait for
      let timer = last === 'home' ? setTimeout(() => outer.pick(), 10000) : null;
      new MutationObserver(() => {
        const phase = document.body.dataset.phase;
        if (phase === last) return;
        floor();
        if (last === 'home') outer.seated(); // perhaps after we stopped waiting
        last = phase;
        clearTimeout(timer);
        if (phase === 'home') timer = setTimeout(() => outer.pick(), 600);
      }).observe(document.body, { attributes: true, attributeFilter: ['data-phase'] });
    });
  }

  // The website's bar and lobby, arranged for Discord (public/ds/discord.css does the rest): the way
  // to the other games stands in the bar with the game's name, the invite with the players, and the
  // results offer another game.
  function furnish() {
    const $ = id => document.getElementById(id);
    document.body.classList.add('dc');
    outer.shaped?.();
    const say = (el, key) => { el.dataset.i18n = key; el.textContent = t(key); return el; };
    const home = say($('homeBtn'), 'dc.games'), title = document.querySelector('.lobby-head h1'), invite = say($('copyLink'), 'dc.invite');
    home.className = 'dc-games-btn';
    title.className = 'dc-title';
    invite.className = 'dc-invite';
    document.querySelector('.topbar .brand').after(home, title);
    document.querySelector('.lobby-players .card-head').append(invite);
    if (outer.kept?.()) document.querySelector('.lobby-setup > .card-head').append(say(document.createElement('small'), 'dc.kept'));
    const another = say(document.createElement('button'), 'dc.another'), foot = $('resultsFoot');
    another.type = 'button';
    another.dataset.games = '';
    // the page fills the foot again and again
    new MutationObserver(() => { if (another.parentNode !== foot) foot.prepend(another); }).observe(foot, { childList: true });
    houseRules($, say);
    panels($, say);
    tabs($, say);
    for (const box of document.querySelectorAll('.sheet-body, .rules-body, #sqCard, .lobby-players, .side-more, .tab-panel, .chat-list, .sp-panel, #privateLog, .action-panel, .cit-side .log')) Pages.add(box);
  }

  // The lobby shows the rules in short. All of them open in a window of their own, as wide as Discord's,
  // so that they are in sight together.
  function houseRules($, say) {
    const card = document.querySelector('.lobby-setup'), fields = $('hostSettings') || $('settingsBox');
    const make = (tag, props) => Object.assign(document.createElement(tag), props);
    const box = make('div', { id: 'houseRules', className: 'overlay hidden', innerHTML: '<div class="sheet"><div class="sheet-head"><h2 id="houseTitle"></h2></div><div class="sheet-body"></div></div>' });
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'houseTitle');
    const head = box.querySelector('.sheet-head'), close = say(make('button', { className: 'ghost small', type: 'button' }), 'ui.close');
    const open = say(make('button', { id: 'openRules', type: 'button' }), 'dc.rules.open');
    say(head.firstChild, 'dc.rules');
    if ($('resetRules')) head.append($('resetRules'));
    head.append(close);
    // how long a game of Tycoon is, and which Mafia: these stay in the lobby
    if ($('gameLength')) card.append($('gameLength'));
    if ($('setupSummary')) card.append($('setupSummary'));
    if ($('settingsBox')) { say(card.querySelector('h2'), 'ui.gameSetup'); kingdoms(card, fields); }
    box.querySelector('.sheet-body').append(fields);
    card.append(open);
    $('lobby').append(box); // still in the lobby: its styles and hints are for what's in there
    const shut = () => { if (!box.classList.contains('hidden')) { box.classList.add('hidden'); if (open.offsetParent) open.focus(); } };
    open.onclick = () => { box.classList.remove('hidden'); close.focus(); };
    close.onclick = shut;
    box.addEventListener('pointerdown', e => { if (e.target === box) shut(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') shut(); });
    new MutationObserver(() => { if (document.body.dataset.phase !== 'lobby') box.classList.add('hidden'); }).observe(document.body, { attributes: true, attributeFilter: ['data-phase'] });
  }
  // Kingdoms has no summary of its own: the characters of this game, and what matters most in words
  function kingdoms(card, fields) {
    const cast = document.createElement('div'), sum = document.createElement('ul');
    cast.className = 'dc-cast';
    sum.className = 'summary';
    card.append(cast, sum);
    const draw = () => {
      if (typeof CARDS === 'undefined' || !CARDS || !state || !state.settings) return;
      const s = state.settings;
      const chars = Object.entries(CARDS.rankChoices).map(([rank, all]) => (all.length > 1 ? s.chars[rank] : all[0])).filter(c => c !== 'none');
      cast.innerHTML = chars.map(c => charHtml(c, { size: 'tile', attrs: `title="${esc(cName(c))}"`, extra: '' })).join('');
      sum.innerHTML = [
        `${t('cit.set.districtsToEnd')}: ${s.districtsToEnd}`, `${t('cit.set.startGold')}: ${s.startGold}`, `${t('cit.set.startCards')}: ${s.startCards}`,
        `${t('cit.set.group.uniques')}: ${s.uniqueCount}`, `${t('cit.set.turnSeconds')}: ${s.turnSeconds ? t('mono.seconds', { n: s.turnSeconds }) : '∞'}`,
      ].map(x => `<li>${esc(x)}</li>`).join('');
    };
    new MutationObserver(draw).observe(fields, { childList: true });
    draw();
  }

  // The panels beside the tables. What doesn't belong to the turn goes where it isn't in the way.
  function panels($, say) {
    // Tycoon: the 3D switch, ending turns by itself and giving up are in the settings menu
    const tools = document.querySelector('.panel.tools');
    if (tools) $('settingsMenu').append(tools);
    // Spy: the places, the points and the rounds before are three tabs of one card
    const right = document.querySelector('.sp-right');
    if (right) {
      const places = right.querySelector('.sp-places'), table = $('spyPlayers').closest('.card'), past = $('historyBox');
      const tabs = document.createElement('div');
      tabs.className = 'tabs sp-tabs';
      tabs.setAttribute('role', 'tablist');
      const show = i => { right.dataset.show = i; [...tabs.children].forEach((b, n) => { b.classList.toggle('active', n === i); b.setAttribute('aria-selected', n === i); }); };
      ['spy.locations', 'dc.points', 'spy.history'].forEach((key, i) => {
        const b = say(document.createElement('button'), key);
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.onclick = () => show(i);
        tabs.append(b);
      });
      const card = document.createElement('div');
      card.className = 'card sp-tabbed';
      places.before(card);
      card.append(tabs, places, table, past);
      for (const x of [places, table, past]) x.classList.replace('card', 'sp-panel');
      show(0);
    }
    // the results: who won on the left, what happened on the right
    const body = $('resultsBody'), [who, more] = ['res-list', 'res-more'].map(name => { const e = document.createElement('div'); e.className = name; Pages.add(e); return e; });
    new MutationObserver(() => {
      const list = body.querySelector(':scope > .results'); // there only when results.js has just filled the window
      const rest = [...body.children].filter(e => e !== list && !e.classList.contains('dc-pages'));
      if (!list || !rest.length) return;
      who.replaceChildren(list);
      more.replaceChildren(...rest);
      cities(list, more);
      body.replaceChildren(who, more);
    }).observe(body, { childList: true });
  }

  // Kingdoms: eight whole cities don't fit under each other. The list keeps a line for each player, and a
  // press on one shows that player's city and points beside it; the winner's at first.
  let chosen = null; // { game, at }: the line pressed last
  function cities(list, more) {
    const rows = [...list.children].filter(li => li.querySelector('.result-city'));
    if (!rows.length) return;
    const city = document.createElement('section');
    city.className = 'res-city';
    city.setAttribute('role', 'tabpanel');
    list.setAttribute('role', 'tablist');
    const show = at => {
      chosen = { game: state.gameId, at };
      rows.forEach((li, i) => { li.setAttribute('aria-selected', i === at); li.tabIndex = i === at ? 0 : -1; });
      city.replaceChildren(...[...rows[at].querySelector('.res-who').children].map(e => e.cloneNode(true)));
    };
    rows.forEach((li, i) => {
      li.setAttribute('role', 'tab');
      li.onclick = () => show(i);
      li.onkeydown = e => {
        const to = { Enter: i, ' ': i, ArrowDown: i + 1, ArrowUp: i - 1 }[e.key];
        if (to === undefined || !rows[to]) return;
        e.preventDefault();
        show(to);
        rows[to].focus();
      };
    });
    more.prepend(city);
    show(chosen?.game === state.gameId && rows[chosen.at] ? chosen.at : 0);
  }
  // On a phone a table doesn't fit in one screen, so its parts are tabs: at the bottom, or in the bar when
  // the phone lies on its side (discord.css). On a computer everything stays side by side.
  // game: what asks its player for something, then each tab's name, its parts, and what is news there.
  const TABS = {
    'on-mafia': ['#table .seat > button:not(:disabled), .pp-acts .primary', ['dc.table', '.table-wrap'], ['ui.yourRole', '.role-box, #clubPanel, #privateBox', '#privateLog li'], ['dc.notes', '.tabs-card', '.badge:not(.hidden)'], ['dc.host', '#hostPanel']],
    mono: ['#turnPanel.mine, #turnPanel .primary', ['dc.board', '.player-list, .board-area, .turn-panel'], ['mono.streets.title', '.side-more', '#buildBox:not(.hidden) button:not(:disabled), #dealsBox .deal-card'], ['dc.news', '.news']],
    spyfall: ['.sp-pick button, .sp-vote button, #nextBtn', ['dc.table', '.sp-left'], ['spy.locations', '.sp-tabbed']],
    cit: ['#actionPanel.mine', ['dc.table', '.char-track, .action-panel, .my-board'], ['dc.cities', '.opponents'], ['dc.notes', '.log-card']],
  };
  function tabs($, say) {
    const game = Object.keys(TABS).find(c => document.body.classList.contains(c));
    if (!game) return;
    const [asks, ...parts] = TABS[game], page = $('game'), nav = document.createElement('div');
    nav.className = 'dc-tabs';
    nav.setAttribute('role', 'tablist');
    const show = at => {
      page.dataset.at = at;
      [...nav.children].forEach((b, i) => { b.setAttribute('aria-selected', i === at); b.classList.toggle('active', i === at); if (i === at) b.classList.remove('new'); });
      dispatchEvent(new Event('resize')); // the game measures what it draws
    };
    parts.forEach(([key, what], i) => {
      const b = say(document.createElement('button'), key);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.onclick = () => show(i);
      nav.append(b);
      for (const el of page.querySelectorAll(what)) el.dataset.of = i;
    });
    document.querySelector('.topbar .dc-title').after(nav);
    show(0);
    // your turn: back to the table, unless you're writing. News on another tab: a dot on it
    let asked = false, due = false;
    const had = parts.map(() => 0);
    const look = () => {
      due = false;
      parts.forEach(([, , news], i) => {
        const n = news ? page.querySelectorAll(news).length : 0;
        const dot = nav.children[i].classList;
        if (n > had[i] && page.dataset.at !== String(i)) dot.add('new');
        else if (!n && dot.contains('new')) dot.remove('new'); // (removing nothing would count as a change, too)
        had[i] = n;
      });
      const now = !!page.querySelector(asks);
      if (now && !asked && page.dataset.at !== '0') { if (document.activeElement?.matches('input, textarea')) nav.firstChild.classList.add('new'); else show(0); }
      asked = now;
    };
    new MutationObserver(() => { if (!due) { due = true; setTimeout(look); } }).observe(page, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'disabled'] });
    new MutationObserver(() => { if (document.body.dataset.phase === 'lobby') show(0); }).observe(document.body, { attributes: true, attributeFilter: ['data-phase'] });
  }

  // The words that differ in Discord, put into the site's dictionary as soon as it is there and
  // before the page's own scripts read it. No voice of ours in Discord: the talk button is for reactions.
  function words() {
    Object.assign(DICT.en, { 'dc.games': '← All games', 'dc.invite': 'Invite friends', 'dc.another': 'Another game', 'dc.kept': 'House rules from last time', 'dc.rules': 'House rules', 'dc.rules.open': 'All house rules', 'dc.points': 'Points', 'dc.table': 'Table', 'dc.board': 'Board', 'dc.cities': 'Cities', 'dc.notes': 'Log', 'dc.news': 'News', 'dc.host': 'Host', 'dc.pageBack': 'Previous page', 'dc.pageNext': 'Next page', 'ui.lobbyCount': '{count}/{max}', 'sum.voiceOff': '', 'sum.voiceOn': '', 'talk.button': 'React', 'talk.title': 'Reactions', 'bots.note': "Games with bots don't count for your stats.", 'club.sum.noVoice': 'Talk in your voice channel, the site keeps the turns' });
    Object.assign(DICT.ru, { 'dc.games': '← Все игры', 'dc.invite': 'Позвать друзей', 'dc.another': 'Другая игра', 'dc.kept': 'Правила как в прошлый раз', 'dc.rules': 'Правила стола', 'dc.rules.open': 'Все правила стола', 'dc.points': 'Очки', 'dc.table': 'Стол', 'dc.board': 'Поле', 'dc.cities': 'Города', 'dc.notes': 'Записи', 'dc.news': 'Новости', 'dc.host': 'Ведущий', 'dc.pageBack': 'Предыдущая страница', 'dc.pageNext': 'Следующая страница', 'ui.lobbyCount': '{count}/{max}', 'sum.voiceOff': '', 'sum.voiceOn': '', 'talk.button': 'Реакции', 'talk.title': 'Реакции', 'bots.note': 'Игры с ботами не идут в вашу статистику.', 'club.sum.noVoice': 'Говорите в своём голосовом канале, а очередь ведёт сайт' });
  }

  // ---------- the page Discord opens ----------
  function shell(clientId) {
    // a link to "/" inside the frame opens this page once more: the outer one takes over
    if (outer) return void outer.pick();
    const params = new URLSearchParams(location.search);
    const instance = params.get('instance_id');
    if (!instance || !params.get('frame_id')) {
      if (location.pathname.startsWith('/discord')) return void location.replace('/'); // on our own site
    }

    const AUTH_KEY = 'mafia.auth'; // the site's login, as in common.js
    const TEXT = {
      en: {
        ready: 'Connecting to Discord…', code: 'Waiting for Discord to confirm your name…', login: 'Signing you in…', styles: 'Setting the table…', game: name => `Opening ${name}…`,
        slow: 'This is taking longer than it should.', slowCode: 'Is Discord asking for your permission? Press “Authorize” in its window.',
        mafia: 'Mafia', spy: 'Find the spy', mono: 'Tycoon', cit: 'Kingdoms', seats: n => `${n} players`,
        invite: 'Invite friends', title: 'Pick a game', lead: 'Everyone who opens this Activity sits down at the same table.',
        inviteShort: 'Invite', here: n => (n === 1 ? 'One person here' : `${n} people here`), terms: 'Terms', privacy: 'Privacy', report: 'Report a problem',
        leave: 'Leave the table', alone: ({ game }) => `Your ${game} game with the bots ends when you pick another one.`,
        askSwitch: ({ game, next }) => `Leave ${game} and set the table for ${next}?`, askLeave: ({ game }) => `Give up your seat in ${game}?`, yes: 'Yes, leave', no: 'Keep playing',
        playing: ({ game, names }) => (names ? `${names}: at the ${game} table` : `The ${game} table is set`), join: 'Join', back: 'Back to the game', busy: 'You can change the game when this one is over.',
        retry: 'Try again', outside: 'Open Houseruled from Discord to play here.',
        denied: 'Houseruled needs your Discord name and picture to give you a seat. Try again, and it leaves your status alone.',
        choosing: 'Choosing a game', waiting: 'Waiting for players', between: 'Between games', table: n => `${n} at the table`, bots: 'With bots',
        night: ({ game, n }) => `${game}: night ${n}`, day: ({ game, n }) => `${game}: day ${n}`, round: ({ game, n }) => `${game}: round ${n}`, lap: ({ game, n }) => `${game}: round ${n}`,
        signin: "Discord didn't confirm who you are. Try again.", down: "Discord isn't answering right now. Try again in a moment.", server: "Houseruled can't be reached. Try again in a moment.",
        many: 'Too many tries. Wait a minute.', noInvite: "Discord couldn't open the invite here. Friends can join from the channel.",
        deleted: 'Your account is deleted. You can close Houseruled now, or start again with a new account.', afresh: 'Start again', out: 'You have been signed out.',
      },
      ru: {
        ready: 'Соединяемся с Discord…', code: 'Ждём, пока Discord подтвердит ваше имя…', login: 'Входим…', styles: 'Накрываем на стол…', game: name => `Открываем игру «${name}»…`,
        slow: 'Что-то слишком долго.', slowCode: 'Discord просит разрешения? Нажмите «Авторизовать» в его окне.',
        mafia: 'Мафия', spy: 'Шпион', mono: 'Магнат', cit: 'Королевства', seats: n => `${n} игроков`,
        invite: 'Позвать друзей', title: 'Выберите игру', lead: 'Все, кто откроет эту активность, сядут за один стол.',
        inviteShort: 'Позвать', here: n => `Здесь: ${n}`, terms: 'Условия', privacy: 'Конфиденциальность', report: 'Сообщить о проблеме',
        leave: 'Выйти из-за стола', alone: ({ game }) => `Игра с ботами («${game}») закончится, когда вы выберете другую.`,
        askSwitch: ({ game, next }) => `Выйти из игры «${game}» и накрыть стол «${next}»?`, askLeave: ({ game }) => `Отдать своё место в игре «${game}»?`, yes: 'Да, выйти', no: 'Играть дальше',
        playing: ({ game, names }) => (names ? `${names}: за столом «${game}»` : `Стол «${game}» накрыт`), join: 'Присоединиться', back: 'Вернуться в игру', busy: 'Сменить игру можно, когда закончится эта.',
        retry: 'Попробовать снова', outside: 'Чтобы играть здесь, откройте Houseruled в Discord.',
        denied: 'Houseruled нужны ваше имя и картинка в Discord, чтобы посадить вас за стол. Попробуйте снова: статус мы не тронем.',
        choosing: 'Выбирает игру', waiting: 'Ждём игроков', between: 'Между играми', table: n => `${n} за столом`, bots: 'С ботами',
        night: ({ game, n }) => `${game}: ночь ${n}`, day: ({ game, n }) => `${game}: день ${n}`, round: ({ game, n }) => `${game}: раунд ${n}`, lap: ({ game, n }) => `${game}: круг ${n}`,
        signin: 'Discord не подтвердил, кто вы. Попробуйте снова.', down: 'Discord сейчас не отвечает. Попробуйте чуть позже.', server: 'Houseruled не отвечает. Попробуйте чуть позже.',
        many: 'Слишком много попыток. Подождите минуту.', noInvite: 'Discord не смог открыть приглашение. Друзья могут зайти из канала.',
        deleted: 'Ваш аккаунт удалён. Можно закрыть Houseruled или начать заново с новым аккаунтом.', afresh: 'Начать заново', out: 'Вы вышли из аккаунта.',
      },
    };
    // the language can change inside the game's page: read it again each time
    const language = () => { try { const l = localStorage.getItem('mafia.lang'); if (TEXT[l]) return l; } catch {} return document.documentElement.lang; };
    const text = (key, p) => { const v = TEXT[language()][key]; return typeof v === 'function' ? v(p) : v; };
    // how many play, its pictures, its floor (as in site/games.js)
    const GAMES = [['mafia', '4–12', 'mafia', '#5f5cf0'], ['spy', '3–12', 'spy', '#f79ec5'], ['mono', '2–8', 'tycoon', '#f7c43a'], ['cit', '3–8', 'kingdoms', '#6fc9f7']];
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const $ = id => document.getElementById(id);
    const LOGO = $('splash').querySelector('.wordmark').outerHTML;

    let sdk = null;
    let token = null;
    let room = null; // the Activity's room as last heard
    let seat = null; // the code of the room in the frame
    let chosen = false; // the player went to the choice of games themselves: don't pull them out of it
    let working = false;

    function toast(msg) {
      const el = $('toast');
      el.textContent = msg;
      el.hidden = false;
      clearTimeout(toast.timer);
      toast.timer = setTimeout(() => { el.hidden = true; }, 4000);
    }

    // ---------- the first screen: what is going on, and a way out when it takes too long ----------
    const root = document.documentElement;
    const DONE = { ready: 25, code: 45, login: 65, styles: 80, game: 90 }; // how full the bar is, in %
    let stage = 'script', retry = null;
    function splash(msg, { done = 0, slow = '', button = text('retry') } = {}) {
      $('step').textContent = msg;
      $('bar').hidden = !done;
      $('bar').style.setProperty('--done', done);
      $('why').textContent = slow;
      $('reload').textContent = button;
      $('reload').hidden = !button;
      $('splash').hidden = false;
    }
    function step(name, game) {
      stage = name;
      retry = null; // starts over with a fresh page
      splash(name === 'game' ? text('game', text(game)) : text(name), { done: DONE[name], slow: text(name === 'code' ? 'slowCode' : 'slow') });
      root.removeAttribute('data-slow');
      clearTimeout(step.timer);
      step.timer = setTimeout(() => root.setAttribute('data-slow', ''), 8000);
    }
    function say(msg, again, button = '') {
      clearTimeout(step.timer);
      retry = again;
      splash(msg, { button: button && text(button) });
      root.setAttribute('data-slow', '');
    }
    function ready() {
      clearTimeout(step.timer);
      $('splash').hidden = true;
      $('splash').style.cssText = '';
    }
    // Otherwise the link opens this page afresh, without a referrer: Discord's SDK sends its messages to
    // the address in document.referrer, and after location.reload() that is our own instead of Discord's.
    $('reload').onclick = e => { if (retry) { e.preventDefault(); retry(); } };

    // ---------- how long the start takes: times only, for our own log ----------
    root.setAttribute('data-on', '');
    const marks = {};
    const mark = name => { marks[name] ??= Math.round(performance.now()); };
    function report(end) {
      if (end === report.last || report.last === 'seat') return; // the choice of games, then the first game
      report.last = end;
      const [nav] = performance.getEntriesByType('navigation');
      if (nav) { marks.byte = Math.round(nav.responseStart); marks.html = Math.round(nav.responseEnd); }
      fetch('/api/discord/timing', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ end, marks, device: params.get('platform') }) }).catch(() => {});
    }
    mark('script');
    requestAnimationFrame(() => mark('shown')); // a browser draws nothing in a frame that isn't on screen
    addEventListener('pagehide', () => { if (!report.last) { mark('gone'); report(stage); } }); // closed while waiting

    // everything else is asked for once the page counts as loaded, so that nothing holds that up
    const later = as => [...document.querySelectorAll(`link[data-as="${as}"]`)];
    const loaded = new Promise(done => { if (document.readyState === 'complete') done(); else addEventListener('load', done); }).then(() => mark('load'));
    const styled = loaded.then(() => Promise.race([
      Promise.all(later('stylesheet').map(l => new Promise(done => { l.onload = l.onerror = done; l.rel = 'stylesheet'; }))),
      new Promise(done => setTimeout(done, 10000)),
    ])).then(() => mark('styles'));

    // ---------- talking to our server ----------
    class Refused extends Error {}
    async function call(path, body) {
      let data;
      try {
        const res = await fetch(`/api/discord/${path}`, {
          method: body ? 'POST' : 'GET',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: body && JSON.stringify(body),
        });
        data = await res.json();
      } catch { throw new Refused('server'); }
      if (!data.ok) throw new Refused({ 'err.discordLogin': 'signin', 'err.loginRequired': 'signin', 'err.discordDown': 'down', 'err.slowDown': 'many', 'err.tableBusy': 'busy' }[data.error?.key] || 'server');
      return data;
    }

    // ---------- the sign-in: Discord asks once, then remembers ----------
    const within = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Refused('down')), ms))]);
    const sdkFile = loaded.then(() => import(later('sdk')[0].href));
    sdkFile.then(() => { mark('sdk'); for (const l of later('prefetch')) l.rel = 'prefetch'; }, () => {});
    async function signIn() {
      step('ready');
      try {
        if (!sdk) {
          let file;
          try { file = await sdkFile; } catch { throw new Refused('server'); }
          sdk = new file.DiscordSDK(clientId, { disableConsoleLogOverride: true });
          sdk.isUp = sdk.ready();
        }
        await within(sdk.isUp, 30000);
        mark('ready');
        step('code');
        const { code, withStatus } = await authorize();
        mark('code');
        step('login');
        try { token = localStorage.getItem(AUTH_KEY); } catch {}
        const before = token;
        const me = await call('login', { code, instance });
        token = me.token;
        mark('login');
        try {
          localStorage.setItem(AUTH_KEY, token);
          // the same account keeps its login; anyone else must not get the seats the games' pages remember
          if (token !== before) for (const game of ['mafia', 'spy', 'mono', 'cit']) localStorage.removeItem(`${game}.session`);
        } catch {}
        // some of Discord's own windows (inviting) and the status want this; the game works without it
        sdk.commands.authenticate({ access_token: me.accessToken }).catch(() => {}).then(() => { status.on = withStatus; tellStatus(); });
        room = me.room;
        if (room && room.join && !room.wait) enter();
        else {
          step('styles');
          await styled;
          picker();
          if (room && room.wait) look().catch(() => {});
        }
        if (!watchPeople.on) { watchPeople.on = true; watchPeople(); watchLayout(); }
        clearInterval(signIn.timer);
        signIn.timer = setInterval(() => { if (!document.hidden) look().then(tellStatus).catch(e => { if (e.message === 'signin') signedOut('out', 'retry'); }); }, 4000);
      } catch (e) {
        const reason = e instanceof Refused ? e.message : 'server';
        report(`${stage}${reason}`);
        say(text(reason), sdk ? signIn : null, 'retry');
      }
    }

    // Discord asks the player for both at once: their name, and to set a status on their profile. It may
    // refuse our app the status, and the player may not want it. Neither keeps anyone from playing:
    // then we ask for the name alone, and Discord shows its own plain status.
    const NAME = ['identify'], STATUS = 'rpc.activities.write', STATUS_KEY = 'mafia.discordStatus';
    // 'no': the player said no, so never again. 'asking': a visit that ended before there was an answer
    let wish = null;
    try { wish = localStorage.getItem(STATUS_KEY); } catch {}
    function wishIs(v) { wish = v; try { if (v) localStorage.setItem(STATUS_KEY, v); else localStorage.removeItem(STATUS_KEY); } catch {} }
    async function authorize() {
      const ask = async scope => (await sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope })).code;
      if (!wish) {
        wishIs('asking');
        try {
          const code = await ask([...NAME, STATUS]);
          wishIs(null);
          return { code, withStatus: true };
        } catch (e) {
          if (/denied/i.test(e?.message)) { wishIs('no'); throw new Refused('denied'); }
          logStatus('refused', e?.code);
        }
      }
      if (wish === 'asking') wishIs(null);
      try { return { code: await ask(NAME), withStatus: false }; } catch { throw new Refused('denied'); }
    }

    // ---------- the status on the player's Discord profile ----------
    // Anyone can read it, players at the table too. So it is made only from what the whole table sees,
    // and is the same for everyone there: never a role, who is out, whose turn it is, a place or a
    // name. Nor the room's code: whoever has it can come in through the website.
    // The pictures are uploaded in Discord's portal (Rich Presence, Art Assets) under these names.
    const status = { on: false, last: 'null', at: 0, timer: 0 };
    const STATUS_GAP = 15000; // ms between two statuses, or Discord may drop some
    function statusNow() {
      if (!token) return null;
      const icon = { small_image: 'houseruled', small_text: 'Houseruled' };
      if (!room || seat !== room.code || (chosen && phase() === 'home')) return { type: 0, details: text('choosing'), assets: { large_image: 'houseruled', large_text: 'Houseruled' } };
      const { game, phase: now, round: n, seats, taken, max, startedAt } = room, [, players, picture] = GAMES.find(g => g[0] === game);
      const base = { type: 0, details: text(game), assets: { large_image: picture, large_text: text('seats', players), ...icon } };
      if (now === 'lobby' || now === 'ended') return { ...base, state: text(now === 'lobby' ? 'waiting' : 'between'), ...(taken && max ? { party: { size: [taken, max] } } : {}) };
      const unit = game !== 'mafia' ? (game === 'mono' ? 'lap' : 'round') : now === 'night' ? 'night' : 'day';
      return {
        ...base, ...(n ? { details: text(unit, { game: text(game), n }) } : {}),
        state: seats < 2 && taken > seats ? text('bots') : text('table', seats),
        ...(startedAt ? { timestamps: { start: startedAt } } : {}),
      };
    }
    function tellStatus() {
      if (!status.on || status.timer) return;
      const activity = statusNow(), next = JSON.stringify(activity);
      if (next === status.last) return;
      const wait = status.at + STATUS_GAP - Date.now();
      if (wait > 0) { status.timer = setTimeout(() => { status.timer = 0; tellStatus(); }, wait); return; }
      status.at = Date.now();
      status.last = next;
      sdk.commands.setActivity({ activity }).then(() => logStatus('on'), e => logStatus('failed', e?.code));
    }
    // once a visit, for our own log: only a real visit shows whether Discord takes it
    function logStatus(word, code) {
      if (logStatus.last === word) return;
      logStatus.last = word;
      fetch('/api/discord/timing', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: word, code, device: params.get('platform') }) }).catch(() => {});
    }

    // the account is gone, or its login is. Not signing in again by itself: for a deleted player that
    // would make a new account at once
    function signedOut(why, button) {
      if (!token) return;
      token = room = seat = null;
      tellStatus();
      clearInterval(signIn.timer);
      $('game').replaceChildren();
      $('shell').replaceChildren();
      say(text(why), signIn, button);
    }

    // ---------- the shared room ----------
    // the group's room now; follow it, unless the player is in the middle of a game or choosing
    const roomNow = async () => (await call(`room?instance=${encodeURIComponent(instance)}`)).room;
    async function look() {
      if (working) return;
      const before = JSON.stringify(room);
      const next = await roomNow();
      if (working || !token) return;
      room = next;
      const moved = room && room.code !== seat;
      if (moved && !chosen && !midGame() && room.join) {
        if (!room.wait) return enter();
        setTimeout(() => look().catch(() => {}), 700);
      }
      if (JSON.stringify(room) !== before && $('game').hidden) picker();
    }
    const phase = () => { try { return $('game').firstChild?.contentDocument?.body?.dataset.phase || 'home'; } catch { return 'home'; } };
    const midGame = () => !!seat && !['home', 'lobby', 'ended'].includes(phase());

    function enter() {
      chosen = false;
      seat = room.code;
      mark('game');
      const frame = document.createElement('iframe');
      frame.title = text(room.game);
      frame.allow = 'autoplay; clipboard-write; fullscreen';
      frame.src = `${room.path}?room=${room.code}&join=1`;
      $('game').replaceChildren(frame);
      showGame();
      fit();
      step('game', room.game); // over the frame, until its page has a seat, in the colour of its table
      const [,,, floor] = GAMES.find(g => g[0] === room.game);
      $('splash').style.background = document.body.style.background = floor;
      $('splash').style.color = room.game === 'mafia' ? '#fff' : '';
    }
    // Discord's box is about 1140 by 640 on a laptop and 1500 by 840 on a monitor, always wide. The
    // games' pages are made for a window of 1320 by 740, so they are drawn that large and scaled to
    // the box: the same picture on every computer. In a small box that would be too small to read, so
    // there they are laid out as on a phone held sideways. A phone gets the page as it is.
    const DESK = { w: 1320, h: 740 }, SMALL = { w: 711, h: 400 }, onPhone = params.get('platform') === 'mobile';
    function fit() {
      const box = $('game'), frame = box.firstChild;
      if (!frame || box.hidden) return;
      const { clientWidth: w, clientHeight: h } = box;
      const page = frame.contentDocument?.body;
      if (page && page.classList.contains('dc-glance') !== glance) {
        page.classList.toggle('dc-glance', glance);
        frame.contentWindow.Streamer?.redraw(); // without the player's cards and role there
      }
      const scale = page => Math.min(2, w / page.w, h / page.h), whole = scale(DESK);
      const k = glance ? whole : onPhone ? 1 : whole < .7 ? scale(SMALL) : whole;
      frame.style.cssText = k === 1 ? '' : `width:${w / k}px;height:${h / k}px;transform:scale(${k});transform-origin:0 0`;
    }
    window.addEventListener('resize', fit);
    // While someone reads another channel, Discord shows the Activity in a little window that takes no
    // presses, or as one tile of many. Then a game shows only its table and whose turn it is.
    let glance = false;
    function watchLayout() {
      const heard = d => { glance = d.layout_mode === 1 || d.layout_mode === 2; document.body.classList.toggle('dc-glance', glance); fit(); };
      sdk.subscribe('ACTIVITY_LAYOUT_MODE_UPDATE', heard).catch(() => {});
    }
    function showGame() { $('game').hidden = false; $('shell').hidden = true; }
    function hideGame() { $('game').hidden = true; $('shell').hidden = false; document.body.style.background = ''; }

    async function choose(game) {
      if (working) return;
      working = true;
      for (const b of document.querySelectorAll('.dc-game')) b.disabled = true;
      try {
        // what we know can be from before the game began: nobody gives up a seat for that
        if (alone()) { room = await roomNow(); if (alone()) await leaveSeat(); }
        room = (await call('room', { instance, game, was: room && room.code })).room;
        if (room) enter();
      } catch (e) {
        toast(text(e instanceof Refused ? e.message : 'server'));
        picker();
      } finally { working = false; }
    }

    // in the middle of a game with nobody but bots: free to drop it for another one. Someone whose
    // connection dropped still has a seat, and comes back to it
    const seated = () => !!room && seat === room.code && phase() !== 'home';
    const alone = () => seated() && midGame() && room.seats < 2;
    // the game's own page gives the seat up; it then asks for this choice of games by itself
    async function leaveSeat() {
      await $('game').firstChild.contentWindow.send('leave');
      $('game').replaceChildren();
      seat = null;
    }
    function ask(question, yes) {
      const box = document.createElement('div');
      box.className = 'dc-ask';
      box.innerHTML = `<div class="card" role="alertdialog" aria-modal="true"><p>${esc(question)}</p><div class="row"><button type="button" data-no>${esc(text('no'))}</button><button type="button" class="primary" data-yes>${esc(text('yes'))}</button></div></div>`;
      const close = () => { box.remove(); removeEventListener('keydown', key); };
      const key = e => { if (e.key === 'Escape') close(); };
      addEventListener('keydown', key);
      box.onclick = e => { const go = e.target.closest('[data-yes]'); if (go || e.target === box || e.target.closest('[data-no]')) close(); if (go) yes(); };
      document.body.append(box);
      box.querySelector('[data-no]').focus();
    }

    // ---------- who is in the Activity, as Discord tells ----------
    let people = [];
    async function watchPeople() {
      const heard = d => { people = d.participants || []; paintPeople(); };
      try {
        await sdk.subscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', heard);
        heard(await sdk.commands.getActivityInstanceConnectedParticipants());
      } catch {} // the choice of games works without it
    }
    function paintPeople() {
      const list = $('here');
      if (!list) return;
      const name = p => p.nickname || p.global_name || p.username || '?';
      list.title = people.map(name).join(', ');
      list.setAttribute('aria-label', people.length ? text('here', people.length) : '');
      list.innerHTML = people.slice(0, 6).map(p => `<li>${esc([...name(p)].slice(0, 2).join('').toUpperCase())}</li>`).join('') + (people.length > 6 ? `<li>+${people.length - 6}</li>` : '');
      people.slice(0, 6).forEach((p, i) => {
        if (!/^\d+$/.test(p.id) || !/^\w+$/.test(p.avatar || '')) return;
        const img = new Image();
        img.alt = '';
        img.onload = () => list.children[i]?.replaceChildren(img);
        img.src = `https://cdn.discordapp.com/avatars/${p.id}/${p.avatar}.png?size=64`; // Discord lets an Activity load these
      });
    }

    const SITE = 'https://houseruled.com', MAIL = 'hello@houseruled.com';
    function picker() {
      hideGame();
      ready();
      mark('picker');
      requestAnimationFrame(() => report('picker')); // when it's on screen
      const live = room && (room.phase !== 'ended' || room.players.length);
      const mine = live && seated(), solo = live && alone();
      const busy = live && !solo && !['lobby', 'ended'].includes(room.phase) && room.players.length > 0;
      const names = live ? room.players.slice(0, 4).join(', ') + (room.players.length > 4 ? ` +${room.players.length - 4}` : '') : '';
      const now = live ? `<div class="card dc-now"><p>${esc(text('playing', { game: text(room.game), names }))}${busy || solo ? `<small>${esc(text(busy ? 'busy' : 'alone', { game: text(room.game) }))}</small>` : ''}</p>
        ${mine && busy ? `<button id="leaveNow" type="button">${esc(text('leave'))}</button>` : ''}<button id="joinNow" class="primary" type="button">${esc(text(mine ? 'back' : 'join'))}</button></div>` : '';
      // each mat is a picture with the game's name on it, drawn from the home page's 3D
      const l = language();
      const picture = id => `<picture><source media="(min-width: 900px) and (min-height: 520px)" srcset="${`/ds/stills/pick-big-${id}-${l}.webp`}"><img src="${`/ds/stills/pick-far-${id}-${l}.webp`}" alt=""></picture>`;
      $('shell').innerHTML = `<div class="dc-top">${LOGO}<ul id="here" class="dc-here"></ul><button id="inviteNow" type="button" aria-label="${esc(text('invite'))}"><span class="long">${esc(text('invite'))}</span><span class="short">${esc(text('inviteShort'))}</span></button></div>
        ${now || `<div class="dc-head"><h1>${esc(text('title'))}</h1><p class="lead">${esc(text('lead'))}</p></div>`}
        <div class="dc-room"><div class="dc-mats">${GAMES.map(([id, players, img]) => `<button class="dc-game" type="button" data-game="${id}" aria-label="${esc(`${text(id)}, ${text('seats', players)}`)}"${busy ? ' disabled' : ''}>${picture(img)}</button>`).join('')}</div></div>
        <div class="dc-foot"><a href="${SITE}/terms/">${esc(text('terms'))}</a><a href="${SITE}/privacy/">${esc(text('privacy'))}</a><a href="mailto:${MAIL}">${esc(text('report'))}: ${MAIL}</a></div>`;
      paintPeople();
      $('inviteNow').onclick = () => window.houseruled.invite();
      for (const a of document.querySelectorAll('.dc-foot a')) a.onclick = e => { e.preventDefault(); window.houseruled.open(a.href); };
      if (live) $('joinNow').onclick = () => { if (mine) { chosen = false; showGame(); ready(); fit(); } else enter(); };
      if (mine && busy) $('leaveNow').onclick = () => ask(text('askLeave', { game: text(room.game) }), async () => { await leaveSeat(); await look().catch(() => {}); picker(); });
      for (const b of document.querySelectorAll('.dc-game')) {
        b.onclick = () => {
          const game = b.dataset.game;
          if (mine && game === room.game && room.phase !== 'ended') return $('joinNow').click(); // the table that is set
          if (solo) return ask(text('askSwitch', { game: text(room.game), next: text(game) }), () => choose(game));
          choose(game);
        };
      }
    }

    // ---------- what the game's page asks for ----------
    window.houseruled = {
      text,
      async pick() {
        if (!token) return;
        chosen = true;
        // which games can be picked depends on the table as it is now, not as it was some seconds ago
        await Promise.race([look().catch(() => {}), new Promise(done => setTimeout(done, 1500))]);
        if (chosen && token) picker();
      },
      seated() { chosen = false; showGame(); ready(); fit(); mark('seat'); requestAnimationFrame(() => report('seat')); },
      // what the game's page stands on, for the edges a phone keeps free
      floor(colour) { $('game').style.background = document.body.style.background = colour; },
      kept: () => !!room?.kept, // this table began with the channel's house rules
      shaped: () => fit(), // a game's page has come up: it learns how it is shown
      deleted: () => signedOut('deleted', 'afresh'),
      async invite() {
        try { await sdk.commands.openInviteDialog(); } catch {
          // no invites here (a direct message, or no right to invite): share a link instead
          try { await sdk.commands.shareLink({ message: room ? text(room.game) : 'Houseruled' }); } catch { toast(text('noInvite')); }
        }
      },
      open: url => { sdk.commands.openExternalLink({ url }).catch(() => {}); },
    };

    if (!instance || !params.get('frame_id')) return say(text('outside'));
    signIn();
  }
})();
