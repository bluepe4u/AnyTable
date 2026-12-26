'use strict';

// deploy/auto-update.sh against a throwaway git repository, with the system commands replaced by stubs
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { gamesRunning, adminEmails } = require('../deploy/update-tools');
const { dbFor } = require('../src/db');

const DEPLOY = path.join(__dirname, '..', 'deploy');

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-update-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = (...p) => path.join(root, ...p);
  const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode: 0o755 }); };
  const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();

  // `runuser -u X -- cmd` runs cmd; `systemd-run ... notify subject text` records the mail
  const bin = (name, body) => write(at('bin', name), `#!/bin/bash\n${body}\n`);
  bin('runuser', 'shift 3; exec "$@"');
  bin('nice', 'shift 2; exec "$@"');
  bin('timeout', 'shift; exec "$@"');
  for (const name of ['flock', 'sleep', 'chown', 'systemctl']) bin(name, 'exit 0');
  bin('systemd-run', `printf '%s\\n' "\${@: -2}" >> '${at('mail')}'`);
  bin('curl', `grep -q good '${at('app', 'version')}'`); // the site answers when a good version is installed
  bin('npm', `case "$1" in
  run) mkdir -p dist; echo x > dist/index.html ;;
  test) echo run >> '${at('tests')}'; ! grep -q badtest version ;;
esac`);

  const work = at('work');
  fs.mkdirSync(work);
  git(work, 'init', '-q', '-b', 'main');
  write(path.join(work, 'deploy/backup.sh'), `#!/bin/bash\necho backup >> '${at('backups')}'\n`);
  write(path.join(work, 'deploy/install.sh'), `#!/bin/bash\necho "$*" >> '${at('installs')}'\ncp "$(dirname "$0")/../version" '${at('app', 'version')}'\n`);
  const commit = version => {
    write(path.join(work, 'version'), version);
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', version);
    return git(work, 'rev-parse', 'HEAD');
  };
  commit('good 1');
  execFileSync('git', ['clone', '-q', work, at('src')]);
  write(at('app', 'version'), 'good 1');

  const db = dbFor(at('data'));
  t.after(() => db.close());
  const put = (part, id, data) => db.q.put.run(part, id, 0, JSON.stringify(data));

  const run = () => spawnSync('bash', [path.join(DEPLOY, 'auto-update.sh'), 'example.com', 'www.example.com'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${at('bin')}:${process.env.PATH}`, SRC_DIR: at('src'), APP_DIR: at('app'), DATA_DIR: at('data'), STATE_DIR: at('state') },
  });
  const read = name => { try { return fs.readFileSync(at(name), 'utf8'); } catch { return ''; } };
  return { at, commit, run, read, put, git, write, installed: () => read('app/version') };
}

test('auto-update: a new commit is tested, backed up and installed once', t => {
  const s = setup(t);
  s.run();
  assert.equal(s.read('installs'), '');
  const sha = s.commit('good 2');
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(s.installed(), 'good 2');
  assert.equal(s.read('backups'), 'backup\n');
  assert.equal(s.read('state/deployed').trim(), sha);
  s.run();
  assert.equal(s.read('installs'), 'example.com www.example.com\n');
  assert.equal(s.read('mail'), '');
});

test('auto-update: failing tests never reach the site; two tries, one mail, and the next commit goes in', t => {
  const s = setup(t);
  s.commit('badtest');
  s.run();
  assert.equal(s.read('mail'), '');
  s.run();
  s.run();
  assert.equal(s.read('tests'), 'run\nrun\n');
  assert.equal(s.read('installs'), '');
  assert.equal(s.installed(), 'good 1');
  assert.equal(s.read('mail').match(/Site update failed/g).length, 1);
  s.commit('good 3');
  s.run();
  assert.equal(s.installed(), 'good 3');
});

test('auto-update: a version that does not start is replaced by the previous one', t => {
  const s = setup(t);
  s.commit('broken at start');
  s.run();
  assert.equal(s.installed(), 'good 1');
  assert.equal(s.read('mail'), '');
  s.run(); // the checkout already has the new commit: it still counts as not installed
  assert.equal(s.read('installs').trim().split('\n').length, 2);
  assert.equal(s.installed(), 'good 1');
  assert.match(s.read('mail'), /previous version was put back/);
});

test('auto-update: waits while a game is played, but not for ever, and not for games with bots', t => {
  const s = setup(t);
  s.put('rooms.spy.rooms', 'BOTS', { code: 'BOTS', phase: 'playing', lastActivity: Date.now(), players: [{ id: 'a' }, { id: 'b', bot: 1 }] });
  assert.equal(gamesRunning(s.at('data')), 0);
  s.put('rooms.mono.rooms', 'ABCD', { code: 'ABCD', phase: 'playing', lastActivity: Date.now() });
  const sha = s.commit('good 2');
  assert.match(s.run().stdout, /waiting for the games/);
  assert.equal(s.installed(), 'good 1');
  s.write(s.at('state', 'waiting'), `${sha} ${Math.floor(Date.now() / 1000) - 4 * 3600}\n`);
  s.run();
  assert.equal(s.installed(), 'good 2');
});

test('auto-update: local changes on the server and a rewritten main are left alone', t => {
  const s = setup(t);
  s.commit('good 2');
  s.write(s.at('src', 'version'), 'edited by hand');
  assert.match(s.run().stdout, /local changes/);
  s.git(s.at('src'), 'checkout', '-q', '--', 'version');
  s.git(s.at('work'), 'checkout', '-q', '--orphan', 'x');
  s.git(s.at('work'), 'commit', '-q', '-m', 'unrelated');
  s.git(s.at('work'), 'branch', '-q', '-M', 'main');
  assert.match(s.run().stdout, /main was rewritten/);
  assert.equal(s.read('installs'), '');
});

test('update tools: games being played now, and who gets the mail', t => {
  const s = setup(t);
  const now = Date.now();
  s.put('rooms.mono.rooms', 'A', { phase: 'playing', lastActivity: now });
  s.put('rooms.mafia.rooms', 'B', { phase: 'night', lastActivity: now });
  s.put('rooms.poker.rooms', 'C', { phase: 'lobby', lastActivity: now });
  s.put('rooms.spy.rooms', 'D', { phase: 'ended', lastActivity: now });
  s.put('rooms.cit.rooms', 'E', { phase: 'playing', lastActivity: now - 2 * 3600e3 });
  assert.equal(gamesRunning(s.at('data'), now), 2);
  s.put('users.users', '1', { admin: true, email: 'a@example.com', emailVerified: true });
  s.put('users.users', '2', { admin: true, email: 'b@example.com' });
  s.put('users.users', '3', { email: 'c@example.com', emailVerified: true });
  assert.deepEqual(adminEmails(s.at('data')), ['a@example.com']);
});
