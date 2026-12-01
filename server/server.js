// Puffgate room server. It only gathers up to eight players under a four
// letter code and passes their messages between them; the game itself runs in the
// browsers. Made to run as a web service on Render (or anywhere with Node).
const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8787;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, they read as 1 and 0
const MAX = 8;
// code -> { members: Map(id -> ws), started }. The host is always id 0.
const rooms = new Map();

const server = http.createServer((req, res) => {
  // A plain page for health checks and for waking the service up.
  res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
  res.end(`Puffgate server: ${rooms.size} room(s)\n`);
});
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });

const send = (ws, obj) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); };
function newCode() {
  for (let tries = 0; tries < 200; tries++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += LETTERS[Math.floor(Math.random() * LETTERS.length)];
    if (!rooms.has(c)) return c;
  }
  return null;
}
const roster = (room) => [...room.members.keys()];
function leave(ws) {
  const room = rooms.get(ws.code);
  ws.code = null;
  if (!room) return;
  room.members.delete(ws.id);
  if (ws.id === 0 || room.members.size === 0) {
    // The host runs the match (and its bots): without it the room is over.
    for (const other of room.members.values()) { other.code = null; send(other, { t: 'closed' }); }
    for (const [code, r] of rooms) if (r === room) rooms.delete(code);
    return;
  }
  for (const other of room.members.values()) send(other, { t: 'left', id: ws.id, ids: roster(room) });
}

wss.on('connection', (ws) => {
  ws.alive = true;
  ws.code = null;
  ws.id = -1;
  ws.count = 0;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    // A simple flood guard: far more than the game ever sends.
    if (++ws.count > 600) { ws.close(1008, 'too many messages'); return; }
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'create') {
      if (ws.code) leave(ws);
      const code = newCode();
      if (!code) { send(ws, { t: 'error', msg: 'The server is full, try again later' }); return; }
      rooms.set(code, { members: new Map([[0, ws]]), started: false });
      ws.code = code; ws.id = 0;
      send(ws, { t: 'room', code, id: 0, ids: [0] });
    } else if (m.t === 'join') {
      const code = String(m.code || '').toUpperCase().slice(0, 4);
      const room = rooms.get(code);
      if (!room) { send(ws, { t: 'error', msg: 'No room with that code' }); return; }
      if (room.started) { send(ws, { t: 'error', msg: 'That match has already started' }); return; }
      if (room.members.size >= MAX) { send(ws, { t: 'error', msg: 'That room is full' }); return; }
      if (ws.code) leave(ws);
      let id = 1;
      while (room.members.has(id)) id++;
      room.members.set(id, ws);
      ws.code = code; ws.id = id;
      send(ws, { t: 'joined', code, id, ids: roster(room) });
      for (const [oid, other] of room.members) if (oid !== id) send(other, { t: 'peer', id, ids: roster(room) });
    } else {
      // Everything else belongs to the game. It is stamped with who sent it
      // and goes to one player (`to`) or to everyone else in the room.
      const room = rooms.get(ws.code);
      if (!room) return;
      if (ws.id === 0 && m.t === 'begin') room.started = true;
      if (ws.id === 0 && m.t === 'lobby') room.started = false;
      m.f = ws.id;
      const text = JSON.stringify(m);
      if (Number.isInteger(m.to)) {
        const other = room.members.get(m.to);
        if (other && other !== ws && other.readyState === 1) other.send(text);
      } else {
        for (const other of room.members.values()) if (other !== ws && other.readyState === 1) other.send(text);
      }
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
