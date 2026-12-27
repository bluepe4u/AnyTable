'use strict';

// Poker in the stream picture (live.js draws what is the same for every game). The words are the
// game's own (public/poker/poker-i18n.js).
const PokerPicture = (() => {
  const CHIPS = '/ds/stills/cut-chips.webp';
  const colours = [['#f2402b', '#fff'], ['#3d39d6', '#fff'], ['#ff7db3'], ['#ffb80f'], ['#45bdff'], ['#8b3df0', '#fff'], ['#ff8a1f'], ['#fff3dc'], ['#1b1530', '#fff']]; // as in the game (SEAT_PAINTS)
  const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
  const CHIP = [[1000, '#ffb80f'], [500, '#8b3df0'], [100, '#1b1530'], [25, '#3d39d6'], [5, '#f2402b'], [0, '#45bdff']];

  const num = n => Math.round(n).toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-US');
  const brief = n => (n < 1e5 ? num(n) : n < 1e6 ? `${Math.floor(n / 1000)}K` : `${(Math.floor(n / 1e4) / 100).toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-US')}M`); // on the felt; the player's tag has all of it
  const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n));
  const handName = ({ key, params }) => t(key, pkNameParams(params));
  // beside the cards themselves: "Full house" without its ranks
  const handShort = name => (/\.(high|pair)$/.test(name.key) ? handName(name) : t(name.key.replace('pk.h.', 'pk.cat.')));

  // who took how much; the same players with several pots make one line
  function wins(pots) {
    const lines = [];
    for (const p of pots) {
      const same = lines.find(x => x.winners.join() === p.winners.join());
      if (same) same.amount += p.amount; else lines.push({ ...p });
    }
    return lines.map(({ winners, amount }) => {
      if (winners.length > 2) return t('live.poker.split', { n: winners.length, amount: num(amount) });
      return t(winners.length > 1 ? 'pk.b.split' : 'pk.b.wins', { name: winners.map(nameOf).join(', '), n: num(amount) });
    });
  }

  function banner() {
    const { phase, end } = view;
    if (phase === 'ended') return [winnersText(), [t('pk.w.ended'), view.biggest && t('pk.biggest', { n: num(view.biggest.amount), name: nameOf(view.biggest.seat), hand: view.biggest.n })].filter(Boolean).join(' · ')];
    if (phase === 'break') return [t('live.poker.break'), t(view.paused ? 'pk.w.paused' : 'pk.w.players')];
    const { sb, bb, ante } = view.blinds, hand = t('pk.handN', { n: view.n });
    if (phase === 'done') {
      const [first, ...more] = wins(end.pots);
      return [first, [hand, end.uncontested ? t('live.poker.folded') : handName(end.name), ...more.slice(0, 1)].join(' · ')];
    }
    const now = [hand, t(`pk.street.${view.street}`), t('pk.blinds', { sb: num(sb), bb: num(bb) }), ante && t('pk.ante', { n: num(ante) })].filter(Boolean).join(' · ');
    return [phase === 'betting' ? t('live.poker.move', { name: nameOf(view.turn) }) : t(phase === 'show' ? 'live.poker.show' : 'pk.b.allin'), now];
  }

  // ---------- a player: their cards, or the piece while they have none ----------
  function card(c) {
    const e = el('div', c ? `card s-${c[1]}` : 'card back');
    if (!c) return e;
    e.dataset.card = c;
    e.append(el('b', '', c[0] === 'T' ? '10' : c[0]), el('span', '', SUIT[c[1]]));
    return e;
  }
  function seat(p) {
    const { phase, turn, winners } = view, { hand } = p, tags = [], done = phase === 'done';
    const broke = p.stack === 0 && (!hand || done), away = p.away || (broke && 'busted'), allIn = hand?.allIn && !done && !hand.folded;
    if (away && phase !== 'ended' && !(done && hand)) tags.push(['', t(`pk.s.${away}`)]);
    else if (!p.online && phase !== 'ended') tags.push(['', t('tag.offline')]);
    if (done && hand?.name) tags.push([hand.won ? 'gold' : '', handShort(hand.name)]);
    else if (hand?.did && !done && phase !== 'show') tags.push([`a-${hand.did.a}`, t(`pk.a.${hand.did.a}`, { n: num(hand.did.n) })]);
    const cards = hand && (hand.cards || !hand.folded) && (hand.cards || [null, null]);
    return {
      cls: [phase !== 'lobby' && 'tall', phase === 'betting' && turn === p.seat && 'acting', cards ? 'holds' : phase !== 'lobby' && phase !== 'ended' && 'laid', (winners?.includes(p.seat) || (done && hand?.won)) && 'won'],
      look: cards && `${view.n} ${cards}`, make: () => cards.map(card), tags,
      score: phase === 'lobby' ? '' : phase === 'ended' ? signed(p.net) : Number.isFinite(hand?.chance) ? `${Math.round(hand.chance * 100)}%`
        : allIn ? t('pk.s.allIn') : done && hand?.net > 0 ? signed(hand.net) : num(p.stack),
    };
  }
  function plate(p, { score }) {
    const good = score[0] === '+' || (score.endsWith('%') && p.hand.chance >= .5), all = score === t('pk.s.allIn');
    return [[], score ? [el('span', `score under${good ? ' up' : all ? ' all' : ''}`, score)] : []];
  }

  // ---------- the middle: the board, the pot, the bets, the dealer's button ----------
  const chips = n => { const e = el('i', 'chips'); e.style.setProperty('--c', CHIP.find(([least]) => n >= least)[1]); return e; };
  const put = (e, x, y) => { e.style.left = `${x}rem`; e.style.top = `${y}rem`; };
  function middle() {
    const felt = $('#felt'), { phase, end, rabbit, button } = view, open = !!view.board, done = phase === 'done';
    if (!open) return felt.replaceChildren();
    if (!felt.firstChild) {
      const board = el('div', 'board');
      board.append(...Array.from({ length: 5 }, () => el('div', 'slot')));
      felt.append(el('div', 'note'), board, el('div', 'pot'), el('div', 'dealer', 'D'));
    }
    const [note, board, pot] = felt.children;
    const label = end?.labels[0];
    note.textContent = !done ? '' : label ? t(label.key, { name: nameOf(label.seat), other: nameOf(label.other), pct: label.pct }) : rabbit ? t('pk.b.rabbit', { name: nameOf(rabbit.by) }) : '';

    const cards = [...view.board, ...(rabbit?.cards || [])];
    [...board.children].forEach((slot, i) => {
      if ((slot.dataset.is || '') !== (cards[i] || '')) { slot.dataset.is = cards[i] || ''; slot.replaceChildren(...(cards[i] ? [card(cards[i])] : [])); }
      slot.className = ['slot', i >= view.board.length && cards[i] && 'rabbit', phase === 'runout' && i === 4 && view.board.length === 4 && 'waiting'].filter(Boolean).join(' ');
    });

    const say = done ? (end.name && !note.textContent ? handName(end.name) : '') : view.pot ? `${t('pk.pot')} ${num(view.pot)}` : '';
    pot.className = done ? 'pot named' : 'pot';
    if (pot.dataset.is !== say) {
      pot.dataset.is = say;
      pot.replaceChildren(...(!say ? [] : done ? [say] : [chips(view.pot), t('pk.pot'), el('b', '', num(view.pot))]));
    }
    // the side pots, once the bets of this street are in the middle
    pot.querySelector('small')?.remove();
    if (view.pots.length > 1 && view.pots.reduce((a, b) => a + b) === view.pot) {
      const [main, ...side] = view.pots.map(num);
      pot.append(el('small', '', `${t('pk.mainPot', { n: main })} · ${side.length > 1 ? t('live.poker.sides', { n: side.join(' + ') }) : t('pk.sidePot', { n: side[0] })}`));
    }

    for (const p of view.players) {
      let bet = felt.querySelector(`[data-bet="${p.seat}"]`);
      const n = p.hand?.bet || 0;
      if (!n) { bet?.remove(); continue; }
      if (!bet) { bet = el('div', 'bet'); bet.dataset.bet = p.seat; felt.append(bet); }
      if (bet.dataset.is !== String(n)) { bet.dataset.is = n; bet.replaceChildren(chips(n), el('b', n > 9999 && n < 1e5 ? 'long' : '', brief(n))); }
    }
    felt.querySelector('.dealer').hidden = button === null;
    // at the end of a hand the cards that won stand out
    for (const c of document.querySelectorAll('#table .card')) {
      c.classList.toggle('lit', !!done && end.lit.includes(c.dataset.card));
      c.classList.toggle('dim', !!done && end.lit.length > 0 && !end.lit.includes(c.dataset.card));
    }
  }

  // ---------- where things are ----------
  // Players sit round the edge of a long table, the same distance from each other.
  function rim(f, A, B) { // from the middle of the near side, clockwise
    const long = Math.max(0, A - B), arc = Math.PI * B, way = f * (4 * long + 2 * arc); // two straight sides and two half circles
    const on = (d, side) => [side * -(long + Math.sin(d / B) * B), side * Math.cos(d / B) * B];
    if (way <= long) return [-way, B];
    if (way < long + arc) return on(way - long, 1);
    if (way <= 3 * long + arc) return [way - 2 * long - arc, -B];
    if (way < 3 * long + 2 * arc) return on(way - 3 * long - arc, -1);
    return [4 * long + 2 * arc - way, B];
  }
  // A bet lies between its player and the board, as near to the player as it gets without covering
  // a name, a card, the pot or another bet. Counted for the biggest names and bets, so that nothing
  // jumps when a text changes.
  const BOARD_Y = -3, BOARD = [-26, BOARD_Y - 6.8, 26, BOARD_Y + 6.8], POT = [-19, BOARD_Y + 6.8, 19, BOARD_Y + 15];
  const hits = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  function betPlaces(spots, k) {
    const taken = [BOARD, POT, ...spots.flatMap(([x, y]) => [[x - 13.5 * k, y, x + 13.5 * k, y + 10.6 * k], [x - 7.8 * k, y - 11.2 * k, x + 7.8 * k, y],
      [x + (x > .5 ? 9.6 : -9.6) * k - 2.2, y - 2.4 * k - 2.2, x + (x > .5 ? 9.6 : -9.6) * k + 2.2, y - 2.4 * k + 2.2]])];
    const A = Math.max(...spots.map(([x]) => Math.abs(x)), 40), B = Math.max(...spots.map(([, y]) => Math.abs(y)));
    return spots.map(([x, y]) => {
      const from = [x, y - 1], to = [0, BOARD_Y], far = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1, [dx, dy] = [(to[0] - from[0]) / far, (to[1] - from[1]) / far];
      let best = null;
      for (let d = 0; d <= far; d++) {
        for (let aside = -34; aside <= 34; aside++) {
          const at = [from[0] + dx * d - dy * aside, from[1] + dy * d + dx * aside], cost = d + Math.abs(aside) * 1.2;
          if ((!best || cost < best.cost) && Math.abs(at[0]) < A * .75 && Math.abs(at[1]) < B * .68 && !taken.some(b => hits([at[0] - 6.8, at[1] - 2.4, at[0] + 6.8, at[1] + 2.4], b))) best = { at, cost };
        }
      }
      const at = best?.at || [x * .5, y * .5];
      taken.push([at[0] - 6.8, at[1] - 2.4, at[0] + 6.8, at[1] + 2.4]);
      return at;
    });
  }
  let places = { key: '', bets: [] };
  function placed(spots, k) { // spots: of the players in the order they sit, from the middle of the table
    const felt = $('#felt'), key = JSON.stringify([spots, k]);
    if (!felt.firstChild) return;
    if (places.key !== key) places = { key, bets: betPlaces(spots, k) };
    view.players.forEach((p, i) => {
      const bet = felt.querySelector(`[data-bet="${p.seat}"]`), [x, y] = spots[i];
      if (bet) put(bet, ...places.bets[i]);
      if (p.seat === view.button) put(felt.querySelector('.dealer'), x + (x > .5 ? 9.6 : -9.6) * k, y - 2.4 * k);
    });
  }

  // The last cards turn over first, and only then the pot goes to the winner. The streamer's own page
  // waits as long (renderTable() in public/poker/poker.js), so the viewers don't know it earlier.
  let turned = { n: 0, at: 0 };
  function before(was, now) {
    if (now.phase !== 'done' || now.end.uncontested || !['betting', 'runout', 'show'].includes(was.phase) || was.n !== now.n) return null;
    if (was.phase !== 'show' || turned.n !== now.n) turned = { n: now.n, at: performance.now() + (was.phase === 'runout' ? 1700 : 1100) };
    const wait = turned.at - performance.now();
    return wait <= 0 ? null : { wait, view: { ...now, phase: 'show', end: null, story: was.story, players: now.players.map(p => (p.hand ? { ...p, stack: p.stack - p.hand.won, hand: { ...p.hand, chance: was.players.find(x => x.seat === p.seat)?.hand?.chance } } : p)) } };
  }

  function moments(was) {
    const { phase } = view;
    if (phase === 'lobby') return stopMoments();
    if (phase === was.phase) return;
    if (was.phase === 'lobby' && view.n === 1) moment({ over: t('pk.blinds', { sb: num(view.blinds.sb), bb: num(view.blinds.bb) }), title: t('live.poker.begins'), picture: CHIPS, for: 2500 });
    if (phase === 'ended') {
      stopMoments();
      moment({ over: t('pk.w.ended'), title: winnersText(), ...(view.winners.length === 1 ? { player: { seat: view.winners[0] } } : { picture: CHIPS }), confetti: ['#ff5a3c', '#ffc21a', '#fff3dc', '#8b3df0'], for: 6000 });
    }
  }

  return {
    token: CHIPS, colours, banner, seat, plate, middle, moments, before, rim, placed,
    scale: n => (n <= 6 ? 1.18 : 1.1), space: [10.8, 11],
    story: () => (view.story || []).map(h => [`${lang === 'ru' ? '№' : '#'}${h.n}`, `${wins(h.pots)[0]}${h.name ? ` · ${handShort(h.name)}` : ''}`]),
  };
})();
