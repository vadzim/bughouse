const rk = s => s >> 3, fl = s => s & 7;
const on = (r, f) => r >= 0 && r < 8 && f >= 0 && f < 8;
export const opp = c => (c === 'w' ? 'b' : 'w');
const KN = [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]];
const KG = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
const DIAG = [[1,1],[1,-1],[-1,1],[-1,-1]], ORTH = [[1,0],[-1,0],[0,1],[0,-1]];

export function newBoard() {
  const sq = Array(64).fill(null), back = 'RNBQKBNR';
  for (let f = 0; f < 8; f++) {
    sq[f] = { c: 'w', t: back[f] }; sq[8 + f] = { c: 'w', t: 'P' };
    sq[48 + f] = { c: 'b', t: 'P' }; sq[56 + f] = { c: 'b', t: back[f] };
  }
  return { sq, turn: 'w', castle: { wK: 1, wQ: 1, bK: 1, bQ: 1 }, ep: -1 };
}

function slide(sq, s, dirs, types, by) {
  for (const [dr, df] of dirs) {
    let r = rk(s) + dr, f = fl(s) + df;
    while (on(r, f)) {
      const p = sq[r * 8 + f];
      if (p) { if (p.c === by && types.includes(p.t)) return true; break; }
      r += dr; f += df;
    }
  }
  return false;
}
export function attacked(b, s, by) {
  const r = rk(s), f = fl(s), sq = b.sq, d = by === 'w' ? 1 : -1;
  for (const df of [-1, 1]) if (on(r - d, f + df)) { const p = sq[(r - d) * 8 + f + df]; if (p && p.c === by && p.t === 'P') return true; }
  for (const [dr, df] of KN) if (on(r + dr, f + df)) { const p = sq[(r + dr) * 8 + f + df]; if (p && p.c === by && p.t === 'N') return true; }
  for (const [dr, df] of KG) if (on(r + dr, f + df)) { const p = sq[(r + dr) * 8 + f + df]; if (p && p.c === by && p.t === 'K') return true; }
  return slide(sq, s, DIAG, 'BQ', by) || slide(sq, s, ORTH, 'RQ', by);
}
export const findKing = (b, c) => b.sq.findIndex(p => p && p.c === c && p.t === 'K');
export const inCheck = (b, c) => { const k = findKing(b, c); return k >= 0 && attacked(b, k, opp(c)); };

function pseudo(b) {
  const c = b.turn, o = opp(c), out = [], sq = b.sq;
  for (let s = 0; s < 64; s++) {
    const p = sq[s]; if (!p || p.c !== c) continue;
    const r = rk(s), f = fl(s);
    if (p.t === 'P') {
      const d = c === 'w' ? 1 : -1, last = c === 'w' ? 7 : 0, start = c === 'w' ? 1 : 6;
      const push = to => { if (rk(to) === last) for (const q of 'QRBN') out.push({ from: s, to, promo: q }); else out.push({ from: s, to }); };
      if (!sq[s + d * 8]) { push(s + d * 8); if (r === start && !sq[s + 16 * d]) out.push({ from: s, to: s + 16 * d }); }
      for (const df of [-1, 1]) if (on(r + d, f + df)) {
        const t = s + d * 8 + df;
        if (sq[t] && sq[t].c !== c) push(t); else if (!sq[t] && t === b.ep) out.push({ from: s, to: t, ep: true });
      }
    } else if (p.t === 'N' || p.t === 'K') {
      for (const [dr, df] of p.t === 'N' ? KN : KG) if (on(r + dr, f + df)) {
        const t = (r + dr) * 8 + f + df;
        if (!sq[t] || sq[t].c !== c) out.push({ from: s, to: t });
      }
      if (p.t === 'K') {
        const base = c === 'w' ? 0 : 56;
        if (s === base + 4 && !attacked(b, s, o)) {
          const R = i => sq[base + i] && sq[base + i].t === 'R' && sq[base + i].c === c;
          if (b.castle[c + 'K'] && R(7) && !sq[base + 5] && !sq[base + 6] && !attacked(b, base + 5, o) && !attacked(b, base + 6, o))
            out.push({ from: s, to: base + 6, castle: 'K' });
          if (b.castle[c + 'Q'] && R(0) && !sq[base + 1] && !sq[base + 2] && !sq[base + 3] && !attacked(b, base + 3, o) && !attacked(b, base + 2, o))
            out.push({ from: s, to: base + 2, castle: 'Q' });
        }
      }
    } else {
      const dirs = p.t === 'B' ? DIAG : p.t === 'R' ? ORTH : DIAG.concat(ORTH);
      for (const [dr, df] of dirs) {
        let rr = r + dr, ff = f + df;
        while (on(rr, ff)) {
          const t = rr * 8 + ff;
          if (sq[t]) { if (sq[t].c !== c) out.push({ from: s, to: t }); break; }
          out.push({ from: s, to: t }); rr += dr; ff += df;
        }
      }
    }
  }
  return out;
}

const RIGHTS = { 4: ['wK', 'wQ'], 0: ['wQ'], 7: ['wK'], 60: ['bK', 'bQ'], 56: ['bQ'], 63: ['bK'] };

// returns { b: new board, cap: {t,c}|null } ; captured promoted pieces come back as pawns
export function apply(b, m) {
  const sq = b.sq.map(p => p && { ...p }), c = b.turn, p = sq[m.from];
  let cap = sq[m.to];
  if (m.ep) { const cs = m.to + (c === 'w' ? -8 : 8); cap = sq[cs]; sq[cs] = null; }
  sq[m.to] = p; sq[m.from] = null;
  if (m.promo) { p.t = m.promo; p.pr = true; }
  if (m.castle) {
    const base = c === 'w' ? 0 : 56, [rf, rt] = m.castle === 'K' ? [7, 5] : [0, 3];
    sq[base + rt] = sq[base + rf]; sq[base + rf] = null;
  }
  const castle = { ...b.castle };
  for (const s of [m.from, m.to]) for (const k of RIGHTS[s] || []) castle[k] = 0;
  const ep = p.t === 'P' && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : -1;
  return { b: { sq, turn: opp(c), castle, ep }, cap: cap ? { c: cap.c, t: cap.pr ? 'P' : cap.t } : null };
}

export const legalMoves = b => pseudo(b).filter(m => !inCheck(apply(b, m).b, b.turn));

export function canDrop(b, t, to) {
  if (b.sq[to] || !'PNBRQ'.includes(t)) return false;
  if (t === 'P' && (rk(to) === 0 || rk(to) === 7)) return false;
  const sq = b.sq.slice(); sq[to] = { c: b.turn, t };
  return !inCheck({ ...b, sq }, b.turn) && !inCheck({ ...b, sq }, opp(b.turn)); // house rule (owner): a drop may not give check
}
export function applyDrop(b, t, to) {
  const sq = b.sq.slice(); sq[to] = { c: b.turn, t };
  return { ...b, sq, turn: opp(b.turn), ep: -1 };
}
export const dropSquares = (b, t) => { const o = []; for (let s = 0; s < 64; s++) if (canDrop(b, t, s)) o.push(s); return o; };

export function boardFrom(map, turn = 'w') {
  const sq = Array(64).fill(null);
  for (const [k, v] of Object.entries(map)) sq['abcdefgh'.indexOf(k[0]) + 8 * (k[1] - 1)] = { c: v[0], t: v[1] };
  return { sq, turn, castle: { wK: 0, wQ: 0, bK: 0, bQ: 0 }, ep: -1 };
}
