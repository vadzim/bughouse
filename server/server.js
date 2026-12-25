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
const DATA = process.env.DATA_DIR || '/data', FILE = path.join(DATA, 'state.json');
const games = new Map(); // gid -> { game, touched }
const users = {}; // id -> name
let timer = null;
const HINTS = { 'not your turn': 'Зараз ход суперніка', illegal: 'Такі ход немагчымы' };
function logErr(o) {
  console.error('error', JSON.stringify(o));
  try { fs.mkdirSync(DATA, { recursive: true }); fs.appendFileSync(path.join(DATA, 'errors.log'), JSON.stringify({ ts: new Date().toISOString(), ...o }) + '\n'); } catch {}
}
process.on('uncaughtException', e => logErr({ src: 'uncaught', msg: e.message, stack: e.stack }));
process.on('unhandledRejection', e => logErr({ src: 'rejection', msg: String(e?.message || e), stack: e?.stack }));
function save() { // debounced; temp file + rename, never half-written
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    try {
      fs.mkdirSync(DATA, { recursive: true });
      const o = { users, games: [...games].map(([gid, r]) => ({ gid, touched: r.touched, game: r.game.dump() })) };
      fs.writeFileSync(FILE + '.tmp', JSON.stringify(o)); fs.renameSync(FILE + '.tmp', FILE);
    } catch (e) { console.error('save failed', e.message); }
  }, 500);
}
try {
  const o = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  Object.assign(users, o.users);
  const test = n => String(n).startsWith('hubtest-'); // drop hub test data
  for (const id of Object.keys(users)) if (test(users[id])) delete users[id];
  for (const r of o.games) {
    const ps = Object.values(r.game.seats || {});
    if (ps.length && ps.every(p => test(p.name))) continue;
    const { clock, cfg, ...d } = r.game; // old clock fields are dropped
    games.set(r.gid, { game: new Game().load(d), touched: r.touched });
  }
  console.log('restored', games.size, 'games');
} catch (e) { if (e.code !== 'ENOENT') console.error('load failed', e.message); }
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
  if (req.method === 'POST' && req.url === '/api/error') {
    let b = ''; req.on('data', d => { if ((b += d).length > 16384) req.destroy(); });
    req.on('end', () => { try { logErr({ src: 'client', ...JSON.parse(b) }); } catch { logErr({ src: 'client', raw: b.slice(0, 500) }); } res.statusCode = 204; res.end(); });
    return;
  }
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
  ws.on('error', e => logErr({ src: 'ws', msg: e.message }));
  ws.on('message', raw => {
    try { onMessage(raw); } catch (e) { logErr({ src: 'handler', msg: e.message, stack: e.stack, user: me?.id, game: me?.gid }); send(ws, { t: 'oops' }); }
  });
  const onMessage = raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'hello') {
      const id = String(m.id || '').slice(0, 32), name = clean(m.name);
      if (!id || !name || me) return;
      me = { ws, id, name, gid: null }; clients.add(me); users[id] = name; save(); return lobby();
    }
    if (!me) return;
    if (m.t === 'create') {
      const map = {}, ids = new Set(), by = new Map([...clients].map(c => [c.id, c.name]));
      for (const s of SEATS) {
        const id = String(m.seats?.[s] || '');
        if (!by.has(id) || ids.has(id)) return send(ws, { t: 'err', msg: 'Выберыце 4 розных людзей з анлайну' });
        ids.add(id); map[s] = { id, name: by.get(id) };
      }
      const gid = randomBytes(4).toString('hex'), game = new Game();
      game.assign(map); games.set(gid, { game, touched: Date.now() }); save();
      lobby(); return send(ws, { t: 'created', gid });
    }
    if (m.t === 'open') { me.gid = games.has(m.gid) ? m.gid : null; return me.gid ? pushGame(me.gid) : send(ws, { t: 'gone' }); }
    if (m.t === 'close') { me.gid = null; return; }
    const r = games.get(me.gid); if (!r) return;
    const g = r.game; let err = null;
    if (m.t === 'move') err = g.move(me.id, { board: m.board | 0, from: m.from | 0, to: m.to | 0, promo: m.promo || null });
    else if (m.t === 'drop') err = g.drop(me.id, { board: m.board | 0, piece: String(m.piece), to: m.to | 0 });
    else if (m.t === 'again') { if (g.over && g.seatOf(me.id)) { const s = g.seats; g.reset(); g.assign(s); } }
    if (err) send(ws, { t: 'hint', msg: HINTS[err] || err }); // expected rule rejections are hints, not errors
    r.touched = Date.now(); save(); pushGame(me.gid); if (g.over) lobby();
  };
  ws.on('close', () => { if (!me) return; clients.delete(me); lobby(); for (const gid of games.keys()) pushGame(gid); });
});

server.listen(PORT, () => console.log('bughouse on :' + PORT));
