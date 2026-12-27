'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const { dbFor, roomStore } = require('../src/db');
const { UserStore } = require('../src/users');
const { Room } = require('../src/game');
const { SpyRoom } = require('../src/spyfall/game');

const DEPLOY = path.join(__dirname, '..', 'deploy');

// These tests also run as the app user during an update. Give the scripts only temporary
// paths and a private PATH with stand-ins for every service, even when running as root.
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = (...parts) => path.join(root, ...parts);
  const data = at('mafia');
  const backups = at('backups');
  const app = at('app');
  for (const dir of [data, app, at('bin')]) fs.mkdirSync(dir);
  const stub = (name, body) => fs.writeFileSync(at('bin', name), `#!/bin/bash\nset -eu\n${body}\n`, { mode: 0o755 });
  stub('id', '[[ $1 == -u ]]; echo 0');
  stub('systemctl', '[[ $1 != is-active ]] || exit 3; echo "$*" >> "$HOME/services"');
  stub('runuser', 'shift 3; exec "$@"');
  stub('chown', 'exit 0');
  stub('rclone', '[[ $1 == listremotes ]]');
  stub('systemd-run', 'echo unexpected >> "$HOME/mail"; exit 1');
  stub('npm', 'exit 1');

  function run(script, ...args) { return runWith('', script, ...args); }
  function runWith(input, script, ...args) {
    const result = spawnSync('bash', [path.join(DEPLOY, script), ...args], {
      cwd: root, encoding: 'utf8', input,
      env: {
        PATH: `${at('bin')}:${process.env.PATH}`, HOME: root, TMPDIR: root,
        DATA_DIR: data, BACKUP_DIR: backups, APP_DIR: app, UPDATE_DIR: DEPLOY,
        RECIPIENTS: at('recipients'), DATA_KEY: at('mafia-data.key'), ENV_FILE: at('env'),
      },
    });
    if (result.error) throw result.error;
    return { status: result.status, stdout: result.stdout, log: result.stdout + result.stderr };
  }
  const read = file => fs.existsSync(at(file)) ? fs.readFileSync(at(file), 'utf8') : '';
  return { root, at, data, backups, app, stub, run, runWith, read };
}

test('backup: restore a live WAL database, avatar and two games in progress', t => {
  const s = setup(t);
  const users = new UserStore(s.data);
  const { user } = users.register('Ada', 'password', null, { email: 'ada@example.org' });
  users.addChips(user, 321, 'poker');
  const chips = user.chips;
  const picture = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  users.setAvatar(user, picture);
  users.saveNow();

  const timers = { setTimer: () => 0, clearTimer: () => {} };
  const games = [
    { Game: Room, key: 'mafia', legacy: 'rooms.json', phase: 'night' },
    { Game: SpyRoom, key: 'spy', legacy: 'spyfall-rooms.json', phase: 'playing' },
  ];
  for (const game of games) {
    const room = new game.Game({ code: game.key.toUpperCase(), ...timers });
    room.join(user.username, { userId: user.id });
    for (const name of ['Ben', 'Cid', 'Dan']) room.join(name);
    room.start(room.hostId);
    game.room = room;
    game.store = roomStore(s.data, game.key, game.legacy);
    game.store.load();
    game.store.save([room]);
  }

  assert.ok(fs.statSync(s.at('mafia/site.db-wal')).size > 32);
  const backup = s.run('backup.sh');
  assert.equal(backup.status, 0, backup.log);
  const [archive] = fs.readdirSync(s.backups).filter(name => name.endsWith('.tar.gz'));
  assert.match(archive, /^mafia-\d{4}-\d\d-\d\d-\d{4}\.tar\.gz$/);
  assert.equal(fs.statSync(path.join(s.backups, archive)).mode & 0o777, 0o600);
  assert.equal(fs.statSync(s.backups).mode & 0o777, 0o700);

  users.addChips(user, 100, 'poker');
  users.saveNow();
  fs.unlinkSync(path.join(users.avatarDir, user.avatar));
  for (const game of games) game.store.save([]);
  dbFor(s.data).close(); // the real service would close it on stop

  const restore = s.run('restore.sh', 'latest');
  assert.equal(restore.status, 0, restore.log);
  assert.equal(s.read('services'), 'stop mafia\nstart mafia\n');
  const aside = s.at(fs.readdirSync(s.root).find(name => name.startsWith('mafia.before-restore-')));
  assert.equal(new UserStore(aside).byName('Ada').chips, chips + 100);
  dbFor(aside).close();

  const restored = new UserStore(s.data);
  const account = restored.login('Ada', 'password').user;
  restored.saveNow();
  assert.equal(account.id, user.id);
  assert.equal(account.chips, chips);
  assert.equal(account.avatar, user.avatar);
  assert.deepEqual(fs.readFileSync(path.join(restored.avatarDir, account.avatar)), picture);
  const players = room => room.players.map(({ id, name, userId, role }) => ({ id, name, userId, role }));
  for (const { Game, key, legacy, phase, room } of games) {
    const [saved] = roomStore(s.data, key, legacy).load();
    const resumed = Game.restore(saved, timers);
    assert.equal(resumed.gameId, room.gameId);
    assert.equal(resumed.phase, phase);
    assert.deepEqual(players(resumed), players(room));
    if (Game === SpyRoom) assert.equal(resumed.round.spy, room.round.spy);
  }
  dbFor(s.data).close();
});

// `age` comes with encryption.sh: a server that hasn't switched encryption on may not have it
const age = spawnSync('age', ['--version']).status === 0 && spawnSync('age-keygen', ['--version']).status === 0;
const newKey = () => {
  const text = execFileSync('age-keygen', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return { secret: /AGE-SECRET-KEY-1\S+/.exec(text)[0], shared: /age1\S+/.exec(text)[0] };
};

test('encryption: switched on, backed up, lost with the server, restored with the private key alone', { skip: !age && 'age is not installed' }, t => {
  const s = setup(t);
  // "restarting the site" opens the data the way the site does, with the key its settings name
  // the watchdog's timer is on, and its job is waiting for a second look at the site
  s.stub('systemctl', `
    if [[ $1 == is-active ]]; then
      case $2 in mafia-watchdog.timer) echo active ;; mafia-watchdog.service|"$(cat "$HOME/busy")") echo activating; exit 3 ;; *) echo inactive; exit 3 ;; esac
      exit 0
    fi
    echo "$*" >> "$HOME/services"
    if [[ $1 == stop || $2 != mafia ]]; then exit 0; fi
    DATA_KEY_FILE="$(sed -n 's/^DATA_KEY_FILE=//p' "$HOME/env")" DATA_DIR="$HOME/mafia" node --no-warnings -e '
      const { UserStore } = require(process.argv[1]);
      new UserStore(process.env.DATA_DIR).store.db.close()' '${path.join(__dirname, '..', 'src', 'users.js')}'`);
  const busy = unit => fs.writeFileSync(s.at('busy'), unit);
  busy('nothing');
  s.stub('curl', 'exit 0');
  s.stub('apt-get', 'exit 1');
  const ok = r => { assert.equal(r.status, 0, r.log); return r; };
  const newest = () => fs.readdirSync(s.backups).filter(n => n.startsWith('mafia-')).sort().at(-1);
  // two backups in one minute share a name; keep them apart
  const clear = () => fs.rmSync(s.backups, { recursive: true, force: true });

  fs.writeFileSync(s.at('env'), 'PUBLIC_URL=https://example.org\n');
  const users = new UserStore(s.data);
  const { user } = users.register('Marguerite', 'password', null, { email: 'marguerite@example.org' });
  const picture = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('a picture of Marguerite')]);
  users.setAvatar(user, picture);
  users.saveNow();
  dbFor(s.data).close();
  const readable = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile() && /marguerite/i.test(fs.readFileSync(path.join(f.parentPath, f.name), 'latin1'))).map(f => f.name);
  assert.equal(readable(s.data).length, 2);

  assert.match(s.run('encryption.sh', 'data', 'on').log, /encrypt the backups first/);
  assert.match(s.run('encryption.sh', 'backups', 'age1nonsense').log, /not an age public key/);
  const key = newKey();
  fs.mkdirSync(s.backups);
  const old = path.join(s.backups, 'mafia-2026-01-01-0400.tar.gz');
  execFileSync('tar', ['-czf', old, '-C', s.root, 'mafia']);
  fs.utimesSync(old, new Date(), new Date(Date.now() - 5 * 86400e3));
  ok(s.run('encryption.sh', 'backups', key.shared));
  assert.match(newest(), /\.tar\.gz\.age$/);
  // a folder stands in for Google Drive; one backup is only there
  fs.mkdirSync(s.at('drive'));
  fs.cpSync(old, s.at('drive/mafia-2025-12-31-0400.tar.gz'), { preserveTimestamps: true });
  fs.cpSync(old, path.join(s.at('drive'), path.basename(old)), { preserveTimestamps: true });
  s.stub('rclone', `
    from="\${2-}" to="\${3-}"
    from="\${from/#gdrive:bluepeau-backups/$HOME/drive}" to="\${to/#gdrive:bluepeau-backups/$HOME/drive}"
    case $1 in
      listremotes) echo gdrive: ;;
      # like the real one: a file with the same size and time is taken for the same file
      copy) [[ $4 == --include ]]; for f in "$from"/$5; do
        if [[ -f $f && "$(stat -c '%s %Y' "$f")" != "$(stat -c '%s %Y' "$to/\${f##*/}" 2>/dev/null)" ]]; then cp -p "$f" "$to/"; fi; done ;;
      check) [[ ! -e "$HOME/drive-broken" ]]; for f in "$from"/$6; do cmp "$f" "$to/\${f##*/}"; done ;;
      lsf) cd "$from"; for f in $4; do if [[ -f $f ]]; then echo "$f"; fi; done ;;
      deletefile) rm "$from" ;;
      *) exit 1 ;;
    esac`);
  const names = ['mafia-2025-12-31-0400.tar.gz', 'mafia-2026-01-01-0400.tar.gz'];
  fs.writeFileSync(s.at('drive-broken'), '');
  assert.notEqual(s.run('encryption.sh', 'old-backups').status, 0);
  assert.ok(names.every(n => fs.existsSync(s.at('drive', n)))); // not checked: nothing readable is removed there
  fs.rmSync(s.at('drive-broken'));
  ok(s.run('encryption.sh', 'old-backups'));
  assert.deepEqual(fs.readdirSync(s.at('drive')).filter(n => names.some(k => n.startsWith(k))), names.map(n => `${n}.age`));
  for (const n of names) assert.ok(!fs.existsSync(path.join(s.backups, n)) && fs.existsSync(path.join(s.backups, `${n}.age`)));
  assert.ok(Date.now() - fs.statSync(`${old}.age`).mtimeMs > 4 * 86400e3);
  s.stub('rclone', '[[ $1 == listremotes ]]');
  assert.match(ok(s.runWith(`${key.secret}\n`, 'restore.sh', '--check', path.basename(old) + '.age')).log, /This backup is good/);
  clear();
  ok(s.run('encryption.sh', 'data', 'on'));
  assert.deepEqual(readable(s.data), []);
  assert.deepEqual(readable(s.backups), []);
  assert.match(s.read('env'), /^PUBLIC_URL=.*\nDATA_KEY_FILE=.*mafia-data\.key\n$/);
  assert.equal(fs.statSync(s.at('mafia-data.key')).mode & 0o777, 0o640);

  // the wrong key, or none, opens nothing and doesn't touch the site
  fs.rmSync(s.at('services'));
  const file = newest();
  for (const wrong of [newKey().secret, '']) assert.notEqual(s.runWith(`${wrong}\n`, 'restore.sh', file).status, 0);
  assert.match(ok(s.runWith(`${key.secret}\n`, 'restore.sh', '--check', file)).log, /1 accounts.*1 pictures can be read[^]*This backup is good/);
  assert.equal(s.read('services'), '');

  // a backup or an update that's under way ends first
  for (const job of ['backup', 'update']) {
    busy(`mafia-${job}.service`);
    assert.match(s.runWith(`${key.secret}\n`, 'restore.sh', file).log, new RegExp(`site's ${job} is running right now`));
    assert.equal(s.read('services'), 'stop mafia-watchdog.timer\nstart mafia-watchdog.timer\n');
    fs.rmSync(s.at('services'));
  }
  busy('nothing');

  // a new server: only the backup file and the private key are left
  fs.rmSync(s.data, { recursive: true });
  fs.rmSync(s.at('mafia-data.key'));
  fs.writeFileSync(s.at('env'), '');
  const restored = ok(s.runWith(`${key.secret}\n`, 'restore.sh', file));
  assert.ok(!restored.log.includes(key.secret));
  const quietly = 'stop mafia-watchdog.timer\nstop mafia-watchdog.service\nstop mafia\nstart mafia\nstart mafia-watchdog.timer\n';
  assert.equal(s.read('services'), quietly);
  assert.deepEqual(readable(s.data), []);
  assert.deepEqual(fs.readdirSync(s.root).filter(n => n.includes('restoring')), []);

  // and off again: plain rows and pictures, readable without any key
  fs.rmSync(s.at('services'));
  ok(s.run('encryption.sh', 'data', 'off'));
  assert.equal(s.read('services'), quietly);
  assert.equal(s.read('env'), '');
  const plain = new UserStore(s.data);
  const account = plain.login('Marguerite', 'password').user;
  assert.equal(account.email, 'marguerite@example.org');
  assert.deepEqual(fs.readFileSync(path.join(plain.avatarDir, account.avatar)), picture);
  clearTimeout(plain.saveTimer);
  dbFor(s.data).close();
});

test('backup: with a public key set but no age, it fails instead of saving a readable backup', t => {
  const s = setup(t);
  dbFor(s.data).close();
  fs.writeFileSync(s.at('recipients'), 'age1test\n');
  s.stub('age', 'echo "age: broken" >&2; exit 1');
  const result = s.run('backup.sh');
  assert.notEqual(result.status, 0);
  assert.deepEqual(fs.readdirSync(s.backups), []);
});

function buildFixture(t, failure, always) {
  const s = setup(t);
  fs.mkdirSync(s.at('site'));
  for (const file of ['package.json', 'package-lock.json', 'astro.config.mjs']) fs.writeFileSync(s.at(file), '');
  s.stub('npm', `
    echo "$1 $PWD" >> "$TMPDIR/calls"
    [[ "$PWD" == "$HOME" ]]
    if [[ $1 == ci ]]; then
      if [[ "$PWD" == "$APP_DIR" ]]; then [[ "$*" == *--omit=dev* ]]; fi
    else
      [[ $1 == run && $2 == build ]]
      mkdir dist
    fi
    if [[ ${failure} == "$1" || (${failure} == missing && $1 == run) ]]; then
      if ${always} || [[ ! -e "$TMPDIR/failed" ]]; then
        touch "$TMPDIR/failed"
        if [[ ${failure} == missing ]]; then exit 0; fi
        exit 1
      fi
    fi
    if [[ $1 == run ]]; then echo built > dist/index.html; fi`);
  return s;
}

for (const failure of ['ci', 'run', 'missing']) {
  test(`build: retry from scratch after ${failure} fails, then stop at two attempts`, t => {
    for (const always of [false, true]) {
      const s = buildFixture(t, failure, always);
      const result = s.run('build.sh', 'pages', s.root);
      assert.equal(result.status, always ? 1 : 0, result.log);
      assert.match(result.log, /retrying pages/i);
      const calls = s.read('calls').trim().split('\n');
      const dirs = calls.filter(line => line.startsWith('ci ')).map(line => line.slice(3));
      assert.equal(dirs.length, 2);
      assert.notEqual(dirs[0], dirs[1]);
      assert.ok(!fs.existsSync(dirs[0]));
      const runs = calls.filter(line => line.startsWith('run '));
      // A failed npm ci must never run on into the build, even on the second try.
      if (failure === 'ci') assert.deepEqual(runs, always ? [] : [`run ${dirs[1]}`]);
      else assert.deepEqual(runs, dirs.map(dir => `run ${dir}`));
      if (always) {
        assert.ok(!fs.existsSync(dirs[1]));
        assert.equal(result.stdout, '');
      } else {
        assert.equal(result.stdout.trim(), dirs[1]);
        assert.equal(fs.readFileSync(path.join(dirs[1], 'dist/index.html'), 'utf8'), 'built\n');
      }
    }
  });
}

test('build: runtime npm ci also gets exactly one retry', t => {
  for (const always of [false, true]) {
    const s = buildFixture(t, 'ci', always);
    const result = s.run('build.sh', 'runtime', s.app);
    assert.equal(result.status, always ? 1 : 0, result.log);
    assert.match(result.log, /retrying runtime/i);
    assert.equal(s.read('calls'), `ci ${s.app}\nci ${s.app}\n`);
  }
});

function mailFixture(t) {
  const s = setup(t);
  // Run the real notify command and recipient lookup, replacing only the mail transport.
  s.stub('systemd-run', `
    echo attempt >> "$HOME/attempts"
    [[ "$*" == *"User=mafia"* && "$*" == *"EnvironmentFile=/etc/mafia.env"* ]]
    while [[ $1 != /* ]]; do shift; done
    if [[ ! -e "$HOME/no-smtp" ]]; then export SMTP_URL=stub://local; fi
    exec "$@"`);
  fs.mkdirSync(s.at('app/node_modules/nodemailer'), { recursive: true });
  fs.writeFileSync(s.at('app/node_modules/nodemailer/index.js'), `
    const fs = require('node:fs');
    exports.createTransport = url => ({
      sendMail(mail) {
        if (url !== 'stub://local') throw new Error('unexpected mail settings');
        fs.appendFileSync(process.env.HOME + '/mail', JSON.stringify(mail) + '\\n');
        if (fs.existsSync(process.env.HOME + '/fail-mail')) {
          throw Object.assign(new Error('rejected ' + mail.to), { code: 'EAUTH', responseCode: 535 });
        }
      },
      close() {},
    });
  `);
  const admin = email => {
    const db = dbFor(s.data);
    const put = (id, data) => db.q.put.run('users.users', id, 0, JSON.stringify(data));
    put('1', { admin: true, emailVerified: true, email });
    put('2', { admin: true, email: 'unverified@example.org' });
    put('3', { emailVerified: true, email: 'player@example.org' });
    db.close();
  };
  admin('admin@example.org');
  const nightly = () => s.run('backup.sh', '--nightly');
  const onlyMail = () => {
    assert.equal(s.read('attempts'), 'attempt\n');
    return JSON.parse(s.read('mail'));
  };
  return { ...s, admin, nightly, onlyMail };
}

test('backup: good nights refresh a private list, a corrupt database alerts only the last confirmed admin', t => {
  const s = mailFixture(t);
  for (const email of ['admin@example.org', 'new@example.org']) {
    s.admin(email);
    const result = s.nightly();
    assert.equal(result.status, 0, result.log);
    assert.match(result.log, /not connected yet/);
    assert.doesNotMatch(result.log, /@example/);
    assert.equal(s.read('attempts'), '');
    assert.equal(fs.statSync(s.at('backups/.admin-emails.json')).mode & 0o777, 0o600);
  }
  fs.writeFileSync(s.at('mafia/site.db'), 'broken database');
  const result = s.nightly();
  assert.equal(result.status, 1, result.log);
  assert.doesNotMatch(result.log, /@example/);
  const mail = s.onlyMail();
  assert.deepEqual(mail.to, ['new@example.org']);
  assert.match(mail.text, /couldn't copy the database: .*not a database/i);
  assert.match(mail.text, /\d{4}-\d\d-\d\dT\d\d:\d\d/);
  assert.match(mail.text, /no new backup was saved/i);
  assert.match(mail.text, /journalctl -u mafia-backup/);
});

for (const operation of ['copy', 'listremotes']) {
  test(`backup: failed rclone ${operation} alerts only at night and reports the local copy`, t => {
    const s = mailFixture(t);
    s.stub('rclone', `
      if [[ $1 == ${operation} ]]; then echo "${operation}: access denied" >&2; exit 1; fi
      echo 'gdrive:'`);
    const update = s.run('backup.sh');
    assert.equal(update.status, operation === 'copy' ? 1 : 0, update.log);
    assert.equal(s.read('attempts'), '');
    const result = s.nightly();
    assert.equal(result.status, 1, result.log);
    assert.doesNotMatch(result.log, /@example/);
    const mail = s.onlyMail();
    assert.deepEqual(mail.to, ['admin@example.org']);
    assert.match(mail.text, /Google Drive/);
    assert.match(mail.text, /access denied/);
    assert.match(mail.text, /backup was saved on the server/);
    assert.ok(fs.readdirSync(s.backups).some(name => name.endsWith('.tar.gz') && mail.text.includes(name)));
  });
}

test('backup: a full staging disk still reports the error and free space before cleanup', t => {
  const s = mailFixture(t);
  // Make the former $stage/errors file unwritable, even for root.
  s.stub('mktemp', '[[ $1 == -d ]]; mkdir -p "$TMPDIR/stage/errors"; echo "$TMPDIR/stage"');
  s.stub('tar', `
    if [[ $1 == -xf ]]; then
      cat >/dev/null
      printf 'first warning %70000s\\n' '' >&2
      echo 'tar: avatar.png: No space left on device' >&2
      exit 2
    fi
    command -p tar "$@"`);
  s.stub('df', `
    [[ -d "$TMPDIR/stage" && $1 == -h ]]
    printf '%s\\n' "$@" > "$HOME/df-args"
    echo 'stage 600K 600K 0 100%'`);
  const result = s.nightly();
  assert.equal(result.status, 2, result.log);
  const mail = s.onlyMail();
  assert.match(result.log, /first warning/);
  assert.doesNotMatch(mail.text, /first warning/);
  assert.match(result.log, /avatar.png: No space left on device/);
  assert.match(mail.text, /avatar.png: No space left on device/);
  assert.match(mail.text, /stage 600K 600K 0 100%/);
  assert.match(mail.text, /no new backup was saved/i);
  assert.deepEqual(s.read('df-args').trim().split('\n').slice(-3), [s.data, s.backups, s.root]);
  assert.ok(!fs.existsSync(s.at('stage')));
});

test('backup: a failed archive write removes only the partial file', t => {
  const s = mailFixture(t);
  fs.mkdirSync(s.backups);
  const old = 'backups/mafia-2026-01-01-0400.tar.gz';
  fs.writeFileSync(s.at(old), 'previous backup');
  s.stub('tar', `
    if [[ $1 == -czf ]]; then
      echo incomplete > "$2"
      echo 'gzip: No space left on device' >&2
      exit 2
    fi
    command -p tar "$@"`);
  const result = s.nightly();
  assert.equal(result.status, 2, result.log);
  assert.equal(s.read(old), 'previous backup');
  assert.deepEqual(fs.readdirSync(s.backups), [path.basename(old)]);
  assert.match(s.onlyMail().text, /gzip: No space left on device/);
});

test('backup: mail failure logs only the SMTP codes and keeps the run failed', t => {
  const s = mailFixture(t);
  s.stub('rclone', 'exit 1');
  fs.writeFileSync(s.at('fail-mail'), '');
  const result = s.nightly();
  assert.equal(result.status, 1);
  assert.match(result.log, /email could not be sent/);
  assert.match(result.log, /EAUTH.*535/);
  assert.doesNotMatch(result.log, /rejected|@example/);
  s.onlyMail();
});

test('backup: the test email names a missing SMTP_URL without logging addresses', t => {
  const s = mailFixture(t);
  fs.writeFileSync(s.at('no-smtp'), '');
  const result = s.run('backup.sh', '--test-email');
  assert.equal(result.status, 1);
  assert.match(result.log, /SMTP_URL is not set/);
  assert.doesNotMatch(result.log, /@example/);
  assert.equal(s.read('mail'), '');
});

test('backup: a broken fallback list never reaches the log', t => {
  const s = mailFixture(t);
  fs.mkdirSync(s.backups);
  fs.writeFileSync(s.at('backups/.admin-emails.json'), 'admin@example.org');
  fs.writeFileSync(s.at('mafia/site.db'), 'broken database');
  const result = s.nightly();
  assert.equal(result.status, 1);
  assert.match(result.log, /could not read the database or the saved admin list/);
  assert.doesNotMatch(result.log, /@example/);
  assert.equal(s.read('mail'), '');
});

test('backup: the test email reads current addresses without creating a backup', t => {
  const s = mailFixture(t);
  const result = s.run('backup.sh', '--test-email');
  assert.equal(result.status, 0, result.log);
  const mail = s.onlyMail();
  assert.deepEqual(mail.to, ['admin@example.org']);
  assert.match(mail.subject, /test/i);
  assert.ok(!fs.existsSync(s.backups));
});

test('backup: a readable database with no confirmed admins overrides a stale list', t => {
  const s = mailFixture(t);
  assert.equal(s.nightly().status, 0);
  s.admin(null);
  const result = s.run('backup.sh', '--test-email');
  assert.equal(result.status, 1);
  assert.match(result.log, /no admin has a confirmed email/);
  assert.doesNotMatch(result.log, /@example/);
  assert.equal(s.read('mail'), '');
  assert.equal(s.nightly().status, 0);
  assert.deepEqual(JSON.parse(s.read('backups/.admin-emails.json')), []);
});
