'use strict';

// The sounds of all the games: recordings of cards, chips, dice and wood (public/sounds/, CC0) and
// wooden notes made here. A page calls Sounds.play('poker.card'); { quiet: true } is for what someone
// else did. The set is meant to stay in the background, so:
//   - a sound never starts on top of another: it waits for a moment, or isn't played at all;
//   - "your turn" comes last and is the one sound every game shares;
//   - while someone talks in the voice chat, everything drops to a third (voice.js calls duck()).
// The volume and the switch (settings menu) hold for all games on this device.

let audioCtx = null; // the page's only one: the voice chat listens for who is talking with it too

const Sounds = (() => {
  const SWITCH_KEY = 'mafia.alerts', VOLUME_KEY = 'sound.volume';
  const USUAL = 70; // the slider's place at which every sound is as loud as LEVELS were measured for
  const QUIET = 0.4, DUCKED = 0.33;

  let on = store.get(SWITCH_KEY) !== 'off';
  let volume = (v => (v === null || !(v >= 0 && v <= 100) ? USUAL : Number(v)))(store.get(VOLUME_KEY));

  // ---------- the sounds ----------
  // [gain, what to play]. The gains bring each one to its own loudness: turn and results -31 to -33,
  // dice and money -37 to -38, small moves -40 to -45 (K-weighted dB, loudest 100 ms).
  const melody = (k, notes, { at = 0, gap = 0.13, dur = 0.8 } = {}) => notes.forEach((f, i) => k.bar(f, { at: at + i * gap, dur }));
  const win = [0.0873, k => melody(k, [262, 330, 392, 523], { dur: 0.9 })];
  const coin = [0.111, k => { k.hit(['chip-lay-3'], { vol: 0.8 }); k.hit(['chip-lay-3'], { at: 0.1, rate: 1.12 }); }];
  const build = [0.107, k => { k.hit(['plank'], { vol: 0.8 }); k.hit(['wood-light-1'], { at: 0.14 }); }];
  const SOUNDS = {
    turn: [0.1131, k => { k.bar(392, { dur: 0.5, vol: 0.8 }); k.bar(523, { at: 0.13, dur: 0.7 }); }],
    gift: [0.0825, k => melody(k, [392, 523])],
    'gift.open': win,

    'mafia.count': [0.0945, k => k.hit(['wood-light-2', 'wood-light-3'])],
    'mafia.night': [0.0878, k => { k.hit(['cloth'], { vol: 0.7, rate: 0.85, lp: 1500 }); k.bar(262, { at: 0.12, dur: 1.1 }); k.bar(196, { at: 0.42, dur: 1.4 }); }],
    'mafia.morning': [0.0825, k => { k.hit(['card-place-1'], { vol: 0.4 }); melody(k, [330, 392, 523], { at: 0.05, gap: 0.14 }); }],
    'mafia.vote': [0.1643, k => { k.hit(['wood-knock']); k.hit(['wood-light-1'], { at: 0.2, vol: 0.8 }); }],
    'mafia.death': [0.0898, k => { k.hit(['leather-drop'], { lp: 1800 }); k.bar(165, { at: 0.06, dur: 1.2, vol: 0.9 }); }],
    'mafia.win': win,

    'mono.dice': [0.1873, k => k.hit(['dice-throw-3', 'die-throw-2', 'die-throw-3'], { lp: 4000 })],
    'mono.land': [0.1039, k => k.hit(['die-throw-4'], { rate: 0.95, lp: 2500 })],
    'mono.card': [0.114, k => k.hit(['card-slide-2', 'card-slide-5'], { lp: 4500 })],
    'mono.jail': [0.0953, k => k.hit(['book-close'], { rate: 0.75, lp: 1800 })],
    'mono.coin': coin,
    'mono.pay': [0.0842, k => k.hit(['card-slide-3'], { lp: 3000 })],
    'mono.build': build,
    'mono.win': win,

    'cit.coin': coin,
    'cit.build': build,
    'cit.win': win,

    'spy.reveal': [0.083, k => { k.hit(['card-fan-1'], { vol: 0.7, lp: 3500 }); melody(k, [392, 523], { at: 0.45, gap: 0.14 }); }],

    'poker.deal': [0.0756, k => { k.hit(['card-slide-1', 'card-slide-2']); k.hit(['card-slide-1', 'card-slide-2'], { at: 0.18, rate: 1.06 }); }],
    'poker.card': [0.0858, k => k.hit(['card-place-1'], { lp: 4500 })],
    'poker.chips': [0.0825, k => { k.hit(['chip-lay-3'], { vol: 0.8 }); k.hit(['chip-lay-3'], { at: 0.08, rate: 1.1 }); }],
    'poker.check': [0.0845, k => { k.hit(['wood-light-2']); k.hit(['wood-light-3'], { at: 0.13, vol: 0.8 }); }],
    'poker.fold': [0.0932, k => k.hit(['card-slide-5'], { rate: 0.9, lp: 2500 })],
    'poker.tick': [0.0813, k => k.hit(['wood-light-1'], { rate: 1.15 })],
    'poker.drama': [0.1182, k => k.hit(['card-slide-8'], { rate: 0.8, lp: 2500 })],
    'poker.win': [0.082, k => { k.hit(['chips-handle-5'], { vol: 0.5, lp: 2600 }); melody(k, [330, 392, 523], { at: 0.35 }); }],
  };
  // how long the next sound waits after one of these, in seconds; after any other a quarter of a second
  const HOLDS = { turn: 0.8, 'mafia.night': 0.9, 'mafia.morning': 0.9, 'mafia.death': 0.9, 'mono.dice': 0.4, 'poker.deal': 0.4 };
  const LAST = ['turn', 'mafia.death', 'mafia.win', 'mono.win', 'cit.win', 'poker.win']; // let the others of the same moment go first, and are never dropped

  // ---------- the way out: volume, then the voice chat's drop ----------
  let master = null, drop = null, white = null;
  const level = () => (volume / USUAL) ** 2;
  function out() {
    if (master) return master;
    master = audioCtx.createGain();
    drop = audioCtx.createGain();
    master.gain.value = level();
    master.connect(drop).connect(audioCtx.destination);
    white = audioCtx.createBuffer(1, audioCtx.sampleRate / 2, audioCtx.sampleRate);
    const d = white.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return master;
  }
  let ducked = false, back = null;
  function duck(talking) {
    if (!drop) return;
    const to = v => drop.gain.setTargetAtTime(v, audioCtx.currentTime, 0.06);
    if (talking) { clearTimeout(back); back = null; if (!ducked) { ducked = true; to(DUCKED); } }
    else if (ducked && !back) back = setTimeout(() => { back = null; ducked = false; to(1); }, 900); // not between two words
  }

  // ---------- recordings: fetched at the first touch, only this game's ----------
  const tapes = new Map(); // name -> AudioBuffer, or null while it loads
  const namesIn = play => { const all = []; play({ hit: names => all.push(...names), bar() {} }); return all; };
  async function fetchTape(name) {
    tapes.set(name, null);
    try {
      const res = await fetch(`/sounds/${name}.mp3`);
      if (!res.ok) throw new Error(res.status);
      tapes.set(name, await audioCtx.decodeAudioData(await res.arrayBuffer()));
    } catch { tapes.delete(name); } // asked for again at the next touch; until then this one is silent
  }
  function load() {
    if (!on || !volume) return;
    for (const [id, [, play]] of Object.entries(SOUNDS)) {
      if (id.startsWith(`${Site.game}.`)) for (const name of namesIn(play)) if (!tapes.has(name)) fetchTape(name);
    }
  }
  // browsers only allow sound after the user has interacted with the page
  document.addEventListener('pointerdown', () => {
    if (!audioCtx && window.AudioContext) audioCtx = new AudioContext();
    if (!audioCtx) return;
    if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
    load();
  }, { capture: true });

  // ---------- playing ----------
  function kit(gain, start) {
    const filter = f => { const lp = audioCtx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = f; lp.Q.value = 0.5; lp.connect(out()); return lp; };
    const fade = (at, vol, attack, dur) => {
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(vol, at + attack);
      g.gain.exponentialRampToValueAtTime(vol * 0.0015, at + dur);
      return g;
    };
    return {
      // a recording: one of several takes at a slightly different speed, so it never repeats exactly
      hit(names, { at = 0, vol = 1, rate = 1, lp = 6000 } = {}) {
        const tape = tapes.get(names[Math.floor(Math.random() * names.length)]);
        if (!tape) return;
        const src = audioCtx.createBufferSource(), g = audioCtx.createGain();
        src.buffer = tape;
        src.playbackRate.value = rate * (0.97 + Math.random() * 0.06);
        g.gain.value = vol * gain;
        src.connect(g).connect(filter(lp));
        src.start(start + at);
      },
      // a wooden bar under a soft mallet: the note, two short overtones where wood has them, a felt thump
      bar(f, { at = 0, vol = 1, dur = 0.7 } = {}) {
        const from = start + at, v = vol * gain * 0.5, to = filter(3200);
        for (const [times, long, loud] of [[1, 1, 1], [3.93, 0.22, 0.16], [9.4, 0.07, 0.04]]) {
          const o = audioCtx.createOscillator();
          o.frequency.value = f * times;
          o.connect(fade(from, v * loud, 0.004, dur * long)).connect(to);
          o.start(from);
          o.stop(from + dur * long + 0.05);
        }
        const thump = audioCtx.createBufferSource();
        thump.buffer = white;
        thump.connect(fade(from, vol * gain * 0.12, 0.006, 0.05)).connect(filter(500));
        thump.start(from, Math.random() * 0.3);
        thump.stop(from + 0.1);
      },
    };
  }

  let free = 0; // when the next sound may start
  let latest = { id: '', at: 0 };
  function start(id, quiet) {
    if (!on || !volume || audioCtx.state !== 'running') return;
    const now = audioCtx.currentTime, last = LAST.includes(id);
    if (id === latest.id && now - latest.at < 0.25) return; // the flop's three cards are one sound
    const at = Math.max(now, free);
    if (at - now > 0.6 && !last) return; // too late to belong to what's seen
    latest = { id, at };
    free = at + (HOLDS[id] || 0.25);
    const [gain, play] = SOUNDS[id];
    out();
    play(kit(gain * (quiet ? QUIET : 1), at));
  }
  function play(id, { quiet = false } = {}) {
    if (!on || !volume || !audioCtx || !SOUNDS[id]) return;
    // a hidden tab's timers run late, and there "your turn" is what the player waits for
    if (LAST.includes(id) && !document.hidden) setTimeout(() => start(id, quiet), 60);
    else start(id, quiet);
  }

  // ---------- settings ----------
  function setVolume(v) {
    volume = Math.min(100, Math.max(0, Math.round(v)));
    store.set(VOLUME_KEY, volume === USUAL ? null : String(volume));
    if (master) master.gain.setTargetAtTime(level(), audioCtx.currentTime, 0.02);
    if (audioCtx) load();
  }
  function setOn(v) {
    on = v;
    store.set(SWITCH_KEY, on ? null : 'off');
    if (on && !volume) setVolume(USUAL);
    if (on && audioCtx) load();
  }
  return { play, duck, out, setVolume, setOn, get on() { return on; }, get volume() { return volume; }, get list() { return Object.fromEntries(Object.entries(SOUNDS).map(([id, [, p]]) => [id, namesIn(p)])); } };
})();
