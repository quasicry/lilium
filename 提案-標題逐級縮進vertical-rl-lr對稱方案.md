# 提案：直排標題依級別逐級縮進（lr／rl 對稱）

## 1. 目標
左起直排（vertical-lr）與右起直排（vertical-rl）下，h1~h6 標題在**列內軸（inline 軸）**上依級別逐級退讓——視覺上形成書籍目錄式階梯，兩態鏡像對稱、效果一致。

## 2. 現狀（實測定讞，CDP 9322/9323）
- 現行兩態標題均「貼起點對齊」：lr 態 h1~h6 起點恆貼列頂（T=125.9）、rl 態同；級別差異僅字號。
- 標題錨定規則（`margin-top: 0`＋`margin/padding-inline-start: 0`）刻意對齊列首，無逐級階梯。

## 3. 技術可行性（已實測驗證）
注入實驗 CSS（僅 text-indent 逐級）實測：

```
body.li-editor-vertical-active ... .markdown-preview-view hN { text-indent: (N-1) × 14px; }
```

| 級 | 基線 T | indent 後 T | 增量 |
|---|---|---|---|
| h1 | 125.9 | 125.9 | 0 |
| h2 | 125.9 | 139.9 | +14 |
| h3 | 125.9 | 153.9 | +28 |
| h4 | 125.9 | 167.9 | +42 |
| h5 | 125.9 | 181.9 | +56 |
| h6 | 125.9 | 195.9 | +70 |

**關鍵結論：lr 與 rl 數值完全相同**——`text-indent` 是邏輯屬性，直排下沿 inline 軸（列內文字流方向）作用，lr/rl 天然鏡像，**零額外鏡像規則**。

### 坑位記錄
- `padding-inline-start` 無效（行盒 rect 不動）——CM6 行盒受限 line-height，不承擔 inline 方向盒擴張；須用 `text-indent`。
- 桌面量測陷阱：直排下 indent 沿垂直軸，量 `top/bottom` 而非 `left/right`（首輪誤判「無效」即此因）。
- 編輯態（HyperMD）標題行帶折疊標記 gutter，text-indent 對**整行**生效（含標記後文字），與閱讀態視覺一致性須真機確認。

## 4. 實施方案
### 4.1 CSS（styles.css 檔尾追加）
```css
/* 直排標題逐級縮進——text-indent 邏輯屬性，lr/rl 天然對稱（實測 +14px/級 兩態全等） */
body.li-editor-vertical-active .workspace-leaf-content[data-type="markdown"] .markdown-preview-view :is(h1) { text-indent: 0; }
body.li-editor-vertical-active ... :is(h2) { text-indent: 14px; }
... h6 { text-indent: 70px; }
/* 編輯態同構：.cm-line.HyperMD-header-N */
```
- 閱讀態選 `.markdown-preview-view :is(h1..h6)`；編輯態選 `.cm-line.HyperMD-header-1..6`。
- 純 CSS，零 JS；rl 專段**無需任何補充**（對稱免鏡像）。
- 建議縮進量：14px/級（70px 上限）；具體值可調整待裁定。

### 4.2 門禁
- 新增 run.mjs 斷言：styles.css 含 h1..h6 text-indent 階梯＋編輯態 HyperMD-header 對應規則。
- 既有測試零回歸（純追加）。

## 5. 影響面
| 面 | 影響 |
|---|---|
| 橫排 | 零（規則掛 li-editor-vertical-active 閘） |
| lr／rl | 對稱生效（邏輯屬性），零鏡像規則 |
| 跳轉/虛擬化 | 零（不動 x 座標語義，列推進軸不變） |
| 導出 HTML | 導出雙模式另有體例，本項不觸及 |
| 閱讀態快照 | 文字 y 偏移在列內，快照 x 語義不變＝零污染 |

## 6. 待裁定
- A. 縮進量 14px/級？（或 12/16/依字號比例）
- B. 編輯態與閱讀態是否同時生效？（建議：是）
- C. 實施後升版 0.3.214 一版交付。
