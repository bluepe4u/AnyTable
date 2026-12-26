'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { parseArgs } = require('node:util');

const root = path.resolve(__dirname, '../..');
const host = '127.0.0.1';
const workers = Math.max(1, Math.min(4, os.availableParallelism() - 1));
const limit = 200;

async function freePort() {
  const probe = net.createServer();
  probe.listen(0, host);
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function stop(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  try { await exited; } finally { clearTimeout(timer); }
}

async function ask(child, request, signal) {
  const reply = once(child, 'message', { signal });
  child.send(request);
  return (await reply)[0];
}

async function step(rooms, seconds, warmup) {
  const abort = new AbortController();
  const { signal } = abort;
  const children = [];
  const interrupt = sig => abort.abort(new Error('Interrupted by ' + sig));
  function launch(file, env = {}, execArgv = []) {
    const child = fork(file, [], { cwd: root, env, execArgv, stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
    children.push(child);
    child.on('error', error => abort.abort(error));
    child.on('exit', (code, sig) => abort.abort(new Error(`${path.basename(file)} exited (${sig || code})`)));
    return child;
  }

  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anytable-load-'));
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    const server = launch('server.js', { HOST: host, PORT: String(port), DATA_DIR: dir },
      ['--require', require.resolve('./metrics')]);
    console.error(`Preparing ${rooms} rooms on 127.0.0.1:${port} (server ${server.pid}, ${dir})`);
    // Do not connect to a different process if the port was taken after the probe.
    let output = '';
    const startup = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    while (!output.includes(`listening on http://${host}:${port}\n`)) {
      output += (await once(server.stdout, 'data', { signal: startup }))[0];
    }
    const players = Array.from({ length: workers }, () => launch(require.resolve('./players')));
    await Promise.all(players.map((p, offset) => ask(p, { offset, workers, port, rooms }, signal)));
    await Promise.all(players.map(p => ask(p, 'start', signal)));
    console.error(`All rooms started. Warming up for ${warmup}s, then measuring for ${seconds}s.`);
    await sleep(warmup * 1000, undefined, { signal });
    const start = await ask(server, 'snapshot', signal);
    const reports = players.map(p => ask(p, { seconds }, signal));
    const snapshot = sleep(seconds * 1000, undefined, { signal }).then(() => ask(server, 'snapshot', signal));
    const [results, end] = await Promise.all([Promise.all(reports), snapshot]);
    return report(rooms, seconds, results, start, end);
  } catch (error) {
    throw signal.reason || error;
  } finally {
    abort.abort();
    await Promise.all(children.map(stop));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

function percentile(sorted, p) {
  return sorted[Math.ceil(sorted.length * p / 100) - 1];
}

function report(rooms, seconds, results, start, end) {
  const sort = values => values.sort((a, b) => a - b);
  const games = Object.keys(results[0].ack);
  const moves = sort(results.flatMap(r => Object.values(r.ack).flat()));
  const states = sort(results.flatMap(r => r.state));
  const lag = Math.max(...results.map(r => r.lag));
  const cpu = (end.cpu.user + end.cpu.system - start.cpu.user - start.cpu.system) / (end.at - start.at) / 10;
  const fmt = n => n?.toFixed(1) ?? '-';
  const counts = Object.keys(results[0].counts).map(key =>
    key + '=' + results.reduce((sum, r) => sum + r.counts[key], 0));
  const breakdown = games.map(game => {
    const times = sort(results.flatMap(r => r.ack[game]));
    return game + '=' + fmt(percentile(times, 95));
  });
  console.log(`${rooms} rooms | ${rooms * 6} players | ${fmt(moves.length / seconds)} moves/s` +
    ` | ack p50/p95/p99 ${[50, 95, 99].map(p => fmt(percentile(moves, p))).join('/')} ms` +
    ` | state p95 ${fmt(percentile(states, 95))} ms | ${counts.join(' ')}` +
    ` | server CPU ${fmt(cpu)}% RSS ${Math.round(end.rss / 2 ** 20)} MiB` +
    ` | player lag p95 ${fmt(lag)} ms | ack p95 ms ${breakdown.join(' ')}`);
  if (!moves.length) throw new Error('No measured moves');
  return { fast: percentile(moves, 95) <= limit, limited: lag > 20 };
}

async function search(run) {
  const lowerBound = n => `At least ${n} rooms. Player event loop delay exceeded 20 ms, so the server limit is unknown.`;
  // Search in groups of five, one room of each game. Confirm the passing
  // side on a fresh server. If it fails, keep narrowing below that point.
  const passed = [0];
  let n = 400, high = Infinity;
  while (true) {
    const result = await run(n);
    const low = passed.at(-1);
    if (result.limited) {
      if (low || n === 5) return lowerBound(low);
      n = 5 * Math.floor(n / 10);
      continue;
    }
    if (result.fast) {
      if (n === high) return 'Inconclusive at 5 rooms. The two runs disagreed.';
      if (n === low) return `${low} rooms passed twice at 200 ms p95. ${high} rooms exceeded it.`;
      passed.push(n);
    } else {
      if (n === 5 && high === 5) return 'Fewer than 5 rooms at 200 ms p95.';
      high = n;
      if (n === low) passed.pop();
    }
    const best = passed.at(-1);
    if (high === Infinity) n *= 2;
    else if (high - best <= Math.max(5, best / 10)) n = best || high;
    else n = best + 5 * Math.floor((high - best) / 10);
  }
}

async function main() {
  const { values } = parseArgs({ options: { rooms: { type: 'string' }, seconds: { type: 'string' } } });
  const rooms = Number(values.rooms);
  const seconds = Number(values.seconds ?? 60);
  if (Object.keys(values).length && !(Number.isSafeInteger(rooms) && rooms > 0 && rooms % 5 === 0
      && Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86400)) {
    throw new Error('Use --rooms <positive multiple of 5> [--seconds <1..86400>]');
  }
  if (!fs.existsSync(path.join(root, 'dist/index.html'))) throw new Error('Run npm run build first.');
  console.log(`${os.cpus()[0].model}, ${os.cpus().length} logical CPUs (${os.availableParallelism()} available), ` +
    `${(os.totalmem() / 2 ** 30).toFixed(1)} GiB, Node ${process.version}, ${workers} player processes`);
  if (rooms) {
    const result = await step(rooms, seconds, 5);
    if (result.limited) console.log('Player event loop delay exceeded 20 ms. Server limit unknown.');
    else console.log(`${rooms} rooms ${result.fast ? 'passed' : 'exceeded'} 200 ms p95 in this trial.`);
  } else {
    console.log(await search(n => step(n, 60, 15)));
  }
}

module.exports = { percentile, search };

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
