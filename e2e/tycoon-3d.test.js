'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, openPage, clearDialogs, playIn } = require('./helpers');

let browser, server;
before(async () => {
  // Keep ordinary page content off SwiftShader (#63), but keep the display's frame rate.
  // Uncapped, Chromium queued 17 Tycoon frames in 100 ms and took over 10 s to finish them.
  const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-rasterization'];
  browser = await chromium.launch({ args });
  server = await startServer();
});
after(async () => { await browser?.close(); await server?.stop(); });

async function checkWidth(page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= page.viewportSize().width, `sideways scroll: ${width}px on a phone`);
}

// The board comes closer during a move (zoom.js); its corners are in view again a moment later.
const wholeBoard = page => page.locator('body:not(.board-close)').waitFor();

// How wide the board will be on the screen once the camera has arrived, in canvas pixels.
const boardWidth = page => page.evaluate(async () => {
  const { T, lands } = await import(document.querySelector('[href^="/ds/stage.js"]').href);
  return lands(new T.Vector3(6, 0, 6))[0] - lands(new T.Vector3(-6, 0, 6))[0];
});

// Measure the printed plane in the visible Three.js scene, independently of #squares.
// Hit-test just inside and just outside each edge, allowing for subpixel rounding.
async function checkBoard(host, position) {
  await wholeBoard(host);
  await host.locator('#board').scrollIntoViewIfNeeded();
  // Wait for the camera to finish moving from the lobby, without waiting for all the soft shadows.
  const stage = await host.evaluateHandle(() => import(document.querySelector('[href^="/ds/stage.js"]').href));
  // Keep the last sample in the page. Once WebGL stops, project() no longer has a canvas.
  const last = await host.evaluateHandle(() => ({ actual: null, target: null }));
  const measure = ({ stage: { T, project, lands, scene }, last }) => {
    const corner = new T.Vector3(6, 0, 6);
    last.actual = project(corner);
    last.target = lands(corner);
    if (!last.actual.every((v, i) => Math.abs(v - last.target[i]) < 1)) return false;
    const canvas = document.querySelector('#board canvas').getBoundingClientRect();
    const screen = point => {
      const [x, y] = project(point);
      return [canvas.left + x, canvas.top + y];
    };
    const hit = (x, y) => document.elementFromPoint(x, y)?.closest('#squares [data-sq]')?.dataset.sq ?? null;
    let print, piece;
    scene.traverseVisible(obj => {
      if (obj.geometry?.type === 'PlaneGeometry' && obj.material.map?.isCanvasTexture) print = obj;
      if (obj.name === 'Pawn_red' && obj.material.color.equals(new T.Color(colorOf(state.me.id)))) piece = obj;
    });
    if (!print) throw new Error('No printed board in the visible scene');
    if (!piece) throw new Error('No visible pawn in the host’s colour');
    // Buy can appear before Three.js draws the last step. Wait for the pawn's
    // parent transforms to reach the scene, independently of the expected square.
    const drawn = new T.Vector3();
    for (let obj = piece; obj; obj = obj.parent) {
      if (!drawn.setFromMatrixPosition(obj.matrix).equals(obj.position)) {
        last.pawn = { drawn: drawn.toArray(), current: obj.position.toArray() };
        return false;
      }
    }
    const { width, height } = print.geometry.parameters;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([dx, dy]) => {
      const [x, y] = screen(print.localToWorld(new T.Vector3(dx * width / 2, -dy * height / 2, 0)));
      return {
        inside: hit(x - dx * 3, y - dy * 3),
        outsideX: hit(x + dx * 3, y - dy * 3),
        outsideY: hit(x - dx * 3, y + dy * 3),
      };
    });
    // Find the square physically under the pawn's base.
    const box = new T.Box3().setFromObject(piece);
    const foot = box.getCenter(new T.Vector3());
    foot.y = box.min.y;
    // Square 20 is the 1.7-unit corner at the top left. Tap its centre.
    const tap = screen(print.localToWorld(new T.Vector3(-width / 2 + .85, height / 2 - .85, 0)));
    return { corners, pawn: hit(...screen(foot)), tap };
  };
  let result;
  try {
    result = await host.waitForFunction(measure, { stage, last });
  } catch (error) {
    const status = await last.evaluate(sample => ({
      ...sample,
      'board-3d': document.body.classList.contains('board-3d'),
      canvas: !!document.querySelector('#board canvas'),
    }));
    throw new Error(`Board at square ${position}: ${JSON.stringify({ ...status, warnings: host.boardWarnings })}`,
      { cause: error });
  } finally {
    await last.dispose();
    await stage.dispose();
  }
  const { corners, pawn, tap } = await result.jsonValue();
  await result.dispose();
  assert.deepEqual(corners, ['20', '30', '0', '10'].map(inside => ({ inside, outsideX: null, outsideY: null })),
    'clickable corners match the printed board within 3 CSS pixels');
  assert.equal(pawn, String(position), 'square under the host’s 3D pawn');
  return tap;
}

async function dismiss(page, button, dialog) {
  // On slow 3D frames the sheet can look stable at the start of its pop animation.
  // If it moves between touch and click, Chromium can send the click to the header.
  await page.waitForFunction(selector => {
    const panel = document.querySelector(selector)?.closest('.sheet, .sq-card');
    return panel?.getClientRects().length && !panel.getAnimations().length;
  }, button);
  await page.tap(button);
  await page.locator(dialog).waitFor({ state: 'hidden' });
}

async function checkCard(host, square) {
  await host.locator('#sqInfo').waitFor();
  assert.equal(await host.textContent('#sqCard .sq-head'), await host.evaluate(i => BOARD.squares[i].en, square));
  await dismiss(host, '#sqClose', '#sqInfo');
}

async function playTurn(player, next, square) {
  await player.tap('#rollBtn');
  await player.tap('#buyBtn');
  await player.tap('#endBtn');
  await next.locator('#rollBtn').waitFor();
  assert.equal(await player.evaluate(i => state.game.props[i]?.owner === state.me.id, square), true,
    `bought square ${square} and passed the turn`);
  await checkWidth(player);
}

test('Tycoon on a phone: play in 3D, switch views, restart and lose WebGL', { timeout: 420000 }, async () => {
  const host = await guest(browser, server, 'Host', 'phone');
  const rival = await guest(browser, server, 'Rival', 'phone');
  host.boardWarnings = [];
  host.on('console', msg => {
    if (/^(3D stopped|No 3D board|No 3D here)/.test(msg.text())) host.boardWarnings.push(msg.text());
  });
  host.setDefaultTimeout(90000);
  rival.setDefaultTimeout(90000);
  const url = server.url + '/tycoon/';
  await openPage(host, url + '?3d');
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.tap('#createBtn');
  await host.locator('#lobby').waitFor();
  const code = (await host.textContent('#topCode')).trim();
  await openPage(rival, url + '?room=' + code + '&join=1');
  await rival.locator('#lobby').waitFor();
  await clearDialogs(rival);
  await clearDialogs(host);
  await server.room(code, room => {
    room.rng = () => .99; // keep the host first in both games
    room.settings.turnSeconds = 0;
  });

  const view = host.locator('#viewBtn'); // in the settings menu
  const switchView = async () => { await host.tap('#settingsBtn'); await view.tap(); await host.tap('#settingsBtn'); };
  const canvas = host.locator('body.board-3d:not(.board-soon) #board canvas');
  const board3d = async () => {
    try {
      await canvas.waitFor();
    } catch (error) {
      const status = await host.evaluate(() => ({
        bodyClasses: document.body.className,
        phase: document.body.dataset.phase,
        canvas: !!document.querySelector('#board canvas'),
        viewButton: document.querySelector('#viewBtn')?.className,
      })).catch(() => ({ bodyClasses: 'unavailable' }));
      error.message += `\n3D board: ${JSON.stringify({ ...status, warnings: host.boardWarnings, errors: host.errors })}`;
      throw error;
    }
    assert.equal(await view.getAttribute('aria-pressed'), 'true');
    await checkWidth(host);
  };
  const flat = async ({ lostContext = false } = {}) => {
    await host.locator(lostContext ? '#viewBtn.hidden' : '#viewBtn:not(.hidden)').waitFor({ state: 'attached' });
    if (!lostContext) assert.equal(await view.getAttribute('aria-pressed'), 'false');
    assert.equal(await host.locator('body.board-3d, #board canvas').count(), 0);
    await checkWidth(host);
    await host.tap('#squares [data-sq="3"]');
    await checkCard(host, 3);
  };
  // The page rewrites the URL. Always allow software WebGL, even when expecting flat.
  const reload = () => openPage(host, url + '?room=' + code + '&3d');

  await host.tap('#startBtn');
  await board3d();
  const tap = await checkBoard(host, 0);
  await host.touchscreen.tap(...tap);
  await checkCard(host, 20);

  await server.dice(code, [3, 3], [1, 2]); // doubles give the host another roll on the flat board
  const whole = await boardWidth(host);
  await host.tap('#rollBtn');
  await host.locator('body.board-close').waitFor();
  const near = await boardWidth(host);
  assert.ok(near > whole * 1.2, `the camera comes closer for a move: ${whole} to ${near}`);
  await host.locator('#buyBtn').waitFor();
  await checkBoard(host, 6);
  assert.ok(Math.abs(await boardWidth(host) - whole) < 1, 'and shows the whole board again');
  // a corner without pieces (`view3d.look` is what the zoom calls): their faces must not float beside the board
  const faces = shown => host.waitForFunction(on => { const all = [...document.querySelectorAll('#tokens .token')]; return all.length > 1 && all.every(el => el.style.opacity === on); }, shown ? '' : '0');
  await faces(true);
  await host.evaluate(() => view3d.look({ x: 0, y: 0, size: 5 }, 0));
  await faces(false);
  await host.evaluate(() => view3d.look(null, 0));
  await faces(true);
  await host.tap('#buyBtn');
  await host.locator('#rollBtn').waitFor();

  await switchView();
  await flat();
  // A software-rendered reload can outlast the 30 s disconnect grace period.
  // Keep the host's seat in a flat tab so the server won't roll or transfer hosting.
  const seat = await host.context().newPage();
  seat.setDefaultTimeout(90000); // like the other pages: the 3D tab next to it slows it down
  seat.on('pageerror', error => host.errors.push(error.message));
  await openPage(seat, url + '?room=' + code);
  await seat.locator('#rollBtn').waitFor();
  await checkWidth(seat);
  await reload();
  await flat();
  await playTurn(host, rival, 9);

  await switchView();
  await board3d();
  await reload();
  await board3d();
  await seat.close();
  await checkBoard(host, 9);

  await rival.tap('#settingsBtn');
  await rival.tap('#resignBtn');
  await dismiss(rival, '#askBox button.danger', '#askBox');
  // The account offer can cover the results. Only the top dialog can receive a tap.
  await Promise.all([host, rival].flatMap(page => [
    dismiss(page, '#resultsClose', '#results'),
    dismiss(page, '#saveClose', '#saveSheet'),
  ]));
  await host.tap('#restartBtn');
  await host.locator('#lobby').waitFor();
  await host.locator('.table-stage.has-3d[data-stage="lobby"] canvas').waitFor();
  await host.tap('#startBtn');
  await board3d();
  await server.dice(code, [1, 2], [2, 3], [1, 2]);
  await playTurn(host, rival, 3);
  await checkBoard(host, 3);

  await canvas.evaluate(el => {
    const ext = el.getContext('webgl2').getExtension('WEBGL_lose_context');
    if (!ext) throw new Error('WEBGL_lose_context unavailable');
    ext.loseContext();
  });
  await flat({ lostContext: true });
  await playTurn(rival, host, 5);
  await playTurn(host, rival, 6);
  assert.equal(await host.locator('#viewBtn.hidden').count(), 1);

  assert.deepEqual([...host.errors, ...rival.errors], [], 'script errors on the page');
});

test('Tycoon draws the board when hidden and shown arrive together', { timeout: 120000 }, async () => {
  const game = await playIn(browser, server, { size: 'phone', settings: { turnSeconds: 0 } });
  const page = await game.turn();
  await page.addInitScript(() => {
    // Hold the stage off screen until the board has borrowed the canvas from the lobby.
    window.IntersectionObserver = class extends IntersectionObserver {
      constructor(callback, options) {
        super(callback, options);
        this.observe = target => {
          if (!(target instanceof HTMLCanvasElement)) return super.observe(target);
          window.reportVisibility = (...states) => callback(states.map(isIntersecting => ({ target, isIntersecting })));
          window.reportVisibility(false);
        };
      }
    };
  });
  await openPage(page, server.url + '/tycoon/?room=' + game.code + '&3d');
  await page.locator('body.board-3d #board canvas').waitFor({ timeout: 60000 });
  await wholeBoard(page);
  const frames = await page.evaluate(async () => {
    const { scene, touch } = await import(document.querySelector('[href^="/ds/stage.js"]').href);
    let draws = 0;
    scene.onAfterRender = () => { draws++; };
    const report = async (...states) => {
      touch();
      window.reportVisibility(...states);
      await new Promise(requestAnimationFrame);
      return draws;
    };
    return [await report(false), await report(false, true), await report(true, false)];
  });
  assert.deepEqual(frames, [0, 1, 1], 'draw when shown, stop when scrolled away');
  await game.close();
});

test('Tycoon falls back only while a later frame stays stuck on screen', { timeout: 120000 }, async () => {
  const game = await playIn(browser, server, { size: 'phone', settings: { turnSeconds: 0 } });
  const page = await game.turn(), rival = await game.other();
  await page.addInitScript(() => {
    const gl = WebGL2RenderingContext.prototype;
    // Like background-tab.test.js, skip the cost of software drawing. Only the fences matter here.
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced']) gl[name] = () => {};
    gl.getSyncParameter = function () {
      window.framePolled = true;
      return window.framesFinished ? this.SIGNALED : this.UNSIGNALED;
    };
  });
  await openPage(page, server.url + '/tycoon/?room=' + game.code + '&3d');
  const canvas = page.locator('body.board-3d #board canvas');
  await canvas.waitFor({ timeout: 60000 });
  await page.waitForFunction(() => window.framePolled);
  await page.evaluate(async () => {
    const { onFrame } = await import(document.querySelector('[href^="/ds/stage.js"]').href);
    // Finish all queued work on request, then stall the next quick frame.
    onFrame.push(() => { window.framesFinished = false; });

    // Advance only animation time. Moving all the page's timers also expires the socket heartbeat.
    const frame = window.requestAnimationFrame.bind(window), now = performance.now.bind(performance);
    let extra = 0;
    window.requestAnimationFrame = f => frame(t => f(t + extra));
    performance.now = () => now() + extra;
    window.advance = async ms => { extra += ms; await new Promise(frame); };
  });
  const nextFrame = (newMaterial = false) => page.evaluate(async newMaterial => {
    const { T, scene, touch } = await import(document.querySelector('[href^="/ds/stage.js"]').href);
    if (newMaterial) scene.add(new T.Mesh(new T.BoxGeometry(), new T.MeshNormalMaterial()));
    window.framesFinished = true;
    touch();
  }, newMaterial);
  // Give the page a tick every 250 ms, except during sleep.
  const drawFor = ms => page.evaluate(async ms => {
    for (let i = 0; i < ms; i += 250) await window.advance(250);
  }, ms);
  await drawFor(6000);
  assert.ok(await canvas.isVisible(), 'the first frame can take a long time');
  await nextFrame(true);
  await drawFor(6000);
  assert.ok(await canvas.isVisible(), 'a new material needs time to compile');
  await nextFrame();
  await drawFor(3000);
  await nextFrame();
  await drawFor(3000);
  assert.ok(await canvas.isVisible(), 'a frame that finished after three seconds cleared the wait');
  await page.evaluate(() => window.advance(10000));
  await drawFor(2000);
  assert.ok(await canvas.isVisible(), 'the computer was asleep');

  const hide = hidden => page.evaluate(hidden => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await hide(true);
  await drawFor(6000);
  await hide(false);
  await drawFor(2000);
  assert.ok(await canvas.isVisible(), 'time in a hidden tab does not count');

  await drawFor(4000);
  assert.equal(await page.locator('body.board-3d, #board canvas').count(), 0);
  assert.equal(await page.locator('#viewBtn.hidden').count(), 1);
  await server.dice(game.code, [1, 2]);
  await playTurn(page, rival, 3);
  await game.close();
});
