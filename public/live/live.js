'use strict';

// Draws the stream picture. The server sends it whole after every change (src/live.js: what is in it
// and what never is), and this page answers nothing. What only one game has is in a file of its own
// (mafia.js, spy.js, poker.js, kingdoms.js, tycoon.js):
//   banner() -> [title, line below]; seat(p) -> { cls, piece, votes, count, score, tags } of a player,
//   with { look, make } for something else than a piece: make() draws it again when `look` changes;
//   plate(p, seat) -> what stands before and after the name; chip(seat): a voter; middle(): what else
//   changes on the table; story() -> [[when, what, seat], ...], `seat`: whose colour it has; aside(): what else is beside the table;
//   moments(was): what to announce, compared with the picture before; token: the game's own thing;
//   colours: of the seats, if not the ones here; scale(n), space, rim(f, rx, ry): how big n players
//   are, the room a player needs over and under their place, and where they sit, if not on an ellipse;
//   placed(spots, k): everybody has got their place;
//   arrange(W, H, at): puts the players where they belong itself, once the game runs, if they don't sit round a table;
//   before(was, now) -> { wait, view }: another picture to show for `wait` ms first.
const GAMES = { mafia: MafiaPicture, spy: SpyPicture, poker: PokerPicture, kingdoms: KingdomsPicture, tycoon: TycoonPicture };

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
if (DICT[params.get('lang')]) { // only here: the player's own pages keep their language
  lang = params.get('lang');
  document.documentElement.lang = lang;
}

const stage = $('#stage');
// the colours of the seats and the piece are Mafia's own (public/app.js); [1]: the number on it
const SEATS = [['#f2402b', '#fff'], ['#0b9a5e', '#fff'], ['#ff7db3'], ['#ffb80f'], ['#45bdff'], ['#8b3df0', '#fff'], ['#ff8a1f'], ['#fff3dc'], ['#1b1530', '#fff'], ['#b4dc3c'], ['#9a5b33', '#fff'], ['#7d1535', '#fff']];
const PIECE = '<svg viewBox="0 0 40 64"><ellipse cx="20" cy="56" rx="17" ry="7" fill="#1b1530" opacity=".25"/><path d="M13 27h14l1 11c1 7 9 9 9 15 0 5-34 5-34 0 0-6 8-8 9-15z"/><path d="M3 53c0 5 34 5 34 0 0-1-.3-2-1-3-3 4-29 4-32 0-.7 1-1 2-1 3z" fill="#1b1530" opacity=".22"/><rect x="10" y="23" width="20" height="6" rx="3"/><circle cx="20" cy="13" r="11"/><circle cx="16" cy="9" r="3.4" fill="#fff" opacity=".5"/></svg>';

let view = null; // the picture as the server sent it
const game = () => GAMES[view.game];
let clockOff = 0; // the server's clock minus ours

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const paint = (e, seat) => { const all = game().colours || SEATS, [c, on = '#1b1530'] = all[seat % all.length]; e.style.setProperty('--seat', c); e.style.setProperty('--on', on); return e; };
const picture = src => { const img = el('img'); img.src = src; return img; };
const chip = seat => paint(el('span', 'chip', seat + 1), seat);
// a player without a number: their photo, or the first letter of the name, in their colour
function faceChip(seat) {
  const p = view.players.find(x => x.seat === seat), e = paint(el('span', 'chip face', p.avatar ? '' : [...p.name][0].toUpperCase()), seat);
  if (p.avatar) e.append(picture(p.avatar));
  return e;
}
const nameOf = seat => view.players.find(p => p.seat === seat)?.name || '';
function winnersText() {
  const names = view.winners.map(nameOf), all = names.join(', ');
  if (names.length === 1) return t('end.winner', { name: all });
  return all.length > 34 ? t('live.tie', { n: names.length }) : t('end.winners', { name: all });
}
const say = (e, text) => e.replaceChildren(...text.split(/\uE000(\d+)\uE001([^\uE002]*)\uE002/).map((part, i) => (i % 3 === 1 ? chip(part - 1) : i % 3 === 2 && part ? ` ${part}` : part)));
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
// Is some of the text outside of its element? scrollWidth is rounded, and half a pixel is enough for dots.
function cut(e) {
  const text = document.createRange(), box = e.getBoundingClientRect();
  text.selectNodeContents(e);
  return text.getBoundingClientRect().right > box.right + .05 || e.scrollHeight > e.clientHeight + 1;
}
function shrink(e, least = .89) { // 1.8rem become 1.6: 16 pixels of a 1080p picture
  e.style.fontSize = '';
  const size = parseFloat(getComputedStyle(e).fontSize);
  for (let k = .98; k >= least && cut(e); k -= .02) e.style.fontSize = `${k * size}px`;
}

// ---------- what is going on ----------
function drawBanner() {
  const [title, sub] = view.phase === 'lobby' ? [t(view.until ? 'live.starting' : 'live.lobby'), t('live.players', { n: view.players.length })] : game().banner();
  say($('#title'), title);
  say($('#sub'), sub);
  tick(); // with or without a clock: that decides how much room the texts have
  for (const id of ['#title', '#sub']) fit($(id), $('.banner > div:last-child').clientWidth, .4);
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
    const [piece, votes, count, plate, tags] = e.children, now = game().seat(p);
    e.className = ['seat', ...now.cls].filter(Boolean).join(' ');

    const look = now.look || now.piece || 'pawn';
    if (piece.dataset.look !== look) {
      piece.dataset.look = look;
      if (now.look) piece.replaceChildren(...now.make());
      else if (now.piece) piece.replaceChildren(picture(now.piece)); else piece.innerHTML = PIECE;
    }

    pile(votes, now.votes || []);
    count.textContent = now.count || '';
    const label = JSON.stringify([p.name, p.avatar, now.score]);
    if (plate.dataset.label !== label) {
      plate.dataset.label = label;
      const [before = [], after = []] = game().plate(p, now);
      plate.replaceChildren(...before, ...(p.avatar ? [picture(p.avatar)] : []), el('span', 'name', p.name), ...after);
    }
    const marks = [...(p.streamer ? [['on-air', t('live.streamer')]] : []), ...now.tags];
    tags.replaceChildren(...marks.map(([cls, text]) => el('span', `tag ${cls}`, text)));
  }
  game().middle();
  place();
}
// the voters' chips: one that is there already stays, so only a new one drops in
function pile(box, votes, keep = 0) {
  for (const c of [...box.children].slice(keep)) if (!votes.some(v => String(v.from) === c.dataset.from)) c.remove();
  for (const { from } of votes) {
    if (box.querySelector(`[data-from="${from}"]`)) continue;
    const c = game().chip(from);
    c.dataset.from = from;
    box.append(c);
  }
}

// The streamer's seat is the nearest one, the others follow clockwise, as in the game.
function part(seat) { // of the way round
  const at = f => Math.max(0, view.players.findIndex(f)), n = view.players.length;
  return ((at(p => p.seat === seat) - at(p => p.streamer) + n) % n) / n;
}
const angle = seat => Math.PI / 2 + part(seat) * Math.PI * 2;
const ellipse = (f, rx, ry) => { const a = Math.PI / 2 + f * Math.PI * 2; return [Math.cos(a) * rx, Math.sin(a) * ry]; };
function place() {
  const table = $('#table'), rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const W = table.clientWidth / rem, H = table.clientHeight / rem, n = view.players.length;
  const { scale, space: [over, under] = [11.4, 8.6], rim = ellipse, placed, arrange } = game();
  const at = (e, x, y) => { e.style.left = `${x}rem`; e.style.top = `${y}rem`; };
  if (arrange && view.phase !== 'lobby') return arrange(W, H, at);
  const k = scale ? scale(n) : n <= 6 ? 1.4 : n <= 8 ? 1.25 : n <= 10 ? 1.1 : 1; // with fewer players everyone is bigger
  const rx = W / 2 - 13.5 * k - 1, ry = (H - (over + under) * k) / 2, cy = over * k + ry;
  table.style.setProperty('--k', k);
  const spots = view.players.map(p => rim(part(p.seat), rx, ry));
  view.players.forEach((p, i) => {
    const [x, y] = spots[i], e = seats.get(p.seat);
    at(e, W / 2 + x, cy + y);
    e.style.zIndex = Math.round(cy + y);
    e.classList.toggle('right', x > .3 * rx);
    // a long name matters more than the picture beside it
    const name = e.querySelector('.name'), face = e.querySelector('.plate > img');
    const room = 23.9 - [...e.querySelectorAll('.plate > :not(img, .name, .under)')].reduce((sum, x) => sum + x.offsetWidth / rem + .8, 0); // a number or a score, with its gap
    name.style.fontSize = '';
    if (face) face.hidden = name.scrollWidth > (room - 5) * rem;
    fit(name, (face && !face.hidden ? room - 5 : room) * rem, .7);
  });
  const mat = $('.mat'), wide = (rx + 8 * k) * 2, high = (ry + 5 * k) * 2;
  at(mat, W / 2, cy);
  mat.style.width = `${wide}rem`;
  mat.style.height = `${high}rem`;
  mat.style.setProperty('--flat', high / wide); // how flat a round thing on the table looks
  for (const e of document.querySelectorAll('.centre')) at(e, W / 2, cy);
  placed?.(spots, k);
}

// ---------- beside the table: what happened so far ----------
const reachesCamera = e => e.getBoundingClientRect().bottom > innerHeight - innerWidth / 4 * 9 / 16; // its corner is a quarter of the width, 16:9
function drawAside() {
  $('#story').replaceChildren(...game().story().map(([when, what, seat]) => {
    const li = el('li');
    if (seat !== undefined) paint(li, seat);
    li.append(el('small', '', when), el('b'));
    say(li.lastChild, what);
    return li;
  }));
  const list = $('#story'); // the oldest go when it's too long
  while (list.children.length > 1 && reachesCamera(list)) list.firstChild.remove();
  game().aside?.();
}

// ---------- moments: a night begins, somebody is accused, somebody wins ----------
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
  if (stage.dataset.game !== view.game) {
    stage.dataset.game = view.game;
    for (const e of seats.values()) e.remove(); // other colours, other plates
    seats.clear();
    $('#skips').replaceChildren(); // Mafia's: who voted for nobody
    $('#felt').replaceChildren(); // Poker's: the board, the pot, the bets
    $('#town').replaceChildren(); // Tycoon's: the board, the pieces and what lies in the middle
    $('#heroes').replaceChildren(); // Kingdoms': the characters
    for (const img of document.querySelectorAll('#wait img, .token')) img.src = game().token;
    stopMoments();
    was = null;
  }
  drawSeats();
  drawBanner();
  drawAside();
  if (was) game().moments(was);
}
// the texts are fitted again when the picture or their letters change: a font loads when a text first needs it
const refit = () => { if (view) { game().middle(); place(); drawBanner(); drawAside(); } };
addEventListener('resize', refit);
document.fonts.ready.then(refit);
document.fonts.addEventListener('loadingdone', refit);

// ---------- the connection ----------
const socket = io('/live', { auth: { key: location.hash.slice(1) }, transports: ['websocket', 'polling'] });
let first = true, lostTimer = null, waiting = null;
function take(now) {
  clearTimeout(waiting);
  const was = view, early = now && was?.game === now.game && game().before?.(was, now);
  if (early) waiting = setTimeout(take, early.wait, now);
  view = early ? early.view : now;
  draw(was);
}
socket.on('picture', (now, serverNow, elsewhere) => {
  if (elsewhere) { view = null; stage.dataset.game = ''; } // another room, maybe of the same game: begin afresh
  if (now) for (const p of now.players) p.name = nameInLang(p.name);
  clockOff = serverNow - Date.now();
  take(now);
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
