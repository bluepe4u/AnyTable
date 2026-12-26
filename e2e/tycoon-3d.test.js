'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, openPage, clearDialogs } = require('./helpers');

let browser, server;
before(async () => {
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  server = await startServer();
});
after(async () => { await browser?.close(); await server?.stop(); });

async function checkWidth(page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= page.viewportSize().width, `sideways scroll: ${width}px on a phone`);
}

// Measure the printed plane in the visible Three.js scene, independently of #squares.
// Hit-test just inside and just outside each edge, allowing for subpixel rounding.
async function checkBoard(host, position) {
  await host.locator('#board').scrollIntoViewIfNeeded();
  // Wait for the camera to finish moving from the lobby, without waiting for all the soft shadows.
  const stage = await host.evaluateHandle(() => import('/ds/stage.js'));
  await host.waitForFunction(({ T, project, lands }) => {
    const corner = new T.Vector3(6, 0, 6);
    const target = lands(corner);
    return project(corner).every((v, i) => Math.abs(v - target[i]) < 1);
  }, stage);
  const { corners, pawn, tap } = await stage.evaluate(({ scene, project, T }) => {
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
  });
  await stage.dispose();
  assert.deepEqual(corners, ['20', '30', '0', '10'].map(inside => ({ inside, outsideX: null, outsideY: null })),
    'clickable corners match the printed board within 3 CSS pixels');
  assert.equal(pawn, String(position), 'square under the host’s 3D pawn');
  return tap;
}

async function checkCard(host, square) {
  await host.locator('#sqInfo').waitFor();
  assert.equal(await host.textContent('#sqCard .sq-head'), await host.evaluate(i => BOARD.squares[i].en, square));
  await host.tap('#sqClose');
}

test('Tycoon on a phone: play in 3D, switch views, restart and lose WebGL', { timeout: 420000 }, async () => {
  const host = await guest(browser, server, 'Host', 'phone');
  const rival = await guest(browser, server, 'Rival', 'phone');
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

  const view = host.locator('#viewBtn');
  const canvas = host.locator('body.board-3d:not(.board-soon) #board canvas');
  const board3d = async () => {
    await canvas.waitFor();
    assert.equal(await view.getAttribute('aria-pressed'), 'true');
    await checkWidth(host);
  };
  const flat = async ({ lostContext = false } = {}) => {
    await view.waitFor({ state: lostContext ? 'hidden' : 'visible' });
    if (!lostContext) assert.equal(await view.getAttribute('aria-pressed'), 'false');
    assert.equal(await host.locator('body.board-3d, #board canvas').count(), 0);
    await checkWidth(host);
    await host.tap('#squares [data-sq="3"]');
    await checkCard(host, 3);
  };
  const playTurn = async (player, next, square) => {
    await player.tap('#rollBtn');
    await player.tap('#buyBtn');
    await player.tap('#endBtn');
    await next.locator('#rollBtn').waitFor();
    assert.equal(await player.evaluate(i => state.game.props[i]?.owner === state.me.id, square), true,
      `bought square ${square} and passed the turn`);
    await checkWidth(player);
  };
  // The page rewrites the URL. Always allow software WebGL, even when expecting flat.
  const reload = () => openPage(host, url + '?room=' + code + '&3d');

  await host.tap('#startBtn');
  await board3d();
  const tap = await checkBoard(host, 0);
  await host.touchscreen.tap(...tap);
  await checkCard(host, 20);

  await server.dice(code, [3, 3], [1, 2]); // doubles give the host another roll on the flat board
  await host.tap('#rollBtn');
  await host.locator('#buyBtn').waitFor();
  await checkBoard(host, 6);
  await host.tap('#buyBtn');
  await host.locator('#rollBtn').waitFor();

  await view.tap();
  await flat();
  await reload();
  await flat();
  await playTurn(host, rival, 9);

  await view.tap();
  await board3d();
  await reload();
  await board3d();
  await checkBoard(host, 9);

  await rival.tap('#resignBtn');
  await rival.tap('#askBox button.danger');
  await Promise.all([host, rival].map(async page => {
    await page.tap('#resultsClose');
    await page.tap('#saveClose');
  }));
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
  assert.equal(await view.isVisible(), false);

  assert.deepEqual([...host.errors, ...rival.errors], [], 'script errors on the page');
});
