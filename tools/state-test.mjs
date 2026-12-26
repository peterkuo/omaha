// Headless 1,000-game stability stress test for Omaha Poker (tools/state-test.mjs)
// Uses shared-invariants.mjs across all 5 variants (PLO / PLO8 / NLO / FLO / PLO5) and 2-6 seats.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../omaha-core.js');
const AI = require('../omaha-ai.js');
const P2P = require('../p2p-net.js');

const PRESETS = ['plo', 'plo8', 'nlo', 'flo', 'plo5'];
const PLAYER_COUNTS = [2, 3, 4, 5, 6];
const SECRET_KEYS = [
  'hole', 'holeCards', 'hand', 'seed', 'deck',
  'fullBoard', 'boardHidden', 'proof', 'lastReqIds',
  'undoStack', 'redoStack', 'wall', 'stock'
];

// ---- Targeted regression checks for bugs caught in the 7-point audit ----
function runTargetedEdgeChecks() {
  // 1. Short-stack blind Pot-Limit must never produce minTo > maxTo
  {
    const rules = Core.normalizeRules({ ...Core.RULE_PRESETS.plo, playerCount: 3, sb: 10, bb: 20 });
    const seats = Core.createSessionSeats(rules).map((s, i) => ({
      ...s,
      stack: i === 1 ? 4 : i === 2 ? 6 : 2000,
      buyIn: i === 1 ? 4 : i === 2 ? 6 : 2000
    }));
    const st = Core.startHand({ rules, dealer: 0, seats, rng: Core.makeRng(123) });
    const leg = Core.legalActions(st, st.turn);
    if (leg.canBet || leg.canRaise) {
      assert.ok(leg.minTo <= leg.maxTo, `PLO short-stack minTo (${leg.minTo}) > maxTo (${leg.maxTo})`);
      assert.ok(leg.minTo > st.currentBet, `minTo must exceed currentBet`);
    }
  }

  // 2. NaN / Infinity / boolean / empty-string bet amounts MUST be rejected
  {
    const st = Core.startHand({
      rules: Core.normalizeRules({ ...Core.RULE_PRESETS.plo, playerCount: 2 }),
      dealer: 0,
      rng: Core.makeRng(77)
    });
    for (const bad of [NaN, Infinity, -Infinity, '', false, true, 'abc']) {
      assert.throws(() => Core.applyAction(st, st.turn, 'raise', bad), /Invalid raise size/i);
    }
  }

  // 3. Falsy 0 seat vs invalid viewerSeat types (false / '' / NaN / 0.5)
  {
    const st = Core.startHand({
      rules: Core.normalizeRules({ ...Core.RULE_PRESETS.plo, playerCount: 2 }),
      dealer: 0,
      rng: Core.makeRng(88)
    });
    const v0 = Core.visibleState(st, 0);
    assert.equal(v0.viewerSeat, 0);
    assert.equal(v0.players[0].hole.length, 4);
    assert.equal(v0.players[1].hole.length, 0);
    for (const badSeat of [null, undefined, false, '', NaN, 0.5, -1, 2]) {
      const vb = Core.visibleState(st, badSeat);
      assert.equal(vb.viewerSeat, -1, `Bad viewerSeat ${String(badSeat)} must map to spectator (-1)`);
      assert.equal(vb.players[0].hole.length, 0);
      assert.equal(vb.players[1].hole.length, 0);
    }
  }

  // 4. Terminal reqId idempotency & stale seq/epoch guard MUST run before 'Hand already ended'
  {
    let st = Core.startHand({
      rules: Core.normalizeRules({ ...Core.RULE_PRESETS.plo, playerCount: 2 }),
      dealer: 0,
      rng: Core.makeRng(99)
    });
    const finalReq = 'term_req_1';
    const preSeq = st.seq;
    st = Core.applyAction(st, st.turn, 'fold', 0, { reqId: finalReq });
    assert.equal(st.ended, true);
    const dupTerm = Core.applyAction(st, 0, 'fold', 0, { reqId: finalReq });
    assert.equal(dupTerm, st, 'Duplicate reqId on ended hand must return same state without throwing');
    const staleTerm = Core.applyAction(st, 0, 'fold', 0, { seq: preSeq });
    assert.equal(staleTerm, st, 'Stale seq on ended hand must be ignored without throwing');
    assert.throws(() => Core.applyAction(st, 0, 'fold', 0, { reqId: 'new_req_after_end' }), /already ended/i);
  }

  // 5. P2P filterSpectatorMessage strips all side channels & handles malformed payloads
  {
    assert.equal(P2P.filterSpectatorMessage({ type: 'omh_state', state: { players: null } }), null);
    const dirty = {
      type: 'omh_state',
      state: {
        ended: false,
        board: null,
        deck: [1, 2],
        fullBoard: [3, 4, 5, 6, 7],
        boardHidden: [8, 9],
        seed: 42,
        proof: { secret: 'key' },
        undoStack: [{}],
        redoStack: [{}],
        lastReqIds: ['r1'],
        privateHole: [10],
        revealedSeats: [],
        players: [
          { seat: 0, hole: [0, 13, 26, 39], revealed: false },
          { seat: 1, hole: [1, 14, 27, 40], revealed: false }
        ]
      }
    };
    const clean = P2P.filterSpectatorMessage(dirty);
    for (const k of ['deck', 'fullBoard', 'boardHidden', 'seed', 'proof', 'undoStack', 'redoStack', 'lastReqIds', 'privateHole']) {
      assert.equal(clean.state[k], undefined, `Spectator filter leaked ${k}`);
    }
    assert.deepEqual(clean.state.board, []);
    assert.deepEqual(clean.state.players[0].hole, []);
    assert.deepEqual(clean.state.players[1].hole, []);
  }

  // 6. Sanitize/visibleState deep-clones winners so UI cannot mutate core state
  {
    let st = Core.startHand({
      rules: Core.normalizeRules({ ...Core.RULE_PRESETS.plo, playerCount: 2 }),
      dealer: 0,
      rng: Core.makeRng(101)
    });
    st = Core.applyAction(st, st.turn, 'fold');
    const vs = Core.visibleState(st, 0);
    vs.winners[0].pots.push('MUTATED');
    assert.ok(!st.winners[0].pots.includes('MUTATED'), 'visibleState winners mutation leaked into core state');
  }
}

runTargetedEdgeChecks();

const adapter = {
  createGame(seed) {
    const preset = PRESETS[seed % PRESETS.length];
    const playerCount = PLAYER_COUNTS[Math.floor(seed / PRESETS.length) % PLAYER_COUNTS.length];
    const rules = Core.normalizeRules({
      ...Core.RULE_PRESETS[preset],
      playerCount,
      anteEnabled: seed % 4 === 0,
      anteAmt: seed % 4 === 0 ? 5 : 0,
      tourney: seed % 5 === 0,
      tourneyHandsPerLevel: 4
    });
    const handNumber = (seed % 12) + 1;
    const dealer = seed % playerCount;
    return Core.startHand({ rules, handNumber, dealer, rng: Core.makeRng(seed * 7919 + 17) });
  },

  isGameOver(state) {
    return Boolean(state.ended);
  },

  getCurrentActor(state) {
    return state.turn;
  },

  getTotalResources(state) {
    const stacks = state.players.reduce((sum, p) => sum + p.stack, 0);
    if (state.ended) return stacks;
    const inPot = state.players.reduce((sum, p) => sum + p.totalContrib, 0);
    return stacks + inPot;
  },

  generateRandomAction(state, actorId, seed) {
    const rng = Core.makeRng(seed * 131 + 7);
    const leg = Core.legalActions(state, actorId);
    const r = rng();
    // Mix AI-guided moves and wild random legal moves (including all-in / min / pot raises)
    if (r < 0.25) {
      const vs = Core.visibleState(state, actorId);
      const lvl = (seed % 6) + 1;
      const mv = AI.chooseAction(vs, actorId, lvl, { seed });
      return { seat: actorId, action: mv.action, amount: mv.amount };
    }
    const choices = [];
    if (leg.canFold) choices.push({ seat: actorId, action: 'fold', amount: 0 });
    if (leg.canCheck) choices.push({ seat: actorId, action: 'check', amount: 0 });
    if (leg.canCall) choices.push({ seat: actorId, action: 'call', amount: leg.callAmt });
    if (leg.canBet || leg.canRaise) {
      const kind = leg.canBet ? 'bet' : 'raise';
      choices.push({ seat: actorId, action: kind, amount: leg.minTo });
      choices.push({ seat: actorId, action: kind, amount: leg.maxTo });
      const mid = leg.minTo + Math.floor(rng() * (leg.maxTo - leg.minTo + 1));
      choices.push({ seat: actorId, action: kind, amount: mid });
      if (leg.canAllIn) choices.push({ seat: actorId, action: 'allin', amount: leg.allInTo });
    }
    assert.ok(choices.length > 0, `No legal action for seat ${actorId} in street ${state.street}`);
    return choices[Math.floor(rng() * choices.length)];
  },

  applyAction(state, payload) {
    const meta = {};
    if (payload.reqId !== undefined) meta.reqId = payload.reqId;
    if (payload.seq !== undefined) meta.seq = payload.seq;
    if (payload.controllerEpoch !== undefined) meta.controllerEpoch = payload.controllerEpoch;
    return Core.applyAction(state, payload.seat, payload.action, payload.amount, meta);
  },

  simulateReconnectTakeover(state, actorId) {
    const next = Core.cloneState(state);
    next.controllerEpoch = (state.controllerEpoch || 0) + 1;
    if (next.players[actorId]) {
      next.players[actorId].isAI = !next.players[actorId].isAI;
    }
    // Verify stale controllerEpoch command is rejected without mutating state
    const staleTry = Core.applyAction(next, actorId, 'fold', 0, {
      controllerEpoch: Math.max(0, next.controllerEpoch - 1)
    });
    assert.equal(staleTry, next, '[#3 真人/AI 切換] 舊 controllerEpoch 指令未被丟棄');
    return next;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, actorId) {
    const vs = Core.visibleState(state, actorId);
    assert.equal(vs.deck, undefined, 'visibleState leaked deck');
    assert.equal(vs.fullBoard, undefined, 'visibleState leaked fullBoard');
    assert.equal(vs.lastReqIds, undefined, 'visibleState leaked lastReqIds');
    const revealedSet = new Set(Array.isArray(state.revealedSeats) ? state.revealedSeats : []);
    for (const p of vs.players) {
      if (p.seat !== actorId) {
        if (!state.ended) {
          assert.equal(p.hole.length, 0, `Mid-hand leak for seat ${p.seat}`);
        } else if (!p.revealed && !revealedSet.has(p.seat)) {
          assert.equal(p.hole.length, 0, `Unrevealed showdown leak for seat ${p.seat}`);
        }
      }
    }
    // Also cross-check P2P spectator message filter
    const spec = P2P.filterSpectatorMessage({ type: 'omh_state', state: Core.cloneState(state) });
    assert.equal(spec.state.deck, undefined, 'filterSpectatorMessage leaked deck');
    assert.equal(spec.state.fullBoard, undefined, 'filterSpectatorMessage leaked fullBoard');
    assert.equal(spec.state.lastReqIds, undefined, 'filterSpectatorMessage leaked lastReqIds');
    for (const p of spec.state.players) {
      if (!p.revealed && !revealedSet.has(p.seat)) assert.equal(p.hole.length, 0, 'filterSpectatorMessage leaked unrevealed hole');
    }
    // Shared Invariants.checkInfoIsolation does not exempt legitimately revealed showdown cards
    if (vs.ended) {
      return {
        ...vs,
        players: vs.players.map(p => (p.seat !== actorId && (p.revealed || revealedSet.has(p.seat)) ? { ...p, hole: [] } : p))
      };
    }
    return vs;
  },

  deriveUIState(state, actorId) {
    const vs = Core.visibleState(state, actorId);
    if (!vs.ended && actorId >= 0 && vs.players[actorId]?.hole.length >= 2 && vs.board.length >= 3) {
      Core.evaluateOmahaHigh(vs.players[actorId].hole, vs.board);
      if (vs.rules.hiLo) Core.evaluateOmahaLow(vs.players[actorId].hole, vs.board);
    }
    return {
      pot: vs.pot,
      street: vs.street,
      turn: vs.turn,
      pos: Core.seatPositions(vs.players.length, vs.dealer)
    };
  },

  checkCustomInvariants(state) {
    // Deck 52-card conservation (no duplicates across holes, fullBoard, deck)
    const seen = new Set();
    for (const p of state.players) {
      assert.ok(Number.isInteger(p.stack) && p.stack >= 0, `Negative or non-integer stack: ${p.stack}`);
      assert.ok(Number.isInteger(p.totalContrib) && p.totalContrib >= 0, `Invalid totalContrib: ${p.totalContrib}`);
      assert.ok(!Object.is(p.stack, -0), 'stack must not be -0');
      for (const c of p.hole) {
        assert.ok(!seen.has(c), `Duplicate card ${c} in hole`);
        seen.add(c);
      }
    }
    for (const c of state.fullBoard) {
      assert.ok(!seen.has(c), `Duplicate card ${c} in fullBoard`);
      seen.add(c);
    }
    for (const c of state.deck) {
      assert.ok(!seen.has(c), `Duplicate card ${c} in deck`);
      seen.add(c);
    }
    assert.equal(seen.size, 52, `Deck card count expected 52, got ${seen.size}`);

    // Pot-limit / legal range invariant while hand is active
    if (!state.ended) {
      const leg = Core.legalActions(state, state.turn);
      if (leg.canBet || leg.canRaise) {
        assert.ok(leg.minTo <= leg.maxTo, `Broken bet range: minTo=${leg.minTo} > maxTo=${leg.maxTo}`);
        assert.ok(leg.minTo > state.currentBet, `minTo=${leg.minTo} <= currentBet=${state.currentBet}`);
      }
    } else {
      assert.equal(state.turn, -1, 'Ended hand must have turn === -1');
      assert.ok(Array.isArray(state.winners) && state.winners.length >= 1, 'Ended hand must have >= 1 winner');
    }
  },

  cleanup() {
    if (typeof globalThis.gc === 'function') globalThis.gc();
  }
};

// Also ensure zero-leak spectator isolation via shared Invariants helper on sample game
{
  const g = adapter.createGame(100);
  const vs = adapter.sanitizeStateForPlayer(g, 0);
  Invariants.checkInfoIsolation(vs, 0, SECRET_KEYS);
}

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 300,
  baseSeed: 2026,
  secretKeys: SECRET_KEYS,
  maxHeapGrowthMB: 50,
  label: 'omaha'
});
