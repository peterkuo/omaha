/*
 * Omaha Poker Core Engine — pure deterministic JS, zero external dependencies.
 * Card IDs strictly match poker-cards.js: suit = (id / 13) | 0 (0=C,1=D,2=H,3=S), face = id % 13 (0=A..12=K).
 *
 * IRON LAW (Strict 2+3):
 *   Every Omaha hand MUST use EXACTLY 2 hole cards + EXACTLY 3 board cards.
 *   4-card Omaha river: C(4,2) * C(5,3) = 6 * 10 = 60 combinations.
 *   5-card Omaha river: C(5,2) * C(5,3) = 10 * 10 = 100 combinations.
 *
 * Supports: PLO (default), PLO Hi-Lo 8-or-Better (PLO8), No-Limit Omaha (NLO),
 *   Fixed-Limit Omaha (FLO), 5-Card PLO (PLO5), 2–6 dynamic seats, Heads-Up SB/BTN rules,
 *   exact WSOP Pot-Limit maxRaiseTo = currentBet + (pot + callAmt), Ante, Tournament blinds,
 *   WSOP incomplete raise (raiseId), multi-layer Side Pots, Uncalled Bet refund, Odd-Chip
 *   rules (Hi-Lo odd chip to High half; tie odd chips clockwise from dealer+1), Scoop tracking,
 *   strict visibleState isolation, OMAHA-RECORD v1 export/paste-import, and 10 classic puzzles.
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const SUIT_CODES = ['C', 'D', 'H', 'S'];
  const SUIT_SYMS = ['♣', '♦', '♥', '♠'];
  const FACE_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const STREETS = ['preflop', 'flop', 'turn', 'river', 'showdown'];

  const BLIND_SCHEDULE = [
    [10, 20], [15, 30], [25, 50], [50, 100], [75, 150],
    [100, 200], [150, 300], [200, 400], [300, 600], [500, 1000]
  ];

  const HAND_CAT_KEYS = [
    'handHighCard', 'handPair', 'handTwoPair', 'handTrips', 'handStraight',
    'handFlush', 'handFullHouse', 'handQuads', 'handStraightFlush', 'handRoyalFlush'
  ];

  // Precomputed combination index tables for strict 2+3 evaluation
  function buildCombos(n, k) {
    const out = [];
    const cur = [];
    function dfs(start) {
      if (cur.length === k) { out.push(cur.slice()); return; }
      for (let i = start; i <= n - (k - cur.length); i++) {
        cur.push(i); dfs(i + 1); cur.pop();
      }
    }
    dfs(0);
    return out;
  }
  const COMB2 = { 4: buildCombos(4, 2), 5: buildCombos(5, 2) };
  const COMB3 = { 3: buildCombos(3, 3), 4: buildCombos(4, 3), 5: buildCombos(5, 3) };

  const cleanZero = n => (n === 0 ? 0 : n);
  const suitOf = id => (id / 13) | 0;
  const faceOf = id => id % 13;
  const rankOf = id => {
    const f = id % 13;
    return f === 0 ? 14 : f + 1; // A=14, 2..K=2..13
  };
  const lowRankOf = id => {
    const f = id % 13;
    return f === 0 ? 1 : f + 1; // A=1, 2..K=2..13
  };
  const rankLabel = r => (r === 14 || r === 1 ? 'A' : r === 13 ? 'K' : r === 12 ? 'Q' : r === 11 ? 'J' : String(r));
  const cardCode = id => (id >= 0 && id < 52 ? SUIT_CODES[(id / 13) | 0] + FACE_LABELS[id % 13] : '??');
  const cardLabel = id => (id >= 0 && id < 52 ? SUIT_SYMS[(id / 13) | 0] + FACE_LABELS[id % 13] : '??');

  function parseCard(str) {
    if (typeof str !== 'string') return -1;
    let s = str.trim().toUpperCase().replace('♣', 'C').replace('♦', 'D').replace('♥', 'H').replace('♠', 'S');
    if (s.length < 2) return -1;
    // Normalize single-letter 'T' rank to '10' (e.g. CT -> C10, TS -> S10)
    if (s.length === 2) {
      if (s[1] === 'T' && SUIT_CODES.indexOf(s[0]) !== -1) s = s[0] + '10';
      else if (s[0] === 'T' && SUIT_CODES.indexOf(s[1]) !== -1) s = '10' + s[1];
    }
    let sc = SUIT_CODES.indexOf(s[0]);
    if (sc !== -1) {
      const f = FACE_LABELS.indexOf(s.slice(1));
      if (f !== -1) return sc * 13 + f;
    }
    sc = SUIT_CODES.indexOf(s[s.length - 1]);
    if (sc !== -1) {
      const f = FACE_LABELS.indexOf(s.slice(0, -1));
      if (f !== -1) return sc * 13 + f;
    }
    return -1;
  }

  function deckForRules() {
    const d = new Array(52);
    for (let i = 0; i < 52; i++) d[i] = i;
    return d;
  }

  const RULE_PRESETS = {
    plo: {
      preset: 'plo',
      limitType: 'pot', // pot | no | fixed
      hiLo: false,
      holeCount: 4,
      playerCount: 6,
      sb: 10,
      bb: 20,
      buyInBB: 100,
      anteEnabled: false,
      anteAmt: 0,
      tourney: false,
      tourneyHandsPerLevel: 6,
      limitCap: 4,
      muckLosing: true
    },
    plo8: {
      preset: 'plo8',
      limitType: 'pot',
      hiLo: true,
      holeCount: 4,
      playerCount: 6,
      sb: 10,
      bb: 20,
      buyInBB: 100,
      anteEnabled: false,
      anteAmt: 0,
      tourney: false,
      tourneyHandsPerLevel: 6,
      limitCap: 4,
      muckLosing: true
    },
    nlo: {
      preset: 'nlo',
      limitType: 'no',
      hiLo: false,
      holeCount: 4,
      playerCount: 6,
      sb: 10,
      bb: 20,
      buyInBB: 100,
      anteEnabled: false,
      anteAmt: 0,
      tourney: false,
      tourneyHandsPerLevel: 6,
      limitCap: 4,
      muckLosing: true
    },
    flo: {
      preset: 'flo',
      limitType: 'fixed',
      hiLo: false,
      holeCount: 4,
      playerCount: 6,
      sb: 10,
      bb: 20,
      buyInBB: 100,
      anteEnabled: false,
      anteAmt: 0,
      tourney: false,
      tourneyHandsPerLevel: 6,
      limitCap: 4,
      muckLosing: true
    },
    plo5: {
      preset: 'plo5',
      limitType: 'pot',
      hiLo: false,
      holeCount: 5,
      playerCount: 6,
      sb: 10,
      bb: 20,
      buyInBB: 100,
      anteEnabled: false,
      anteAmt: 0,
      tourney: false,
      tourneyHandsPerLevel: 6,
      limitCap: 4,
      muckLosing: true
    }
  };

  function normalizeRules(input) {
    const r = Object.assign({}, RULE_PRESETS.plo, input || {});
    if (!['pot', 'no', 'fixed'].includes(r.limitType)) r.limitType = 'pot';
    r.hiLo = Boolean(r.hiLo);
    r.holeCount = Number(r.holeCount) === 5 ? 5 : 4;
    r.playerCount = Math.max(2, Math.min(6, Math.round(Number(r.playerCount) || 6)));
    r.sb = Math.max(1, Math.round(Number(r.sb) || 10));
    r.bb = Math.max(r.sb * 2, Math.round(Number(r.bb) || 20));
    r.buyInBB = [50, 100, 200].includes(Number(r.buyInBB)) ? Number(r.buyInBB) : 100;
    r.anteEnabled = Boolean(r.anteEnabled);
    r.anteAmt = r.anteEnabled ? Math.max(1, Math.round(Number(r.anteAmt) || Math.max(1, Math.floor(r.bb / 2)))) : 0;
    r.tourney = Boolean(r.tourney);
    r.tourneyHandsPerLevel = Math.max(2, Math.min(20, Math.round(Number(r.tourneyHandsPerLevel) || 6)));
    r.limitCap = Math.max(2, Math.min(6, Math.round(Number(r.limitCap) || 4)));
    r.muckLosing = r.muckLosing !== false;
    if (!['plo', 'plo8', 'nlo', 'flo', 'plo5'].includes(r.preset)) {
      r.preset = r.holeCount === 5 ? 'plo5' : r.limitType === 'no' ? 'nlo' : r.limitType === 'fixed' ? 'flo' : r.hiLo ? 'plo8' : 'plo';
    }
    return r;
  }

  function ruleShortTag(rules) {
    const r = normalizeRules(rules);
    const lPrefix = r.limitType === 'pot' ? 'PL' : r.limitType === 'no' ? 'NL' : 'FL';
    const cardTag = r.holeCount === 5 ? '5' : '';
    const hiLoTag = r.hiLo ? '8' : '';
    return lPrefix + 'O' + cardTag + hiLoTag;
  }

  function encodeRulesParam(rules) {
    const r = normalizeRules(rules);
    return [
      r.limitType, r.hiLo ? 1 : 0, r.holeCount, r.playerCount,
      r.sb, r.bb, r.buyInBB,
      r.anteEnabled ? r.anteAmt : 0,
      r.tourney ? r.tourneyHandsPerLevel : 0,
      r.muckLosing ? 1 : 0
    ].join('.');
  }

  function decodeRulesParam(str) {
    if (!str || typeof str !== 'string') return normalizeRules();
    const parts = str.split('.');
    if (parts.length < 7) return normalizeRules();
    const limitType = ['pot', 'no', 'fixed'].includes(parts[0]) ? parts[0] : 'pot';
    const hiLo = parts[1] === '1';
    const holeCount = Number(parts[2]) === 5 ? 5 : 4;
    const anteVal = Number(parts[7]) || 0;
    const tourneyVal = Number(parts[8]) || 0;
    return normalizeRules({
      limitType,
      hiLo,
      holeCount,
      playerCount: Number(parts[3]) || 6,
      sb: Number(parts[4]) || 10,
      bb: Number(parts[5]) || 20,
      buyInBB: Number(parts[6]) || 100,
      anteEnabled: anteVal > 0,
      anteAmt: anteVal,
      tourney: tourneyVal > 0,
      tourneyHandsPerLevel: tourneyVal > 0 ? tourneyVal : 6,
      muckLosing: parts[9] !== '0'
    });
  }

  // ---- Deterministic PRNG (Mulberry32) ----
  function makeRng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(deck, rngFn) {
    const out = deck.slice();
    const r = rngFn || (() => {
      if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
        const b = new Uint32Array(1);
        globalThis.crypto.getRandomValues(b);
        return b[0] / 4294967296;
      }
      return Math.random();
    });
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  // ---- Zero-Allocation Exact 5-Card Evaluator ----
  const _cnt5 = new Int32Array(15);

  function findStraightHigh(mask) {
    for (let h = 14; h >= 6; h--) {
      const need = 0x1f << (h - 4);
      if ((mask & need) === need) return h;
    }
    // A-2-3-4-5 wheel (bits 14,5,4,3,2 = 0x403c)
    if ((mask & 0x403c) === 0x403c) return 5;
    return 0;
  }

  function eval5Score(c0, c1, c2, c3, c4) {
    const s0 = (c0 / 13) | 0, s1 = (c1 / 13) | 0, s2 = (c2 / 13) | 0, s3 = (c3 / 13) | 0, s4 = (c4 / 13) | 0;
    const isFlush = s0 === s1 && s1 === s2 && s2 === s3 && s3 === s4;

    const f0 = c0 % 13, f1 = c1 % 13, f2 = c2 % 13, f3 = c3 % 13, f4 = c4 % 13;
    const r0 = f0 === 0 ? 14 : f0 + 1;
    const r1 = f1 === 0 ? 14 : f1 + 1;
    const r2 = f2 === 0 ? 14 : f2 + 1;
    const r3 = f3 === 0 ? 14 : f3 + 1;
    const r4 = f4 === 0 ? 14 : f4 + 1;

    const mask = (1 << r0) | (1 << r1) | (1 << r2) | (1 << r3) | (1 << r4);
    // Check 5 distinct ranks via popcount fast check or straight
    const strHigh = findStraightHigh(mask);
    if (isFlush && strHigh) return (8 << 20) | (strHigh << 16);

    _cnt5[r0] = 0; _cnt5[r1] = 0; _cnt5[r2] = 0; _cnt5[r3] = 0; _cnt5[r4] = 0;
    _cnt5[r0]++; _cnt5[r1]++; _cnt5[r2]++; _cnt5[r3]++; _cnt5[r4]++;

    // Count distinct values by sorting 5 scalars in place (no allocations!)
    let a = r0, b = r1, c = r2, d = r3, e = r4, t;
    if (a < b) { t = a; a = b; b = t; }
    if (c < d) { t = c; c = d; d = t; }
    if (a < c) { t = a; a = c; c = t; }
    if (b < d) { t = b; b = d; d = t; }
    if (b < c) { t = b; b = c; c = t; }
    if (d < e) { t = d; d = e; e = t; }
    if (c < d) { t = c; c = d; d = t; }
    if (b < c) { t = b; b = c; c = t; }
    if (a < b) { t = a; a = b; b = t; }
    // Now a >= b >= c >= d >= e

    if (isFlush) {
      return (5 << 20) | (a << 16) | (b << 12) | (c << 8) | (d << 4) | e;
    }
    if (strHigh) {
      return (4 << 20) | (strHigh << 16);
    }
    // Check multiplicity pattern on sorted ranks a>=b>=c>=d>=e!
    if (a === d) return (7 << 20) | (a << 16) | (e << 12); // AAAAB
    if (b === e) return (7 << 20) | (b << 16) | (a << 12); // ABBBB
    if (a === c && d === e) return (6 << 20) | (a << 16) | (d << 12); // AAABB
    if (a === b && c === e) return (6 << 20) | (c << 16) | (a << 12); // AABBB
    if (a === c) return (3 << 20) | (a << 16) | (d << 12) | (e << 8); // AAABC
    if (b === d) return (3 << 20) | (b << 16) | (a << 12) | (e << 8); // ABBBC
    if (c === e) return (3 << 20) | (c << 16) | (a << 12) | (b << 8); // ABCCC
    if (a === b && c === d) return (2 << 20) | (a << 16) | (c << 12) | (e << 8); // AABBC
    if (a === b && d === e) return (2 << 20) | (a << 16) | (d << 12) | (c << 8); // AABCC
    if (b === c && d === e) return (2 << 20) | (b << 16) | (d << 12) | (a << 8); // ABBCC
    if (a === b) return (1 << 20) | (a << 16) | (c << 12) | (d << 8) | (e << 4);
    if (b === c) return (1 << 20) | (b << 16) | (a << 12) | (d << 8) | (e << 4);
    if (c === d) return (1 << 20) | (c << 16) | (a << 12) | (b << 8) | (e << 4);
    if (d === e) return (1 << 20) | (d << 16) | (a << 12) | (b << 8) | (c << 4);
    return (a << 16) | (b << 12) | (c << 8) | (d << 4) | e;
  }

  // Exact 5-card 8-or-better qualifying low score (Ace=1; LOWER positive value wins; 0 = non-qualifying)
  function eval5LowScore(c0, c1, c2, c3, c4) {
    const f0 = c0 % 13, f1 = c1 % 13, f2 = c2 % 13, f3 = c3 % 13, f4 = c4 % 13;
    const r0 = f0 + 1, r1 = f1 + 1, r2 = f2 + 1, r3 = f3 + 1, r4 = f4 + 1;
    if (r0 > 8 || r1 > 8 || r2 > 8 || r3 > 8 || r4 > 8) return 0;
    const m = (1 << r0) | (1 << r1) | (1 << r2) | (1 << r3) | (1 << r4);
    // Must be 5 DISTINCT ranks <= 8
    // Pair check (faster than popcount):
    if (r0 === r1 || r0 === r2 || r0 === r3 || r0 === r4 ||
        r1 === r2 || r1 === r3 || r1 === r4 ||
        r2 === r3 || r2 === r4 || r3 === r4) return 0;
    let packed = 0;
    for (let r = 8; r >= 1; r--) {
      if (m & (1 << r)) packed = (packed << 4) | r;
    }
    return packed; // Range: 0x54321 (wheel A-2-3-4-5) .. 0x87654
  }

  // ---- Strict 2+3 Omaha High Evaluator ----
  function evaluateOmahaHighScore(hole, board, holeLen, boardLen) {
    const hLen = holeLen == null ? hole.length : holeLen;
    const bLen = boardLen == null ? board.length : boardLen;
    if (hLen < 2 || bLen < 3) return -1;
    const hCombos = COMB2[hLen] || buildCombos(hLen, 2);
    const bCombos = COMB3[bLen] || buildCombos(bLen, 3);
    let best = -1;
    for (let i = 0; i < hCombos.length; i++) {
      const hc = hCombos[i];
      const c0 = hole[hc[0]], c1 = hole[hc[1]];
      for (let j = 0; j < bCombos.length; j++) {
        const bc = bCombos[j];
        const sc = eval5Score(c0, c1, board[bc[0]], board[bc[1]], board[bc[2]]);
        if (sc > best) best = sc;
      }
    }
    return best;
  }

  function evaluateOmahaHigh(hole, board) {
    if (!hole || hole.length < 2 || !board || board.length < 3) return null;
    const hCombos = COMB2[hole.length] || buildCombos(hole.length, 2);
    const bCombos = COMB3[board.length] || buildCombos(board.length, 3);
    let bestScore = -1;
    let bestH = null;
    let bestB = null;
    for (let i = 0; i < hCombos.length; i++) {
      const hc = hCombos[i];
      const c0 = hole[hc[0]], c1 = hole[hc[1]];
      for (let j = 0; j < bCombos.length; j++) {
        const bc = bCombos[j];
        const b0 = board[bc[0]], b1 = board[bc[1]], b2 = board[bc[2]];
        const sc = eval5Score(c0, c1, b0, b1, b2);
        if (sc > bestScore) {
          bestScore = sc;
          bestH = [c0, c1];
          bestB = [b0, b1, b2];
        }
      }
    }
    const baseCat = bestScore >>> 20;
    const r0 = (bestScore >>> 16) & 0xf;
    const r1 = (bestScore >>> 12) & 0xf;
    const r2 = (bestScore >>> 8) & 0xf;
    const r3 = (bestScore >>> 4) & 0xf;
    const r4 = bestScore & 0xf;
    const isRoyal = baseCat === 8 && r0 === 14;
    const cat = isRoyal ? 9 : baseCat;
    return {
      score: bestScore,
      cat,
      baseCat,
      catKey: HAND_CAT_KEYS[cat],
      isRoyal,
      ranks: [r0, r1, r2, r3, r4],
      bestHoleCards: bestH,
      bestBoardCards: bestB,
      bestCards: bestH.concat(bestB)
    };
  }

  // ---- Strict 2+3 Omaha Hi-Lo 8-or-Better Low Evaluator ----
  function evaluateOmahaLowScore(hole, board, holeLen, boardLen) {
    const hLen = holeLen == null ? hole.length : holeLen;
    const bLen = boardLen == null ? board.length : boardLen;
    if (hLen < 2 || bLen < 3) return 0;
    const hCombos = COMB2[hLen] || buildCombos(hLen, 2);
    const bCombos = COMB3[bLen] || buildCombos(bLen, 3);
    let best = 0;
    for (let i = 0; i < hCombos.length; i++) {
      const hc = hCombos[i];
      const c0 = hole[hc[0]], c1 = hole[hc[1]];
      if (lowRankOf(c0) > 8 || lowRankOf(c1) > 8 || lowRankOf(c0) === lowRankOf(c1)) continue;
      for (let j = 0; j < bCombos.length; j++) {
        const bc = bCombos[j];
        const sc = eval5LowScore(c0, c1, board[bc[0]], board[bc[1]], board[bc[2]]);
        if (sc > 0 && (best === 0 || sc < best)) best = sc;
      }
    }
    return best;
  }

  function evaluateOmahaLow(hole, board) {
    if (!hole || hole.length < 2 || !board || board.length < 3) return null;
    const hCombos = COMB2[hole.length] || buildCombos(hole.length, 2);
    const bCombos = COMB3[board.length] || buildCombos(board.length, 3);
    let bestScore = 0;
    let bestH = null;
    let bestB = null;
    for (let i = 0; i < hCombos.length; i++) {
      const hc = hCombos[i];
      const c0 = hole[hc[0]], c1 = hole[hc[1]];
      if (lowRankOf(c0) > 8 || lowRankOf(c1) > 8 || lowRankOf(c0) === lowRankOf(c1)) continue;
      for (let j = 0; j < bCombos.length; j++) {
        const bc = bCombos[j];
        const b0 = board[bc[0]], b1 = board[bc[1]], b2 = board[bc[2]];
        const sc = eval5LowScore(c0, c1, b0, b1, b2);
        if (sc > 0 && (bestScore === 0 || sc < bestScore)) {
          bestScore = sc;
          bestH = [c0, c1];
          bestB = [b0, b1, b2];
        }
      }
    }
    if (!bestScore) return null;
    const ranks = [
      (bestScore >>> 16) & 0xf,
      (bestScore >>> 12) & 0xf,
      (bestScore >>> 8) & 0xf,
      (bestScore >>> 4) & 0xf,
      bestScore & 0xf
    ];
    return {
      score: bestScore,
      ranks,
      label: ranks.map(r => (r === 1 ? 'A' : String(r))).join('-'),
      isWheel: bestScore === 0x54321,
      bestHoleCards: bestH,
      bestBoardCards: bestB,
      bestCards: bestH.concat(bestB)
    };
  }

  function boardCanMakeLow(board) {
    if (!board || board.length < 3) return true;
    const lowRanks = new Set();
    for (const c of board) {
      const r = lowRankOf(c);
      if (r <= 8) lowRanks.add(r);
    }
    const rem = 5 - board.length;
    return lowRanks.size + rem >= 3;
  }

  // ---- Positions, Blinds, Side Pots & Refunds ----
  function seatPositions(playerCount, dealer) {
    const labels = new Array(playerCount).fill('');
    if (playerCount === 2) {
      labels[dealer] = 'BTN/SB';
      labels[(dealer + 1) % 2] = 'BB';
    } else if (playerCount === 3) {
      labels[dealer] = 'BTN';
      labels[(dealer + 1) % 3] = 'SB';
      labels[(dealer + 2) % 3] = 'BB';
    } else if (playerCount === 4) {
      labels[dealer] = 'BTN';
      labels[(dealer + 1) % 4] = 'SB';
      labels[(dealer + 2) % 4] = 'BB';
      labels[(dealer + 3) % 4] = 'UTG';
    } else if (playerCount === 5) {
      labels[dealer] = 'BTN';
      labels[(dealer + 1) % 5] = 'SB';
      labels[(dealer + 2) % 5] = 'BB';
      labels[(dealer + 3) % 5] = 'UTG';
      labels[(dealer + 4) % 5] = 'CO';
    } else {
      labels[dealer] = 'BTN';
      labels[(dealer + 1) % 6] = 'SB';
      labels[(dealer + 2) % 6] = 'BB';
      labels[(dealer + 3) % 6] = 'UTG';
      labels[(dealer + 4) % 6] = 'HJ';
      labels[(dealer + 5) % 6] = 'CO';
    }
    return labels;
  }

  function currentBlinds(rules, handNumber) {
    if (!rules.tourney) return { sb: rules.sb, bb: rules.bb, levelIdx: 0 };
    const idx = Math.min(BLIND_SCHEDULE.length - 1, Math.floor((Math.max(1, handNumber) - 1) / rules.tourneyHandsPerLevel));
    const scale = rules.bb / 20;
    return {
      sb: Math.max(1, Math.round(BLIND_SCHEDULE[idx][0] * scale)),
      bb: Math.max(2, Math.round(BLIND_SCHEDULE[idx][1] * scale)),
      levelIdx: idx
    };
  }

  function buildPots(players) {
    const levels = [...new Set(players.filter(p => p.totalContrib > 0).map(p => p.totalContrib))].sort((a, b) => a - b);
    const rawPots = [];
    let prev = 0;
    for (const lvl of levels) {
      const delta = lvl - prev;
      let contributors = 0;
      const eligible = [];
      for (let i = 0; i < players.length; i++) {
        if (players[i].totalContrib >= lvl) {
          contributors++;
          if (!players[i].folded) eligible.push(i);
        }
      }
      const amount = delta * contributors;
      if (amount > 0) rawPots.push({ amount, eligible, cap: lvl });
      prev = lvl;
    }
    const pots = [];
    for (const rp of rawPots) {
      const key = rp.eligible.join(',');
      const last = pots[pots.length - 1];
      if (last && last.eligibleKey === key) {
        last.amount += rp.amount;
        last.cap = rp.cap;
      } else {
        pots.push({ amount: rp.amount, eligible: rp.eligible.slice(), eligibleKey: key, cap: rp.cap });
      }
    }
    return pots.map((p, i) => ({
      name: i === 0 ? 'main' : 'side' + i,
      amount: p.amount,
      eligible: p.eligible
    }));
  }

  function refundUncalledBet(players) {
    const alive = players.map((p, i) => ({ i, p })).filter(x => !x.p.folded && x.p.totalContrib > 0);
    if (!alive.length) return null;
    alive.sort((a, b) => b.p.totalContrib - a.p.totalContrib);
    const top = alive[0];
    let secondContrib = 0;
    for (let i = 0; i < players.length; i++) {
      if (i === top.i) continue;
      if (players[i].totalContrib > secondContrib) secondContrib = players[i].totalContrib;
    }
    if (top.p.totalContrib > secondContrib) {
      const refund = top.p.totalContrib - secondContrib;
      top.p.stack += refund;
      top.p.totalContrib -= refund;
      top.p.streetBet = Math.max(0, top.p.streetBet - refund);
      return { seat: top.i, amount: refund };
    }
    return null;
  }

  function totalPotAmount(players) {
    let sum = 0;
    for (let i = 0; i < players.length; i++) sum += players[i].totalContrib;
    return sum;
  }

  function cloneState(s) {
    return {
      rules: Object.assign({}, s.rules),
      handNumber: s.handNumber,
      dealer: s.dealer,
      sbSeat: s.sbSeat,
      bbSeat: s.bbSeat,
      sbAmt: s.sbAmt,
      bbAmt: s.bbAmt,
      anteAmt: s.anteAmt,
      blindLevelIdx: s.blindLevelIdx,
      street: s.street,
      turn: s.turn,
      currentBet: s.currentBet,
      lastFullRaiseSize: s.lastFullRaiseSize,
      raiseId: s.raiseId,
      raisesThisStreet: s.raisesThisStreet,
      lastAggressor: s.lastAggressor,
      board: s.board.slice(),
      fullBoard: s.fullBoard.slice(),
      deck: s.deck.slice(),
      players: s.players.map(p => ({
        seat: p.seat,
        name: p.name,
        isAI: p.isAI,
        aiLevel: p.aiLevel,
        stack: p.stack,
        buyIn: p.buyIn,
        startStack: p.startStack,
        hole: Array.isArray(p.hole) ? p.hole.slice() : [],
        folded: p.folded,
        allIn: p.allIn,
        streetBet: p.streetBet,
        totalContrib: p.totalContrib,
        actedRaiseId: p.actedRaiseId,
        actedAtBet: p.actedAtBet,
        lastAction: p.lastAction,
        lastActionAmt: p.lastActionAmt,
        revealed: p.revealed,
        mucked: p.mucked,
        handsWon: p.handsWon,
        handsPlayed: p.handsPlayed,
        vpipCount: p.vpipCount,
        pfrCount: p.pfrCount,
        vpipThisHand: p.vpipThisHand,
        pfrThisHand: p.pfrThisHand,
        rebuys: p.rebuys
      })),
      history: s.history.map(h => Object.assign({}, h)),
      pots: s.pots.map(p => ({ name: p.name, amount: p.amount, eligible: p.eligible.slice() })),
      winners: s.winners ? s.winners.map(w => Object.assign({}, w, {
        pots: Array.isArray(w.pots) ? w.pots.slice() : [],
        bestCards: Array.isArray(w.bestCards) ? w.bestCards.slice() : [],
        bestHoleCards: Array.isArray(w.bestHoleCards) ? w.bestHoleCards.slice() : [],
        bestBoardCards: Array.isArray(w.bestBoardCards) ? w.bestBoardCards.slice() : [],
        lowHoleCards: Array.isArray(w.lowHoleCards) ? w.lowHoleCards.slice() : [],
        lowBoardCards: Array.isArray(w.lowBoardCards) ? w.lowBoardCards.slice() : []
      })) : null,
      revealedSeats: Array.isArray(s.revealedSeats) ? s.revealedSeats.slice() : [],
      ended: s.ended,
      uncalledRefund: s.uncalledRefund ? Object.assign({}, s.uncalledRefund) : null,
      puzzleId: s.puzzleId || null,
      cryptoProofOk: s.cryptoProofOk,
      seq: s.seq || 0,
      controllerEpoch: s.controllerEpoch || 0,
      lastReqIds: Array.isArray(s.lastReqIds) ? s.lastReqIds.slice() : []
    };
  }

  function nextActiveSeat(players, fromSeat) {
    const n = players.length;
    for (let step = 1; step <= n; step++) {
      const idx = (fromSeat + step) % n;
      if (!players[idx].folded && !players[idx].allIn && players[idx].stack > 0) return idx;
    }
    return -1;
  }

  function createSessionSeats(rules, prevPlayers) {
    const r = normalizeRules(rules);
    const startChips = r.buyInBB * r.bb;
    const seats = [];
    for (let i = 0; i < r.playerCount; i++) {
      const prev = prevPlayers && prevPlayers[i];
      seats.push({
        seat: i,
        name: prev ? prev.name : (i === 0 ? 'You' : 'AI ' + i),
        isAI: prev ? Boolean(prev.isAI) : i !== 0,
        aiLevel: prev ? (prev.aiLevel || 4) : [4, 2, 3, 4, 5, 6][i] || 4,
        stack: prev ? prev.stack : startChips,
        buyIn: prev ? prev.buyIn : startChips,
        handsWon: prev ? (prev.handsWon || 0) : 0,
        handsPlayed: prev ? (prev.handsPlayed || 0) : 0,
        vpipCount: prev ? (prev.vpipCount || 0) : 0,
        pfrCount: prev ? (prev.pfrCount || 0) : 0,
        rebuys: prev ? (prev.rebuys || 0) : 0
      });
    }
    return seats;
  }

  function startHand(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const handNumber = Math.max(1, Number(o.handNumber) || 1);
    const n = rules.playerCount;
    const holeCount = rules.holeCount;
    const dealer = ((o.dealer == null ? 0 : o.dealer) % n + n) % n;
    const blinds = currentBlinds(rules, handNumber);
    const startChips = rules.buyInBB * rules.bb;

    const baseSeats = createSessionSeats(rules, o.seats);
    const players = baseSeats.map((bs, i) => {
      let stack = bs.stack;
      let buyIn = bs.buyIn;
      let rebuys = bs.rebuys;
      const autoRebuy = stack <= 0 && (!o.skipAutoRebuySeat0 || i !== 0 || bs.isAI);
      if (autoRebuy) {
        stack = startChips;
        buyIn += startChips;
        rebuys += 1;
      }
      return {
        seat: i,
        name: bs.name,
        isAI: bs.isAI,
        aiLevel: bs.aiLevel,
        stack,
        buyIn,
        startStack: stack,
        hole: [],
        folded: stack <= 0,
        allIn: false,
        streetBet: 0,
        totalContrib: 0,
        actedRaiseId: -1,
        actedAtBet: -1,
        lastAction: stack <= 0 ? 'out' : '',
        lastActionAmt: 0,
        revealed: false,
        mucked: false,
        handsWon: bs.handsWon,
        handsPlayed: bs.handsPlayed + (stack > 0 ? 1 : 0),
        vpipCount: bs.vpipCount,
        pfrCount: bs.pfrCount,
        vpipThisHand: false,
        pfrThisHand: false,
        rebuys
      };
    });

    let deck = o.deck ? o.deck.slice() : shuffleDeck(deckForRules(), o.rng);
    let fullBoard = [];
    const used = new Set();

    if (o.presetHands && Array.isArray(o.presetHands)) {
      for (let i = 0; i < n; i++) {
        if (Array.isArray(o.presetHands[i]) && o.presetHands[i].length === holeCount) {
          players[i].hole = o.presetHands[i].slice();
          for (const c of players[i].hole) used.add(c);
        }
      }
      if (Array.isArray(o.presetBoard)) {
        fullBoard = o.presetBoard.slice();
        for (const c of fullBoard) used.add(c);
      }
      deck = deck.filter(c => !used.has(c));
      while (fullBoard.length < 5 && deck.length > 0) fullBoard.push(deck.shift());
      for (let i = 0; i < n; i++) {
        if (players[i].hole.length < holeCount && !players[i].folded) {
          while (players[i].hole.length < holeCount && deck.length > 0) {
            players[i].hole.push(deck.shift());
          }
        }
      }
    } else {
      let cursor = 0;
      for (let round = 0; round < holeCount; round++) {
        for (let step = 1; step <= n; step++) {
          const seat = (dealer + step) % n;
          if (!players[seat].folded) players[seat].hole.push(deck[cursor++]);
        }
      }
      fullBoard = deck.slice(cursor, cursor + 5);
      deck = deck.slice(cursor + 5);
    }

    const activeIdx = players.filter(p => !p.folded).map(p => p.seat);
    const sbSeat = n === 2 ? dealer : (dealer + 1) % n;
    const bbSeat = n === 2 ? (dealer + 1) % 2 : (dealer + 2) % n;

    const history = [];
    const anteAmt = rules.anteEnabled ? rules.anteAmt : 0;
    if (anteAmt > 0) {
      for (const s of activeIdx) {
        const p = players[s];
        const pay = Math.min(p.stack, anteAmt);
        p.stack -= pay;
        p.totalContrib += pay;
        if (p.stack === 0) p.allIn = true;
        history.push({ street: 'preflop', seat: s, action: 'ante', amount: pay });
      }
    }

    const postBlind = (seat, amt, label) => {
      const p = players[seat];
      if (!p || p.folded) return;
      const pay = Math.min(p.stack, amt);
      p.stack -= pay;
      p.streetBet += pay;
      p.totalContrib += pay;
      p.lastAction = label;
      p.lastActionAmt = pay;
      if (p.stack === 0) p.allIn = true;
      history.push({ street: 'preflop', seat, action: label, amount: pay });
    };
    postBlind(sbSeat, blinds.sb, 'sb');
    postBlind(bbSeat, blinds.bb, 'bb');

    const currentBet = Math.max(...players.map(p => p.streetBet), 0);
    const firstTurn = (() => {
      const start = n === 2 ? (dealer + 1) % 2 : (dealer + 2) % n;
      return nextActiveSeat(players, start);
    })();

    const state = {
      rules,
      handNumber,
      dealer,
      sbSeat,
      bbSeat,
      sbAmt: blinds.sb,
      bbAmt: blinds.bb,
      anteAmt,
      blindLevelIdx: blinds.levelIdx,
      street: 'preflop',
      turn: firstTurn,
      currentBet,
      lastFullRaiseSize: blinds.bb,
      raiseId: 0,
      raisesThisStreet: 0,
      lastAggressor: -1,
      board: [],
      fullBoard,
      deck,
      players,
      history,
      pots: buildPots(players),
      winners: null,
      revealedSeats: [],
      ended: false,
      uncalledRefund: null,
      puzzleId: o.puzzleId || null,
      cryptoProofOk: null,
      seq: 0,
      controllerEpoch: 0,
      lastReqIds: []
    };

    if (shouldAutoRunout(state)) {
      finishStreetOrRunout(state);
    }
    return state;
  }

  // Exact WSOP Pot-Limit Raise Calculation:
  //   Player first calls (callAmt = min(currentBet - streetBet, stack)),
  //   making the new pot = pot + callAmt.
  //   Player may then raise by up to that new pot:
  //   potRaiseTo = currentBet + (pot + callAmt).
  //   Note: chips ADDED this round = callAmt + (pot + callAmt).
  function potFractionTo(currentBet, pot, callAmt, frac) {
    const potAfterCall = pot + callAmt;
    return currentBet + Math.round(potAfterCall * frac);
  }

  function legalActions(state, seat) {
    const empty = {
      canFold: false, canCheck: false, canCall: false, callAmt: 0,
      canBet: false, canRaise: false, minTo: 0, maxTo: 0,
      canAllIn: false, allInTo: 0, pot: 0, potAfterCall: 0,
      potRaiseTo: 0, halfPotTo: 0, thirdPotTo: 0, isLimit: false, isPotLimit: false, raiseUnit: 0
    };
    if (!state || state.ended) return empty;
    const idx = seat == null ? state.turn : seat;
    if (!Number.isInteger(idx) || idx !== state.turn || idx < 0 || idx >= state.players.length) return empty;
    const p = state.players[idx];
    if (p.folded || p.allIn || p.stack <= 0) return empty;

    const toCall = Math.max(0, state.currentBet - p.streetBet);
    const callAmt = Math.min(toCall, p.stack);
    const canCheck = toCall === 0;
    const canCall = toCall > 0;
    const canFold = toCall > 0;
    const allInTo = p.streetBet + p.stack;
    const pot = totalPotAmount(state.players);
    const potAfterCall = pot + callAmt;

    const raiseReopened = p.actedRaiseId !== state.raiseId;
    const hasChipsBeyondCall = allInTo > state.currentBet;
    let canBetOrRaise = hasChipsBeyondCall && raiseReopened;
    const isLimit = state.rules.limitType === 'fixed';
    const isPotLimit = state.rules.limitType === 'pot';
    if (isLimit && state.raisesThisStreet >= state.rules.limitCap) canBetOrRaise = false;

    const unit = isLimit
      ? ((state.street === 'preflop' || state.street === 'flop') ? state.bbAmt : state.bbAmt * 2)
      : state.lastFullRaiseSize;

    const isBet = state.currentBet === 0;
    let minTo = isBet ? Math.min(allInTo, isLimit ? unit : state.bbAmt) : (state.currentBet + unit);
    if (minTo > allInTo) minTo = allInTo;

    const potRaiseToRaw = potFractionTo(state.currentBet, pot, callAmt, 1.0);
    let maxTo = allInTo;
    if (isPotLimit) {
      maxTo = Math.min(allInTo, potRaiseToRaw);
      if (maxTo > state.currentBet && minTo > maxTo) minTo = maxTo;
    } else if (isLimit) {
      maxTo = Math.min(allInTo, state.currentBet + unit);
      minTo = maxTo;
    }

    if (maxTo <= state.currentBet) canBetOrRaise = false;

    const clamp = v => canBetOrRaise ? Math.max(minTo, Math.min(maxTo, v)) : 0;

    return {
      canFold,
      canCheck,
      canCall,
      callAmt,
      canBet: canBetOrRaise && isBet,
      canRaise: canBetOrRaise && !isBet,
      minTo: canBetOrRaise ? minTo : 0,
      maxTo: canBetOrRaise ? maxTo : 0,
      canAllIn: !isLimit && hasChipsBeyondCall && canBetOrRaise && allInTo <= maxTo,
      allInTo,
      isLimit,
      isPotLimit,
      raiseUnit: unit,
      pot,
      potAfterCall,
      potRaiseTo: clamp(potRaiseToRaw),
      halfPotTo: clamp(potFractionTo(state.currentBet, pot, callAmt, 0.5)),
      thirdPotTo: clamp(potFractionTo(state.currentBet, pot, callAmt, 1 / 3))
    };
  }

  function shouldAutoRunout(state) {
    const alive = state.players.filter(p => !p.folded);
    if (alive.length <= 1) return true;
    const withChips = alive.filter(p => !p.allIn && p.stack > 0);
    if (withChips.length === 0) return true;
    if (withChips.length === 1) {
      const only = withChips[0];
      if (only.streetBet === state.currentBet && only.actedAtBet === state.currentBet && only.actedRaiseId >= 0) return true;
      if (only.streetBet >= state.currentBet && state.turn === -1) return true;
    }
    return false;
  }

  function isStreetComplete(state) {
    const alive = state.players.filter(p => !p.folded);
    if (alive.length <= 1) return true;
    const canAct = alive.filter(p => !p.allIn && p.stack > 0);
    if (canAct.length === 0) return true;
    for (const p of canAct) {
      if (p.actedRaiseId < 0) return false;
      if (p.streetBet !== state.currentBet) return false;
    }
    return true;
  }

  function awardPotWinners(state) {
    const refund = refundUncalledBet(state.players);
    if (refund) {
      state.uncalledRefund = refund;
      state.history.push({ street: state.street, seat: refund.seat, action: 'uncalled', amount: refund.amount });
    }
    const pots = buildPots(state.players);
    state.pots = pots;
    const alive = state.players.filter(p => !p.folded);
    const n = state.players.length;
    const isHiLo = Boolean(state.rules.hiLo);

    const winnerMap = new Map();
    const ensureWinner = seat => {
      let cur = winnerMap.get(seat);
      if (!cur) {
        cur = {
          seat,
          won: 0,
          wonHigh: 0,
          wonLow: 0,
          scoop: false,
          pots: [],
          catKey: null,
          cat: -1,
          lowLabel: null,
          bestCards: [],
          bestHoleCards: [],
          bestBoardCards: [],
          lowHoleCards: [],
          lowBoardCards: []
        };
        winnerMap.set(seat, cur);
      }
      return cur;
    };

    if (alive.length === 1) {
      const only = alive[0];
      let totalWon = 0;
      for (const pot of pots) totalWon += pot.amount;
      only.stack += totalWon;
      only.handsWon += 1;
      const w = ensureWinner(only.seat);
      w.won = totalWon;
      w.wonHigh = totalWon;
      w.pots.push('main');
      state.winners = [w];
      state.ended = true;
      state.turn = -1;
      state.revealedSeats = [];
      state.street = 'showdown';
      return;
    }

    while (state.board.length < 5 && state.fullBoard.length > state.board.length) {
      state.board.push(state.fullBoard[state.board.length]);
    }
    state.street = 'showdown';

    const hiEvals = new Map();
    const loEvals = new Map();
    for (const p of alive) {
      hiEvals.set(p.seat, evaluateOmahaHigh(p.hole, state.board));
      if (isHiLo) loEvals.set(p.seat, evaluateOmahaLow(p.hole, state.board));
    }

    const showOrder = [];
    const startIdx = (state.lastAggressor >= 0 && !state.players[state.lastAggressor].folded)
      ? state.lastAggressor
      : (state.dealer + 1) % n;
    for (let k = 0; k < n; k++) {
      const s = (startIdx + k) % n;
      if (!state.players[s].folded) showOrder.push(s);
    }

    let bestHiSeen = -1;
    let bestLoSeen = 0;
    const revealedSeats = [];
    const anyAllIn = alive.some(p => p.allIn);
    for (const s of showOrder) {
      const p = state.players[s];
      const hi = hiEvals.get(s);
      const lo = isHiLo ? loEvals.get(s) : null;
      const beatsHi = hi.score >= bestHiSeen;
      const beatsLo = Boolean(lo && (bestLoSeen === 0 || lo.score <= bestLoSeen));
      const mustShow = anyAllIn || !state.rules.muckLosing || s === showOrder[0] || beatsHi || beatsLo;
      if (mustShow) {
        p.revealed = true;
        p.mucked = false;
        revealedSeats.push(s);
        if (hi.score > bestHiSeen) bestHiSeen = hi.score;
        if (lo && (bestLoSeen === 0 || lo.score < bestLoSeen)) bestLoSeen = lo.score;
      } else {
        p.revealed = false;
        p.mucked = true;
      }
    }
    state.revealedSeats = revealedSeats;

    const clockwiseSort = seats => seats.slice().sort((a, b) => ((a - state.dealer - 1 + n) % n) - ((b - state.dealer - 1 + n) % n));

    for (const pot of pots) {
      if (!pot.eligible.length) continue;

      // Determine qualifying low winners for this pot layer (if Hi-Lo enabled)
      let lowWinners = [];
      let bestLow = 0;
      if (isHiLo) {
        for (const s of pot.eligible) {
          const le = loEvals.get(s);
          if (le && (bestLow === 0 || le.score < bestLow)) bestLow = le.score;
        }
        if (bestLow > 0) {
          lowWinners = clockwiseSort(pot.eligible.filter(s => {
            const le = loEvals.get(s);
            return le && le.score === bestLow;
          }));
        }
      }

      // Split pot: if qualifying low exists, odd chip goes to HIGH half (WSOP rule)
      const highAmt = lowWinners.length > 0 ? Math.ceil(pot.amount / 2) : pot.amount;
      const lowAmt = lowWinners.length > 0 ? Math.floor(pot.amount / 2) : 0;

      // Distribute HIGH half
      let maxHi = -1;
      for (const s of pot.eligible) {
        const sc = hiEvals.get(s).score;
        if (sc > maxHi) maxHi = sc;
      }
      const hiWinners = clockwiseSort(pot.eligible.filter(s => hiEvals.get(s).score === maxHi));
      const hiBase = Math.floor(highAmt / hiWinners.length);
      let hiRem = highAmt - hiBase * hiWinners.length;
      for (const s of hiWinners) {
        const take = hiBase + (hiRem > 0 ? 1 : 0);
        if (hiRem > 0) hiRem--;
        state.players[s].stack += take;
        state.players[s].revealed = true;
        state.players[s].mucked = false;
        if (!revealedSeats.includes(s)) revealedSeats.push(s);
        const w = ensureWinner(s);
        const hi = hiEvals.get(s);
        w.won += take;
        w.wonHigh += take;
        w.catKey = hi.catKey;
        w.cat = hi.cat;
        w.bestCards = hi.bestCards.slice();
        w.bestHoleCards = hi.bestHoleCards.slice();
        w.bestBoardCards = hi.bestBoardCards.slice();
        if (!w.pots.includes(pot.name + '-hi')) w.pots.push(lowWinners.length > 0 ? pot.name + '-hi' : pot.name);
      }

      // Distribute LOW half
      if (lowWinners.length > 0 && lowAmt > 0) {
        const loBase = Math.floor(lowAmt / lowWinners.length);
        let loRem = lowAmt - loBase * lowWinners.length;
        for (const s of lowWinners) {
          const take = loBase + (loRem > 0 ? 1 : 0);
          if (loRem > 0) loRem--;
          state.players[s].stack += take;
          state.players[s].revealed = true;
          state.players[s].mucked = false;
          if (!revealedSeats.includes(s)) revealedSeats.push(s);
          const w = ensureWinner(s);
          const le = loEvals.get(s);
          w.won += take;
          w.wonLow += take;
          w.lowLabel = le.label;
          w.lowHoleCards = le.bestHoleCards.slice();
          w.lowBoardCards = le.bestBoardCards.slice();
          if (!w.pots.includes(pot.name + '-lo')) w.pots.push(pot.name + '-lo');
        }
      }
    }

    for (const w of winnerMap.values()) {
      w.scoop = isHiLo && w.wonHigh > 0 && w.wonLow > 0;
      state.players[w.seat].handsWon += 1;
    }
    state.winners = [...winnerMap.values()].sort((a, b) => b.won - a.won);
    state.ended = true;
    state.turn = -1;
  }

  function advanceStreet(state) {
    const alive = state.players.filter(p => !p.folded);
    if (alive.length <= 1) {
      awardPotWinners(state);
      return;
    }
    for (const p of state.players) {
      p.streetBet = 0;
      if (!p.folded && !p.allIn) {
        p.actedRaiseId = -1;
        p.actedAtBet = -1;
        p.lastAction = '';
        p.lastActionAmt = 0;
      }
    }
    state.currentBet = 0;
    state.raiseId = 0;
    state.raisesThisStreet = 0;

    if (state.street === 'preflop') {
      state.street = 'flop';
      state.board = state.fullBoard.slice(0, 3);
    } else if (state.street === 'flop') {
      state.street = 'turn';
      state.board = state.fullBoard.slice(0, 4);
    } else if (state.street === 'turn') {
      state.street = 'river';
      state.board = state.fullBoard.slice(0, 5);
    } else {
      awardPotWinners(state);
      return;
    }

    state.lastFullRaiseSize = state.rules.limitType === 'fixed'
      ? ((state.street === 'flop') ? state.bbAmt : state.bbAmt * 2)
      : state.bbAmt;
    state.pots = buildPots(state.players);
    state.turn = nextActiveSeat(state.players, state.dealer);
  }

  function finishStreetOrRunout(state) {
    while (!state.ended && isStreetComplete(state)) {
      const alive = state.players.filter(p => !p.folded);
      if (alive.length <= 1 || state.street === 'river') {
        awardPotWinners(state);
        return;
      }
      advanceStreet(state);
      const canAct = state.players.filter(p => !p.folded && !p.allIn && p.stack > 0);
      if (canAct.length <= 1) {
        const refund = refundUncalledBet(state.players);
        if (refund) {
          state.uncalledRefund = refund;
          state.history.push({ street: state.street, seat: refund.seat, action: 'uncalled', amount: refund.amount });
        }
        state.pots = buildPots(state.players);
        while (!state.ended && state.street !== 'river') advanceStreet(state);
        if (!state.ended) awardPotWinners(state);
        return;
      }
    }
  }

  function applyAction(state, seat, action, targetAmount, meta) {
    // Idempotency / stale-seq / controllerEpoch guards MUST run before terminal ended check.
    const reqId = meta && typeof meta.reqId === 'string' && meta.reqId ? meta.reqId : null;
    if (reqId && Array.isArray(state.lastReqIds) && state.lastReqIds.includes(reqId)) return state;
    if (meta && typeof meta.seq === 'number' && Number.isFinite(meta.seq) && meta.seq < (state.seq || 0)) return state;
    if (meta && typeof meta.controllerEpoch === 'number' && Number.isFinite(meta.controllerEpoch) && meta.controllerEpoch < (state.controllerEpoch || 0)) return state;
    if (state.ended) throw new Error('Hand already ended');
    if (!Number.isInteger(seat) || seat !== state.turn) throw new Error('Not seat ' + seat + ' turn (expected ' + state.turn + ')');
    const legal = legalActions(state, seat);
    const next = cloneState(state);
    const p = next.players[seat];
    const act = String(action || '').toLowerCase();

    if (act === 'fold') {
      if (!legal.canFold) throw new Error('Cannot fold when checking is free');
      p.folded = true;
      p.lastAction = 'fold';
      p.lastActionAmt = 0;
      p.actedRaiseId = next.raiseId;
      p.actedAtBet = next.currentBet;
      next.history.push({ street: next.street, seat, action: 'fold', amount: 0 });
    } else if (act === 'check') {
      if (!legal.canCheck) throw new Error('Cannot check facing a bet');
      p.lastAction = 'check';
      p.lastActionAmt = 0;
      p.actedRaiseId = next.raiseId;
      p.actedAtBet = next.currentBet;
      next.history.push({ street: next.street, seat, action: 'check', amount: 0 });
    } else if (act === 'call') {
      if (!legal.canCall) throw new Error('Nothing to call');
      const pay = legal.callAmt;
      p.stack -= pay;
      p.streetBet += pay;
      p.totalContrib += pay;
      if (p.stack === 0) p.allIn = true;
      p.lastAction = p.allIn ? 'allin' : 'call';
      p.lastActionAmt = pay;
      p.actedRaiseId = next.raiseId;
      p.actedAtBet = next.currentBet;
      if (next.street === 'preflop' && !p.vpipThisHand) { p.vpipThisHand = true; p.vpipCount += 1; }
      next.history.push({ street: next.street, seat, action: p.allIn ? 'allin' : 'call', amount: pay });
    } else if (act === 'bet' || act === 'raise' || act === 'allin') {
      let toAmt;
      if (act === 'allin') {
        toAmt = legal.allInTo;
      } else if (targetAmount == null) {
        toAmt = legal.minTo;
      } else if (typeof targetAmount === 'boolean' || targetAmount === '' || !Number.isFinite(Number(targetAmount))) {
        throw new Error('Invalid raise size ' + targetAmount);
      } else {
        toAmt = Math.round(Number(targetAmount));
      }
      if (!legal.canBet && !legal.canRaise) throw new Error('Bet/Raise not allowed');
      if (act === 'allin' && legal.isLimit) throw new Error('Use bet/raise in Limit Omaha');
      if (toAmt < legal.minTo || toAmt > legal.maxTo) {
        if (act === 'allin' && toAmt > legal.maxTo && legal.isPotLimit) {
          toAmt = legal.maxTo;
        } else {
          throw new Error('Invalid raise size ' + toAmt + ' (allowed ' + legal.minTo + '..' + legal.maxTo + ')');
        }
      }
      const pay = toAmt - p.streetBet;
      if (pay <= 0 || pay > p.stack) throw new Error('Invalid chip payment');
      const prevBet = next.currentBet;
      const raiseDelta = toAmt - prevBet;
      const isFullRaise = prevBet === 0
        ? (toAmt >= (legal.isLimit ? legal.raiseUnit : next.bbAmt))
        : (raiseDelta >= next.lastFullRaiseSize);

      p.stack -= pay;
      p.streetBet = toAmt;
      p.totalContrib += pay;
      if (p.stack === 0) p.allIn = true;
      const isBetNow = prevBet === 0;
      p.lastAction = p.allIn ? 'allin' : (isBetNow ? 'bet' : 'raise');
      p.lastActionAmt = toAmt;

      if (toAmt > next.currentBet) {
        next.currentBet = toAmt;
        next.lastAggressor = seat;
        next.raisesThisStreet += 1;
        if (isFullRaise) {
          next.lastFullRaiseSize = prevBet === 0 ? toAmt : raiseDelta;
          next.raiseId += 1;
        }
      }
      p.actedRaiseId = next.raiseId;
      p.actedAtBet = next.currentBet;
      if (next.street === 'preflop') {
        if (!p.vpipThisHand) { p.vpipThisHand = true; p.vpipCount += 1; }
        if (!p.pfrThisHand) { p.pfrThisHand = true; p.pfrCount += 1; }
      }
      next.history.push({
        street: next.street,
        seat,
        action: p.allIn ? 'allin' : (isBetNow ? 'bet' : 'raise'),
        amount: toAmt,
        paid: pay,
        fullRaise: isFullRaise
      });
    } else {
      throw new Error('Unknown action: ' + action);
    }

    next.seq = (state.seq || 0) + 1;
    if (reqId) {
      const ids = Array.isArray(next.lastReqIds) ? next.lastReqIds : [];
      ids.push(reqId);
      if (ids.length > 128) ids.splice(0, ids.length - 128);
      next.lastReqIds = ids;
    }

    next.pots = buildPots(next.players);

    const alive = next.players.filter(pl => !pl.folded);
    if (alive.length <= 1) {
      awardPotWinners(next);
      return next;
    }

    const nxt = nextActiveSeat(next.players, seat);
    if (nxt === -1 || isStreetComplete(next)) {
      finishStreetOrRunout(next);
    } else {
      next.turn = nxt;
    }
    return next;
  }

  // Strict visibleState projection — ZERO hidden hole cards, ZERO future board/deck!
  function visibleState(state, viewerSeat) {
    const isSpectator = !Number.isInteger(viewerSeat) || viewerSeat < 0 || viewerSeat >= state.players.length;
    const revealedSet = new Set(Array.isArray(state.revealedSeats) ? state.revealedSeats : []);
    return {
      rules: Object.assign({}, state.rules),
      handNumber: state.handNumber,
      seq: state.seq || 0,
      controllerEpoch: state.controllerEpoch || 0,
      dealer: state.dealer,
      sbSeat: state.sbSeat,
      bbSeat: state.bbSeat,
      sbAmt: state.sbAmt,
      bbAmt: state.bbAmt,
      anteAmt: state.anteAmt,
      blindLevelIdx: state.blindLevelIdx,
      street: state.street,
      turn: state.turn,
      currentBet: state.currentBet,
      lastFullRaiseSize: state.lastFullRaiseSize,
      raiseId: state.raiseId,
      raisesThisStreet: state.raisesThisStreet,
      lastAggressor: state.lastAggressor,
      board: Array.isArray(state.board) ? state.board.slice() : [],
      pot: totalPotAmount(state.players),
      pots: state.pots.map(p => ({ name: p.name, amount: p.amount, eligible: p.eligible.slice() })),
      ended: state.ended,
      winners: state.winners ? state.winners.map(w => Object.assign({}, w, {
        pots: Array.isArray(w.pots) ? w.pots.slice() : [],
        bestCards: Array.isArray(w.bestCards) ? w.bestCards.slice() : [],
        bestHoleCards: Array.isArray(w.bestHoleCards) ? w.bestHoleCards.slice() : [],
        bestBoardCards: Array.isArray(w.bestBoardCards) ? w.bestBoardCards.slice() : [],
        lowHoleCards: Array.isArray(w.lowHoleCards) ? w.lowHoleCards.slice() : [],
        lowBoardCards: Array.isArray(w.lowBoardCards) ? w.lowBoardCards.slice() : []
      })) : null,
      revealedSeats: [...revealedSet],
      uncalledRefund: state.uncalledRefund ? Object.assign({}, state.uncalledRefund) : null,
      viewerSeat: isSpectator ? -1 : viewerSeat,
      players: state.players.map((p, idx) => {
        const canSee = (!isSpectator && idx === viewerSeat) || revealedSet.has(idx) || p.revealed;
        const holeArr = Array.isArray(p.hole) ? p.hole : [];
        return {
          seat: p.seat,
          name: p.name,
          isAI: p.isAI,
          aiLevel: p.aiLevel,
          stack: p.stack,
          buyIn: p.buyIn,
          netChips: cleanZero(p.stack - p.buyIn),
          hole: canSee ? holeArr.slice() : [],
          holeCount: holeArr.length || p.holeCount || 0,
          folded: p.folded,
          allIn: p.allIn,
          streetBet: p.streetBet,
          totalContrib: p.totalContrib,
          actedRaiseId: p.actedRaiseId,
          actedAtBet: p.actedAtBet,
          lastAction: p.lastAction,
          lastActionAmt: p.lastActionAmt,
          revealed: p.revealed,
          mucked: p.mucked,
          handsWon: p.handsWon,
          handsPlayed: p.handsPlayed,
          vpipCount: p.vpipCount,
          pfrCount: p.pfrCount,
          rebuys: p.rebuys
        };
      }),
      history: state.history.map(h => Object.assign({}, h)),
      legal: isSpectator ? null : legalActions(state, viewerSeat)
    };
  }

  // ---- OMAHA-RECORD v1 Serialization & Paste-Restore ----
  function serializeRecord(state, opts) {
    const o = opts || {};
    const viewerSeat = o.viewerSeat == null ? 0 : o.viewerSeat;
    const hidePrivate = Boolean(o.hidePrivate);
    const holeCount = state.rules.holeCount || 4;
    const lines = [
      'OMAHA-RECORD v1',
      'RULES:' + encodeRulesParam(state.rules),
      'HAND:' + state.handNumber,
      'DEALER:' + state.dealer,
      'STACKS:' + state.players.map(p => p.startStack).join(','),
      'NAMES:' + state.players.map(p => p.name.replace(/[|,]/g, ' ')).join('|'),
      'BOARD:' + state.board.map(cardCode).join(' ')
    ];
    const holeTokens = state.players.map((p, idx) => {
      const show = !hidePrivate || idx === viewerSeat || p.revealed;
      return show && p.hole.length === holeCount ? p.hole.map(cardCode).join('') : '??'.repeat(holeCount);
    });
    lines.push('HOLES:' + holeTokens.join(' '));
    lines.push('ACTIONS:');
    for (const h of state.history) {
      if (['ante', 'sb', 'bb', 'uncalled'].includes(h.action)) continue;
      lines.push(h.street + ' ' + h.seat + ' ' + h.action + ' ' + (h.amount || 0));
    }
    return lines.join('\n');
  }

  function parseHoleToken(tok, expectedLen) {
    if (!tok || /^\?+$/.test(tok)) return null;
    const matches = tok.match(/[CDHS](?:10|[AT2-9JQK])/gi);
    if (!matches || matches.length !== expectedLen) return null;
    const cards = matches.map(parseCard);
    if (cards.some(c => c < 0) || new Set(cards).size !== expectedLen) return null;
    return cards;
  }

  function parseRecord(text) {
    if (typeof text !== 'string') throw new Error('Invalid record text');
    const lines = text.replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length || !lines[0].startsWith('OMAHA-RECORD v1')) {
      throw new Error('Header must start with OMAHA-RECORD v1');
    }
    let rules = normalizeRules();
    let handNumber = 1;
    let dealer = 0;
    let stacks = [];
    let names = [];
    let board = [];
    let holes = [];
    const actions = [];
    let inActions = false;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line === 'ACTIONS:') { inActions = true; continue; }
      if (inActions) {
        const parts = line.split(/\s+/);
        if (parts.length >= 3) {
          actions.push({ street: parts[0], seat: Number(parts[1]), action: parts[2], amount: Number(parts[3]) || 0 });
        }
        continue;
      }
      if (line.startsWith('RULES:')) rules = decodeRulesParam(line.slice(6));
      else if (line.startsWith('HAND:')) handNumber = Math.max(1, Number(line.slice(5)) || 1);
      else if (line.startsWith('DEALER:')) dealer = Number(line.slice(7)) || 0;
      else if (line.startsWith('STACKS:')) stacks = line.slice(7).split(',').map(Number);
      else if (line.startsWith('NAMES:')) names = line.slice(6).split('|');
      else if (line.startsWith('BOARD:')) board = line.slice(6).trim() ? line.slice(6).trim().split(/\s+/).map(parseCard).filter(c => c >= 0) : [];
      else if (line.startsWith('HOLES:')) {
        const toks = line.slice(6).trim().split(/\s+/);
        holes = toks.map(tok => parseHoleToken(tok, rules.holeCount));
      }
    }

    const seats = createSessionSeats(rules).map((s, i) => ({
      seat: i,
      name: names[i] || s.name,
      isAI: i !== 0,
      aiLevel: 4,
      stack: stacks[i] > 0 ? stacks[i] : s.stack,
      buyIn: stacks[i] > 0 ? stacks[i] : s.buyIn,
      handsWon: 0,
      handsPlayed: 0,
      vpipCount: 0,
      pfrCount: 0,
      rebuys: 0
    }));
    const validHoles = holes.some(h => Array.isArray(h)) ? holes : null;
    let st = startHand({ rules, handNumber, dealer, seats, presetHands: validHoles, presetBoard: board });
    let applied = 0;
    for (const a of actions) {
      if (st.ended || st.turn !== a.seat) break;
      try {
        st = applyAction(st, a.seat, a.action, a.amount);
        applied++;
      } catch {
        break;
      }
    }
    return { state: st, rules, appliedActions: applied, totalActions: actions.length };
  }

  // ---- 10 Classic Omaha 2+3 Trap / Nut-Draw / Hi-Lo / Pot-Math / 5-Card Puzzles ----
  const PUZZLES = [
    {
      id: 'p1-four-heart-trap',
      difficulty: 1,
      titleKey: 'pz1Title',
      descKey: 'pz1Desc',
      tipKey: 'pz1Tip',
      rules: Object.assign({}, RULE_PRESETS.plo, { playerCount: 2 }),
      heroHole: ['HA', 'SK', 'DQ', 'CJ'],
      villainHoles: [['H9', 'H8', 'C2', 'D3']],
      board: ['HK', 'H7', 'H5', 'H2', 'S9'],
      pot: 300,
      villainBet: 250,
      street: 'river',
      heroStack: 1800,
      villainStack: 1550,
      expectedActions: ['fold']
    },
    {
      id: 'p2-nut-flush-wrap',
      difficulty: 2,
      titleKey: 'pz2Title',
      descKey: 'pz2Desc',
      tipKey: 'pz2Tip',
      rules: Object.assign({}, RULE_PRESETS.plo, { playerCount: 2 }),
      heroHole: ['SA', 'SJ', 'CT', 'H9'],
      villainHoles: [['DK', 'CK', 'D2', 'H3']],
      board: ['S8', 'S7', 'HK'],
      pot: 200,
      villainBet: 120,
      street: 'flop',
      heroStack: 1800,
      villainStack: 1680,
      expectedActions: ['raise', 'call']
    },
    {
      id: 'p3-non-nut-flush-fold',
      difficulty: 3,
      titleKey: 'pz3Title',
      descKey: 'pz3Desc',
      tipKey: 'pz3Tip',
      rules: Object.assign({}, RULE_PRESETS.plo, { playerCount: 2 }),
      heroHole: ['D6', 'D4', 'C8', 'S7'],
      villainHoles: [['SA', 'CA', 'S9', 'H9']],
      board: ['DA', 'D9', 'D3', 'HA', 'C2'],
      pot: 400,
      villainBet: 380,
      street: 'river',
      heroStack: 1600,
      villainStack: 1220,
      expectedActions: ['fold']
    },
    {
      id: 'p4-hilo-wheel-scoop',
      difficulty: 2,
      titleKey: 'pz4Title',
      descKey: 'pz4Desc',
      tipKey: 'pz4Tip',
      rules: Object.assign({}, RULE_PRESETS.plo8, { playerCount: 2 }),
      heroHole: ['HA', 'H2', 'C3', 'SK'],
      villainHoles: [['DQ', 'CQ', 'S9', 'D9']],
      board: ['H5', 'H4', 'S7'],
      pot: 180,
      villainBet: 100,
      street: 'flop',
      heroStack: 1800,
      villainStack: 1700,
      expectedActions: ['raise', 'call']
    },
    {
      id: 'p5-hilo-no-low-board',
      difficulty: 3,
      titleKey: 'pz5Title',
      descKey: 'pz5Desc',
      tipKey: 'pz5Tip',
      rules: Object.assign({}, RULE_PRESETS.plo8, { playerCount: 2 }),
      heroHole: ['CA', 'D2', 'S3', 'H4'],
      villainHoles: [['SK', 'HK', 'CJ', 'SJ']],
      board: ['CK', 'HQ', 'DJ', 'S9', 'D8'],
      pot: 360,
      villainBet: 240,
      street: 'river',
      heroStack: 1600,
      villainStack: 1360,
      expectedActions: ['fold']
    },
    {
      id: 'p6-double-suited-open',
      difficulty: 1,
      titleKey: 'pz6Title',
      descKey: 'pz6Desc',
      tipKey: 'pz6Tip',
      rules: Object.assign({}, RULE_PRESETS.plo, { playerCount: 2 }),
      heroHole: ['SA', 'SK', 'HQ', 'HJ'],
      villainHoles: [['C8', 'D5', 'S2', 'H2']],
      board: [],
      pot: 30,
      villainBet: 20,
      street: 'preflop',
      heroStack: 1990,
      villainStack: 1980,
      expectedActions: ['raise', 'call']
    },
    {
      id: 'p7-plo-pot-math',
      difficulty: 3,
      titleKey: 'pz7Title',
      descKey: 'pz7Desc',
      tipKey: 'pz7Tip',
      rules: Object.assign({}, RULE_PRESETS.plo, { playerCount: 2 }),
      heroHole: ['DA', 'CA', 'S5', 'S4'],
      villainHoles: [['HK', 'CK', 'H9', 'C8']],
      board: ['SA', 'S9', 'C2'],
      pot: 100,
      villainBet: 50,
      street: 'flop',
      heroStack: 1900,
      villainStack: 1850,
      expectedActions: ['raise', 'call']
    },
    {
      id: 'p8-hilo-quarter-risk',
      difficulty: 4,
      titleKey: 'pz8Title',
      descKey: 'pz8Desc',
      tipKey: 'pz8Tip',
      rules: Object.assign({}, RULE_PRESETS.plo8, { playerCount: 2 }),
      heroHole: ['SA', 'C2', 'HK', 'DQ'],
      villainHoles: [['CA', 'D2', 'S7', 'H7']],
      board: ['DA', 'C3', 'D7', 'S9', 'CT'],
      pot: 400,
      villainBet: 360,
      street: 'river',
      heroStack: 1500,
      villainStack: 1140,
      expectedActions: ['call', 'fold']
    },
    {
      id: 'p9-nut-flush-blocker',
      difficulty: 4,
      titleKey: 'pz9Title',
      descKey: 'pz9Desc',
      tipKey: 'pz9Tip',
      rules: Object.assign({}, RULE_PRESETS.plo, { playerCount: 2 }),
      heroHole: ['CA', 'DK', 'HK', 'SQ'],
      villainHoles: [['D8', 'S7', 'H6', 'D5']],
      board: ['CK', 'CT', 'C4', 'D2', 'S9'],
      pot: 320,
      villainBet: 0,
      street: 'river',
      heroStack: 1600,
      villainStack: 1600,
      expectedActions: ['bet', 'raise', 'check']
    },
    {
      id: 'p10-plo5-wrap-draw',
      difficulty: 5,
      titleKey: 'pz10Title',
      descKey: 'pz10Desc',
      tipKey: 'pz10Tip',
      rules: Object.assign({}, RULE_PRESETS.plo5, { playerCount: 2 }),
      heroHole: ['DA', 'DJ', 'CT', 'H9', 'S7'],
      villainHoles: [['SA', 'CA', 'C3', 'H2', 'D2']],
      board: ['D8', 'D6', 'HK'],
      pot: 220,
      villainBet: 140,
      street: 'flop',
      heroStack: 1800,
      villainStack: 1660,
      expectedActions: ['raise', 'call']
    }
  ];

  function loadPuzzleState(puzzleId) {
    const pz = PUZZLES.find(p => p.id === puzzleId);
    if (!pz) return null;
    const rules = normalizeRules(pz.rules);
    const n = rules.playerCount;
    const heroHole = pz.heroHole.map(parseCard);
    const board = pz.board.map(parseCard);
    const vHoles = pz.villainHoles.map(vh => vh.map(parseCard));
    const used = new Set([...heroHole, ...board]);
    for (const vh of vHoles) for (const c of vh) used.add(c);
    const rest = deckForRules().filter(c => !used.has(c));
    const fullBoard = board.slice();
    while (fullBoard.length < 5 && rest.length) fullBoard.push(rest.shift());

    const halfPot = Math.floor(pz.pot / n);
    const players = [];
    for (let i = 0; i < n; i++) {
      const isHero = i === 0;
      const hole = isHero ? heroHole : vHoles[i - 1];
      const baseContrib = halfPot;
      const streetBet = isHero
        ? (pz.street === 'preflop' ? rules.sb : 0)
        : (i === 1 ? pz.villainBet : 0);
      const stack = isHero ? pz.heroStack : pz.villainStack;
      players.push({
        seat: i,
        name: isHero ? 'You' : ('AI ' + i),
        isAI: !isHero,
        aiLevel: 5,
        stack,
        buyIn: stack + baseContrib + streetBet,
        startStack: stack + baseContrib + streetBet,
        hole,
        folded: false,
        allIn: stack === 0,
        streetBet,
        totalContrib: baseContrib + streetBet,
        actedRaiseId: isHero ? -1 : 0,
        actedAtBet: isHero ? -1 : pz.villainBet,
        lastAction: isHero ? '' : (pz.villainBet > 0 ? (pz.street === 'preflop' ? 'bb' : 'bet') : 'check'),
        lastActionAmt: isHero ? 0 : pz.villainBet,
        revealed: false,
        mucked: false,
        handsWon: 0,
        handsPlayed: 1,
        vpipCount: 0,
        pfrCount: 0,
        vpipThisHand: false,
        pfrThisHand: false,
        rebuys: 0
      });
    }

    const st = {
      rules,
      handNumber: 1,
      dealer: 0,
      sbSeat: n === 2 ? 0 : 1,
      bbSeat: n === 2 ? 1 : 2,
      sbAmt: rules.sb,
      bbAmt: rules.bb,
      anteAmt: rules.anteAmt,
      blindLevelIdx: 0,
      street: pz.street,
      turn: 0,
      currentBet: Math.max(...players.map(p => p.streetBet), 0),
      lastFullRaiseSize: pz.street === 'preflop' ? rules.bb : Math.max(rules.bb, pz.villainBet),
      raiseId: pz.villainBet > 0 ? 1 : 0,
      raisesThisStreet: pz.villainBet > 0 ? 1 : 0,
      lastAggressor: pz.villainBet > 0 ? 1 : -1,
      board,
      fullBoard,
      deck: rest,
      players,
      history: pz.villainBet > 0
        ? [{ street: pz.street, seat: 1, action: pz.street === 'preflop' ? 'bb' : 'bet', amount: pz.villainBet }]
        : [],
      pots: buildPots(players),
      winners: null,
      revealedSeats: [],
      ended: false,
      uncalledRefund: null,
      puzzleId: pz.id,
      cryptoProofOk: null,
      seq: 0,
      controllerEpoch: 0,
      lastReqIds: []
    };
    return { state: st, puzzle: pz };
  }

  const api = {
    STREETS,
    BLIND_SCHEDULE,
    HAND_CAT_KEYS,
    RULE_PRESETS,
    PUZZLES,
    COMB2,
    COMB3,
    cleanZero,
    suitOf,
    faceOf,
    rankOf,
    lowRankOf,
    rankLabel,
    cardCode,
    cardLabel,
    parseCard,
    deckForRules,
    normalizeRules,
    ruleShortTag,
    encodeRulesParam,
    decodeRulesParam,
    makeRng,
    shuffleDeck,
    findStraightHigh,
    eval5Score,
    eval5LowScore,
    evaluateOmahaHighScore,
    evaluateOmahaHigh,
    evaluateOmahaLowScore,
    evaluateOmahaLow,
    boardCanMakeLow,
    seatPositions,
    currentBlinds,
    buildPots,
    refundUncalledBet,
    totalPotAmount,
    potFractionTo,
    cloneState,
    createSessionSeats,
    startHand,
    legalActions,
    applyAction,
    visibleState,
    sanitizeStateForPlayer: visibleState,
    serializeRecord,
    parseRecord,
    loadPuzzleState
  };

  root.OmahaCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
