const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ck = k => (document.cookie.match(new RegExp('(?:^|; )' + k + '=([^;]*)')) || [])[1];
const setck = (k, v) => (document.cookie = `${k}=${v}; max-age=31536000; path=/; samesite=lax`);
if (!ck('bh_id')) setck('bh_id', [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join(''));
const myId = ck('bh_id');
let myName = ck('bh_name') ? decodeURIComponent(ck('bh_name')) : '';

const SEATS = ['A-w', 'A-b', 'B-w', 'B-b'];
const seatLabel = s => duel() ? (s[2] === 'w' ? 'белыя' : 'чорныя') : `Дошка ${s[0] === 'A' ? 'А' : 'Б'} · ${s[2] === 'w' ? 'белыя' : 'чорныя'}`;
const G = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
const glyph = t => G[t] + '︎';
const opp = c => (c === 'w' ? 'b' : 'w');
const TEAMS = [['A-w', 'B-b'], ['A-b', 'B-w']];

let ws, L = { online: [], games: [] }, S = null, gid = (location.hash.match(/g=(\w+)/) || [])[1] || null;
let sel = null, drag = null, pick = {}, mode = 'bug';
const DUEL = ['A-w', 'A-b'], duel = () => S && S.mode === 'duel';
const seatsOf = g => (g.mode === 'duel' ? DUEL : SEATS);
const undoUntil = [0, 0]; // client-clock deadline of the undo window per board (server sends ms left)
setInterval(() => { const u = $('#undo'); if (!u) return; const l = Math.ceil((undoUntil[+u.dataset.b] - Date.now()) / 1000); if (l > 0) u.textContent = `↶ Адмяніць ход (${l})`; else u.remove(); }, 250);
// temporary debug trace (owner asked): selection changes, touches, state messages -> /api/dbg
const DBG = []; const dbg = (ev, o = {}) => DBG.push(JSON.stringify({ t: Date.now() % 100000, u: myId?.slice(0, 6), ev, sel: sel && (sel.from ?? sel.drop), ...o }));
setInterval(() => { if (DBG.length) navigator.sendBeacon('/api/dbg', DBG.splice(0).join('\n')); }, 1000);
['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'click', 'contextmenu'].forEach(n => document.addEventListener(n, e => dbg(n, { x: e.clientX | 0, y: e.clientY | 0, tg: (e.target.className || e.target.tagName || '').toString().slice(0, 20), pt: e.pointerType }), true));
const send = o => ws && ws.readyState === 1 && ws.send(JSON.stringify(o));
const report = (msg, stack = '') => { try { fetch('/api/error', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ msg: String(msg), stack: String(stack), url: location.href, ua: navigator.userAgent, game: gid, user: myId }) }); } catch {} };
const oops = () => toast('Нешта пайшло не так — ужо выпраўляем');
window.addEventListener('error', e => { report(e.message, e.error?.stack); oops(); });
window.addEventListener('unhandledrejection', e => { report(e.reason?.message || e.reason, e.reason?.stack); oops(); });
const toast = t => { $('#toast').innerHTML = `<span>${esc(t)}</span>`; setTimeout(() => ($('#toast').innerHTML = ''), 2500); };

// ---- connection: heartbeat, backoff reconnect, move outbox ----
let lastMsg = Date.now(), delay = 500, rt = null, seq = 0, outbox = []; // outbox: unacked moves/drops, resent on every (re)open
const net = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'net', textContent: 'Няма сувязі — ход адправіцца пазней' }));
const isOpen = () => ws && ws.readyState === 1;
const showNet = () => net.classList.toggle('on', !isOpen());
const posOf = b => S.boards[b].sq.join();
function sendMove(o) {
  const m = { ...o, seq: (seq = Math.max(seq + 1, Date.now())), gid, pos: posOf(o.board) };
  outbox.push(m); optimistic(m); if (isOpen()) send(m); render(); paint();
}
function optimistic(m) { // show my own move at once; the server state overwrites it
  const bd = S.boards[m.board]; if (bd.sq.join() !== m.pos) return;
  const sq = bd.sq.slice(), c = bd.turn;
  if (m.t === 'drop') { sq[m.to] = c + m.piece; S.reserve[`${'AB'[m.board]}-${c}`][m.piece]--; }
  else { const p = sq[m.from]; sq[m.from] = ''; sq[m.to] = m.promo ? c + m.promo : p; }
  S.boards[m.board] = { ...bd, sq, turn: opp(c), check: -1, legal: [], drops: {}, pend: m.to };
}
let rsnap = null, noSlide = false; const hide = new Set(); // rsnap: squares as last rendered (optimistic included): diffing it animates each move once
const sqEl = (b, s) => document.querySelector(`.sq[data-b="${b}"][data-s="${s}"]`);
const slotEl = (b, p) => [...document.querySelectorAll(`.tp[data-b="${b}"][data-t="${p[1]}"]`)].find(e => e.querySelector('.pc.' + p[0]));
function applyHides() { hide.forEach(k => { const [b, s] = k.split(':'); const e = sqEl(b, s)?.querySelector('.pc'); if (e) e.style.visibility = 'hidden'; }); }
function clone(p, r, fs, z) {
  const el = document.createElement('span'); el.className = 'pc ' + p[0]; el.textContent = glyph(p[1]);
  el.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;font-size:${fs};line-height:${r.height}px;text-align:center;pointer-events:none;z-index:${z}`;
  document.body.appendChild(el); return el;
}
const fly = (el, a, z, ms, k, end) => { // move el (placed at rect a) to the centre of rect z
  const dx = z.left + z.width / 2 - (a.left + a.width / 2), dy = z.top + z.height / 2 - (a.top + a.height / 2);
  try { const an = el.animate([{ transform: 'none' }, { transform: `translate(${dx}px,${dy}px) scale(${k})` }], { duration: ms, easing: 'cubic-bezier(.45,0,.55,1)', fill: 'forwards' }); an.onfinish = an.oncancel = end; } catch (e) { end(); }
};
function playMove(ev) {
  const dst = sqEl(ev.b, ev.to), srcEl = ev.from == null ? slotEl(ev.b, ev.p) : sqEl(ev.b, ev.from);
  const key = ev.b + ':' + ev.to, dpc = dst?.querySelector('.pc'), fs = dpc ? getComputedStyle(dpc).fontSize : '28px';
  const cs = ev.capAt != null ? sqEl(ev.b, ev.capAt) : dst, capEl = ev.cap && cs ? clone(ev.cap.p, cs.getBoundingClientRect(), fs, 98) : null;
  const flyCap = () => {
    if (!capEl) return;
    const slot = slotEl(1 - ev.b, ev.cap.p), a = cs.getBoundingClientRect();
    if (!slot) return capEl.remove();
    fly(capEl, a, slot.getBoundingClientRect(), 800, Math.min(1, slot.getBoundingClientRect().width / a.width * 1.2), () => {
      capEl.remove(); const d = slotEl(1 - ev.b, ev.cap.p); if (d) { d.classList.remove('bump'); void d.offsetWidth; d.classList.add('bump'); setTimeout(() => d.classList.remove('bump'), 600); }
    });
  };
  if (ev.skip || !srcEl || !dst) return flyCap();
  const a = srcEl.getBoundingClientRect(), el = clone(ev.p, a, fs, 99);
  hide.add(key); applyHides();
  fly(el, a, dst.getBoundingClientRect(), 380, 1, () => { el.remove(); hide.delete(key); const e = sqEl(ev.b, ev.to)?.querySelector('.pc'); if (e) e.style.visibility = ''; flyCap(); });
}
function anim() {
  const prev = rsnap; rsnap = { gid, sq: S.boards.map(x => x.sq.slice()) }; applyHides();
  if (!prev || prev.gid !== gid) return;
  const skip = noSlide; noSlide = false;
  S.boards.forEach((bd, b) => {
    const tgt = bd.pend != null ? bd.pend : S.last[b] && S.last[b][1], l = S.last[b], old = prev.sq[b], cur = bd.sq;
    if (tgt == null || old[tgt] === cur[tgt] || !cur[tgt]) return; // nothing arrived at the move target: undo or resync
    const gone = [], filled = [];
    for (let i = 0; i < 64; i++) if (old[i] !== cur[i]) { if (old[i] && !cur[i]) gone.push(i); if (cur[i]) filled.push(i); }
    if (filled.length > 2) return;
    filled.forEach(d => {
      const np = cur[d], fits = i => old[i] === np || old[i] && old[i][0] === np[0] && old[i][1] === 'P' && np[1] !== 'P' && np[1] !== 'K';
      const cands = gone.filter(fits); const from = cands.includes(l && l[0]) ? l[0] : cands[0];
      const ev = { b, to: d, p: np, from: from == null ? null : from, skip };
      if (from != null) gone.splice(gone.indexOf(from), 1);
      if (old[d] && old[d][0] !== np[0]) ev.cap = { p: old[d] };
      else if (from != null && np[1] === 'P' && !old[d] && (from & 7) !== (d & 7)) { const at = (from & ~7) + (d & 7); if (old[at] && !cur[at] && old[at][0] !== np[0]) { ev.cap = { p: old[at] }; gone.splice(gone.indexOf(at), 1); ev.capAt = at; } }
      playMove(ev);
    });
  });
}
function connect() {
  clearTimeout(rt); if (ws) { ws.onclose = ws.onmessage = ws.onopen = null; ws.close(); }
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  const me = ws; lastMsg = Date.now();
  ws.onopen = () => {
    lastMsg = Date.now();
    if (myName) { send({ t: 'hello', id: myId, name: myName }); sendVis(); if (gid) send({ t: 'open', gid }); }
    outbox = outbox.filter(m => m.gid === gid); if (myName && gid) outbox.forEach(send);
  };
  ws.onmessage = e => {
    lastMsg = Date.now(); delay = 500; showNet();
    const m = JSON.parse(e.data);
    if (m.t === 'ping') return send({ t: 'pong' });
    if (m.t === 'ack') { outbox = outbox.filter(o => o.seq !== m.seq); return; }
    if (m.t === 'ver') { if (window.__ver && window.__ver !== m.v) return location.reload(); window.__ver = m.v; return; }
    if (m.t !== 'state') dbg('msg', { m: m.t });
    if (m.t === 'lobby') { L = m; if (!gid) render(); else if (!S) render(); else renderBar(); }
    else if (m.t === 'state' && m.gid === gid) { const keep = sel && S && S.boards[sel.b].turn === m.boards[sel.b].turn && S.boards[sel.b].sq.join() === m.boards[sel.b].sq.join(); dbg('state', { keep }); S = m; (m.undo || []).forEach((u, i) => { undoUntil[i] = u ? Date.now() + u.left : 0; }); outbox.forEach(optimistic); if (!keep) sel = null; render(); paint(); } // keep the selection when only the other board moved
    else if (m.t === 'created') openGame(m.gid);
    else if (m.t === 'gone') { gid = null; S = null; outbox = []; location.hash = ''; if (m.by) toast('Гульню выдаліў ' + m.by); render(); }
    else if (m.t === 'err') { toast(m.msg); report('server: ' + m.msg); }
    else if (m.t === 'hint') toast(m.msg);
    else if (m.t === 'oops') oops();
  };
  ws.onclose = () => { if (ws !== me) return; showNet(); clearTimeout(rt); rt = setTimeout(connect, delay); delay = Math.min(delay * 1.6, 5000); };
  showNet();
}
const kick = () => { delay = 500; if (!isOpen() || Date.now() - lastMsg > 15000) connect(); };
setInterval(() => { if (Date.now() - lastMsg > 15000 && ws && ws.readyState !== 3) connect(); }, 2000); // >15 s of silence = dead socket
const back = () => { delay = 500; connect(); }; // returning to the app: fresh socket + full resync, state and selection are kept
window.addEventListener('online', kick);
window.addEventListener('pageshow', back);
const sendVis = () => send({ t: 'vis', v: document.visibilityState === 'visible' });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') back(); else sendVis(); });
// Web Push: the socket dies in the background, so the server pushes "your turn" through the browser's push service
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent), STANDALONE = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function subscribePush() {
  try {
    const reg = await navigator.serviceWorker.register('/sw.js'), { key } = await (await fetch('/api/vapid')).json();
    const u8 = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8 });
    await fetch('/api/push-sub', { method: 'POST', body: JSON.stringify({ id: myId, sub: sub.toJSON() }) });
  } catch (e) { report('push: ' + e.message); }
}
if (canPush && Notification.permission === 'granted') subscribePush();
else if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
const pushBtn = () => IOS && !STANDALONE ? '<div class="tag">Каб атрымліваць паведамленні на iPhone: Падзяліцца → На экран Дадому</div>'
  : canPush && Notification.permission !== 'granted' && Notification.permission !== 'denied' ? '<button class="sec" id="bell">🔔 Паведамляць пра ход</button>' : '';
function openGame(g) { dbg('open', { g }); gid = g; S = null; sel = null; location.hash = 'g=' + g; send({ t: 'open', gid: g }); render(); }
function lobbyBack() { gid = null; S = null; location.hash = ''; send({ t: 'close' }); render(); }
window.addEventListener('hashchange', () => { const g = (location.hash.match(/g=(\w+)/) || [])[1] || null; if (g !== gid) (g ? openGame(g) : lobbyBack()); });

const mine = g => seatsOf(g).some(s => g.seats[s]?.id === myId);
const gameTitle = g => g.mode === 'duel' ? DUEL.map(s => esc(g.seats[s].name)).join(' vs ') : TEAMS.map(t => t.map(s => esc(g.seats[s].name)).join(' + ')).join(' vs ');

function render() {
  const app = $('#app');
  if (!myName) {
    app.innerHTML = `<div class="wrap"><h1>Шведскія шахматы</h1><p><input id="nm" placeholder="Імя" maxlength="20" autofocus> <button id="go">Далей</button></p></div>`;
    const go = () => { const v = $('#nm').value.trim(); if (!v) return; myName = v; setck('bh_name', encodeURIComponent(v)); send({ t: 'hello', id: myId, name: v }); if (gid) send({ t: 'open', gid }); render(); };
    $('#go').onclick = go; $('#nm').onkeydown = e => e.key === 'Enter' && go();
    return;
  }
  if (gid) return renderGame();
  renderLobby();
}

function renderLobby() {
  const my = L.games.filter(mine), other = L.games.filter(g => !mine(g));
  const ids = L.online.map(p => p.id), SE = mode === 'duel' ? DUEL : SEATS, need = SE.length;
  SE.forEach((s, i) => { if (!ids.includes(pick[s]) || SE.some(o => o !== s && pick[o] === pick[s] && SE.indexOf(o) < i)) pick[s] = undefined; });
  const used = new Set(Object.values(pick).filter(Boolean));
  SE.forEach(s => { if (!pick[s]) { const p = L.online.find(p => !used.has(p.id)); if (p) { pick[s] = p.id; used.add(p.id); } } });
  const gl = (arr, tag) => arr.map(g => `<button class="sec" data-g="${g.gid}"><span class="dot ${g.over ? '' : 'on'}"></span><span style="flex:1">${gameTitle(g)}</span><span class="tag">${g.mode === 'duel' ? '1×1 · ' : '2×2 · '}${g.over ? 'скончана' : tag}</span></button>`).join('') || '<div class="tag">пуста</div>';
  const nm = s => { const p = L.online.find(p => p.id === pick[s]); return p ? esc(p.name.replace('🤖 ', '')) : '?'; };
  const card = s => `<div class="seat t${s === 'A-w' || s === 'B-b' ? 1 : 2}"><span class="pcs ${s[2]}">${s[2] === 'w' ? '♔' : '♚'}</span><select data-s="${s}">${L.online.map(p => `<option value="${p.id}" ${pick[s] === p.id ? 'selected' : ''}>${esc(p.name)}${p.id === myId ? ' (я)' : ''}</option>`).join('')}</select></div>`;
  const sw = `<div class="modes"><button class="${mode === 'bug' ? '' : 'sec'}" data-m="bug">Шведскія (2×2)</button><button class="${mode === 'duel' ? '' : 'sec'}" data-m="duel">Адзін на адзін</button></div>`;
  const sels = mode === 'duel' ? `<div class="grid4 duel"><div class="bt">Дошка</div>
  <div class="tl t1">Белыя</div>${card('A-w')}<div class="vs x">⚔️</div>${card('A-b')}<div class="tl t2">Чорныя</div></div>
  <div class="sum"><b class="t1">${nm('A-w')}</b> ⚔️ <b class="t2">${nm('A-b')}</b></div>` : `<div class="grid4"><div class="bt">Дошка А</div><div></div><div class="bt">Дошка Б</div>
  <div class="tl t1">Каманда 1</div>
  ${card('A-w')}<div class="vs">🤝</div>${card('B-b')}
  <div class="vs x">⚔️</div><div></div><div class="vs x">⚔️</div>
  ${card('A-b')}<div class="vs">🤝</div>${card('B-w')}
  <div class="tl t2">Каманда 2</div></div>
  <div class="sum"><b class="t1">${nm('A-w')} і ${nm('B-b')}</b> 🤝 супраць 🤝 <b class="t2">${nm('A-b')} і ${nm('B-w')}</b></div>`;
  $('#app').innerHTML = `<div class="wrap"><h1>Шведскія шахматы <button class="sec" id="ren" title="Змяніць імя">${esc(myName)} ✎</button></h1>
  ${pushBtn()}<h2>Мае гульні</h2><div class="list">${gl(my, 'мая')}</div>
  <h2>Новая гульня</h2>${sw}${sels}<button id="mk" ${L.online.length < need ? 'disabled' : ''}>Стварыць і пачаць</button>${L.online.length < need ? `<div class="tag">Патрэбна ${need} чалавекі</div>` : ''}
  <h2>Людзі (${L.online.length})</h2><div class="list">${L.online.map(p => `<div><span class="dot ${p.on ? 'on' : ''}"></span>${p.bot ? "🤖 " : ""}${esc(p.name.replace("🤖 ", ""))}${p.on ? '' : ` <span class="tag">быў ${p.ago} хв таму</span>`}</div>`).join('')}</div>
  <h2>Іншыя гульні (глядзець)</h2><div class="list">${gl(other, 'глядач')}</div></div>`;
  document.querySelectorAll('[data-g]').forEach(b => (b.onclick = () => openGame(b.dataset.g)));
  document.querySelectorAll('select[data-s]').forEach(el => (el.onchange = () => { pick[el.dataset.s] = el.value; renderLobby(); }));
  document.querySelectorAll('[data-m]').forEach(b => (b.onclick = () => { mode = b.dataset.m; renderLobby(); }));
  const bell = $('#bell'); if (bell) bell.onclick = async () => { if (await Notification.requestPermission() === 'granted') { await subscribePush(); renderLobby(); } };
  $('#mk').onclick = () => send({ t: 'create', mode, seats: pick });
  $('#ren').onclick = () => { const v = (prompt('Новае імя', myName) || '').trim().slice(0, 20); if (!v || v === myName) return; myName = v; setck('bh_name', encodeURIComponent(v)); send({ t: 'rename', name: v }); render(); };
}

function bottomColor(b) {
  if (!S.me) return b === 0 ? 'w' : 'b';
  return S.me[0] === 'AB'[b] ? S.me[2] : opp(S.me[2]);
}
const myTurn = b => S.started && !S.over && S.me && S.me[0] === 'AB'[b] && S.boards[b].turn === S.me[2];

const team = seat => (seat === 'A-w' || seat === 'B-b' ? 1 : 2); // team 1 = blue, team 2 = orange
function row(b, c, small) {
  const seat = `${'AB'[b]}-${c}`, own = S.me === seat && !S.over;
  const turn = S.started && !S.over && S.boards[b].turn === c;
  const tray = 'QRBNP'.split('').filter(t => S.reserve[seat][t] > 0).map(t => `<span class="tp ${own && myTurn(b) ? 'mine' : ''}" data-b="${b}" data-t="${t}"><span class="pc ${c}">${glyph(t)}</span><sub>${S.reserve[seat][t]}</sub></span>`).join('');
  if (duel()) { const tk = S.taken[opp(c)].map(t => `<span class="pc ${opp(c)} cap">${glyph(t)}</span>`).join(''); return `<div class="row t${team(seat)} ${turn ? 'turn' : ''}"><span class="dot ${S.online[seat] ? 'on' : ''}"></span><span class="nm">${esc(S.seats[seat] || '')}${S.me === seat ? ' (ты)' : ''}</span><span class="tray taken">${tk}</span></div>`; }
  return `<div class="row t${team(seat)} ${turn ? 'turn' : ''}"><span class="dot ${S.online[seat] ? 'on' : ''}"></span><span class="nm">${esc(S.seats[seat] || '')}${S.me === seat ? ' (ты)' : ''}</span><span class="tray">${tray}</span></div>`;
}
function boardHtml(b) {
  const bc = bottomColor(b), bd = S.boards[b], cells = [];
  for (let i = 0; i < 64; i++) {
    const r = bc === 'w' ? 7 - (i >> 3) : i >> 3, f = bc === 'w' ? i & 7 : 7 - (i & 7), s = r * 8 + f, p = bd.sq[s];
    const cl = ['sq', (r + f) % 2 ? 'l' : 'd', S.last[b] && S.last[b].includes(s) ? 'last' : '', bd.check === s ? 'chk' : ''].join(' ');
    cells.push(`<div class="${cl}" data-b="${b}" data-s="${s}">${p ? `<span class="pc ${p[0]}${bd.pend === s ? ' pend' : ''}">${glyph(p[1])}</span>` : ''}</div>`);
  }
  return `<div class="board" data-b="${b}">${cells.join('')}</div>`;
}
function panel(b, cls, label) {
  const bc = bottomColor(b), mine = cls === 'main', go = mine && myTurn(b);
  const ul = mine && S.me && S.undo && S.undo[b] && S.undo[b].s === S.me && !outbox.length ? Math.ceil((undoUntil[b] - Date.now()) / 1000) : 0;
  const un = ul > 0 ? `<button class="sec" id="undo" data-b="${b}">↶ Адмяніць ход (${ul})</button>` : '';
  return `<div class="panel ${cls}${mine ? ' own' : ''}${go ? ' go' : ''}"><div class="lbl">${label}${go ? ' · <b>Твой ход</b>' : ''}</div>${row(b, opp(bc), cls === 'small')}${boardHtml(b)}${row(b, bc, cls === 'small')}${un}</div>`;
}
function overText() {
  const o = S.over; if (!o) return '';
  if (o.winner == null) return 'Нічыя (пат)';
  if (duel()) return `Мат. Перамог: ${esc(S.seats[DUEL[o.winner]])}`;
  const names = TEAMS[o.winner].map(s => S.seats[s]).join(' + ');
  return `Мат на дошцы ${'АБ'[o.board]}. Перамагла каманда: ${esc(names)}`;
}
function bar() {
  const mg = L.games.filter(g => mine(g) && g.gid !== gid);
  return `<div class="bar"><button class="sec" id="back">← Гульні</button>${mg.length ? `<select id="sw"><option>Іншая гульня…</option>${mg.map(g => `<option value="${g.gid}">${gameTitle(g).replace(/<[^>]*>/g, '')}</option>`).join('')}</select>` : ''}${S && S.me ? (giving ? giveSel() : '<button class="sec" id="give">Перадаць месца</button>') + '<button class="sec" id="del">Выдаліць гульню</button>' : ''}<span class="st">${S ? (S.me ? seatLabel(S.me) : 'глядач') : ''}</span></div>`;
}
let giving = false;
function giveSel() { // people from the lobby list + bots, except those already seated here
  const taken = Object.values(L.games.find(g => g.gid === gid)?.seats || {}).map(p => p.id);
  return `<select id="gv"><option value="">Каму перадаць?</option>${L.online.filter(p => !taken.includes(p.id)).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>`;
}
function renderBar() { const el = $('#bar'); if (el) { el.innerHTML = bar(); wireBar(); } }
function wireBar() { $('#back').onclick = lobbyBack; const dl = $('#del'); if (dl) dl.onclick = () => confirm('Выдаліць гульню для ўсіх?') && send({ t: 'delete', gid }); const gb = $('#give'); if (gb) gb.onclick = () => { giving = true; renderBar(); }; const gv = $('#gv'); if (gv) gv.onchange = () => { giving = false; if (gv.value) send({ t: 'give', gid, to: gv.value }); renderBar(); }; const sw = $('#sw'); if (sw) sw.onchange = () => sw.value.length > 5 && openGame(sw.value); }
function renderGame() {
  if (!S) { $('#app').innerHTML = `<div id="bar">${bar()}</div><div class="wrap">Загрузка…</div>`; return wireBar(); }
  const mb = S.me ? 'AB'.indexOf(S.me[0]) : 0, d = duel();
  const order = d ? [0] : S.me ? [mb, 1 - mb] : [0, 1];
  const cls = d ? ['main'] : S.me ? ['main', 'small'] : ['half', 'half'];
  const pn = S.me ? esc(S.seats[`${'AB'[1 - mb]}-${opp(S.me[2])}`] || '') : '';
  const labels = d ? ['Адзін на адзін'] : S.me ? ['Твая дошка', `Дошка партнёра: ${pn}`] : ['Дошка А', 'Дошка Б'];
  const over = S.over ? `<div class="over">${overText()}${S.me ? ' <button id="again">Яшчэ раз</button>' : ''}</div>` : '';
  $('#app').innerHTML = `<div id="bar">${bar()}</div>${over}<div id="boards">${order.map((b, i) => panel(b, cls[i], labels[i])).join('')}</div>`;
  anim(); wireBar(); const ud = $('#undo'); if (ud) ud.onclick = () => send({ t: 'undo' }); const ag = $('#again'); if (ag) ag.onclick = () => send({ t: 'again' });
}

// ---- interaction: tap-tap or drag ----
function targets() {
  if (!sel) return [];
  const bd = S.boards[sel.b];
  return sel.drop ? bd.drops[sel.drop] || [] : bd.legal.filter(m => m[0] === sel.from).map(m => m[1]);
}
function paint() {
  document.querySelectorAll('.sq.sel,.sq.tgt,.tp.sel,.pc.drag').forEach(e => e.classList.remove('sel', 'tgt', 'drag'));
  if (!sel) return;
  const cell = s => document.querySelector(`.sq[data-b="${sel.b}"][data-s="${s}"]`);
  if (sel.from != null) { cell(sel.from).classList.add('sel'); }
  else document.querySelector(`.tp[data-b="${sel.b}"][data-t="${sel.drop}"]`)?.classList.add('sel');
  targets().forEach(s => cell(s)?.classList.add('tgt'));
}
function act(s) {
  const { b } = sel;
  if (sel.drop) sendMove({ t: 'drop', board: b, piece: sel.drop, to: s });
  else {
    const p = S.boards[b].sq[sel.from], from = sel.from;
    if (p[1] === 'P' && (s >> 3 === 0 || s >> 3 === 7)) {
      const c = p[0], d = document.createElement('div'); d.id = 'promo';
      d.innerHTML = 'QRBN'.split('').map(t => `<button data-t="${t}">${glyph(t)}</button>`).join('');
      d.onclick = e => { const t = e.target.closest('button')?.dataset.t; d.remove(); if (t) sendMove({ t: 'move', board: b, from, to: s, promo: t }); };
      document.body.append(d);
    } else sendMove({ t: 'move', board: b, from, to: s });
  }
  dbg('act-reset'); sel = null; paint();
}
const startDrag = (e, html) => { drag = { x: e.clientX, y: e.clientY, html, moved: false, ghost: null }; };
document.addEventListener('pointerdown', e => {
  if (!S || e.target.closest('button,select')) return;
  const tp = e.target.closest('.tp.mine'), cell = e.target.closest('.sq');
  if (tp) { sel = { b: +tp.dataset.b, drop: tp.dataset.t }; startDrag(e, tp.querySelector('.pc').outerHTML); return paint(); }
  if (!cell) return;
  const b = +cell.dataset.b, s = +cell.dataset.s, p = S.boards[b].sq[s];
  if (sel && sel.b === b && targets().includes(s)) return act(s);
  if (p && myTurn(b) && p[0] === S.me[2]) { sel = { b, from: s }; dbg('select', { s }); startDrag(e, cell.innerHTML); paint(); cell.querySelector('.pc').classList.add('drag'); } else { dbg('down-reset', { s, p, my: myTurn(b) }); sel = null; paint(); if (p && S.me && p[0] === S.me[2] && S.started && !S.over) toast('Зараз ход суперніка'); }
});
document.addEventListener('pointermove', e => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 16) {
    drag.moved = true; const g = document.createElement('div'); g.id = 'ghost'; g.innerHTML = drag.html; document.body.append(g); drag.ghost = g;
  }
  if (drag.ghost) { drag.ghost.style.left = e.clientX + 'px'; drag.ghost.style.top = e.clientY + 'px'; }
});
document.addEventListener('pointerup', e => {
  if (!drag) return;
  const d = drag; drag = null; d.ghost?.remove();
  if (!d.moved || !sel) return;
  const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest('.sq');
  if (cell && +cell.dataset.b === sel.b && targets().includes(+cell.dataset.s)) { noSlide = true; act(+cell.dataset.s); noSlide = false; }
  else if (!(cell && +cell.dataset.b === sel.b && +cell.dataset.s === sel.from)) { dbg('up-reset', { cs: cell?.dataset.s }); sel = null; paint(); } // released back on its own square (finger jitter): keep the selection
});

render(); connect();
