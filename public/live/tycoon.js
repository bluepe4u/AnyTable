'use strict';

// Tycoon in the stream picture (live.js draws what is the same for every game). While it's played there
// is no round table: the whole board with the pieces, everyone's money beside it, and in the middle of
// the board what it's about right now, a street, an auction, a deal, a card. The words are the game's own
// (public/i18n.js), and so are the drawings (../tycoon/art.js).
const TycoonPicture = (() => {
  const TOWN = '/ds/stills/cut-town.webp';
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  const number = n => Math.round(n).toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-US');
  const money = n => (lang === 'ru' ? `${number(n)} ₽` : `$${number(n)}`);
  const brief = n => (n < 1000 ? String(n) : lang === 'ru' ? `${String(+(n / 1000).toFixed(1)).replace('.', ',')}к` : `${+(n / 1000).toFixed(1)}k`); // on the board
  const player = seat => view.players.find(p => p.seat === seat);
  const street = i => view.board[i][lang === 'ru' ? 'ru' : 'en'], short = i => view.board[i][lang === 'ru' ? 'shortRu' : 'shortEn'].replaceAll('\u00ad', '');
  const setOf = ({ group, type }) => view.board.flatMap((x, i) => (x.type === type && x.group === group ? [i] : []));
  const colour = sq => `g-${sq.group || sq.type}`;
  const drawing = svg => { const e = el('span', 'drawing'); e.innerHTML = svg; return e; };
  const artOf = i => ({ go: ART.arrow, jail: ART.ropes, parking: ART.tent, gotojail: ART.form, chance: ART.chance, chest: ART.chest, railway: ART.train, tax: i === 4 ? ART.broom : ART.fountain, utility: i === 12 ? ART.windmill : ART.watertower })[view.board[i].type];

  function banner() {
    const { phase, turn, round, rounds, dice, trip, winners, debt, auction, deals } = view, now = t('mono.round', { n: rounds ? `${round} / ${rounds}` : round });
    if (phase === 'ended') return [winners.length ? winnersText() : t('end.over'), [t('end.over'), t('mono.sum.rounds', { n: round })].join(' · ')];
    const say = (title, ...more) => [title, [now, ...more].filter(Boolean).join(' · ')], rolled = dice && t('live.tycoon.rolled', { a: dice.dice[0], b: dice.dice[1] });
    if (trip) return say(t('live.tycoon.moves', { name: nameOf(view.move.seat) }), dice?.seat === view.move.seat && rolled);
    if (phase === 'auction') return say(t('mono.auctionTitle', { square: street(auction.square) }));
    if (phase === 'debt') return say(t('mono.waitDebt', { name: nameOf(debt.seat), amount: number(debt.amount) }));
    if (phase === 'deal') { const { from, to } = deals.at(-1); return say(t('mono.deal.offer', { from: nameOf(from), to: nameOf(to) }), deals.length > 1 && t('live.tycoon.more', { n: deals.length - 1 })); }
    const name = nameOf(turn.seat), { queue } = player(turn.seat);
    if (phase === 'roll') return say(t('mono.now.waitRoll', { name }), turn.again ? t('live.tycoon.again') : queue && t('mono.inJail', { n: queue }));
    if (phase === 'buy') return say(t('mono.now.waitBuy', { name, square: short(turn.offer) }), rolled);
    return say(t(phase === 'end' ? 'mono.now.waitEnd' : 'mono.now.waitPick', { name }), rolled);
  }

  // ---------- a player: their money and their streets ----------
  function seat(p) {
    const { phase, turn, winners, trip } = view, tags = [];
    if (phase === 'lobby') return { cls: [], tags: p.online ? [] : [['', t('tag.offline')]], score: '' };
    const over = phase === 'ended', acting = !over && (trip ? view.move.seat : view.debt?.seat ?? turn.seat) === p.seat;
    if (over) tags.push([p.place === 1 ? 'gold' : '', t('mono.place', { n: p.place })]);
    if (p.out) tags.push(['', t('mono.bankrupt')]); else if (!over && p.queue) tags.push(['', t('mono.jail')]);
    if (!p.online && !p.left && !over) tags.push(['', t('tag.offline')]);
    return {
      cls: ['purse', acting && 'acting', p.out && 'broke', winners?.includes(p.seat) && 'won'],
      look: 'purse', make: () => [el('div', 'sets')], tags, count: p.out ? '' : money(over ? p.worth : p.cash), score: 'purse',
    };
  }
  const plate = (p, { score }) => (score && !p.avatar ? [[faceChip(p.seat)]] : []);
  const owned = seat => view.board.flatMap((sq, i) => (sq.owner === seat ? [i] : []));

  // one tab for each street, the colours together; a whole colour has a frame
  function sets(p) {
    const box = seats.get(p.seat).querySelector('.sets'), mine = owned(p.seat), look = JSON.stringify(mine.map(i => [i, view.board[i].mortgaged]));
    if (box.dataset.look === look) return;
    box.dataset.look = look;
    const kinds = new Map();
    for (const i of mine) { const kind = colour(view.board[i]); kinds.set(kind, [...(kinds.get(kind) || []), i]); }
    box.replaceChildren(...[...kinds].map(([kind, all]) => {
      const e = el('span', `set ${kind}${all.length === setOf(view.board[all[0]]).length ? ' whole' : ''}`);
      e.append(...all.map(i => el('i', view.board[i].mortgaged ? 'mortgaged' : '')));
      return e;
    }));
  }

  // ---------- the board, 85 rem wide ----------
  const EDGE = 1.6, CORNER = 10.2, CELL = 6.6, GAP = .2; // as in live.css
  const track = k => (k === 1 ? EDGE + CORNER / 2 : k === 11 ? 85 - EDGE - CORNER / 2 : EDGE + CORNER + GAP + (k - 2) * (CELL + GAP) + CELL / 2);
  const middleOf = i => { const [row, col] = gridPos(i); return [track(col), track(row)]; };

  function square(i) {
    const sq = view.board[i], [row, col, side] = gridPos(i), e = el('div', `sq ${side} t-${sq.type} ${sq.group ? colour(sq) : ''}`);
    e.style.gridArea = `${row} / ${col}`;
    if (sq.type !== 'street') e.append(drawing(artOf(i)));
    if (side === 'corner') e.append(el('b', '', short(i)));
    if (sq.type === 'street') e.append(el('div', 'strip'));
    if (sq.price || sq.amount) e.append(el('div', 'price'));
    return e;
  }
  function squares(box) {
    if (!box.children.length) box.append(...view.board.map((_, i) => square(i)));
    const here = about();
    view.board.forEach((sq, i) => {
      const e = box.children[i], look = JSON.stringify([sq.owner, sq.houses, sq.mortgaged, sq.rent, lang]);
      e.classList.toggle('here', here === i);
      if (e.dataset.look === look) return;
      e.dataset.look = look;
      const has = sq.owner !== undefined;
      if (has) paint(e, sq.owner);
      e.classList.toggle('owned', has);
      e.classList.toggle('mortgaged', !!sq.mortgaged);
      const price = e.querySelector('.price'), strip = e.querySelector('.strip');
      if (price) price.textContent = !has ? brief(sq.price || sq.amount) : sq.mortgaged ? '' : sq.type === 'utility' ? `×${sq.rent}` : brief(sq.rent);
      strip?.replaceChildren(...(sq.houses === 5 ? [el('i', 'tower')] : Array.from({ length: sq.houses || 0 }, () => el('i', 'house'))));
    });
  }
  // the square it's about: on offer, at auction, or where the piece has just come to; none while it's still walking
  function about() {
    const { phase, trip, auction, turn } = view;
    if (trip || ['ended', 'deal'].includes(phase) || (phase === 'roll' && !turn.again)) return null;
    return auction ? auction.square : turn.offer ?? player(turn.seat).at;
  }

  // Where the pieces on one square stand and how big they are: two across the square's corners, more of
  // them in rows, smaller but still with a letter that can be read.
  function stand(i, k, n, waits) {
    const [x, y] = middleOf(i), [, , side] = gridPos(i), upright = side === 'top' || side === 'bottom';
    let [w, h, dx, dy] = side === 'corner' ? [CORNER, CORNER, 0, 0] : upright ? [CELL, 6.4, 0, 0] : [7.2, CELL, side === 'left' ? -1.2 : 1.2, 0];
    if (i === 10) [w, h, dx, dy] = waits ? [7, 7, 1.5, -1.5] : [CORNER, 3.4, 0, 3.3]; // in the queue, or only passing
    const pair = n === 2 && Math.min(w, h) > 5, across = pair ? 2 : h < 5 ? n : Math.min(n, Math.max(1, Math.round(Math.sqrt(n * w / h)))), rows = pair ? 2 : Math.ceil(n / across);
    const size = n < 2 ? 4.6 : Math.min(4.6, pair ? w * .55 : Math.max(3.1, Math.min(w / across, h / rows) - .3));
    const at = (j, all, room) => (all < 2 ? 0 : (j - (all - 1) / 2) * Math.min(size + .3, Math.max(0, room - size) / (all - 1)));
    return [x + dx + at(k % across, across, w), y + dy + at(pair ? k : Math.floor(k / across), rows, h), size];
  }
  function pieces(box) {
    for (const e of [...box.children]) if (!view.players.some(p => String(p.seat) === e.dataset.seat && !p.out)) e.remove();
    const active = view.trip ? view.move.seat : view.turn?.seat, all = view.players.filter(p => !p.out);
    for (const p of all) {
      let e = box.querySelector(`[data-seat="${p.seat}"]`);
      if (!e) {
        e = faceChip(p.seat);
        e.classList.add('walker');
        e.dataset.seat = p.seat;
        box.append(e);
      }
      const here = all.filter(x => x.at === p.at && !x.queue === !p.queue), [x, y, size] = stand(p.at, here.indexOf(p), here.length, p.queue);
      e.style.setProperty('--s', size);
      e.style.left = `${x}rem`;
      e.style.top = `${y}rem`;
      e.classList.toggle('active', p.seat === active);
    }
  }

  // ---------- a piece walks: the way the server recorded, square by square ----------
  const STEP = 170, LEAP = 800, DICE = 900, READ = 3200; // in ms; as long as in the game, but the viewers read a card for longer
  function tripOf(move, from, rolled) {
    let at = rolled ? DICE : 150, here = from, reads = null;
    const stops = [[0, middleOf(here)], [at, middleOf(here)]]; // it waits for the dice where it stood
    const to = (ms, i, lift) => { const a = middleOf(here), b = middleOf(i); stops.push([at + ms / 2, a.map((v, k) => (v + b[k]) / 2), lift], [at + ms, b]); at += ms; here = i; };
    for (const { kind, from: start, to: end, card, deck } of move.way) {
      if (kind === 'draw') {
        reads = { at, card, deck };
        at += READ;
        stops.push([at, middleOf(here)]);
      } else if (kind === 'walk' || kind === 'back') {
        here = start;
        while (here !== end) to(STEP, (here + (kind === 'back' ? 39 : 1)) % 40, -1.4);
      } else if (here !== end) to(LEAP, end, -5);
    }
    return { ms: at, stops, reads };
  }
  function walk({ ms, stops }) {
    const e = document.querySelector(`.walker[data-seat="${view.move.seat}"]`);
    e?.animate([...stops.map(([at, [x, y], lift = 0]) => ({ offset: at / (ms + 250), left: `${x}rem`, top: `${y}rem`, transform: `translate(-50%, -50%) translateY(${lift}rem) scale(1.25)` })), {}], ms + 250);
  }
  // Until the piece has come to its place the picture shows how it goes there, and nothing of what
  // came of it: no money, no street on offer. `rest` is the picture that follows.
  function before(was, now) {
    if (still.matches || was.phase === 'lobby' || now.phase === 'lobby') return null;
    const base = was.rest || was, { move } = now;
    if (move?.way.length && move.n !== base.move?.n) {
      const walks = p => p.seat === move.seat, { at, queue } = now.players.find(walks), trip = tripOf(move, base.players.find(walks).at, now.dice.at !== base.dice?.at);
      const players = base.players.map(p => (walks(p) ? { ...p, at, queue } : p));
      return { wait: trip.ms, view: { ...base, players, trip, move, dice: now.dice, until: now.until, seconds: now.seconds, landsAt: performance.now() + trip.ms, rest: now } };
    }
    const wait = (was.landsAt || 0) - performance.now();
    return wait > 0 ? { wait, view: { ...was, rest: now } } : null;
  }

  // a name gets smaller letters, then a second line, and only then dots
  function named(e) {
    e.classList.remove('two');
    shrink(e, .8);
    if (cut(e)) { e.classList.add('two'); shrink(e, .85); }
    if (cut(e)) { e.classList.remove('two'); shrink(e, .7); }
  }

  // ---------- the middle of the board ----------
  function dice(box) {
    const roll = view.dice, look = JSON.stringify(roll);
    if (box.dataset.look === look) return;
    box.dataset.look = look;
    if (!roll) return box.replaceChildren();
    box.replaceChildren(...roll.dice.map(n => { const e = el('div', `die n${n}`); for (let i = 1; i <= 9; i++) e.append(el('i', PIPS[n].includes(i) ? 'pip' : '')); return e; }));
    box.classList.toggle('doubles', roll.dice[0] === roll.dice[1]);
    if (roll.speed === null) return;
    const third = el('div', 'die speed');
    if (SPEED_FACE[roll.speed]) third.innerHTML = SPEED_FACE[roll.speed]; else third.textContent = `+${roll.speed}`;
    box.append(third);
  }
  function tile(label, ...value) { const e = el('div', 'tile'), b = el('b'); b.append(...value); e.append(el('small', '', label), b); return e; }
  const who = seat => (seat === null ? [el('span', 'person', t('mono.bank.title'))] : [faceChip(seat), el('span', 'person', nameOf(seat))]);
  const rentText = (sq, n) => (sq.type === 'utility' ? t('live.tycoon.times', { n }) : money(n));
  // a street, a station or a utility: its price or its owner, and who has the others of its colour
  function deed(i, ...tiles) {
    const sq = view.board[i], e = el('div', `deed ${colour(sq)}`), head = el('header'), set = el('div', 'others'), has = sq.owner !== undefined;
    if (sq.type !== 'street') head.append(drawing(artOf(i)));
    head.append(el('h2', '', street(i)));
    const row = el('div', 'tiles');
    if (tiles.length) row.append(tile(t('mono.price'), money(sq.price)), ...tiles);
    else if (has) row.append(tile(t('mono.owner'), ...who(sq.owner)), tile(t('mono.rent'), sq.mortgaged ? t('mono.mortgaged') : rentText(sq, sq.rent)));
    else row.append(tile(t('mono.price'), money(sq.price)), tile(t('mono.rent'), rentText(sq, sq.base)));
    for (const x of setOf(sq)) { const { owner } = view.board[x], flag = el('i', x === i ? 'this' : ''); set.append(owner === undefined ? flag : paint(flag, owner)); if (owner !== undefined) flag.classList.add('taken'); }
    e.append(head, row, set);
    return e;
  }
  function place(i) { // a square that nobody can own
    const sq = view.board[i], e = el('div', 'spot');
    e.append(drawing(artOf(i)), el('h2', '', street(i)));
    if (sq.amount) e.append(el('b', '', money(sq.amount)));
    return e;
  }
  function drawn({ deck, card }, wait = 0) {
    const e = el('div', `drawn ${deck}`), head = el('header');
    head.append(drawing(ART[deck]), el('h2', '', t(`mono.deck.${deck}`)));
    e.append(head, el('p', '', t(`mono.card.${card}`)));
    e.style.animationDelay = `${wait}ms`;
    return e;
  }
  function debt({ seat, to, amount }) {
    const e = el('div', 'deed owes'), row = el('div', 'tiles'), ways = el('div', 'ways');
    ways.append(...who(seat), el('span', 'arrow', '→'), ...who(to));
    row.append(tile(t('live.tycoon.owes'), money(amount)), tile(t('live.tycoon.has'), money(player(seat).cash)));
    e.append(ways, row);
    return e;
  }
  const MOST = 5; // lines on one side of a deal
  function deal({ from, to, give, take }) {
    const side = (seat, { props, cash, cards }) => {
      const e = el('div', 'side'), head = el('header'), more = [cash && money(cash), cards && `${t('mono.trade.cards')} ×${cards}`].filter(Boolean), room = MOST - more.length;
      head.append(faceChip(seat), el('span', 'person', t('mono.deal.gives', { name: nameOf(seat) })));
      const list = props.length > room ? props.slice(0, room - 1) : props;
      e.append(head, ...list.map(i => { const line = el('div', `line ${colour(view.board[i])}`); line.append(el('i'), el('span', '', short(i))); return line; }));
      if (list.length < props.length) more.unshift(`+${props.length - list.length}`);
      e.append(...(props.length || more.length ? more : [t('mono.trade.nothing')]).map(text => el('div', 'line', text)));
      return e;
    };
    const e = el('div', 'deal');
    e.append(side(from, give), side(to, take));
    return e;
  }
  // what everybody was worth, round by round; the colours are those of the players beside the board
  function chart({ worth }) {
    const W = 560, H = 300, left = 58, top = 14, bottom = 34, most = Math.max(1, ...worth.flatMap(x => x.w)), power = 10 ** Math.floor(Math.log10(most)), tick = power * (most / power > 5 ? 2 : most / power > 2 ? 1 : .5);
    const x = i => left + (W - left - 14) * i / Math.max(1, worth.length - 1), y = v => top + (H - top - bottom) * (1 - v / most), every = Math.ceil(worth.length / 7), parts = [];
    for (let v = 0; v <= most; v += tick) parts.push(`<path class="line" d="M${left} ${y(v)}H${W - 14}"/><text x="${left - 8}" y="${y(v) + 7}" text-anchor="end">${brief(v)}</text>`);
    worth.forEach(({ round }, i) => { if (i % every === 0) parts.push(`<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${round}</text>`); });
    view.players.forEach((p, k) => {
      const points = worth.map(({ w }, i) => `${x(i).toFixed(1)} ${y(w[k]).toFixed(1)}`);
      parts.push(`<path class="worth" style="stroke:${p.color}" d="M${points.join('L')}"/><circle style="fill:${p.color}" cx="${x(worth.length - 1)}" cy="${y(worth.at(-1).w[k])}" r="6"/>`);
    });
    const e = el('div', 'chart'), svg = el('div');
    svg.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${parts.join('')}</svg>`;
    e.append(el('h2', '', t('mono.sum.worth')), svg);
    return e;
  }
  function records({ rent, deal: best }) {
    const line = (label, n, a, arrow, b) => { const e = el('div', 'said'); e.append(el('span', '', `${label}: `), el('b', '', money(n)), el('span', '', ' · '), faceChip(a), el('span', '', arrow), faceChip(b)); return e; };
    return [rent && line(t('mono.sum.bigRent'), rent.amount, rent.from, '→', rent.to), best && line(t('mono.sum.bigDeal'), best.value, best.from, '⇄', best.to)].filter(Boolean);
  }
  // -> [what it depends on, how to draw it]
  function desk() {
    const { phase, trip, auction, turn, card, board, end } = view;
    if (phase === 'ended') return [end, () => [chart(end), ...records(end)]];
    if (trip) return [trip.reads, () => (trip.reads ? [drawn(trip.reads, trip.reads.at)] : [])];
    if (auction) return [[auction, board[auction.square]], () => [deed(auction.square, tile(t('live.tycoon.bid'), ...(auction.bidder === null ? [t('mono.auctionNoBid')] : [money(auction.bid), faceChip(auction.bidder)])))]];
    if (view.debt) return [[view.debt, player(view.debt.seat).cash], () => [debt(view.debt)]];
    if (view.deals) return [view.deals.at(-1), () => [deal(view.deals.at(-1))]];
    const { at, queue } = player(turn.seat), i = turn.offer ?? at, sq = board[i];
    if (phase === 'roll' && !turn.again && !queue) return ['', () => []];
    if (card && ['chance', 'chest'].includes(sq.type)) return [card, () => [drawn(card)]];
    return [[i, setOf(sq).map(x => board[x].owner), sq], () => [sq.price ? deed(i) : place(i)]];
  }

  function middle() {
    const town = $('#town');
    for (const p of view.players) paint(seats.get(p.seat), p.seat); // in the lobby they can choose another piece
    if (view.phase === 'lobby') return town.replaceChildren();
    if (!town.children.length) {
      const mid = el('div', 'mid');
      mid.append(el('div', 'brand', t('site.monopoly')), el('div', 'dice'), el('div', 'desk'), el('div', 'bank'));
      town.append(el('div', 'squares'), mid, el('div', 'walkers'));
    }
    const [box, mid, walkers] = town.children, [brand, cubes, table, bank] = mid.children;
    for (const p of view.players) sets(p);
    squares(box);
    pieces(walkers);
    dice(cubes);
    const [what, make] = desk(), look = JSON.stringify([view.phase === 'ended', what]);
    if (table.dataset.look !== look) {
      table.dataset.look = look;
      table.replaceChildren(...make());
    }
    brand.hidden = table.children.length > 0;
    cubes.hidden = view.phase === 'ended';
    for (const e of table.querySelectorAll('h2')) shrink(e, .5);
    for (const e of table.querySelectorAll('.person')) named(e);
    for (const e of table.querySelectorAll('.line')) shrink(e, .7);
    const { houses, towers, pot } = view.bank;
    bank.replaceChildren(el('i', 'house'), el('span', '', t('mono.bank.houses', { n: houses })), el('i', 'tower'), el('span', '', t('mono.bank.hotels', { n: towers })), ...(pot === null ? [] : [drawing(ART.tent), el('span', '', t('mono.bank.pot', { n: money(pot) }))]));
  }

  // ---------- where it all lies: the players on the left, the board on the right ----------
  function arrange(W, H, at) {
    const all = view.players, n = all.length, me = Math.max(0, all.findIndex(p => p.streamer));
    const size = Math.min(H, W - 44), town = $('#town'), w = W - size - 2, gap = 1.2, h = Math.min(16, (H - gap * (n - 1)) / n), top = (H - n * h - (n - 1) * gap) / 2;
    at(town, W - size, (H - size) / 2);
    town.style.transform = `scale(${size / 85})`;
    all.forEach((p, i) => {
      const e = seats.get(p.seat), s = Math.min(1.5, h / 9.6, w / 40), name = e.querySelector('.name'), box = e.querySelector('.sets');
      at(e, 0, top + (i - me + n) % n * (h + gap));
      e.style.zIndex = '';
      for (const [k, v] of Object.entries({ w: `${w}rem`, h: `${h}rem`, s })) e.style.setProperty(`--${k}`, v);
      named(name);
      box.style.marginRight = `${e.querySelector('.tags').offsetWidth}px`;
      box.style.setProperty('--t', 1); // many streets: smaller tabs
      box.style.setProperty('--t', Math.min(1, box.clientWidth / box.scrollWidth * .96));
    });
  }

  // ---------- what happened ----------
  function news({ key, params }) {
    const p = { ...params };
    if (key === 'mono.log.card') return t('live.tycoon.card', { name: p.name, deck: t(`mono.deck.${p.deck}`) });
    if (p.square !== undefined) p.square = street(p.square);
    if (p.amount !== undefined) p.amount = number(p.amount);
    return t(key, p).replace(/\.$/, '').replaceAll(' ₽', '\u00a0₽');
  }
  const sameOwner = (board, set) => { const [{ owner }] = set.map(i => board[i]); return owner !== undefined && set.every(i => board[i].owner === owner) ? owner : null; };
  function moments(was) {
    const { phase, board, players, story, round, winners, turn } = view;
    if (phase === 'lobby') return stopMoments();
    if (view.trip && view.trip !== was.trip) { stopMoments(); walk(view.trip); } // nothing lies over the board while a piece walks
    const over = t('mono.round', { n: round });
    let card = null;
    if (was.board) {
      if (!still.matches) for (const p of players) { // money comes and goes
        const more = p.cash - (was.players.find(x => x.seat === p.seat)?.cash ?? p.cash), e = more && phase !== 'ended' && !p.out && el('span', `change ${more > 0 ? 'up' : 'down'}`, `${more > 0 ? '+' : '−'}${money(Math.abs(more))}`);
        if (!e) continue;
        e.onanimationend = () => e.remove();
        seats.get(p.seat).append(e);
      }
      board.forEach((sq, i) => {
        if (sq.houses === 5 && was.board[i].houses !== 5) card = { over, title: t('mono.log.hotel', { name: nameOf(sq.owner), square: street(i) }), picture: TOWN, for: 3000 };
        if (sq.group && setOf(sq)[0] === i) {
          const owner = sameOwner(board, setOf(sq));
          if (owner !== null && owner !== sameOwner(was.board, setOf(sq))) card = { over: t(`mono.group.${sq.group}`), title: t('live.tycoon.set', { name: nameOf(owner) }), picture: TOWN, for: 3000 };
        }
      });
      const out = players.find(p => p.out && !was.players.find(x => x.seat === p.seat)?.out), told = out && story.findLast(e => /\.(bankrupt|resigned|removed)$/.test(e.key) && e.params.name === out.name);
      if (told) card = { over, title: news(told), player: out, for: 3500 };
    } else if (phase !== 'ended') card = { over, title: t('live.tycoon.first', { name: nameOf(turn.seat) }), picture: TOWN, for: 2600 };
    if (phase === 'ended' && was.phase !== 'ended') card = { over: t('end.over'), title: winners.length ? winnersText() : t('end.over'), sub: winners.length ? money(player(winners[0]).worth) : '', picture: TOWN, confetti: ['#ff5a3c', '#ffffff', '#3d6bff', '#14a862'], for: 6000 };
    if (!card) return;
    stopMoments(); // only the latest: a game is quick
    moment(card);
  }

  return {
    token: TOWN, get colours() { const all = []; for (const p of view.players) all[p.seat] = [p.color]; return all; }, // the piece they chose in the lobby
    banner, seat, plate, middle, arrange, before, moments,
    story: () => (view.story || []).map(e => ['', news(e), view.players.find(p => p.name === e.params.name)?.seat]),
  };
})();
