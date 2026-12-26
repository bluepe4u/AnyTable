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
  const mode = process.argv[2];
  if (mode === 'plain' || mode === 'coop') return control(mode);
  const { firefox } = require('playwright');
  const { guest, startServer, clearDialogs, openPage, visitor } = require('./helpers');
  const browser = await firefox.launch(mode === 'pref' ? {
    firefoxUserPrefs: { 'browser.tabs.remote.useCrossOriginOpenerPolicy': false },
  } : {});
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

async function control(mode) {
  // Only collect protocol metadata in this isolated, static page control.
  process.env.DEBUG = 'pw:protocol';
  const trace = new Map();
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk, ...args) => {
    if (!String(chunk).includes('pw:protocol')) return write(chunk, ...args);
    const match = String(chunk).match(/(\{.*\})/);
    if (!match) return true;
    const { method, params, sessionId } = JSON.parse(match[1]);
    if (!method || !sessionId) return true;
    if (method === 'Page.navigate') trace.set(sessionId, { url: params.url, events: [] });
    const record = trace.get(sessionId);
    if (record && /^Page\.(frameAttached|navigationStarted|navigationCommitted|eventFired)$/.test(method))
      record.events.push(params.name || method);
    return true;
  };
  const { firefox } = require('playwright');
  const seen = {};
  const server = require('node:http').createServer((req, res) => {
    seen[req.url] = 'received';
    res.on('finish', () => { seen[req.url] = 'answered'; });
    res.setHeader('Content-Type', 'text/html');
    if (mode === 'coop') res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.end('<button>ok</button>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await firefox.launch();
  let passed = 0;
  try {
    for (let i = 0; i < 100; i += 4) {
      const pages = await Promise.all(Array.from({ length: 4 }, () => browser.newPage()));
      await Promise.all(pages.map(async (page, j) => {
        const path = '/' + (i + j);
        const url = 'http://127.0.0.1:' + server.address().port + path;
        const pending = new Set();
        page.on('request', r => pending.add(r));
        page.on('requestfinished', r => pending.delete(r));
        page.on('requestfailed', r => pending.delete(r));
        try {
          await page.goto(url);
          await page.click('button');
          passed++;
        } catch (e) {
          const state = await page.evaluate(() => [location.href, document.readyState,
            performance.getEntriesByType('navigation')[0]?.loadEventEnd]).catch(e => e.message);
          console.log(mode, path, e.message, state, 'server:', seen[path],
            'pending:', [...pending].map(r => [r.url(), seen[new URL(r.url()).pathname]]),
            'protocol:', [...trace.values()].find(t => t.url === url));
        } finally {
          await page.close();
        }
      }));
    }
    const sequences = {};
    for (const { events } of trace.values()) {
      const key = events.join(' ');
      sequences[key] = (sequences[key] || 0) + 1;
    }
    console.log('RESULT', mode, passed, 'of 100', JSON.stringify(sequences));
    if (passed !== 100) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}
