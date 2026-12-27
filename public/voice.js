'use strict';

// Voice chat for all the games: push-to-talk (or an open mic) straight between the browsers in a
// room (WebRTC, one connection per pair). The page says who may hear whom (route); a phone only
// sends its audio to people allowed to hear it, only while its player talks, and mutes anyone it
// shouldn't hear. Without a live connection to the server nobody is heard: the page wouldn't know
// that the night has begun. Someone without a microphone can listen.
// With the room's transcripts on, each phone also turns its own player's speech into text
// (the browser's speech recognition) and sends the lines to the server.

const Voice = (() => {
  const MODE_KEY = 'voice.mode';
  const MUTED_KEY = 'voice.muted'; // people I don't want to hear (their account ids), on this device
  const ROOM_KEY = 'voice.room'; // this tab was in the voice chat of this room: back into it after a reload
  const ICE_MS = 6 * 60 * 60 * 1000; // the relay's password lasts twelve hours
  const SILENT = ['night', 'floor', 'hush']; // channels in which nobody hears me
  const SECRET = ['mafia', 'streamerNight']; // and those where I may be saying what the others mustn't hear
  const PTT = 'ptt', OPEN = 'open';
  const MIC = '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/>';
  const MIC_OFF = '<path d="M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3"/><path d="M19 11a7 7 0 0 1-11.3 5.5M5 11a7 7 0 0 0 .5 2.6M12 18v3M3 3l18 18"/>';
  const SOUND = '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>';
  const SOUND_OFF = '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>';
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const keyboard = matchMedia('(hover: hover) and (pointer: fine)');

  let cfg = null; // { socket, route(from, to), channel(), transcripts(), clipMeta(), glow(), sink() }
  let joined = false;
  let joining = false;
  let visits = 0; // how often this tab has come in: an answer to an earlier visit doesn't count
  let conn = 0; // this visit's number from the server; 0 while it doesn't know we're here
  let relay = false; // connect through the relay only (the table is open to strangers)
  let mic = null; // { stream, track }; null: only listening
  let ice = null; // { servers, at }
  let present = []; // who is in the room's voice chat: { id, conn, mic }
  let room = ''; // the code of the room we're in
  let mode = store.get(MODE_KEY) === OPEN ? OPEN : PTT;
  let talking = false; // the mic is live right now
  let pttHeld = false;
  let openMuted = false;
  let channel = 'all';
  let recog = null;
  let recogWanted = false;
  let serverStt = false; // the server transcribes uploaded clips (better than the browser's recognition)
  const muted = new Set((() => { try { return JSON.parse(store.get(MUTED_KEY)) || []; } catch { return []; } })());
  const peers = new Map(); // pid -> { pid, conn, pc, sender, sent, audio, lead, queue, tries, timer, lost }
  const levels = new Map(); // pid -> analyser for the "speaking" glow

  const me = () => state && state.me && state.me.id;
  const people = () => (state ? [...state.players.filter(p => !p.bot), ...state.spectators] : []);
  const person = pid => people().find(p => p.id === pid);
  const floorNames = () => [...state.players, ...state.spectators].filter(p => state.floor?.ids.includes(p.id)).map(p => p.name).join(', ');
  const isMuted = pid => { const p = person(pid); return !!p && muted.has(p.userId); };
  const speakers = () => present.filter(p => p.mic).map(p => p.id);

  // ---------- the controls (in the lobby's card, and in the window of the top bar's button) ----------
  document.body.insertAdjacentHTML('beforeend', '<div id="voiceDock" class="voice-dock hidden"></div>');
  const dock = document.getElementById('voiceDock');
  // Changes only what looks different now: replacing the button mid-press would cut the speaker off
  function put(sel, html, cls) {
    const el = dock.querySelector(sel);
    el.classList.toggle('hidden', html === null);
    if (cls !== undefined) el.className = `${cls}${html === null ? ' hidden' : ''}`;
    if (html !== null && el.shown !== html) { el.shown = html; el.innerHTML = html; }
    return el;
  }

  const changed = () => { document.body.classList.toggle('in-voice', joined); document.dispatchEvent(new Event('voice:change')); }; // for the button in the top bar (talk.js)
  function render() {
    if (!cfg) return;
    changed();
    // nobody to talk to in a game against bots only
    dock.classList.toggle('hidden', !room || (!joined && document.body.dataset.phase !== 'lobby' && people().length < 2));
    if (!room) return;
    const view = joined ? 'in' : 'out';
    if (dock.dataset.view !== view) { dock.dataset.view = view; (joined ? buildIn : buildOut)(); }
    if (!joined) {
      const names = present.map(p => person(p.id)).filter(Boolean).map(p => p.name);
      put('.voice-join', `${svgIcon(MIC)}<span>${esc(t('voice.join'))}</span>${names.length ? `<span class="voice-count">${names.length}</span>` : ''}`).disabled = joining;
      put('.voice-who', names.length ? esc(t('voice.with', { names: names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '') })) : null);
      return;
    }
    const silent = SILENT.includes(channel);
    const name = floorNames();
    const alone = !present.some(p => p.id !== me());
    put('.voice-ch', esc(alone ? t('voice.alone') : t('voice.ch.' + channel, { name })), `voice-ch ch-${channel}`);
    put('.voice-rec', cfg.transcripts() ? `● ${esc(t('voice.rec'))}` : null).title = t('voice.recHint');
    const label = !mic ? 'voice.micOn' : silent ? 'voice.silent.' + channel : mode === PTT ? 'voice.hold' : openMuted ? 'voice.unmute' : 'voice.mute';
    const talk = put('.voice-talk', `${svgIcon(!mic || (mode === OPEN && openMuted) ? MIC_OFF : MIC)}<span>${esc(t(label, { name }))}</span>`,
      `voice-talk ${mic ? mode : ''} ${api.live ? 'live' : ''}`);
    talk.disabled = !!mic && silent;
    put('.voice-key', !mic ? esc(t('voice.listening')) : mode === PTT && !silent && keyboard.matches ? esc(t('voice.holdKey')) : null);
    dock.querySelector('.voice-modes').classList.toggle('hidden', !mic);
    for (const b of dock.querySelectorAll('[data-vmode]')) { b.classList.toggle('on', b.dataset.vmode === mode); b.setAttribute('aria-pressed', String(b.dataset.vmode === mode)); b.textContent = t('voice.' + b.dataset.vmode); }
    const leaveBtn = dock.querySelector('.voice-leave');
    leaveBtn.title = t('voice.leave');
    leaveBtn.setAttribute('aria-label', t('voice.leave'));
    put('.voice-people', alone ? null : present.filter(p => p.id !== me()).map(p => {
      const who = person(p.id);
      if (!who) return '';
      const off = isMuted(p.id);
      const note = peers.get(p.id)?.lost ? t('voice.noLink') : off ? t('voice.mutedByYou') : p.mic ? '' : t('voice.listens');
      const act = t(off ? 'voice.hearThem' : 'voice.muteThem', { name: who.name });
      return `<li data-pid="${esc(p.id)}">${avatar(who.name, who.avatar, who.cos)}<span class="voice-name"><b>${esc(who.name)}</b>${note ? `<small>${esc(note)}</small>` : ''}</span>
        <button class="voice-mute ${off ? 'off' : ''}" type="button" data-mute="${esc(p.id)}" aria-pressed="${off}" aria-label="${esc(act)}" title="${esc(act)}">${svgIcon(off ? SOUND_OFF : SOUND)}</button></li>`;
    }).join(''));
  }

  function buildOut() {
    dock.innerHTML = '<button class="voice-join" type="button"></button><p class="voice-who"></p>';
    dock.querySelector('.voice-join').onclick = () => join();
  }
  function buildIn() {
    dock.innerHTML = `<div class="voice-row"><span class="voice-ch" aria-live="polite"></span><button class="ghost small voice-leave" type="button">×</button></div>
      <span class="voice-rec"></span><button class="voice-talk" type="button"></button><span class="voice-key"></span>
      <div class="voice-modes"><button data-vmode="ptt" type="button"></button><button data-vmode="open" type="button"></button></div><ul class="voice-people"></ul>`;
    dock.querySelector('.voice-leave').onclick = () => leave();
    for (const b of dock.querySelectorAll('[data-vmode]')) b.onclick = () => { mode = b.dataset.vmode; store.set(MODE_KEY, mode); openMuted = false; applyMic(); render(); };
    dock.querySelector('.voice-people').onclick = e => { const b = e.target.closest('[data-mute]'); if (b) mutePerson(b.dataset.mute); };
    const talk = dock.querySelector('.voice-talk');
    talk.addEventListener('pointerdown', e => {
      if (!mic || mode !== PTT || e.button) return;
      e.preventDefault();
      talk.setPointerCapture?.(e.pointerId);
      hold(true);
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) talk.addEventListener(ev, () => hold(false));
    talk.addEventListener('contextmenu', e => e.preventDefault());
    // Space and Enter hold it too
    talk.addEventListener('keydown', e => { if (mic && mode === PTT && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); if (!e.repeat) hold(true); } });
    talk.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') hold(false); });
    talk.onclick = () => {
      if (!mic) return turnMicOn();
      if (mode === OPEN) { openMuted = !openMuted; applyMic(); render(); }
    };
  }

  function hold(on) {
    if (pttHeld === on) return;
    pttHeld = on && joined && mode === PTT;
    applyMic();
    render();
  }

  // hold V to talk (not while typing)
  document.addEventListener('keydown', e => {
    if (!joined || mode !== PTT || e.code !== 'KeyV' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    hold(true);
  });
  document.addEventListener('keyup', e => { if (e.code === 'KeyV') hold(false); });
  window.addEventListener('blur', () => hold(false));

  function mutePerson(pid) {
    const p = person(pid);
    if (!p || !p.userId) return;
    if (!muted.delete(p.userId)) muted.add(p.userId);
    store.set(MUTED_KEY, muted.size ? JSON.stringify([...muted].slice(-200)) : null);
    routeAll();
    render();
  }

  // ---------- the microphone ----------
  async function getMic() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const track = stream.getAudioTracks()[0];
    track.enabled = false;
    // unplugged, or taken away by the system: try the one that is left, else go on listening
    track.onended = async () => {
      if (!mic || mic.track !== track) return;
      setMic(null);
      try { setMic(await getMic()); } catch { toast(t('voice.micLost')); }
    };
    return { stream, track };
  }
  function setMic(next) {
    if (!joined && next) return stopMic(next); // left while the browser was still asking
    const old = mic;
    mic = next;
    levels.delete(me());
    if (mic) watchLevel(me(), mic.stream);
    if (conn) cfg.socket.emit('voice:mic', { on: !!mic });
    applyMic();
    if (old) stopMic(old);
    render();
  }
  function stopMic(m) { for (const tr of m.stream.getTracks()) { tr.onended = null; tr.stop(); } }
  async function turnMicOn() {
    try { setMic(await getMic()); } catch (e) { toast(micProblem(e)); }
  }
  const micProblem = e => t(e && e.name === 'NotAllowedError' ? 'voice.denied' : 'voice.noMic');

  // ---------- joining and leaving ----------
  async function join({ quiet = false } = {}) {
    if (joined || joining || !room) return;
    const here = room;
    joining = true;
    render();
    if (!audioCtx && window.AudioContext) audioCtx = new AudioContext();
    let got = null, problem = null;
    try { got = await getMic(); } catch (e) { problem = e; }
    await loadIce();
    joining = false;
    if (room !== here) { if (got) stopMic(got); return render(); } // left the room meanwhile
    joined = true;
    pttHeld = false;
    channel = cfg.channel();
    openMuted = quiet; // back after a reload: nobody is on air without having asked for it
    setMic(got);
    if (problem && !quiet) toast(`${micProblem(problem)} ${t('voice.listenOnly')}`);
    try { sessionStorage.setItem(ROOM_KEY, room); } catch {}
    enter();
    render();
  }

  async function loadIce() {
    if (ice && Date.now() - ice.at < ICE_MS) return;
    const res = await fetch('/api/voice/ice', { headers: { Authorization: `Bearer ${store.get(AUTH_KEY)}` } }).then(r => r.json()).catch(() => null);
    if (!res || !res.ok) { ice ||= { servers: [{ urls: 'stun:stun.l.google.com:19302' }], at: 0 }; return; }
    ice = { servers: res.iceServers, at: Date.now() };
    serverStt = !!res.stt;
  }

  // My address stays hidden from the others at a table open to strangers, and always for a streamer:
  // through our relay or not at all.
  const hidden = () => relay || store.get('mafia.streamer') === 'on';
  const hasRelay = () => ice.servers.some(s => [].concat(s.urls).some(u => u.startsWith('turn')));

  // tell the server we're here; every connection from before belongs to the past
  function enter() {
    dropAll();
    conn = 0;
    const visit = ++visits;
    cfg.socket.emit('voice:join', { mic: !!mic }, async res => {
      if (!joined || visit !== visits || !res) return;
      if (!res.ok) { toast(t(res.error.key)); return leave(); }
      relay = !!res.relay;
      present = res.peers;
      if (hidden() && !hasRelay()) {
        await loadIce(); // the list of servers may have failed to load
        if (!joined || visit !== visits) return;
        if (!hasRelay()) { toast(t('voice.noRelay')); return leave(); }
      }
      conn = res.conn;
      onPeers({ peers: present });
    });
  }

  function leave({ tell = true } = {}) {
    if (!joined) return;
    joined = false;
    pttHeld = false;
    applyMic();
    stopRecognition();
    finishClip();
    if (tell) cfg.socket.emit('voice:leave');
    conn = 0;
    dropAll();
    if (mic) stopMic(mic);
    mic = null;
    levels.clear();
    try { sessionStorage.removeItem(ROOM_KEY); } catch {}
    render();
    paintSpeaking();
  }

  // ---------- one connection per person ----------
  // Of each pair one browser leads: it makes the offers, the other answers. So they never collide.
  function connect({ id: pid, conn: theirs }) {
    dropPeer(pid);
    const pc = new RTCPeerConnection({ iceServers: ice.servers, iceTransportPolicy: hidden() ? 'relay' : 'all', bundlePolicy: 'max-bundle' });
    const audio = new Audio();
    audio.autoplay = true;
    const p = { pid, conn: theirs, pc, audio, sender: null, sent: null, lead: String(me()) > String(pid), queue: Promise.resolve(), tries: 0, timer: null, lost: false };
    peers.set(pid, p);
    pc.ontrack = e => {
      const s = new MediaStream([e.track]);
      audio.srcObject = s;
      audio.play().catch(() => {});
      watchLevel(pid, s);
      routeAll();
    };
    pc.onicecandidate = e => { if (e.candidate) say(p, { candidate: e.candidate }); };
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'connected') { p.tries = 0; clearTimeout(p.timer); if (p.lost) { p.lost = false; render(); } }
      else if (s === 'failed') recover(p, 500);
      else if (s === 'disconnected') recover(p, 4000); // often comes back by itself
    };
    if (p.lead) {
      p.sender = pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
      inTurn(p, () => offer(p));
    }
    recover(p, 12000); // unless it's connected by then
    return p;
  }

  const say = (p, data) => cfg.socket.emit('voice:signal', { to: p.pid, conn: p.conn, data });
  // the steps of one connection never overlap
  const inTurn = (p, fn) => { p.queue = p.queue.then(() => (p.pc.signalingState === 'closed' ? null : fn())).catch(e => console.warn('voice', p.pid, e)); };
  async function offer(p, iceRestart = false) {
    await p.pc.setLocalDescription(await p.pc.createOffer({ iceRestart }));
    say(p, { description: p.pc.localDescription });
  }
  // no sound yet, or not any more: look for another way through, less and less often
  function recover(p, ms) {
    clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      if (peers.get(p.pid) !== p || p.pc.connectionState === 'connected') return;
      p.tries += 1;
      if (p.tries > 1 && !p.lost) { p.lost = true; render(); }
      if (p.lead) inTurn(p, () => offer(p, true)); else say(p, { restart: true });
      recover(p, Math.min(60000, 8000 * p.tries));
    }, ms);
  }

  function dropPeer(pid) {
    const p = peers.get(pid);
    if (!p) return;
    clearTimeout(p.timer);
    p.pc.close();
    p.audio.srcObject = null;
    peers.delete(pid);
    levels.delete(pid);
  }
  const dropAll = () => { for (const pid of [...peers.keys()]) dropPeer(pid); };

  function onSignal({ from, conn: theirs, data }) {
    const p = peers.get(from);
    if (!joined || !p || p.conn !== theirs || !data) return; // meant for a connection that's gone
    const { pc } = p;
    inTurn(p, async () => {
      if (data.description) {
        await pc.setRemoteDescription(data.description);
        if (data.description.type !== 'offer') return;
        if (!p.sender) {
          const tr = pc.getTransceivers()[0];
          tr.direction = 'sendrecv';
          p.sender = tr.sender;
        }
        await pc.setLocalDescription(await pc.createAnswer());
        say(p, { description: pc.localDescription });
        routeAll();
      } else if (data.candidate) await pc.addIceCandidate(data.candidate);
      else if (data.restart && p.lead) await offer(p, true);
    });
  }

  function onPeers({ peers: list, relay: strangers = relay }) {
    present = list || [];
    relay = strangers; // before connecting to anyone new: the table may have been opened to strangers
    if (joined && conn) {
      for (const p of present) if (p.id !== me() && peers.get(p.id)?.conn !== p.conn) connect(p);
      for (const pid of [...peers.keys()]) if (!present.some(p => p.id === pid)) dropPeer(pid);
      applyMic(); // someone with the floor may have come or gone
    }
    render();
  }

  // ---------- who hears whom ----------
  // Send my audio only while I talk and only to people allowed to hear me; mute people I'm not
  // allowed to hear, and those I don't want to.
  function routeAll() {
    if (!joined) return;
    const mine = me();
    const sink = cfg.sink ? cfg.sink() : '';
    for (const [pid, p] of peers) {
      const send = talking && cfg.route(mine, pid) ? mic.track : null;
      if (p.sender && p.sent !== send) { p.sent = send; p.sender.replaceTrack(send).catch(() => { p.sent = undefined; }); }
      p.audio.muted = !cfg.route(pid, mine) || isMuted(pid);
      if (p.audio.setSinkId && (p.audio.sinkId || '') !== sink) p.audio.setSinkId(sink).catch(() => {});
    }
  }

  // The people who hear me have changed. Whoever was talking (or holding the button through the
  // night) starts anew: what was meant for a few must never run on in front of everyone.
  function onChannel(was) {
    pttHeld = false;
    if (mode === OPEN && mic && !openMuted && SECRET.includes(was)) {
      openMuted = true;
      toast(t('voice.morning'), 'info');
    }
  }

  function applyMic() {
    if (joined) {
      const was = channel;
      channel = cfg.channel();
      if (channel !== was) onChannel(was);
    }
    talking = !!(joined && conn && mic && !SILENT.includes(channel) && (mode === PTT ? pttHeld : !openMuted));
    if (mic) mic.track.enabled = talking;
    routeAll();
    const transcribe = talking && cfg.transcripts();
    if (serverStt) { if (transcribe) resumeClip(); else pauseClip(); } else if (transcribe) startRecognition(); else stopRecognition();
  }

  // ---------- transcripts, preferred way: record my own speech, the server transcribes it ----------
  // One recording spans several presses close together (paused in between), so short replies
  // share one clip: fewer requests to the speech-to-text service, and silence is never recorded.
  const CLIP_GAP_MS = 12000; // a longer pause sends the clip
  const CLIP_MAX_MS = 45000;
  let clip = null; // { rec, chunks, meta, startedAt, idle }
  function resumeClip() {
    const meta = cfg.clipMeta && cfg.clipMeta();
    if (!meta || !mic || !window.MediaRecorder) return;
    if (clip && (clip.meta.phase !== meta.phase || clip.meta.day !== meta.day || Date.now() - clip.startedAt > CLIP_MAX_MS)) finishClip();
    if (clip) {
      clearTimeout(clip.idle);
      if (clip.rec.state === 'paused') clip.rec.resume();
      return;
    }
    const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(m => MediaRecorder.isTypeSupported(m)) || '';
    const rec = new MediaRecorder(mic.stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 24000 });
    const c = { rec, chunks: [], meta, startedAt: Date.now(), idle: null };
    rec.ondataavailable = e => { if (e.data.size) c.chunks.push(e.data); };
    rec.onstop = () => upload(c);
    rec.start();
    clip = c;
  }
  function pauseClip() {
    if (!clip || clip.rec.state !== 'recording') return;
    clip.rec.pause();
    clearTimeout(clip.idle);
    clip.idle = setTimeout(finishClip, CLIP_GAP_MS);
  }
  function finishClip() {
    if (!clip) return;
    clearTimeout(clip.idle);
    if (clip.rec.state !== 'inactive') clip.rec.stop();
    clip = null;
  }
  async function upload(c) {
    const blob = new Blob(c.chunks, { type: c.rec.mimeType || 'audio/webm' });
    if (blob.size < 1500) return;
    const q = new URLSearchParams({ code: c.meta.code, phase: c.meta.phase, day: String(c.meta.day) });
    try {
      await fetch('/api/voice/clip?' + q, { method: 'POST', headers: { 'Content-Type': blob.type, Authorization: `Bearer ${store.get(AUTH_KEY)}` }, body: blob });
    } catch {}
  }

  // ---------- transcripts: this phone's own speech, as text ----------
  function startRecognition() {
    recogWanted = true;
    if (!Recognition || recog) return;
    recog = new Recognition();
    recog.lang = lang === 'ru' ? 'ru-RU' : 'en-US';
    recog.continuous = true;
    recog.interimResults = false;
    recog.onresult = e => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal && r[0].transcript.trim()) cfg.socket.emit('voice:transcript', { text: r[0].transcript.trim() }, () => {});
      }
    };
    recog.onend = () => {
      recog = null;
      if (recogWanted && talking) startRecognition(); // the browser stops after a pause: keep going
    };
    recog.onerror = () => {};
    try { recog.start(); } catch { recog = null; }
  }

  function stopRecognition() {
    recogWanted = false;
    // let it finish the last phrase (push-to-talk release), then it ends on its own
    if (recog) try { recog.stop(); } catch {}
  }

  // ---------- the "speaking" glow on avatars ----------
  function watchLevel(pid, s) {
    if (!audioCtx) return;
    try {
      const src = audioCtx.createMediaStreamSource(s);
      const an = audioCtx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      levels.set(pid, { an, buf: new Uint8Array(an.fftSize) });
    } catch {}
  }
  // A rule in a stylesheet, not a class: the games draw their seats anew all the time.
  const glow = document.head.appendChild(document.createElement('style'));
  let glowing = '';
  function paintSpeaking() {
    let on = [];
    if (joined) {
      for (const [pid, l] of levels) {
        l.an.getByteTimeDomainData(l.buf);
        let sum = 0;
        for (const v of l.buf) sum += (v - 128) ** 2;
        const quiet = pid === me() ? !talking : !peers.get(pid) || peers.get(pid).audio.muted;
        if (Math.sqrt(sum / l.buf.length) > 6 && !quiet) on.push(pid.replace(/[^\w-]/g, ''));
      }
    }
    Sounds.duck(on.length > 0); // the game's sounds make room for the voice
    if (cfg.glow && !cfg.glow()) on = [];
    const key = on.sort().join();
    if (key === glowing) return;
    glowing = key;
    glow.textContent = on.length ? `${on.map(id => `[data-pid="${id}"] .avatar, .token[data-token="${id}"]`).join(', ')} { box-shadow: 0 0 0 3px #22c55e, 0 0 16px rgba(34, 197, 94, .8) !important; }` : '';
  }
  setInterval(() => { if (joined) paintSpeaking(); }, 150);

  // back on the page (a phone was locked, another app was open): the sound goes on
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return hold(false);
    if (!joined) return;
    audioCtx?.resume?.().catch(() => {});
    for (const p of peers.values()) if (p.audio.srcObject) p.audio.play().catch(() => {});
  });

  // someone who only listens: iPhones start a sound only at a touch
  document.addEventListener('pointerdown', () => { for (const p of peers.values()) if (p.audio.paused && p.audio.srcObject) p.audio.play().catch(() => {}); }, { capture: true });

  // after a reload of the page: back in, if the browser needn't ask for the microphone again
  async function comeBack() {
    let was = null;
    try { was = sessionStorage.getItem(ROOM_KEY); } catch {}
    if (was !== room) return;
    const p = await navigator.permissions?.query({ name: 'microphone' }).catch(() => null);
    if (p?.state === 'granted') join({ quiet: true });
  }

  // ---------- page API ----------
  const api = {
    // options: what this game does differently
    init(options) {
      cfg = { route: () => true, channel: () => 'all', transcripts: () => false, ...options };
      const { socket } = cfg;
      socket.on('voice:peers', onPeers);
      socket.on('voice:signal', onSignal);
      // turned off for this room by the host or the admin, or moved to the player's other device
      socket.on('voice:off', r => {
        if (joined) { leave({ tell: false }); toast(t(r && r.moved ? 'voice.moved' : 'err.voiceOff'), 'info'); }
        if (!(r && r.moved)) present = [];
        render();
      });
      socket.on('disconnect', () => { if (!joined) return; visits += 1; conn = 0; dropAll(); applyMic(); render(); });
      // in the room again after a lost connection (the server has forgotten us), or in a new one
      socket.on('session', () => { if (joined) enter(); });
    },
    // call on every render: show the controls in a room, re-check who hears whom
    update(allowed) {
      if (!cfg) return;
      const code = allowed ? state.code : '';
      if (code !== room) {
        const moving = room && code;
        room = code;
        present = [];
        if (!room) leave();
        else {
          if (joined && moving) { // straight into the next game: the voice chat comes along, an open mic starts muted
            openMuted = true;
            try { sessionStorage.setItem(ROOM_KEY, room); } catch {}
            enter();
          }
          cfg.socket.emit('voice:peers', {}, r => { if (r && r.ok && room === code && !conn) onPeers(r); });
          comeBack();
        }
      }
      // in the lobby it has a place on the card with the room code; in a game it opens from the top bar (talk.js)
      const place = document.getElementById(document.body.dataset.phase === 'lobby' ? 'voiceSlot' : 'gameVoiceSlot') || document.body;
      if (dock.parentElement !== place) place.append(dock);
      applyMic();
      render();
    },
    get joined() { return joined; },
    get pushToTalk() { return mode === PTT; },
    get count() { return present.length; },
    get live() { return talking && !(cfg.glow && !cfg.glow()); }, // streamer night: no 'on air' look
    // is this player in the voice chat with a microphone?
    canSpeak: pid => speakers().includes(pid),
    press: hold,
    // why holding the button does nothing right now, or null
    get blocked() { return !joined ? null : !mic ? t('voice.listening') : SILENT.includes(channel) ? t('voice.silent.' + channel, { name: floorNames() }) : null; },
    // for troubleshooting from the console: await Voice.status()
    status: () => Promise.all([...peers.values()].map(async p => {
      const stats = [...(await p.pc.getStats()).values()];
      const inbound = stats.find(s => s.type === 'inbound-rtp') || {};
      const pair = stats.find(s => s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') || {};
      return {
        pid: p.pid, name: person(p.pid)?.name, state: p.pc.connectionState, sending: !!p.sent, muted: p.audio.muted, tries: p.tries,
        received: inbound.bytesReceived || 0, loudness: inbound.totalAudioEnergy || 0, lost: inbound.packetsLost || 0,
        way: stats.find(s => s.id === pair.localCandidateId)?.candidateType, delayMs: Math.round((pair.currentRoundTripTime || 0) * 1000),
      };
    })),
  };
  return api;
})();
