'use strict';

// Encryption of what the site stores: AES-256-GCM through Node's own crypto. Off unless
// DATA_KEY_FILE names a key file (one line, 64 hex digits; deploy/encryption.sh makes it).
//
// A sealed value is a Buffer: "HRS1", 12 random bytes, a 16-byte tag, the encrypted bytes. The name
// it was sealed under (its table, part and id, or its file name) is checked too, so a value can't be
// moved to another place. Random nonces are safe for 2^32 values per key: change it long before.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAGIC = Buffer.from('HRS1');
const HEAD = MAGIC.length + 12 + 16;

const isSealed = v => v instanceof Uint8Array && v.length >= HEAD && MAGIC.equals(v.subarray(0, MAGIC.length));

class Sealer {
  constructor(key) {
    this.key = key;
    this.id = crypto.createHash('sha256').update('houseruled key id').update(key).digest('hex').slice(0, 12); // says which key, not what it is
  }

  seal(name, value) {
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, nonce).setAAD(Buffer.from(name));
    const body = Buffer.concat([cipher.update(value), cipher.final()]);
    return Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), body]);
  }

  open(name, sealed) {
    const b = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.length);
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, b.subarray(4, 16), { authTagLength: 16 })
      .setAAD(Buffer.from(name)).setAuthTag(b.subarray(16, HEAD));
    try {
      return Buffer.concat([decipher.update(b.subarray(HEAD)), decipher.final()]);
    } catch {
      throw new Error(`could not decrypt ${name.split('/').slice(0, 2).join('/')}: a different key, or a damaged file`);
    }
  }
}

// the key named by the environment, or null when encryption is off; a missing or broken key file is
// an error, never "off"
function sealerFrom(file = process.env.DATA_KEY_FILE) {
  if (!file) return null;
  const text = fs.readFileSync(file, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/i.test(text)) throw new Error(`${file} is not a data key (64 hex digits)`);
  return new Sealer(Buffer.from(text, 'hex'));
}

// Brings every file of a folder to the wanted state (sealed, or plain again with `plain`). Each one
// is replaced in one step, so stopping halfway loses nothing and the next run finishes the job.
function sealFiles(dir, sealer, { plain = false } = {}) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const name of names) {
    const file = path.join(dir, name);
    if (name.endsWith('.tmp')) { fs.rmSync(file, { force: true }); continue; }
    const data = fs.readFileSync(file);
    if (isSealed(data) !== plain) continue;
    const label = `${path.basename(dir)}/${name}`;
    fs.writeFileSync(`${file}.tmp`, plain ? sealer.open(label, data) : sealer.seal(label, data));
    fs.renameSync(`${file}.tmp`, file);
  }
}

module.exports = { Sealer, sealerFrom, sealFiles, isSealed };
