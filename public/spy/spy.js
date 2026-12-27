'use strict';

// "Find the spy" client. Same accounts, tables and voice chat as the other games (common.js,
// voice.js); its own Socket.IO namespace. Everything is public except your own card.

const SESSION_KEY = 'spy.session';
const CROSSED_KEY = 'spy.crossed.'; // + game and round: locations you crossed out
const socket = io('/spyfall', { auth: cb => cb({ token: store.get(AUTH_KEY) }) });

let state = null; // what this window shows; in streamer mode without my secrets, see seen()
let full = null; // what the server sent
let LOCS = []; // [{ id, ru, en, roles: [{ ru, en }] }]
let clockOffset = 0;
let homeView = false;
let cardShown = false;
let urlRoom = (qs.get('room') || '').toUpperCase().slice(0, 4);

Site.init({
  game: 'spy',
  socket,
  urlRoom: () => urlRoom,
  hooks: {
    onAccount: () => render(),
    onItems: () => render(),
    onLang: () => render(),
    busy: () => !!(state && state.me && state.phase === 'playing' && !state.me.spectator),
    leave: async () => { if (state && state.me) await send('leave'); store.set(SESSION_KEY, null); },
  },
});
// While a round is on, people who watch hear the table and talk among themselves: no hints from outside.
const roundOn = () => !!(state && state.phase === 'playing' && state.game && state.game.round && state.game.round.stage !== 'reveal');
const seated = id => state.players.some(p => p.id === id);
Voice.init({
  socket,
  route: (from, to) => !roundOn() || seated(from) || !seated(to),
  channel: () => (roundOn() && !isPlayer() ? 'watch' : 'all'),
});
Talk.use({ items: () => Talk.emoji(['👀', '🕵️', '🎯']), can: () => true, send: emoji => send('react', { emoji }) });
socket.on('reaction', r => Talk.float(r.emoji, $(`#spySeats [data-pid="${r.from}"]`) || $(`#spyPlayers [data-pid="${r.from}"]`)));
fetch('/api/spy/locations').then(r => r.json()).then(d => { LOCS = d.locations || []; render(); }).catch(() => {});

const locName = id => { const l = LOCS.find(x => x.id === id); return l ? (lang === 'ru' ? l.ru : l.en) : id; };
const roleName = (locId, i) => { const l = LOCS.find(x => x.id === locId); const r = l && l.roles[i]; return r ? (lang === 'ru' ? r.ru : r.en) : ''; };

// ---------- socket ----------
let everConnected = false;
socket.on('connect', () => {
  everConnected = true;
  $('#offline').classList.add('hidden');
  let s = null;
  try { s = JSON.parse(store.get(SESSION_KEY)); } catch {}
  if (s && (!urlRoom || urlRoom === s.code)) socket.emit('resume', s, res => { if (!res.ok) { store.set(SESSION_KEY, null); state = null; render(); } });
});
socket.on('disconnect', () => { if (everConnected) $('#offline').classList.remove('hidden'); });
socket.on('session', s => { store.set(SESSION_KEY, JSON.stringify(s)); homeView = false; });
socket.on('state', s => {
  if (s.phase === 'ended' && s.me && !s.me.spectator) Site.gameOver(`${s.code}:${s.gameId || ''}`); // a guest is offered to keep their stats
  clockOffset = s.serverNow - Date.now();
  const prev = state;
  full = s;
  state = seen(s);
  fxOnState(prev, s);
  render();
});
socket.on('kicked', r => { leftRoom(); toast(t(r && r.closed ? 'toast.roomClosed' : 'toast.kicked')); });
function leftRoom() {
  store.set(SESSION_KEY, null);
  state = null;
  urlRoom = '';
  history.replaceState(null, '', '/spy/');
  render();
}

// ---------- streamer mode (public/streamer.js): my card and my secret vote are only in the secret window ----------
function seen(s) {
  if (!secretsAway() || s.phase !== 'playing' || !s.game.card) return s;
  const r = s.game.round;
  return { ...s, game: { ...s.game, card: { hidden: true }, round: { ...r, final: r.final && { ...r.final, mine: null } } } };
}
let naming = null; // the spy names the place in the secret window: true while choosing, then its id
Streamer.use({
  picture: true,
  room: () => state && state.me && state.code,
  render: () => { if (state) state = seen(full); render(); },
  secrets: () => !!(state && state.me && state.phase === 'playing' && full.game.card),
  waiting: () => state.game.round.stage === 'final' && !full.game.round.final.mine && t('spy.alert.final'),
  draw(root) {
    const { card, round: r } = full.game;
    const canName = card.spy && ['talk', 'final'].includes(r.stage);
    if (!canName) naming = null;
    const places = (attr, on) => `<div class="loc-grid">${LOCS.filter(l => full.game.deck.includes(l.id)).map(l => `<button class="loc ${on(l.id) ? 'out' : ''}" data-${attr}="${l.id}">${esc(locName(l.id))}</button>`).join('')}</div>`;
    const out = new Set(crossed());
    Streamer.parts(root, {
      card: `<h3>${esc(t('spy.yourCard'))}</h3><div class="spy-card open">${cardHtml(card)}</div>`,
      vote: r.stage === 'final' && `<h3>${esc(t('spy.finalTitle'))}</h3><p class="sp-note">${esc(t('spy.changeVote'))}</p>${pickHtml('final', state.players.filter(p => p.id !== state.me.id), r.final.mine)}`,
      name: canName && (!naming ? `<button class="primary" data-name="1">${esc(t('spy.nameIt'))}</button>`
        : naming === true ? `<h3>${esc(t('spy.guessTitle'))}</h3><p class="sp-note">${esc(t('spy.guessHint'))}</p>${places('guess', () => false)}<button class="ghost" data-name="">${esc(t('ui.cancel'))}</button>`
          : `<h3>${esc(t('spy.guessTitle'))}</h3><p class="sp-note">${esc(t('spy.guessConfirm', { place: locName(naming) }))}</p><div class="row"><button class="primary" data-sure="${naming}">${esc(t('spy.nameIt'))}</button><button class="ghost" data-name="1">${esc(t('ui.cancel'))}</button></div>`),
      places: naming ? '' : `<h3>${esc(t('spy.locations'))}</h3><p class="sp-note">${esc(t('spy.crossOut'))}</p>${places('loc', id => out.has(id))}`,
    });
  },
  press(d) {
    if (d.final) Streamer.move('finalVote', { target: d.final });
    else if (d.loc) cross(d.loc);
    else if (d.name !== undefined) naming = !!d.name;
    else if (d.guess) naming = d.guess;
    else if (d.sure) { naming = null; Streamer.move('spyGuess', { location: d.sure }); }
    Streamer.draw();
  },
});

// ---------- home and top bar ----------
if (urlRoom) $('#joinCode').value = urlRoom;
$('#createBtn').onclick = () => send('create');
$('#joinBtn').onclick = () => send('join', { code: $('#joinCode').value });
$('#watchBtn').onclick = () => send('join', { code: $('#joinCode').value, spectate: true });
$('#joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') $('#joinBtn').click(); });
$('#homeBtn').onclick = () => { homeView = true; render(); };
$('#profileBtn').onclick = () => openProfile();
$('#homeProfile').onclick = () => openProfile();
$('#leaveBtn').onclick = async () => {
  if (state && state.phase === 'playing' && !state.me.spectator && !(await askConfirm({ title: t('ui.leaveRoom'), text: t('spy.confirmLeave'), danger: true }))) return;
  await send('leave');
  leftRoom();
};
$('#topRoom').onclick = $('#copyLink').onclick = async () => {
  try { await navigator.clipboard.writeText(`${location.origin}/spy/?room=${state.code}`); toast(t('toast.linkCopied'), 'info'); } catch {}
};

// ---------- helpers ----------
const isHost = () => !!(state && state.me && state.hostId === state.me.id);
const member = id => state && [...state.players, ...state.spectators].find(p => p.id === id);
const nameOf = id => (member(id) || {}).name || '?';
const isPlayer = () => !!(state && state.me && !state.me.spectator && state.players.some(p => p.id === state.me.id));
const left = endsAt => Math.max(0, Math.ceil((endsAt - (Date.now() + clockOffset)) / 1000));
const clock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function show(screen) {
  for (const id of ['home', 'lobby', 'game']) $('#' + id).classList.toggle('hidden', id !== screen);
  Site.setHome(screen === 'home');
}

function render() {
  const inRoom = !!(state && state.me) && !homeView;
  document.body.dataset.phase = inRoom ? state.phase : 'home';
  $('#topRoom').classList.toggle('hidden', !inRoom);
  $('#leaveBtn').classList.toggle('hidden', !inRoom);
  if (inRoom) $('#topCode').textContent = codeText(state.code);
  $('#topRound').textContent = inRoom && state.game ? t('spy.roundOf', { n: state.game.roundN, of: state.game.rounds }) : '';
  if (inRoom && urlRoom !== state.code) { urlRoom = state.code; Streamer.address(state.code); }
  Streamer.update();
  updateTurnAlert(spyNeed());
  Voice.update(!!(state && state.me && state.features && state.features.voice && state.settings.voice !== false));
  Talk.update();
  Bots.update();
  Results.sync();
  if (!inRoom) return show('home');
  if (state.phase === 'lobby') { show('lobby'); return renderLobby(); }
  show('game');
  renderGame();
}

// what the game is waiting on this player for: the turn alert (sound, buzz, blinking title)
function spyNeed() {
  if (!state || !state.me || state.phase !== 'playing' || !isPlayer()) return null;
  const r = state.game.round;
  const me = state.me.id;
  if (r.stage === 'talk' && r.asker === me) return { key: `ask:${r.n}:${r.asks}`, text: t('spy.alert.ask') };
  if (r.stage === 'accuse' && r.accusation.target !== me && r.accusation.votes[me] === undefined) return { key: `acc:${r.n}:${r.accusation.by}`, text: t('spy.alert.vote') };
  if (r.stage === 'final' && !r.final.voted.includes(me)) return { key: `final:${r.n}`, text: t('spy.alert.final') };
  return null;
}

// ---------- lobby ----------
$('#readyBtn').onclick = () => { const mine = state.players.find(p => p.id === state.me.id); send('ready', { ready: !(mine && mine.ready) }); };
$('#watchToggle').onclick = () => send('watch', { on: !state.me.spectator });
$('#roundsInput').addEventListener('change', e => send('settings', { rounds: parseInt(e.target.value, 10) }));
$('#minutesInput').addEventListener('change', e => send('settings', { roundMinutes: parseInt(e.target.value, 10) }));
$('#verdictSelect').addEventListener('change', e => send('settings', { verdict: e.target.value }));
$('#voiceOn').addEventListener('change', e => send('settings', { voice: e.target.checked }));
$('#locationsInput').addEventListener('change', e => send('settings', { locations: parseInt(e.target.value, 10) }));
const PACKS = ['classic', 'russia', 'adventure', 'city', 'travel'];
const packSize = pack => LOCS.filter(l => l.pack === pack).length;
$('#startBtn').onclick = () => send('start');
const setIfNotFocused = (el, v) => { if (document.activeElement !== el) el.value = v; };

function renderLobby() {
  const s = state.settings;
  $('#lobbyCount').textContent = `${state.players.length}/${state.maxPlayers}`;
  $('#lobbyPlayers').innerHTML = state.players.map(p => `
    <li class="${p.connected ? '' : 'offline'} ${p.ready ? 'is-ready' : ''}" data-pid="${p.id}">
      <span class="avatar-wrap clickable" data-open-player="${p.userId || ''}">${avatar(p.name, p.avatar, p.cos)}${p.ready ? '<span class="voted ready-mark">✓</span>' : ''}</span>
      <span class="pname"><b class="${nameCls(p.cos)}">${esc(p.name)}</b>${titleTag(p.title)}${p.id === state.hostId ? `<span class="tag host">${esc(t('tag.host'))}</span>` : ''}</span>
      ${isHost() && !p.bot ? `<button class="ghost small icon-only" data-rename="${p.id}" aria-label="${esc(t('rename.btn'))}">✎</button>` : ''}
      ${isHost() && p.id !== state.me.id ? `<button class="ghost small" data-kick="${p.id}">${esc(t('ui.remove'))}</button>` : ''}
    </li>`).join('');
  for (const b of $$('#lobby [data-kick]')) b.onclick = () => send('kick', { playerId: b.dataset.kick });
  for (const b of $$('#lobby [data-rename]')) b.onclick = e => { e.stopPropagation(); openRename(b.dataset.rename, b, nameOf(b.dataset.rename)); };
  for (const el of $$('#lobby [data-open-player]')) if (el.dataset.openPlayer) el.onclick = () => openPlayer(el.dataset.openPlayer);
  const mine = state.players.find(p => p.id === state.me.id);
  const readyN = state.players.filter(p => p.ready).length;
  $('#readyCount').textContent = t('ui.readyCount', { n: readyN, total: state.players.length });
  $('#readyBtn').classList.toggle('hidden', !mine);
  $('#readyBtn').classList.toggle('on', !!(mine && mine.ready));
  $('#readyBtn').innerHTML = `✓ <span>${esc(t(mine && mine.ready ? 'ui.ready' : 'ui.unready'))}</span>`;
  $('#watchToggle').textContent = t(state.me.spectator ? 'ui.playInstead' : 'ui.watchInstead');
  $('#spectatorBox').classList.toggle('hidden', !state.spectators.length);
  $('#spectatorList').innerHTML = state.spectators.map(w => `<span class="spectator">${avatar(w.name, w.avatar, w.cos)}<b>${esc(w.name)}</b></span>`).join('');
  Streamer.invite(state.code, 'spy');
  $('#setupSummary').innerHTML = [
    t('spy.sumRounds', { n: s.rounds, m: s.roundMinutes }),
    t('spy.verdict.' + s.verdict),
    t('spy.sumLocations', { packs: s.packs.map(p => t('spy.pack.' + p)).join(', '), n: Math.min(s.locations, s.packs.reduce((n, p) => n + packSize(p), 0) || s.locations) }),
    state.features && state.features.voice && s.voice === false ? t('sum.voiceOff') : '', // on: the button is right there
  ].filter(Boolean).map(x => `<li>${esc(x)}</li>`).join('');
  $('#hostSettings').classList.toggle('hidden', !isHost());
  $('#startBtn').classList.toggle('hidden', !isHost());
  $('#waitHost').classList.toggle('hidden', isHost());
  $('#startBtn').disabled = state.players.length < state.minPlayers;
  $('#startBtn').textContent = state.players.length < state.minPlayers ? t('mono.needPlayers', { n: state.minPlayers }) : `${t('spy.start')} · ${t('ui.readyCount', { n: readyN, total: state.players.length })}`;
  if (isHost()) {
    setIfNotFocused($('#roundsInput'), s.rounds);
    setIfNotFocused($('#minutesInput'), s.roundMinutes);
    $('#verdictSelect').value = s.verdict;
    setIfNotFocused($('#locationsInput'), s.locations);
    // one switch per location set, with how many places it has
    $('#packList').innerHTML = PACKS.map(p => `<label class="check pack"><input type="checkbox" class="switch" data-pack="${p}" ${s.packs.includes(p) ? 'checked' : ''}>
      <span>${esc(t('spy.pack.' + p))} <span class="muted small-text">${packSize(p)}</span></span></label>`).join('');
    for (const input of $$('[data-pack]')) {
      input.onchange = () => send('settings', { packs: [...$$('[data-pack]')].filter(x => x.checked).map(x => x.dataset.pack) });
    }
    $('#voiceOn').checked = s.voice !== false;
    $('#voiceOn').closest('label').classList.toggle('hidden', !(state.features && state.features.voice));
  }
}

// ---------- your card: hidden until you hold it (someone might be looking at your screen) ----------
const cardEl = $('#spyCard');
const peek = on => { if (cardShown === on) return; cardShown = on; if (state && state.game) renderCard(); };
cardEl.addEventListener('pointerdown', e => { e.preventDefault(); cardEl.setPointerCapture(e.pointerId); peek(true); });
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) cardEl.addEventListener(ev, () => peek(false));
cardEl.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); if ('secretOpen' in cardEl.dataset) Streamer.open(); else peek(true); } });
cardEl.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') peek(false); });
window.addEventListener('blur', () => peek(false));

// Both cards look alike on purpose: a glance from across the room shows only that someone is looking.
function renderCard() {
  const card = state.game.card;
  const away = !!card && !!card.hidden; // streamer mode: a press opens the secret window
  cardEl.toggleAttribute('data-secret-open', away);
  cardEl.classList.toggle('open', !!card && cardShown && !away);
  fill(cardEl, !card
    ? `<span class="sp-hold">${esc(t('ui.watchingGame'))}</span>`
    : away
      ? `<span class="sp-hold">${esc(t('streamer.cardHidden'))}</span><span class="sp-open">${esc(t('streamer.openSecret'))}</span>`
      : !cardShown
        ? `<span class="sp-hold">${esc(t('spy.holdCard'))}</span>`
        : cardHtml(card));
}
const cardHtml = card => (card.spy
  ? `<b class="card-big">${esc(t('spy.youAreSpy'))}</b><span class="card-more">${esc(t('spy.spyHint'))}</span>`
  : `<span class="card-label">${esc(t('spy.location'))}</span><b class="card-big">${esc(locName(card.location))}</b>
     <span class="card-label">${esc(t('spy.yourRole'))}</span><span class="card-role">${esc(roleName(card.location, card.role))}</span>`);
// The button is the same for everyone, so it says nothing about who the spy is.
$('#nameBtn').onclick = () => { if (state.game.card && state.game.card.spy) openGuess(); else toast(t('err.spy.notTheSpy')); };

// ---------- the list of locations: cross out what it can't be ----------
const crossedKey = () => `${CROSSED_KEY}${state.gameId}:${state.game.roundN}`;
function crossed() { try { return JSON.parse(sessionStorage.getItem(crossedKey())) || []; } catch { return []; } }
function renderLocations() {
  const away = Streamer.hides(); // what I cross out says what I know: it's in the secret window
  $('.sp-places .small-text').classList.toggle('hidden', away);
  const out = new Set(away ? [] : crossed());
  const r = state.game.round;
  const reveal = r.stage === 'reveal' ? r.location : null;
  const deck = new Set(state.game.deck);
  fill($('#locGrid'), LOCS.filter(l => deck.has(l.id)).map(l => `<button class="loc ${out.has(l.id) ? 'out' : ''} ${reveal === l.id ? 'answer' : ''}" data-loc="${l.id}" ${away ? 'disabled' : `aria-pressed="${out.has(l.id)}"`}>${esc(lang === 'ru' ? l.ru : l.en)}</button>`).join(''));
}
$('#locGrid').onclick = e => {
  const b = e.target.closest('[data-loc]');
  if (!b) return;
  cross(b.dataset.loc);
  renderLocations();
  $(`#locGrid [data-loc="${b.dataset.loc}"]`).focus({ preventScroll: true });
};

function cross(id) {
  const set = new Set(crossed());
  set.has(id) ? set.delete(id) : set.add(id);
  try { sessionStorage.setItem(crossedKey(), JSON.stringify([...set])); } catch {}
}

// ---------- the game ----------
// Changes the page only where the text did: a press isn't lost when something else happens meanwhile.
function fill(el, html) { if (el.filled !== html) { el.filled = html; el.innerHTML = html; } }

let accusing = false; // you pressed Accuse and are picking whom

// The locations, the points and the rounds before share one card. When a round is over the points come
// up by themselves, and the locations are back for the next one.
let tabsAt = null;
function showTab(name) {
  $('.sp-tabbed').dataset.show = name;
  for (const b of document.querySelectorAll('.sp-tabs button')) { const on = b.dataset.tab === name; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); }
}
function followTabs(stage) {
  const at = ['reveal', 'ended'].includes(stage) ? stage : 'play'; // at the end the locations are gone
  if (at !== tabsAt) showTab(at === 'play' ? 'places' : 'points');
  tabsAt = at;
}
document.querySelector('.sp-tabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab); };

function renderGame() {
  const g = state.game;
  const r = g.round;
  const stage = state.phase === 'ended' ? 'ended' : r.stage;
  if (stage !== 'talk' || r.accusers.includes(state.me.id)) accusing = false;
  $('#game').dataset.stage = stage;
  $('#game').classList.toggle('watching', !g.card);
  renderCard();
  renderLocations();
  renderStage(stage);
  renderActs(stage);
  renderSeats(stage);
  renderPlayers();
  followTabs(stage);
  $('#nameBtn').classList.toggle('hidden', !g.card || !!g.card.hidden || !['talk', 'final'].includes(stage));
  $('#locCount').textContent = t('spy.inPlay', { n: g.deck.length });
  $('#historyBox').classList.toggle('hidden', !g.history.length);
  fill($('#historyList'), g.history.slice().reverse().map(h => `<li><b>${esc(t('spy.round', { n: h.n }))}: ${esc(locName(h.location))}</b>
    <span>${esc(t('spy.spyWas', { name: nameOf(h.spy) }))}</span> <span>${esc(t('spy.reason.' + h.result.reason))}</span></li>`).join(''));
  document.dispatchEvent(new Event('spy:table')); // table3d.js follows
}

// what is happening, and how long is left
function renderStage(stage) {
  const g = state.game;
  const r = g.round;
  const me = state.me.id;
  const vote = n => `${t('spy.verdictNeed.' + state.settings.verdict)} · ${t('spy.votedOf', { n, of: stage === 'final' ? state.players.length : state.players.length - 1 })}`;
  const failed = r.lastAccusation && t('spy.accusationFailed', { by: nameOf(r.lastAccusation.by), target: nameOf(r.lastAccusation.target) });
  const [title, text, until] = {
    talk: () => [r.asker === me ? t('spy.yourQuestion') : t('spy.asking', { name: nameOf(r.asker) }),
      !(member(r.asker) || {}).connected ? t('spy.askerAway', { name: nameOf(r.asker) })
        : r.passedFrom ? t('spy.passedOn', { name: nameOf(r.passedFrom), to: nameOf(r.asker) })
          : failed || (r.lastAsker ? t(r.asker === me ? 'spy.askedYou' : r.lastAsker === me ? 'spy.youAsked' : 'spy.askedBy', { name: nameOf(r.lastAsker), to: nameOf(r.asker) }) : t('spy.dealerStarts')), t('spy.untilVote')],
    accuse: () => [t('spy.accuses', { by: nameOf(r.accusation.by), target: nameOf(r.accusation.target) }),
      vote(state.players.filter(p => p.id !== r.accusation.target && r.accusation.votes[p.id] !== undefined).length), t('spy.toVote')],
    final: () => [t('spy.finalTitle'), vote(r.final.voted.length), t('spy.toVote')],
    reveal: () => [t(r.result.winner === 'spy' ? 'spy.spyWins' : 'spy.townWins'), t('spy.reason.' + r.result.reason)],
    ended: () => [Results.names(g.winners.map(nameOf)), t('end.over')],
  }[stage]();
  fill($('#stagePanel'), `<div class="sp-say">${stage === 'ended' ? '' : `<span class="sp-round">${esc(t('spy.roundOf', { n: g.roundN, of: g.rounds }))}</span>`}<h1 class="stage-title">${esc(title)}</h1><p>${esc(text)}</p></div>
    ${until ? `<div class="sp-clock"><b id="spyTimer" role="timer" aria-live="off"></b><span>${esc(until)}</span></div>` : ''}`);
  tick();
}

const pickHtml = (attr, list, on) => `<div class="sp-pick">${list.map(p => `<button data-${attr}="${p.id}" class="${on === p.id ? 'on' : ''}"${attr === 'final' ? ` aria-pressed="${on === p.id}"` : ''}>${esc(p.name)}</button>`).join('')}</div>`;

// what you can do now
function renderActs(stage) {
  const g = state.game;
  const r = g.round;
  const me = state.me.id;
  const playing = isPlayer();
  const others = state.players.filter(p => p.id !== me);
  const note = text => `<p class="sp-note">${esc(text)}</p>`;
  const accuseBtn = playing && !r.accusers.includes(me) ? `<button id="accuseBtn" class="btn soft">${esc(t('spy.accuse'))}</button>` : '';
  const html = {
    talk: () => !playing ? '' : accusing
      ? `<h2>${esc(t('spy.accuseWhom'))}</h2>${note(t('spy.accuseOnce'))}${pickHtml('accuse', others)}<button id="accuseCancel" class="ghost">${esc(t('ui.cancel'))}</button>`
      : r.asker === me
        ? `${note(t('spy.pickWhom'))}${pickHtml('ask', others.filter(p => p.id !== r.lastAsker || state.players.length <= 2))}${accuseBtn}`
        : accuseBtn && `${note(t('spy.waitTable'))}${accuseBtn}`,
    accuse: () => {
      if (!playing) return '';
      if (me === r.accusation.target) return `<p class="sp-loud">${esc(t('spy.youAreAccused'))}</p>`;
      if (r.accusation.votes[me] !== undefined) return note(t('spy.waitVotes'));
      return `<div class="sp-vote"><button id="voteYes" class="primary">${esc(t('spy.yesSpy'))}</button><button id="voteNo" class="btn soft">${esc(t('spy.noSpy'))}</button></div>`;
    },
    final: () => !playing ? '' : Streamer.hides()
      ? `${note(t('streamer.voteThere'))}${Streamer.button()}`
      : `${note(t('spy.changeVote'))}${pickHtml('final', others, r.final.mine)}`,
    reveal: () => `<dl class="sp-facts"><div><dt>${esc(t('spy.spy'))}</dt><dd>${esc(nameOf(r.spy))}</dd></div><div><dt>${esc(t('spy.location'))}</dt><dd>${esc(locName(r.location))}</dd></div></dl>
      ${r.result.reason === 'spyMissed' ? note(t('spy.spyGuessed', { place: locName(r.result.guess) })) : ''}
      ${isHost() ? `<button id="nextBtn" class="primary">${esc(t(g.roundN >= g.rounds ? 'spy.toResults' : 'spy.nextRound'))}</button>` : note(t('spy.waitHostNext'))}`,
    ended: () => `<div class="res-next">${Results.buttons()}</div>`,
  }[stage]();
  const acts = $('#stageActs');
  acts.classList.toggle('hidden', !html);
  fill(acts, html);
}
Results.use(() => {
  const g = state.game;
  return {
    title: Results.names(g.winners.map(nameOf)),
    rows: g.order.slice().sort((a, b) => g.scores[b] - g.scores[a]).map(pid => {
      const p = member(pid) || { name: '?' };
      return {
        n: 1 + g.order.filter(x => g.scores[x] > g.scores[pid]).length, // equal points, equal place
        first: g.winners.includes(pid), icon: avatar(p.name, p.avatar, p.cos), who: esc(p.name), value: esc(t('spy.points', { n: g.scores[pid] })),
      };
    }),
  };
});
async function accuse(id) {
  if (await askConfirm({ title: t('spy.accuse'), text: t('spy.accuseConfirm', { name: nameOf(id) }), danger: true })) send('accuse', { target: id });
}
$('#stageActs').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.ask) send('ask', { target: d.ask });
  else if (d.final) send('finalVote', { target: d.final });
  else if (d.accuse) accuse(d.accuse);
  else if (b.id === 'accuseBtn' || b.id === 'accuseCancel') { accusing = b.id === 'accuseBtn'; renderGame(); }
  else if (b.id === 'voteYes' || b.id === 'voteNo') send('voteAccusation', { yes: b.id === 'voteYes' });
  else if (b.id === 'nextBtn') send('next');
};

// ---------- the seats round the table: you are always the nearest one ----------
const seats = new Map(); // player id -> its element
// On a narrow flat table leave room for two lines under each face. Walk the
// perimeter from the bottom centre, with a pair at the far end for odd counts.
function phoneSeat(i, n) {
  if (i === 0) return [0, 1];
  const side = i < n / 2 ? -1 : 1;
  const step = Math.min(i, n - i);
  if (step === Math.floor(n / 2)) return [n % 2 ? side / 2 : 0, -1];
  const rows = Math.ceil(n / 2) - 1;
  const reach = rows === 3 ? .9 : .95;
  return [side, reach * (1 - 2 * (step - 1) / (rows - 1))];
}
function renderSeats(stage) {
  const g = state.game;
  const r = g.round;
  const n = g.order.length;
  const mine = Math.max(0, g.order.indexOf(state.me.id));
  for (const [pid, el] of seats) if (!g.order.includes(pid)) { el.remove(); seats.delete(pid); }
  const seatOf = pid => (g.order.indexOf(pid) - mine + n) % n;
  const turnOf = pid => seatOf(pid) / n; // how far round the table, 0 to 1
  g.order.forEach(pid => {
    const p = member(pid) || { name: '?' };
    let el = seats.get(pid);
    if (!el) {
      el = document.createElement('div');
      el.className = 'sp-seat';
      el.dataset.pid = pid;
      el.innerHTML = '<span class="sp-face"></span><span class="sp-tag"></span>';
      $('#spySeats').append(el);
      seats.set(pid, el);
    }
    const a = Math.PI * (0.5 + 2 * turnOf(pid));
    el.style.setProperty('--x', Math.cos(a).toFixed(4));
    el.style.setProperty('--y', Math.sin(a).toFixed(4));
    el.style.setProperty('--v', (Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.75).toFixed(4)); // the flat table: more room between the seats at the sides
    if (n > 6) {
      const [x, y] = phoneSeat(seatOf(pid), n);
      el.style.setProperty('--phone-x', x);
      el.style.setProperty('--phone-y', y);
    }
    const vote = stage === 'accuse' ? r.accusation.votes[pid] : undefined;
    const mark = stage === 'talk' && r.asker === pid ? '?'
      : vote !== undefined ? (vote ? '✓' : '✗')
        : stage === 'final' && r.final.voted.includes(pid) ? '✓'
          : stage === 'reveal' && r.points[pid] ? `+${r.points[pid]}`
            : stage === 'ended' ? `${g.winners.includes(pid) ? '★ ' : ''}${g.scores[pid]}` : '';
    fill(el.firstChild, avatar(p.name, p.avatar, p.cos));
    fill(el.lastChild, `<b>${esc(p.name)}</b>${mark === '' ? '' : `<i>${mark}</i>`}`);
    const now = {
      me: pid === state.me.id,
      asking: stage === 'talk' && r.asker === pid,
      accused: stage === 'accuse' && r.accusation.target === pid,
      yes: vote === true,
      no: vote === false,
      spy: stage === 'reveal' && r.spy === pid,
      first: stage === 'ended' && g.winners.includes(pid),
      away: p.connected === false,
      pick: canPick(stage, pid),
    };
    for (const [c, on] of Object.entries(now)) el.classList.toggle(c, on);
  });
  $('#spySeats').classList.toggle('many', n > 6);
  // the magnifying glass on the flat table points at whoever it's about
  const about = lookedAt(stage);
  const glass = $('#spyGlass');
  glass.classList.toggle('at', !!about);
  if (about) {
    const from = glass.turn || 0;
    const to = 90 + 360 * turnOf(about);
    glass.turn = from + ((to - from) % 360 + 540) % 360 - 180; // the short way round
    glass.style.setProperty('--turn', `${glass.turn}deg`);
  }
}
// The player the table looks at. Only from what everyone can see: the spy only once revealed.
function lookedAt(stage) {
  const r = state.game.round;
  return { talk: r.asker, accuse: r.accusation && r.accusation.target, reveal: r.spy }[stage] || null;
}
// a press on a seat does the same as the button with that name
function canPick(stage, pid) {
  const r = state.game.round;
  const me = state.me.id;
  if (!isPlayer() || pid === me) return false;
  return (stage === 'final' && !Streamer.hides()) || (stage === 'talk' && (accusing || (r.asker === me && (pid !== r.lastAsker || state.players.length <= 2))));
}
$('#spySeats').onclick = e => {
  const el = e.target.closest('.sp-seat.pick');
  const id = el && el.dataset.pid;
  if (el) $(`#stageActs :is([data-ask="${id}"], [data-final="${id}"], [data-accuse="${id}"])`).click();
};

function renderPlayers() {
  const g = state.game;
  const r = g.round;
  const me = state.me.id;
  fill($('#spyPlayers'), g.order.map(pid => {
    const p = member(pid) || { name: '?' };
    const tags = [
      r.asker === pid && r.stage === 'talk' ? `<span class="tag host">${esc(t('spy.asks'))}</span>` : '',
      r.dealer === pid ? `<span class="tag">${esc(t('spy.dealer'))}</span>` : '',
      r.accusers.includes(pid) && r.stage !== 'reveal' ? `<span class="tag">${esc(t('spy.accusedOnce'))}</span>` : '',
      r.stage === 'reveal' && r.spy === pid ? `<span class="tag mafia">${esc(t('spy.spy'))}</span>` : '',
      r.stage === 'reveal' && r.roles && r.roles[pid] !== undefined ? `<span class="tag town">${esc(roleName(r.location, r.roles[pid]))}</span>` : '',
      p.connected === false ? `<span class="tag">${esc(t('tag.offline'))}</span>` : '',
    ].join('');
    return `<div class="spy-player ${pid === me ? 'me' : ''}" data-pid="${pid}">
      <span class="avatar-wrap clickable" data-open-player="${p.userId || ''}">${avatar(p.name, p.avatar, p.cos)}</span>
      <div class="sp-main"><b class="${nameCls(p.cos)}">${esc(p.name)}</b><div class="sp-tags">${tags}</div></div>
      <span class="sp-score">${esc(t('spy.points', { n: g.scores[pid] }))}</span>
    </div>`;
  }).join(''));
}
$('#spyPlayers').onclick = e => { const el = e.target.closest('[data-open-player]'); if (el && el.dataset.openPlayer) openPlayer(el.dataset.openPlayer); };

// ---------- the spy names the location ----------
function openGuess() {
  const deck = new Set(state.game.deck);
  $('#guessGrid').innerHTML = LOCS.filter(l => deck.has(l.id)).map(l => `<button class="loc" data-guess="${l.id}">${esc(lang === 'ru' ? l.ru : l.en)}</button>`).join('');
  for (const b of $$('[data-guess]')) {
    b.onclick = async () => {
      if (!(await askConfirm({ title: t('spy.guessTitle'), text: t('spy.guessConfirm', { place: locName(b.dataset.guess) }), danger: true }))) return;
      $('#guessSheet').classList.add('hidden');
      send('spyGuess', { location: b.dataset.guess });
    };
  }
  $('#guessSheet').classList.remove('hidden');
}
// the round can end while the window is open
document.addEventListener('spy:table', () => { if (!['talk', 'final'].includes(state.game.round.stage)) $('#guessSheet').classList.add('hidden'); });
$('#guessClose').onclick = () => $('#guessSheet').classList.add('hidden');

// ---------- the clock ----------
function tick() {
  const el = $('#spyTimer');
  if (!el || !state || !state.game || !state.game.round) return;
  const r = state.game.round;
  const at = r.stage === 'talk' ? r.endsAt : r.stage === 'accuse' ? r.accusation.endsAt : r.stage === 'final' ? r.final.endsAt : null;
  if (!at) { el.textContent = ''; return; }
  const s = left(at);
  el.textContent = clock(s);
  el.classList.toggle('low', s <= 30);
}
setInterval(tick, 250);

// ---------- sounds on changes ----------
function fxOnState(prev, s) {
  if (!prev || !prev.game || !s.game || !s.game.round) return;
  const a = prev.game.round, b = s.game.round;
  if (a && b.stage !== a.stage && b.stage === 'reveal') Sounds.play('spy.reveal');
  if (a && b.n !== a.n) cardShown = false;
}

// ---------- leaderboard (this game's stats) ----------
let boardTab = 'wins';
let boardUsers = [];
async function openBoard() {
  const res = await api('leaderboard');
  if (!res.ok) return;
  boardUsers = res.users;
  $('#boardSheet').classList.remove('hidden');
  renderBoard();
}
function renderBoard() {
  for (const b of $$('[data-board]')) b.classList.toggle('active', b.dataset.board === boardTab);
  const metric = {
    wins: s => [s.wins, s.wins],
    points: s => [s.points, s.points],
    spy: s => [s.spyWins, `${s.spyWins}/${s.spyRounds}`],
    games: s => [s.games, s.games],
  }[boardTab];
  const rows = boardUsers.map(u => ({ u, m: metric(u.spyStats) })).filter(r => r.u.spyStats.games > 0).sort((a, b) => b.m[0] - a.m[0]);
  $('#boardList').innerHTML = rows.length ? rows.map(({ u, m }, i) => `
    <li class="board-row ${account && u.id === account.id ? 'me' : ''}" data-player="${u.id}">
      <span class="board-rank">${['🥇', '🥈', '🥉'][i] || `<span class="rank">${i + 1}</span>`}</span>
      ${avatar(u.username, u.avatar, u.equipped)}
      <span class="board-id"><b class="${nameCls(u.equipped)}">${esc(u.username)}</b><span class="muted small-text">${esc(t('spy.board.sub', { g: u.spyStats.games, w: u.spyStats.wins }))}</span></span>
      <span class="board-metric">${m[1]}</span>
    </li>`).join('') : `<p class="muted small-text">${esc(t('board.empty'))}</p>`;
  for (const row of $$('#boardList [data-player]')) row.onclick = () => openProfile(row.dataset.player, 'spy');
}
for (const b of $$('[data-board]')) b.onclick = () => { boardTab = b.dataset.board; renderBoard(); };
$('#boardBtn').onclick = openBoard;
$('#homeBoard').onclick = openBoard;
$('#boardClose').onclick = () => $('#boardSheet').classList.add('hidden');
for (const id of ['boardSheet', 'guessSheet']) $('#' + id).addEventListener('pointerdown', e => { if (e.target.id === id) $('#' + id).classList.add('hidden'); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') for (const id of ['boardSheet', 'guessSheet']) $('#' + id).classList.add('hidden'); });

applyStaticTranslations();
render();
