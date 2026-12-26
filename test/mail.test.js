'use strict';

const test = require('node:test');
const assert = require('node:assert');
const net = require('net');
const { createMailer } = require('../src/mail');

// a tiny SMTP server on this machine: it takes every message and keeps what it was sent
async function smtpServer(t) {
  const received = [];
  const server = net.createServer(socket => {
    let buffer = '';
    let msg = { to: [] };
    let inData = false;
    socket.on('error', () => {});
    socket.write('220 test ESMTP\r\n');
    socket.on('data', chunk => {
      buffer += chunk;
      for (;;) {
        const mark = inData ? '\r\n.\r\n' : '\r\n';
        const end = buffer.indexOf(mark);
        if (end < 0) return;
        const part = buffer.slice(0, end);
        buffer = buffer.slice(end + mark.length);
        if (inData) {
          received.push({ ...msg, raw: part });
          msg = { to: [] };
          inData = false;
          socket.write('250 queued\r\n');
        } else if (/^EHLO/i.test(part)) socket.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH PLAIN /i.test(part)) {
          msg.login = Buffer.from(part.slice(11), 'base64').toString().split('\0').slice(1);
          socket.write('235 ok\r\n');
        } else if (/^DATA/i.test(part)) { inData = true; socket.write('354 go on\r\n'); }
        else if (/^QUIT/i.test(part)) socket.end('221 bye\r\n');
        else {
          const address = part.match(/^(MAIL FROM|RCPT TO):<(.*?)>/i);
          if (address && /^MAIL/i.test(part)) msg.from = address[2];
          else if (address) msg.to.push(address[2]);
          socket.write('250 ok\r\n');
        }
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { received, url: `smtp://user:p%40ss@127.0.0.1:${server.address().port}` };
}

const header = (raw, name) => raw.match(new RegExp(`^${name}: ((?:.*)(?:\\r\\n[ \\t].*)*)`, 'mi'))[1];

// "=?UTF-8?B?...?=" and "=?UTF-8?Q?...?=" back to text
const decodeWords = value => value.replace(/\?=\s+=\?/g, '?==?').replace(/=\?UTF-8\?([BQ])\?(.*?)\?=/gi, (_, kind, text) =>
  (/b/i.test(kind) ? Buffer.from(text, 'base64') : unquote(text.replace(/_/g, ' '))).toString());
const unquote = text => Buffer.from(text.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1');

// the text of one part of the message, whichever way it was encoded
function body(raw, type) {
  const boundary = raw.match(/boundary="(.*?)"/)[1];
  const part = raw.split(`--${boundary}`).find(p => p.includes(`Content-Type: ${type}`));
  const text = part.slice(part.indexOf('\r\n\r\n') + 4);
  const encoding = header(part, 'Content-Transfer-Encoding');
  if (encoding === 'base64') return Buffer.from(text, 'base64').toString();
  return encoding === 'quoted-printable' ? unquote(text).toString() : text;
}

test('the confirmation and reset emails go out over SMTP, in both languages', async t => {
  const { received, url } = await smtpServer(t);
  const mailer = createMailer({ url, from: 'Houseruled <hello@example.com>' });
  assert.strictEqual(mailer.enabled, true);
  const sent = [
    ['verify', 'en', 'Confirm your email · Houseruled'],
    ['reset', 'en', 'Reset your password · Houseruled'],
    ['verify', 'ru', 'Подтвердите почту · Houseruled'],
    ['reset', 'ru', 'Сброс пароля · Houseruled'],
  ];
  for (const [i, [kind, lang, subject]] of sent.entries()) {
    const link = `https://example.com/${kind}?token=${'a1b2c3d4'.repeat(8)}`;
    await mailer.send(kind, `player${i}@example.com`, lang, { name: 'Вася <b>', link });
    assert.strictEqual(received.length, i + 1);
    const { login, from, to, raw } = received[i];
    assert.deepStrictEqual(login, ['user', 'p@ss']);
    assert.strictEqual(from, 'hello@example.com');
    assert.deepStrictEqual(to, [`player${i}@example.com`]);
    assert.strictEqual(header(raw, 'From'), 'Houseruled <hello@example.com>');
    assert.strictEqual(header(raw, 'To'), `player${i}@example.com`);
    assert.strictEqual(decodeWords(header(raw, 'Subject')), subject);
    assert.ok(body(raw, 'text/plain').includes(link), 'the link is whole in the plain text');
    assert.ok(body(raw, 'text/plain').includes('Вася <b>'));
    assert.ok(body(raw, 'text/html').includes(`href="${link}"`), 'the button opens the link');
    assert.ok(body(raw, 'text/html').includes('Вася &lt;b&gt;'), 'the name is escaped in the HTML');
  }
});

test('a failed delivery is reported to the caller', async t => {
  const { url } = await smtpServer(t);
  const mailer = createMailer({ url, from: 'Houseruled <hello@example.com>' });
  await assert.rejects(mailer.send('reset', 'not an address', 'en', { name: 'Bob', link: 'https://example.com/' }));
});
