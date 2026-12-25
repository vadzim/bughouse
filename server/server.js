import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game, SEATS, DUEL_SEATS } from './game.js';
import { legalMoves, dropSquares } from './chess.js';
import { initPush } from './push.js';

const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const PORT = +process.env.PORT || 8080;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const DATA = process.env.DATA_DIR || '/data', FILE = path.join(DATA, 'state.json');
const games = new Map(); // gid -> { game, touched }
const users = {}; // id -> name
const subs = {}; // user id -> [push subscriptions], persisted
const seenAt = {}; // id -> last time seen connected (ms), persisted
const RECENT = 12 * 3600e3;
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
      const o = { users, seenAt, subs, games: [...games].map(([gid, r]) => ({ gid, touched: r.touched, game: r.game.dump() })) };
      fs.writeFileSync(FILE + '.tmp', JSON.stringify(o)); fs.renameSync(FILE + '.tmp', FILE);
    } catch (e) { console.error('save failed', e.message); }
  }, 500);
}
try {
  const o = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  Object.assign(users, o.users); Object.assign(seenAt, o.seenAt); Object.assign(subs, o.subs);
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
const lastSeq = new Map(); // user id -> last client move seq handled
const clients = new Set(); // { ws, id, name, gid, vis }
const push = initPush(DATA, subs, save, logErr);
const titleOf = g => g.mode === 'duel' ? ['A-w', 'A-b'].map(s => g.seats[s].name).join(' vs ') : [['A-w', 'B-b'], ['A-b', 'B-w']].map(t => t.map(s => g.seats[s].name).join(' + ')).join(' vs ');
function notify(gid) { // after a move/drop/undo: push to humans whose turn it is (and everyone on game over), unless they watch the game
  const r = games.get(gid); if (!r || !r.game.started) return;
  const g = r.game, title = titleOf(g), watching = id => [...clients].some(c => c.id === id && c.gid === gid && c.vis);
  const todo = new Map();
  if (g.over) { for (const p of Object.values(g.seats)) if (p) todo.set(p.id, ['over', 'Гульня скончана: ' + title]); }
  else for (let i = 0; i < (g.mode === 'duel' ? 1 : 2); i++) { const p = g.seats[`${'AB'[i]}-${g.boards[i].turn}`]; if (p) todo.set(p.id, ['turn', 'Твой ход: ' + title]); }
  for (const [id, [kind, body]] of todo) if (!isBot(id) && !watching(id)) push.send(id, gid, kind, body);
}

const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
const clean = s => String(s || '').replace(/[<>]/g, '').trim().slice(0, 20);
const BOTS = [1, 2, 3].map(n => ({ id: 'bot:' + n, name: '🤖 Бот ' + n }));
const isBot = id => String(id).startsWith('bot:');
const BOOT = String(Date.now()); // changes on every (re)deploy; clients reload on mismatch
const onlineIds = () => new Set([...clients.values()].map(c => c.id).concat(BOTS.map(b => b.id)));
const pick = a => a[Math.floor(Math.random() * a.length)];
const botTimers = new Set();
function botKick(gid) { // after any move: if the side to move is a bot, it answers in ~1 s
  const r = games.get(gid); if (!r || !r.game.started || r.game.over) return;
  for (let i = 0; i < 2; i++) {
    const seat = `${'AB'[i]}-${r.game.boards[i].turn}`, key = gid + i, p = r.game.seats[seat];
    if (!p || !isBot(p.id) || botTimers.has(key)) continue;
    botTimers.add(key);
    setTimeout(() => {
      botTimers.delete(key);
      try {
        const g = r.game, b = g.boards[i];
        if (g.over || g.seats[seat]?.id !== p.id || b.turn !== seat[2]) return;
        const drops = Object.entries(g.reserve[seat]).filter(([t, n]) => n > 0 && dropSquares(b, t).length);
        if (drops.length && Math.random() < 0.3) { const [t] = pick(drops); g.drop(p.id, { board: i, piece: t, to: pick(dropSquares(b, t)) }); }
        else { const ms = legalMoves(b); if (!ms.length) return; const m = pick(ms); g.move(p.id, { board: i, from: m.from, to: m.to, promo: m.promo || null }); }
        r.touched = Date.now(); save(); pushGame(gid); notify(gid); if (g.over) lobby(); botKick(gid);
      } catch (e) { logErr({ src: 'bot', msg: e.message, stack: e.stack }); }
    }, 1000);
  }
}

function lobby() {
  const seen = new Map(), now = Date.now();
  for (const id in users) if (now - (seenAt[id] || 0) < RECENT) seen.set(id, { id, name: users[id], ago: Math.round((now - seenAt[id]) / 60000) });
  for (const c of clients) seen.set(c.id, { id: c.id, name: c.name, on: true });
  for (const b of BOTS) seen.set(b.id, { id: b.id, name: b.name, bot: true, on: true });
  const gl = [...games].map(([gid, r]) => ({ gid, over: !!r.game.over, seats: r.game.seats, mode: r.game.mode }));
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
  if (req.method === 'POST' && req.url === '/api/dbg') { // temporary client debug trace -> /data/debug.log
    let b = ''; req.on('data', d => { if ((b += d).length > 65536) req.destroy(); });
    req.on('end', () => { try { fs.appendFileSync(path.join(DATA, 'debug.log'), b.trim() + '\n'); } catch {} res.statusCode = 204; res.end(); });
    return;
  }
  if (req.method === 'POST' && req.url === '/api/error') {
    let b = ''; req.on('data', d => { if ((b += d).length > 16384) req.destroy(); });
    req.on('end', () => { try { logErr({ src: 'client', ...JSON.parse(b) }); } catch { logErr({ src: 'client', raw: b.slice(0, 500) }); } res.statusCode = 204; res.end(); });
    return;
  }
  if (req.method === 'GET' && req.url === '/api/vapid') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ key: push.publicKey })); }
  if (req.method === 'POST' && req.url === '/api/push-sub') {
    let b = ''; req.on('data', d => { if ((b += d).length > 8192) req.destroy(); });
    req.on('end', () => { try { const o = JSON.parse(b); push.add(String(o.id || '').slice(0, 32), o.sub); res.statusCode = 204; } catch { res.statusCode = 400; } res.end(); });
    return;
  }
  const url = new URL(req.url, 'http://x');
  let f = url.pathname === '/' ? '/index.html' : url.pathname;
  f = path.join(PUB, path.normalize(f).replace(/^(\.\.[/\\])+/, ''));
  if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end('404'); }
  res.setHeader('cache-control', 'no-cache');
  res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream');
  res.end(fs.readFileSync(f));
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
wss.on('connection', ws => {
  let me = null;
  ws.alive = Date.now();
  ws.on('pong', () => (ws.alive = Date.now()));
  ws.on('error', e => logErr({ src: 'ws', msg: e.message }));
  ws.on('message', raw => {
    try { onMessage(raw); } catch (e) { logErr({ src: 'handler', msg: e.message, stack: e.stack, user: me?.id, game: me?.gid }); send(ws, { t: 'oops' }); }
  });
  const onMessage = raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    ws.alive = Date.now();
    if (m.t === 'pong') return;
    if (m.t === 'hello') {
      const id = String(m.id || '').slice(0, 32), name = clean(m.name);
      if (!id || !name || me) return;
      me = { ws, id, name, gid: null, vis: true }; clients.add(me); users[id] = name; seenAt[id] = Date.now(); save(); send(ws, { t: 'ver', v: BOOT }); return lobby();
    }
    if (!me) return;
    if (m.t === 'create') {
      const map = {}, ids = new Set(), by = new Map([...clients].map(c => [c.id, c.name]).concat(BOTS.map(b => [b.id, b.name])));
      const duel = m.mode === 'duel';
      for (const s of duel ? DUEL_SEATS : SEATS) {
        const id = String(m.seats?.[s] || '');
        if (!by.has(id) || ids.has(id)) return send(ws, { t: 'err', msg: duel ? 'Выберыце 2 розных людзей з анлайну' : 'Выберыце 4 розных людзей з анлайну' });
        ids.add(id); map[s] = { id, name: by.get(id) };
      }
      const gid = randomBytes(4).toString('hex'), game = new Game();
      if (duel) game.mode = 'duel';
      game.assign(map); games.set(gid, { game, touched: Date.now() }); save();
      lobby(); send(ws, { t: 'created', gid }); return botKick(gid);
    }
    if (m.t === 'open') { me.gid = games.has(m.gid) ? m.gid : null; return me.gid ? pushGame(me.gid) : send(ws, { t: 'gone' }); }
    if (m.t === 'delete') {
      const r = games.get(m.gid); if (!r || !r.game.seatOf(me.id)) return;
      games.delete(m.gid); save();
      for (const c of clients) if (c.gid === m.gid) { c.gid = null; send(c.ws, { t: 'gone', by: me.name }); }
      return lobby();
    }
    if (m.t === 'give') { // seated player hands the seat to another user: instant, state stays
      const r = games.get(m.gid), g = r?.game, seat = g?.seatOf(me.id), id = String(m.to || '');
      if (!seat) return;
      const name = isBot(id) ? BOTS.find(b => b.id === id)?.name : (users[id] && Date.now() - (seenAt[id] || 0) < RECENT || [...clients].some(c => c.id === id) ? users[id] : null);
      if (!name || g.seatOf(id)) return send(ws, { t: 'err', msg: 'Гэтаму чалавеку нельга перадаць месца' });
      g.seats[seat] = { id, name }; r.touched = Date.now(); save();
      for (const c of clients) if (c.gid === m.gid) send(c.ws, { t: 'hint', msg: `${me.name} перадаў месца ${name}` });
      pushGame(m.gid); lobby(); return botKick(m.gid);
    }
    if (m.t === 'vis') { me.vis = !!m.v; return; }
    if (m.t === 'close') { me.gid = null; return; }
    if (m.t === 'rename') { // owner: anyone can rename themselves; seats in all games follow
      const name = clean(m.name); if (!name) return;
      me.name = name; users[me.id] = name;
      for (const c of clients) if (c.id === me.id) c.name = name;
      for (const r of games.values()) for (const k in r.game.seats) if (r.game.seats[k] && r.game.seats[k].id === me.id) r.game.seats[k].name = name;
      save(); lobby(); for (const gid of games.keys()) pushGame(gid); return;
    }
    const r = games.get(me.gid); if (!r) return;
    const g = r.game; let err = null;
    if (m.seq && (m.t === 'move' || m.t === 'drop')) { // client seq: dedupe resends, ignore stale moves with a hint
      const ack = () => send(ws, { t: 'ack', seq: m.seq });
      if (m.seq <= (lastSeq.get(me.id) || 0)) { ack(); return pushGame(me.gid); }
      lastSeq.set(me.id, m.seq);
      const b = g.boards[m.board | 0];
      if (b && m.pos != null && m.pos !== b.sq.map(p => (p ? p.c + p.t : '')).join()) { ack(); send(ws, { t: 'hint', msg: 'Пазіцыя змянілася — ход не адпраўлены' }); return pushGame(me.gid); }
      m.ack = ack;
    }
    if (m.t === 'move') err = g.move(me.id, { board: m.board | 0, from: m.from | 0, to: m.to | 0, promo: m.promo || null });
    else if (m.t === 'drop') err = g.drop(me.id, { board: m.board | 0, piece: String(m.piece), to: m.to | 0 });
    else if (m.t === 'undo') { err = g.undoMove(me.id); if (!err) for (const c of clients) if (c.gid === me.gid) send(c.ws, { t: 'hint', msg: 'Ход адменены' }); }
    else if (m.t === 'again') { if (g.over && g.seatOf(me.id)) { const s = g.seats; g.reset(); g.assign(s); } }
    if (err) send(ws, { t: 'hint', msg: HINTS[err] || err }); // expected rule rejections are hints, not errors
    m.ack?.(); r.touched = Date.now(); save(); pushGame(me.gid); if (!err && m.t !== 'again') notify(me.gid); if (g.over) lobby(); botKick(me.gid);
  };
  ws.on('close', () => { if (!me) return; clients.delete(me); seenAt[me.id] = Date.now(); save(); lobby(); for (const gid of games.keys()) pushGame(gid); });
});

setInterval(() => { // heartbeat: ping every 10 s, drop sockets silent for 25 s
  for (const ws of wss.clients) {
    if (Date.now() - ws.alive > 25000) { ws.terminate(); continue; }
    ws.ping(); send(ws, { t: 'ping' });
  }
}, 10000);

for (const gid of games.keys()) botKick(gid);
server.listen(PORT, () => console.log('bughouse on :' + PORT));
