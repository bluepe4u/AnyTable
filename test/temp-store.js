'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { dbFor } = require('../src/db');

function tempStore(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const stores = [];
  let db;

  function open(Store, ...args) {
    db ??= dbFor(dir);
    const store = new Store(dir, ...args);
    stores.push(store);
    return store;
  }

  // Reopened stores share one database but each can have its own pending save.
  function close() {
    for (const store of stores) clearTimeout(store.saveTimer);
    stores.length = 0;
    db?.close();
    db = null;
  }

  t.after(() => {
    try { close(); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  return { dir, open, close };
}

module.exports = { tempStore };
