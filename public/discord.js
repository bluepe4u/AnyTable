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
    // before the page's own handlers
    document.addEventListener('click', e => {
      const el = e.target.closest?.('a[href], #copyLink, #topRoom, #homeBtn');
      if (!el) return;
      const handled = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (el.id === 'copyLink' || el.id === 'topRoom') { handled(); return outer.invite(); }
      if (el.id === 'homeBtn') { handled(); return outer.pick(); }
      const url = new URL(el.href, location.href);
      if (url.origin !== location.origin) { handled(); return outer.open(url.href); }
      if (url.pathname === '/') { handled(); return outer.pick(); }
      if (/^\/(blog|terms|privacy)\//.test(url.pathname)) { handled(); return outer.open(site + url.pathname + url.search); }
    }, true);
    document.addEventListener('account:deleted', () => outer.deleted());
    document.addEventListener('DOMContentLoaded', () => {
      const copy = document.getElementById('copyLink');
      if (copy) {
        copy.removeAttribute('data-i18n'); // the page's translations would put "Copy link" back
        const label = () => { copy.textContent = outer.text('invite'); };
        label();
        new MutationObserver(label).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
      }
      // out of the room (left, removed, or it couldn't be joined): back to the choice of games,
      // not to the page's own welcome screen
      let last = document.body.dataset.phase || 'home';
      // the seat can come before the page has finished loading: then there's nothing to wait for
      let timer = last === 'home' ? setTimeout(() => outer.pick(), 10000) : null;
      new MutationObserver(() => {
        const phase = document.body.dataset.phase;
        if (phase === last) return;
        if (last === 'home') outer.seated(); // perhaps after we stopped waiting
        last = phase;
        clearTimeout(timer);
        if (phase === 'home') timer = setTimeout(() => outer.pick(), 600);
      }).observe(document.body, { attributes: true, attributeFilter: ['data-phase'] });
    });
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
        playing: ({ game, names }) => (names ? `${names}: at the ${game} table` : `The ${game} table is set`), join: 'Join', back: 'Back to the game', busy: 'You can change the game when this one is over.',
        retry: 'Try again', outside: 'Open Houseruled from Discord to play here.',
        denied: 'Houseruled needs your Discord name to give you a seat. Nothing else is read, and there is no form to fill in.',
        login: "Discord didn't confirm who you are. Try again.", down: "Discord isn't answering right now. Try again in a moment.", server: "Houseruled can't be reached. Try again in a moment.",
        slow: 'Too many tries. Wait a minute.', noInvite: "Discord couldn't open the invite here. Friends can join from the channel.",
        deleted: 'Your account is deleted. You can close Houseruled now, or start again with a new account.', afresh: 'Start again', out: 'You have been signed out.',
      },
      ru: {
        connecting: 'Ищем ваш стол…', invite: 'Позвать друзей', title: 'Выберите игру', lead: 'Все, кто откроет эту активность, сядут за один стол.',
        playing: ({ game, names }) => (names ? `${names}: за столом «${game}»` : `Стол «${game}» накрыт`), join: 'Присоединиться', back: 'Вернуться в игру', busy: 'Сменить игру можно, когда закончится эта.',
        retry: 'Попробовать снова', outside: 'Чтобы играть здесь, откройте Houseruled в Discord.',
        denied: 'Houseruled нужно ваше имя в Discord, чтобы посадить вас за стол. Больше ничего мы не читаем, и форм заполнять не придётся.',
        login: 'Discord не подтвердил, кто вы. Попробуйте снова.', down: 'Discord сейчас не отвечает. Попробуйте чуть позже.', server: 'Houseruled не отвечает. Попробуйте чуть позже.',
        slow: 'Слишком много попыток. Подождите минуту.', noInvite: 'Discord не смог открыть приглашение. Друзья могут зайти из канала.',
        deleted: 'Ваш аккаунт удалён. Можно закрыть Houseruled или начать заново с новым аккаунтом.', afresh: 'Начать заново', out: 'Вы вышли из аккаунта.',
      },
    };
    // the language can change inside the game's page: read it again each time
    const language = () => { try { const l = localStorage.getItem('mafia.lang'); if (TEXT[l]) return l; } catch {} return lang; };
    const text = (key, p) => { const v = TEXT[language()][key]; return typeof v === 'function' ? v(p) : v; };
    const GAMES = [['mafia', 'site.mafia', '4–12', '/ds/stills/mafia.webp', '#5f5cf0'], ['spy', 'site.spyfall', '3–12', '/ds/stills/spy.webp', '#f79ec5'], ['mono', 'site.monopoly', '2–8', '/ds/stills/tycoon.webp', '#f7c43a'], ['cit', 'site.citadels', '3–8', '/ds/stills/kingdoms.webp', '#6fc9f7']];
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
    function say(msg, again, label = 'retry') {
      if (msg !== text('connecting')) hideGame();
      $('shell').innerHTML = `<div>${LOGO}<p class="lead">${esc(msg)}</p>${again ? `<button id="again" class="primary" type="button">${esc(text(label))}</button>` : ''}</div>`;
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
        clearInterval(signIn.timer);
        signIn.timer = setInterval(() => { if (!document.hidden) look().catch(e => { if (e.message === 'login') signedOut('out', 'retry'); }); }, 4000);
      } catch (e) {
        say(text(e instanceof Refused ? e.message : 'server'), signIn);
      }
    }

    // the account is gone, or its login is. Not signing in again by itself: for a deleted player that
    // would make a new account at once
    function signedOut(why, label) {
      if (!token) return;
      token = room = seat = null;
      clearInterval(signIn.timer);
      $('game').replaceChildren();
      say(text(why), signIn, label);
    }

    // ---------- the shared room ----------
    // the group's room now; follow it, unless the player is in the middle of a game or choosing
    async function look(first = false) {
      if (working) return;
      const before = JSON.stringify(room);
      const next = (await call(`room?instance=${encodeURIComponent(instance)}`)).room;
      if (working || !token) return;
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
      $('game').replaceChildren(frame);
      showGame();
    }
    function showGame() { $('game').hidden = false; $('shell').hidden = true; }
    function hideGame() { $('game').hidden = true; $('shell').hidden = false; }

    async function choose(game) {
      if (working) return;
      working = true;
      for (const b of document.querySelectorAll('.dc-game')) b.disabled = true;
      try {
        room = (await call('room', { instance, game, was: room && room.code })).room;
        if (room) enter();
      } catch (e) {
        toast(text(e instanceof Refused ? e.message : 'server'));
        picker();
      } finally { working = false; }
    }

    function picker() {
      hideGame();
      const live = room && (room.phase !== 'ended' || room.players.length);
      const seated = live && seat === room.code && phase() !== 'home';
      const busy = live && !['lobby', 'ended'].includes(room.phase) && room.players.length > 0;
      const now = live ? `<div class="card dc-now"><p>${esc(text('playing', { game: gameName(room.game), names: room.players.slice(0, 4).join(', ') + (room.players.length > 4 ? ` +${room.players.length - 4}` : '') }))}</p>
        <button id="joinNow" class="primary" type="button">${esc(text(seated ? 'back' : 'join'))}</button></div>` : '';
      $('shell').innerHTML = `<div>${LOGO}<h1>${esc(text('title'))}</h1><p class="lead">${esc(text(busy ? 'busy' : 'lead'))}</p></div>${now}
        <div class="dc-games">${GAMES.map(([id, key, players, img, mat]) => `<button class="dc-game" type="button" data-game="${id}" style="--mat:${mat}${id === 'mafia' ? ';color:#fff' : ''}"${busy ? ' disabled' : ''}>
          <img src="${img}" alt="" width="600" height="600"><b>${esc(t(key))}</b><span>${esc(t('hub.players', { n: players }))}</span></button>`).join('')}</div>`;
      if (live) $('joinNow').onclick = () => { if (seated) { chosen = false; showGame(); } else enter(); };
      for (const b of document.querySelectorAll('.dc-game')) b.onclick = () => choose(b.dataset.game);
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
      seated() { chosen = false; showGame(); },
      deleted: () => signedOut('deleted', 'afresh'),
      async invite() {
        try { await sdk.commands.openInviteDialog(); } catch {
          // no invites here (a direct message, or no right to invite): share a link instead
          try { await sdk.commands.shareLink({ message: gameName(room.game) }); } catch { toast(text('noInvite')); }
        }
      },
      open: url => { sdk.commands.openExternalLink({ url }).catch(() => {}); },
    };

    if (!instance || !params.get('frame_id')) return say(text('outside'));
    signIn();
  }
})();
