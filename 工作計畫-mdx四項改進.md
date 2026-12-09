# MDX 生態四項改進工作計畫（Spec/Plan）

**依據**：F報告-MDX生態對照（用戶裁定四項全做）
**流程**：Spec → Plan → Patch（最小 diff）→ Proof（門禁）→ Deliver
**鐵律**：確保 lilium 功能無損；每項改動先核對存在性、精準定位；門禁六項＋CI。

## 影響面表

| 項目 | 檔案 | 風險面 | 回歸攔截 |
|---|---|---|---|
| 1. gb18030 編碼白名單 | `src/dict/mdict.ts`（1 處 regex） | 極低——只放寬匹配、加警告 | dict-mdict 8/0＋新斷言 |
| 2. 多段 MDD | `src/dict/plugin.ts`（掃描歸併）＋`src/dict/loader.ts`（多 mddData）＋`src/dict/mdd-assets.ts`（多 reader 抽取）＋`src/dict/import-spec.ts`（accept/類型如涉及） | 中——導入鏈主路徑 | dict-import 29/0＋dict-import-flow 17/0＋新斷言 |
| 3. StyleSheet `` `N` `` 展開 | `src/dict/mdict.ts`（header 解析＋展開工具）＋`src/dict/view.ts`（渲染時機） | 中——渲染管線 | dict-mdict＋新斷言＋手動渲染樣本 |
| 4. v3 加密 | 新增 `src/dict/xxhash64.ts`＋`src/dict/salsa20.ts`；`src/dict/mdict.ts`（key header 解密＋decodeBlock key 來源） | 高——加密管線核心 | dict-mdict＋合成測試樣本斷言 |

## 項目細則

### 1. gb18030
`mdict.ts:126` `/^(gbk|gb2312)$/i` → `/^(gbk|gb2312|gb18030)$/i`；未知編碼（非 utf-16/utf-8/gbk 系/big5/shift_jis/euc 系）警告入 warnings 而非靜默 utf-8。

### 2. 多段 MDD
- 掃描：`plugin.ts` 對 `base.N.mdd` 歸併到 `base` 組（`entry.mdds: child[]`）；孤兒序號 mdd 不再 continue 丟棄
- 導入：`loader.ts` `mddData?: Uint8Array` 擴為 `mddData?: Uint8Array | Uint8Array[]`（內部統一陣列）；依序建 reader 合併資產
- 抽取：`mdd-assets.ts` extractMddAssets 接受多 reader 依序抽取（鍵衝突以首個為準）

### 3. StyleSheet
- header 解析 `StyleSheet` 欄（三行一組：index、begin、end）→ `Map<number,{begin,end}>`
- 展開：記錄解碼後對含 `` `N` `` 的定義做線性掃描替換（連續標記 close-tag 延後語義，移植 chtml.py:29-43）
- 執行位置：readRecordBytes 返回定義後、followLinks 前（避免對 LINK 目標重複展開——於展開後再判 @@@LINK）

### 4. v3 加密
- xxhash64 純 JS（xxh64，seed 0）：新增檔案＋自測向量（"abc"→44bc2cf5ad770999 等）
- salsa20 8-rounds（IV 全零、key 16B）：新增檔案＋自測向量
- mdict.ts：
  - header `UUID` 欄解析（現 parseHeader 已通用捕獲，直接取）
  - version>=3 且 header 有 UUID：`encryptedKey = xxh64(uuid前半) || xxh64(uuid後半)`
  - key header 前導數字區：encrypt&0x01 且有 encryptedKey → salsa 解密（現況跳過不解＝v3 加密檔 key 數字全壞）
  - decodeBlock：encMethod 1→salsa（v3 語義）或 fast（舊語義）；用 `_encryptedKey`（非 ripemd128(block[4:8])）當 v3
  - v3 無 UUID 但 Encrypted>0：保留現行錯誤訊息（不猜）

## 門禁基線（不動）
tsc 0、lint 0E/32W、dict-mdict 8/0、dict-import 29/0、dict-import-flow 17/0、dict-lex0 59/0、run.mjs EXIT=0、build OK。
每項完成後跑全門禁；紅燈即停回查。
