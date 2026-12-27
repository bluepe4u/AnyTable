'use strict';

// Draws the stream picture. The server sends it whole after every change (src/live.js: what is in it
// and what never is), and this page answers nothing.

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
if (DICT[params.get('lang')]) { // only here: the player's own pages keep their language
  lang = params.get('lang');
  document.documentElement.lang = lang;
}

const stage = $('#stage');
// the colours of the seats and the piece are the game's own (public/app.js); [1]: the number on it
const SEATS = [['#f2402b', '#fff'], ['#0b9a5e', '#fff'], ['#ff7db3'], ['#ffb80f'], ['#45bdff'], ['#8b3df0', '#fff'], ['#ff8a1f'], ['#fff3dc'], ['#1b1530', '#fff'], ['#b4dc3c'], ['#9a5b33', '#fff'], ['#7d1535', '#fff']];
const PIECE = '<svg viewBox="0 0 40 64"><ellipse cx="20" cy="56" rx="17" ry="7" fill="#1b1530" opacity=".25"/><path d="M13 27h14l1 11c1 7 9 9 9 15 0 5-34 5-34 0 0-6 8-8 9-15z"/><path d="M3 53c0 5 34 5 34 0 0-1-.3-2-1-3-3 4-29 4-32 0-.7 1-1 2-1 3z" fill="#1b1530" opacity=".22"/><rect x="10" y="23" width="20" height="6" rx="3"/><circle cx="20" cy="13" r="11"/><circle cx="16" cy="9" r="3.4" fill="#fff" opacity=".5"/></svg>';
const rolePicture = role => `/ds/stills/role-${{ don: 'mafia', sheriff: 'cop' }[role] || role}.webp`;
const TEAM = role => (['mafia', 'don'].includes(role) ? 'mafia' : 'town');

let view = null; // the picture as the server sent it
let clockOff = 0; // the server's clock minus ours

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const paint = (e, seat) => { const [c, on = '#1b1530'] = SEATS[seat % SEATS.length]; e.style.setProperty('--seat', c); e.style.setProperty('--on', on); return e; };
const picture = src => { const img = el('img'); img.src = src; return img; };
const chip = seat => paint(el('span', 'chip', seat + 1), seat);
const nameOf = seat => view.players.find(p => p.seat === seat)?.name || '';
// In the competitive game a name in a text comes with the seat's number (clubName() in i18n.js):
// here that is the same round number as on the seat.
const who = seat => clubName({ n: seat + 1, name: nameOf(seat) });
const say = (e, text) => e.replaceChildren(...text.split(/\uE000(\d+)\uE001([^\uE002]*)\uE002/).map((part, i) => (i % 3 === 1 ? chip(part - 1) : i % 3 === 2 && part ? ` ${part}` : part)));
const short = list => (list.length > 1 ? list.map(x => ({ n: x.n, name: '' })) : list); // several players at once: only their numbers
// A longer text gets smaller letters, and only then an ellipsis. Letters don't shrink evenly on every
// machine (hinting rounds their widths), so it's measured again after each step.
function fit(e, room, least = .6) {
  e.style.fontSize = '';
  const size = parseFloat(getComputedStyle(e).fontSize);
  for (let k = 1; k > least && e.scrollWidth > room;) {
    k = Math.max(least, k * room / e.scrollWidth * .99);
    e.style.fontSize = `${k * size}px`;
  }
}

// ---------- what is going on ----------
function banner() {
  if (view.club) return clubBanner(view.club);
  const { phase, players } = view, alive = players.filter(p => p.alive).length;
  if (phase === 'lobby') return view.until ? [t('live.starting'), t('live.players', { n: players.length })] : [t('live.lobby'), t('live.players', { n: players.length })];
  if (phase === 'night') return [t('night.sleeps'), `${t('phase.night', { n: view.day })} · ${t('live.guess')}`];
  if (phase === 'speech') return [nameOf(view.speaker), `${t('live.day', { n: view.day })} · ${t('speech.now')}${view.next === null ? '' : ` · ${t('live.next', { name: nameOf(view.next) })}`}`];
  if (phase === 'vote') return [t('vote.title'), `${t('live.day', { n: view.day })} · ${t('live.voted', { n: view.votes.length, total: alive })}`];
  return [t(`end.${view.winner}`), t('end.revealed')];
}

function clubBanner({ step, silent, again, called, news, leave }) {
  const { day, speaker, next } = view, all = seats => clubNames(short(seats.map(s => ({ n: s + 1, name: nameOf(s) }))));
  const now = t(`club.phase.${step === 'vote' && again ? 'defence' : step}`, { n: day }), then = Number.isInteger(next) ? ` · ${t('live.next', { name: who(next) })}` : '';
  switch (step) {
    case 'deal': return [now, t('club.deal.watch')];
    case 'plan': return [now, t('club.plan.others')];
    case 'shot': case 'checks': return [t('night.sleeps'), `${now} · ${t('live.guess')}`];
    case 'vote': return [t('club.vote.call', { who: who(called) }), now];
    case 'lift': return [t('club.lift.title', { who: all(leave) }), now];
    case 'news': return [t(`club.news.${news.kind}${news.why ? `.${news.why}` : ''}`, { who: all(news.who) }), t(['killed', 'miss'].includes(news.kind) ? 'club.phase.shot' : 'club.phase.vote', { n: day })];
    case 'speech': return [who(speaker), `${t('live.day', { n: day })} · ${t(silent ? 'club.silent.now' : 'speech.now')}${then}`];
    default: return [who(speaker), `${now}${then}`]; // defence, last words, best move
  }
}

function drawBanner() {
  const [title, sub] = banner();
  say($('#title'), title);
  say($('#sub'), sub);
  for (const id of ['#title', '#sub']) fit($(id), $('.banner > div:last-child').clientWidth, .4);
  tick();
}

function tick() {
  if (!view) return;
  const clock = $('.clock'), left = view.until ? Math.max(0, Math.ceil((view.until - Date.now() - clockOff) / 1000)) : null;
  clock.classList.toggle('none', left === null);
  if (left === null) return;
  $('#clock').textContent = view.phase === 'lobby' ? left : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  clock.classList.toggle('low', left <= 10 && view.phase !== 'lobby');
  clock.style.setProperty('--p', Math.min(1, left / (view.seconds || 5)));
}
setInterval(tick, 250);

// ---------- the table ----------
// Seats stay the same elements from picture to picture, so a piece moves, falls and grows
// instead of jumping.
const seats = new Map();
function drawSeats() {
  for (const [seat, e] of seats) if (!view.players.some(p => p.seat === seat)) { e.remove(); seats.delete(seat); }
  for (const p of view.players) {
    let e = seats.get(p.seat);
    if (!e) {
      e = paint(el('div', 'seat'), p.seat);
      e.append(el('div', 'piece'), el('div', 'votes'), el('div', 'count'), el('div', 'plate'), el('div', 'tags'));
      $('#table').append(e);
      seats.set(p.seat, e);
    }
    const [piece, votes, count, plate, tags] = e.children;
    e.className = ['seat', p.alive ? '' : 'out', (view.club?.called ?? (view.phase === 'speech' ? view.speaker : null)) === p.seat ? 'speaking' : '', view.winner && TEAM(p.role) === view.winner ? 'won' : ''].filter(Boolean).join(' ');

    const look = p.role || 'pawn';
    if (piece.dataset.look !== look) {
      piece.dataset.look = look;
      if (p.role) piece.replaceChildren(picture(rolePicture(p.role))); else piece.innerHTML = PIECE;
    }

    const got = (view.votes || []).filter(v => v.to === p.seat);
    pile(votes, got);
    count.textContent = got.length || '';
    const label = JSON.stringify([p.name, p.avatar]);
    if (plate.dataset.label !== label) {
      plate.dataset.label = label;
      plate.replaceChildren(chip(p.seat), ...(p.avatar ? [picture(p.avatar)] : []), el('span', 'name', p.name));
    }
    const marks = [];
    if (p.streamer) marks.push(['on-air', t('live.streamer')]);
    if (p.role) marks.push([TEAM(p.role), t(`role.${p.role}`)]);
    else if (!p.alive) marks.push(['', t('tag.dead')]);
    else if (view.club?.nominated.includes(p.seat) && view.phase !== 'night') marks.push(['', t('club.seat.nominated')]);
    if (p.alive && !p.online && view.phase !== 'ended') marks.push(['', t('tag.offline')]);
    tags.replaceChildren(...marks.map(([cls, text]) => el('span', `tag ${cls}`, text)));
  }
  const skips = $('#skips'), skipped = (view.votes || []).filter(v => v.to === 'skip');
  if (!skipped.length) skips.replaceChildren();
  else {
    if (!skips.firstChild) skips.append(el('b', '', t('vote.skip')));
    pile(skips, skipped, 1);
  }
  place();
}
// the voters' chips: one that is there already stays, so only a new one drops in
function pile(box, votes, keep = 0) {
  for (const c of [...box.children].slice(keep)) if (!votes.some(v => String(v.from) === c.dataset.from)) c.remove();
  for (const { from } of votes) {
    if (box.querySelector(`[data-from="${from}"]`)) continue;
    const c = chip(from);
    c.dataset.from = from;
    box.append(c);
  }
}

// The streamer's seat is the nearest one, the others follow clockwise, as in the game.
function place() {
  const table = $('#table'), rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const W = table.clientWidth / rem, H = table.clientHeight / rem, n = view.players.length;
  const k = n <= 6 ? 1.4 : n <= 8 ? 1.25 : n <= 10 ? 1.1 : 1; // with fewer players everyone is bigger
  const rx = W / 2 - 13.5 * k - 1, ry = (H - 20 * k) / 2, cy = 11.4 * k + ry;
  table.style.setProperty('--k', k);
  const at = (e, x, y) => { e.style.left = `${x}rem`; e.style.top = `${y}rem`; };
  const mine = Math.max(0, view.players.findIndex(p => p.streamer));
  view.players.forEach((p, i) => {
    const a = Math.PI / 2 + ((i - mine + n) % n) / n * Math.PI * 2, e = seats.get(p.seat), y = cy + Math.sin(a) * ry;
    at(e, W / 2 + Math.cos(a) * rx, y);
    e.style.zIndex = Math.round(y);
    e.classList.toggle('right', Math.cos(a) > .3);
    // a long name matters more than the picture beside it
    const name = e.querySelector('.name'), face = e.querySelector('.plate img'), room = 23.9 - 4.5;
    name.style.fontSize = '';
    if (face) face.hidden = name.scrollWidth > (room - 5) * rem;
    fit(name, (face && !face.hidden ? room - 5 : room) * rem, .7);
  });
  const mat = $('.mat');
  at(mat, W / 2, cy);
  mat.style.width = `${(rx + 8 * k) * 2}rem`;
  mat.style.height = `${(ry + 5 * k) * 2}rem`;
  at($('#skips'), W / 2, cy);
}

// ---------- what happened so far ----------
const happened = e => t({ 'log.morningKilled': 'live.killed', 'log.morningNobody': 'live.nobodyDied', 'log.votedOut': 'live.votedOut', 'log.noneVotedOut': 'live.nobodyOut' }[e.key] || e.key, { ...e.params, who: short(e.params.who || []) });
const NIGHT = ['log.morningKilled', 'log.morningNobody', 'club.log.killed', 'club.log.miss'];
const whenOf = e => t(!e.day ? 'club.phase.plan' : NIGHT.includes(e.key) ? 'phase.night' : 'live.day', { n: e.day }); // day 0: before the first day of a competitive game
function drawStory() {
  $('#story').replaceChildren(...view.story.map(e => {
    const li = el('li');
    li.append(el('small', '', whenOf(e)), el('b'));
    say(li.lastChild, happened(e));
    return li;
  }));
  // the oldest go when the list would reach the camera's corner
  const list = $('#story'), floor = innerHeight - innerWidth / 4 * 9 / 16;
  while (list.children.length > 1 && list.getBoundingClientRect().bottom > floor) list.firstChild.remove();
}

// ---------- moments: a night begins, somebody is out, somebody wins ----------
const queue = [];
let playing = null;
function moment(card) {
  queue.push(card);
  if (!playing) next();
}
function next() {
  const card = queue.shift();
  if (!card) { playing = null; return; }
  const box = $('#moment'), [art, text] = $('.moment-card').children, [p, h2, b] = text.children;
  if (card.picture) art.replaceChildren(picture(card.picture));
  else if (card.player) paint(art, card.player.seat).innerHTML = PIECE;
  else art.replaceChildren();
  p.textContent = card.over;
  say(h2, card.title);
  b.textContent = card.sub || '';
  box.classList.add('on');
  if (card.confetti) confetti(card.confetti);
  playing = setTimeout(() => {
    box.classList.remove('on');
    playing = setTimeout(next, 450);
  }, card.for);
}
function stopMoments() {
  clearTimeout(playing);
  playing = null;
  queue.length = 0;
  $('#moment').classList.remove('on');
}
function confetti(colors) {
  for (let i = 0; i < 70; i++) {
    const c = el('i', 'confetti');
    c.style.cssText = `left:${Math.random() * 100}%;background:${colors[i % colors.length]};--r:${Math.random() * 1400 - 700}deg;animation-duration:${2.6 + Math.random() * 2.4}s;animation-delay:${Math.random() * .8}s`;
    c.onanimationend = () => c.remove();
    stage.append(c);
  }
}
function moments(was) {
  if (view.phase === 'lobby' || view.story.length < was.story.length) return stopMoments();
  if (was.phase !== 'lobby' && view.story.length && JSON.stringify(view.story.at(-1)) !== JSON.stringify(was.story.at(-1))) {
    const e = view.story.at(-1), { role, name, n, who: list } = e.params, one = list?.length === 1 ? list[0] : { n, name };
    moment({ over: e.key.startsWith('log.morning') ? t('fx.morning', { n: e.day }) : whenOf(e), title: happened(e), sub: role && t(`role.${role}`), picture: role && rolePicture(role), player: view.players.find(p => (e.key.startsWith('club.') ? p.seat === one.n - 1 : p.name === one.name)), for: 4500 });
  }
  if (view.phase === was.phase) return;
  if (view.phase === 'night') moment({ over: t(view.club ? `club.phase.${view.club.step}` : 'phase.night', { n: view.day }), title: t('night.sleeps'), picture: '/ds/stills/cut-moon.webp', for: 3000 });
  if (view.phase === 'ended') moment({ over: t('phase.ended'), title: t(`end.${view.winner}`), picture: view.winner === 'draw' ? '/ds/stills/cut-hat.webp' : rolePicture(view.winner === 'mafia' ? 'mafia' : 'citizen'), confetti: view.winner === 'draw' ? null : view.winner === 'mafia' ? ['#ff5a3c', '#1b1530', '#fff3dc'] : ['#ffc21a', '#0b9a5e', '#fff3dc', '#45bdff'], for: 6000 });
}

// ---------- all of it ----------
function card(phase, title, sub) {
  stopMoments();
  stage.dataset.phase = phase;
  $('#wait h1').textContent = title;
  $('#wait p').textContent = sub;
}
function draw(was) {
  if (!view) return card('wait', t('live.wait'), 'houseruled.com');
  i18nVariant = view.family ? 'family' : null;
  stage.dataset.phase = view.phase;
  drawSeats();
  drawBanner();
  drawStory();
  if (was) moments(was);
}
// the texts are fitted again when the picture or their letters change: a font loads when a text first needs it
const refit = () => { if (view) { place(); drawBanner(); drawStory(); } };
addEventListener('resize', refit);
document.fonts.ready.then(refit);
document.fonts.addEventListener('loadingdone', refit);

// ---------- the connection ----------
const socket = io('/live', { auth: { key: location.hash.slice(1) }, transports: ['websocket', 'polling'] });
let first = true, lostTimer = null;
socket.on('picture', (now, serverNow) => {
  const was = view;
  view = now;
  if (view) for (const p of view.players) p.name = nameInLang(p.name);
  clockOff = serverNow - Date.now();
  draw(was);
});
socket.on('connect', () => {
  clearTimeout(lostTimer);
  $('#lost').textContent = '';
  if (!first) newVersion();
  first = false;
});
socket.on('disconnect', why => {
  lostTimer = setTimeout(() => { $('#lost').textContent = t('ui.reconnecting'); }, 4000);
  if (why === 'io server disconnect') socket.connect(); // the link was replaced: the server says so now
});
socket.on('connect_error', e => {
  if (e.message === 'gone') { view = null; card('gone', t('live.gone'), t('live.goneHint')); }
  if (e.message === 'full') setTimeout(() => socket.connect(), 20000);
});
// OBS keeps this page open for days. After the site was updated it loads itself again.
const filesOf = html => (html.match(/(?:src|href)="[^"]+\?v=\w+/g) || []).join();
const loaded = fetch(location.pathname).then(r => r.text()).then(filesOf, () => null);
async function newVersion() {
  const now = await fetch(location.pathname, { cache: 'no-store' }).then(r => (r.ok ? r.text() : '')).then(filesOf, () => null);
  if (now && await loaded && now !== await loaded) location.reload();
}

draw();
