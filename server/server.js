// Puffgate room server. It only pairs two players under a four letter code
// and passes their messages to each other; the game itself runs in the
// browsers. Made to run as a web service on Render (or anywhere with Node).
const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8787;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, they read as 1 and 0
const rooms = new Map(); // code -> { host, guest }

const server = http.createServer((req, res) => {
  // A plain page for health checks and for waking the service up.
  res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
  res.end(`Puffgate server: ${rooms.size} room(s)\n`);
});
const wss = new WebSocketServer({ server, maxPayload: 8 * 1024 });

const send = (ws, obj) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); };
function newCode() {
  for (let tries = 0; tries < 200; tries++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += LETTERS[Math.floor(Math.random() * LETTERS.length)];
    if (!rooms.has(c)) return c;
  }
  return null;
}
function leave(ws) {
  const room = rooms.get(ws.code);
  if (!room) return;
  const other = room.host === ws ? room.guest : room.host;
  rooms.delete(ws.code);
  if (other) { other.code = null; send(other, { t: 'left' }); }
  ws.code = null;
}

wss.on('connection', (ws) => {
  ws.alive = true;
  ws.code = null;
  ws.count = 0;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    // A simple flood guard: far more than the game ever sends.
    if (++ws.count > 400) { ws.close(1008, 'too many messages'); return; }
    const text = data.toString();
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'create') {
      if (ws.code) leave(ws);
      const code = newCode();
      if (!code) { send(ws, { t: 'error', msg: 'The server is full, try again later' }); return; }
      rooms.set(code, { host: ws, guest: null });
      ws.code = code;
      send(ws, { t: 'room', code });
    } else if (m.t === 'join') {
      const code = String(m.code || '').toUpperCase().slice(0, 4);
      const room = rooms.get(code);
      if (!room) { send(ws, { t: 'error', msg: 'No room with that code' }); return; }
      if (room.guest || room.host === ws) { send(ws, { t: 'error', msg: 'That room is already full' }); return; }
      if (ws.code) leave(ws);
      room.guest = ws;
      ws.code = code;
      send(room.host, { t: 'start', host: true });
      send(ws, { t: 'start', host: false });
    } else {
      // Everything else belongs to the game: pass it to the other player.
      const room = rooms.get(ws.code);
      if (!room) return;
      const other = room.host === ws ? room.guest : room.host;
      if (other && other.readyState === 1) other.send(text);
    }
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => {});
});

// Drop connections that stopped answering, and reset the flood counters.
setInterval(() => {
  for (const ws of wss.clients) {
    ws.count = 0;
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 5000);

server.listen(PORT, () => console.log(`Puffgate server listening on ${PORT}`));
