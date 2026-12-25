# 奧馬哈撲克 (`omaha`)｜專案知識庫

> 最後更新：2026-12-25（`v001` 首版完成並通過全部 6 道品質驗收，本機 Git 提交，待冷卻期結束補建倉發布）
> 跨撲克家族共通原則見 `C:\projects\webApp\webapp-kit\docs\KNOWLEDGE-POKER.md`。

## ⚠️ 待裁決衝突／待確認是否過時

（目前無）

## 🎯 第一層：願景、憲法與真人原話（神聖不可動區）

- 撲克牌類家族第 17 款作品（全球第二大博弈撲克：PLO / PLO Hi-Lo 8-or-Better / NLO / FLO / 5-Card PLO），嚴格對齊 `POKER-GAME-SPEC.md` 10 項憲法核對清單。
- 全介面純虛擬籌碼定性，歸零一鍵免費補充（Rebuy），零真錢、零儲值、零賭博導流。
- 直接沿用家族共用四件套（`poker-cards.js`、`mental-poker.js`、`p2p-net.js` 前綴 `taione-omh-`、`qr.js`），零外部 CDN。

## 💡 第二層：給人看的技術真相與決策依據

1. **WSOP 底池限注（PLO）精確公式辨析**：
   - 正確的「加注**總額上限**（`maxRaiseTo`）」是 `currentBet + (pot + callAmount)`（不是 `currentBet + callAmount + (pot + callAmount)`！後者多加了一次 `callAmount`）。
   - 玩家「本輪**新增**籌碼上限」則是 `callAmount + (pot + callAmount)`；因為 `currentBet = p.streetBet + callAmount`，兩者完全等價。實證驗算：單挑翻前 `SB(10) vs BB(20)`（底池 30）→ `maxRaiseTo = 20 + (30 + 10) = 60`；6 人桌 `UTG(0)` → `20 + (30 + 20) = 70`；翻牌底池 100 對手下注 50 → `50 + (150 + 50) = 250`。
2. **奧馬哈 2+3 鐵律與 5-Card PLO 共用純量零配置引擎**：
   - 預先建立組合索引表 `COMB2[4/5]` 與 `COMB3[3/4/5]`，對每組 2 底牌＋3 公牌執行零堆積配置 `eval5Score` / `eval5LowScore`，即使 6 人桌＋5 張奧馬哈 100 組枚舉，L6 AI P95 仍僅 **`3.0ms`**！
   - `evaluateOmahaHigh` 與 `evaluateOmahaLow` 同時回傳 `bestHoleCards`（2 張）與 `bestBoardCards`（3 張），UI 直接以金框（高牌）／青框（低牌）／雙框（高低兼用）高亮呈現，大幅降低新手誤判「桌面 4 張同花」的門檻。
3. **PLO AI L1–L6 校準核心發現（實證）**：
   - 初版 L5 比 L4 更寬鬆且在翻牌／轉牌遇下注仍以 32% 機率拿聽牌滿池反加（`semiBluffRaise`），導致勝率 51.5% 卻倒輸 `-151.2 BB/100`。
   - 二版將 L5/L6 全面收緊到 `50/52` 反而讓單挑 BTN 過度棄牌（勝率 41.3%）。
   - 定案版依單挑 PLO 真實結構調校：**位置感知偷盲與跟注隨等級強化（L4=49 / L5=44 / L6=41 搭 `posSlope` 保護 OOP）**、**L4+ 啟用 `rangeWeight` 與非堅果懲罰**、**L5+ 解鎖乾面 1/3 C-bet 與薄價值下注**、**L6 專享 Ace 堅果同花阻擋牌河牌詐唬與僅組合堅果聽牌反加**，在 **300 組複式輪換（3,600 手）** 達成 5/5 嚴格單調遞增（`+176.8 / +62.0 / +55.6 / +23.5 / +4.5`，`L6vL1 = +371.0 BB/100`，P95 `3.0ms`）。

## ⭐ 第三層：核心決策與踩坑解法

- **題庫重複牌防呆**：Gate 2 `test-properties.mjs` 主動驗證所有題庫的 `hole + board` 無重複牌，初測即攔出 `p3` 的 `D9` 與 `p5` 的 `DJ` 碰撞並即時修復（`p3` 改 `S9`、`p5` 改 `SJ`）。
- **手機 390×844 容納 4／5 張底牌**：行動版 `.self-play-row` 改採上下排列（上方置中整排大牌，下方精簡快捷與主操作鍵），連 5-Card PLO 仍穩定 0px 水平溢出且牌面清楚可辨。
- **防偷窺遮罩同步隱藏記牌矩陣**：`renderTrackerMatrix` 檢查 `uiState.curtainSeat < 0 && !uiState.isSpectator`，防止同機換手時透過「記牌」頁偷看下一位底牌。
- **靜態安全零警告**：`safeCopyText` 將 `navigator.clipboard.writeText` 完整包入 `try/catch`＋`.catch()`，`stability-lint` 達 **0 error(s), 0 warn(s)**。
- **P2P 頻道前綴與防護**：`PEER_PREFIX = 'taione-omh-'`，`filterSpectatorMessage` 同時攔截 `omh_private_hole` 與 `omh_state`/`state_sync` 隱藏 `hole`/`deck`/`fullBoard`，並以 `Array.isArray(...)` 防護異常空陣列。

## 📥 第四層：近期討論收件區

- **2026-12-25**：`v001` 首版完成 6 道品質驗收與本機 Git 初始提交；依冷卻策略未執行 `gh repo create`，一鍵補發布指令已留於 `docs/HANDOFF.md`。
