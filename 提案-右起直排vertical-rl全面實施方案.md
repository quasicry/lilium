# 提案：右起直排（vertical-rl）鏡像樣式全面實施方案

> 狀態：待裁定（不動工）。基線＝v0.3.207（f79e152）。全程只列風險與方案，實施順序見 §10。
> 取證基礎：styles.css 34 處 `li-vert-lr` 契約＋src/ 全量 grep（物理幾何點 §4 清單）。

---

## 0. 一句話架構

現行直排＝`writing-mode: vertical-lr`（列從左往右推進）。rl 版＝**同一套直排基建，方向反轉**：列從右往左推進，行內文字仍自上而下。CSS 絕大多數規則**不用改**（直排的本質＝塊軸轉 90°，lr/rl 共享）；要改的只有三類：①塊軸物理方向硬編碼 ②scroll 沿軸符號 ③`li-vert-lr` class 契約分流。

---

## 1. 寫入端（apply-editor-mode.ts）——分流點唯一

現狀：`vertical` 時一律 `body.classList.add("li-vert-lr")`＋容器 inline `writing-mode: mode`。

方案：
```ts
if (vertical) {
  body.classList.toggle("li-vert-lr", mode === "vertical-lr");
  body.classList.toggle("li-vert-rl", mode === "vertical-rl");
  body.style.setProperty("--li-editor-writing-mode", mode);
}
```
容器 inline `writing-mode` 已參數化（寫的就是解析後的 mode）＝rl 自動生效，零改動。

teardown 同步摘除 `li-vert-rl`。

**為什麼保留雙 class 而非只加 rl**：CSS 有 34 處 `li-vert-lr` 選擇器，其中約七成是「直排通用」語義（掛在 `li-editor-vertical-active` 複合選擇器裡、lr/rl 都該命中）。逐處審計後分三類處理（見 §3），比「rl 時也掛 li-vert-lr」誠實——否則 rl 態讀 CSS 會誤判自己是 lr。

---

## 2. 基建現狀盤點（好消息：一半已就緒）

| 模組 | rl 現狀 | 動工量 |
|---|---|---|
| script-flow.ts flowFor | ✅ onR→vertical-rl 已通（0.3.206） | 0 |
| 設置頁四態下拉 | ✅ 已有「右起直排」 | 0 |
| apply-editor-mode 容器 inline wm | ✅ 已參數化 | §1 雙 class |
| mode-scroll-sync.ts L324-327 | ✅ **已有 rl 分支**（`er.right - sr.right`） | 0（實測驗證即可） |
| shared/vertical-anchor.ts | ✅ 彈窗座標服務原生支援 rl（columnOrder rl→詞左側置彈窗） | 0 |
| hover-lookup | ✅ 走 vertical-anchor，rl→換列方向側＝左 | 0 |
| editor-vertical-viewport.ts | ⚠️ 需實測（CM6 scrollExtent 計算在 rl 下的符號） | 待量測 |
| preview-virtualizer.ts | ❌ x 幾何全按「列從左往右」寫 | §4.1 |
| main.ts 閱讀態跳轉（L504-513） | ❌ 按 `.left` 排序＋`pvRect.left+1` 判前緣 | §4.2 |
| grassland-islands.ts | ⚠️ 島是 inline-block vertical-lr，rl 容器內語義正確（島天生 lr）——但**島的排布沿容器塊軸＝rl 下從右往左**，預期正確，實測確認 | 待實測 |
| vertical-ls-fix.ts | ✅ 字體探測 probe 自帶 writing-mode，與文檔書向無關；inline 淨化與方向無關 | 0 |
| vertical-select.ts | ⚠️ 觸碰選區用 rect 幾何，lr/rl 對稱性待實測 | 待量測 |
| editor-table-drag-vertical.ts | ❌ 把手/指示器物理 left/top 定位 | §4.3 |
| export-vertical-html.ts | ✅ 導出側 0.3.204 已支援雙模式 | 0 |
| 閱讀態虛擬化 snapshot-cache | ❌ 快照 x 假設列進方向 | §4.1 一併 |

---

## 3. CSS 審計——34 處 `li-vert-lr` 分類與處置

分類原則：**lr/rl 語義相同→雙 class 命中；物理方向不同→rl 鏡像分支**。

### 3.1 第一類：直排通用（lr/rl 同值）→ 選擇器追加 `.li-vert-rl`
- 摺疊指示器旋轉（L2372-2399）：collapse 三角朝向由「摺疊態」決定，與列進方向無關——雙 class 命中。
- 縮進引導線（cm-indent / cm-hmd-list-indent，L2403-2470）：塊軸物理 left/right:0 全長貫穿——lr/rl 相同。
- 表格骨架（writing-mode vertical-lr 骨架契約 L3426+）：**表格內部保持 lr 不鏡像**（見 §5 專節）。
- 行內碼/代碼塊橫排島、callout 淨化、屬性面板 rl 豎排（L3794 本來就寫 vertical-rl）。

### 3.2 第二類：鏡像（物理左右互換）→ 新增 `.li-vert-rl` 覆蓋分支
| 位置 | 現值（lr） | rl 鏡像 |
|---|---|---|
| 引用線一層 first/last（L2910-2926） | left:9.6 / right:0 等 | left/right 全互換 |
| q2/q3 尾列主線 right:18.9、嵌套線 left:9.6/right:-9.6 負伸交界（L2888-2921、L3213-3232） | 右端溢出進右列 | **左端溢出進左列**（負伸方向反轉） |
| q4/q5 深階嵌套線（-9.6/+22/+45/+68 bg 位移） | 全組鏡像 | bg-position/offset 反號 |
| 引用灰底 li-quote 塊 padding 階梯（63/84px） | 塊軸＝列方向 padding-top/bottom？——**須逐條核對是 inline 軸還是塊軸**：inline 軸（上下）不動，塊軸（左右）互換 | 逐條 |
| 鏈接圖示/錨側（L2532-2678 lr-only 收口段） | 錨左（交叉起點） | rl 交叉起點＝右→**錨右** |
| 嵌入塊縮進 padding-left:16px（L3290） | 列起端內縮 | →padding-right |
| fence 徽章 left:4px/right:auto（L3316） | 列起端 | →right:4px/left:auto |
| 拖移指示器/表格把手 left:-4.5px 等（L3647-3704） | 見 §4.3 | 鏡像 |

### 3.3 第三類：非方向契約（誤掛 li-vert-lr 但語義與方向無關）
- `.heading-collapse-indicator` transform rotate(-90deg)（L2374）——摺疊幾何，第一類。

### 3.4 scroll 座標類（CSS 不涉、JS 專項）
見 §4。

**執行方式**：不逐處手改 34 處；用「`li-vert-rl` 覆蓋分支」追加在檔尾 rl 專段（帶註釋對照原規則行號），lr 原規則零改動＝lr 零回歸風險。rl 專段估計 60-90 條規則。

---

## 4. JS 幾何風險清單（bug 高發區，逐點方案）

### 4.1 preview-virtualizer.ts（閱讀態虛擬化）——**最大風險點**
現狀：x＝`el.rect.left - sizer.rect.left`、視窗 `[scrollLeft, scrollLeft+clientWidth]`、佔位寬＝下一元素 left 差。
rl 下：**scrollLeft 為負**（Chrome 進程：起始 0→越捲越負；內容第一列在最右）。`el.rect.left - szRect.left` 仍為正但**語義反轉**（x 越小＝越靠後的列）。
方案：
- 引入 `dirSign = (mode === "vertical-rl") ? -1 : 1`；
- 進度座標統一化：`px = dirSign * (el.left - szRect.left)`（rl 下＝從右緣起的推進距離）；
- 視窗判定改 `docLeft = dirSign * scrollLeft`（rl 下 scrollLeft 負、乘 -1 得正推進量）；
- 佔位符寬度計算不變（寬度恆正）；插回位置靠 DOM 順序不靠 x——**現有 sweep 已按 DOM 順序掛**，只需修正「x 是否在視窗內」的判定方向。
- 回歸防線：lr 態 dirSign=1，全部公式退化為現值（數學等價）→ lr 零回歸。

### 4.2 main.ts 閱讀態「下一個標題」跳轉（L504-513）
現狀：標題按 `rect.left` 升序排序，前緣判定 `x <= pvRect.left + 1`。
rl 下：列推進方向反轉——標題應按 `rect.left` **降序**（第一列在最右），前緣判定 `x >= pvRect.right - 1`。
方案：按 body li-vert-rl 分支（或讀 getComputedStyle(pv).writingMode）。掃描核心 scanHeadings 與方向無關，零改動。

### 4.3 editor-table-drag-vertical.ts
把手/指示器用 hostRect.left 定位（L188）、指示器沿塊軸。rl 下表格本身保持 lr 骨架（§5），**表格互動層不鏡像**——預期零改動；唯一風險＝指示器 offsetParent 定位的父容器若在 rl 文檔流，物理 left 語義仍成立（absolute 定位走物理軸）→ 待實測，必要時鏡像分支。

### 4.4 editor-vertical-viewport.ts（CM6 viewport 死鎖防線）
歷史病根：直排下 CM6 誤判可視範圍。其量測依賴 scrollWidth/clientWidth（物理寬度）——rl 下數值範圍相同（皆為正值物理量），唯 scrollLeft 符號反。現代碼未直接消費 scrollLeft 符號（grep 無命中）→ 預期可用；CDP 實測「萬行文檔 rl 態滾動到尾端不白屏」為門禁。

### 4.5 vertical-select.ts（觸碰選區）
行/列命中判定用 rect 幾何；選區語義（anchor/head）沿文字流＝inline 軸，lr/rl 同構。風險＝「拖曳方向→選區前後」映射在 rl 下是否反轉（從右往左拖＝文字正向）。待實測；若反，僅修觸摸位移→選區方向的映射一處。

### 4.6 mode-scroll-sync.ts
L324-327 已有 rl 分支（er.right - sr.right）＝0.3.202 前瞻預留。驗證即可。

### 4.7 跳轉 scrollIntoView（main.ts L654-657、preview-virtualizer L219）
`scrollIntoView({inline:"start"})`——瀏覽器原生按 writing-mode 解析 inline 軸，rl 下自動貼右。零改動。

---

## 5. 表格直排——明確裁定：表格內部不鏡像

理由：0.3.190-201 十二輪定讞的表格適配鏈（嵌套 CM、overlay、focused 24em×12em）全部按 vertical-lr 骨架調校，且表格內文種多為橫排島；鏡像表格＝重走十二輪深水區，收益低風險高。
方案：表格容器顯式釘 `writing-mode: vertical-lr`（現有骨架契約已是 vertical-lr 顯式寫死，rl 文檔下自動繼承不到 rl）→ 表格在 rl 文檔中保持 lr 骨架＝**列推進方向與文檔相反**（視覺＝表格從左往右長，文檔從右往左長）。可接受（文檔內局部方向獨立在傳統直排排版中常見）；若用戶要表格也右起，另案處理。
**須驗證**：嵌套 CM horizontal-tb 島在 rl 祖先下不觸發 width:100% 解析 0 歷史 bug（0.3.198 病根在 lr wrapper，rl wrapper 同構風險）——CDP 量測 focused 24em×12em 是否仍成立。

---

## 6. grassland 島（蒙/滿/回/錫伯/八思巴）

島＝inline-block `writing-mode: vertical-lr`＋文種專用棧。rl 容器內島內部書向不變（正確——蒙文天生左起）；島**之間**沿容器塊軸排布＝rl 下從右往左＝符合「文檔右起」預期。
風險：vertical-ls-fix 的 inline 淨化棧掛在島與容器，方向無關——零改動。CDP 實測蒙漢混排 rl 態截圖比對。

---

## 7. 導出與週邊

- 導出：0.3.204 已雙模式（`<檔名>.vertical-rl.html`），零改動。
- 一鍵切換按鈕：paintDirectionButton 讀 dataset.liFlow（vert/horz）——rl 仍屬 vert，圖示不區分 lr/rl；**可選增強**：rl 態加鏡像圖示（icon 翻轉 class）——建議列為可選項，非必需。
- 狀態列文字：flow.vertical 通用「直排」——可選增強 rl 態顯示「右起直排」。
- 模式切換動畫（li-flow-fade）：方向無關，零改動。
- 屬性面板（L3794 本來就 vertical-rl）：rl 文檔下面板仍右起＝一致，零改動。

## 8. 設置頁/持久化

- settings.verticalFlow 已有 "onR"（0.3.206）——零改動。
- 自動模式（auto）不變：五草原文種恆 lr（天生左起），**不因 onR 改變**——auto 與 onR 語義隔離明確。
- flowFor("onR")→vertical-rl 已通。

## 9. 測試與門禁計畫

新增（實施期）：
1. test/run.mjs 增 rl 斷言：flowFor onR、apply-editor-mode 雙 class 互斥、teardown 摘除。
2. CDP 取證矩陣（真實渲染門禁）：
   - rl 編輯態：標點/引用線/摺疊/縮進線/表格 focused 尺寸/蒙漢混排（沿用 標點與富文本直排測試.md＋直排表格編輯測試.md）
   - rl 閱讀態：虛擬化滾動（首→尾全滾，無白屏/佔位鏈洩漏）、跳轉三命令（下一/上一標題 rl 方向正確）
   - lr 回歸：lr 全套現有取證腳本重跑（零回歸門禁）
   - 像素掃描鐵律照舊（截圖＋vision_analyze，Range rect h=0 偽信號禁用）
3. 性門禁：rl 慢 1000/4000 行就緒時間與 lr 對比（容差 +20%）。

## 10. 實施順序（建議四階段，每階段可獨立交付）

| 階段 | 內容 | 版本 |
|---|---|---|
| P1 | 寫入端雙 class＋CSS rl 專段第一類（通用追加）＋引用線鏡像 | 0.3.208 |
| P2 | preview-virtualizer dirSign 化＋閱讀態跳轉 rl 分支＋mode-scroll-sync 實測 | 0.3.209 |
| P3 | 表格/選區/viewport CDP 深測＋補修 | 0.3.210 |
| P4 | 全量門禁＋lr 回歸＋性能對比＋可選增強（按鈕鏡像圖示/狀態列文案） | 0.3.211 |

每階段照例：tsc 0＋130/0＋build＋zip＋commit。

## 11. 已知風險紅燈（誠實披露）

1. **CM6 在 vertical-rl 下的原生行為未經專案實證**——lilith 血統一直是 lr；rl 的 viewport 量測/行 positionAt 可能踩到 CM6 自己的 bug（非插件可修），須 P3 深測，最壞情況＝rl 僅支援閱讀態（編輯態攔截回 lr）——作為 fallback 方案保留。
2. Chrome scrollLeft 負值行為在 vertical-rl 是規範行為（Chrome/WebKit 一致），但 Obsidian 內嵌 Electron 版本須實測。
3. 混排文檔（漢 rl＋蒙島 lr）灰底/引用線鏡像規則與島交界處的視覺細節須像素級取證，可能追加微調輪。
4. P1 CSS 追加不動 lr 原規則＝lr 零回歸；但 34 處審計靠人工分類，可能有漏判——lr 回歸腳本兜底。

---
（完）待裁定：①是否按 §10 四階段推進 ②表格 §5 保持 lr 是否接受 ③可選增強（§7 圖示/文案）做不做。
