import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game, SEATS } from './game.js';

const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const PORT = +process.env.PORT || 8080;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const games = new Map(); // gid -> { game, touched }
const clients = new Set(); // { ws, id, name, gid }

const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
const clean = s => String(s || '').replace(/[<>]/g, '').trim().slice(0, 20);
const onlineIds = () => new Set([...clients].map(c => c.id));

function lobby() {
  const seen = new Map();
  for (const c of clients) seen.set(c.id, { id: c.id, name: c.name });
  const gl = [...games].map(([gid, r]) => ({ gid, over: !!r.game.over, seats: r.game.seats }));
  const msg = { t: 'lobby', online: [...seen.values()], games: gl.reverse() };
  for (const c of clients) send(c.ws, msg);
}
function pushGame(gid) {
  const r = games.get(gid); if (!r) return;
  const on = onlineIds(), v = r.game.view();
  v.online = Object.fromEntries(SEATS.map(s => [s, !!(r.game.seats[s] && on.has(r.game.seats[s].id))]));
  for (const c of clients) if (c.gid === gid) send(c.ws, { t: 'state', gid, ...v, me: r.game.seatOf(c.id) });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let f = url.pathname === '/' ? '/index.html' : url.pathname;
  f = path.join(PUB, path.normalize(f).replace(/^(\.\.[/\\])+/, ''));
  if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end('404'); }
  res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream');
  res.end(fs.readFileSync(f));
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
wss.on('connection', ws => {
  let me = null;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'hello') {
      const id = String(m.id || '').slice(0, 32), name = clean(m.name);
      if (!id || !name || me) return;
      me = { ws, id, name, gid: null }; clients.add(me); return lobby();
    }
    if (!me) return;
    if (m.t === 'create') {
      const map = {}, ids = new Set(), by = new Map([...clients].map(c => [c.id, c.name]));
      for (const s of SEATS) {
        const id = String(m.seats?.[s] || '');
        if (!by.has(id) || ids.has(id)) return send(ws, { t: 'err', msg: 'Выберыце 4 розных людзей з анлайну' });
        ids.add(id); map[s] = { id, name: by.get(id) };
      }
      const gid = randomBytes(4).toString('hex'), game = new Game({ minutes: 3, inc: 0 });
      game.assign(map); games.set(gid, { game, touched: Date.now() });
      lobby(); return send(ws, { t: 'created', gid });
    }
    if (m.t === 'open') { me.gid = games.has(m.gid) ? m.gid : null; return me.gid ? pushGame(me.gid) : send(ws, { t: 'gone' }); }
    if (m.t === 'close') { me.gid = null; return; }
    const r = games.get(me.gid); if (!r) return;
    const g = r.game; let err = null;
    if (m.t === 'move') err = g.move(me.id, { board: m.board | 0, from: m.from | 0, to: m.to | 0, promo: m.promo || null });
    else if (m.t === 'drop') err = g.drop(me.id, { board: m.board | 0, piece: String(m.piece), to: m.to | 0 });
    else if (m.t === 'again') { if (g.over && g.seatOf(me.id)) { const s = g.seats; g.reset(); g.assign(s); } }
    if (err) send(ws, { t: 'err', msg: err });
    r.touched = Date.now(); pushGame(me.gid); if (g.over) lobby();
  });
  ws.on('close', () => { if (!me) return; clients.delete(me); lobby(); for (const gid of games.keys()) pushGame(gid); });
});

setInterval(() => {
  for (const [gid, r] of games) {
    if (r.game.tick()) { pushGame(gid); lobby(); }
    if (Date.now() - r.touched > 3 * 3600e3) games.delete(gid);
  }
}, 250);

server.listen(PORT, () => console.log('bughouse on :' + PORT));
