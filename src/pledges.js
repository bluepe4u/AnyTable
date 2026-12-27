'use strict';

// Settlements from before USDT tables and stakes ("a pizza", "a round of drinks") went from the site.
// Nothing new is played for them. The unpaid ones stay visible to their two players: the one who owes
// marks it sent, the one owed confirms it arrived (or lets it go). The site only keeps the record, and
// deletes none of them, unless an account is deleted: its settled ones go, and an unpaid one keeps the
// player's name (and where to pay) for the other, until they mark it.

const crypto = require('crypto');
const { GameError } = require('./game');
const { Saved } = require('./db');

class Pledges {
  constructor(dir) {
    this.store = new Saved(dir, 'pledges', { pledges: 'list' }, 'pledges.json');
    // { id, kind: lot | usdt, from, to, title | cents + network + address, game, code, at,
    //   status: owed | sent | received | forgiven, tx (the payer's transaction hash), doneAt,
    //   fromName | toName: a deleted player, whose id is null then }
    this.list = [];
    this.saveTimer = null;
    this.list = this.store.load().pledges || [];
  }

  // saves at once, and throws if it can't
  write() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.store.save({ pledges: this.list });
  }

  saveNow() {
    try {
      this.write();
    } catch (e) {
      console.error('Saving the pledges failed:', e.message);
    }
  }

  save() {
    if (!this.saveTimer) this.saveTimer = setTimeout(() => this.saveNow(), 1000);
  }

  add(items) {
    const at = Date.now();
    for (const x of items) this.list.push({ id: crypto.randomBytes(6).toString('hex'), status: 'owed', at, doneAt: null, ...x });
    this.save();
  }

  // what this player owes or is owed and isn't settled yet
  open(userId) { return this.list.filter(p => (p.from === userId || p.to === userId) && (p.status === 'owed' || p.status === 'sent')).sort((a, b) => b.at - a.at); }

  // sent: by the one who owes (for USDT with the transaction hash); received / forgiven: by the one owed
  mark(id, userId, status, tx = '') {
    const p = this.list.find(x => x.id === id);
    if (!p || (p.status !== 'owed' && p.status !== 'sent')) throw new GameError('err.invalidTarget');
    if (status !== 'disputed' && (status === 'sent' ? p.from !== userId : p.to !== userId)) throw new GameError('err.invalidTarget');
    if (!['sent', 'received', 'forgiven', 'disputed'].includes(status)) throw new GameError('err.invalidTarget');
    // the receiver says the money didn't come: unpaid again, from the original date
    if (status === 'disputed') {
      if (p.to !== userId || p.status !== 'sent' || p.kind !== 'usdt') throw new GameError('err.invalidTarget');
      p.status = 'owed';
      p.disputedTx = p.tx;
      p.tx = null;
      this.save();
      return p;
    }
    if (status === 'sent' && p.kind === 'usdt') {
      tx = String(tx || '').trim();
      if (!/^(0x)?[0-9a-fA-F]{64}$/.test(tx)) throw new GameError('err.usdt.tx');
      p.tx = tx;
    }
    p.status = status;
    if (status !== 'sent') p.doneAt = Date.now();
    // the other account is gone: nobody else needs this any more
    if (!p.from || !p.to) this.list.splice(this.list.indexOf(p), 1);
    this.save();
    return p;
  }
}

module.exports = { Pledges };
