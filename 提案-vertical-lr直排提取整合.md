# 提案（升級版 v2）：lilith「vertical-lr 從左往右直排」提取整合 lilium —— 目標文種錨定版

> 2026-12-10 · v2 · 取代首版 B 案「通用 lr-only」定位
> **目的修正（用戶明示）**：本整合的靶心不是通用書向切換，而是**草原絲綢之路五文種的本質直排屬性**——
> `mongolian` 傳統蒙古文、`manchu` 滿文、`olduyghur` 回鶻文、`xibe` 錫伯文、`phagspa` 八思巴文。
> 這五種文字天生 vertical-lr（自左向右列進），直排不是「可選書向」而是它們的**唯一正確排版形態**。

---

## 一、現狀取證：lilium 對五文種「認得、不排」

### 1.1 lilium 已有（檢測與資料層，完整）
| 資產 | 位置 | 狀態 |
|---|---|---|
| 五文種權威表 `writingMode: "vertical-lr"` | `src/languages.ts:151,167,183,277,455` | ✅ |
| 正文文種偵測 `suggestFlow`（回鶻/滿/蒙優先判出）＋frontmatter `script:/lang:` 別名 | `languages.ts:857`、`dict/plugin.ts:1828` | ✅ |
| `currentScriptId` 每次葉切換刷新 | `dict/plugin.ts:1861` | ✅ |
| 消費：辭典結果按文種重排、hover 彈窗直排定位（vertical-anchor 三層偵測）、轉寫面板內嵌直排 | `dict/plugin.ts:294`、`hover-lookup.ts:317`、`translit-panel.ts:306` | ✅ |
| 蒙古文轉寫引擎＋IME（1,554 行）＋滿文/回鶻/八思巴轉寫 | `src/mongolian*.ts`、`manchu.ts`、`olduyghur.ts`、`phagspa.ts` | ✅ |

### 1.2 lilium 缺失（渲染層，全部）
檢測到 `currentScriptId = "mongolian"` 之後，**下游沒有任何文檔級排版動作**：
- ❌ 不寫 `writing-mode: vertical-lr` 到 `.cm-scroller` / `.markdown-preview-view`
- ❌ 無 `body.li-editor-vertical-active` / `li-vert-lr` class 寫入端——lilium 的 styles.css
  17 處 vertical-active 規則與 vertical-anchor 三層偵測**全是消費者，生產者是 lilith**；
  單獨裝 lilium 時這些規則永遠不命中
- ❌ 無 CM6 直排視口 patch（lilith `editor-vertical-viewport.ts` 364 行——CM6 虛擬化在
  直排下物理量測塌縮，不 patch 只渲染 2 行且滾動長不出新行，lilith 實錘）
- ❌ 無直排選區/點擊修正（lilith `vertical-select.ts`）
- ❌ 無 lr 側 CSS（列表記號懸掛、折疊指示器、留白三態對齊等，lilith 351 處 `li-vert-lr`）

**結論**：lilium 用戶打開一篇 `script: mongolian` 筆記，看到的是**橫排蒙古文**——文字對、
詞典對，但排版形態完全錯誤。這就是本次整合要修的核心。

## 二、lilith 側可提取資產（與五文種直接相關的部分）

| 資產 | 規模 | 與五文種的關係 |
|---|---|---|
| `resolveWritingDirection(script, wd)` 純函數 | typeset.ts:613 | **auto 態＝完全採用 script.writingMode**——五文種自動得 vertical-lr，零配置 |
| `applyEditorMode` 寫入鏈（`--li-editor-writing-mode`＋body class＋`li-vert-lr`） | main.ts:2726-2765 | 文種快照→DOM 的單一寫入點 |
| `editor-vertical-viewport.ts` | 364 行 | **方向無關**（認 vertical-* 通用軸），含視口駐留＋分批視口（15,000 行 18-20s→~1s 實錘） |
| `vertical-select.ts` guard＋touch 三件套 | 350+ 行 | 方向無關 |
| `lastVerticalDirection` 方向記憶 | main.ts:1751-1767 | toggle 不偷改方向（v3.1.9 用戶令裁定） |
| lr 側 CSS | styles.css 351 處 `li-vert-lr`，**lr 分支約 1/3 量**（三態選擇器三寫之一） | 列表記號/折疊/留白齊平——大部分為 rl/lr 對稱雙閘，取 lr 側 |
| `shouldWrapPunctuation` | typeset.ts:652 | r68 定讞：**蒙古系 script.centerPunctuation=false 天然豁免**標點包裹——純音節文字無 CJK 標點居中需求，lr 直排下不受 CJK 深水區影響 |

**關鍵結論**：五文種都是**字母文字**（非 CJK 表意），直排下沒有 CJK 傳統直排的深水區
（標點 region 幾何、著重號、縱書引號變體、行首行尾禁則的複雜側）。lilith 直排積澱中
最難的 rl-CJK 部分**本提案用不到**——要提取的是「引擎骨架＋lr 分支」，風險面比首版
評估的更小。蒙古文直排的真實技術點反而是 **OpenType 豎排變體（FVS U+180B）與字體
shaping**，而這 lilium 已有（蒙文轉寫引擎輸出標準 Unicode＋FVS，交瀏覽器 shaping）。

## 三、整合方案（B' 案：文種驅動 auto，錨定五草原文種）

### 3.1 核心機制：文種偵測驅動 auto 直排（跟隨 script，零配置）
沿 lilith `resolveWritingDirection` 語義，lilium 簡化為**雙向態**：

1. 新模組 `src/vertical/`：
   - `script-flow.ts`：`flowFor(scriptId)` → `vertical-lr | horizontal-tb`（查 languages.ts
     權威表；五文種→vertical-lr，其餘→horizontal-tb。首版**不做** rl——漢文/日文/韓文
     rl 直排是另一深水區，本次需求錨定草原文種，明確排除）
   - `apply-editor-mode.ts`：`refreshCurrentScript` 下游掛載——`currentScriptId` 變化時
     寫 `body.li-editor-vertical-active.li-vert-lr`＋`--li-editor-writing-mode: vertical-lr`
     ＋目標容器（`.cm-scroller`/`.markdown-preview-view`）`writing-mode`
   - `editor-vertical-viewport.ts`：lilith 原樣移植（364 行）
   - `vertical-select.ts`：lilith 原樣移植
2. 觸發點：復用 lilium 現成 `refreshCurrentScript`（frontmatter `script:` 偵測＋正文
   偵測＋葉切換刷新已存在）——**檢測到五文種即自動直排**，切回漢文筆記自動回橫排
3. 設置（三態）：
   - `verticalFlow: "auto"`（預設，跟隨文種——五文種直排，其餘橫排）
   - `"off"`（強制全橫排，給想自排的用戶）
   - `"on"`（強制全部 vertical-lr——漢文筆記也可手動左起直排，覆蓋少數需求）
4. class/變數命名**完全沿用 lilith 契約**（`li-editor-vertical-active`/`li-vert-lr`/
   `--li-editor-writing-mode`）——lilium 現有 vertical-anchor 三層偵測、hover 彈窗、
   mode-scroll-sync 直排分支（151-190 行已寫好 lr 判定）**即刻全部命中，零改動**

### 3.2 意外紅利：lilium 已寫好 lr 消費端
取證發現 lilium `mode-scroll-sync.ts` 已有完整 vertical-lr 分支（首列在左、scrollLeft
負向推進、DOM 幾何法）——這些代碼今天就在等一個寫入端。整合後它們直接活過來。

### 3.3 CSS 提取
從 lilith styles.css 351 處 `li-vert-lr` 中提取 lr 分支：
- **必取**：三態留白對齊（preview/page padding、scrollbar-gutter）、列表記號懸掛
  （HyperMD-list-line absolute 定位）、折疊指示器、cm-fold/cm-indent 直排適配
- **不取**：rl 專屬分支（引號變體、著重號、CJK 標點幾何）、表格視覺映射的 rl 側
- 估 ~120-160 處規則，適配 lilium 命名域

### 3.4 副作用協同（已有功能的直排適配檢查）
| 現有功能 | 直排下的狀態 | 動作 |
|---|---|---|
| 段落高亮（0.3.16 剛整合） | CM6 Decoration.mark 直排下同構有效；r78 embed-block class 同樣工作 | 無需改，CDP 實證即可 |
| 捏合縮放（0.3.16 剛整合） | 字級路徑直排安全（lilith 檔頭明載：--li-chars/--li-ls-fix em 單位等比縮放，不需重跑字體適配） | 無需改 |
| subjoin 疊字行距 | 註釋明載「直排文種 line-height 作用於列間距，方向自適應」 | 無需改 |
| 蒙文 IME | 組字窗口定位須直排實測 | Proof 項 |
| 辭典面板 | 不在文檔容器內，捏合 `within()` 不命中 | 無需改 |

## 四、可行性結論（比首版上調）

**可行且風險低於首版評估**。理由：
1. 目的錨定五文種＝**純字母文字 lr 直排**——避開 CJK rl 深水區（那正是 lilith 160 輪
   積澱的大頭），提取面縮到骨架＋lr 分支
2. 消費端大部分**已經存在**（vertical-anchor、mode-scroll-sync lr 分支、hover 定位）——
   這是雙插件體制設計時留下的對接口，整合是「接上生產者」而非「造新系統」
3. 五文種偵測/轉寫/IME lilium 本來就齊——資料層零工作
4. lilith 凍結樹唯讀提取合法，md5 對拍

**風險點**（如實）：
- iPad WebKit 蒙文直排＋分批視口組合 lilith 未在蒙文真機驗證過（lilith 的直排實測史
  是漢文/藏文 rl）——蒙古文字形豎排 shaping 在 WebKit 的表現需真機證
- 蒙文 IME 組字窗在直排容器內的定位未測
- 蒙文筆記↔漢文筆記來回切換的書向恢復（viewport 駐留 hold＋滾動同步交互）需 CDP 場景測

## 五、工作量

| 階段 | 內容 | 輪次 |
|---|---|---|
| Patch-1 | `src/vertical/` 骨架移植（viewport＋select）＋lint 型別化 | 2 |
| Patch-2 | script-flow 設計＋apply-editor-mode 寫入鏈＋refreshCurrentScript 接線＋設置三態＋i18n | 2 |
| Patch-3 | CSS lr 分支提取適配 | 1 |
| Proof | 門禁擴充＋CDP 場景（蒙文筆記自動直排/漢文自動回橫/來回切換/段落高亮共存/捏合共存） | 1 |
| 真機 | iPad 蒙文直排複測 | 用戶側 |

**總計約 6 輪**，淨移入 ~600 行 TS＋~140 處 CSS。

## 六、待裁定

1. **批准 B' 案（文種驅動 auto，錨定五草原文種）**？
2. 漢文/日文 rl 是否明確排除本次範圍（建議排除——引擎骨架已方向無關，未來補 rl 只是加 CSS＋分支，不需動骨架）？
3. 設置三態（auto/off/on）照提案，還是砍到 auto＋off 兩態？

---
（附錄：首版 v1 的 A/B/C 三案分析存 git 歷史 fb2fbb5 後續版本；結論被本版 B' 案取代）
