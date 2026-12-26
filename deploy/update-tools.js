'use strict';

// Helpers for auto-update.sh and backup.sh, run as the app user:
//   node update-tools.js games                   prints how many games are being played
//   node update-tools.js notify <subject> <text> mails the admins who confirmed their email
//   node update-tools.js admins                  writes confirmed addresses to a private file via stdout
//   node update-tools.js notify-backup ...       uses the list on stdin only if the DB can't be read

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const { DatabaseSync } = require('node:sqlite');

const IDLE_MS = 60 * 60 * 1000; // a game nobody touched for an hour doesn't hold an update back

function records(dataDir, where, param) {
  const db = new DatabaseSync(path.join(dataDir, 'site.db'), { readOnly: true });
  try {
    return db.prepare(`SELECT data FROM records WHERE part ${where}`).all(param).map(r => JSON.parse(r.data));
  } finally {
    db.close();
  }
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

module.exports = { gamesRunning, adminEmails, notify };

if (require.main === module) {
  const dataDir = process.env.DATA_DIR || '/var/lib/mafia';
  const [cmd, ...args] = process.argv.slice(2);
  Promise.resolve()
    .then(() => {
      if (cmd === 'games') return console.log(gamesRunning(dataDir));
      if (cmd === 'admins') return process.stdout.write(JSON.stringify(adminEmails(dataDir)));
      if (cmd === 'notify' || cmd === 'notify-backup') {
        return notify(dataDir, process.env.APP_DIR || '/opt/mafia', args[0], args[1], cmd === 'notify-backup');
      }
      throw new Error('usage: update-tools.js games | admins | notify[-backup] <subject> <text>');
    })
    .catch(e => {
      console.error(cmd === 'notify-backup' ? backupMailError(e) : e.message);
      process.exitCode = 1;
    });
}
