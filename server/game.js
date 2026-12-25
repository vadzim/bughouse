const UNDO_MS = 15000; // owner: the undo button lives 15 s, with a countdown
import { newBoard, apply, applyDrop, legalMoves, canDrop, dropSquares, inCheck, findKing, opp } from './chess.js';

export const SEATS = ['A-w', 'A-b', 'B-w', 'B-b'];
export const DUEL_SEATS = ['A-w', 'A-b']; // 1-on-1: one board, plain chess
const team = s => (s === 'A-w' || s === 'B-b' ? 0 : 1);
const partner = s => `${s[0] === 'A' ? 'B' : 'A'}-${opp(s[2])}`;
const emptyRes = () => ({ P: 0, N: 0, B: 0, R: 0, Q: 0 });

export class Game {
  constructor() {
    this.seats = {}; this.mode = 'bug'; // 'bug' = bughouse 2x2, 'duel' = 1-on-1
    this.reset();
  }
  reset() {
    this.boards = [newBoard(), newBoard()];
    this.reserve = Object.fromEntries(SEATS.map(s => [s, emptyRes()]));
    this.taken = { w: [], b: [] }; this.undo = [null, null]; this.last = [null, null]; this.started = false; this.over = null;
  }
  dump() { return { seats: this.seats, mode: this.mode, taken: this.taken, boards: this.boards, reserve: this.reserve, last: this.last, undo: this.undo, started: this.started, over: this.over }; }
  load(d) { Object.assign(this, d); return this; }
  seatOf(id) { return SEATS.find(s => this.seats[s]?.id === id) || null; }
  assign(map) { // map: seat -> {id,name}; game starts at once
    for (const s of this.mode === 'duel' ? DUEL_SEATS : SEATS) this.seats[s] = map[s];
    this.started = true;
  }
  mover(id, board) {
    if (!this.started || this.over) return null;
    const s = this.seatOf(id);
    return s && s[0] === 'AB'[board] && this.boards[board].turn === s[2] ? s : null;
  }
  afterMove(i) {
    const b = this.boards[i], seat = `${'AB'[i]}-${b.turn}`;
    if (this.mode === 'duel') {
      if (!legalMoves(b).length) { if (inCheck(b, b.turn)) this.finish(seat, 'mate', i); else this.over = { winner: null, reason: 'stalemate', board: i }; }
      return;
    }
    const can = Object.entries(this.reserve[seat]).some(([t, n]) => n > 0 && dropSquares(b, t).length);
    if (!can && inCheck(b, b.turn) && !legalMoves(b).length) this.finish(seat, 'mate', i);
  }
  finish(loserSeat, reason, board) {
    this.over = { winner: 1 - team(loserSeat), reason, board };
  }
  move(id, { board, from, to, promo }) {
    const s = this.mover(id, board); if (!s) return 'not your turn';
    const b = this.boards[board];
    const m = legalMoves(b).find(x => x.from === from && x.to === to && (x.promo || null) === (promo || null));
    if (!m) return 'illegal';
    const r = apply(b, m); this.snap(board, s, b, null, r.cap); this.boards[board] = r.b; this.last[board] = [from, to];
    if (r.cap) { if (this.mode === 'duel') this.taken[r.cap.c].push(r.cap.t); else this.reserve[partner(s)][r.cap.t]++; }
    this.afterMove(board); return null;
  }
  drop(id, { board, piece, to }) {
    const s = this.mover(id, board); if (!s) return 'not your turn';
    if (this.mode === 'duel') return 'illegal';
    const b = this.boards[board];
    if (!(this.reserve[s][piece] > 0) || !canDrop(b, piece, to)) return 'illegal';
    this.snap(board, s, b, piece, null); this.reserve[s][piece]--; this.boards[board] = applyDrop(b, piece, to); this.last[board] = [to, to];
    this.afterMove(board); return null;
  }
  snap(i, seat, b, drop, cap) { this.undo[i] = { seat, b, last: this.last[i], over: this.over, drop, cap: cap && cap.t, at: Date.now() }; }
  undoMove(id) { // take back my own last move while the opponent has not replied (one level)
    const s = this.seatOf(id), i = s ? 'AB'.indexOf(s[0]) : -1, u = i < 0 ? null : this.undo[i];
    if (!u || u.seat !== s || (this.over && this.over.board !== i)) return 'Няма чаго адмяняць';
    if (Date.now() - (u.at || 0) > UNDO_MS) return 'Час на адмену скончыўся';
    const duel = this.mode === 'duel';
    if (u.cap && duel) this.taken[opp(s[2])].pop();
    else {
    if (u.cap && !(this.reserve[partner(s)][u.cap] > 0)) return 'Нельга: партнёр ужо выкарыстаў узятую фігуру';
    if (u.cap) this.reserve[partner(s)][u.cap]--;
    if (u.drop) this.reserve[s][u.drop]++;
    }
    this.boards[i] = u.b; this.last[i] = u.last; this.over = u.over; this.undo[i] = null; return null;
  }
  view() { // shared state, same for everyone
    const live = this.started && !this.over;
    return {
      started: this.started, over: this.over, mode: this.mode, taken: this.taken,
      seats: Object.fromEntries(SEATS.filter(s => this.seats[s]).map(s => [s, this.seats[s].name])),
      reserve: this.reserve, last: this.last, undo: this.undo.map(u => u && Date.now() - (u.at || 0) < UNDO_MS ? { s: u.seat, left: UNDO_MS - (Date.now() - u.at) } : null),
      boards: this.boards.slice(0, this.mode === 'duel' ? 1 : 2).map((b, i) => ({
        sq: b.sq.map(p => (p ? p.c + p.t : '')), turn: b.turn,
        check: inCheck(b, b.turn) ? findKing(b, b.turn) : -1,
        legal: live ? legalMoves(b).filter(m => !m.promo || m.promo === 'Q').map(m => [m.from, m.to]) : [],
        drops: live ? Object.fromEntries(Object.entries(this.reserve[`${'AB'[i]}-${b.turn}`]).filter(([, n]) => n > 0).map(([t]) => [t, dropSquares(b, t)])) : {},
      })),
    };
  }
}
