# `omaha` 專案規範與例外

- 本專案為撲克牌類家族第十七款作品「奧馬哈撲克（Omaha Poker：PLO / PLO Hi-Lo 8-or-Better / NLO / FLO / 5-Card PLO）」，嚴格遵守：
  1. `C:\projects\AGENTS.md`
  2. `C:\projects\webApp\webapp-kit\AGENTS.md`
  3. `C:\projects\webApp\webapp-kit\docs\POKER-GAME-SPEC.md`
  4. `C:\projects\webApp\webapp-kit\docs\KNOWLEDGE-POKER.md`
- **專案例外與技術邊界**：
  - `p2p-net.js`（頻道前綴 `taione-omh-`）排除於 `offline.html`，離線單檔僅提供單機／同機傳玩／題庫／牌譜／AI。
  - `offline.html` 保留 R042 `moreAppsLink` 單一白名單外連（僅點擊開啟，不預載）。
  - 錯誤逃生按鈕一律使用 `location.replace(location.href)`，禁止 `location.reload`。
  - 全介面純虛擬籌碼計分，歸零一鍵免費補充，禁止任何真錢、儲值或賭博導流。
  - 奧馬哈 2+3 鐵律：無論 4 張或 5 張底牌，牌力引擎一律恰好取 2 張底牌＋3 張公牌。
  - WSOP 底池限注最大加注公式：`maxRaiseTo = currentBet + (pot + callAmt)`（玩家本輪總投入額上限；新增籌碼額為 `callAmt + (pot + callAmt)`）。
- **開發與驗收指令**：
```powershell
node tools/prepare-preview.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs omaha
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs --deals 200
node tools/test-e2e-edge.mjs
```
