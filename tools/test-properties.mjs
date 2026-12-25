// Gate 2: Property-Based Invariants, Zero-Peek Isolation, Puzzles & Record Roundtrip (Omaha)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Core = createRequire(import.meta.url)('../omaha-core.js');
const AI = createRequire(import.meta.url)('../omaha-ai.js');

const rng = Core.makeRng(20260717);
const presetList = ['plo', 'plo8', 'nlo', 'flo', 'plo5'];

let handsPlayed = 0;
let totalActions = 0;

for (const preset of presetList) {
  for (const n of [2, 3, 4, 5, 6]) {
    const base = Core.RULE_PRESETS[preset];
    const rules = Core.normalizeRules(Object.assign({}, base, {
      playerCount: n,
      anteEnabled: preset === 'plo8' && n === 4,
      anteAmt: 5,
      tourney: preset === 'plo' && n === 6,
      tourneyHandsPerLevel: 3
    }));
    let seats = Core.createSessionSeats(rules);
    for (let h = 1; h <= 10; h++) {
      let st = Core.startHand({ rules, handNumber: h, dealer: (h - 1) % n, seats, rng });
      const seenCards = new Set();
      for (const p of st.players) {
        if (!p.folded) {
          assert.equal(p.hole.length, rules.holeCount, `Expected ${rules.holeCount} hole cards`);
          for (const c of p.hole) {
            assert.ok(!seenCards.has(c), 'Duplicate hole card dealt');
            seenCards.add(c);
          }
        }
      }
      for (const c of st.fullBoard) {
        assert.ok(!seenCards.has(c), 'Board card collides with hole card');
        seenCards.add(c);
      }
      assert.equal(seenCards.size + st.deck.length, 52, '52-card deck conservation violated');

      const totalBuyIn = st.players.reduce((s, p) => s + p.buyIn, 0);
      const startSum = st.players.reduce((s, p) => s + p.startStack, 0);
      let checkedSnap = false;
      let guard = 0;

      while (!st.ended && guard++ < 220) {
        const s = st.turn;
        assert.ok(s >= 0 && s < n, 'Invalid active turn');
        const vs = Core.visibleState(st, s);
        assert.equal(vs.deck, undefined, 'visibleState leaked deck');
        assert.equal(vs.fullBoard, undefined, 'visibleState leaked fullBoard');
        for (const vp of vs.players) {
          if (vp.seat !== s && !vp.revealed) {
            assert.equal(vp.hole.length, 0, 'visibleState leaked hidden opponent hole cards');
          }
          assert.ok(!Object.is(vp.netChips, -0), 'netChips must never be -0');
        }

        const snap = Core.cloneState(st);
        const lvl = ((s + h) % 6) + 1;
        const move = AI.chooseAction(vs, s, lvl, { seed: h * 97 + totalActions });
        const nextSt = Core.applyAction(st, s, move.action, move.amount);
        if (!checkedSnap) {
          assert.equal(JSON.stringify(Core.visibleState(snap, s)), JSON.stringify(vs), 'applyAction mutated prior state!');
          checkedSnap = true;
        }
        const midSum = nextSt.ended
          ? nextSt.players.reduce((acc, p) => acc + p.stack, 0)
          : nextSt.players.reduce((acc, p) => acc + p.stack + p.totalContrib, 0);
        assert.equal(midSum, startSum, `Mid-hand chip leak (${preset} ${n}P h=${h})`);
        st = nextSt;
        totalActions++;
      }

      assert.equal(st.ended, true, `Hand did not terminate (${preset} ${n}P h=${h})`);
      assert.throws(() => Core.applyAction(st, 0, 'check'), /already ended/i, 'Terminal hand must reject with ended error');

      const endSum = st.players.reduce((acc, p) => acc + p.stack, 0);
      assert.equal(endSum, startSum, `End-hand chip conservation violated (${preset} ${n}P h=${h})`);
      const netSum = st.players.reduce((acc, p) => acc + (p.stack - p.buyIn), 0);
      assert.equal(netSum, 0, `Zero-sum netChips violated (net=${netSum}, buyIn=${totalBuyIn})`);

      const spec = Core.visibleState(st, -1);
      for (const sp of spec.players) {
        if (!st.revealedSeats.includes(sp.seat)) {
          assert.equal(sp.hole.length, 0, 'Spectator leaked non-revealed hole cards');
        }
      }
      seats = st.players;
      handsPlayed++;
    }
  }
}

// Record serialization & paste-restore roundtrip (BOTH 4-card PLO8 and 5-card PLO5!)
for (const preset of ['plo8', 'plo5']) {
  const rules = Core.normalizeRules(Object.assign({}, Core.RULE_PRESETS[preset], { playerCount: 4 }));
  let st = Core.startHand({ rules, dealer: 1, rng: Core.makeRng(preset === 'plo5' ? 888 : 555) });
  for (let k = 0; k < 5 && !st.ended; k++) {
    const leg = Core.legalActions(st, st.turn);
    st = Core.applyAction(st, st.turn, leg.canCheck ? 'check' : 'call');
  }
  const txt = Core.serializeRecord(st, { hidePrivate: false });
  assert.match(txt, /^OMAHA-RECORD v1/);
  const parsed = Core.parseRecord(txt);
  assert.equal(parsed.appliedActions, parsed.totalActions, `${preset} record actions must replay cleanly`);
  assert.equal(parsed.state.street, st.street);
  assert.equal(parsed.rules.holeCount, rules.holeCount);
  assert.equal(parsed.rules.hiLo, rules.hiLo);
  assert.equal(Core.totalPotAmount(parsed.state.players), Core.totalPotAmount(st.players));
}

// All 10 puzzles load, have NO duplicate cards, and respond cleanly to evaluation
assert.equal(Core.PUZZLES.length, 10);
for (const pz of Core.PUZZLES) {
  const loaded = Core.loadPuzzleState(pz.id);
  assert.ok(loaded && loaded.state, `Puzzle ${pz.id} failed to load`);
  const allUsed = [...loaded.state.players.flatMap(p => p.hole), ...loaded.state.board];
  assert.equal(new Set(allUsed).size, allUsed.length, `Puzzle ${pz.id} has duplicate cards!`);
  const vs = Core.visibleState(loaded.state, 0);
  const ev = AI.evaluateVisible(vs, 0, 6, { seed: 12345 });
  assert.ok(ev && Number.isFinite(ev.equity) && ev.equity >= 0 && ev.equity <= 1, `Puzzle ${pz.id} eval failed`);
  assert.equal(loaded.state.players[0].hole.length, loaded.state.rules.holeCount);
}

console.log(`PASS properties: hands=${handsPlayed}, actions=${totalActions}, zero-peek=OK, chip-zero-sum=OK, deck52=OK, record-roundtrip(plo8+plo5)=OK, puzzles=10/10`);
