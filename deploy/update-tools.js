'use strict';

// Helpers for auto-update.sh and backup.sh, run as the app user:
//   node update-tools.js games                   prints how many games are being played
//   node update-tools.js notify <subject> <text> mails the admins who confirmed their email
//   node update-tools.js admins                  writes confirmed addresses to a private file via stdout
//   node update-tools.js notify-backup ...       uses the list on stdin only if the DB can't be read
//   node update-tools.js verify <dir>            reads every record and picture of a restored copy
//   node update-tools.js plain                   takes the encryption off again (the site is stopped)
// Encrypted records are read with the data key: DATA_KEY_FILE, or the place encryption.sh puts it.

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const { DatabaseSync } = require('node:sqlite');

const IDLE_MS = 60 * 60 * 1000; // a game nobody touched for an hour doesn't hold an update back

const KEY_FILE = () => process.env.DATA_KEY_FILE || '/etc/mafia-data.key';
const appFile = name => require(path.join(process.env.APP_DIR || '/opt/mafia', 'src', name));

// reads stored values; the key is only looked for when something is encrypted
function reader() {
  let sealer;
  return (name, value) => typeof value === 'string' ? value : (sealer ||= appFile('seal').sealerFrom(KEY_FILE())).open(name, value);
}

function records(dataDir, where, param) {
  const db = new DatabaseSync(path.join(dataDir, 'site.db'), { readOnly: true });
  const read = reader();
  try {
    return db.prepare(`SELECT part, id, data FROM records WHERE part ${where}`).all(param)
      .map(r => JSON.parse(read(`records/${r.part}/${r.id}`, r.data)));
  } finally {
    db.close();
  }
}

function verify(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'site.db'), { readOnly: true });
  const read = reader();
  try {
    const state = db.prepare('PRAGMA integrity_check').get().integrity_check;
    if (state !== 'ok') throw new Error(`the database is damaged: ${state}`);
    for (const r of db.prepare('SELECT key, value FROM kv').all()) JSON.parse(read(`kv/${r.key}`, r.value));
  } finally {
    db.close();
  }
  const dir = path.join(dataDir, 'avatars');
  const pictures = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  for (const name of pictures) {
    const data = fs.readFileSync(path.join(dir, name));
    if (data.toString('latin1', 0, 4) === 'HRS1') read(`avatars/${name}`, data);
  }
  const all = records(dataDir, 'LIKE ?', '%').length;
  return `${all} records (${records(dataDir, '= ?', 'users.users').length} accounts) and ${pictures.length} pictures can be read`;
}

function plain(dataDir) {
  process.env.DATA_KEY_FILE = KEY_FILE();
  const db = appFile('db').dbFor(dataDir);
  appFile('seal').sealFiles(path.join(dataDir, 'avatars'), db.sealer, { plain: true });
  db.convert(false);
  db.close();
}

// Games with bots don't count: they wait for their player and go on after the restart.
function gamesRunning(dataDir, now = Date.now()) {
  return records(dataDir, 'LIKE ?', 'rooms.%')
    .filter(r => r.phase && r.phase !== 'lobby' && r.phase !== 'ended' && now - (r.lastActivity || 0) < IDLE_MS && !(r.players || []).some(p => p.bot)).length;
}

function adminEmails(dataDir) {
  return records(dataDir, '= ?', 'users.users').filter(u => u.admin && u.email && u.emailVerified).map(u => u.email);
}

class MailSetupError extends Error {}

// SMTP responses and even JSON parse errors can include the recipients.
function backupMailError(error) {
  if (error instanceof MailSetupError) return error.message;
  const codes = [];
  if (typeof error.code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(error.code)) codes.push(error.code);
  if (Number.isInteger(error.responseCode)) codes.push(error.responseCode);
  return codes.join(' ') || 'no mail error code available';
}

async function notify(dataDir, appDir, subject, text, useBackup = false) {
  let to;
  try {
    to = adminEmails(dataDir);
  } catch (error) {
    if (!useBackup) throw error;
    try {
      to = JSON.parse(fs.readFileSync(0, 'utf8'));
    } catch {
      throw new MailSetupError('could not read the database or the saved admin list');
    }
  }
  if (!to.length) throw new MailSetupError('no admin has a confirmed email');
  if (!process.env.SMTP_URL) throw new MailSetupError('SMTP_URL is not set');
  const nodemailer = createRequire(path.join(appDir, 'package.json'))('nodemailer');
  const transport = nodemailer.createTransport(process.env.SMTP_URL);
  try {
    await transport.sendMail({ from: process.env.MAIL_FROM || 'Houseruled <hello@houseruled.com>', to, subject, text });
  } finally {
    transport.close();
  }
}

module.exports = { gamesRunning, adminEmails, notify, verify };

if (require.main === module) {
  const dataDir = process.env.DATA_DIR || '/var/lib/mafia';
  const [cmd, ...args] = process.argv.slice(2);
  Promise.resolve()
    .then(() => {
      if (cmd === 'games') return console.log(gamesRunning(dataDir));
      if (cmd === 'admins') return process.stdout.write(JSON.stringify(adminEmails(dataDir)));
      if (cmd === 'verify') return console.log(verify(args[0]));
      if (cmd === 'plain') return plain(dataDir);
      if (cmd === 'notify' || cmd === 'notify-backup') {
        return notify(dataDir, process.env.APP_DIR || '/opt/mafia', args[0], args[1], cmd === 'notify-backup');
      }
      throw new Error('usage: update-tools.js games | admins | verify <dir> | plain | notify[-backup] <subject> <text>');
    })
    .catch(e => {
      console.error(cmd === 'notify-backup' ? backupMailError(e) : e.message);
      process.exitCode = 1;
    });
}
