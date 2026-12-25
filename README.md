# Omaha Poker

Live website: https://peterkuo.github.io/omaha/ *(pending GitHub repo creation after cooldown)*
Public directory: https://peterkuo.github.io/webApps/

Free, zero-dependency casual **Omaha Poker** web app for 2–6 players (default 6-Max, including 2-player Heads-Up). Play with **virtual chips only** (instant free rebuy when busted, zero real money or gambling links).

## Highlights

- **Strict 2+3 Omaha Evaluator & Visual Highlight**: Every hand uses **exact 2 hole cards + 3 community board cards** (`C(4,2) × C(5,3) = 60` combinations in 4-card Omaha; `C(5,2) × C(5,3) = 100` in 5-Card PLO). Cards actually used for your best High / Low hand are highlighted right on the table.
- **Variants (All Full-Chain Synced)**:
  - **PLO** (Pot-Limit Omaha, default)
  - **PLO Hi-Lo 8-or-Better** (Split Pot: 5 distinct cards ≤ 8 with A=1; odd chip to High half; High wins 100% if no qualifying low)
  - **No-Limit Omaha (NLO)** & **Fixed-Limit Omaha (FLO)**
  - **5-Card PLO** (5 hole cards, still strictly 2+3!)
  - Stack depth (50 / 100 / 200 BB), Ante, Tournament escalating blinds, Auto-muck
- **WSOP Accuracy**: Exact Pot-Limit max raise (`maxRaiseTo = currentBet + pot + callAmt`), WSOP incomplete all-in raise (`raiseId`), multi-layer side pots, uncalled bet refunds, and clockwise odd-chip splits.
- **Calibrated Lv.1–Lv.6 AI & Live `◎ Eval`**: Zero-peek strict `visibleState` isolation, double-suited / rundown / A-2 scoop preflop modeling, nut-flush draw & wrap outs, CRN Monte Carlo equity, opponent range weighting (Lv.4+), and non-nut trap warnings.
- **4×13 Blocker Matrix (`Cards` tab)**: Track your hole cards, community board, and revealed showdown cards to spot PLO nut blockers (auto-hidden under Pass & Play curtain and spectator mode).
- **10 Classic Omaha Puzzles & `OMAHA-RECORD v1`**: Includes 4-heart board trap, nut flush + wrap, non-nut paired-board fold, PLO8 scoop & no-low board, exact pot-limit math, quartering risk, blocker bluff-catch, and 5-Card PLO wrap — shareable by URL or SVG QR code, plus full export/paste-restore hand records.
- **Zero-Trust Online P2P**: 4-character room code, QR join link, up to 8 read-only spectators (strictly redacted), **257-bit SRA Mental Poker** (Mode A private 4/5-card deal + Mode B progressive Flop/Turn/River flips + post-hand proof verification), 90s reconnect window, and voluntary key handover to AI.
- **Desktop Dual-Pane & Mobile 4-Tab Layout**: Single-page dual-pane on desktop (`1280×800`); full-viewport table + 4 lightweight bottom tabs (`Table / Cards / Record / Eval`) and quick action bar on mobile (`390×844`).
- **18 Languages & Offline HTML**: Automatic first-language detection (falling back to English), 4 felt themes, 4-color colorblind-friendly suits, and portable `offline.html` (`Ctrl+S` / `⌘S`).

## Install & Offline Use

- **iPhone / iPad (Safari)**: Open the live URL, tap **Share** → **Add to Home Screen** → **Add**. Installed apps use manual updates inside **?**.
- **Android (Chrome)**: Open the **⋮** menu and choose **Install** or **Add to Home screen**.
- **Offline HTML**: Press `Ctrl+S` / `⌘S` or tap **Download offline HTML** in **?**. Offline copies never auto-update and exclude online P2P (`p2p-net.js`).

## Privacy & License

- All stats, settings, and hands stay local in your browser (`localStorage` wrapped safely).
- Online page views on `https://peterkuo.github.io/omaha/` are counted minimally via GoatCounter (`https://taione.goatcounter.com/count`) with path/title only (never query params, rooms, cards, or offline files).
- Pure casual virtual chips — no real money, deposits, or gambling links.
- Authored by **TaiOne** ("I write under the pen name TaiOne, which sounds like Taiwan.") under the [MIT License](./LICENSE).

## Development & Verification

```powershell
node tools/gen-icons.mjs
node tools/prepare-preview.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs --deals 200
node tools/test-e2e-edge.mjs
```
