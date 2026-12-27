'use strict';

// Mafia in the stream picture (live.js draws what is the same for every game).
const MafiaPicture = (() => {
  const rolePicture = role => `/ds/stills/role-${{ don: 'mafia', sheriff: 'cop' }[role] || role}.webp`;
  const TEAM = role => (['mafia', 'don'].includes(role) ? 'mafia' : 'town');
  // In the competitive game a name in a text comes with the seat's number (clubName() in i18n.js):
  // here that is the same round number as on the seat.
  const who = seat => clubName({ n: seat + 1, name: nameOf(seat) });
  const short = list => (list.length > 1 ? list.map(x => ({ n: x.n, name: '' })) : list); // several players at once: only their numbers

  function banner() {
    if (view.club) return clubBanner(view.club);
    const { phase, players } = view, alive = players.filter(p => p.alive).length;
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

  const happened = e => t({ 'log.morningKilled': 'live.killed', 'log.morningNobody': 'live.nobodyDied', 'log.votedOut': 'live.votedOut', 'log.noneVotedOut': 'live.nobodyOut' }[e.key] || e.key, { ...e.params, who: short(e.params.who || []) });
  const NIGHT = ['log.morningKilled', 'log.morningNobody', 'club.log.killed', 'club.log.miss'];
  const whenOf = e => t(!e.day ? 'club.phase.plan' : NIGHT.includes(e.key) ? 'phase.night' : 'live.day', { n: e.day }); // day 0: before the first day of a competitive game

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

  function seat(p) {
    const { phase, winner, votes = [], club } = view, got = votes.filter(v => v.to === p.seat), tags = [];
    if (p.role) tags.push([TEAM(p.role), t(`role.${p.role}`)]);
    else if (!p.alive) tags.push(['', t('tag.dead')]);
    else if (club?.nominated.includes(p.seat) && phase !== 'night') tags.push(['', t('club.seat.nominated')]);
    if (p.alive && !p.online && phase !== 'ended') tags.push(['', t('tag.offline')]);
    return {
      cls: [!p.alive && 'out', (club?.called ?? (phase === 'speech' ? view.speaker : null)) === p.seat && 'speaking', winner && TEAM(p.role) === winner && 'won'],
      piece: p.role && rolePicture(p.role), votes: got, count: got.length || '', tags,
    };
  }

  // those who voted for nobody
  function middle() {
    const box = $('#skips'), skipped = (view.votes || []).filter(v => v.to === 'skip');
    if (!skipped.length) return box.replaceChildren();
    if (!box.firstChild) box.append(el('b', '', t('vote.skip')));
    pile(box, skipped, 1);
  }

  return {
    token: '/ds/stills/cut-hat.webp', banner, seat, middle, moments,
    chip: seat => chip(seat),
    plate: p => [[chip(p.seat)]],
    story: () => view.story.map(e => [whenOf(e), happened(e)]),
  };
})();
