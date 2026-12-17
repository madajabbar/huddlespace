// Koneksi WebSocket ke server dengan reconnect otomatis.
export class Net {
  constructor(onMessage, onState) {
    this.onMessage = onMessage;
    this.onState = onState;
    this.ws = null;
    this.retry = 0;
    this.stopped = false;
    this.pingTimer = null;
  }

  connect() {
    this.stopped = false;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    this.onState('connecting');
    ws.onopen = () => {
      this.retry = 0;
      this.onState('open');
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.send({ t: 'ping' }), 20000);
    };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.t === 'kicked') this.stopped = true;
      this.onMessage(msg);
    };
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      if (this.ws !== ws) return;
      this.onState(this.stopped ? 'stopped' : 'closed');
      if (!this.stopped) {
        const delay = Math.min(10000, 500 * 2 ** this.retry++);
        setTimeout(() => { if (!this.stopped) this.connect(); }, delay);
      }
    };
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  close() {
    this.stopped = true;
    if (this.ws) this.ws.close();
  }
}
