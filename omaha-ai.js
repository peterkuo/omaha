/*
 * Omaha Poker Human-Ceiling AI & Real-Time Evaluation Engine ("◎ Eval").
 * STRICT ZERO-PEEK: accepts ONLY visibleState (never full deck or hidden opponent holes).
 *
 * Domain-specific Omaha expertise:
 *   - Preflop starting hand model: Double-Suited, Single-Suited, Triple-Suit penalty,
 *     connected rundowns, high pairs with coordination, dangler penalty, Hi-Lo A-2/A-3 scoop.
 *   - Strict 2+3 Nut & Draw Outs analysis: Nut Flush Draw vs non-nut warning, Wrap straight
 *     draws (9–20 outs!), Nut Flush blocker detection, Nut Low Draw (A-2 / A-3).
 *   - CRN (Common Random Numbers) Monte Carlo Equity (supports BOTH High-only and Hi-Lo 8-or-Better
 *     with exact 0.5/0.5 pot splits & no-low scoops!).
 *   - Opponent Range Weighting (rangeWeight) enabled from Lv.4+ (eliminates L4 vs L3 inversion!).
 *   - Disciplined PLO non-nut penalty (avoids chasing second-best flushes / bottom pairs!).
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Core = root.OmahaCore || (typeof require === 'function' ? require('./omaha-core.js') : null);

  function hashSeed(vs, seat) {
    let h = 2166136261 >>> 0;
    const hole = vs.players[seat]?.hole || [];
    const str = vs.handNumber + ':' + vs.street + ':' + seat + ':' + vs.currentBet + ':' + vs.board.join(',') + ':' + hole.join(',') + ':' + vs.history.length;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h || 1;
  }

  // Omaha Preflop Starting Hand Strength (0..100), handles 4 or 5 hole cards & Hi-Lo 8-or-Better
  function preflopStrength(hole, hiLo) {
    if (!Array.isArray(hole) || hole.length < 4) return 40;
    const suits = [0, 0, 0, 0];
    const suitMaxRank = [0, 0, 0, 0];
    const rankCounts = new Int32Array(15);
    const ranks = [];
    for (let i = 0; i < hole.length; i++) {
      const c = hole[i];
      const s = Core.suitOf(c);
      const r = Core.rankOf(c);
      suits[s]++;
      if (r > suitMaxRank[s]) suitMaxRank[s] = r;
      rankCounts[r]++;
      ranks.push(r);
    }

    let score = 18;

    // 1. Suitedness (Double-Suited golden, Ace-suited nut draw gold, triple/quad suited penalty!)
    let twoPairs = 0;
    for (let s = 0; s < 4; s++) {
      if (suits[s] >= 2) {
        twoPairs++;
        let sBonus = 8 + (suitMaxRank[s] === 14 ? 8.5 : suitMaxRank[s] === 13 ? 4.5 : suitMaxRank[s] === 12 ? 2.5 : suitMaxRank[s] >= 10 ? 1 : -1);
        if (suits[s] === 3) sBonus -= 3.5; // blocks own flush outs
        if (suits[s] >= 4) sBonus -= 6.5;
        score += sBonus;
      }
    }
    if (twoPairs >= 2) score += 7.5; // Double-suited synergy

    // 2. Pairs & Trips/Quads penalties (3-of-a-kind or 4-of-a-kind in hand kills own outs!)
    let pairs = [];
    for (let r = 14; r >= 2; r--) {
      if (rankCounts[r] === 2) pairs.push(r);
      else if (rankCounts[r] === 3) score -= 5;
      else if (rankCounts[r] === 4) score -= 14;
    }
    if (pairs.length >= 1) {
      const p1 = pairs[0];
      score += p1 === 14 ? 26 : p1 === 13 ? 17 : p1 === 12 ? 12 : p1 === 11 ? 9.5 : p1 === 10 ? 7.5 : (p1 * 0.65);
    }
    if (pairs.length >= 2) {
      score += 4 + pairs[1] * 0.35; // double pair (e.g. AA-KK, QQ-JJ)
    }

    // 3. Connectedness (rundown quality on unique ranks)
    const uniq = [...new Set(ranks)].sort((a, b) => a - b);
    let conn = 0;
    for (let i = 1; i < uniq.length; i++) {
      const diff = uniq[i] - uniq[i - 1];
      if (diff === 1) conn += 5.5;
      else if (diff === 2) conn += 3.2;
      else if (diff === 3) conn += 1.2;
    }
    // Check wheel wrap connectivity (A-2-3-4-5)
    if (rankCounts[14] > 0) {
      if (rankCounts[2] > 0) conn += 3.5;
      if (rankCounts[3] > 0) conn += 2.2;
      if (rankCounts[4] > 0) conn += 1.2;
      if (rankCounts[5] > 0) conn += 1.0;
    }
    // High cards bonus (high rundowns dominate low rundowns)
    const highSum = uniq.reduce((acc, r) => acc + (r >= 10 ? (r - 8) * 1.4 : 0), 0);
    score += Math.min(26, conn) + Math.min(10, highSum);

    // Dangler penalty for Hi-only (isolated low card separated by >=4 gap)
    if (!hiLo && uniq.length >= 3 && pairs.length === 0) {
      let danglers = 0;
      for (let i = 0; i < uniq.length; i++) {
        const r = uniq[i];
        const leftGap = i > 0 ? r - uniq[i - 1] : 99;
        const rightGap = i < uniq.length - 1 ? uniq[i + 1] - r : 99;
        if (leftGap >= 4 && rightGap >= 4 && r <= 9) danglers++;
      }
      score -= danglers * 5.0;
    }

    // 4. Omaha Hi-Lo 8-or-Better Special Value (A-2, A-3, protection cards, suited Ace!)
    if (hiLo) {
      const hasA = rankCounts[14] > 0;
      const has2 = rankCounts[2] > 0;
      const has3 = rankCounts[3] > 0;
      const has4 = rankCounts[4] > 0;
      const has5 = rankCounts[5] > 0;
      if (hasA && has2) {
        score += 22;
        if (has3 || has4) score += 7; // counterfeiting backup
        if (has5) score += 3;
      } else if (hasA && has3) {
        score += 13;
        if (has4 || has5) score += 4;
      } else if (hasA && (has4 || has5)) {
        score += 6;
      } else if (has2 && has3) {
        score += 6;
      }
      // Penalty for middling non-low non-high junk (e.g. 6-7-8-9 offsuit in PLO8)
      if (!hasA && !has2 && pairs.length === 0) score -= 9;
    }

    // 5-card bonus slightly dampened since everyone has 5 cards
    if (hole.length === 5) score = score * 0.92 + 3;

    return Math.max(5, Math.min(100, Math.round(score)));
  }

  // Exact 2+3 Draw Outs & Nut/Blocker Assessment for Flop/Turn
  function analyzeOmahaDraws(hole, board, hiLo) {
    if (!Array.isArray(hole) || hole.length < 2 || !Array.isArray(board) || board.length < 3) {
      return { outs: 0, draws: [], hasNutFlushBlocker: false, isNutFlush: false, isNutLow: false, warningNonNut: false };
    }
    const hSuits = [0, 0, 0, 0];
    const bSuits = [0, 0, 0, 0];
    const hHasAceOf = [false, false, false, false];
    const bHasAceOf = [false, false, false, false];
    for (const c of hole) {
      const s = Core.suitOf(c);
      hSuits[s]++;
      if (Core.rankOf(c) === 14) hHasAceOf[s] = true;
    }
    for (const c of board) {
      const s = Core.suitOf(c);
      bSuits[s]++;
      if (Core.rankOf(c) === 14) bHasAceOf[s] = true;
    }

    const curHi = Core.evaluateOmahaHigh(hole, board);
    const curLo = hiLo ? Core.evaluateOmahaLow(hole, board) : null;
    const draws = [];
    let hasNutFlushBlocker = false;
    let isNutFlush = false;
    let warningNonNut = false;

    for (let s = 0; s < 4; s++) {
      if (bSuits[s] >= 3) {
        if (hHasAceOf[s]) hasNutFlushBlocker = true;
        if (hSuits[s] >= 2) {
          if (hHasAceOf[s] || (bHasAceOf[s] && hole.some(c => Core.suitOf(c) === s && Core.rankOf(c) === 13))) {
            isNutFlush = true;
          } else {
            warningNonNut = true;
          }
        }
      }
    }

    const isNutLow = Boolean(curLo && curLo.isWheel);
    const outSet = new Set();

    if (board.length < 5) {
      const known = new Set([...hole, ...board]);
      const testBoard = board.slice();
      const flushOuts = new Set();
      const nutFlushOuts = new Set();
      const strOuts = new Set();
      const boatOuts = new Set();
      const nutLowOuts = new Set();

      for (let c = 0; c < 52; c++) {
        if (known.has(c)) continue;
        testBoard.push(c);
        const nxtHi = Core.evaluateOmahaHighScore(hole, testBoard);
        const nxtCat = nxtHi >>> 20;
        if (curHi.baseCat < 5 && nxtCat === 5) {
          flushOuts.add(c);
          const s = Core.suitOf(c);
          if (hHasAceOf[s] || (bHasAceOf[s] && hole.some(hc => Core.suitOf(hc) === s && Core.rankOf(hc) === 13))) {
            nutFlushOuts.add(c);
          }
        } else if (curHi.baseCat < 4 && nxtCat === 4) {
          strOuts.add(c);
        } else if (curHi.baseCat < 6 && nxtCat >= 6) {
          boatOuts.add(c);
        }
        if (hiLo && (!curLo || curLo.score > 0x54321)) {
          const nxtLo = Core.evaluateOmahaLowScore(hole, testBoard);
          if (nxtLo > 0 && (!curLo || nxtLo < curLo.score) && nxtLo <= 0x64321) {
            nutLowOuts.add(c);
          }
        }
        testBoard.pop();
      }

      if (nutFlushOuts.size > 0) {
        draws.push('nutFlushDraw');
        for (const c of nutFlushOuts) outSet.add(c);
      } else if (flushOuts.size > 0) {
        draws.push('flushDraw');
        warningNonNut = true;
        for (const c of flushOuts) outSet.add(c);
      }
      if (strOuts.size >= 11) {
        draws.push('wrapStraight');
        for (const c of strOuts) outSet.add(c);
      } else if (strOuts.size >= 7) {
        draws.push('oesd');
        for (const c of strOuts) outSet.add(c);
      } else if (strOuts.size > 0) {
        draws.push('gutshot');
        for (const c of strOuts) outSet.add(c);
      }
      if (boatOuts.size > 0) {
        draws.push('boatOuts');
        for (const c of boatOuts) outSet.add(c);
      }
      if (nutLowOuts.size > 0) {
        draws.push('nutLowDraw');
        for (const c of nutLowOuts) outSet.add(c);
      }
    }

    return {
      outs: outSet.size,
      draws,
      hasNutFlushBlocker,
      isNutFlush,
      isNutLow,
      warningNonNut
    };
  }

  function isBoardWet(board) {
    if (board.length < 3) return 0;
    const sc = [0, 0, 0, 0];
    const ranks = [];
    for (const c of board) {
      sc[Core.suitOf(c)]++;
      ranks.push(Core.rankOf(c));
    }
    const maxSuit = Math.max(...sc);
    const uniq = [...new Set(ranks)].sort((a, b) => a - b);
    let conn = 0;
    for (let i = 1; i < uniq.length; i++) if (uniq[i] - uniq[i - 1] <= 2) conn++;
    let w = 0;
    if (maxSuit >= 3) w += 0.55;
    else if (maxSuit === 2) w += 0.25;
    w += Math.min(0.45, conn * 0.18);
    return Math.min(1, w);
  }

  function opponentAggressionScore(vs, oppSeat) {
    let agg = 0;
    for (const h of vs.history) {
      if (h.seat !== oppSeat) continue;
      if (h.action === 'bet' || h.action === 'raise' || h.action === 'allin') agg += (h.street === 'preflop' ? 2 : 1.5);
      else if (h.action === 'call') agg += 0.5;
    }
    return agg;
  }

  // CRN Monte Carlo Equity Estimator (strictly zero-peek, handles Hi-only AND Hi-Lo 8-or-Better!)
  function estimateEquity(hole, board, activeOppSeats, vs, samples, seed, opts) {
    const o = opts || {};
    const rules = vs.rules;
    const hiLo = Boolean(rules.hiLo);
    const holeCount = rules.holeCount || hole.length;
    const nOpps = activeOppSeats.length;
    if (nOpps === 0) return { equity: 1.0, highEq: 1.0, lowEq: hiLo ? 1.0 : 0 };

    const known = new Set([...hole, ...board]);
    const pool = [];
    for (let c = 0; c < 52; c++) if (!known.has(c)) pool.push(c);

    const rng = Core.makeRng(seed);
    const needBoard = 5 - board.length;
    const totalDraw = needBoard + nOpps * holeCount;
    const buf = pool.slice();
    const runBoard = new Array(5);
    for (let k = 0; k < board.length; k++) runBoard[k] = board[k];
    const oppHole = new Array(holeCount);

    const useRange = Boolean(o.rangeWeight);
    const oppAgg = activeOppSeats.map(s => (useRange ? opponentAggressionScore(vs, s) : 0));

    let totalW = 0;
    let totalEq = 0;
    let highEqSum = 0;
    let lowEqSum = 0;

    for (let iter = 0; iter < samples; iter++) {
      for (let i = 0; i < totalDraw && i < buf.length; i++) {
        const j = i + Math.floor(rng() * (buf.length - i));
        const t = buf[i]; buf[i] = buf[j]; buf[j] = t;
      }
      for (let k = 0; k < needBoard; k++) runBoard[board.length + k] = buf[k];

      let weight = 1.0;
      if (useRange) {
        let pIdx = needBoard;
        for (let oi = 0; oi < nOpps; oi++) {
          for (let h = 0; h < holeCount; h++) oppHole[h] = buf[pIdx++];
          if (oppAgg[oi] >= 2) {
            const ps = preflopStrength(oppHole, hiLo);
            weight *= (ps >= 58 ? 1.50 : ps >= 44 ? 0.85 : 0.22);
          } else if (oppAgg[oi] >= 1) {
            const ps = preflopStrength(oppHole, hiLo);
            weight *= (ps >= 45 ? 1.22 : 0.58);
          }
        }
      }

      const heroHi = Core.evaluateOmahaHighScore(hole, runBoard, hole.length, 5);
      const heroLo = hiLo ? Core.evaluateOmahaLowScore(hole, runBoard, hole.length, 5) : 0;

      let bestOppHi = -1;
      let hiTies = 0;
      let bestOppLo = 0;
      let loTies = 0;

      let idx = needBoard;
      for (let oi = 0; oi < nOpps; oi++) {
        for (let h = 0; h < holeCount; h++) oppHole[h] = buf[idx++];
        const oh = Core.evaluateOmahaHighScore(oppHole, runBoard, holeCount, 5);
        if (oh > bestOppHi) { bestOppHi = oh; hiTies = 1; }
        else if (oh === bestOppHi) hiTies++;

        if (hiLo) {
          const ol = Core.evaluateOmahaLowScore(oppHole, runBoard, holeCount, 5);
          if (ol > 0) {
            if (bestOppLo === 0 || ol < bestOppLo) { bestOppLo = ol; loTies = 1; }
            else if (ol === bestOppLo) loTies++;
          }
        }
      }

      const hiShare = heroHi > bestOppHi ? 1 : (heroHi === bestOppHi ? 1 / (hiTies + 1) : 0);
      totalW += weight;
      highEqSum += weight * hiShare;

      if (hiLo) {
        const anyLow = heroLo > 0 || bestOppLo > 0;
        if (!anyLow) {
          totalEq += weight * hiShare;
        } else {
          const loShare = heroLo === 0 ? 0
            : (bestOppLo === 0 || heroLo < bestOppLo) ? 1
            : (heroLo === bestOppLo ? 1 / (loTies + 1) : 0);
          lowEqSum += weight * loShare;
          totalEq += weight * (hiShare * 0.5 + loShare * 0.5);
        }
      } else {
        totalEq += weight * hiShare;
      }
    }

    return totalW > 0
      ? { equity: totalEq / totalW, highEq: highEqSum / totalW, lowEq: hiLo ? lowEqSum / totalW : 0 }
      : { equity: 0.5, highEq: 0.5, lowEq: 0 };
  }

  function isInPosition(vs, seat) {
    const n = vs.players.length;
    const alive = vs.players.filter(p => !p.folded && p.seat !== seat);
    if (!alive.length) return true;
    const dist = s => (s - vs.dealer - 1 + n) % n;
    const myDist = dist(seat);
    return alive.every(p => dist(p.seat) < myDist);
  }

  function positionBonus(vs, seat) {
    const n = vs.players.length;
    const d = (seat - vs.dealer + n) % n;
    if (n === 2) return d === 0 ? 0.06 : -0.02;
    if (d === 0) return 0.08;
    if (d === n - 1) return 0.05;
    if (d === 1) return -0.04;
    if (d === 2) return -0.02;
    return -0.03;
  }

  function clampRaise(legal, desired) {
    if (!legal.canBet && !legal.canRaise) return 0;
    if (!Number.isFinite(desired)) return legal.minTo;
    const v = Math.round(desired);
    if (v <= legal.minTo) return legal.minTo;
    if (v >= legal.maxTo) return legal.maxTo;
    return v;
  }

  function hasPreflopRaiseBy(vs, seat) {
    return vs.history.some(h => h.street === 'preflop' && h.seat === seat && (h.action === 'raise' || h.action === 'bet' || h.action === 'allin'));
  }

  function activeOpponents(vs, seat) {
    return vs.players.filter(p => p.seat !== seat && !p.folded).map(p => p.seat);
  }

  function calibrateWinRate(rawEquity, opponentLevel) {
    const lvl = Math.max(1, Math.min(6, Number(opponentLevel) || 4));
    const shift = (4 - lvl) * 0.032;
    return Math.max(0.02, Math.min(0.98, rawEquity + shift));
  }

  function chooseAction(vs, seat, level, opts) {
    const o = opts || {};
    const lvl = Math.max(1, Math.min(6, Number(level) || 4));
    const legal = vs.legal && vs.viewerSeat === seat ? vs.legal : Core.legalActions(vs, seat);
    const me = vs.players[seat];
    const hole = me.hole;
    const hiLo = Boolean(vs.rules.hiLo);
    const opps = activeOpponents(vs, seat);
    const pot = vs.pot;
    const callAmt = legal.callAmt;
    const potOdds = callAmt > 0 ? callAmt / (pot + callAmt) : 0;
    const spr = pot > 0 ? me.stack / pot : 20;
    const seed = o.seed != null ? o.seed : hashSeed(vs, seat);
    const rng = Core.makeRng(seed ^ (lvl * 0x9e3779b9));
    const ip = isInPosition(vs, seat);
    const posB = positionBonus(vs, seat);
    const street = vs.street;
    const isPreflop = street === 'preflop';
    const canRaiseNow = legal.canBet || legal.canRaise;
    const pStrength = hole.length >= 4 ? preflopStrength(hole, hiLo) : 50;

    // Sample counts scaled smoothly across L1..L6 (rangeWeight ON from L4+!)
    const samples = [0, 0, 0, 32, 96, 200, 360][lvl];
    const rangeWeight = lvl >= 4;

    let eqRes = { equity: 0.5, highEq: 0.5, lowEq: 0 };
    let drawInfo = { outs: 0, draws: [], hasNutFlushBlocker: false, isNutFlush: false, isNutLow: false, warningNonNut: false };

    if (hole.length >= 4) {
      if (isPreflop) {
        if (lvl <= 2) {
          const base = Math.max(0.10, Math.min(0.86, (pStrength / 100) * 0.78 + 0.14 - Math.min(0.20, (opps.length - 1) * 0.05)));
          eqRes = { equity: base, highEq: base, lowEq: hiLo ? base * 0.5 : 0 };
        } else {
          const mc = estimateEquity(hole, vs.board, opps, vs, Math.max(24, Math.round(samples * 0.55)), seed, {
            rangeWeight: lvl >= 4 && vs.currentBet > vs.bbAmt * 1.5
          });
          const heur = Math.max(0.10, Math.min(0.86, pStrength / 100 * 0.8 + 0.10 - Math.min(0.20, (opps.length - 1) * 0.05)));
          const blend = lvl >= 6 ? (mc.equity * 0.72 + heur * 0.28) : lvl >= 5 ? (mc.equity * 0.62 + heur * 0.38) : (mc.equity * 0.50 + heur * 0.50);
          eqRes = { equity: blend, highEq: mc.highEq, lowEq: mc.lowEq };
        }
      } else {
        drawInfo = analyzeOmahaDraws(hole, vs.board, hiLo);
        if (lvl <= 2) {
          const ev = Core.evaluateOmahaHigh(hole, vs.board);
          const base = Math.min(0.94, 0.16 + (ev ? ev.cat * 0.12 : 0) + drawInfo.outs * 0.012);
          eqRes = { equity: base, highEq: base, lowEq: hiLo && Core.evaluateOmahaLow(hole, vs.board) ? 0.5 : 0 };
        } else {
          eqRes = estimateEquity(hole, vs.board, opps, vs, samples, seed, { rangeWeight });
        }
      }
    }

    const equity = eqRes.equity;
    const drawBonus = (!isPreflop && vs.board.length < 5 && spr >= 2)
      ? Math.min(0.08, drawInfo.outs * 0.005 * (lvl >= 6 ? 1.05 : lvl >= 5 ? 0.90 : 0.72))
      : 0;
    // Key PLO principle: penalize calling big bets with non-nut flush / weak dominated draws!
    const nonNutWeight = lvl >= 6 ? 0.115 : lvl === 5 ? 0.095 : 0.055;
    const nonNutPenalty = (!isPreflop && drawInfo.warningNonNut && !drawInfo.isNutFlush && !drawInfo.isNutLow && callAmt > pot * 0.40)
      ? nonNutWeight
      : 0;
    const effEquity = Math.max(0.02, Math.min(0.99, equity + (ip ? 0.022 : -0.018) + drawBonus - nonNutPenalty));

    // ---- Level 1: Novice (over-calls, chases non-nuts, occasional random pot-bets) ----
    if (lvl === 1) {
      const r = rng();
      if (legal.canCheck) {
        if (canRaiseNow && r < 0.24) {
          const wild = r < 0.10 ? legal.maxTo : legal.minTo;
          return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, wild), equity, potOdds, drawInfo, reason: 'l1probe' };
        }
        return { action: 'check', amount: 0, equity, potOdds, drawInfo, reason: 'l1check' };
      }
      if (canRaiseNow && r < 0.14) {
        return { action: 'raise', amount: clampRaise(legal, legal.maxTo), equity, potOdds, drawInfo, reason: 'l1pot' };
      }
      if (legal.canFold && r < (equity < 0.36 ? 0.42 : 0.28)) {
        return { action: 'fold', amount: 0, equity, potOdds, drawInfo, reason: 'l1fold' };
      }
      return { action: 'call', amount: callAmt, equity, potOdds, drawInfo, reason: 'l1station' };
    }

    // ---- Level 2: Beginner (basic Omaha strength, still overvalues non-nut hands) ----
    if (lvl === 2) {
      const r = rng();
      if (legal.canCheck) {
        if (canRaiseNow && ((isPreflop && pStrength >= 66) || (!isPreflop && equity >= 0.56)) && r < 0.68) {
          return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, legal.halfPotTo || legal.minTo), equity, potOdds, drawInfo, reason: 'l2value' };
        }
        return { action: 'check', amount: 0, equity, potOdds, drawInfo, reason: 'l2check' };
      }
      if (canRaiseNow && ((isPreflop && pStrength >= 80) || (!isPreflop && equity >= 0.72)) && r < 0.55) {
        return { action: 'raise', amount: clampRaise(legal, legal.potRaiseTo || legal.maxTo), equity, potOdds, drawInfo, reason: 'l2raise' };
      }
      const l2Bar = isPreflop ? 0.34 : Math.max(0.28, potOdds * 1.05);
      if (legal.canFold && equity < l2Bar && callAmt > vs.bbAmt * 1.5) {
        return { action: 'fold', amount: 0, equity, potOdds, drawInfo, reason: 'l2fold' };
      }
      return { action: 'call', amount: callAmt, equity, potOdds, drawInfo, reason: 'l2call' };
    }

    // ---- Level 3: Solid fundamentals (basic pot odds + starting hands) ----
    if (lvl === 3) {
      if (isPreflop) {
        const thresh = 45 - (posB * 40) + Math.min(16, (vs.currentBet / Math.max(1, vs.bbAmt) - 1) * 4);
        if (legal.canCheck) {
          if (canRaiseNow && pStrength >= 68) return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, legal.potRaiseTo || vs.bbAmt * 3), equity, potOdds, drawInfo, reason: 'preflopOpen' };
          return { action: 'check', amount: 0, equity, potOdds, drawInfo, reason: 'checkOption' };
        }
        if (canRaiseNow && pStrength >= 75 && rng() < 0.65) {
          return { action: 'raise', amount: clampRaise(legal, legal.potRaiseTo || vs.currentBet * 2.5), equity, potOdds, drawInfo, reason: 'preflopRaise' };
        }
        if (pStrength >= thresh || callAmt <= pot * 0.22) {
          return { action: 'call', amount: callAmt, equity, potOdds, drawInfo, reason: 'preflopCall' };
        }
        return { action: 'fold', amount: 0, equity, potOdds, drawInfo, reason: 'preflopFold' };
      }
      if (legal.canCheck) {
        if (canRaiseNow && effEquity >= 0.64) {
          return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, pot * 0.55), equity, potOdds, drawInfo, reason: 'valueBet' };
        }
        return { action: 'check', amount: 0, equity, potOdds, drawInfo, reason: 'potControl' };
      }
      if (canRaiseNow && effEquity >= 0.78) {
        return { action: 'raise', amount: clampRaise(legal, vs.currentBet + pot * 0.65), equity, potOdds, drawInfo, reason: 'valueRaise' };
      }
      if (effEquity + 0.01 >= potOdds) {
        return { action: 'call', amount: callAmt, equity, potOdds, drawInfo, reason: 'potOddsCall' };
      }
      return { action: 'fold', amount: 0, equity, potOdds, drawInfo, reason: 'oddsFold' };
    }

    // ---- Levels 4–6: Human-Ceiling PLO/PLO8 Nut-Focused Range-Weighted Engine ----
    const wetness = isBoardWet(vs.board);
    const wasPFR = hasPreflopRaiseBy(vs, seat);
    const bluffFreq = lvl === 4 ? 0.08 : lvl === 5 ? 0.14 : 0.18;

    let exploitFoldBias = 0;
    let exploitValueBias = 0;
    if (lvl === 6 && opps.length === 1) {
      const opp = vs.players[opps[0]];
      if (opp.handsPlayed >= 4) {
        const vpip = opp.vpipCount / opp.handsPlayed;
        if (vpip > 0.60) { exploitValueBias = -0.05; exploitFoldBias = -0.03; }
        else if (vpip < 0.28) { exploitFoldBias = 0.06; }
      }
    }

    if (isPreflop) {
      const facingRaises = vs.currentBet > vs.bbAmt;
      const facing3Bet = vs.currentBet > vs.bbAmt * 3.5;

      if (!facingRaises) {
        // HU/late position steal gets sharper as tier rises; OOP stays disciplined!
        const openBase = hiLo ? 46 : (lvl === 4 ? 49 : lvl === 5 ? 44 : 41);
        const posSlope = lvl >= 6 ? 115 : lvl === 5 ? 105 : 85;
        const openCut = openBase - posB * posSlope;
        if (canRaiseNow && pStrength >= openCut) {
          const openTo = legal.isPotLimit
            ? Math.min(legal.potRaiseTo, Math.round(vs.bbAmt * (lvl >= 6 ? 2.5 : lvl === 5 ? 2.75 : 3.0)))
            : Math.round(vs.bbAmt * 2.6);
          return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, openTo), equity, potOdds, drawInfo, reason: 'preflopOpen' };
        }
        if (legal.canCheck) return { action: 'check', amount: 0, equity, potOdds, drawInfo, reason: 'checkOption' };
        if (pStrength >= openCut - (lvl >= 5 ? 10 : 7) || potOdds <= (lvl >= 5 ? 0.28 : 0.24)) {
          return { action: 'call', amount: callAmt, equity, potOdds, drawInfo, reason: 'limpCall' };
        }
        return { action: 'fold', amount: 0, equity, potOdds, drawInfo, reason: 'preflopFold' };
      }

      // Facing raise / 3-bet in Omaha: tighter defend for L4, wider IP defend & polar value 3-bets for L5/L6
      const threeBetCut = facing3Bet ? 84 : ((lvl === 4 ? 78 : lvl === 5 ? 73 : 69) - posB * 55);
      if (canRaiseNow && pStrength >= threeBetCut) {
        const sz = legal.isPotLimit ? legal.potRaiseTo : vs.currentBet * 2.8;
        return { action: 'raise', amount: clampRaise(legal, sz), equity, potOdds, drawInfo, reason: facing3Bet ? 'fourBet' : 'threeBet' };
      }
      const needEq = Math.max(0.24, potOdds - (ip ? (lvl >= 5 ? 0.035 : 0.015) : -0.015) + (facing3Bet ? 0.065 : (lvl === 4 ? 0.035 : 0.015)));
      if (effEquity >= needEq || (callAmt <= pot * 0.24 && pStrength >= 36)) {
        return { action: 'call', amount: callAmt, equity, potOdds, drawInfo, reason: 'preflopDefend' };
      }
      return { action: 'fold', amount: 0, equity, potOdds, drawInfo, reason: 'preflopFold' };
    }

    // ---- Postflop (Flop / Turn / River) ----
    if (legal.canCheck) {
      // L4 plays more passively (misses thin value); L5/L6 extract crisp value & protect wet boards!
      const valueBar = (street === 'river' ? (lvl >= 6 ? 0.56 : lvl === 5 ? 0.61 : 0.68) : (lvl >= 6 ? 0.58 : lvl === 5 ? 0.62 : 0.68)) + exploitValueBias;
      if (canRaiseNow && effEquity >= valueBar) {
        const frac = effEquity >= 0.84
          ? (street === 'river' ? (lvl >= 6 ? 0.82 : 0.68) : (wetness > 0.5 ? 0.78 : 0.56))
          : (street === 'flop' ? (wetness > 0.5 ? 0.54 : 0.34) : 0.48);
        return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, pot * frac), equity, potOdds, drawInfo, reason: 'valueBet' };
      }
      // Position C-Betting unlocked strongly at L5–L6
      if (canRaiseNow && street === 'flop' && wasPFR && lvl >= 5 && (ip || wetness < 0.42)) {
        const cbetProb = ip ? (wetness < 0.45 ? (lvl >= 6 ? 0.76 : 0.58) : (lvl >= 6 ? 0.48 : 0.32)) : 0.25;
        if (rng() < cbetProb && (effEquity >= 0.36 || drawInfo.draws.includes('nutFlushDraw'))) {
          return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, pot * (wetness < 0.45 ? 0.33 : 0.50)), equity, potOdds, drawInfo, reason: 'cbet' };
        }
      }
      // Semi-bluff strong nut draws (Nut Flush Draw)
      if (canRaiseNow && street !== 'river' && lvl >= 5 && drawInfo.draws.includes('nutFlushDraw') && (drawInfo.outs >= 12 || effEquity >= 0.42) && rng() < (lvl >= 6 ? 0.50 : 0.30)) {
        return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, pot * 0.52), equity, potOdds, drawInfo, reason: 'semiBluff' };
      }
      // Blocker River Bluff (Ace Nut Flush Blocker — L6 signature!)
      if (canRaiseNow && street === 'river' && lvl >= 6 && drawInfo.hasNutFlushBlocker && equity < 0.25 && rng() < bluffFreq * 0.90) {
        return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, pot * 0.66), equity, potOdds, drawInfo, reason: 'blockerBluff' };
      }
      return { action: 'check', amount: 0, equity, potOdds, drawInfo, reason: 'potControl' };
    }

    // Facing a Bet / Raise postflop
    const raiseThresh = (street === 'river' ? (lvl >= 6 ? 0.83 : lvl === 5 ? 0.86 : 0.90) : (lvl >= 6 ? 0.79 : lvl === 5 ? 0.83 : 0.88)) + exploitValueBias;
    if (canRaiseNow && effEquity >= raiseThresh) {
      const target = legal.isPotLimit ? (effEquity >= 0.88 ? legal.potRaiseTo : Math.min(legal.potRaiseTo, vs.currentBet + pot * 0.72)) : (vs.currentBet + pot * 0.75);
      if (spr <= 1.0 && effEquity >= 0.86 && legal.canAllIn) {
        return { action: 'allin', amount: legal.allInTo, equity, potOdds, drawInfo, reason: 'valueJam' };
      }
      return { action: 'raise', amount: clampRaise(legal, target), equity, potOdds, drawInfo, reason: 'valueRaise' };
    }
    if (canRaiseNow && lvl >= 6 && street === 'flop' && drawInfo.draws.includes('nutFlushDraw') && drawInfo.draws.includes('wrapStraight') && effEquity >= 0.48 && spr >= 2.4 && rng() < 0.18) {
      return { action: 'raise', amount: clampRaise(legal, Math.min(legal.potRaiseTo, vs.currentBet + pot * 0.68)), equity, potOdds, drawInfo, reason: 'semiBluffRaise' };
    }

    // L4 over-folds slightly vs bets; L5–L6 defend close to GTO pot odds (respecting non-nut trap penalty!)
    const bigBetTax = (callAmt > pot * 0.58) ? (lvl >= 6 ? 0.035 : lvl === 5 ? 0.045 : 0.07) : (lvl === 4 ? 0.03 : 0);
    const callThreshold = potOdds + exploitFoldBias + bigBetTax - (drawInfo.draws.includes('nutFlushDraw') && street !== 'river' ? 0.035 : 0);
    if (effEquity >= callThreshold) {
      return { action: 'call', amount: callAmt, equity, potOdds, drawInfo, reason: equity >= 0.45 ? 'bluffCatchOrValue' : 'potOddsCall' };
    }
    return { action: 'fold', amount: 0, equity, potOdds, drawInfo, reason: 'oddsFold' };
  }

  // Real-time evaluation payload for "◎ Eval"
  function evaluateVisible(vs, seat, opponentLevel, opts) {
    const o = opts || {};
    const me = vs.players[seat];
    if (!me || me.folded || !Array.isArray(me.hole) || me.hole.length < 4) return null;
    const hiLo = Boolean(vs.rules.hiLo);
    const opps = activeOpponents(vs, seat);
    const legal = vs.legal && vs.viewerSeat === seat ? vs.legal : Core.legalActions(vs, seat);
    const seed = o.seed != null ? o.seed : hashSeed(vs, seat);

    const eqRes = estimateEquity(me.hole, vs.board, opps, vs, vs.board.length === 5 ? 180 : 200, seed, { rangeWeight: true });
    const calibrated = calibrateWinRate(eqRes.equity, opponentLevel);
    const potOdds = legal.callAmt > 0 ? legal.callAmt / (vs.pot + legal.callAmt) : 0;
    const drawInfo = analyzeOmahaDraws(me.hole, vs.board, hiLo);
    const bestHigh = vs.board.length >= 3 ? Core.evaluateOmahaHigh(me.hole, vs.board) : null;
    const bestLow = (hiLo && vs.board.length >= 3) ? Core.evaluateOmahaLow(me.hole, vs.board) : null;
    const rec = chooseAction(vs, seat, 6, { seed });
    const evCall = legal.callAmt > 0 ? Math.round(eqRes.equity * (vs.pot + legal.callAmt) - legal.callAmt) : 0;

    return {
      seat,
      equity: eqRes.equity,
      highEq: eqRes.highEq,
      lowEq: eqRes.lowEq,
      calibratedWinRate: calibrated,
      opponentLevel: opponentLevel || 4,
      potOdds,
      callAmt: legal.callAmt,
      pot: vs.pot,
      maxPotRaiseTo: legal.maxTo,
      isPotLimit: Boolean(legal.isPotLimit),
      evCall,
      preflopScore: preflopStrength(me.hole, hiLo),
      outs: drawInfo.outs,
      draws: drawInfo.draws,
      hasNutFlushBlocker: drawInfo.hasNutFlushBlocker,
      warningNonNut: drawInfo.warningNonNut,
      bestHand: bestHigh,
      bestLow,
      lowPossible: hiLo ? Core.boardCanMakeLow(vs.board) : false,
      recommended: rec
    };
  }

  const api = {
    preflopStrength,
    analyzeOmahaDraws,
    isBoardWet,
    estimateEquity,
    calibrateWinRate,
    chooseAction,
    evaluateVisible
  };

  root.OmahaAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
