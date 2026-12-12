#!/usr/bin/env node
// Chess engine (negamax + alpha-beta + quiescence, iterative deepening) with a UCI front end.

const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
const VAL = [0, 100, 320, 330, 500, 900, 20000];
const INF = 1e9, MATE = 100000;
const PST = [null,
 [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
 [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30, -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
 [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10, -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
 [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
 [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
 [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20]
];
const KEND = [-50,-40,-30,-20,-20,-30,-40,-50, -30,-20,-10,0,0,-10,-20,-30, -30,-10,20,30,30,20,-10,-30, -30,-10,30,40,40,30,-10,-30, -30,-10,30,40,40,30,-10,-30, -30,-10,20,30,30,20,-10,-30, -30,-30,0,0,0,0,-30,-30, -50,-30,-30,-30,-30,-30,-30,-50];

// Precomputed geometry: knight/king targets and the 8 slider rays from each square.
const DIRS = [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]]; // 0-3 rook, 4-7 bishop
const KN = [], KG = [], RAY = [];
for (let sq = 0; sq < 64; sq++) {
  const r = sq >> 3, c = sq & 7;
  KN.push([[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]].map(([a,b]) => [r+a, c+b]).filter(([a,b]) => a>=0&&a<8&&b>=0&&b<8).map(([a,b]) => a*8+b));
  KG.push(DIRS.map(([a,b]) => [r+a, c+b]).filter(([a,b]) => a>=0&&a<8&&b>=0&&b<8).map(([a,b]) => a*8+b));
  RAY.push(DIRS.map(([a,b]) => { const out = []; let y = r+a, x = c+b; while (y>=0&&y<8&&x>=0&&x<8) { out.push(y*8+x); y += a; x += b; } return out; }));
}
const CRM = new Array(64).fill(15);
CRM[60] = 12; CRM[63] = 14; CRM[56] = 13; CRM[4] = 3; CRM[7] = 11; CRM[0] = 7;
// cr bits: 1 = white O-O, 2 = white O-O-O, 4 = black O-O, 8 = black O-O-O

function fromFEN(fen) {
  const p = fen.split(' ');
  const s = { b: new Array(64).fill(0), turn: 1, cr: 0, ep: -1, half: 0, wk: -1, bk: -1 };
  let i = 0;
  for (const ch of p[0]) {
    if (ch === '/') continue;
    if (ch >= '1' && ch <= '8') { i += +ch; continue; }
    const low = ch === ch.toLowerCase(), t = 'pnbrqk'.indexOf(ch.toLowerCase()) + 1;
    s.b[i] = low ? -t : t;
    if (t === K) { if (low) s.bk = i; else s.wk = i; }
    i++;
  }
  s.turn = p[1] === 'b' ? -1 : 1;
  const cs = p[2] || '-';
  if (cs.includes('K')) s.cr |= 1; if (cs.includes('Q')) s.cr |= 2;
  if (cs.includes('k')) s.cr |= 4; if (cs.includes('q')) s.cr |= 8;
  if (p[3] && p[3] !== '-') s.ep = (8 - +p[3][1]) * 8 + 'abcdefgh'.indexOf(p[3][0]);
  s.half = +p[4] || 0;
  return s;
}
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function isAtt(s, sq, by) {
  const b = s.b, r = sq >> 3, c = sq & 7;
  const pr = r + by;
  if (pr >= 0 && pr < 8) {
    if (c > 0 && b[pr*8 + c - 1] === P * by) return true;
    if (c < 7 && b[pr*8 + c + 1] === P * by) return true;
  }
  const kn = KN[sq]; for (let i = 0; i < kn.length; i++) if (b[kn[i]] === N * by) return true;
  const kg = KG[sq]; for (let i = 0; i < kg.length; i++) if (b[kg[i]] === K * by) return true;
  const rays = RAY[sq];
  for (let d = 0; d < 8; d++) {
    const ray = rays[d];
    for (let i = 0; i < ray.length; i++) {
      const x = b[ray[i]]; if (x === 0) continue;
      if (x * by > 0) { const a = x * by; if (a === Q || (d < 4 && a === R) || (d >= 4 && a === B)) return true; }
      break;
    }
  }
  return false;
}
const inCheck = (s, t) => isAtt(s, t === 1 ? s.wk : s.bk, -t);

// Pseudo-legal moves. m = {f: from, t: to, p: promo piece type, e: 0 normal | 1 en passant | 2 O-O | 3 O-O-O | 4 double push}
function gen(s, caps) {
  const mv = [], b = s.b, t = s.turn;
  const add = (f, to, p, e) => mv.push({ f, t: to, p, e });
  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq] * t; if (p <= 0) continue;
    if (p === P) {
      const r = sq >> 3, c = sq & 7, fr = r - t, promoRow = t === 1 ? 0 : 7, startRow = t === 1 ? 6 : 1;
      if (fr < 0 || fr > 7) continue;
      const one = fr * 8 + c;
      if (b[one] === 0) {
        if (fr === promoRow) { if (caps) add(sq, one, Q, 0); else for (const pp of [Q, R, B, N]) add(sq, one, pp, 0); }
        else if (!caps) {
          add(sq, one, 0, 0);
          const two = (r - 2*t) * 8 + c;
          if (r === startRow && b[two] === 0) add(sq, two, 0, 4);
        }
      }
      for (const dc of [-1, 1]) {
        const cc = c + dc; if (cc < 0 || cc > 7) continue;
        const to = fr * 8 + cc;
        if (b[to] * t < 0) {
          if (fr === promoRow) { if (caps) add(sq, to, Q, 0); else for (const pp of [Q, R, B, N]) add(sq, to, pp, 0); }
          else add(sq, to, 0, 0);
        } else if (to === s.ep) add(sq, to, 0, 1);
      }
    } else if (p === N || p === K) {
      const list = p === N ? KN[sq] : KG[sq];
      for (let i = 0; i < list.length; i++) {
        const to = list[i], x = b[to] * t;
        if (x < 0 || (x === 0 && !caps)) add(sq, to, 0, 0);
      }
    } else {
      const from = p === B ? 4 : 0, upto = p === R ? 4 : 8, rays = RAY[sq];
      for (let d = from; d < upto; d++) {
        const ray = rays[d];
        for (let i = 0; i < ray.length; i++) {
          const to = ray[i], x = b[to] * t;
          if (x > 0) break;
          if (x === 0) { if (!caps) add(sq, to, 0, 0); }
          else { add(sq, to, 0, 0); break; }
        }
      }
    }
  }
  if (!caps) {
    if (t === 1 && s.wk === 60) {
      if ((s.cr & 1) && !b[61] && !b[62] && b[63] === R && !isAtt(s, 60, -1) && !isAtt(s, 61, -1)) add(60, 62, 0, 2);
      if ((s.cr & 2) && !b[59] && !b[58] && !b[57] && b[56] === R && !isAtt(s, 60, -1) && !isAtt(s, 59, -1)) add(60, 58, 0, 3);
    } else if (t === -1 && s.bk === 4) {
      if ((s.cr & 4) && !b[5] && !b[6] && b[7] === -R && !isAtt(s, 4, 1) && !isAtt(s, 5, 1)) add(4, 6, 0, 2);
      if ((s.cr & 8) && !b[3] && !b[2] && !b[1] && b[0] === -R && !isAtt(s, 4, 1) && !isAtt(s, 3, 1)) add(4, 2, 0, 3);
    }
  }
  return mv;
}

function make(s, m) {
  const b = s.b, t = s.turn, pc = b[m.f];
  const u = { m, pc, cap: b[m.t], cr: s.cr, ep: s.ep, half: s.half, wk: s.wk, bk: s.bk };
  b[m.t] = m.p ? m.p * t : pc; b[m.f] = 0;
  if (m.e === 1) { const cs = m.t + (t === 1 ? 8 : -8); u.cap = b[cs]; b[cs] = 0; }
  else if (m.e === 2) { b[m.t - 1] = b[m.t + 1]; b[m.t + 1] = 0; }
  else if (m.e === 3) { b[m.t + 1] = b[m.t - 2]; b[m.t - 2] = 0; }
  if (pc === K * t) { if (t === 1) s.wk = m.t; else s.bk = m.t; }
  s.cr &= CRM[m.f] & CRM[m.t];
  s.ep = m.e === 4 ? (m.f + m.t) >> 1 : -1;
  s.half = (pc === P * t || u.cap) ? 0 : s.half + 1;
  s.turn = -t;
  return u;
}
function unmake(s, u) {
  const m = u.m, b = s.b;
  s.turn = -s.turn; const t = s.turn;
  b[m.f] = u.pc;
  if (m.e === 1) { b[m.t] = 0; b[m.t + (t === 1 ? 8 : -8)] = u.cap; } else b[m.t] = u.cap;
  if (m.e === 2) { b[m.t + 1] = b[m.t - 1]; b[m.t - 1] = 0; }
  else if (m.e === 3) { b[m.t - 2] = b[m.t + 1]; b[m.t + 1] = 0; }
  s.cr = u.cr; s.ep = u.ep; s.half = u.half; s.wk = u.wk; s.bk = u.bk;
}
function legalMoves(s) {
  const out = [], t = s.turn;
  for (const m of gen(s, false)) {
    const u = make(s, m);
    if (!inCheck(s, t)) out.push(m);
    unmake(s, u);
  }
  return out;
}
function perft(s, d) {
  if (d === 0) return 1;
  let n = 0; const t = s.turn;
  for (const m of gen(s, false)) {
    const u = make(s, m);
    if (!inCheck(s, t)) n += perft(s, d - 1);
    unmake(s, u);
  }
  return n;
}

function evaluate(s) { // centipawns, side to move's perspective
  const b = s.b; let score = 0, nonPawn = 0;
  for (let sq = 0; sq < 64; sq++) {
    const x = b[sq]; if (!x) continue;
    const a = x > 0 ? x : -x;
    if (a === K) continue;
    if (a !== P) nonPawn += VAL[a];
    if (x > 0) score += VAL[a] + PST[a][sq]; else score -= VAL[a] + PST[a][sq ^ 56];
  }
  const end = nonPawn <= 2600;
  score += end ? KEND[s.wk] - KEND[s.bk ^ 56] : PST[K][s.wk] - PST[K][s.bk ^ 56];
  return s.turn === 1 ? score : -score;
}

let nodes = 0, stop = false, deadline = 0;
function orderMoves(s, mv, first) {
  const b = s.b;
  for (const m of mv) {
    const cap = Math.abs(b[m.t]), pc = Math.abs(b[m.f]);
    let sc = 0;
    if (cap) sc = 10 * VAL[cap] - pc; else if (m.e === 1) sc = 1000 - 1;
    if (m.p) sc += VAL[m.p];
    if (first && m.f === first.f && m.t === first.t && m.p === first.p) sc += 1e7;
    m.o = sc;
  }
  mv.sort((x, y) => y.o - x.o);
}
function qsearch(s, alpha, beta) {
  if ((++nodes & 2047) === 0 && Date.now() > deadline) stop = true;
  const stand = evaluate(s);
  if (stand >= beta) return beta;
  if (stand > alpha) alpha = stand;
  const mv = gen(s, true); orderMoves(s, mv); const t = s.turn;
  for (const m of mv) {
    const u = make(s, m);
    if (inCheck(s, t)) { unmake(s, u); continue; }
    const sc = -qsearch(s, -beta, -alpha);
    unmake(s, u);
    if (stop) return 0;
    if (sc >= beta) return beta;
    if (sc > alpha) alpha = sc;
  }
  return alpha;
}
function search(s, depth, alpha, beta, ply) {
  if ((++nodes & 2047) === 0 && Date.now() > deadline) stop = true;
  if (s.half >= 100) return 0;
  const t = s.turn, chk = inCheck(s, t);
  if (chk && ply < 12) depth++;
  if (depth <= 0) return qsearch(s, alpha, beta);
  const mv = gen(s, false); orderMoves(s, mv);
  let legal = 0;
  for (const m of mv) {
    const u = make(s, m);
    if (inCheck(s, t)) { unmake(s, u); continue; }
    legal++;
    const sc = -search(s, depth - 1, -beta, -alpha, ply + 1);
    unmake(s, u);
    if (stop) return 0;
    if (sc >= beta) return beta;
    if (sc > alpha) alpha = sc;
  }
  if (!legal) return chk ? -MATE + ply : 0;
  return alpha;
}

const LEVELS = { 1: { d: 1, ms: 400, jit: 70 }, 2: { d: 2, ms: 800, jit: 20 }, 3: { d: 5, ms: 2000, jit: 0 }, 4: { d: 9, ms: 4000, jit: 0 } };
function findBest(s, lv) {
  const L = LEVELS[lv] || LEVELS[3];
  nodes = 0; stop = false; deadline = Date.now() + L.ms;
  const moves = legalMoves(s);
  if (!moves.length) return null;
  let best = moves[0], bestScore = 0, reached = 0;
  orderMoves(s, moves);
  for (let d = 1; d <= L.d; d++) {
    let alpha = -INF, cur = null, curAdj = -INF, curScore = 0;
    for (const m of moves) {
      const u = make(s, m);
      const sc = -search(s, d - 1, L.jit ? -INF : -INF, L.jit ? INF : -alpha, 1);
      unmake(s, u);
      if (stop) break;
      const adj = sc + (L.jit ? Math.random() * L.jit : 0);
      if (adj > curAdj) { curAdj = adj; cur = m; curScore = sc; }
      if (!L.jit && sc > alpha) alpha = sc;
    }
    if (stop && d > 1) break;
    if (cur) { best = cur; bestScore = curScore; reached = d; orderMoves(s, moves, cur); }
    if (stop || Math.abs(bestScore) > MATE - 100) break;
  }
  return { m: { f: best.f, t: best.t, p: best.p, e: best.e }, score: bestScore, depth: reached, nodes };
}

// ---------------------------------------------------------------------------
// UCI wrapper: lets any UCI front end (python-chess, Arena, cutechess-cli...)
// drive this engine.  Run with:  node bot_engine.js
// ---------------------------------------------------------------------------
const FILES_ = 'abcdefgh';
const sqStr = sq => FILES_[sq & 7] + (8 - (sq >> 3));
const uciOf = m => sqStr(m.f) + sqStr(m.t) + (m.p ? 'xxnbrq'[m.p] : '');
let pos = fromFEN(START_FEN);

function setPosition(tokens) {
  let i = 1;
  if (tokens[i] === 'startpos') { pos = fromFEN(START_FEN); i++; }
  else if (tokens[i] === 'fen') {
    const fen = []; i++;
    while (i < tokens.length && tokens[i] !== 'moves') fen.push(tokens[i++]);
    pos = fromFEN(fen.join(' '));
  }
  if (tokens[i] === 'moves') {
    for (i++; i < tokens.length; i++) {
      const m = legalMoves(pos).find(x => uciOf(x) === tokens[i]);
      if (!m) { console.log('info string illegal move ' + tokens[i]); break; }
      make(pos, m);
    }
  }
}

function go(tokens) {
  const v = {};
  for (let i = 1; i < tokens.length; i++) if (/^(movetime|depth|wtime|btime|winc|binc)$/.test(tokens[i])) v[tokens[i]] = +tokens[++i];
  let ms = 1000, depth = 64;
  if (v.depth) { depth = v.depth; ms = 1e9; }
  if (v.movetime) ms = v.movetime;
  else if (v.wtime !== undefined || v.btime !== undefined) {
    const mine = pos.turn === 1 ? v.wtime : v.btime, inc = (pos.turn === 1 ? v.winc : v.binc) || 0;
    ms = Math.max(50, (mine || 30000) / 30 + inc / 2);
  }
  LEVELS[99] = { d: depth, ms, jit: 0 };
  const t0 = Date.now();
  const r = findBest(pos, 99);
  if (!r) { console.log('bestmove 0000'); return; }
  const a = Math.abs(r.score);
  const score = a > 99000 ? 'mate ' + (r.score > 0 ? 1 : -1) * Math.ceil((MATE - a) / 2) : 'cp ' + Math.round(r.score);
  console.log('info depth ' + r.depth + ' score ' + score + ' nodes ' + r.nodes + ' time ' + (Date.now() - t0) + ' pv ' + uciOf(r.m));
  console.log('bestmove ' + uciOf(r.m));
}

require('readline').createInterface({ input: process.stdin }).on('line', line => {
  const t = line.trim().split(/\s+/);
  switch (t[0]) {
    case 'uci': console.log('id name ClaudeJSBot\nid author Claude\nuciok'); break;
    case 'isready': console.log('readyok'); break;
    case 'ucinewgame': pos = fromFEN(START_FEN); break;
    case 'position': setPosition(t); break;
    case 'go': go(t); break;
    case 'quit': process.exit(0);
  }
});
