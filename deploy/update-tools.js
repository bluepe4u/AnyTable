'use strict';

// Helpers for auto-update.sh, run as the app user:
//   node update-tools.js games                   prints how many games are being played
//   node update-tools.js notify <subject> <text> mails the admins who confirmed their email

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

async function notify(dataDir, appDir, subject, text) {
  const to = adminEmails(dataDir);
  if (!to.length) throw new Error('no admin has a confirmed email');
  if (!process.env.SMTP_URL) throw new Error('SMTP_URL is not set');
  const nodemailer = createRequire(path.join(appDir, 'package.json'))('nodemailer');
  const transport = nodemailer.createTransport(process.env.SMTP_URL);
  await transport.sendMail({ from: process.env.MAIL_FROM || 'Houseruled <hello@houseruled.com>', to, subject, text });
  transport.close();
}

module.exports = { gamesRunning, adminEmails, notify };

if (require.main === module) {
  const dataDir = process.env.DATA_DIR || '/var/lib/mafia';
  const [cmd, ...args] = process.argv.slice(2);
  Promise.resolve()
    .then(() => {
      if (cmd === 'games') return console.log(gamesRunning(dataDir));
      if (cmd === 'notify') return notify(dataDir, process.env.APP_DIR || '/opt/mafia', ...args);
      throw new Error('usage: update-tools.js games | notify <subject> <text>');
    })
    .catch(e => { console.error(e.message); process.exitCode = 1; });
}
