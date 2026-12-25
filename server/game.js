import { newBoard, apply, applyDrop, legalMoves, canDrop, dropSquares, inCheck, findKing, opp } from './chess.js';

export const SEATS = ['A-w', 'A-b', 'B-w', 'B-b'];
const team = s => (s === 'A-w' || s === 'B-b' ? 0 : 1);
const partner = s => `${s[0] === 'A' ? 'B' : 'A'}-${opp(s[2])}`;
const emptyRes = () => ({ P: 0, N: 0, B: 0, R: 0, Q: 0 });

export class Game {
  constructor({ minutes = 3, inc = 0, now = Date.now } = {}) {
    this.cfg = { minutes, inc }; this.now = now; this.seats = {};
    this.reset();
  }
  reset() {
    this.boards = [newBoard(), newBoard()];
    this.reserve = Object.fromEntries(SEATS.map(s => [s, emptyRes()]));
    const ms = this.cfg.minutes * 60000;
    this.clock = [{ w: ms, b: ms, since: 0 }, { w: ms, b: ms, since: 0 }];
    this.last = [null, null]; this.started = false; this.over = null;
  }
  dump() { // clocks stored as remaining time; downtime is not charged on restore
    const clock = [0, 1].map(i => ({ w: this.remaining(i, 'w'), b: this.remaining(i, 'b') }));
    return { cfg: this.cfg, seats: this.seats, boards: this.boards, reserve: this.reserve, clock, last: this.last, started: this.started, over: this.over };
  }
  load(d, t = this.now()) {
    Object.assign(this, d); this.clock = d.clock.map(k => ({ ...k, since: t }));
    return this;
  }
  seatOf(id) { return SEATS.find(s => this.seats[s]?.id === id) || null; }
  assign(map) { // map: seat -> {id,name}; game starts at once
    for (const s of SEATS) this.seats[s] = map[s];
    this.started = true; const t = this.now();
    for (const c of this.clock) c.since = t;
  }
  remaining(i, c, t = this.now()) {
    const k = this.clock[i];
    return k[c] - (this.started && !this.over && this.boards[i].turn === c ? t - k.since : 0);
  }
  mover(id, board) {
    if (!this.started || this.over) return null;
    const s = this.seatOf(id);
    return s && s[0] === 'AB'[board] && this.boards[board].turn === s[2] ? s : null;
  }
  endClock(i, c) {
    const t = this.now(), k = this.clock[i];
    k[c] -= t - k.since; k.since = t;
    if (k[c] <= 0) { k[c] = 0; return false; }
    k[c] += this.cfg.inc * 1000; return true;
  }
  afterMove(i) {
    const b = this.boards[i], seat = `${'AB'[i]}-${b.turn}`;
    const can = Object.entries(this.reserve[seat]).some(([t, n]) => n > 0 && dropSquares(b, t).length);
    if (!can && inCheck(b, b.turn) && !legalMoves(b).length) this.finish(seat, 'mate', i);
  }
  finish(loserSeat, reason, board) {
    this.over = { winner: 1 - team(loserSeat), reason, board };
    for (let i = 0; i < 2; i++) for (const c of 'wb') this.clock[i][c] = this.remaining(i, c);
  }
  move(id, { board, from, to, promo }) {
    const s = this.mover(id, board); if (!s) return 'not your turn';
    const b = this.boards[board];
    const m = legalMoves(b).find(x => x.from === from && x.to === to && (x.promo || null) === (promo || null));
    if (!m) return 'illegal';
    if (!this.endClock(board, b.turn)) { this.finish(s, 'flag', board); return null; }
    const r = apply(b, m); this.boards[board] = r.b; this.last[board] = [from, to];
    if (r.cap) this.reserve[partner(s)][r.cap.t]++;
    this.afterMove(board); return null;
  }
  drop(id, { board, piece, to }) {
    const s = this.mover(id, board); if (!s) return 'not your turn';
    const b = this.boards[board];
    if (!(this.reserve[s][piece] > 0) || !canDrop(b, piece, to)) return 'illegal';
    if (!this.endClock(board, b.turn)) { this.finish(s, 'flag', board); return null; }
    this.reserve[s][piece]--; this.boards[board] = applyDrop(b, piece, to); this.last[board] = [to, to];
    this.afterMove(board); return null;
  }
  tick() {
    if (!this.started || this.over) return false;
    for (let i = 0; i < 2; i++) { const c = this.boards[i].turn; if (this.remaining(i, c) <= 0) { this.finish(`${'AB'[i]}-${c}`, 'flag', i); return true; } }
    return false;
  }
  view() { // shared state, same for everyone
    const live = this.started && !this.over;
    return {
      cfg: this.cfg, started: this.started, over: this.over,
      seats: Object.fromEntries(SEATS.filter(s => this.seats[s]).map(s => [s, this.seats[s].name])),
      reserve: this.reserve, last: this.last,
      boards: this.boards.map((b, i) => ({
        sq: b.sq.map(p => (p ? p.c + p.t : '')), turn: b.turn,
        check: inCheck(b, b.turn) ? findKing(b, b.turn) : -1,
        legal: live ? legalMoves(b).filter(m => !m.promo || m.promo === 'Q').map(m => [m.from, m.to]) : [],
        drops: live ? Object.fromEntries(Object.entries(this.reserve[`${'AB'[i]}-${b.turn}`]).filter(([, n]) => n > 0).map(([t]) => [t, dropSquares(b, t)])) : {},
      })),
      clocks: [0, 1].map(i => ({ w: this.remaining(i, 'w'), b: this.remaining(i, 'b') })),
    };
  }
}
