# Omaha Poker (`omaha`) `v001` — Quality Audit Report

> Audit date: 2026-12-25
> Scope: Initial build (`v001`), standalone local Git repository `C:\projects\webApp\omaha` (GitHub repo creation deferred during cooldown).

## Summary

| Gate / Check | Command | Result | Key Metrics |
| --- | --- | --- | --- |
| Static & `webapp-kit` Contract | `node --test tools/verify.mjs` | **PASS** | 16/16 passed (18 locales, zero duplicate IDs, terminology guards, offline HTML, SW allowlist, GoatCounter, R042, QrEncode, JS syntax) |
| Stability Linter | `node ..\webapp-kit\tools\stability-lint.mjs omaha` | **PASS** | **0 error(s), 0 warn(s)** |
| **Gate 1 — Differential Reference Model** | `node tools/test-differential.mjs` | **PASS** | 3,000 4-card High pairs (`C(4,2)×C(5,3)=60`), 1,000 5-card High pairs (`100` combos), 2,000 Hi-Lo 8-or-Better pairs; 4-heart board trap, Royal board trap, Wheel straight-flush + nut-low scoop, Pot-Limit math (`60`/`70`/`250`), Hi-Lo odd chip to High (`213 → 107/106`), no-low 100% High, multi-layer side pots + uncalled refund, Heads-Up SB/BTN, WSOP incomplete raise (`raiseId`), Fixed-Limit cap |
| **Gate 2 — Property-Based & Zero-Peek** | `node tools/test-properties.mjs` | **PASS** | 250 hands / 3,177 actions across `plo`, `plo8`, `nlo`, `flo`, `plo5` × 2–6 seats; zero-peek isolation, 52-card conservation, chip zero-sum mid/end hand, zero `-0`, immutable Undo snapshots, terminal lock, `OMAHA-RECORD v1` roundtrip (`plo8` + `plo5`), 10/10 puzzles unique & evaluable |
| **Gate 3 — Duplicate AI Calibration (L1–L6)** | `node tools/calibrate-levels.mjs --deals 300` | **PASS** | 300 duplicate pairs (600 hands/pair = 3,600 hands): `L2vL1 +176.8`, `L3vL2 +62.0`, `L4vL3 +55.6`, `L5vL4 +23.5`, `L6vL5 +4.5`, anchor `L6vL1 +371.0 BB/100`; **5/5 strictly monotonic**, **0 illegal bets**, P95 `[L1=0.2ms, L2=0.2ms, L3=0.4ms, L4=1.0ms, L5=1.9ms, L6=3.0ms]` |
| **Gate 4 — Targeted Mutation Testing** | `node tools/test-mutation.mjs` | **PASS** | **12/12 killed (100%)** inside isolated temp directory |
| **Gate 5 — Mental Poker SRA & P2P Adversarial** | `node tools/test-crypto-p2p.mjs` | **PASS** | 4-card 6-Max (29 cards) & 5-card 6-Max (35 cards) SRA Mode A + Mode B verified, 5/5 tamper attacks rejected, key handover OK, spectator redaction + `Array.isArray` guard on malformed `state_sync`/`omh_state` OK, prefix `taione-omh-` |
| **Gate 6b — Real Headless Edge CDP E2E** | `node tools/test-e2e-edge.mjs` | **PASS** | Desktop `1280×800` 0px overflow; Mobile `390×844` 0px overflow across all 4 tabs (`Table/Cards/Record/Eval`) + 5-Card PLO 0px overflow; `draftBet=250` preserved across tab switch; 2+3 trap highlight exact (2 hole + 3 board, NOT Flush); 4×13 blocker matrix (52 cells, hidden under curtain); `◎ Eval` auto-switches tab; QR `<svg>` 184×184; Undo/Forward/`OMAHA-RECORD v1` paste-import/Review→Summary/empty room code Toast; Dual-tab local P2P (`OM99`, 4 hole cards); `file://` `offline.html` OK; **0 console errors / exceptions** |

## Poker Constitution 10-Point Checklist

1. 2–6 dynamic seats (default 6-Max, incl. 2P Heads-Up) with 1–6 humans + AI Lv.1–6 fill: **PASS**
2. Pure casual virtual chips, free instant rebuy, zero real money/gambling links: **PASS**
3. Exact 2+3 evaluator + highlight, PLO exact Pot-Limit math, PLO8 Hi-Lo split/no-low/odd-chip, NLO/FLO/PLO5, WSOP incomplete raise & side pots: **PASS**
4. Undo rule (AI always allows; human-to-human request/accept/decline) & unified `↶ 悔棋 │ ↷ 前進`: **PASS**
5. Online P2P (4-char code + QR + 8 spectators redacted, Mental Poker SRA Mode A+B + post-hand proof, 90s reconnect, key handover): **PASS**
6. Zero-peek human-ceiling AI + `calibrate-levels.mjs` 5/5 monotonic: **PASS**
7. Live `◎ Eval` (2+3 High/Low, outs, nut/non-nut warning, blocker note, equity %, pot odds %, PLO max raise, `opponentLevel`) + `Cards` 4×13 blocker matrix: **PASS**
8. Rule variants optionized & full-chain synced (`OMAHA-RECORD v1`, share URL, puzzle URL, P2P, AI): **PASS**
9. Full action record, paste-restore, 10 classic Omaha puzzles w/ shareable QR links: **PASS**
10. Desktop dual-pane (`1280×800`) + Mobile full-viewport 4 tabs (`390×844`) + Pass & Play anti-peek curtain + 18 locales + `offline.html` + `v001 by TaiOne` (R042): **PASS**

## Known Limits / Pending Verification

- Real-device iPhone/iPad Safari & Android Chrome PWA install / safe-area top blur / touch ergonomics pending physical device testing.
- Live WebRTC over PeerJS Cloud (`wss://0.peerjs.com`) requires online HTTPS deployment; local E2E verified via same-browser `BroadcastChannel` transport (`OM99`).
- GitHub repository creation, Pages deployment, Local catalog sync, and `webApps` directory listing deferred per cooldown strategy (see `docs/HANDOFF.md`).
