# 提案：lilith「vertical-lr（從左往右直排）」提取與 lilium 整合 · 可行性評估

> 2026-12-10 · 工作線：lilium（唯一可編輯）· lilith 已凍結唯讀（提取＝唯讀拷貝，合法）
> 狀態：**Spec／評估階段**——未經用戶批准不動碼

---

## 一、現狀取證（實錨）

### 1.1 lilium 本體的直排能力＝**零渲染、僅感知**

| 層 | 現狀 | 證據 |
|---|---|---|
| 文檔直排渲染 | **無**——main.ts 357 行、`grep vertical`＝0；無 engine/viewport/select 檔 | `src/main.ts` |
| 直排「感知」 | 有——`shared/vertical-anchor.ts` 三層偵測（computed writing-mode → inline style → `body.li-editor-vertical-active` + `--li-editor-writing-mode` → 矩形啟發式），供辭典彈窗在直排環境正確定位 | `vertical-anchor.ts:46,298` |
| 文種書向表 | 有——`languages.ts` 八文種 `writingMode` 欄位（蒙古/滿/回鶻＝vertical-lr） | `languages.ts:49-52` |
| 轉寫面板書向 | 有——`translit-panel.ts:306` 按文種 `el.style.setProperty('writing-mode', ws.mode)` | 轉寫小部件級 |
| 直排 CSS | 僅 17 處 `li-editor-vertical-active`（感知類），無渲染類 | `styles.css` |

**關鍵發現**：`li-editor-vertical-active` 這個 class 是 **lilith 的 body 閘**——lilium 的
vertical-anchor 是為「lilith 開著直排、lilium 彈窗浮在其上」的雙插件場景設計的感知層。
lilium 本體從不寫這個 class。

### 1.2 lilith 的 vertical-lr 實現面積（提取源）

| 資產 | 規模 | 性質 |
|---|---|---|
| `body.li-vert-lr` class 切換 | main.ts:2764-2765（單點寫入） | 核心 1 行 |
| **styles.css `li-vert-lr` 分支** | **371 處**（p/ol/ul/blockquote/table 等逐元素 rl/lr 雙閘選擇器） | 提取主體 |
| `lastVerticalDirection` 記憶 | main.ts:1751-1767（toggle 不偷改方向） | 設置層 |
| `nativeEditorWritingMode()` / `columnOrder()` | main.ts:3869-3881 | 派生判定 |
| 表格視覺映射（lr 下 row/col 互換） | main.ts:1957+ | 沙箱 CDP 實證案 |
| orientation-rule.ts | 37 行（文種→writingMode 解析） | 純函式 |
| editor-vertical-viewport.ts | 364 行（CM6 ViewState patch＋分批視口）——**方向無關**（rl/lr 共用） | 基建 |
| vertical-select.ts（guard＋touch 三件套） | 350+ 行——**方向無關** | 基建 |
| typeset.ts lr 分支 | 32 處引用 | 散布 |

**結構特點**：lilith 的直排是「方向無關基建（viewport/select/sync）＋方向分支（CSS 閘＋
派生判定）」兩層。vertical-lr 不是獨立功能，是 rl 同一引擎的第二方向——**提取「lr」
實質＝提取整個直排引擎，再確保 lr 分支正確**。

---

## 二、整合方案（三案）

### A 案：完整直排引擎移植（rl＋lr 一起）
移植 lilith 全套：viewport patch、vertical-select、mode-scroll-sync、typeset 直排分支、
371 處 CSS、設置頁書向組。估 **2,500–3,000 行**淨移入。
- ✅ 一次到位，rl/lr 對稱正確
- ❌ 體量巨大；lilium 是辭典＋轉寫插件，文檔排版引擎與其職責邊界大幅擴張
- ❌ lilium 門禁基線 1904/0＋121/0 須擴大量測面

### B 案：僅 vertical-lr 最小路徑（**推薦**）
lilium 自建「文檔直排」最小骨架（新 `src/vertical/` 模組），方向閘直接**只實作 lr**：
1. **書向切換**（~60 行）：命令＋ribbon 鈕，`writing-mode: vertical-lr` 寫入
   `.cm-scroller`/`.markdown-preview-view`＋`body.li-editor-vertical-active.li-vert-lr` 雙 class
   （class 名沿用——vertical-anchor 三層偵測第 3 層即刻命中，彈窗定位零改動自動兼容）
2. **CSS**：從 lilith styles.css 提取 371 處 `li-vert-lr` 分支中**lr 側**選擇器
   （約半量 ~180 處），適配 lilium 命名域
3. **基設移植**：editor-vertical-viewport.ts（364 行）＋vertical-select.ts（方向無關，
   rl/lr 共用）原樣搬入＋lint 型別化——**沒有這兩件，直排在 CM6 下是死鎖**（虛擬化
   物理量測塌縮實錘）＋點擊定位錯亂（posAtCoords 直排實錘）
4. **設置**：`settings.verticalMode` 單布爾（lr 固定，不做 rl——與需求吻合）

估 **~700 行**移入＋~180 處 CSS。
- ✅ 面積可控、職責清晰（lilium 多一個「閱讀直排」能力）
- ✅ lr-only 避開 rl 全部標點/著重號/分頁分支（那些是 CJK 傳統直排深水區，lilith 積澱 160 輪）
- ❌ 未來若要 rl 須回頭補——但骨架（viewport/select）已方向無關，屆時補 CSS＋閘即可

### C 案：不做引擎、只做「直排閱讀視圖」
僅閱讀模式（markdown-preview）給 vertical-lr（純 CSS＋scroll 快照，~250 行），編輯態不做。
- ✅ 最小
- ❌ CM6 編輯態直排與閱讀態不一致，違反 lilith 工程紀律第 2 條「兩模式渲染同步」（該紀律精神應延續）；且無 viewport patch 閱讀態尚可、編輯態輸入即亞

---

## 三、可行性結論

**可行，推薦 B 案**。理由：
1. **方向無關基建是現成的**（lilith 已凍結但唯讀拷貝合法）——最大的工程風險（CM6 直排
   死鎖、點擊錯亂、移動端 drawer/觸控）在 lilith 已被 160 輪實錘解決，移植即繼承。
2. **lr-only 大幅縮水**：lilith 直排積澱的大頭是 rl 的 CJK 傳統排版（標點 region、著重號、
   pagination、行首行尾禁則的 rl 側），lr 側 CSS 約半量且多為「鏡像分支」。
3. **lilium 感知層免費兼容**：沿用 class 名後 vertical-anchor／hover-lookup 彈窗定位
   自動命中，無需改動。
4. **風險點**（須真機驗證）：①iPad WebKit 下 vertical-lr＋CM6 分批視口的組合 lilith
   未在 lr 方向真機驗證過（lr 是小眾方向，歷輪實測多為 rl）；②lilium 現有 subjoin/
   translit 面板在文檔直排下的佈局交互未測。

## 四、工作量估算（B 案）

| 階段 | 內容 | 輪次估 |
|---|---|---|
| Plan | 提取清單逐檔標行號實錨＋影響面表 | 1 |
| Patch-1 | `src/vertical/`：viewport＋select＋sync 移植＋lint 型別化 | 2-3 |
| Patch-2 | 切換命令/設置＋body 閘＋CSS lr 側提取適配 | 1-2 |
| Proof | 門禁擴充（lr 閘斷言）＋桌面 CDP 實證（滾動/點擊/彈窗定位） | 1 |
| 真機 | iPad WebKit lr 複測（紅燈預報） | 用戶側 |

**總計約 5-7 輪**，淨移入 ~700 行 TS＋~180 處 CSS。

## 五、待用戶裁定

- A（全引擎）/ **B（lr-only 最小路徑，推薦）** / C（僅閱讀視圖）？
- B 案下：直排模式下非 CJK 文種（拉丁等）跟隨直排還是保橫排？（lilith 現制＝文種
  writingMode 權威表決定，拉丁恆橫排——建議沿用）
