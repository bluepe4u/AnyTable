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
      if (last !== 'home') outer.seated();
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
        ready: 'Connecting to Discord…', code: 'Waiting for Discord to confirm your name…', login: 'Signing you in…', styles: 'Setting the table…', game: name => `Opening ${name}…`,
        slow: 'This is taking longer than it should.', slowCode: 'Is Discord asking for your permission? Press “Authorize” in its window.',
        mafia: 'Mafia', spy: 'Find the spy', mono: 'Tycoon', cit: 'Kingdoms', seats: n => `${n} players`,
        invite: 'Invite friends', title: 'Pick a game', lead: 'Everyone who opens this Activity sits down at the same table.',
        playing: ({ game, names }) => (names ? `${names}: at the ${game} table` : `The ${game} table is set`), join: 'Join', back: 'Back to the game', busy: 'You can change the game when this one is over.',
        retry: 'Try again', outside: 'Open Houseruled from Discord to play here.',
        denied: 'Houseruled needs your Discord name and picture to give you a seat. Nothing else is read, and there is no form to fill in.',
        signin: "Discord didn't confirm who you are. Try again.", down: "Discord isn't answering right now. Try again in a moment.", server: "Houseruled can't be reached. Try again in a moment.",
        many: 'Too many tries. Wait a minute.', noInvite: "Discord couldn't open the invite here. Friends can join from the channel.",
        deleted: 'Your account is deleted. You can close Houseruled now, or start again with a new account.', afresh: 'Start again', out: 'You have been signed out.',
      },
      ru: {
        ready: 'Соединяемся с Discord…', code: 'Ждём, пока Discord подтвердит ваше имя…', login: 'Входим…', styles: 'Накрываем на стол…', game: name => `Открываем игру «${name}»…`,
        slow: 'Что-то слишком долго.', slowCode: 'Discord просит разрешения? Нажмите «Авторизовать» в его окне.',
        mafia: 'Мафия', spy: 'Шпион', mono: 'Магнат', cit: 'Королевства', seats: n => `${n} игроков`,
        invite: 'Позвать друзей', title: 'Выберите игру', lead: 'Все, кто откроет эту активность, сядут за один стол.',
        playing: ({ game, names }) => (names ? `${names}: за столом «${game}»` : `Стол «${game}» накрыт`), join: 'Присоединиться', back: 'Вернуться в игру', busy: 'Сменить игру можно, когда закончится эта.',
        retry: 'Попробовать снова', outside: 'Чтобы играть здесь, откройте Houseruled в Discord.',
        denied: 'Houseruled нужны ваше имя и картинка в Discord, чтобы посадить вас за стол. Больше ничего мы не читаем, и форм заполнять не придётся.',
        signin: 'Discord не подтвердил, кто вы. Попробуйте снова.', down: 'Discord сейчас не отвечает. Попробуйте чуть позже.', server: 'Houseruled не отвечает. Попробуйте чуть позже.',
        many: 'Слишком много попыток. Подождите минуту.', noInvite: 'Discord не смог открыть приглашение. Друзья могут зайти из канала.',
        deleted: 'Ваш аккаунт удалён. Можно закрыть Houseruled или начать заново с новым аккаунтом.', afresh: 'Начать заново', out: 'Вы вышли из аккаунта.',
      },
    };
    // the language can change inside the game's page: read it again each time
    const language = () => { try { const l = localStorage.getItem('mafia.lang'); if (TEXT[l]) return l; } catch {} return document.documentElement.lang; };
    const text = (key, p) => { const v = TEXT[language()][key]; return typeof v === 'function' ? v(p) : v; };
    const GAMES = [['mafia', '4–12', '/ds/stills/mafia.webp', '#5f5cf0'], ['spy', '3–12', '/ds/stills/spy.webp', '#f79ec5'], ['mono', '2–8', '/ds/stills/tycoon.webp', '#f7c43a'], ['cit', '3–8', '/ds/stills/kingdoms.webp', '#6fc9f7']];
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
        let code;
        try {
          ({ code } = await sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope: ['identify'] }));
        } catch { throw new Refused('denied'); }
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
        // some of Discord's own windows (inviting) want this; the game works without it
        sdk.commands.authenticate({ access_token: me.accessToken }).catch(() => {});
        room = me.room;
        if (room && room.join && !room.wait) enter();
        else {
          step('styles');
          await styled;
          picker();
          if (room && room.wait) look().catch(() => {});
        }
        clearInterval(signIn.timer);
        signIn.timer = setInterval(() => { if (!document.hidden) look().catch(e => { if (e.message === 'signin') signedOut('out', 'retry'); }); }, 4000);
      } catch (e) {
        const reason = e instanceof Refused ? e.message : 'server';
        report(`${stage}${reason}`);
        say(text(reason), sdk ? signIn : null, 'retry');
      }
    }

    // the account is gone, or its login is. Not signing in again by itself: for a deleted player that
    // would make a new account at once
    function signedOut(why, button) {
      if (!token) return;
      token = room = seat = null;
      clearInterval(signIn.timer);
      $('game').replaceChildren();
      $('shell').replaceChildren();
      say(text(why), signIn, button);
    }

    // ---------- the shared room ----------
    // the group's room now; follow it, unless the player is in the middle of a game or choosing
    async function look() {
      if (working) return;
      const before = JSON.stringify(room);
      const next = (await call(`room?instance=${encodeURIComponent(instance)}`)).room;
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
      step('game', room.game); // over the frame, until its page has a seat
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
      ready();
      mark('picker');
      requestAnimationFrame(() => report('picker')); // when it's on screen
      const live = room && (room.phase !== 'ended' || room.players.length);
      const seated = live && seat === room.code && phase() !== 'home';
      const busy = live && !['lobby', 'ended'].includes(room.phase) && room.players.length > 0;
      const now = live ? `<div class="card dc-now"><p>${esc(text('playing', { game: text(room.game), names: room.players.slice(0, 4).join(', ') + (room.players.length > 4 ? ` +${room.players.length - 4}` : '') }))}</p>
        <button id="joinNow" class="primary" type="button">${esc(text(seated ? 'back' : 'join'))}</button></div>` : '';
      $('shell').innerHTML = `<div>${LOGO}<h1>${esc(text('title'))}</h1><p class="lead">${esc(text(busy ? 'busy' : 'lead'))}</p></div>${now}
        <div class="dc-games">${GAMES.map(([id, players, img, mat]) => `<button class="dc-game" type="button" data-game="${id}" style="--mat:${mat}${id === 'mafia' ? ';color:#fff' : ''}"${busy ? ' disabled' : ''}>
          <img src="${img}" alt="" width="600" height="600"><b>${esc(text(id))}</b><span>${esc(text('seats', players))}</span></button>`).join('')}</div>`;
      if (live) $('joinNow').onclick = () => { if (seated) { chosen = false; showGame(); ready(); } else enter(); };
      for (const b of document.querySelectorAll('.dc-game')) b.onclick = () => choose(b.dataset.game);
    }

    // ---------- what the game's page asks for ----------
    window.houseruled = {
      text,
      pick() {
        if (!token) return;
        chosen = true;
        picker();
        look().catch(() => {});
      },
      seated() { chosen = false; showGame(); ready(); mark('seat'); requestAnimationFrame(() => report('seat')); },
      deleted: () => signedOut('deleted', 'afresh'),
      async invite() {
        try { await sdk.commands.openInviteDialog(); } catch {
          // no invites here (a direct message, or no right to invite): share a link instead
          try { await sdk.commands.shareLink({ message: text(room.game) }); } catch { toast(text('noInvite')); }
        }
      },
      open: url => { sdk.commands.openExternalLink({ url }).catch(() => {}); },
    };

    if (!instance || !params.get('frame_id')) return say(text('outside'));
    signIn();
  }
})();
