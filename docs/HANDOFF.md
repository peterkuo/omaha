# 專案交接（`omaha`）

## 目標與使用情境
- 撲克牌類家族第 17 款作品：**奧馬哈撲克（Omaha Poker：Pot-Limit Omaha / PLO、PLO Hi-Lo 8-or-Better、No-Limit Omaha、Fixed-Limit Omaha、5-Card PLO）**。
- 支援 2～6 人動態座位（含 2 人單挑 Heads-Up，預設 6-Max），1～6 位真人＋AI 補滿，純虛擬籌碼休閒娛樂（歸零一鍵免費補充）。

## 使用者已確認的偏好、專案例外及原因
- 嚴格遵守 `POKER-GAME-SPEC.md` 10 項憲法核對清單與 `KNOWLEDGE-POKER.md` 全部前 16 款避坑。
- 本次採 **GitHub 建倉冷卻策略**：僅完成獨立本機 Git 初始提交（`main` 分支、工作區乾淨），**暫不執行 `gh repo create`**，留待總控窗口冷卻期結束後統一補建倉推送與同步 `webApps`。
- 專案例外：
  - `p2p-net.js`（頻道前綴 `taione-omh-`）排除於 `offline.html`，離線單檔支援單機／同機傳玩／題庫／牌譜／AI。
  - `offline.html` 保留 R042 `moreAppsLink` 單一白名單外連（不預載）。

## 檔案分工、資料保存、版本與快取機制
- **核心與 AI**：`omaha-core.js`（嚴格 2+3 組合評估、Hi-Lo 8-or-Better、WSOP 底池限注、邊池與不足額加注、`OMAHA-RECORD v1`、10 題經典題庫）、`omaha-ai.js`（零偷窺、雙同花/連張/A-2 起手評估、堅果優勢與非堅果懲罰、CRN 蒙地卡羅、L4+ `rangeWeight`、L6 阻擋牌詐唬與剝削）。
- **家族共用四件套**：`poker-cards.js`、`mental-poker.js`（257-bit SRA，Mode A 發 4/5 張底牌＋Mode B 逐街翻 Flop/Turn/River＋局後驗牌）、`p2p-net.js`（前綴 `taione-omh-`、`filterSpectatorMessage`、`Array.isArray` 防護）、`qr.js`。
- **介面與離線**：`index.html`、`style.css`（桌機單頁雙欄＋手機 390×844 底部 4 輕分頁 `牌桌 / 記牌 / 紀錄 / 評估`＋2+3 高亮框＋4×13 阻擋牌矩陣）、`app.js`、`locales.js`（18 語系）、`version.js`（`v001`）、`sw.js`、`site.js`、`download.js`、`versions.js`、`offline.html`。
- **資料保存**：透過 `try/catch` 安全包裝存取瀏覽器本地儲存鍵 `omaha:state:v1`（含 `schemaVersion: 1`，單／多人戰績分離、隨時可歸零）。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產出獨立 `offline.html`（內嵌 CSS/JS/18 語系/MIT 授權，排除 `site.js`/`download.js`/`versions.js`/`p2p-net.js`）。
- 全部圖示（`icons/app-180.png`、`192`、`512`）與 SVG 牌面皆由專案內程式自行產生，零外部 CDN／圖片。
- 授權：MIT License © 2026 TaiOne。

## 本次更新的通用偏好與範本同步狀態
- 已完整對齊 `C:\projects\AGENTS.md`、`webApp/AGENTS.md`、`webapp-kit/AGENTS.md`、`START.md`、`design.md`、`publishing.md`、`languages.md`、`legal.md`、`TASTE.md`、`POKER-GAME-SPEC.md`、`KNOWLEDGE-POKER.md`（檢查日期：2026-12-25）。
- 已套用 `chinese-poker` 回饋之「杜絕死按鈕」規範：點 `◎ 評估` 自動切換評估分頁、結算復盤後出現「查看結算」、空房號加入／觀戰彈 Toast、手機牌桌提供快捷工具條。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- Local 測試清單（`catalog.local`）：尚未登記（冷卻期未啟動外部發布流程）。
- GitHub 公開目錄（`webApps`）：待冷卻結束補建倉推送後同步（`tools/directory-names.json` 已填妥 18 語系，`en="Omaha Poker"`, `fr="Poker Omaha"`, `tr="Omaha Pokeri"` 均不與代號同名）。

## 本機預覽、測試、建置及發布指令
```powershell
Set-Location C:\projects\webApp\omaha
node tools/gen-icons.mjs
node tools/prepare-preview.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs omaha
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs --deals 300
node tools/test-e2e-edge.mjs
```

### ❄️ 冷卻期結束後一鍵補發布指令（總控窗口執行）
```powershell
Set-Location C:\projects\webApp\omaha
gh repo create peterkuo/omaha --public --source=. --remote=origin --description "Free casual 2-6 player Omaha Poker (PLO / PLO Hi-Lo / NLO / FLO / 5-Card PLO) with strict 2+3 evaluator, blocker matrix, Lv.1-6 AI, 10 puzzles, zero-trust Mental Poker P2P, and offline HTML." --push
gh api -X POST repos/peterkuo/omaha/pages -f source[branch]=main -f source[path]=/
node C:\projects\webApp\webapp-kit\tools\catalog.mjs --add omaha "奧馬哈撲克"
# 待 Pages 部署完成並核對 https://peterkuo.github.io/omaha/ 後：
node C:\projects\webApp\webapp-kit\tools\publish-app.mjs omaha --sync --queue
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 狀態：**僅本機 Git 初始提交（`main` 分支）**，尚未建立 GitHub 遠端與 Pages（預計：`https://github.com/peterkuo/omaha`、`https://peterkuo.github.io/omaha/`）。

## 如何查核線上版本與本機待發布內容
- 正式站尚未建立；本機可查 `git log -1 --oneline` 與 `version.js`（`v001`）。

## 統計、搜尋驗證及索引狀態
- `site.js` 已配置 GoatCounter 端點 `https://taione.goatcounter.com/count`（僅正式站 `/omaha/` 觸發，不含查詢參數／房號／牌面／離線檔）。
- Google Search Console 尚未設定（待正式站上線後視需求配置）。

## 已測項目與結果、實機待測項目
- 已測全過（詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)）：
  - `verify.mjs`：16/16 PASS
  - `stability-lint omaha`：0 error(s), 0 warn(s)
  - G1 `test-differential.mjs`：PASS（6,000 組隨機 2+3 高/低牌差分＋4 張同花陷阱＋PLO 精確算池＋Hi-Lo 奇數籌碼歸高牌＋無低牌高牌全拿＋邊池＋WSOP 不足額加注）
  - G2 `test-properties.mjs`：PASS（250 手／3,177 步動作、zero-peek、籌碼零和、52 張守恆、`OMAHA-RECORD v1` 往返、10/10 題庫無重複牌）
  - G3 `calibrate-levels.mjs --deals 300`：PASS（3,600 手複式輪換，5/5 單調遞增、`L6vL1=+371.0 BB/100`、0 非法下注、L6 P95=`3.0ms`）
  - G4 `test-mutation.mjs`：PASS（12/12 killed, 100%）
  - G5 `test-crypto-p2p.mjs`：PASS（4/5 張 6-Max SRA、5/5 竄改偵測、交棒、觀戰紅線、`state_sync` 防護）
  - G6b `test-e2e-edge.mjs`：PASS（桌機 `1280×800` 與手機 `390×844` 皆 0px 溢出、4 分頁保留 `draftBet=250`、5-Card PLO 手機 0px 溢出、2+3 亮框、4×13 矩陣 52 格＋遮罩隱藏、QR 184×184、雙分頁 P2P `OM99`、`file://` 離線單檔、0 console error）
- 實機待測項目：iPhone/iPad Safari 與 Android Chrome 安裝至主畫面、頂端安全區清晰度、實體觸控手感與跨裝置 PeerJS WebRTC 連線。

## 2026-12-26 七點式穩定性 QA 審查與千局壓測驗收
- **修復 Bug 數（最小局部 Diff，共 8 項）**：
  1. `omaha-core.js` `applyAction`：補齊 `NaN`/`Infinity`/`boolean`/`''` 下注金額拒絕與 `Number.isInteger(seat)` 防護，避免 `NaN` 穿透破壞籌碼守恆。
  2. `omaha-core.js` `applyAction`：於終局判斷前補上 `reqId` 冪等（`lastReqIds` 上限 128）、單調 `seq` 亂序丟棄與 `controllerEpoch` 過期防護。
  3. `omaha-core.js` `legalActions`：修復短籌碼盲注下底池限注 `maxTo < minTo` 壞區間（`maxTo > currentBet && minTo > maxTo` 時收斂 `minTo = maxTo`）。
  4. `omaha-core.js` `visibleState`：`viewerSeat` 改用 `Number.isInteger` 嚴格判別並深拷貝 `winners` 內層陣列（防止 UI 突變核心狀態）。
  5. `omaha-ai.js` `clampRaise`：補上 `Number.isFinite(desired)` 防護。
  6. `p2p-net.js` `filterSpectatorMessage`：`omh_state`/`state_sync` 的 `players` 非陣列時改回 `null`，並補濾 `seed`/`undoStack`/`redoStack`/`lastReqIds`/`privateHole` 與局中 `proof`。
  7. `app.js` `onPeerLeave` 斷線逾時計時器：原直接設 `state.ended = true` 會跳過結算令底池籌碼蒸發且未驗 `(handNumber, controllerEpoch)`；改為核對 `(handNumber, controllerEpoch)` 後安全交棒 AI 並廣播重排程。
  8. `app.js` 集中式 `cleanup()`、`stopP2P()` 與 P2P 狀態同步：離房重設 `mySeat`/`p2pIsHost`/`seatPeers`/`p2pSyncedSeq`/`p2pSyncedHand`/遠端 AI 席位（保留 `modeDialog` 切 `local` 時不覆蓋）；`startNewHand`/`loadPuzzle`/`ioImportBtn` 補清理與 `controllerEpoch` 遞增、`executeUndo`/`handleForward` 遞增 `seq`/`controllerEpoch`、客端驗 `(handNumber, seq)`、匯出牌譜遮罩／P2P 下啟用 `hidePrivate`；`performAction` 附帶 `reqId`/`seq`/`controllerEpoch`。
- **驗證結果**：
  - `node tools/state-test.mjs`：`PASS: [omaha] 1000 games, 0 errors`（涵蓋 PLO/PLO8/NLO/FLO/PLO5 與 2–6 人桌、10% 重複 `reqId`、10% 舊 `seq`、5% 斷線重連 `controllerEpoch` 切換、每 5 步序列化往返與資訊隔離、52 張與籌碼守恆、每 100 局記憶體檢查＋6 項針對性回歸斷言）
  - `node tools/offline.mjs`：已重建
  - `node --test tools/verify.mjs`：16/16 PASS
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\omaha`：0 error(s), 0 warn(s)
  - `test-differential.mjs` / `test-properties.mjs` / `test-crypto-p2p.mjs` / `test-mutation.mjs`（12/12 killed）：全數 PASS
- `[KNOWN_BUGS_CANDIDATE]` [斷線逾時跳過結算與短籌碼底池上限反轉] P2P 斷線逾時計時器不可直接設 `state.ended=true`（會跳過結算／退池令底池籌碼蒸發），須綁定 `(handNumber, controllerEpoch)` 並交棒 AI 或走統一結算；且上限型下注（如 Pot-Limit）若 `maxTo < minTo` 而 `maxTo > currentBet`，須收斂 `minTo = maxTo` 避免死區間。

## 2026-12-26 產品評審團 REVIEW.md 修繕（`v002`）
- **修繕摘要**：
  1. **攤牌不遮 2+3 亮框＋顯示贏家底牌**：將 `#handResult` 改為非遮斷式底部浮動結算卡（移除全桌半透明黑幕），於 `#resultWinners` 每列補出贏家亮出的 4/5 張迷你底牌，攤牌同時看清桌上 2+3 金／青亮框與對手手牌。
  2. **防誤觸保護（R099）**：牌局進行中點擊 `#newHandBtn` / `#mNewBtn` 或點擊 `#resetScoreBtn` 採 3.5 秒二段確認態（`.confirm-armed`＋Toast 提示），避免手滑清空牌局或戰績。
  3. **手機 44px 熱區（R100）＋Toast 避開操作區（R098）**：行動版 `.act-btn` 與 `.tab-btn` 調升至 `min-height: 44px`、`.q-btn` 升至 `36px`、`.icon-btn` 升至 `40px`；`.mobile-quick-bar` 上移至牌桌頂部遠離底部下注與分頁列；`.app-toast` 移至頂欄下方避開操作區。
  4. **瘦身 `☰ Mode` 與題庫升格**：將 `#language` 與外觀設定統一收進 `?`（移除重複外觀選項）；進階規則收進 `<details>` 折疊；修復 Cancel 污染 `uiState.seatConfigs` 與離線版顯示 P2P 頁籤；桌機工具列與手機快捷列獨立露出 10 題經典題庫入口；修正 `p9-nut-flush-blocker`（移除消極 `check`）並於作答後原地展開白話教練解析。
  5. **P2P 連線補完、誠實文案、全語系與鍵盤／效能**：修復 `?room=` 進房前空白並補接 `signal_error` / `signal_closed` / 房主關房通知；誠實對齊 P2P 文案為房主端 257-bit SRA 加密洗牌＋局後自動驗證；`seatsLayer` 與 `#actionLog` 動作詞全數本地化（`act_*`）；新增桌機快捷鍵（`F/C/R/Space`）與 `betInput` Enter 送出；`AI.evaluateVisible()` 加上狀態快取；重建 `offline.html`（`v002`）。
- **驗證結果**：
  - `node tools/offline.mjs`：已重建 `v002`
  - `node --test tools/verify.mjs`：16/16 PASS
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs omaha`：0 error(s), 0 warn(s)
  - `node tools/test-differential.mjs` / `test-properties.mjs` / `test-crypto-p2p.mjs` / `test-mutation.mjs`（12/12 killed）：全數 PASS
  - `node tools/test-e2e-edge.mjs`：PASS（桌機 1280×800 0px、手機 390×844 0px、5-Card PLO 0px、0 console error）
  - `node C:\projects\webApp\webapp-kit\tools\stability-smoke.mjs omaha`：5/5 gates PASS
  - `node tools/state-test.mjs`：PASS 1000 games, 0 errors

## 2026-12-27 版面與互動規範對齊（`POKER-GAME-SPEC.md`）
- **修正項目**：
  1. **桌機 >= 960px 左側 100% 全滿屏大牌桌**：透過 CSS Grid ＋ `.workspace { display: contents }` 將 `.topbar` 收進右側欄（`308px–344px`）最上方，左側牌桌從頂到底滿屏延伸（1280×800 實測 `912×782`、右側 `344px`），依視窗寬高自適應放大公牌（`76px`）／底牌（`72px`），6-Max 座位與公牌零重疊且無重複 DOM id；手機 `390×844` 維持精簡頂列＋滿版牌桌＋4 輕分頁 0px 溢出。
  2. **一致性座位／方位標示（18 語系）**：新增 `seatYouLabel`（18 語系同步補齊 `seatLabel`/`seatYouLabel`），於牌桌座位（`#seatsLayer`/`#selfInfo`）、計分板（`#scoreboardGrid` 含位置膠囊與 `.is-self` 醒目框）、行動紀錄（`#actionLog`）、回合橫幅（`#turnBanner`）與結算明細（`#resultWinners`）統一顯示 `座位 N（你）· 位置`（如 `BTN/SB/BB/UTG/HJ/CO`）。
  3. **疊牌零遮擋複查**：確認 `.seats-layer` 與 `.hand-result` 皆為 `pointer-events: none`（非疊牌／接龍類，無空槽遮擋問題）。
  4. **消滅偽按鈕 ＋ 結算彈窗 `×` 關閉鍵**：將評估面板右上角 `#evalStatusTag` 由 `<span>` 改為真正可點擊切換的 `<button type="button">`（同步 `aria-pressed` 與狀態文字）；於 `#handResult` 結算浮動卡右上角新增低調 `#resultCloseBtn`（`×`）關閉鍵，關閉後顯示 `#showResultBtn` 方便先檢視殘餘牌面再復盤／悔棋／開新局。
  5. **E2E 與離線同步**：更新 `tools/test-e2e-edge.mjs` 納入桌機頂部對齊、右欄寬度、牌面放大、6-Max 座位無重疊、座位與位置一致標示、`#evalStatusTag` 可點擊切換與 `#resultCloseBtn` 驗證，重建 `offline.html`。
- **驗證結果**：
  - `node tools/offline.mjs`：已重建
  - `node --test tools/verify.mjs`：16/16 PASS
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\omaha`：0 error(s), 0 warn(s)
  - `node tools/test-e2e-edge.mjs`：PASS（桌機 `1280×800` `table=912x782`, `side=344`, `boardW=76px`, `heroW=72px`, 0px 溢出；手機 `390×844` 0px 溢出；`evalBtn=OK`, `closeX=OK`, `seatPos=OK`, `errors=0`）

## 已知限制與下一步
- 下一步：由總控窗口於 GitHub 冷卻期結束後執行上方一鍵補發布指令，完成建倉、Pages 部署、Local 登記與 `webApps` 公開清單同步。

## 2026-12-27 Wave 2 規範對齊紀錄（`v004`）
- **`R163` 綠絨桌校準護眼主題**：於「？」外觀偏好新增 6 組校準色票＋自訂 `<input type="color">`（自動依亮度保底 ≥ 7:1），深色模式下右側戰績／評估／彈窗全面 token 化，牌桌白卡面維持高對比。
- **P2P 連線大廳與桌機側欄自適應**：`#p2pLobbyBox` 補「連線大廳」標題並修正過時「Zero-trust」文案；桌機 `>= 960px` 新增可拖拉分隔線 `#paneResizer`（`300px`～`50%` 上限 `640px`、雙擊還原、鍵盤微調、記憶 `uiState.sideWidth`）＋右欄 `container-type: inline-size` 元件同步放大。
- **共通規範修復**：`@media screen { [hidden] { display: none !important; } }`（R105）、`#helpDialog` 移至首個 `<dialog>`（R111/R168）、`#appToast` 預設隱藏（R154）、`.room-input` `flex-shrink: 0`（R115），升版 `v004` 並重建 `offline.html`。
- **驗收全過**：`verify.mjs`（16/16）、`stability-lint`（0 error / 0 warn）、`stability-smoke`（8/8）、`state-test`（1000 games）、`differential`、`properties`、`crypto-p2p`、`mutation`（12/12）、`test-e2e-edge`（0 error）。
