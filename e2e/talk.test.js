'use strict';

// Voice chat and reactions stand behind the same button of the top bar in every game.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, guest, clearDialogs } = require('./helpers');

let browser, server;
before(async () => { [browser, server] = await Promise.all([chromium.launch(), startServer()]); });
after(async () => { await browser?.close(); await server?.stop(); });

const PHONE = { width: 320, height: 568 };

// a room with a running game: the host on a computer, the others on the narrowest phone
async function play(game, count) {
  const pages = await Promise.all(Array.from({ length: count }, (_, i) => guest(browser, server, `${game}${i}`, i ? 'phone' : 'desktop', i ? { viewport: PHONE, locale: 'ru-RU', reducedMotion: 'reduce' } : { reducedMotion: 'reduce' })));
  await Promise.all(pages.map(p => p.context().addInitScript(() => localStorage.setItem('pk.age18', '1'))));
  const [host, ...others] = pages;
  await host.goto(`${server.url}/${game}/`);
  await host.locator('#createBtn').waitFor();
  await clearDialogs(host);
  await host.click('#createBtn');
  await host.locator('#lobby').waitFor();
  const code = (await host.textContent('#topCode')).trim();
  for (const p of others) { await p.goto(`${server.url}/${game}/?room=${code}&join=1`); await p.locator('#lobby').waitFor(); await clearDialogs(p); }
  assert.equal(await host.locator('#talkBtn').isVisible(), false, 'the lobby has its own place for the voice chat');
  await clearDialogs(host);
  await host.click('#startBtn');
  await Promise.all(pages.map(p => p.locator('#game').waitFor({ timeout: 15000 })));
  return { pages, code };
}
const close = pages => {
  assert.deepEqual(pages.flatMap(p => p.errors), [], 'script errors on the page');
  return Promise.all(pages.map(p => p.context().close()));
};

for (const [game, count, shown] of [['poker', 2, '.pk-sticker-say'], ['spy', 3, '.reaction'], ['tycoon', 2, '.reaction'], ['kingdoms', 3, '.reaction']]) {
  test(`${game}: a reaction from the top bar reaches the others`, async () => {
    const { pages } = await play(game, count);
    const [host, phone] = pages;
    if (game === 'kingdoms') {
      // a random player chooses a character first, in a window over the page: they put it off
      const first = await Promise.all(pages.map(p => p.evaluate(() => state.game.sel.seq[state.game.sel.step] === state.me.id)));
      const picker = pages[first.indexOf(true)];
      await picker.click('#pickClose');
      await picker.locator('#pickModal').waitFor({ state: 'hidden' });
    }
    await phone.evaluate(() => { document.querySelector('#topCode').textContent = 'WWWW'; });
    assert.equal(await phone.evaluate(() => Math.max(innerWidth, document.documentElement.scrollWidth)), PHONE.width, 'the bar holds the widest code');

    await phone.click('#talkBtn');
    await phone.locator('#talkPop .voice-join').waitFor();
    const box = await phone.locator('#talkPop').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= PHONE.width && box.y + box.height <= PHONE.height, 'the panel fits the phone');
    const seen = host.locator(shown).first().waitFor();
    await phone.locator('#talkReact [data-react]').first().click();
    await seen;

    // a tap anywhere else, or Escape, puts it away
    await phone.locator('.topbar').click({ position: { x: 2, y: 2 } });
    await phone.locator('#talkPop').waitFor({ state: 'hidden' });
    await host.click('#talkBtn');
    await host.locator('#talkPop').waitFor();
    await host.keyboard.press('Escape');
    await host.locator('#talkPop').waitFor({ state: 'hidden' });
    await close(pages);
  });
}

test('mafia: the role card fits a phone held sideways, and nobody reacts at night', async () => {
  const { pages } = await play('mafia', 4);
  const phone = pages[1];
  await phone.setViewportSize({ width: 740, height: 340 });
  await phone.click('#revealCard');
  await phone.click('#revealDone');
  await phone.locator('#reveal').waitFor({ state: 'hidden' });
  await phone.click('#talkBtn');
  await phone.locator('#talkPop .voice-join').waitFor();
  assert.equal(await phone.locator('#talkReact [data-react]').count(), 0);
  await phone.locator('#talkReact').getByText('Сейчас реакции отправить нельзя').waitFor();
  await close(pages);
});

test('in the voice chat, holding the button talks and a tap opens the panel', async () => {
  const { pages } = await play('spy', 3);
  const [host] = pages;
  await host.evaluate(() => {
    const getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream; // a silent microphone
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  });
  await host.click('#talkBtn');
  await host.click('#talkPop .voice-join');
  await host.locator('#talkPop .voice-talk').waitFor();
  await host.keyboard.press('Escape');

  await host.hover('#talkBtn');
  await host.mouse.down();
  await host.locator('#talkBtn.live').waitFor();
  assert.equal(await host.evaluate(() => Voice.live), true);
  await host.mouse.up();
  await host.locator('#talkBtn:not(.live)').waitFor();
  assert.equal(await host.evaluate(() => Voice.live), false);
  assert.equal(await host.locator('#talkPop').isVisible(), false, 'letting go does not open the panel');

  // looking away before the press counts as holding must not open the microphone behind their back
  const box = await host.locator('#talkBtn').boundingBox();
  for (const away of ['blur', 'hidden']) {
    const live = await host.evaluate(async ({ away, x, y }) => {
      const btn = document.querySelector('#talkBtn');
      const pointer = type => btn.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));
      btn.setPointerCapture = () => {}; // there is no real pointer behind these events
      pointer('pointerdown');
      if (away === 'blur') window.dispatchEvent(new Event('blur'));
      else {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
      }
      await new Promise(r => setTimeout(r, 500));
      const on = Voice.live;
      pointer('pointerup');
      return on;
    }, { away, x: box.x + 5, y: box.y + 5 });
    assert.equal(live, false, `the microphone stays off (${away})`);
  }

  await host.click('#talkBtn');
  await host.locator('#talkPop').waitFor();
  // the others see that someone is there
  await pages[1].locator('#talkBtn .voice-count').getByText('1').waitFor();
  await close(pages);
});
