'use strict';

// Competitive Mafia on the page: the choice in the lobby, the judge's card with what to do right now,
// what the seats show besides names, the votes and the score sheet. The rules and all the clocks are on
// the server (src/mafia-club.js). app.js draws the table and asks here where this game differs.
const Club = (() => {
  const isBlack = p => !!p && (p.role === 'mafia' || p.role === 'don');
  // the pictures and pieces this mode shares with the ordinary roles
  const PIECE = { don: 'mafia', sheriff: 'cop' };
  const piece = role => PIECE[role] || role;
  const SUSPECTS = 3, PLAN_MAX = 5; // as on the server

  const seat = id => playerById(id).seat + 1;
  // A player in a text is always their seat number and name. The number stands in a round badge, as on
  // the seat itself: "1 Bot Clara" would read as one bot. rich() makes a text with such names into
  // HTML, plain() is for where only text fits.
  const who = id => (playerById(id) ? clubName({ n: seat(id), name: nameOf(id) }) : '?');
  const whoAll = ids => ids.map(who).join(', ');
  const seats = ids => ids.map(seat).sort((x, y) => x - y).map(n => clubName({ n, name: '' })).join(' ');
  const NAMES = /\uE000(\d+)\uE001([^\uE002]*)\uE002/g;
  const plain = text => String(text).replace(NAMES, (_, n, name) => (name ? `${name} (${t('club.seatNo', { n })})` : t('club.seatNo', { n })));
  const rich = text => esc(text).replace(NAMES, (_, n, name) => {
    const [first, ...rest] = name.split(' '), said = esc(t('club.seatNo', { n }));
    return `<bdi class="club-who${name ? '' : ' bare'}"><i class="club-no" aria-hidden="true">${n}</i>${first}</bdi>${rest.length ? ` ${rest.join(' ')}` : ''}<small class="sr-only">${name ? ` (${said})` : said}</small>`; // the badge never parts from the first word
  });
  const mine = () => state.club.turn === state.me.id;
  const alive = () => !!state.me.alive && !state.me.spectator;
  const myRole = () => (state.me.spectator ? null : state.me.role);
  const checkedNow = g => g.checks.find(x => x.by === state.me.id && x.day === g.day);
  const found = x => (state.me.role === 'don' ? (x.yes ? 'sheriff' : 'notSheriff') : x.yes ? 'mafia' : 'town');
  const pts = n => n.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-GB', { maximumFractionDigits: 2 });

  // The parts of the state that the ordinary game has too, so the table, the voice chat and the
  // streamer's window read both the same way.
  function adapt(s) {
    const g = s.club;
    if (!g || !s.me) return;
    const own = g.checks.filter(x => x.by === s.me.id);
    // the Mafia may write to each other once, while they meet; after that the tab would only give them away
    if (s.phase !== 'ended' && !s.chat.canPost.mafia) s.chat.mafia = null;
    s.speech = g.turn ? { current: g.turn } : null;
    s.votes = { ...(g.vote ? g.vote.votes : {}), ...(g.vote && g.vote.mine ? { [s.me.id]: g.vote.mine } : {}) };
    s.night = { hasAction: false, validTargets: [], myTarget: null }; // night moves are on the judge's card only, never on the table
    s.privateLog = own.map(x => {
      const p = s.players.find(y => y.id === x.target);
      return { day: x.day, key: 'club.checked', params: { n: p.seat + 1, name: p.name, found: s.me.role === 'don' ? (x.yes ? 'sheriff' : 'notSheriff') : x.yes ? 'mafia' : 'town' } };
    });
  }

  // ---------- picking a player: ten numbers that are always in the same places ----------
  // What's picked here but not sent yet, or sent and not answered. It belongs to one step of the game.
  let local = { key: '', ids: [] };
  const stepKey = () => `${state.gameId}:${state.club.stage}:${state.club.day}:${state.club.turn || ''}`;
  const picked = (sent = []) => (local.key === stepKey() ? local.ids : sent);
  function pad(attr, label, can, ids, order) {
    return `<div class="club-pad" role="group" aria-label="${esc(label)}">${state.players.map(p => {
      const i = ids.indexOf(p.id);
      return `<button type="button" class="${i >= 0 ? 'on' : ''}" ${attr} data-to="${p.id}" aria-label="${esc(plain(who(p.id)))}" aria-pressed="${i >= 0}" ${i >= 0 || can(p) ? '' : 'disabled'}><b>${p.seat + 1}</b><span>${esc(p.name)}</span>${order && i >= 0 ? `<i>${i + 1}</i>` : ''}</button>`;
    }).join('')}</div>`;
  }
  // a pick that can't be taken back takes a second press, on a button that says what will happen
  const pickOne = (label, can, move, key, look = 'primary') => {
    const [id] = picked();
    return { pad: pad('data-pick="1"', label, can, id ? [id] : []), send: id ? `<button type="button" class="${look}" data-club="${move}" data-to="${id}"><span>${rich(t(key, { who: who(id) }))}</span></button>` : '' };
  };

  // ---------- what the judge says ----------
  const title = () => {
    const g = state.club, step = g.stage !== 'news' || !g.news ? g.stage : ['killed', 'miss'].includes(g.news.kind) ? 'shot' : 'vote';
    return t(`club.phase.${step}`, { n: g.day });
  };
  function news(n) {
    const params = { who: whoAll(n.ids || []) };
    if (n.kind === 'noVote') return [t(`club.news.noVote.${n.why}`), t('club.news.noVote')];
    return [t(`club.news.${n.kind}`, params), DICT.en[`club.news.${n.kind}.sub`] ? t(`club.news.${n.kind}.sub`, params) : ''];
  }

  // The night's secret part, for the judge's card or the streamer's secret window. On the card it says
  // only what the step needs: whoever sits next to the player sees it too. So what a check found is
  // covered there until its button is held; the secret window is the streamer's alone (open).
  function secretStep(open = false) {
    const g = state.club, role = myRole();
    if (!alive()) return null;
    if (g.stage === 'plan' && isBlack(state.me)) {
      const don = role === 'don', plan = picked(g.plan || []);
      return {
        small: '', big: t('club.plan.title'), text: t(don ? 'club.plan.don' : 'club.plan.mafia'),
        acts: `<button type="button" data-club="done" ${g.done ? 'disabled' : 'class="primary"'}>${esc(t(g.done ? 'club.waitOthers' : 'club.plan.done'))}</button>`,
        below: `<p class="club-line"><b>${esc(t('club.plan.with'))}:</b> ${rich(allies().join(', '))}</p>${don ? pad('data-list="setPlan"', t('club.plan.list'), p => !isBlack(p) && plan.length < PLAN_MAX, plan, true)
          : `<p class="club-line"><b>${esc(t('club.plan.list'))}:</b> ${rich(plan.length ? whoAll(plan) : t('club.plan.empty'))}</p>`}`,
      };
    }
    if (g.stage === 'shot' && isBlack(state.me)) {
      return {
        small: t('club.shot.now'), big: g.shot ? t('club.shot.yours', { who: who(g.shot) }) : t('club.shot.title'), text: t('club.shot.text'), acts: '',
        below: `${g.plan.length ? `<p class="club-line"><b>${esc(t('club.plan.list'))}:</b> ${rich(whoAll(g.plan))}</p>` : ''}${pad('data-club="shoot"', t('club.shot.title'), p => p.alive, g.shot ? [g.shot] : [])}`,
      };
    }
    if (g.stage === 'checks' && (role === 'don' || role === 'sheriff')) {
      const done = checkedNow(g), small = t('club.check.now.' + role);
      if (done) {
        const answer = t('club.found.' + found(done));
        return open ? { small, big: `${who(done.target)}: ${answer}`, text: t('club.check.done'), acts: '', below: '' }
          : { small, big: t('club.check.yours', { who: who(done.target) }), text: t('club.check.kept'), acts: `<button type="button" class="club-peek" data-peek><span>${esc(t('club.peek'))}</span><b>${esc(answer)}</b></button>`, below: '' };
      }
      // the Don's own Mafia aren't greyed out: that would point at them
      const pick = pickOne(t('club.check.' + role), p => p.alive && p.id !== state.me.id, 'check', 'club.check.btn');
      return { small, big: t('club.check.' + role), text: '', acts: pick.send, below: pick.pad };
    }
    return null;
  }

  // has my night move still to be made?
  const nightDue = () => {
    const g = state.club, role = myRole();
    return alive() && ((g.stage === 'plan' && isBlack(state.me) && !g.done) || (g.stage === 'shot' && isBlack(state.me) && !g.shot)
      || (g.stage === 'checks' && (role === 'don' || role === 'sheriff') && !checkedNow(g)));
  };

  function step() {
    const g = state.club, me = state.me, out = { small: '', big: '', text: '', acts: '', below: '' };
    const name = g.turn ? who(g.turn) + (mine() ? ` ${t('speech.you')}` : '') : '';
    const finish = mine() ? `<button type="button" class="primary" data-club="endTurn">${esc(t('speech.finish'))}</button>` : '';
    const say = (key, params) => t('club.' + key, params);

    if (state.phase === 'night') {
      const secret = hideSecrets(), open = secret ? Streamer.button('secretNightBtn') : '';
      if (g.stage === 'deal') {
        const done = `<button type="button" data-club="done" ${g.done ? 'disabled' : 'class="primary"'}>${esc(g.done ? say('waitOthers') : say('deal.done'))}</button>`;
        return { ...out, big: say('deal.title'), text: say(me.spectator ? 'deal.watch' : 'deal.text'), acts: (me.spectator ? '' : done) + open };
      }
      const own = secret ? null : secretStep();
      if (own) return { ...out, ...own };
      return { ...out, big: t('night.sleeps'), text: secret ? t('streamer.nightNote') : g.stage === 'plan' ? say('plan.others') : say(me.spectator || me.alive ? 'night.others' : 'night.out'), acts: open };
    }

    if (g.stage === 'speech' || g.stage === 'defence') {
      const heard = g.cutIns.some(x => x.pid === me.id), left = g.maxFouls - (g.fouls[me.id] || 0), iNamed = g.nominated.find(x => x.by === me.id);
      const cutIn = !mine() && alive() ? `<button type="button" class="club-cut" data-club="cutIn" ${heard || !left ? 'disabled' : ''}>${esc(heard ? say('cutIn.now') : left ? say('cutIn', { n: left }) : say('cutIn.none'))}</button>` : '';
      out.small = say(g.stage === 'defence' ? 'defence.now' : g.silent ? 'silent.now' : 'speech.now');
      out.big = name;
      out.text = g.silent ? say(mine() ? 'silent.you' : 'silent.text') : mine() ? say(g.stage === 'defence' ? 'defence.you' : 'speech.you') : '';
      out.acts = finish + cutIn;
      if (g.stage === 'speech' && mine()) {
        if (iNamed) out.below += `<p class="club-line">${rich(say('nominate.done', { who: who(iNamed.target) }))}</p>`;
        else {
          const pick = pickOne(say('nominate.title'), p => p.alive && !g.nominated.some(x => x.target === p.id), 'nominate', 'club.nominate.btn', 'primary yellow');
          out.below += `<div class="club-ask"><p class="club-line">${esc(say('nominate.title'))}</p>${pick.send}</div>${pick.pad}`;
        }
      }
      let lines = g.cutIns.filter(x => x.pid !== me.id).map(x => `<p class="club-line club-cuts">${rich(say('cutIn.other', { who: who(x.pid) }))}</p>`).join('');
      if (g.stage === 'speech' && g.nominated.length) lines += chips(say('nominated'), g.nominated.map(x => [who(x.target), '']));
      if (g.noVote) out.below += `<p class="club-line">${esc(say('noVoteToday'))}</p>`;
      if (g.next.length) lines += chips(say('next'), g.next.map(id => [seats([id]), '']), 'small');
      if (lines) out.below += `<div class="club-lines">${lines}</div>`;
    } else if (g.stage === 'vote') {
      const v = g.vote, now = v.candidates[v.index], last = v.candidates.at(-1), count = id => Object.values(v.votes).filter(x => x === id).length;
      out.small = v.round > 1 ? say('vote.again') : '';
      out.big = say('vote.call', { who: who(now) });
      out.text = v.mine ? say('vote.yours', { who: who(v.mine) }) : alive() ? say('vote.rest', { who: who(last) }) : '';
      out.acts = alive() ? `<button type="button" class="primary club-vote" data-club="castVote" data-to="${now}" ${v.mine ? 'disabled' : ''}><span>${rich(v.mine ? say('vote.done') : say('vote.btn', { who: who(now) }))}</span></button>` : '';
      out.below = chips('', v.candidates.map((id, i) => [who(id), i === v.index ? 'now' : i < v.index ? 'done' : '', i < v.index ? count(id) : null]));
    } else if (g.stage === 'lift') {
      out.big = say('lift.title', { who: whoAll(g.lift.candidates) });
      out.text = g.lift.voted ? say('lift.done') : say('lift.text');
      out.acts = alive() && !g.lift.voted ? `<button type="button" class="primary" data-club="liftVote" data-yes="1">${esc(say('lift.yes'))}</button><button type="button" data-club="liftVote">${esc(say('lift.no'))}</button>` : '';
    } else if (g.stage === 'words') {
      Object.assign(out, { big: name, text: mine() ? say('words.you') : '', acts: finish });
    } else if (g.stage === 'best') {
      out.big = name;
      out.text = say(mine() ? 'best.you' : 'best.text');
      if (mine()) {
        const ids = picked(g.best ? g.best.ids : []);
        out.acts = `<button type="button" class="${ids.length ? 'primary' : ''}" data-club="endTurn">${esc(ids.length ? say('best.done', { n: ids.length }) : say('best.skip'))}</button>`;
        out.below = pad('data-list="bestMove"', say('best.now'), p => p.id !== me.id && ids.length < SUSPECTS, ids);
      }
    } else if (g.stage === 'news' && g.news) {
      [out.big, out.text] = news(g.news);
    }
    if (g.best && g.stage === 'words' && g.best.by === g.turn && g.best.ids.length) out.below += chips(say('best.named'), g.best.ids.map(id => [who(id), '']));
    return out;
  }

  const chips = (label, list, cls = '') => `<div class="order club-chips ${cls}">${label ? `<b>${esc(label)}</b>` : ''}${list.map(([text, on, n = null]) => `<span class="${on}">${rich(text)}${n === null ? '' : ` <b>${esc(t('club.count', { n }))}</b>`}</span>`).join('')}</div>`;

  // someone asks the table to remove a player: over whatever else is going on
  function motion() {
    const m = state.club.motion;
    if (!m) return '';
    const living = state.players.filter(p => p.alive).length, need = Math.floor(living / 2) + 1, can = alive() && m.target !== state.me.id;
    return `<div class="club-motion"><p><b>${rich(t('club.motion', { by: who(m.by), who: who(m.target) }))}</b> ${esc(t('club.motion.count', { n: m.yes.length, need }))}</p>
      ${can ? `<button type="button" data-club="agreeRemoval" ${m.yes.includes(state.me.id) ? 'disabled' : ''}>${esc(t(m.yes.includes(state.me.id) ? 'club.motion.agreed' : 'club.motion.agree'))}</button>` : ''}</div>`;
  }

  // The panel is rewritten only when its words change: a press on a button that was just replaced
  // is lost, and a vote is open for five seconds.
  let shown = '';
  function panel(box) {
    const s = state.phase === 'ended' ? {
      big: '', small: '', text: t('end.revealed'), acts: `<div class="res-next">${Results.buttons()}</div>`, below: '',
    } : step();
    const head = state.phase === 'ended' ? `<div class="winner">${esc(t('end.' + state.winner))}</div>` : `${s.small ? `<div class="muted small-text">${rich(s.small)}</div>` : ''}<div class="big">${rich(s.big)}</div>`;
    const html = `${narratorHtml(clockHtml(state.phase !== 'ended', ICONS.ended), `${head}${s.text ? `<div class="prompt">${rich(s.text)}</div>` : ''}`, s.acts, s.below ? `<div class="club-below">${s.below}</div>` : '')}${motion()}`;
    if (html !== shown || !box.firstChild) { shown = html; box.innerHTML = html; }
    tickTimer();
    comeIntoView(box);
  }

  // On a phone the judge's card can be scrolled away, and a vote is over in seconds: when there's
  // something for me to do, the page goes back up to it, once for each step.
  let cameFor = null;
  function comeIntoView(box) {
    const g = state.club, key = `${stepKey()}:${g.vote ? g.vote.round : ''}`, first = cameFor === null;
    if (cameFor === key) return;
    cameFor = key;
    if (first || !(needsMe() || (state.phase === 'night' && !hideSecrets() && secretStep()))) return;
    if (document.activeElement && document.activeElement.matches('input, textarea')) return; // never under someone's typing
    const { top } = box.getBoundingClientRect();
    if (top < 0 || top > innerHeight / 2) box.scrollIntoView({ block: 'start' });
  }

  // ---------- keeping order: the table can remove a player ----------
  let removing = null; // { id } while someone is being picked
  function order(box) {
    const g = state.club, show = !!g && state.phase !== 'ended' && alive();
    box.classList.toggle('hidden', !show);
    if (!show) { removing = null; return; }
    if (!g.canPropose) removing = null;
    const act = !removing ? `<button type="button" class="small" data-remove="open" ${g.canPropose ? '' : 'disabled'}>${esc(t('club.order.btn'))}</button>`
      : `${pad('data-remove="pick"', t('club.order.btn'), p => p.alive && p.id !== state.me.id, removing.id ? [removing.id] : [])}
         <div class="row">${removing.id ? `<button type="button" class="danger small" data-club="proposeRemoval" data-to="${removing.id}"><span>${rich(t('club.order.send', { who: who(removing.id) }))}</span></button>` : ''}<button type="button" class="ghost small" data-remove="close">${esc(t('ui.cancel'))}</button></div>`;
    const html = `<h3>${esc(t('club.order.title'))}</h3><p class="muted small-text">${esc(t('club.order.text'))}</p>${act}`;
    if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; }
  }

  // ---------- presses, here and in the streamer's secret window ----------
  function press(e) {
    const b = e.target.closest && e.target.closest('[data-club], [data-pick], [data-list], [data-remove]');
    if (!b || b.disabled || !state || !state.club) return;
    const { to, remove } = b.dataset;
    if (remove) {
      removing = remove === 'close' ? null : { id: remove === 'pick' ? to : null };
      return order($('#clubPanel'));
    }
    if (b.dataset.club) b.disabled = true; // until the answer: the page is drawn again after it
    act(b.dataset, send);
  }
  // The secret window passes on only what the button says, and the button stays there until the answer.
  let sending = false;
  async function secretPress(data) {
    if (!data.club) return act(data, Streamer.move);
    if (sending) return;
    sending = true;
    await act(data, Streamer.move);
    sending = false;
  }
  function act({ club: move, to, pick, list, yes }, tell) {
    if (pick) { local = { key: stepKey(), ids: [to] }; return redraw(); }
    if (list) {
      const now = picked((list === 'setPlan' ? state.club.plan : state.club.best && state.club.best.ids) || []);
      const ids = now.includes(to) ? now.filter(x => x !== to) : [...now, to];
      local = { key: stepKey(), ids };
      redraw();
      return tell('club', { move: list, value: ids });
    }
    return tell('club', { move, value: move === 'liftVote' ? !!yes : to }).then(res => {
      if (move === 'proposeRemoval') removing = null;
      if (!res || !res.ok) { shown = ''; $('#clubPanel').dataset.html = ''; redraw(); }
    });
  }
  function redraw() {
    if (!state || !state.club) return;
    panel($('#phasePanel'));
    order($('#clubPanel'));
    Streamer.draw();
  }
  document.addEventListener('click', press);
  // the answer of a check is seen only while its button is held, as the role is
  const answerBtn = e => e.target.closest && e.target.closest('[data-peek]');
  const holdKey = e => e.key === ' ' || e.key === 'Enter';
  const hold = (e, on) => { const b = answerBtn(e); if (b) { e.preventDefault(); b.classList.toggle('held', on); } };
  document.addEventListener('pointerdown', e => { hold(e, true); if (answerBtn(e)) answerBtn(e).setPointerCapture(e.pointerId); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture', 'focusout']) document.addEventListener(ev, e => hold(e, false));
  document.addEventListener('keydown', e => { if (holdKey(e)) hold(e, true); });
  document.addEventListener('keyup', e => { if (holdKey(e)) hold(e, false); });
  document.addEventListener('contextmenu', e => { if (answerBtn(e)) e.preventDefault(); });
  window.addEventListener('blur', () => { for (const b of $$('.club-peek.held')) b.classList.remove('held'); });

  const allies = () => state.players.filter(p => isBlack(p) && p.id !== state.me.id).map(p => (p.role === 'don' ? t('club.don', { who: who(p.id) }) : who(p.id)));
  // what my checks found, under the role on its card
  const notes = () => (state.privateLog.length ? `<ul class="log club-notes">${state.privateLog.map(e => `<li>${rich(t('ui.nightNote', { n: e.day, text: t(e.key, e.params) }))}</li>`).join('')}</ul>` : '');

  // ---------- what a seat shows besides the name: only what the whole table knows ----------
  function seatTags(p) {
    const g = state.club, tags = [], fouls = g.fouls[p.id] || 0, out = g.out[p.id];
    if (['speech', 'defence', 'vote', 'lift'].includes(g.stage) && g.nominated.some(x => x.target === p.id)) tags.push(`<span class="tag club-named">${esc(t('club.seat.nominated'))}</span>`);
    if (fouls) tags.push(`<span class="tag club-fouls" title="${esc(t('club.seat.fouls', { n: fouls, max: g.maxFouls }))}">${'●'.repeat(fouls)}${'○'.repeat(g.maxFouls - fouls)}</span>`);
    if (g.muted.includes(p.id) && p.alive) tags.push(`<span class="tag">${esc(t('club.seat.muted'))}</span>`);
    return { tags: tags.join(''), out: out ? t('club.out.' + out.how) : '' };
  }

  // ---------- the votes so far ----------
  function votes() {
    const g = state.club, list = [...g.ballots];
    if (g.stage === 'vote') list.push({ day: g.day, round: g.vote.round, candidates: g.vote.candidates.slice(0, g.vote.index), votes: g.vote.votes, live: true });
    if (!list.length) return `<p class="muted small-text">${esc(t('votes.empty'))}</p>`;
    return list.reverse().map(b => ballot(b)).join('');
  }
  function ballot(b, heading = t('votes.day', { n: b.day })) {
    const row = (name, ids) => `<div class="vote-row"><span class="vote-target"><span>${rich(name)}</span><b>${ids.length}</b></span><span class="vote-voters">${rich(seats(ids))}</span></div>`;
    const rows = b.lift ? row(t('club.votes.lift'), b.yes) : b.candidates.map(id => row(who(id), Object.keys(b.votes).filter(v => b.votes[v] === id))).join('');
    return `<section class="vote-day"><div class="vote-day-head">${esc([heading, b.round > 1 ? t('club.votes.again') : ''].filter(Boolean).join(' · '))}${b.live ? `<span class="tag host">${esc(t('votes.live'))}</span>` : ''}</div>${rows}</section>`;
  }

  // ---------- the end: points, standings, the whole game ----------
  function standings() {
    if (!state.standings || !state.standings.length || Bots.withBots()) return '';
    return `<h3>${esc(t('club.standings'))}</h3><table class="club-table"><thead><tr><th></th><th>${esc(t('club.standings.name'))}</th><th>${esc(t('club.standings.games'))}</th><th>${esc(t('club.standings.wins'))}</th><th>${esc(t('club.standings.points'))}</th></tr></thead>
      <tbody>${state.standings.map((x, i) => `<tr class="${x.me ? 'me' : ''}"><td>${i + 1}</td><td>${esc(x.name)}</td><td>${x.games}</td><td>${x.wins}</td><td><b>${pts(x.points)}</b></td></tr>`).join('')}</tbody></table>`;
  }
  function story() {
    const g = state.club, li = (role, text) => `<li class="r-${piece(role)}">${rich(text)}</li>`;
    let html = '';
    for (let day = 1; day <= g.day; day++) {
      const gone = how => state.players.filter(p => g.out[p.id] && g.out[p.id].day === day && how.includes(g.out[p.id].how)).map(p => p.id);
      const voted = gone(['vote']), removed = gone(['table', 'left']), ballots = g.ballots.filter(b => b.day === day);
      const result = [voted.length ? t('club.story.out', { who: whoAll(voted) }) : t('recap.noneOut'), removed.length ? t('club.story.removed', { who: whoAll(removed) }) : ''].filter(Boolean).join(' ');
      html += `<section class="recap-step vote"><h4>${ICONS.vote}${esc(t('recap.vote', { n: day }))}</h4>${ballots.map(b => ballot(b, '')).join('')}<p class="recap-result ${voted.length ? 'bad' : ''}">${rich(result)}</p></section>`;
      const night = g.nights.find(n => n.day === day);
      if (!night) continue;
      const shots = Object.entries(night.shots).map(([by, to]) => li('mafia', t('club.story.shot', { by: who(by), to: who(to) })));
      const checks = g.checks.filter(x => x.day === day).map(x => { const don = roleOf(x.by) === 'don'; return li(don ? 'mafia' : 'cop', t('club.story.check', { by: who(x.by), to: who(x.target), found: t('club.found.' + (don ? (x.yes ? 'sheriff' : 'notSheriff') : x.yes ? 'mafia' : 'town')) })); });
      const best = day === 1 && g.best && g.best.ids.length ? li('citizen', t('club.story.best', { by: who(g.best.by), who: whoAll(g.best.ids) })) : '';
      html += `<section class="recap-step night"><h4>${ICONS.night}${esc(t('recap.night', { n: day }))}</h4><ul>${shots.join('')}${checks.join('')}${best}</ul><p class="recap-result ${night.killed ? 'bad' : 'good'}">${rich(night.killed ? t('club.news.killed', { who: who(night.killed) }) : t('club.news.miss'))}</p></section>`;
    }
    return html;
  }
  const roleOf = id => (playerById(id) || {}).role;
  const results = () => ({
    title: t('end.' + state.winner),
    rows: state.club.results.map(r => {
      const p = playerById(r.id), best = r.best ? t('club.score.best', { n: pts(r.best) }) : '', out = r.out && ['table', 'left'].includes(r.out.how) ? t('club.out.' + r.out.how) : '';
      return { first: r.won, icon: avatar(p.name, p.avatar, p.cos), who: rich(who(r.id)), note: `<span class="club-note">${roleTag(r.role)}<span class="muted small-text">${esc([best, out].filter(Boolean).join(' · '))}</span></span>`, value: pts(r.points) };
    }),
    more: `<p class="muted small-text">${esc(t('club.score.how'))}</p>${standings()}<h3>${esc(t('recap.title'))}</h3><div class="recap-steps">${story()}</div>`,
  });

  // ---------- turn alerts and the big announcements ----------
  // No sound or blinking title for a night move: it would tell the people around who has one.
  function needsMe() {
    const g = state.club;
    if (mine()) return { type: g.stage === 'best' ? 'club.alert.best' : 'alert.speech', key: stepKey() };
    if (!alive()) return null;
    if (g.stage === 'vote' && !g.vote.mine) return { type: 'alert.vote', key: `v${g.day}:${g.vote.round}` };
    if (g.stage === 'lift' && !g.lift.voted) return { type: 'alert.vote', key: `l${g.day}` };
    return null;
  }
  let last = '';
  function fx(quiet = false) {
    const g = state.club, key = [state.gameId, g.stage, g.day, g.vote ? `${g.vote.round}.${g.vote.index}` : '', g.stage === 'news' && g.news ? g.news.kind : ''].join(':'), was = last;
    last = key;
    if (quiet || was === key) return;
    heldCard = null; // not every stage has a big card of its own
    if (g.stage === 'news' && g.news) {
      const night = ['killed', 'miss'].includes(g.news.kind);
      showPhaseCard(night ? ICONS.speech : ICONS.vote, ...news(g.news));
      if (g.news.kind !== 'killed') sfx(night ? 'morning' : 'vote'); // someone leaving has a sound of its own
    } else if (g.stage === 'plan') { showPhaseCard(ICONS.night, title(), t('night.sleeps')); sfx('night'); }
    else if (g.stage === 'shot') sfx('night');
    else if (g.stage === 'vote') sfx('vote');
    else if (g.stage === 'speech' && !was.startsWith(`${state.gameId}:speech:`)) { showPhaseCard(ICONS.speech, t('club.day', { n: g.day }), t('club.day.first', { who: who(g.turn) })); if (g.day === 1) sfx('morning'); }
    else if (g.stage === 'over') {
      showPhaseCard(ICONS.ended, t('end.' + state.winner), '');
      sfx('win');
      if (state.winner !== 'draw') celebrate(state.winner);
    }
  }

  // ---------- the lobby ----------
  $('#addBot').insertAdjacentHTML('afterend', '<button id="fillBots" class="ghost small hidden" type="button" data-i18n="club.fillBots"></button>');
  $('#fillBots').onclick = async e => { e.target.disabled = true; await send('addBot', { fill: true, lang }); e.target.disabled = false; };
  for (const b of $$('#gameMode [data-mode]')) b.onclick = () => { if (isHost()) send('settings', { club: b.dataset.mode === 'club' }); };
  const chosen = () => !!(state && state.me && state.settings && state.settings.club);
  function lobby() {
    const club = chosen();
    for (const b of $$('#gameMode [data-mode]')) {
      const on = (b.dataset.mode === 'club') === club;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.disabled = !isHost() && !on;
    }
    $('#modeHint').textContent = t(club ? 'club.mode.hint' : 'club.mode.casualHint');
    $('#fillBots').classList.toggle('hidden', !club || !isHost() || state.players.length >= state.maxPlayers);
    if (!club) return;
    const voice = state.features && state.features.voice && state.settings.voice !== false;
    $('#setupSummary').innerHTML = ['roles', 'speech', 'vote', 'night', 'fouls', 'points', voice ? 'voice' : 'noVoice'].map(k => `<li>${esc(t('club.sum.' + k))}</li>`).join('');
    const missing = state.maxPlayers - state.players.length;
    $('#roleError').textContent = missing > 0 ? t('club.missing', { n: missing }) : '';
  }

  return {
    adapt, piece, isBlack, title, panel, order, secretPress, secretStep, nightDue, seatTags, votes, results, needsMe, fx, lobby, chosen,
    seenRole: () => { if (state && state.club && state.club.stage === 'deal' && !state.club.done) send('club', { move: 'done' }); },
    allies, notes, rich, plain, seats,
  };
})();
