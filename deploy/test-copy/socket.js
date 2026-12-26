'use strict';

// The little of the Socket.IO protocol the bots need, over Node's own WebSocket, so that the test
// copy installs no extra packages: connect to a game's namespace, send events, get answers.

class GameSocket {
  constructor(url, namespace, token, { onEvent, onClose }) {
    this.ns = namespace === '/' ? '' : `${namespace},`;
    this.acks = new Map();
    this.seq = 0;
    this.closed = false;
    this.ready = new Promise((resolve, reject) => { this.opened = resolve; this.failed = reject; });
    this.ready.catch(() => {});
    this.ws = new WebSocket(`${url.replace(/^http/, 'ws')}/socket.io/?EIO=4&transport=websocket`);
    this.ws.onmessage = ({ data }) => {
      if (typeof data !== 'string') return;
      if (data[0] === '0') return this.ws.send(`40${this.ns}${JSON.stringify({ token })}`);
      if (data[0] === '2') return this.ws.send('3');
      if (data[0] !== '4') return;
      const type = data[1];
      const body = data.slice(2 + (data.startsWith(this.ns, 2) ? this.ns.length : 0));
      if (type === '0') return this.opened();
      if (type === '1' || type === '4') return this.close();
      const [, id, json] = /^(\d*)([\s\S]*)$/.exec(body);
      const args = JSON.parse(json || '[]');
      if (type === '3') { this.acks.get(Number(id))?.(args[0]); this.acks.delete(Number(id)); }
      if (type === '2') onEvent(args[0], args[1]);
    };
    this.ws.onerror = () => {};
    this.ws.onclose = () => {
      this.closed = true;
      this.failed(new Error('disconnected'));
      for (const done of this.acks.values()) done({ ok: false, error: { key: 'disconnected' } });
      this.acks.clear();
      onClose();
    };
  }

  // the server's answer: { ok, error }
  send(event, payload = {}) {
    if (this.closed) return Promise.resolve({ ok: false, error: { key: 'disconnected' } });
    const id = ++this.seq;
    return new Promise(resolve => {
      this.acks.set(id, resolve);
      this.ws.send(`42${this.ns}${id}${JSON.stringify([event, payload])}`);
    });
  }

  close() { this.ws.close(); }
}

module.exports = { GameSocket };
