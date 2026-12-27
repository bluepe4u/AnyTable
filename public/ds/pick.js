// "Start a room" in 3D: the camera comes close to one mat of the home page, goes sideways to the others,
// and dives into the one that was picked. hub.js has the buttons and says what to do; home.js lends the scene.
import { frame, go, ease, lands, onFrame, touch, wait, calm, T } from './stage.js';
import { mats, PITCH, BACK } from './mats.js';

const APART = .7, DIR = [0, .96, 1], DIST = 19; // the room around the mat in front, and where the camera looks from
const mix = (a, b, t) => a + (b - a) * t, mixAll = (a, b, t) => a.map((x, i) => Array.isArray(x) ? mixAll(x, b[i], t) : mix(x, b[i], t));
const part = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a))), arc = t => Math.sin(Math.PI * t), turn = t => 2 * Math.PI * ease.io(t);

// What a game's pieces do when it comes to the front, `t` from 0 to 1. Their places at rest are put back first.
const GREET = {
  mafia([hat], t) { hat.position.y += arc(t) * 1.1; hat.rotation.y += turn(t); hat.rotation.x -= arc(t) * .3; },
  poker(all, t) {
    all.forEach((o, i) => { const k = part(t, i * .045, i * .045 + .5); o.position.y += arc(k) * (i < 2 ? .5 : .75); if (i < 2) o.rotation.z += arc(k) * (i ? -.22 : .22); else o.rotation.y += turn(k); });
  },
  spy([glass], t) { glass.position.x += Math.sin(2 * Math.PI * t) * .75; glass.position.y += arc(t) * .5; glass.rotation.z -= Math.sin(2 * Math.PI * t) * .3; },
  tycoon(all, t) {
    all.forEach((o, i) => { const k = part(t, i * .13, i * .13 + .6), s = Math.sin(k * Math.PI * 3) * (1 - k) * .3; o.position.y += arc(part(k, 0, .5)) * .8; o.scale.multiply(new T.Vector3(1 - s / 2, 1 + s, 1 - s / 2)); });
  },
  kingdoms([crown], t) { crown.position.y += arc(t) * 1.2; crown.rotation.y += turn(t); },
};

/** Resolves when `n` frames have been drawn: after a change of its size the canvas is right in the second. */
export const drawn = n => new Promise(done => {
  const f = () => { if (--n > 0) return touch(); onFrame.splice(onFrame.indexOf(f), 1); done(); };
  onFrame.push(f); touch();
});

/** `space()` is where the mats lie on the page, `view()` how the camera shows them there. */
export function picker({ canvas, space, view }) {
  const now = { z: 0, s: 0, into: 0 }, runs = {}; // z: 0 as on the page, 1 one mat close; s: which one is in front; into: the dive
  let dialog = null, el = null;

  function pose() {
    const { z, s, into } = now;
    mats.forEach(({ m }, i) => {
      const d = Math.max(-1, Math.min(1, i - s)), up = z * (1 - Math.abs(d));
      m.position.set((i - (mats.length - 1) / 2) * PITCH + z * APART * d, up * .85, -z * Math.abs(d) * 1.1); m.rotation.set(up * .1, -z * d * .14, 0);
    });
    if (!el) return;
    const whole = view(), x = (s - (mats.length - 1) / 2) * PITCH;
    const close = [[x - 1.9, .1, BACK], [x + 1.9, 2.6, whole.box[1][2]]];
    frame({
      el, cut: true, dir: mixAll(whole.dir, DIR, z), dist: mix(whole.dist, DIST, z), box: mixAll(whole.box, close, z),
      rect: () => {
        const v = el.getBoundingClientRect(), p = space(), w = Math.min(v.width * .74, v.height), c = v.left + v.width / 2, k = 1 + into * 9;
        const r = { left: c - w / 2 * k, right: c + w / 2 * k, top: v.top + v.height / 2 * (1 - k), bottom: v.top + v.height / 2 * (1 + k) };
        return { left: mix(p.left, r.left, z), right: mix(p.right, r.right, z), top: mix(p.top, r.top, z), bottom: mix(p.bottom, r.bottom, z) };
      },
    });
  }
  // a newer run of the same thing takes over from where the last one was
  function run(what, to, ms, e) {
    const from = now[what], id = runs[what] = {};
    return go(ms, t => { if (runs[what] === id) { now[what] = mix(from, to, t); pose(); } }, e);
  }
  const stop = () => { for (const k in runs) runs[k] = null; };
  function greet(i) {
    if (calm) return;
    const { h, id } = mats[i], all = [...h.children], id2 = runs.greet = {};
    for (const o of all) o.userData.rest ??= { p: o.position.clone(), r: o.rotation.clone(), s: o.scale.clone() };
    const rest = () => { for (const o of all) { const r = o.userData.rest; o.position.copy(r.p); o.rotation.copy(r.r); o.scale.copy(r.s); } };
    mats[i].rest?.(); mats[i].rest = rest;
    go(1100, t => { if (runs.greet !== id2) return rest(); rest(); if (t < 1) GREET[id](all, t); }, ease.lin);
  }

  return {
    get open() { return !!el; },
    pose,
    /** From the page to game `i`. The canvas moves into the dialog, over the picture of the same mats. */
    async show(i, into, place) {
      stop(); dialog = into; el = place; Object.assign(now, { z: 0, s: i, into: 0 });
      dialog.prepend(canvas); canvas.style.cssText = ''; pose();
      await Promise.all([Promise.race([drawn(2), wait(900)]), wait(calm ? 0 : 180)]); // the page fades meanwhile
      if (el !== place) return;
      dialog.classList.add('live');
      if (now.s === i) greet(i);
      await run('z', 1, 950, ease.io);
    },
    /** How far apart two games are on the screen, so that a finger moves them one to one. */
    step() {
      const was = { ...now }; Object.assign(now, { z: 1, s: 1, into: 0 }); pose();
      const x = -PITCH * (mats.length - 1) / 2 + PITCH, [a, b] = [new T.Vector3(x, .85, 1), new T.Vector3(x + PITCH + APART, 0, -.1)].map(v => lands(v)[0]);
      Object.assign(now, was); pose(); return b - a;
    },
    /** Under the finger. */
    slide(s) { runs.s = null; now.s = s; pose(); touch(); },
    to(i) { const far = Math.abs(i - now.s); return run('s', i, 420 + 130 * far, ease.out); },
    greet,
    dive() { run('into', 1, 700, t => t ** 3); },
    /** Back to where the mats lie on the page. */
    async hide() { stop(); await Promise.all([run('into', 0, 300), run('z', 0, 650, ease.io)]); },
    /** The canvas is free again. */
    leave() { stop(); mats.forEach(m => m.rest?.()); el = null; Object.assign(now, { z: 0, into: 0 }); pose(); dialog?.classList.remove('live'); },
  };
}
