'use strict';
// Two-player authoritative server. No dependencies: plain Node 18+ with a tiny built-in WebSocket layer.
const http = require('http'), crypto = require('crypto');
const { createWorld, Sim } = require('./core.js');
const PORT = process.env.PORT || 8080, TICK = 20;
const SEED = process.env.SEED || 'forest-01', DENSITY = 0.46;

const world = createWorld(SEED, DENSITY);
const sim = new Sim(world);
const clients = new Map(); // id -> { socket, team }
let nextId = 1;

const fs = require('fs'), path = require('path');
const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url.startsWith('/?')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    const flat = path.join(__dirname, 'index.html');
    res.end(fs.readFileSync(fs.existsSync(flat) ? flat : path.join(__dirname, 'public', 'index.html')));
  } else if (req.url === '/health') { res.writeHead(200); res.end('ok ' + clients.size + '/2'); }
  else { res.writeHead(404); res.end('Not found'); }
});

function frame(text) {
  const p = Buffer.from(text), n = p.length;
  const head = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : null;
  return Buffer.concat([head, p]);
}
const send = (c, obj) => { if (!c.socket.destroyed) c.socket.write(frame(JSON.stringify(obj))); };

function readFrames(c, chunk) {
  c.buf = Buffer.concat([c.buf, chunk]);
  while (c.buf.length >= 2) {
    const b = c.buf, op = b[0] & 15, masked = b[1] & 128;
    let len = b[1] & 127, off = 2;
    if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { c.socket.destroy(); return; }
    if (!masked || len > 4096 || b.length < off + 4 + len) { if (!masked || len > 4096) c.socket.destroy(); return; }
    const mask = b.subarray(off, off + 4), data = Buffer.from(b.subarray(off + 4, off + 4 + len));
    for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
    c.buf = b.subarray(off + 4 + len);
    if (op === 8) { c.socket.end(); return; }
    if (op === 1) onMessage(c, data.toString());
  }
}
function onMessage(c, text) {
  let m; try { m = JSON.parse(text); } catch { return; }
  if (m.t === 'input') sim.setInput(c.id, m.x, m.y);
  else if (m.t === 'attack') sim.attack(c.id, m.ax, m.ay);
  else if (m.t === 'dash') sim.dash(c.id);
  else if (m.t === 'tackle') sim.tackle(c.id);
  else if (m.t === 'ability') sim.ability(c.id);
  else if (m.t === 'class') sim.setClass(c.id, String(m.cls));
}

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || clients.size >= 2) { socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n'); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const taken = [...clients.values()].map(c => c.team), team = taken.includes('A') ? 'B' : 'A';
  const c = { id: 'p' + nextId++, team, socket, buf: Buffer.alloc(0) };
  clients.set(c.id, c); sim.addPlayer(c.id, team, 1);
  send(c, { t: 'welcome', id: c.id, team, seed: SEED, density: DENSITY, tick: TICK });
  socket.on('data', d => readFrames(c, d));
  const drop = () => { if (clients.delete(c.id)) sim.removePlayer(c.id); };
  socket.on('close', drop); socket.on('error', drop);
});

let last = Date.now();
setInterval(() => {
  const now = Date.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  sim.step(dt);
  if (clients.size) { const snap = { t: 'state', ...sim.snapshot() }; for (const c of clients.values()) send(c, snap); }
}, 1000 / TICK);

if (require.main === module) server.listen(PORT, () => console.log('Listening on ' + PORT));
module.exports = server;
