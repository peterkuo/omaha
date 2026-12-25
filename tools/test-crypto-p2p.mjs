// Gate 5: Mental Poker (SRA 257-bit Q_p) + P2P Spectator Redaction & Handover Adversarial Test
// Verifies Mode A (4-card PLO & 5-card PLO5 private hole cards) + Mode B (progressive Flop/Turn/River).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const MP = createRequire(import.meta.url)('../mental-poker.js');
const P2P = createRequire(import.meta.url)('../p2p-net.js');

// 1. 4-Card PLO 6-Max: 6*4 = 24 private hole cards + 5 public flips = 29 distinct cards
{
  const seats = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'];
  const proto = MP.runFullProtocol(seats, { deckSize: 52, handSize: 4 });
  const hands = proto.dealHands();
  const seen = new Set();
  for (const pid of seats) {
    assert.equal(hands[pid].length, 4);
    for (const c of hands[pid]) { assert.ok(!seen.has(c)); seen.add(c); }
  }
  const board = [0, 1, 2, 3, 4].map(() => proto.flipNextPublicCard());
  for (const f of board) {
    assert.ok(f && f.card >= 0 && f.card < 52);
    assert.ok(!seen.has(f.card), 'Board collided with private hole card');
    seen.add(f.card);
  }
  assert.equal(seen.size, 29);
  const verify = MP.verifyProofBundle(proto.buildProofBundle());
  assert.equal(verify.ok, true);
  assert.equal(verify.checks.deckCompleteAndUnique, true);
}

// 2. 5-Card PLO 6-Max: 6*5 = 30 private hole cards + 5 public flips = 35 distinct cards
{
  const seats = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'];
  const proto = MP.runFullProtocol(seats, { deckSize: 52, handSize: 5 });
  const hands = proto.dealHands();
  const seen = new Set();
  for (const pid of seats) {
    assert.equal(hands[pid].length, 5);
    for (const c of hands[pid]) { assert.ok(!seen.has(c)); seen.add(c); }
  }
  for (let b = 0; b < 5; b++) {
    const f = proto.flipNextPublicCard();
    assert.ok(!seen.has(f.card)); seen.add(f.card);
  }
  assert.equal(seen.size, 35);
  assert.equal(MP.verifyProofBundle(proto.buildProofBundle()).ok, true);
}

// 3. Adversarial Tamper Detection (5 attacks ALL rejected)
{
  const proto = MP.runFullProtocol(['host', 'guest'], { deckSize: 52, handSize: 4 });
  const goodProof = proto.buildProofBundle();

  const badPrime = structuredClone(goodProof);
  badPrime.primeHex = '1'.repeat(64);
  assert.equal(MP.verifyProofBundle(badPrime).ok, false);

  const badShuffle = structuredClone(goodProof);
  badShuffle.shuffleTranscript[1][0] = badShuffle.shuffleTranscript[1][1];
  assert.equal(MP.verifyProofBundle(badShuffle).ok, false);

  const badKey = structuredClone(goodProof);
  badKey.participants[0].cardKeys[0].d = badKey.participants[0].cardKeys[1].d;
  assert.equal(MP.verifyProofBundle(badKey).ok, false);

  const badRelock = structuredClone(goodProof);
  badRelock.relockTranscript[2][3] = badRelock.relockTranscript[2][4];
  assert.equal(MP.verifyProofBundle(badRelock).ok, false);

  const badInit = structuredClone(goodProof);
  badInit.initialDeck[0] = '2';
  assert.equal(MP.verifyProofBundle(badInit).ok, false);
}

// 4. Voluntary leave key handover bundle allows remaining board flips without stuck table
{
  const proto = MP.runFullProtocol(['p0', 'p1', 'p2'], { deckSize: 52, handSize: 4 });
  const unrevealed = proto.plan.publicStock.slice(0, 5);
  const bundle = MP.exportRemainingKeys(proto.participants[1], unrevealed);
  const aiSub = { playerId: 'ai1', deckSize: 52, cardKeys: [] };
  MP.importSeatKeys(aiSub, bundle);
  const lookup = MP.buildCardLookup(52);
  for (const slot of unrevealed) {
    const dList = [
      proto.participants[0].cardKeys[slot].d,
      aiSub.cardKeys[slot].d,
      proto.participants[2].cardKeys[slot].d
    ];
    const card = MP.unsealSlotCard(proto.relockedDeck, slot, dList, lookup);
    assert.ok(card >= 0 && card < 52);
  }
}

// 5. Spectator redaction + Array.isArray guard on state_sync / omh_state
{
  assert.equal(P2P.PEER_PREFIX, 'taione-omh-');
  assert.equal(P2P.MAX_SPECTATORS, 8);
  assert.equal(P2P.RECONNECT_WINDOW_MS, 90000);
  assert.equal(P2P.filterSpectatorMessage({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
  assert.notEqual(P2P.filterSpectatorMessage({ type: 'mp_card_key', scope: 'public', d: 'abc' }), null);
  assert.equal(P2P.filterSpectatorMessage({ type: 'omh_private_hole', hole: [0, 1, 2, 3] }), null);
  assert.equal(P2P.filterSpectatorMessage({ type: 'mp_key_handover', keys: {} }), null);

  const filtered = P2P.filterSpectatorMessage({
    type: 'omh_state',
    state: {
      revealedSeats: [1],
      board: null, // malformed hidden array resilience check!
      deck: [10, 11, 12],
      fullBoard: [1, 2, 3, 4, 5],
      players: [
        { seat: 0, hole: [0, 13, 26, 39], revealed: false },
        { seat: 1, hole: [2, 15, 28, 41], revealed: true }
      ]
    }
  });
  assert.equal(filtered.state.deck, undefined);
  assert.equal(filtered.state.fullBoard, undefined);
  assert.deepEqual(filtered.state.board, []);
  assert.deepEqual(filtered.state.players[0].hole, []);
  assert.equal(filtered.state.players[0].holeCount, 4);
  assert.deepEqual(filtered.state.players[1].hole, [2, 15, 28, 41]);
}

console.log('PASS crypto-p2p: sra-plo4(6P)=OK, sra-plo5(6P)=OK, tamper-reject=5/5, handover=OK, spectator-redact=OK, prefix=taione-omh-');
