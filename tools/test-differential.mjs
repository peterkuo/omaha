// Gate 1: Independent Reference Model Differential Verification (Omaha Poker)
// Verifies strict 2+3 Omaha High (C(4,2)*C(5,3)=60 and C(5,2)*C(5,3)=100) and
// Omaha Hi-Lo 8-or-Better Low against a completely independent brute-force reference model,
// plus 4-flush trap, Pot-Limit math, Hi-Lo splits/odd chips/no-low scoops, Side Pots,
// Uncalled Refunds, Heads-Up rules, Incomplete Raise (raiseId), and Fixed-Limit cap.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Core = createRequire(import.meta.url)('../omaha-core.js');

// ---- Completely independent brute-force 2+3 reference evaluator ----
const refRank = id => (id % 13 === 0 ? 14 : (id % 13) + 1);
const refLowRank = id => (id % 13) + 1;
const refSuit = id => Math.floor(id / 13);

function refEval5High(five) {
  const ranks = five.map(refRank).sort((a, b) => b - a);
  const suits = five.map(refSuit);
  const isFlush = suits.every(s => s === suits[0]);
  const uniq = [...new Set(ranks)].sort((a, b) => b - a);
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (uniq[0] - uniq[4] === 4) straightHigh = uniq[0];
    else if (uniq.join(',') === '14,5,4,3,2') straightHigh = 5;
  }
  const freq = new Map();
  for (const r of ranks) freq.set(r, (freq.get(r) || 0) + 1);
  const groups = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);

  if (isFlush && straightHigh) return [8, straightHigh, 0, 0, 0, 0];
  if (groups[0][1] === 4) return [7, groups[0][0], groups[1][0], 0, 0, 0];
  if (groups[0][1] === 3 && groups[1][1] === 2) return [6, groups[0][0], groups[1][0], 0, 0, 0];
  if (isFlush) return [5, ...ranks];
  if (straightHigh) return [4, straightHigh, 0, 0, 0, 0];
  if (groups[0][1] === 3) return [3, groups[0][0], groups[1][0], groups[2][0], 0, 0];
  if (groups[0][1] === 2 && groups[1][1] === 2) return [2, groups[0][0], groups[1][0], groups[2][0], 0, 0];
  if (groups[0][1] === 2) return [1, groups[0][0], groups[1][0], groups[2][0], groups[3][0], 0];
  return [0, ...ranks];
}

function refEval5Low(five) {
  const rs = five.map(refLowRank);
  if (rs.some(r => r > 8)) return null;
  if (new Set(rs).size !== 5) return null;
  return rs.sort((a, b) => b - a); // compare lexicographically; smaller wins
}

function cmpArr(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

function refOmahaHigh(hole, board) {
  let best = null;
  let comboCount = 0;
  for (let i = 0; i < hole.length - 1; i++) {
    for (let j = i + 1; j < hole.length; j++) {
      for (let a = 0; a < board.length - 2; a++) {
        for (let b = a + 1; b < board.length - 1; b++) {
          for (let c = b + 1; c < board.length; c++) {
            comboCount++;
            const t = refEval5High([hole[i], hole[j], board[a], board[b], board[c]]);
            if (!best || cmpArr(t, best) > 0) best = t;
          }
        }
      }
    }
  }
  return { best, comboCount };
}

function refOmahaLow(hole, board) {
  let best = null;
  for (let i = 0; i < hole.length - 1; i++) {
    for (let j = i + 1; j < hole.length; j++) {
      for (let a = 0; a < board.length - 2; a++) {
        for (let b = a + 1; b < board.length - 1; b++) {
          for (let c = b + 1; c < board.length; c++) {
            const t = refEval5Low([hole[i], hole[j], board[a], board[b], board[c]]);
            if (t && (!best || cmpArr(t, best) < 0)) best = t;
          }
        }
      }
    }
  }
  return best;
}

const rng = Core.makeRng(20261225);
const deck = Core.deckForRules();

// 1. Differential 4-card Omaha High: 3,000 random pairs (C(4,2)*C(5,3) = 60 combos)
let pairs4 = 0;
for (let i = 0; i < 3000; i++) {
  const sh = Core.shuffleDeck(deck, rng);
  const h1 = sh.slice(0, 4), h2 = sh.slice(4, 8), b = sh.slice(8, 13);
  const s1 = Core.evaluateOmahaHighScore(h1, b);
  const s2 = Core.evaluateOmahaHighScore(h2, b);
  const r1 = refOmahaHigh(h1, b);
  const r2 = refOmahaHigh(h2, b);
  assert.equal(r1.comboCount, 60);
  assert.equal(Math.sign(s1 - s2), Math.sign(cmpArr(r1.best, r2.best)), `4-card High mismatch #${i}`);
  const ev1 = Core.evaluateOmahaHigh(h1, b);
  assert.equal(ev1.bestHoleCards.length, 2);
  assert.equal(ev1.bestBoardCards.length, 3);
  assert.equal(cmpArr(refEval5High(ev1.bestCards), r1.best), 0, `4-card bestCards mismatch #${i}`);
  pairs4++;
}

// 2. Differential 5-card Omaha High: 1,000 random pairs (C(5,2)*C(5,3) = 100 combos)
let pairs5 = 0;
for (let i = 0; i < 1000; i++) {
  const sh = Core.shuffleDeck(deck, rng);
  const h1 = sh.slice(0, 5), h2 = sh.slice(5, 10), b = sh.slice(10, 15);
  const s1 = Core.evaluateOmahaHighScore(h1, b);
  const s2 = Core.evaluateOmahaHighScore(h2, b);
  const r1 = refOmahaHigh(h1, b);
  const r2 = refOmahaHigh(h2, b);
  assert.equal(r1.comboCount, 100);
  assert.equal(Math.sign(s1 - s2), Math.sign(cmpArr(r1.best, r2.best)), `5-card High mismatch #${i}`);
  pairs5++;
}

// 3. Differential Omaha Hi-Lo 8-or-Better Low: 2,000 random pairs
let lowPairs = 0;
for (let i = 0; i < 2000; i++) {
  const sh = Core.shuffleDeck(deck, rng);
  const h1 = sh.slice(0, 4), h2 = sh.slice(4, 8), b = sh.slice(8, 13);
  const l1 = Core.evaluateOmahaLowScore(h1, b);
  const l2 = Core.evaluateOmahaLowScore(h2, b);
  const r1 = refOmahaLow(h1, b);
  const r2 = refOmahaLow(h2, b);
  assert.equal(Boolean(l1), Boolean(r1), `Low qualification mismatch #${i}`);
  assert.equal(Boolean(l2), Boolean(r2), `Low qualification2 mismatch #${i}`);
  if (r1 && r2) {
    assert.equal(Math.sign(l1 - l2), Math.sign(cmpArr(r1, r2)), `Low compare mismatch #${i}`);
  }
  if (l1) {
    const loObj = Core.evaluateOmahaLow(h1, b);
    assert.equal(loObj.bestHoleCards.length, 2);
    assert.equal(loObj.bestBoardCards.length, 3);
    assert.ok(refEval5Low(loObj.bestCards), 'Low bestCards must qualify 8-or-better');
  }
  lowPairs++;
}

// 4. CLASSIC 2+3 IRON LAW TRAP TESTS
// 4a. Four hearts on board, hero holds ONLY ONE heart (HA) -> MUST NOT be a flush!
{
  const hole = ['HA', 'SK', 'DQ', 'CJ'].map(Core.parseCard);
  const board = ['HK', 'H7', 'H5', 'H2', 'S9'].map(Core.parseCard);
  const ev = Core.evaluateOmahaHigh(hole, board);
  assert.notEqual(ev.baseCat, 5, '1 heart in hand + 4 hearts on board MUST NOT make a flush!');
  assert.notEqual(ev.baseCat, 8, 'Must NOT make a straight flush either!');
}
// 4b. Three hearts on board, hero holds TWO hearts -> MUST make a flush!
{
  const hole = ['HA', 'H3', 'DQ', 'CJ'].map(Core.parseCard);
  const board = ['HK', 'H7', 'H5', 'S2', 'C9'].map(Core.parseCard);
  const ev = Core.evaluateOmahaHigh(hole, board);
  assert.equal(ev.baseCat, 5, '2 hearts in hand + 3 hearts on board MUST make a flush!');
}
// 4c. Playing the board straight/royal is forbidden! Four spades to a Royal on board + 1 spade in hand != Royal Flush!
{
  const hole = ['SA', 'D2', 'D3', 'C4'].map(Core.parseCard);
  const board = ['SK', 'SQ', 'SJ', 'ST', 'H9'].map(Core.parseCard);
  const ev = Core.evaluateOmahaHigh(hole, board);
  assert.notEqual(ev.cat, 9, 'Only 1 spade in hole CANNOT make a Royal Flush using 4 board spades!');
}
// 4d. Low hand with only 1 low card in hand + 4 low cards on board -> NO qualifying low!
{
  const hole = ['CA', 'SK', 'DQ', 'CJ'].map(Core.parseCard);
  const board = ['D2', 'H3', 'S4', 'C5', 'H9'].map(Core.parseCard);
  assert.equal(Core.evaluateOmahaLow(hole, board), null, 'Need 2 distinct low cards in hole for 8-low!');
}
// 4e. Wheel Straight Flush + Nut Low SCOOP!
{
  const hole = ['HA', 'H2', 'CK', 'DK'].map(Core.parseCard);
  const board = ['H3', 'H4', 'H5', 'ST', 'CJ'].map(Core.parseCard);
  const hi = Core.evaluateOmahaHigh(hole, board);
  const lo = Core.evaluateOmahaLow(hole, board);
  assert.equal(hi.baseCat, 8);
  assert.equal(hi.ranks[0], 5);
  assert.equal(lo.isWheel, true);
  assert.equal(lo.label, '5-4-3-2-A');
}
// 4f. T-rank normalization parseCard check
assert.equal(Core.parseCard('CT'), Core.parseCard('C10'));
assert.equal(Core.parseCard('TS'), Core.parseCard('S10'));

// 5. Pot-Limit Exact Math (WSOP/PokerStars formula: maxRaiseTo = currentBet + pot + callAmt)
{
  const rules2 = Core.normalizeRules({ limitType: 'pot', holeCount: 4, playerCount: 2, sb: 10, bb: 20 });
  const st2 = Core.startHand({ rules: rules2, dealer: 0, rng: Core.makeRng(9) });
  // Preflop HU: pot=30, SB(0) has streetBet=10, currentBet=20, callAmt=10 -> potAfterCall=40 -> maxRaiseTo = 20 + 40 = 60!
  const leg2 = Core.legalActions(st2, 0);
  assert.equal(leg2.maxTo, 60, 'HU PLO SB max open raise must be 60');
  assert.equal(leg2.potRaiseTo, 60);

  const rules6 = Core.normalizeRules({ limitType: 'pot', holeCount: 4, playerCount: 6, sb: 10, bb: 20 });
  const st6 = Core.startHand({ rules: rules6, dealer: 0, rng: Core.makeRng(10) });
  // Preflop 6-Max: pot=30, UTG(3) streetBet=0, callAmt=20 -> potAfterCall=50 -> maxRaiseTo = 20 + 50 = 70!
  const leg6 = Core.legalActions(st6, 3);
  assert.equal(leg6.maxTo, 70, '6-Max PLO UTG max open raise must be 70 (3.5 BB)');

  // Puzzle 7: Flop pot=100, villain bets 50 (total pot=150), hero callAmt=50 -> potAfterCall=200 -> maxRaiseTo = 50 + 200 = 250!
  const pz7 = Core.loadPuzzleState('p7-plo-pot-math');
  const legPz7 = Core.legalActions(pz7.state, 0);
  assert.equal(legPz7.maxTo, 250, 'Pot 100 + Bet 50 => max raise TO must be 250');
}

// 6. Hi-Lo 8-or-Better Split Pot, Odd-Chip to HIGH Half, & No-Low High Takes 100%!
{
  const rules = Core.normalizeRules({ limitType: 'no', hiLo: true, holeCount: 4, playerCount: 2, sb: 10, bb: 20 });
  // 6a. Odd pot 201 (stack 100 + ante 1 -> let's put 100 vs 100 + 1? Use 3 players where folded P2 posted 1 ante -> pot=201!)
  const rulesOdd = Core.normalizeRules({ limitType: 'no', hiLo: true, holeCount: 4, playerCount: 3, sb: 10, bb: 20, anteEnabled: true, anteAmt: 1 });
  let st = Core.startHand({
    rules: rulesOdd, dealer: 0,
    seats: [
      { seat: 0, name: 'High', isAI: false, aiLevel: 4, stack: 100, buyIn: 100 },
      { seat: 1, name: 'Low', isAI: true, aiLevel: 4, stack: 100, buyIn: 100 },
      { seat: 2, name: 'Fold', isAI: true, aiLevel: 4, stack: 100, buyIn: 100 }
    ],
    presetHands: [
      ['SK', 'HK', 'SQ', 'HQ'].map(Core.parseCard), // High: Full House KKK-22 (no low)
      ['SA', 'D2', 'C9', 'D9'].map(Core.parseCard), // Low: 5-4-3-2-A Wheel
      ['CJ', 'HJ', 'CT', 'HT'].map(Core.parseCard)  // Folds after posting 1 ante + 20 BB? Wait seat 2 is BB! Make seat 0 fold or put ante on 0!
    ],
    presetBoard: ['CK', 'D3', 'S4', 'H5', 'S2'].map(Core.parseCard)
  });
  // Actually dealer=0, SB=1, BB=2, UTG=0! Make seat 2 Low, seat 1 Fold (posts 10 SB + 1 ante = 11 -> odd pot 101+101+11 = 213)!
  st = Core.startHand({
    rules: rulesOdd, dealer: 0,
    seats: [
      { seat: 0, name: 'High', isAI: false, aiLevel: 4, stack: 101, buyIn: 101 },
      { seat: 1, name: 'Fold', isAI: true, aiLevel: 4, stack: 101, buyIn: 101 },
      { seat: 2, name: 'Low', isAI: true, aiLevel: 4, stack: 101, buyIn: 101 }
    ],
    presetHands: [
      ['SK', 'HK', 'SQ', 'HQ'].map(Core.parseCard), // High: Set/FullHouse K-K-K-7-7
      ['CJ', 'HJ', 'CT', 'HT'].map(Core.parseCard), // Folds SB
      ['SA', 'D2', 'C9', 'D9'].map(Core.parseCard)  // Low: 5-4-3-2-A wheel (and Straight!)
    ],
    presetBoard: ['CK', 'D3', 'S4', 'H5', 'S5'].map(Core.parseCard) // Board has pair 5s + 3,4 -> High gets Full House K-K-K-5-5! Low gets 5-4-3-2-A? No, board has 3,4,5 (pair 5s), distinct <=8 = 3,4,5 -> + A,2 = 5-4-3-2-A!
  });
  // Turn order 3P preflop dealer=0: UTG(0), SB(1), BB(2)
  st = Core.applyAction(st, 0, 'allin'); // 101 in
  st = Core.applyAction(st, 1, 'fold');  // 11 dead money
  st = Core.applyAction(st, 2, 'call');  // 101 in -> total pot = 213 (ODD!)
  assert.equal(st.ended, true);
  assert.equal(st.players[0].stack, 107, 'WSOP PLO8: odd chip (213 -> 107 vs 106) MUST go to HIGH half!');
  assert.equal(st.players[2].stack, 106, 'LOW half receives floor(213/2) = 106!');
  assert.equal(st.players[1].stack, 90);

  // 6b. No qualifying low board (K-Q-J-9-8) -> High takes 100%!
  let stNoLow = Core.startHand({
    rules, dealer: 0,
    seats: [
      { seat: 0, name: 'High', isAI: false, aiLevel: 4, stack: 100, buyIn: 100 },
      { seat: 1, name: 'LowTry', isAI: true, aiLevel: 4, stack: 100, buyIn: 100 }
    ],
    presetHands: [
      ['SA', 'CA', 'S7', 'D7'].map(Core.parseCard),
      ['HA', 'D2', 'C3', 'H4'].map(Core.parseCard)
    ],
    presetBoard: ['CK', 'HQ', 'DJ', 'S9', 'D8'].map(Core.parseCard)
  });
  stNoLow = Core.applyAction(stNoLow, 0, 'allin');
  stNoLow = Core.applyAction(stNoLow, 1, 'call');
  assert.equal(stNoLow.players[0].stack, 200, 'When NO low qualifies, HIGH winner MUST take 100% of the pot!');
  assert.equal(stNoLow.players[1].stack, 0);
}

// 7. Multi-layer Side Pots + Uncalled Refund + Folded Dead Money
{
  const rules = Core.normalizeRules({ limitType: 'no', holeCount: 4, playerCount: 4, sb: 10, bb: 20 });
  const seats = [
    { seat: 0, name: 'A', isAI: false, aiLevel: 4, stack: 100, buyIn: 100 },
    { seat: 1, name: 'B', isAI: true, aiLevel: 4, stack: 300, buyIn: 300 },
    { seat: 2, name: 'C', isAI: true, aiLevel: 4, stack: 600, buyIn: 600 },
    { seat: 3, name: 'D', isAI: true, aiLevel: 4, stack: 50, buyIn: 50 }
  ];
  let st = Core.startHand({
    rules, dealer: 0, seats,
    presetHands: [
      ['SA', 'DA', 'C3', 'D3'].map(Core.parseCard), // A: Quads A (best)
      ['HK', 'CK', 'C4', 'D4'].map(Core.parseCard), // B: Full House K-K-K-A-A
      ['HQ', 'CQ', 'C5', 'D5'].map(Core.parseCard), // C: Full House Q-Q-Q-A-A
      ['C7', 'D6', 'S7', 'H6'].map(Core.parseCard)  // D: all-in 50
    ],
    presetBoard: ['CA', 'HA', 'SK', 'SQ', 'D2'].map(Core.parseCard)
  });
  st = Core.applyAction(st, 3, 'allin'); // 50
  st = Core.applyAction(st, 0, 'allin'); // 100
  st = Core.applyAction(st, 1, 'allin'); // 300
  st = Core.applyAction(st, 2, 'allin'); // 600 -> uncalled 300 refunded!
  assert.equal(st.players[0].stack, 350);
  assert.equal(st.players[1].stack, 400);
  assert.equal(st.players[2].stack, 300);
  assert.equal(st.players[3].stack, 0);
  assert.deepEqual(st.uncalledRefund, { seat: 2, amount: 300 });
}

// 8. Heads-Up SB/BTN rules + Incomplete Raise (raiseId) + Fixed-Limit Cap
{
  const rulesHU = Core.normalizeRules({ limitType: 'no', holeCount: 4, playerCount: 2, sb: 10, bb: 20 });
  let stHU = Core.startHand({ rules: rulesHU, dealer: 0, rng: Core.makeRng(77) });
  assert.equal(stHU.sbSeat, 0);
  assert.equal(stHU.bbSeat, 1);
  assert.equal(stHU.turn, 0);
  stHU = Core.applyAction(stHU, 0, 'call');
  stHU = Core.applyAction(stHU, 1, 'check');
  assert.equal(stHU.street, 'flop');
  assert.equal(stHU.turn, 1);

  const rulesInc = Core.normalizeRules({ limitType: 'no', holeCount: 4, playerCount: 3, sb: 10, bb: 20 });
  let stInc = Core.startHand({
    rules: rulesInc, dealer: 0,
    seats: [
      { seat: 0, name: 'BTN', isAI: false, aiLevel: 4, stack: 500, buyIn: 500 },
      { seat: 1, name: 'SB', isAI: true, aiLevel: 4, stack: 500, buyIn: 500 },
      { seat: 2, name: 'BB', isAI: true, aiLevel: 4, stack: 90, buyIn: 90 }
    ],
    rng: Core.makeRng(42)
  });
  stInc = Core.applyAction(stInc, 0, 'raise', 60);
  stInc = Core.applyAction(stInc, 1, 'call');
  stInc = Core.applyAction(stInc, 2, 'allin'); // 90 -> delta 30 < 40 incomplete raise!
  assert.equal(Core.legalActions(stInc, 0).canRaise, false, 'Incomplete raise must NOT re-open raising!');
  assert.throws(() => Core.applyAction(stInc, 0, 'raise', 160));

  const rulesFL = Core.normalizeRules({ limitType: 'fixed', holeCount: 4, playerCount: 2, sb: 10, bb: 20, limitCap: 4 });
  let stFL = Core.startHand({ rules: rulesFL, dealer: 0, rng: Core.makeRng(12) });
  stFL = Core.applyAction(stFL, 0, 'raise', 40);
  stFL = Core.applyAction(stFL, 1, 'raise', 60);
  stFL = Core.applyAction(stFL, 0, 'raise', 80);
  stFL = Core.applyAction(stFL, 1, 'raise', 100);
  assert.equal(Core.legalActions(stFL, 0).canRaise, false, 'Fixed-Limit cap must stop raises at 4');
}

console.log(`PASS differential: pairs4=${pairs4}, pairs5=${pairs5}, lowPairs=${lowPairs}, trap2plus3=OK, pot_limit=OK, hilo_odd_high=OK, hilo_nolow=OK, sidepots=OK, incomplete_raise=OK, headsup=OK, fixed_limit=OK`);
