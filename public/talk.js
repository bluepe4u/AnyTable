'use strict';

// Voice chat and reactions behind one button in the top bar, the same in every game: the only spot
// that is in view on every table and every screen. The page says what can be sent and when; voice.js
// puts its own controls into #gameVoiceSlot.
const Talk = (() => {
  const HOLD_MS = 200; // shorter than this is a tap, which opens the panel
  const MIC = '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/>';
  const FACE = '<path d="M21 12a8.5 8.5 0 0 1-12.4 7.6L4 21l1.4-4.6A8.5 8.5 0 1 1 21 12z"/><path d="M9 13.6a4 4 0 0 0 6 0M9.4 9.6v.01M14.6 9.6v.01"/>';
  const btn = $('#talkBtn');
  const pop = $('#talkPop');
  const box = $('#talkReact');
  let cfg = null; // { items(): [{ id, html, label }], can(), send(id) }
  let shown = ''; // what the panel holds now: buttons aren't replaced under a finger

  const layer = document.createElement('div');
  layer.className = 'react-layer';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);

  const isOpen = () => !pop.classList.contains('hidden');
  function place() {
    const r = btn.getBoundingClientRect();
    pop.style.top = `${r.bottom + 8}px`;
    pop.style.left = `${Math.max(8, Math.min(r.right, innerWidth - 8) - pop.offsetWidth)}px`;
  }
  function open(on) {
    pop.classList.toggle('hidden', !on);
    btn.setAttribute('aria-expanded', String(on));
    if (on) place();
  }

  function paintButton() {
    const { joined, live, count } = Voice;
    btn.classList.toggle('live', live);
    btn.classList.toggle('joined', joined);
    const key = [joined, count, lang].join('|');
    if (btn.dataset.key === key) return;
    btn.dataset.key = key;
    btn.innerHTML = `${svgIcon(joined ? MIC : FACE)}<span class="talk-label">${esc(t('talk.button'))}</span>${count ? `<span class="voice-count">${count}</span>` : ''}`;
    btn.title = t(joined ? 'talk.hintJoined' : 'talk.title');
    btn.setAttribute('aria-label', t('talk.title'));
  }

  function paintReactions() {
    const can = cfg.can();
    const items = can ? cfg.items() : [];
    const key = [can, lang, ...items.map(i => i.id)].join('|');
    if (key === shown) return;
    shown = key;
    box.classList.toggle('wide', items.some(i => i.wide));
    box.innerHTML = can
      ? items.map(i => `<button class="react-btn" type="button" data-react="${esc(i.id)}" aria-label="${esc(i.label || i.id)}">${i.html || esc(i.id)}</button>`).join('')
      : `<p class="muted small-text">${esc(t('talk.notNow'))}</p>`;
    for (const b of box.querySelectorAll('[data-react]')) b.onclick = () => cfg.send(b.dataset.react);
    if (isOpen()) place();
  }

  // hold the button to talk, tap it to open the panel
  let timer = null;
  let held = false;
  btn.addEventListener('pointerdown', e => {
    held = false;
    if (!Voice.joined || !Voice.pushToTalk || e.button) return;
    btn.setPointerCapture?.(e.pointerId);
    timer = setTimeout(() => {
      held = true;
      if (Voice.blocked) toast(Voice.blocked, 'info'); // it would be odd to talk to nobody without knowing
      Voice.press(true);
    }, HOLD_MS);
  });
  const release = () => { clearTimeout(timer); if (held) Voice.press(false); };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(ev, release);
  // looking away ends it, also before it began: the microphone never opens in the background
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  btn.addEventListener('contextmenu', e => { if (Voice.joined) e.preventDefault(); });
  btn.onclick = () => { if (held) { held = false; return; } open(!isOpen()); };

  document.addEventListener('pointerdown', e => { if (isOpen() && !e.target.closest('#talkPop, #talkBtn')) open(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) { if (document.activeElement !== document.body) btn.focus(); open(false); } }); // back to the button only for someone moving with Tab
  window.addEventListener('resize', () => { if (isOpen()) place(); });
  document.addEventListener('voice:change', () => { if (cfg) { paintButton(); if (isOpen()) place(); } });

  return {
    use(options) { cfg = options; },
    // call on every render, after Voice.update
    update() {
      const inGame = !['lobby', 'home'].includes(document.body.dataset.phase);
      btn.classList.toggle('hidden', !inGame);
      if (!inGame) { release(); return open(false); }
      paintButton();
      paintReactions();
    },
    // an emoji floats up from the player who sent it (el: their place on the page)
    float(emoji, el) {
      const r = el ? el.getBoundingClientRect() : { left: innerWidth / 2, width: 0, top: innerHeight / 2 };
      const e = document.createElement('span');
      e.className = 'reaction';
      e.textContent = emoji;
      e.style.left = `${r.left + r.width / 2}px`;
      e.style.top = `${r.top + 8}px`;
      e.style.setProperty('--dx', `${Math.round(Math.random() * 50 - 25)}px`);
      e.style.setProperty('--rot', `${Math.round(Math.random() * 30 - 15)}deg`);
      layer.append(e);
      e.addEventListener('animationend', () => e.remove());
      setTimeout(() => e.remove(), 2500); // in case the animation never runs
    },
    // the shared emoji, a game's own ones and those the player has bought
    emoji: extra => [...new Set(['👍', '👎', '😂', '🤔', '😱', '🤥', '🔥', '💀', ...extra, ...((account && account.reactions) || [])])].map(id => ({ id })),
  };
})();
