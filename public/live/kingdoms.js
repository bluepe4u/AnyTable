'use strict';

// Kingdoms in the stream picture (live.js draws what is the same for every game). While it's played there
// is no round table: everyone has a mat with their city, as in the game. The words are the game's own
// (public/kingdoms/cit-i18n.js), and so are the pictures on the cards.
const KingdomsPicture = (() => {
  const CROWN = '/ds/stills/cut-crown.webp';
  const colours = [['#f2402b', '#fff'], ['#3d39d6', '#fff'], ['#0b9a5e', '#fff'], ['#ff7db3'], ['#ffb80f'], ['#8b3df0', '#fff'], ['#ff8a1f'], ['#fff3dc']]; // as in the lobby (public/ds/table.js): no light blue, that's the ground
  const cardPicture = (name, low) => `/kingdoms/cards/${name}${low ? '-low' : ''}.webp`; // a tall one, or a wide one
  const kindOf = card => card.split('.')[0];
  const heroName = char => t(`char.${char}`), placeName = card => t(`d.${kindOf(card)}`);
  const points = n => t('cit.points', { n });

  function banner() {
    const { phase, round, last, picker, turn, heroes, winners, players } = view;
    if (phase === 'ended') return [winnersText(), `${t('end.over')} · ${points(players.find(p => p.seat === winners[0])?.points)}`];
    const now = [t('cit.round', { n: round }), last && t('cit.lastRound')], out = heroes.filter(h => h.is === 'out').map(h => heroName(h.char));
    if (phase === 'select') return [t('live.cit.choosing', { name: nameOf(picker) }), [...now, out.length ? t('cit.faceUpList', { chars: out.join(', ') }) : t('cit.stage.select')].filter(Boolean).join(' · ')];
    if (!turn) return [now[0], ''];
    const { seat, char, step, witch, only } = turn;
    return [t(witch ? 'live.cit.witch' : 'live.cit.turn', { name: nameOf(seat), char: heroName(char) }), [...now, t(only ? 'live.cit.only' : `live.cit.${step}`)].filter(Boolean).join(' · ')];
  }

  // ---------- a player: their mat ----------
  function seat(p) {
    const { phase, picker, turn, winners } = view, tags = [];
    if (!p.online && !p.left && phase !== 'ended') tags.push(['', t('tag.offline')]);
    if (phase === 'lobby') return { cls: [], tags, score: '' };
    if (p.left && phase !== 'ended') tags.push(['', t('cit.tag.left')]);
    if (p.first) tags.push(['gold', t('cit.tag.first')]); else if (p.complete) tags.push(['town', t('cit.tag.complete')]);
    return {
      cls: ['land', (phase === 'select' ? picker : turn?.seat) === p.seat && 'acting', winners?.includes(p.seat) && 'won'],
      look: 'land', make: () => [el('div', 'who'), el('div', 'city')], tags, count: points(p.points),
      score: [p.gold, p.hand, p.crown].join(), // what the plate shows
    };
  }
  const stat = (kind, n) => { const e = el('span', `stat ${kind}`); e.append(el('i'), el('b', '', n)); return e; };
  const crown = () => Object.assign(picture(CROWN), { className: 'crown' });
  function plate(p, { score }) {
    if (!score) return [];
    return [p.avatar ? [] : [faceChip(p.seat)], [...(p.crown ? [crown()] : []), stat('gold', p.gold), stat('hand', p.hand)]];
  }

  // Puts one element for each key into the box. Those that are there already stay, so only a new one drops in.
  function lay(box, keys, make) {
    for (const e of [...box.children]) if (!keys.includes(e.dataset.is)) e.remove();
    keys.forEach((is, i) => {
      if (box.children[i]?.dataset.is === is) return;
      const e = [...box.children].find(x => x.dataset.is === is) || make(is);
      e.dataset.is = is;
      box.insertBefore(e, box.children[i] || null);
    });
  }
  const numbered = (name, n) => Array.from({ length: Math.max(0, n) }, (_, i) => `${name} ${i}`);

  // the characters of this round: open once they are called, face down before that, an empty place before they are chosen
  function heroCard(is) {
    const char = is.split(' ')[0], open = view.heroes.find(h => h.char === char), e = el('div', `hero ${open ? 'open' : char}`);
    if (open) e.append(el('div', 'art'), el('small', 'rank', open.rank), el('div', 'marks'), el('b', '', heroName(char)));
    else if (char === 'back') e.append(picture(CROWN));
    if (open) e.firstChild.append(picture(cardPicture(char)));
    return e;
  }
  function placeCard(is, p) {
    const x = p.city.find(c => c.card === is);
    if (!x) return el('div', 'plot');
    const e = el('div', `place c-${x.color}`);
    e.append(picture(cardPicture(kindOf(is))), el('span', 'cost', x.cost), el('b', '', placeName(is)));
    if (kindOf(is) === 'monument') e.append(el('span', 'twice', '×2')); // it counts as two districts
    return e;
  }
  const marksOf = marks => marks.map(m => el('span', `mark ${m}`, t(`cit.mark.${m}`)));

  function middle() {
    if (view.phase === 'lobby') return $('#heroes').replaceChildren();
    for (const p of view.players) {
      const [who, city] = seats.get(p.seat).firstChild.children;
      lay(who, [...p.heroes, ...numbered('back', p.chosen - p.heroes.length), ...numbered('none', view.each - p.chosen)], heroCard);
      for (const e of who.querySelectorAll('.open')) {
        const { marks } = view.heroes.find(h => h.char === e.dataset.is);
        e.classList.toggle('dead', marks.includes('killed'));
        e.querySelector('.marks').replaceChildren(...marksOf(marks));
      }
      lay(city, [...p.city.map(c => c.card), ...numbered('plot', p.free)], is => placeCard(is, p));
    }
    if (view.phase === 'ended') scores(); else heroes();
  }

  // ---------- where the mats lie ----------
  // Clockwise from the streamer, who has the place at the bottom: up the left side and down the right one.
  // With an odd number of players the streamer's mat is as wide as the table; three have a row each.
  function spot(k, n, rows) { // -> [row, side]; side: 0 left, 1 right, null both
    const half = Math.floor(n / 2);
    if (n < 4) return [k ? k - 1 : rows - 1, null];
    if (!k) return [rows - 1, n % 2 ? null : 1];
    return k <= half ? [half - k, 0] : [k - half - 1, 1];
  }
  const GAP = 2, PAD = 1.2;
  // as many rows of cards as make them biggest
  function cards(n, W, H, gap) {
    let best = null;
    for (let rows = 1; rows <= 3; rows++) {
      const across = Math.ceil(n / rows), w = (W - gap * (across - 1)) / across, h = (H - gap * (rows - 1)) / rows;
      const cw = Math.min(w, h * 1.3), ch = Math.min(h, cw * 1.45);
      if (!best || cw * ch > best.cw * best.ch * 1.02) best = { cw, ch };
    }
    return best;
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
  // A long name gets smaller letters, then two lines, then the room of the picture beside it, and only then dots.
  function fitName(name, face) {
    name.classList.remove('two');
    face.hidden = false;
    shrink(name, .8);
    if (!cut(name)) return;
    name.classList.add('two');
    shrink(name, .86);
    if (!cut(name)) return;
    face.hidden = true;
    shrink(name, .86);
    if (!cut(name)) return;
    name.classList.remove('two');
    shrink(name, .7);
  }
  function arrange(W, H, at) {
    const all = view.players, n = all.length, rows = n < 4 ? n : Math.ceil(n / 2), me = Math.max(0, all.findIndex(p => p.streamer));
    const h = (H - 1 - GAP * (rows - 1)) / rows;
    all.forEach((p, i) => {
      const e = seats.get(p.seat), [row, side] = spot((i - me + n) % n, n, rows), w = side === null ? W : (W - GAP) / 2;
      const s = Math.min(1.4, Math.max(1, Math.min(h / 21, w / 66))), head = 5 * s, deep = h - 2 * PAD; // s: how big the letters are
      const hero = Math.min(deep * .7, 22, w * .26 / view.each), whos = view.each * (hero + 1);
      const { cw, ch } = cards(p.city.length + p.free, w - 2 * PAD - whos, deep - head - .9, .8);
      at(e, side ? w + GAP : 0, row * (h + GAP));
      e.style.zIndex = row;
      for (const [k, v] of Object.entries({ w, h, head, hero, whos, cw, ch })) e.style.setProperty(`--${k}`, `${v.toFixed(3)}rem`);
      e.style.setProperty('--s', s.toFixed(3));
      const low = cw > ch, named = cw >= 10.8 && ch >= 13; // room for the district's name
      e.classList.toggle('named', named);
      for (const x of e.querySelectorAll('.place')) {
        const src = cardPicture(kindOf(x.dataset.is), low), img = x.firstChild;
        if (img.getAttribute('src') !== src) img.src = src;
        if (named) shrink(x.querySelector('b'));
      }
      for (const b of e.querySelectorAll('.hero.open > b')) shrink(b);
      fitName(e.querySelector('.name'), e.querySelector('.plate > :is(img:not(.crown), .face)'));
    });
  }

  // ---------- beside the table: the characters in the order they are called, and at the end the scores ----------
  function heroes() {
    const box = $('#heroes');
    box.className = box.style.fontSize = '';
    box.replaceChildren(...view.heroes.map(({ char, rank, who, is, marks }) => {
      const li = el('li', is || ''), told = is === 'out' ? 'cit.faceUp' : is === 'called' && who === null ? 'live.cit.nobody' : '';
      li.append(el('small', '', rank), el('b', '', heroName(char)), ...marksOf(marks), ...(told ? [el('i', '', t(told))] : []), ...(who === null ? [] : [faceChip(who)]));
      return li;
    }));
  }
  function scores() {
    const box = $('#heroes'), inside = ({ districts, colors, complete, extras }, first) => [t('cit.score.districts', { n: districts }), colors && t('cit.score.colors', { n: colors }),
      complete && t(first ? 'cit.score.first' : 'cit.score.complete', { n: complete }), ...Object.entries(extras).map(([k, n]) => `${placeName(k)} +${n}`)].filter(Boolean).join(' · ');
    box.className = 'scores';
    box.replaceChildren(...[...view.players].sort((a, b) => a.place - b.place).map(p => {
      const li = el('li', view.winners.includes(p.seat) ? 'now' : '');
      li.append(el('small', '', p.place), el('b', '', p.name), el('em', '', points(p.points)), el('p', '', inside(p.score, p.first)));
      return li;
    }));
    // as big as they fit over the camera's corner
    for (let size = 2.5; size > 1.4; size -= .1) {
      box.style.fontSize = `${size}rem`;
      if (!reachesCamera(box)) break;
    }
  }

  // ---------- what happened ----------
  function deed({ key, params }) {
    const p = { ...params };
    if (p.char) p.char = heroName(p.char);
    for (const k of ['card', 'mine', 'theirs', 'necropolis']) if (typeof p[k] === 'string') p[k] = placeName(p[k]); // the Conjurer's are numbers of cards
    return t(key, p).replace(/\.$/, '');
  }
  const ART = { // what is worth a moment, and its picture
    kill: p => cardPicture(p.char), bewitch: p => cardPicture(p.char), rob: p => cardPicture(p.char), robbed: () => cardPicture('thief'), skipKilled: p => cardPicture(p.char),
    exchange: p => cardPicture(p.theirs), destroy: p => cardPicture(p.card), armory: p => cardPicture(p.card), complete: () => CROWN,
  };
  function moments(was) {
    const { phase, round, story, players, winners } = view, when = n => t('cit.round', { n });
    if (phase === 'lobby') return stopMoments();
    let card = null;
    const same = JSON.stringify(was.story?.at(-1)), seen = story.findLastIndex(e => JSON.stringify(e) === same);
    const told = story.slice(seen + 1).filter(e => ART[e.key.split('.')[2]]).at(-1);
    if (told && was.phase !== 'lobby') card = { over: when(told.round), title: deed(told), picture: ART[told.key.split('.')[2]](told.params), for: 3000 };
    if (phase === 'select' && was.round !== round) card = { over: when(round), title: t('live.cit.first', { name: nameOf(players.find(p => p.crown)?.seat) }), picture: CROWN, for: 2600 };
    if (phase === 'ended' && was.phase !== 'ended') card = { over: t('end.over'), title: winnersText(), sub: points(players.find(p => p.seat === winners[0])?.points), picture: CROWN, confetti: ['#ff5a3c', '#ffc21a', '#fff3dc', '#8b3df0'], for: 6000 };
    if (!card) return;
    stopMoments(); // only the latest: a game is quick
    moment(card);
  }

  return {
    token: CROWN, colours, banner, seat, plate, middle, arrange, moments,
    story: () => (view.phase === 'turns' || view.phase === 'select' ? view.story : []).map(e => [e.round ? t('cit.round', { n: e.round }) : '', deed(e)]),
  };
})();
