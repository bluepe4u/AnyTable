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
    document.addEventListener('DOMContentLoaded', () => {
      furnish();
      // out of the room (left, removed, or it couldn't be joined): back to the choice of games,
      // not to the page's own welcome screen
      const floor = () => { const c = getComputedStyle(document.body).getPropertyValue('--floor').trim(); if (c && document.body.dataset.phase !== 'home') outer.floor(c); };
      let last = document.body.dataset.phase || 'home';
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
    const another = say(document.createElement('button'), 'dc.another'), foot = $('resultsFoot');
    another.type = 'button';
    another.dataset.games = '';
    // the page fills the foot again and again
    new MutationObserver(() => { if (another.parentNode !== foot) foot.prepend(another); }).observe(foot, { childList: true });
  }
  // The words that differ in Discord, put into the site's dictionary as soon as it is there and
  // before the page's own scripts read it. No voice of ours in Discord: the talk button is for reactions.
  function words() {
    Object.assign(DICT.en, { 'dc.games': '← All games', 'dc.invite': 'Invite friends', 'dc.another': 'Another game', 'talk.button': 'React', 'talk.title': 'Reactions', 'bots.note': "Games with bots don't count for your stats." });
    Object.assign(DICT.ru, { 'dc.games': '← Все игры', 'dc.invite': 'Позвать друзей', 'dc.another': 'Другая игра', 'talk.button': 'Реакции', 'talk.title': 'Реакции', 'bots.note': 'Игры с ботами не идут в вашу статистику.' });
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
        connecting: 'Finding your table…', invite: 'Invite friends', title: 'Pick a game', lead: 'Everyone who opens this Activity sits down at the same table.',
        inviteShort: 'Invite', here: n => (n === 1 ? 'One person here' : `${n} people here`), report: 'Report a problem',
        leave: 'Leave the table', alone: ({ game }) => `Your ${game} game with the bots ends when you pick another one.`,
        askSwitch: ({ game, next }) => `Leave ${game} and set the table for ${next}?`, askLeave: ({ game }) => `Give up your seat in ${game}?`, yes: 'Yes, leave', no: 'Keep playing',
        playing: ({ game, names }) => (names ? `${names}: at the ${game} table` : `The ${game} table is set`), join: 'Join', back: 'Back to the game', busy: 'You can change the game when this one is over.',
        retry: 'Try again', outside: 'Open Houseruled from Discord to play here.',
        denied: 'Houseruled needs your Discord name to give you a seat. Nothing else is read, and there is no form to fill in.',
        login: "Discord didn't confirm who you are. Try again.", down: "Discord isn't answering right now. Try again in a moment.", server: "Houseruled can't be reached. Try again in a moment.",
        slow: 'Too many tries. Wait a minute.', noInvite: "Discord couldn't open the invite here. Friends can join from the channel.",
      },
      ru: {
        connecting: 'Ищем ваш стол…', invite: 'Позвать друзей', title: 'Выберите игру', lead: 'Все, кто откроет эту активность, сядут за один стол.',
        inviteShort: 'Позвать', here: n => `Здесь: ${n}`, report: 'Сообщить о проблеме',
        leave: 'Выйти из-за стола', alone: ({ game }) => `Игра с ботами («${game}») закончится, когда вы выберете другую.`,
        askSwitch: ({ game, next }) => `Выйти из игры «${game}» и накрыть стол «${next}»?`, askLeave: ({ game }) => `Отдать своё место в игре «${game}»?`, yes: 'Да, выйти', no: 'Играть дальше',
        playing: ({ game, names }) => (names ? `${names}: за столом «${game}»` : `Стол «${game}» накрыт`), join: 'Присоединиться', back: 'Вернуться в игру', busy: 'Сменить игру можно, когда закончится эта.',
        retry: 'Попробовать снова', outside: 'Чтобы играть здесь, откройте Houseruled в Discord.',
        denied: 'Houseruled нужно ваше имя в Discord, чтобы посадить вас за стол. Больше ничего мы не читаем, и форм заполнять не придётся.',
        login: 'Discord не подтвердил, кто вы. Попробуйте снова.', down: 'Discord сейчас не отвечает. Попробуйте чуть позже.', server: 'Houseruled не отвечает. Попробуйте чуть позже.',
        slow: 'Слишком много попыток. Подождите минуту.', noInvite: 'Discord не смог открыть приглашение. Друзья могут зайти из канала.',
      },
    };
    // the language can change inside the game's page: read it again each time
    const language = () => { try { const l = localStorage.getItem('mafia.lang'); if (TEXT[l]) return l; } catch {} return lang; };
    const text = (key, p) => { const v = TEXT[language()][key]; return typeof v === 'function' ? v(p) : v; };
    // our name for it, its translation, how many play, its pictures, its floor (as in site/games.js)
    const GAMES = [['mafia', 'site.mafia', '4–12', 'mafia', '#5f5cf0'], ['spy', 'site.spyfall', '3–12', 'spy', '#f79ec5'], ['mono', 'site.monopoly', '2–8', 'tycoon', '#f7c43a'], ['cit', 'site.citadels', '3–8', 'kingdoms', '#6fc9f7']];
    const gameName = game => t(GAMES.find(g => g[0] === game)[1]);
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const $ = id => document.getElementById(id);
    const LOGO = '<svg class="wordmark" viewBox="-3 20 681 108" role="img" aria-label="Houseruled"><use class="line" href="/logo.svg#line"/><use href="/logo.svg#name"/></svg>';

    let sdk = null;
    let token = null;
    let room = null; // the Activity's room as last heard
    let seat = null; // the code of the room in the frame
    let chosen = false; // the player went to the choice of games themselves: don't pull them out of it
    let working = false;

    function toast(msg) {
      const el = $('toast');
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(toast.timer);
      toast.timer = setTimeout(() => el.classList.add('hidden'), 4000);
    }
    function say(msg, again) {
      if (msg !== text('connecting')) hideGame();
      $('shell').innerHTML = `<div>${LOGO}<p class="lead">${esc(msg)}</p>${again ? `<button id="again" class="primary" type="button">${esc(text('retry'))}</button>` : ''}</div>`;
      if (again) $('again').onclick = again;
    }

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
      if (!data.ok) throw new Refused({ 'err.discordLogin': 'login', 'err.loginRequired': 'login', 'err.discordDown': 'down', 'err.slowDown': 'slow', 'err.tableBusy': 'busy' }[data.error?.key] || 'server');
      return data;
    }

    // ---------- the sign-in: Discord asks once, then remembers ----------
    const within = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Refused('down')), ms))]);
    async function signIn() {
      say(text('connecting'));
      try {
        if (!sdk) {
          const { DiscordSDK } = await import('/discord-sdk.js');
          sdk = new DiscordSDK(clientId, { disableConsoleLogOverride: true });
          sdk.isUp = sdk.ready();
        }
        await within(sdk.isUp, 20000);
        let code;
        try {
          ({ code } = await sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope: ['identify'] }));
        } catch { throw new Refused('denied'); }
        try { token = localStorage.getItem(AUTH_KEY); } catch {}
        const before = token;
        const me = await call('login', { code });
        token = me.token;
        try {
          localStorage.setItem(AUTH_KEY, token);
          // the same account keeps its login; anyone else must not get the seats the games' pages remember
          if (token !== before) for (const game of ['mafia', 'spy', 'mono', 'cit']) localStorage.removeItem(`${game}.session`);
        } catch {}
        // some of Discord's own windows (inviting) want this; the game works without it
        sdk.commands.authenticate({ access_token: me.accessToken }).catch(() => {});
        await look(true);
        if (!watchPeople.on) { watchPeople.on = true; watchPeople(); watchLayout(); }
        clearInterval(signIn.timer);
        signIn.timer = setInterval(() => { if (!document.hidden) look().catch(() => {}); }, 4000);
      } catch (e) {
        say(text(e instanceof Refused ? e.message : 'server'), signIn);
      }
    }

    // ---------- the shared room ----------
    // the group's room now; follow it, unless the player is in the middle of a game or choosing
    async function look(first = false) {
      if (working) return;
      const before = JSON.stringify(room);
      const next = (await call(`room?instance=${encodeURIComponent(instance)}`)).room;
      if (working) return;
      room = next;
      const moved = room && room.code !== seat;
      if (moved && !chosen && !midGame() && room.join) return enter();
      if ((first || JSON.stringify(room) !== before) && $('game').hidden) picker();
    }
    const phase = () => { try { return $('game').firstChild?.contentDocument?.body?.dataset.phase || 'home'; } catch { return 'home'; } };
    const midGame = () => !!seat && !['home', 'lobby', 'ended'].includes(phase());

    function enter() {
      chosen = false;
      seat = room.code;
      const frame = document.createElement('iframe');
      frame.title = gameName(room.game);
      frame.allow = 'autoplay; clipboard-write; fullscreen';
      frame.src = `${room.path}?room=${room.code}&join=1`;
      window.houseruled.floor(GAMES.find(g => g[0] === room.game)[4]);
      $('game').replaceChildren(frame);
      showGame();
      fit();
    }
    // Discord's box is about 1140 by 640 on a laptop and 1500 by 840 on a monitor, always wide. The
    // games' pages are made for a window of 1320 by 740, so they are drawn that large and scaled to
    // the box: the same picture on every computer. A phone gets the page as it is.
    const DESK = { w: 1320, h: 740 }, onPhone = params.get('platform') === 'mobile';
    function fit() {
      const box = $('game'), frame = box.firstChild;
      if (!frame || box.hidden) return;
      const { clientWidth: w, clientHeight: h } = box;
      frame.contentDocument?.body?.classList.toggle('dc-glance', glance);
      const k = onPhone && !glance ? 1 : Math.max(glance ? .1 : .7, Math.min(2, w / DESK.w, h / DESK.h));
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
        if (alone()) await leaveSeat();
        room = (await call('room', { instance, game, was: room && room.code })).room;
        if (room) enter();
      } catch (e) {
        toast(text(e instanceof Refused ? e.message : 'server'));
        picker();
      } finally { working = false; }
    }
    // in the middle of a game with nobody but bots: free to drop it for another one
    const seated = () => !!room && seat === room.code && phase() !== 'home';
    const alone = () => seated() && midGame() && room.players.length < 2;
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
      const live = room && (room.phase !== 'ended' || room.players.length);
      const mine = live && seated(), solo = live && alone();
      const busy = live && !solo && !['lobby', 'ended'].includes(room.phase) && room.players.length > 0;
      const names = live ? room.players.slice(0, 4).join(', ') + (room.players.length > 4 ? ` +${room.players.length - 4}` : '') : '';
      const now = live ? `<div class="card dc-now"><p>${esc(text('playing', { game: gameName(room.game), names }))}${busy || solo ? `<small>${esc(text(busy ? 'busy' : 'alone', { game: gameName(room.game) }))}</small>` : ''}</p>
        ${mine && busy ? `<button id="leaveNow" type="button">${esc(text('leave'))}</button>` : ''}<button id="joinNow" class="primary" type="button">${esc(text(mine ? 'back' : 'join'))}</button></div>` : '';
      // each mat is a picture with the game's name on it, drawn from the home page's 3D
      const l = language();
      const picture = id => `<picture><source media="(min-width: 900px) and (min-height: 520px)" srcset="${`/ds/stills/pick-big-${id}-${l}.webp`}"><img src="${`/ds/stills/pick-far-${id}-${l}.webp`}" alt=""></picture>`;
      $('shell').innerHTML = `<div class="dc-top">${LOGO}<ul id="here" class="dc-here"></ul><button id="inviteNow" type="button" aria-label="${esc(text('invite'))}"><span class="long">${esc(text('invite'))}</span><span class="short">${esc(text('inviteShort'))}</span></button></div>
        ${now || `<div class="dc-head"><h1>${esc(text('title'))}</h1><p class="lead">${esc(text('lead'))}</p></div>`}
        <div class="dc-room"><div class="dc-mats">${GAMES.map(([id, key, players, img]) => `<button class="dc-game" type="button" data-game="${id}" aria-label="${esc(`${t(key)}, ${t('hub.players', { n: players })}`)}"${busy ? ' disabled' : ''}>${picture(img)}</button>`).join('')}</div></div>
        <div class="dc-foot"><a href="${SITE}/terms/">${esc(t('footer.terms'))}</a><a href="${SITE}/privacy/">${esc(t('footer.privacy'))}</a><a href="mailto:${MAIL}">${esc(text('report'))}: ${MAIL}</a></div>`;
      paintPeople();
      $('inviteNow').onclick = () => window.houseruled.invite();
      for (const a of document.querySelectorAll('.dc-foot a')) a.onclick = e => { e.preventDefault(); window.houseruled.open(a.href); };
      if (live) $('joinNow').onclick = () => { if (mine) { chosen = false; showGame(); fit(); } else enter(); };
      if (mine && busy) $('leaveNow').onclick = () => ask(text('askLeave', { game: gameName(room.game) }), async () => { await leaveSeat(); await look().catch(() => {}); picker(); });
      for (const b of document.querySelectorAll('.dc-game')) {
        b.onclick = () => {
          const game = b.dataset.game;
          if (mine && game === room.game && room.phase !== 'ended') return $('joinNow').click(); // the table that is set
          if (solo) return ask(text('askSwitch', { game: gameName(room.game), next: gameName(game) }), () => choose(game));
          choose(game);
        };
      }
    }

    // ---------- what the game's page asks for ----------
    window.houseruled = {
      text,
      pick() {
        if (!token) return;
        setLang(language());
        chosen = true;
        picker();
        look().catch(() => {});
      },
      seated() { chosen = false; showGame(); fit(); },
      // what the game's page stands on, for the edges a phone keeps free
      floor(colour) { $('game').style.background = document.body.style.background = colour; },
      shaped: () => fit(), // a game's page has come up: it learns how it is shown
      async invite() {
        try { await sdk.commands.openInviteDialog(); } catch {
          // no invites here (a direct message, or no right to invite): share a link instead
          try { await sdk.commands.shareLink({ message: room ? gameName(room.game) : 'Houseruled' }); } catch { toast(text('noInvite')); }
        }
      },
      open: url => { sdk.commands.openExternalLink({ url }).catch(() => {}); },
    };

    if (!instance || !params.get('frame_id')) return say(text('outside'));
    signIn();
  }
})();
