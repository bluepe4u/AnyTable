'use strict';

// Find the spy in the stream picture (live.js draws what is the same for every game).
const SpyPicture = (() => {
  const GLASS = '/ds/stills/cut-glass.webp';
  // the game's own colours (public/ds/table.js): no blue and no pink, the table is pink
  const colours = [['#f2402b', '#fff'], ['#3d39d6', '#fff'], ['#0b9a5e', '#fff'], ['#ffb80f'], ['#45bdff'], ['#8b3df0', '#fff'], ['#ff8a1f'], ['#fff3dc'], ['#1b1530', '#fff'], ['#0e8f8a', '#fff'], ['#9a5b33', '#fff'], ['#c9c4d6']];
  const placeOf = x => x[lang === 'ru' ? 'ru' : 'en'];
  const roundOf = () => t('spy.roundOf', { n: view.round, of: view.rounds });
  const small = text => text[0].toLowerCase() + text.slice(1);

  function winners() {
    const names = view.winners.map(nameOf), all = names.join(', ');
    if (names.length === 1) return t('end.winner', { name: all });
    return all.length > 34 ? t('live.spy.tie', { n: names.length }) : t('end.winners', { name: all });
  }

  function banner() {
    const { phase, asker, before, away, accused, by, end, players } = view, round = roundOf();
    switch (phase) {
      case 'talk': {
        const name = nameOf(asker), here = players.find(p => p.seat === asker)?.online;
        const how = !here ? t('spy.askerAway', { name }) : away !== null ? t('spy.passedOn', { name: nameOf(away), to: name })
          : before === null ? t('live.spy.first') : t('live.spy.before', { name: nameOf(before) });
        return [t('spy.asking', { name }), `${round} · ${how}`];
      }
      case 'accuse': return [t('live.spy.is', { name: nameOf(accused) }), [t('live.spy.by', { name: nameOf(by) }), t('spy.votedOf', { n: view.answers.length, of: players.length - 1 }), small(t(`spy.verdictNeed.${view.all ? 'unanimous' : 'majority'}`))].join(' · ')];
      case 'final': return [t('spy.finalTitle'), `${round} · ${t('live.voted', { n: view.voted.length, total: players.length })}`];
      case 'reveal': return [t(end.winner === 'spy' ? 'spy.spyWins' : 'spy.townWins'), `${round} · ${end.reason === 'spyMissed' ? t('spy.spyGuessed', { place: placeOf(end.guess) }) : small(t(`spy.reason.${end.reason}`))}`];
      default: return [winners(), `${t('end.over')} · ${t('spy.points', { n: Math.max(...players.map(p => p.score)) })}`];
    }
  }

  function seat(p) {
    const { phase, answers = [], votes = [], voted = [], end } = view, reveal = phase === 'reveal', tags = [];
    const answer = answers.find(a => a.from === p.seat), got = reveal ? votes.filter(v => v.to === p.seat) : [];
    const spy = reveal && end.spy === p.seat;
    if (voted.includes(p.seat)) tags.push(['', t('live.spy.voted')]);
    if (reveal) {
      const role = end.roles.find(r => r.seat === p.seat);
      if (role) tags.push(['town', placeOf(role)]);
      if (spy) tags.push(['mafia', t('spy.spy')]);
    }
    const points = reveal && end.points.find(x => x.seat === p.seat); // what the round brought; the sum is there in the next one
    if (!p.online && phase !== 'ended') tags.push(['', t('tag.offline')]);
    return {
      cls: [(view.asker === p.seat || view.accused === p.seat || spy) && 'speaking', view.accused === p.seat && 'accused', spy && 'spy', answer && (answer.yes ? 'yes' : 'no'), view.winners?.includes(p.seat) && 'won'],
      votes: got, count: answer ? t(answer.yes ? 'live.spy.yes' : 'live.spy.no') : got.length, tags,
      score: p.score === null ? '' : points ? `+${points.n}` : String(p.score),
    };
  }

  // a voter: their photo, or the first letter of the name, in their colour
  function chip(seat) {
    const p = view.players.find(x => x.seat === seat), e = paint(el('span', 'chip face', p.avatar ? '' : [...p.name][0].toUpperCase()), seat);
    if (p.avatar) e.append(picture(p.avatar));
    return e;
  }

  // The magnifying glass points at whoever it's about, the short way round. At the end of a round the
  // place lies where it was.
  let turn = -40;
  function middle() {
    const about = view.asker ?? view.accused ?? view.winners?.[0], glass = $('.glass img');
    if (about !== undefined) turn += ((angle(about) * 180 / Math.PI - turn) % 360 + 540) % 360 - 180;
    glass.style.setProperty('--turn', `${turn}deg`);
    const spot = $('#spot'), [label, name] = spot.children;
    label.textContent = t('spy.location');
    name.textContent = view.phase === 'reveal' ? placeOf(view.end) : '';
    name.style.fontSize = '';
    for (let size = 5; size > 2.4 && (name.scrollWidth > name.clientWidth || name.scrollHeight > name.clientHeight); size -= .3) name.style.fontSize = `${size}rem`;
  }

  // The places in play, for viewers who guess along: the ones already played are crossed out. As big
  // as they fit over the camera's corner.
  function aside() {
    const box = $('#places'), [title, list] = box.children, { phase, end } = view, open = phase !== 'ended' && !!view.places;
    title.textContent = t('live.spy.places');
    list.replaceChildren(...(open ? view.places.map(placeOf).map((name, i) => [name, view.places[i]]).sort((a, b) => a[0].localeCompare(b[0], lang)) : [])
      .map(([name, x]) => el('li', phase === 'reveal' && x.en === end.en ? 'answer' : x.played ? 'played' : '', name)));
    for (const [columns, size] of [[2, 2.4], [2, 2.2], [2, 2], [2, 1.85], [3, 1.8], [3, 1.7], [3, 1.6], [3, 1.5]]) {
      list.style.columns = columns;
      list.classList.toggle('dense', columns === 3);
      list.style.fontSize = `${size}rem`;
      if (!reachesCamera(box)) break;
    }
  }

  function moments(was) {
    const { phase, end } = view, begins = phase === 'talk' && view.round !== was.round;
    if (phase === 'lobby') return stopMoments();
    if (phase === was.phase && !begins) return;
    let card = null;
    if (begins) card = { over: roundOf(), title: t('spy.accuseWhom'), sub: t('live.spy.begins'), picture: GLASS, for: 3500 };
    else if (phase === 'accuse') card = { over: t('live.spy.by', { name: nameOf(view.by) }), title: t('live.spy.is', { name: nameOf(view.accused) }), player: { seat: view.accused }, for: 2600 };
    else if (phase === 'final') card = { over: roundOf(), title: t('spy.finalTitle'), picture: GLASS, for: 3000 };
    else if (phase === 'reveal') card = { over: t(`spy.reason.${end.reason}`), title: t(end.winner === 'spy' ? 'spy.spyWins' : 'spy.townWins'), sub: t('live.spy.was', { name: nameOf(end.spy), place: placeOf(end) }), player: { seat: end.spy }, for: 5500 };
    else if (phase === 'ended') card = { over: t('end.over'), title: winners(), ...(view.winners.length === 1 ? { player: { seat: view.winners[0] } } : { picture: GLASS }), confetti: ['#ff5a3c', '#ffc21a', '#fff3dc', '#8b3df0'], for: 6000 };
    else if (was.phase === 'accuse' && view.letGo) card = { over: t('live.spy.saidYes', view.letGo), title: t('live.spy.letGo', { name: nameOf(view.letGo.target) }), player: { seat: view.letGo.target }, for: 3000 };
    if (!card) return;
    stopMoments(); // only the latest: a game is quick
    moment(card);
  }

  return {
    token: GLASS, colours, banner, seat, chip, middle, aside, moments,
    plate: (p, { score }) => [[], score ? [el('span', score[0] === '+' ? 'score up' : 'score', score)] : []],
    story: () => (view.phase === 'ended' ? view.story : []).map(h => [t('spy.round', { n: h.round }), t(h.winner === 'spy' ? 'live.spy.won' : 'live.spy.caught', { place: placeOf(h), name: nameOf(h.spy) })]),
  };
})();
