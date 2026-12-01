// The connection to the room server for online duels. It only carries small
// JSON messages; everything about what they mean lives in main.js.
export const net = {
  ws: null,
  host: false,
  code: '',
  id: -1, // our seat in the room (the host is 0)
  // handlers: { open(), message(obj), close() }
  open(url, handlers) {
    this.close();
    let ws;
    try { ws = new WebSocket(url); } catch { handlers.close(); return; }
    this.ws = ws;
    ws.onopen = () => { if (this.ws === ws) handlers.open(); };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m && typeof m.t === 'string') handlers.message(m);
    };
    ws.onclose = () => { if (this.ws === ws) { this.ws = null; handlers.close(); } };
    ws.onerror = () => {};
  },
  get connected() { return !!this.ws && this.ws.readyState === 1; },
  send(obj) { if (this.connected) this.ws.send(JSON.stringify(obj)); },
  close() {
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.onclose = null; try { ws.close(); } catch { /* already closed */ } }
  },
};
