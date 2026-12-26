'use strict';

// Preload in the forked test server only. Match browser and server events by guest and path.
if (require.main !== module) {
  require('node:diagnostics_channel').subscribe('http.server.request.start', ({ request, response }) => {
    const key = request.headers['x-probe'] + ' ' + request.url;
    console.log('received ' + key);
    response.on('finish', () => console.log('answered ' + key + ' ' + response.statusCode));
  });
} else {
  main().catch(e => { console.error(e); process.exitCode = 1; });
}

async function main() {
  const { firefox } = require('playwright');
  const { guest, startServer, clearDialogs, openPage, visitor } = require('./helpers');
  const mode = process.argv[2];
  const browser = await firefox.launch();
  process.env.NODE_OPTIONS = '--require=' + __filename;
  const server = await startServer();
  delete process.env.NODE_OPTIONS;
  const counts = { loads: 0, passed: 0, gotoFailures: 0, actionFailures: 0 };
  async function visit(page, id, path, action) {
    const pending = new Map(), failed = [], events = [];
    page.on('request', r => pending.set(r, null));
    page.on('response', r => pending.set(r.request(), r.status()));
    page.on('requestfinished', r => pending.delete(r));
    page.on('requestfailed', r => { failed.push([r.url(), r.failure()]); pending.delete(r); });
    for (const name of ['framenavigated', 'domcontentloaded', 'load'])
      page.on(name, () => events.push([name, page.url()]));
    const url = server.url + path;
    counts.loads++;
    let loaded = false;
    try {
      if (mode === 'once' || mode === 'fixed') await openPage(page, url);
      else {
        if (mode === 'always') await page.route('**/*', route => route.continue());
        await page.goto(url);
      }
      loaded = true;
      counts.passed++;
      return await action();
    } catch (e) {
      if (loaded) counts.actionFailures++; else counts.gotoFailures++;
      const state = await Promise.race([
        page.evaluate(() => ({ readyState: document.readyState, url: location.href,
          loadEventEnd: performance.getEntriesByType('navigation')[0]?.loadEventEnd })).catch(e => e.message),
        new Promise(resolve => setTimeout(() => resolve('evaluate timed out'), 3000)),
      ]);
      const log = server.output().split('\n').filter(line => line.includes(' ' + id + ' '));
      const outstanding = [...pending].map(([r, status]) => ({ url: r.url(), status,
        server: log.filter(line => line.includes(' ' + r.url().slice(server.url.length))) }));
      console.log(JSON.stringify({ mode, id, path, loaded, error: e.message, state, events,
        outstanding, failed, server: log, errors: page.errors }));
    }
  }
  try {
    for (let i = 0; i < 50; ++i) {
      const [host, join] = await Promise.all(['host', 'join'].map(role =>
        guest(browser, server, role + i, 'desktop', { extraHTTPHeaders: { ...visitor(), 'X-Probe': role + i } })));
      try {
        const code = await visit(host, 'host' + i, '/tycoon/', async () => {
          await host.locator('#createBtn').waitFor();
          await clearDialogs(host);
          await host.click('#createBtn');
          await host.locator('#lobby').waitFor();
          return (await host.textContent('#topCode')).trim();
        });
        await visit(join, 'join' + i, code ? '/tycoon/?room=' + code + '&join=1' : '/tycoon/', async () => {
          await join.locator(code ? '#lobby' : '#createBtn').waitFor();
          await clearDialogs(join);
        });
      } finally {
        await Promise.all([host, join].map(p => p.context().close()));
      }
      if (i % 5 === 4) console.log(mode, counts);
    }
    if (counts.gotoFailures || counts.actionFailures) process.exitCode = 1;
  } finally {
    console.log('RESULT', mode, JSON.stringify(counts));
    await browser.close();
    await server.stop();
  }
}
