'use strict';

// Deleting an account again, with everything stored encrypted.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after } = require('node:test');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sealed-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
process.env.DATA_KEY_FILE = path.join(dir, 'key');
fs.writeFileSync(process.env.DATA_KEY_FILE, crypto.randomBytes(32).toString('hex'));
require('./forget.test.js');
