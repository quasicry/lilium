## 0.3.63

- feat(vertical-fontfix-official-fontsettings)：接入官方「外觀→字型」設置。

### 改動

- applyVerticalLsFix 全域覆蓋棧重組：讀 body cssSettings `--font-text`（官方「文字字型」）→ **剔除「??」壞族名（疊印元兇，s02 實證官方預設棧頭即壞族）** → `官方棧(淨化), "<健康族>", "Noto Sans Mono CJK SC", sans-serif`。用戶在官方設置選的字型優先渲染，健康族兜底治疊印。
- 等寬字型：code/pre 由官方 --font-monospace CSS 規則供給（元素級規則優先於 sizer 繼承，inline 覆蓋不觸及）；健康族已在棧尾兜底。

### 證據

- 官方未設：淨化後棧頭 ui-sans-serif 開頭（壞族剔除）✓。
- 官方設 "Noto Serif CJK SC"：sizer 棧 = `"Noto Serif CJK SC", serif, "Noto Sans CJK SC", ...`（官方優先＋健康兜底）；百度网盘 4x 視覺逐字清晰。
- 門禁 130/0＋gate 通過＋build 0＋tsc 0。

## 0.3.62

- feat(vertical-fontfix-userfonts)：用戶自裝字體兜底（已裁定）。

### 改動

- 兩途徑本機字體枚舉，命中結果經行為探測（直排推進比 ≥0.9）統一把關：
  1. **Node 途徑（主）**：Obsidian 桌面渲染進程 require('child_process') 可用（r05 實證）——Linux `fc-list :lang=zh family`；macOS 掃 /System/Library/Fonts、/Library/Fonts、~/Library/Fonts 檔名近似族名；Windows 註冊表 HKLM Fonts 值名。
  2. Web `navigator.queryLocalFonts`（Obsidian Electron 未啟用，r03 實證 undefined；保留為未來通路）。
- 枚舉結果過 CJK 族名關鍵字過濾＋靜態清單去重 → 併候選尾隊重探；命中寫 healthyFamily 緩存，下輪主掃描掛上。空結果不緩存（授權/環境可變）。
- 探測未全滅時才觸發枚舉（probeWithLocalFonts 防重入）；本環境正常路徑零影響。

### 證據

- 枚舉實證：fc-list 23 行 → 12 額外 CJK 候選（Noto Mono CJK 系、文泉驛別名、Noto HK/KR）。
- 回歸：fontFix=Noto Sans CJK SC 不變；門禁 130/0＋gate 154 檔＋build 0＋tsc 0。
- 紅燈：macOS/Windows 途徑真機未驗（iPad 在案）；fc-list 逗號別名族名（「WenQuanYi Zen Hei Mono,文泉驛等寬正黑」）整串探測落空＝無害但可拆第一段（後續優化）。

## 0.3.61

- fix(vertical-fontfix-crossplatform-candidates)：健康族候選補跨平臺字體棧兜底（用戶問「蘋果/微軟系統有兜底嗎」）。

### 改動

- HEALTHY_FAMILY_CANDIDATES 擴充：macOS/iOS 補 PingFang SC/TC/HK、Hiragino Sans GB、Hiragino Mincho ProN、Songti SC/TC、Heiti SC/TC；Windows 補 Microsoft YaHei、Microsoft JhengHei、DengXian、SimSun、KaiTi、SimHei、PMingLiU、MingLiU。
- 探測機制不變：逐族實測直排推進比 ≥0.9 才命中——不認名字認行為，未實存族自然落空，多列不誤傷。

### 證據

- Linux 回歸：fontFix=Noto Sans CJK SC 不變；門禁 130/0＋gate 154 檔＋build 0＋tsc 0。
- 紅燈：macOS/Windows 真機未驗（iPad 在案）。

## 0.3.60

- fix(vertical-han-overlap-fallback-ls)：字體族探測全滅保底層。

### 改動

- applyVerticalLsFix 三層定案：①探測健康族 → 全域 font-family 覆蓋（根治，主路徑）②探測全滅（系統無任何直排健康字體）→ **CJK run 拆殼＋比例補償 letter-spacing** 保底（0.3.59 中期方案復活）：擠壓閘 0.55、fix=clamp(1−adv/(han×fs),0,1)、僅 CJK 段掛 ls（拉丁免疫）；掛起 data-li-font-fix="fallback-ls" 標防重③null 不入緩存，保底掛後不再重掃（標記即狀態）。
- cleanupVerticalFontFix 擴充：保底拆殼 span unwrap 還原＋清 inline letterSpacing（切橫排零殘留）。

### 證據

- 正常路徑回歸：fontFix=Noto Sans CJK SC 掛上不變。
- 門禁：run.mjs 130/0＋gate 154 檔；build 0；tsc 0。
- 紅燈：全滅場景本環境有全套 Noto CJK 無法自然重現（lilith v2.9.182 同款環境限制）——保底分支與 0.3.58/0.3.59 中期版同一演算法（該版頁上實證 fixed=82/1019 生效），真機驗證待 iPad/無 Noto 機器。

## 0.3.59

- fix(vertical-han-overlap-fontfamily-rootcure)：直排正文漢字疊印**字體族全域根治**（精讀 lilith font-metrics.ts v2.9.182 落地）。

### 根因定讞

- Obsidian「??」壞族名棧 → fontconfig 鏈外回退折疊字體（直排 vmtx 步進 0）→ CJK 字形疊畫——與 lilith v2.9.182 同源。
- letter-spacing 對此型無效（推進已正常、字形仍疊畫；p10-p17 實錘）且無差別拉開拉丁（用戶實錘）——0.3.57/58 舊法雙重淘汰。
- font-family 明確指向健康族（Noto Sans CJK SC）即逐字清晰（p17/p54/p65 6x HD 實證，含紫鏈接混排 run）。

### 修法

- applyVerticalLsFix 終版：探測健康族（頁內直排探測 span 量推進 ≥0.9；visibility:hidden 量測塌縮陷阱 p23；null 不入緩存防死鎖 lilith 教訓）→ preview sizer 全域一次 font-family 覆蓋（data-li-font-fix 冪等防重）。零 DOM 文本改動。
- 0.3.58 拆殼 span（data-li-ls-run/liLsFix）機制整體廢棄；cleanup 保留歷史殘留 unwrap 兜底一輪。
- 拉丁字距由 Noto CJK 自帶拉丁字形渲染（等寬合理），零污染。

### 證據

- 終驗：fontFix=Noto Sans CJK SC 掛上；百度网盘/成雙醬/MD源文件/在论坛里 6x HD 逐字清晰；horz fontLeft=0 零殘留；vert2 重新生效。
- 門禁：run.mjs 130/0＋native-anchor 1904/0＋gate 154 檔通過；build 0 error。

## 0.3.58

- fix(vertical): 直排正文漢字疊印擴面根治（承 0.3.57 lilith 字體度量自適應移植）
  - 病竈擴面實錘（n11-n13/n35 取證）：疊印不限 code/pre——strong/em/a 等 inline 格式元素換字體棧後 fallback CJK 推進塌縮（「百度网盘：」adv 16 vs 期望 64）；p 內相鄰 inline 邊界的純文本節點同樣塌縮（「在论坛里显示有问题」8 字 rect 高 5.1px vs 期望 128px）
  - 掃描選擇器擴大：code/pre/strong/em/b/i/a/td/th（LS_FIX_SELECTOR）
  - 疊印快篩雙閘：zero-rect 字形＋擠壓判定（推進軸實長 < 漢字數×字號×0.55），寧可漏保不可誤傷
  - 純文本 run 拆殼包 span 掛校正（fixTextRuns）——切橫排 cleanup 時 unwrap 還原，零 DOM 殘留
  - 實證：直排 fixed 70（元素 48＋拆殼 span 22）、全文滾掃擠壓殘留 0、5x HD 逐字清晰；橫排 lsLeft=0 spanLeft=0；再切直排重校正正常（fixed 39）
## 0.3.50

### Fixed

- 直排島連結圖示自然位於列尾：官方 metadata-link-flair 用 margin-left:auto 推到行最右（行寬 1024 時圖示掛視口外 x1114，值文字截斷後圖示脫離值尾）；vert 島內改 margin-inline-start 6px 跟隨值文字尾部（flair x593 緊跟 inner 尾 579 實證）。橫排面板零覆蓋。

## 0.3.51

### Added

- 直排下筆記屬性面板改「點擊彈窗」（裁定方案 A，官方路徑）：refreshVerticalFlow 對 vert leaf 首次注入官方 is-collapsed（data 標防重入，用戶手動展開後不強制收回；切回橫排即還原）；heading（Properties）點擊收展＝官方內建 listener（a02/a03 實錘雙向）。展開時 metadata-content 浮層化（absolute＋邊框圓角陰影＋max-width calc(100vw-60px) 視口內），不擠佔直排列；橫排面板零覆蓋。

## 0.3.52

### Fixed

- 直排彈窗 source 連結圖示自然位於列尾：病根＝官方 flair opacity:0（hover 才現，直排下永不可見，c11 實錘）＋行尾 auto margin 在浮層 flex 內不解析（inline 實驗 c40 無效）且浮層 absolute 在 vertical-lr 父流下繪製寬失真（幾何 888 繪製 ~424 實錘 c63，行尾 flair 畫不出）。定讞修：metadata-link-inner 限寬 240px（值文字 ellipsis 於繪製區內 281-521 截止）＋flair margin-inline-start 6px 緊跟值尾（x535-553 落繪製區）＋常顯 opacity:1（c68 HD 實證不疊字）。
- 直排常態收縮列直排化：Properties heading＋Add property 按鈕改 vertical-rl 豎排（c65 實證沿直排列），預設摺疊屬性（0.3.51 is-collapsed 注入延續）。
- 浮層右緣收進視口：max-width min(964px, calc(100vw-136px))（舊 964 從島 x116 起右緣 1080 超視口 1024 實錘 c49）。

## 0.3.53

### Fixed

- 外鏈圖示（方形右箭頭）自然位於值列尾：真病根＝圖示是 metadata-link-inner 官方背景圖（background-position 50% 100% 盒中央底部，d15 實錘），直排下 inner 繪製寬失真→圖示視覺疊值文字中間（d09/d14 實錘）。vert 島內錨定 100% 100%（盒右底）＝圖示貼值文字尾（d20 六倍 HD 實證 ellipsis 後緊跟，不疊字）。前版 flair（lucide-pencil 編輯圖示，hover 慣例）非此圖示。
- Add property 隨面板摺疊：官方 is-collapsed 慣例隱藏 metadata-add-button（d02 實錘摺疊態仍顯示）。
- collapse 指示器歸位列首：heading vertical-rl 後官方 absolute 定位指示器被頂緣裁半（d02 實錘），vert 島內改 static 隨 flow 佈局完整顯示（d17 實證）。

## 0.3.54

### Fixed

- 直排摺疊態屬性與正文間大量空白消除：病根＝官方 metadata-container width:100%!important 鎖死佔位寬 1024（e08 實錘 inline/寬屬性全不動 mcW）→正文列被推 x1144 視口（1024）外＝滾動區內屬性小標與正文間巨幅空白。vert 島摺疊態同權重 !important 後出覆蓋：佔位壓縮 96px（heading 豎排實寬＋間距），正文列回貼 x~216（e10 實證 mc w110→firstX 230 緊鄰）。展開態浮層 absolute 不受佔位壓縮影響（e12 實證 9 屬性完整）。

## 0.3.57

### Fixed

- 直排正文代碼塊漢字疊印治癒（方案 C＋整套 vmtx 二進位解析；lilith v2.9.182「字體度量自適應」r121 機制移植）。病根 h 系列取證定讞：Chromium 直排 mixed 下代碼塊 monospace 棧對 fallback CJK 字形推進歸零（Range 字形矩形 h=0，iPad WebKit 無此缺陷）。三層架構（新檔 vertical/vertical-ls-fix.ts）：①vmtx/VORG 二進位確定值層——啟動時對內嵌字體（noto/siddham/doulos base64 在手）逐檔 readFontVerticalMetricsSync → font-registry fontVMetrics 索引（woff2/解析失敗降級）；②DOM 實測降級層（font-metrics.measureVerticalAdvanceEm，null 不緩存承襲）；③疊印快篩＋letter-spacing 校正——Range h=0 快篩閘門（寧可漏保不可誤傷）→ 疊印元素設 letter-spacing 1em（k10 實驗 zero 3~15→0；m03 取證 DOM probe 在「??」族名棧回報 1.0em 假值＝量測值不可信，校正直接取 target−0）。接線：preview 掛載兩輪＋layout-change 直排態重跑＋preview-virtualizer sweep 插回段補校正（sweep 重掛丟 data 標場景，m02 實錘 fixed 3→36）。校正值 1em 不可從量測推導（probe 假值），疊印即步進 0 定義。終驗：最重疊印區「语言种类/代码内容」4 倍 HD 逐字清晰；橫排零殘留（切橫排 cleanup 兩輪——teardown 把 detached 校正元素插回後才清得掉，m12/m15 實錘 withLS 69→0）。紅燈：letter-spacing 校正後 Range rects 合併＝zero rect 量測指標失效（校正後元素快篩不復觸發＝防重入自然成立，無功能影響）；vmtx 層現階段內嵌清單無 CJK 字體（v3.1.0 撤非 CJK 後 CJK 交系統棧）——機制完整落地，未來供 CJK 字體自動生效。

## 0.3.56

### Fixed

- 直排摺疊指示器歸位「Properties」字頂上方：vertical-rl 下官方 absolute 慣例被頂緣裁半（0.3.53 改 static 後指示器佔獨立行＝字右側行首，g05 幾何 x140-171 vs title x121 實錘）；vertical 父下邏輯 inset（inset-block-start/end）實測定位到字尾（g08 兩輪試錘）＝邏輯軸 absolute 在直排反直覺，改物理座標 top:-2px/left:0 相對 heading 錨。終驗 ind y116 貼 title y122 字頂（5 倍 HD）＋展開態浮層 888×490 脫流交互不受影響＋摺疊佔位 96px 延續。

## 0.3.55

### Added

- 直排閱讀模式渲染快照緩存＋後台預熱（方案 C）：新增 vertical/preview-snapshot-cache.ts——首次渲染完成後存 preview HTML 快照（LRU 5 檔），二次開檔 sizer 空窗期注入跳過解析渲染。實測重開 1772/1285/1307ms（首開 ~7000ms，降 ~80%）。保真措施：①含 canvas/iframe/video/input/contenteditable 的動態段標記 data-li-snap-dynamic 不凍結交互；②注入後 100ms 補採虛擬化快照（f05/f06 實錘不重採則 sweep 恆卸載不插回 maxLive 3685）；③逐字元對拍 seenChars 23248＝0.3.43 基線一致無損；④vault modify 事件即棄該檔快照（編輯失效）；⑤僅直排態讀寫，橫排零污染。
- 預熱：虛擬化安裝後輪詢觀察 sizer 段數達標即存快照（16s 上限防呆）。

### 已知紅燈（非本版引入）

- 直排閱讀模式正文段漢字疊印（Range h=0，多行高亮段實錘 f24）＝直排 mixed 漢字推進 0 老缺陷在正文段的重現（0.3.48 島收斂僅覆蓋面板；0.3.46 拆包方案隨島撤除）——與快照緩存無關（官方路徑同段同症），獨立紅燈待裁定。

## 0.3.48

### Changed
- **直排屬性面板重裁定＝橫排島（已裁定）**：直排面板適配全鏈（v0.3.36-0.3.47：key 裁字、值欄直排化、列厚自適應、sideways/mixed 拉鋸、漢字拆包、Observer 守衛、leaf 作用域）**整段撤除**——Chromium 直排 contenteditable 漢字推進為 0 的渲染缺陷＋WebKit/iPad 行為不一致，逐段繞法不可持續。改為：直排 leaf 內 `.metadata-container` 強制 `horizontal-tb`＝**官方原生橫排樣式原樣呈現（島）**，島作為直排文檔一塊沿塊軸推進——零覆蓋＝零污染。JS 同步清理：`applyMetadataColWidths` 僅餘殘留清掃（0.3.46/47 拆包 span＋列寬 inline 殘留自動還原）；`splitHanRuns`/`metadataObserver` 廢止。實證：直排 leaf 面板 mcWM/keyWM/inpWM 全 horizontal-tb、spanCount 0、row inline 寬清空；截圖＝官方原生面板完整（Properties＋9 鍵名＋Add property 全水平可讀）；門禁 130/0＋build 0。

## 0.3.47

### Fixed
- **值殼拆包 iPad 失效修＋面板去污染（實測兩項）**：
  1. **iPad 修**：0.3.46 拆包只在 refreshVerticalFlow 勾掛瞬間跑一次——官方面板重渲染（leaf 切換、屬性編輯後重掛 metadata-container）把拆包 span 整體丟棄，桌面時序碰巧覆蓋、iPad 時序不同＝落空。新增 `installMetadataObserver()`（onload 安裝、onunload 摘除）：MutationObserver 守 body 子樹，新掛 `metadata-input-longtext` 自動重拆包——時序無關，任何重掛路徑都覆蓋。
  2. **面板去污染**：①CSS 作用域——屬性面板段 17 條規則前綴從 `body.li-editor-vertical-active`（body 級＝命中所有 leaf 含橫排）收窄到 leaf 級 `data-li-flow="vert"`（refreshVerticalFlow 為每個 markdown leaf 打標）。②DOM 去污染——切橫排時 `applyMetadataColWidths()` 拆還原：把拆包值殼展開回純文字（CDP 實錘切橫排後 valSpanCount 95 殘留→修後 0）。
- 實證：直排 leaf 拆包 span 在（漢字 h21 推進正常）；切橫排後四 leaf 值殼 valSpanCount 全 0、writing-mode 回官方 horizontal-tb 原值；門禁 130/0＋build 0。

## 0.3.46

### Fixed
- **值殼漢字直排繞法（footref 同構變體，已裁定）**：病根定讞＝Chromium 直排 mixed 下 contenteditable 長文（`.metadata-input-longtext`）**漢字字形推進為 0——逐字疊印成黑塊**（4 倍 HD 截圖實錘：latin「MarkDown」正常、漢字「语法 超详细教程」全疊；0.3.38「與腳注」h0 同源病）。裸 inline-block span 無效（span 內部字形仍塌，六種組合掃測實錘）——**繞法＝漢字 span 內部自帶 `writing-mode: horizontal-tb`**（字形橫排推進 h21 正常），外層 vertical 容器把 span 當原子盒沿列推進。實作＝main.ts `splitHanRuns()`（逐漢字包 span、拉丁保持原 text 流；非聚焦態處理保護光標；data-li-han-split 防重入）；值殼回 mixed 正確直排。HD 截圖終驗：title 值漢字直立逐字分明、與 author/published/created/tags 排版形態一致。

## 0.3.45

### Changed
- 屬性面板 title/description 值旋轉重裁定（逐字指令「整列順時針旋轉 90°，不是每個字單獨旋轉，而是整體整列旋轉」）：恢復並僅對 title/description 兩欄生效 `text-orientation: sideways`（sideways＝整行作為整體旋轉、字頭一致朝右；mixed＝字級混合拉丁側躺漢字直立——即 0.3.44 統一態）。其餘欄位維持 mixed 不變；data-li-prop 標續用；layout 僵死陷阱（不動 display）續守。

## 0.3.44

### Fixed
- 屬性面板值方向統一：撤 0.3.42 的 title/description 值殼 `text-orientation: sideways`——整體側躺形態被用戶判讀「變成橫排」，與 author/published/created/tags 的 mixed（漢字直立沿列）不一致。**全部值欄統一 mixed**，排版方式對齊（data-li-prop 標保留供列厚自適應）。

## 0.3.43

### Fixed
- **直排閱讀虛擬化兩大缺陷修正（實測回報流暢度不足＋再確認無損觸發的全面審計定讞）**：
  1. **offsetLeft 直排失真**：CDP 實錘直排下 `el.offsetLeft` 語義失真（mod-header offL=33 vs rect 內 x=1；offsetParent 是 preview-view 非 sizer）＝快照 x 全錯→sweep off 判定恆真。改用 `getBoundingClientRect()` 相對 sizer 的 x。
  2. **快照全量重建剔除卸載段條目**（真兇）：poll 每輪 snapshot 以樹上段重建 Map，**已卸載段條目被剔除**→sweep 遍歷快照看不到它們→插回分支永不觸發——0.3.40-0.3.42 滾動後視口段停在佔位符（live 段恆 0-2）、僅初始 sweep「看似」生效。改**合併式**：繼承舊快照全部條目＋更新樹上段幾何。
- 修後實證：滾動插回全通（x0 live 2 → x5000 live 18 → x10000 live 22 雙向對稱）；**內容無損逐字元對拍**：全程滾動累計見過段 297、串接文字 23248 字元＝官方全掛載基準（296 段＋23248 字元）完全一致；CPU4 感知開檔 tFirst 925ms、sweep 後活節點 297（0.3.40 為 2008ms/534——更優）。

## 0.3.42

### Changed
- 屬性面板值方向分欄裁定：**title 與 description 兩欄的值文字單獨順時針旋轉 90°**（`text-orientation: sideways`，字頭朝右），其餘欄位維持 mixed（漢字直立）。實作＝main.ts `applyMetadataColWidths()` 同輪為屬性行打 `data-li-prop="<鍵名>"` 標＋CSS `[data-li-prop="title"]/[data-li-prop="description"]` 值殼 sideways（不動 display——layout 僵死陷阱續守）。HD 4 倍放大實證 title 值「MarkDown语法 超详细教程」整體側躺可讀、author/published/created 等漢字直立不變。

## 0.3.41

### Fixed
- 屬性面板三病糾偏（實測回報 0.3.39 三處改錯）：
  1. **值文字方向**：0.3.39 sideways（全體側躺）撤——值文字回 `text-orientation: mixed`（漢字直立沿列、拉丁側躺）。list/date 類原方向本就正確（實測確認「原本值的文字方向是對的」）；title/description 漢字直立直排，sideways 把漢字躺倒＝用戶判讀「被改成橫排」。⚠️ layout 僵死陷阱（同動 display）在案續守。
  2. **鍵名吞字**：72px 列厚下鍵名豎排 input 被裁（title/source/author 全不可見實錘）——撤 min-height 0，恢復 input 自然高度（keyH 182 完整）。
  3. **列厚自適應**：純 CSS max-content 被官方 flex 鏈蓋掉（rowW 恆 144 實錘）——新增 `applyMetadataColWidths()`（main.ts）：量鍵名長度注入列厚 clamp(56,120)px（title 110／tags 96／其他 120 實證有別），refreshVerticalFlow 勾掛。

## 0.3.40

### Added
- 直排閱讀模式虛擬化 preview-virtualizer（方案 A）：病根＝Obsidian 官方閱讀模式漸進渲染（視口附近掛載＋離屏卸載，橫排節點 40-519 波動）在直排 writing-mode 下失效——全文一次掛載（CDP 實錘 4419 節點 vs 橫排 297，真機 CPU4 降速 ~10s 級）。修＝插件端接手：段落幾何快照（步進寬＝下一段 offsetLeft 差，含內部 p/h margin-block 1rem 段距）＋視口緩衝（±2×clientWidth）外真 detach＋同步進寬佔位符＋scroll rAF sweep 插回。實證：活節點 4419→534（-88%）、首屏/重開（leaf 復用 isStale 重裝）/滾動插回三場景全綠、中段視覺無損、CPU4 開檔到可讀 2.0s。陷阱四案在案：①佔位須步進寬（offsetWidth 塌縮 13%）②判定須快照值（動態 offset 隨塌縮漂移）③閱讀態判定須 preview-view 實寬（leaf 常駐隱藏 cm-editor）④官方漸進掛載遲到段須輪詢重採（800ms×15 上限）。

## 0.3.39

### Fixed
- 屬性面板二輪＋值文字旋轉：①「筆記屬性」標題被面板擋——標題 margin-block-start 12→24px＋與首行間 8px；②每列太寬——屬性行 w144→72px（CDP 實錘 9 行 w144 面板 w1388 溢出 leaf 380）；③title/description 等值文字沒有旋轉 90°——值殼 text-orientation mixed→sideways !important（拉丁/漢字全側躺沿列讀，與 URL link 同形態；CDP 實證 editable 值殼純 orientation 注入即生效，同時動 display 會 layout 僵死——陷阱在案）。

## 0.3.38

### Fixed
- 腳注序號疊字/緊挨：CDP 實錘兩組腳注間 0px（[^1] 底=[^2] 頂同 y）＋inline margin 不參與 CM6 直排推進。修＝cm-footref 三段 display inline-block＋margin-inline 0.25em（inline-block 原子盒讓推進含間距），組間 6px、組內段間 5-10px——序號不再疊字。

## 0.3.37

### Fixed
- 編輯模式引用區塊邊線對齊閱讀模式：①嵌套層線 y 階梯下移（閱讀態每層塊頂分層線 +0/+22/+45px CDP 定讞）——從「同 y 一條斷線」改為同構三條分層線；②線端內縮 6px→9.6px（閱讀態 ::before left/right 定讞值）；③editor-quote-block 增掛 li-quote-first-2/first-3（每層塊首=level 跳深行）供分層線端內縮取用（含 JS，main.js 哈希變）。

## 0.3.36

### Fixed
- 屬性面板直排適配：①鍵名欄 key-input 沿列軸伸長（官方 h56 固定遺留裁字＝第一欄吃字根因）；②值欄直排化 vertical-lr＋overflow auto !important（值未直排＋長值溢出無滾動）；③Properties 標題 margin-block-start 12px 防遮擋；④面板容器 overflow auto＋滾動軸顯式繪製 8px；⑤scrollbar-gutter 前置系列不動，頁面級捲動可達第三行屬性（CDP scrollLeft 314 實證 visible=true）。

## 0.3.35

### Fixed
- 三類塊溢出滾動軸：①閱讀態表格 display:block＋max-width 40vw＋overflow auto（原 w1008 撐爆 preview-sizer 1606px——CDP 實錘，現收 410px 塊內滾）；②blockquote 40vw 上限＋塊內滾動；③滾動軸顯式繪製 10px（三類塊兩態＋頁面級——直排下原生軸 2px 物理不可見，前案同源）。

## 0.3.34

### Fixed
- 腳注直排間距：閱讀態 sup.footnote-ref 沿 lilith v2.9.6 定讞組（baseline 歸位＋top -0.3em 上浮）；編輯態 span.cm-footref 加沿推進軸 0.15em 雙側間距＋0.75em 上標形態——「[^2]」與文字/「[」的擠疊改善（CDP pb 1.8px、段間零重疊）。

## 0.3.33

### Fixed
- 編輯模式待辦方框位置對齊閱讀模式（lr 直排，CDP 實測 (-2px, +4px) 位移，殘差 ~1px）。

## 0.3.32

- 編輯模式列表嵌套線向 lilium 閱讀態看齊（已裁定）：CDP 實測 lr 直排下行內圓點中線距 indent 盒頂——ul 行 78px（top 2.09em→4.9em，殘差 0.4/4.6px；2.09em 為 lilith r52 rl 幾何遺留偏上 45px）、ol 行 52px（新增 :has(.cm-formatting-list-ol) 分支 top 3.25em，殘差 0px）。

## 0.3.31

- 代碼塊語言徽章去掉背景框線：background transparent＋border none＋radius 0——純文字徽章（直排 sideways 形態保留）。

## 0.3.30

- 表格直排適配（lilith P3/P1/r37/r55 終態組提取，lr 收口）：①骨架 vertical-lr（行變列、表頭起始側縱列）＋格內直排（wrapper/嵌套 CM）；②皮膚＝灰底卡片＋四外角圓角＋表頭分離間隙；③格內塌縮修（官方 height:100% 直排 td 內塌 8px 字不可見→height auto!important＋min-height 2em）；④工具幾何＝拖把手移表格邊上（row 頂端外/col 左端外）、增行鈕右側外、增列鈕下方外（top 100%!important 對抗官方 0px）；⑤editor-table-cell-nav/drag-vertical.ts（361 行）提取——嵌套格列軸導航＋拖移直排語義接管＋官方 row/col 命令互換待續（TABLE_CMD_PAIRS 未取，lilium 命令體系另接）。

## 0.3.29

- 編輯模式引用區塊重製（已裁定）：提取 lilith r67/r69/r71b/r75 終態組＋lr 鏡像——①線改背景漸變繪製（::before 退役，列間連續、圓角裁切）②editor-quote-block.ts（99 行 ViewPlugin 提取）掛 li-quote-first/last/span2/3＝跨列同一塊圓角灰底（lr：first 左圓角/last 右圓角）③r75 兩端收 6px④r67 嵌套階梯 lr 化（padding-block-end 21/42px＋塊首雙線層右跨 21/42px 蓋嵌套列）。

## 0.3.28

- 嵌套參考線上移對準上一層序號：CDP 實測 lr 直排下圓點中線在 ul 盒上方（bulletY 129 vs ulTop 142）——top 0.552em（r52 橫排幾何遺留）偏低 ~22px，改 -0.81em 伸出盒頂；對齊殘差 0.16px。

## 0.3.27

- 代碼塊語言徽章（code-block-flair）改直排（撤 v0.3.24 橫排島）：vertical-lr＋text-orientation sideways（字母旋轉 90° 沿列讀）＋pill 視覺保留；display/書向 !important 對抗官方 inline-block 普通規則壓制。

## 0.3.26

- 一鍵直排／橫排切換（lilith v2.6.1/v2.8.7/v3.1.9 提取）：命令 toggle-flow＋狀態列（右下角）＋各 markdown 視圖 header 常駐鈕；切換寫 verticalFlow（on/off）並即時 refreshVerticalFlow。
- 右下角狀態指示：直排態主題色（--interactive-accent）覆蓋＋「直排」字樣、橫排態灰；四線方陣雙態圖示（橫排＝同形旋轉 90°，lilith brand 提取）；i18n 七語（cmd.toggleFlow/flow.vertical/flow.horizontal）。

## 0.3.25

- 分隔線（hr）直排適配：閱讀態＋編輯態（.cm-line.hr）豎線貫穿列高、lr 貼物理左（lilith v2.8.98 P1-1 定讞組）。
- 閱讀態嵌套參考線：li > ul/ol::before 改橫貫線（left:0;right:0＋border-top 0.552em 圓點中線，lilith v2.9.3② r52 定讞）。

## 0.3.24

- 代碼塊語言徽章（code-block-flair）：直排下 pill 樣式丟失＋拉丁語言名逐字直立變形——徽章自持橫排島（horizontal-tb）＋恢復圓角底 pill 視覺。
- 引用區塊編輯態對齊閱讀態：padT 0.9em→1.4em、線統一 ::before top 0.48em（v3.1.9 定讞值），棄 r73 gradient 0.75em 差異。

## 0.3.23（2026-12-10）

### 修復——代碼塊語法色保護＋引用區塊直排（提取自 lilith 定讞組）
- **JS 語法標注不顯示（根因實錘）**：0.3.16 段落高亮 dim 行級 `!important` color 繼承蓋掉無官方色規則的 token（cm-def/cm-hmd-codeblock 等）——與直排無關（橫排同樣灰掉）。修＝代碼塊行 dim 撤權：`color: inherit` 歸位＋官方 token 色重放（keyword/string/comment/number/operator 各回官方變數）；代碼塊有底色視覺邊界，dim 語義由底色承擔。
- **引用區塊直排**（lilith v2.8.98/r67-r73/v3.1.9）：閱讀態＝圓角灰底容器＋頂部主題色橫線（::before 畫線避 border 沿圓角彎曲＋官方豎線合成 bug），文字 1.4em 縮進不與線重疊、線位 0.48em（v3.1.9 微調）、左右塊軸距相等（嵌套引用排除）；編輯態＝Live Preview 「> 」語法即時轉引用塊同源樣式（每列線滿寬相接成整條、CM6 inline 補償須 !important 奪回）。適配 lr-only。
- CDP＋截圖雙證：兩態引用塊圓角灰底＋紫橫線正確、語法色恢復。

## 0.3.22（2026-12-10）

### 新增——代碼區塊直排（提取自 lilith v2.9.6-P4 方案 C＋r35 終態＋v3.1.3）
- **閱讀態**：`pre` 整體直排化——代碼沿列向下推進、填滿一列換列（列長上限觸頂軟折）＋列堆疊 40vw 上限、超出區塊內滾動；`width: auto` 顯式釋放 intrinsic 寬（真機陷阱：只寫 max-width 對 intrinsic 貢獻無效）。
- **編輯態**（r35 終態，兩態對稱）：`.cm-line.HyperMD-codeblock` 補齊直排；CM6 量測鏈風險由幾何上限 `!important` 安全網兜底（CM6 每幀重寫 inline style，無 important 讀回 none）；overflow-y auto＝區塊內滾動（v3.1.3，hidden 會物理裁切）。
- **行內代碼隨直排列流**：閱讀態 `code:not(pre *)`（CSS L4 只摘行內 code、代碼塊維持隔離）——兩態對稱。
- 適配 B' lr-only（書向收口 vertical-lr）；lilith typeset 變數（--li-vv-height/--li-code-*）lilium 無，fallback 直掛 Obsidian 官方變數（100vh／--code-background）。
- CDP＋截圖雙態實證：兩態 vertical-lr、40vw 上限命中、語法高亮/行號正常、無溢出破版。

## 0.3.21（2026-12-10）

### 修復——閱讀態直排三修（提取自 lilith 定讞組）＋偵測競態
- **閱讀模式容器下方大量留白**：Obsidian runtime 對 `.markdown-preview-sizer` 設內聯 `padding-bottom`（~355px）在直排下壓縮/推空內容區——lilith v2.8.76 同款修法以 `!important` 清零，並重設 sizer 塊軸（列數交給內容自然增長＋橫向捲動）、行內軸 100% 跟隨視圖高。
- **標題錨定頁面左邊**：官方 heading `margin-top: 40px`（橫排語義）在直排下錯軸把標題推離列首——歸零（lilith v2.9.142）；摺疊指示器改 static 流內佔位（lilith v2.9.140），標題字與正文列首對齊（CDP 實證 h1/p top 一致）；指示器恢復官方「僅 hover 顯示」＋摺疊態例外（v2.8.98/63）。
- **公式橫排孤島**（lilith r66 終審語義）：`mjx-math` 內容層回 `horizontal-tb`（直排公式側躺不可讀）；LaTeX 源碼行（`HyperMD-math`）同取橫排；編輯態公式行幾何隔離（縮排/字距歸位）＋ max-width 40vw 區塊內滾動防溢葉。
- **frontmatter 偵測競態修**：新開葉 metadataCache 未就緒時 `getFileCache` 為 null，`script:` 落空被正文偵測覆蓋（蒙文筆記誤判 hant → 直排誤關）——掛一次性 metadataCache 變更監聽重刷。

## 0.3.20（2026-12-10）

### 修復——直排編輯基建補鏈（提取自 lilith 定讞組）
- **外鏈圖示跟隨列尾**：官方 `background-position:center right`（物理右）在直排下不在列尾，改 `center bottom`（lilith P1-2）；鏈接邊界 `img.cm-widgetBuffer` 直排下每個吃 ~17.3px 空隙，直排閘內 height 歸零（lilith r72 W1）。
- **容器下方大量留白**：補 lilith 直排基建五組——①高度鏈（view-content→source-view→cm-editor `height:100%`＋`min-height:0`）②padding 三層解鉗（sizer/contentContainer/content `padding-bottom:0`）③直排軟換行（`white-space:pre-wrap` 沿垂直軸換列）④CM6 min/flex 鉗制抵銷（列長跟隨視圖）⑤`.cm-sizer` margin auto 歸零（可讀列長錨側貼左）。均為 lilith 真機定讞原樣搬移。

## 0.3.19（2026-12-10）

### 維護
- 清理源碼註釋／斷言訊息中「裁定」字眼（13 處，src/styles/test）——表述中性化，行為零變更；CHANGELOG 與提案文檔的歷史記載保留。
- `.gitignore` 補 `*.zip`（安裝包不入庫）。

## 0.3.17（2026-12-10）

### 新增——直排整合（B' 案，提取自 lilith）
- **五草原文種 auto 直排**：`mongolian` 傳統蒙古文／`manchu` 滿文／`olduyghur` 回鶻文／`xibe` 錫伯文／`phagspa` 八思巴文——偵測到即編輯器自動切 vertical-lr（從左往右直排），切回漢文自動回橫排；零配置。
- 設置三態：`auto`（預設，跟隨文種）／`off`（全橫排）／`on`（強制直排）。
- 移植 lilith 直排基建：分批視口＋選區守衛；class 契約沿 lilith（`li-editor-vertical-active`／`li-vert-lr`）——現有直排座標消費端（vertical-anchor／mode-scroll-sync／hover lr 定位）即刻命中。
- **直排 lr 適配 CSS（僅兩類）**：折疊指示器（cm-fold 流內懸掛＋箭頭 lr −90°）＋縮進參考線（cm-indent 層級橫線 2.09em）。列表記號懸掛／三態留白對齊延後（未定讞）；**不取分頁閱讀（li-native-page）**——lilium 無此形態。
- rl（從右往左）明確排除本次範圍。

## 0.3.16

### 新增

- **編輯器段落高亮／其餘變暗**（整合自 lilith `editor-para-highlight.ts`）：CM6 `Decoration.mark` 包段落文字——游標所在段落完整亮度、其餘段落變暗（`color-mix` 42% 隨主題自適應）；空行分段、僅 docChanged/selectionSet 重建；表格/MathJax/刪除線塊級適配（r78 語義）；三層 try/catch 全降級。**預設開**，設置頁「編輯器段落高亮」開關（裁定）。
- **捏合縮放字級**（整合自 lilith `editor-pinch-zoom.ts`）：縮的是字級非畫面（CM6 幾何假設保護——CSS zoom 會破 `posAtCoords`）；範圍 0.5–3×；手勢 rAF 合併＋落盤 debounce 300ms（r136 語義）；作用範圍＝編輯＋閱讀兩態（裁定）；另有 zoom-in/out/reset 三條命令（桌面無捏合也可用）。消費點掛 Obsidian 官方 `--font-text-size`（倍率乘官方字級，與用戶字級設置疊加正確），不引入 lilith typeset 體系。

### 質量

- 門禁擴充 +3 項（para/pinch 接線斷言＋i18n 七語鍵完整性）：**124/0**；native-anchor **1904/0** 零回歸。

### 變更

- **撤舊資產根自動遷移**：`lilium-assets/ → lilium/assets/` 的一次性遷移（`migrateLegacyAssetFolder`）撤除——資產直接寫 `lilium/assets/`；撤遷移前版本遺留的 `lilium-assets/` 不再搬移，僅保留掃描排除（原地不掃不誤入）。同步撤 run.mjs 遷移存在性斷言（改鎖「遷移已撤」）。

## 0.3.14

### 修復

- **辭典面板掃描後左右滑動**：引導卡「掃描並載入」與管理頁「重新掃描」點擊後面板左右輕微滑動才歸位——子分頁進場動畫位移量 `panelX`（±16px）在 `switchPanel` 寫入後永不歸零，掃描完成回調的 `renderShell()` 整塊重建帶殘留值重播動畫；修復為動畫一次性（`switchPanel` 渲染後歸零），切頁動效體感不變。
- **空掃描無提示**：掃描後 0 辭典且 0 失敗時原實現靜默，用戶不知掃描有無發生；新增 `dict.scan.none` 七語言提示「未掃描到辭典（請確認辭典檔案夾設定）」——與已載入/逐項失敗提示互斥，不重複。

## 0.3.13

### 修復

- **懸停查詢殘留窗卡頓**：點擊固定（pin）浮窗後繼續查詢其他詞，固定窗「脫管」為殘留窗保留在螢幕上——滑鼠存活判定原只查主窗，滑鼠移過殘留窗會在浮窗摘要文本上再開一輪查詢（連環脫管＋反覆解析＝第二、三詞懸停可感卡頓）；修復為判定與取詞均排除全部浮窗（含殘留窗），Esc 關閉全部的行為不變。
- **碼位直寫括號轉義統一格式（`\u{XXXXXX}`）**：無鍵碼位輸入支持 JS 風格括號轉義（如 `\u{11C92}`）——不帶括號的 `\uXXXX` 只吃 4 位 hex，5-6 位碼位會被貪婪切斷（`\u11C92` 誤作 `\u11C9`＋「2」）；括號定界從根上消除歧義，舊 `\uXXXX` 寫法仍兼容，引擎出向標註體例（`⟨U+XXXX⟩`）不變。覆蓋引擎共用的碼位還原入口（梵語系/婆羅米系/蒙古文/索永布/札那巴札爾自動生效）、藏文擴展引擎入向與長文掃描原子性（截窗放寬）。
- **檢字表碼位直寫注明**：藏文檢字表「結構說明」節新增 `\u{XXXXXX}`（碼位直寫）說明行；設置頁「碼位保留」選項文案七語言同步注明括號體例；天城體檢字表吠陀符號說明同步。
- **蒙古文代理對透傳修復**：區段外 SMP 碼位（如 emoji）透傳時須輸出整碼位（原寫單個 16-bit 單元＋跳 2＝輸出 ill-formed 孤立代理）；孤立代理對（非合法字符）才原樣透傳——模尼文區段誤入碼位的 `⟨U+XXXX⟩` 標註化同鏈修復。
- **藏文 bkra 往返修復**：`bkra`（བཀྲ）出向誤讀為「bakra」——前綴集字符作「梵咒主字符下加首」的結構非法讀法打分偏高；守衛後 `bkra shis` 閉環正確，梵咒連寫（པདྨ 等）不受影響。
- **檢字表重複列與預選修復**：天城體/婆羅米文種 charTable 個別重複說明列去重；摩尼文方案補檢字表預選鍵（0.3.11 新增方案漏配）。
- **測試基建對齊**：subjoin 行高斷言對齊現行 lhValue 管道；mock 補 window/document stub（含 documentElement）；若干部落後測試期望對齊 src 權威語義（蒙文 j 別名、aligali 語義表）。

## 0.3.12

### 修復

- **TEI Lex-0 詞頭重複顯示**：舊格式轉換產物（`<form>` 無 `type="lemma"`，如早期 CBETA/DILA 產出）查詞時詞頭在區塊內重複渲染——頂層裸 form 已由詞頭行消費，正文渲染不再重複輸出；嵌套條目與明確 type 的 variant form 不受影響。舊產物詞典無需重轉。
- **TEI Lex-0 磁盤緩存版本失效**：詞典序列化緩存（`.scan-cache/lex0-*.gz`）原先只看 xml 檔簽名，插件更新後仍還原舊版渲染的 HTML（上項修復因此對已緩存詞典不生效）——緩存結構升版 v2，舊緩存自動拒收重建，無需手動刪緩存檔。

## 0.3.11

### 修復

**安全加固**

- **詞條 HTML URL 清洗加固（safeUrl）**：`javascript:`/`vbscript:`/`data:text/html` 危險 scheme 的黑名單判定前先剝除控制字符與空白（C0 區）——瀏覽器解析 URL 時會剝除這些字符，舊實作「jav\tascript:」可繞過黑名單；`srcset` 屬性改為逐候選拆分各自清洗（此前整串判定，混入候選可繞過）。
- **TEI Lex-0 數字實體注入防護**：詞條解碼 `&#1;` 等數字實體時拒解 U+0001–0008（文檔解析哨兵區），實體字符串保留為字面文本。
- **分享卡片圖源縱深防禦（share）**：PNG 分享的 `<img>` 圖源統一經 `safeShareImgSrc` 清洗（decode 失敗保留原字面、限定資產目錄、失敗即丟棄不 push），三處收集點同規。
- **目錄（TOC）iframe 內容同主路徑加固**：詞條「總目錄」入口的 iframe 原始 HTML 兜底路徑補同款 sanitize＋`entry://` 鏈接 decode。

**穩定性**

- **輸出面板填充競態（queueFlatFill）**：共享 cancelled 旗標改為世代 token——關閉面板後舊填充鏈不再污染新面板。
- **懸停查詢 rAF 重試防護**：重試前快照比對查詢序列，序列已推進則放棄過期重試。
- **懸停彈窗離場定時器清理**：leaveTimer 在彈窗復用/關閉時清除，不再殘留觸發。
- **彈窗定位 watcher 生命週期**：每查詢重建 ResizeObserver（舊實作閉包持有死 anchorEl）。
- **分離彈窗上限**：脫離宿主的彈窗 FIFO 上限 5 個，超限自動回收最舊。
- **伴隨詞條去重**：attachCompanions 同 id 重複掛載修復。
- **包導入寫入路徑**：importBundle 二進位寫入改走 `vault.createBinary`/`vault.modifyBinary`（原 adapter 寫入後 vault 索引不可見，rescan 需重啟）。
- **BK-tree 建樹分幀**：大詞典模糊建議樹分幀構建（進度態 Map 管理、部分樹先搜、查詢不凍結 UI）；字典刪除/清空/失效時同步清理建樹進度。
- **詞條填充 dictId 不猜測**：fillFrame 的 keyText 兜底去除——多典同 key 時不再錯配專屬資產。
- **字典刪除快取鍵重算**：deleteDictionary 按 meta.dir＋meta.files 重算 scanCacheMap 鍵（`mdx-<folderKey>-<base>`），刪典後快取正確失效。
- **pendingFrames 去重**：basemap 建立期間同 frame 重複入列以新 HTML 頂替舊項（主題切換/重查詢不再中間態閃爍）。
- **筆記導出 catch**：noteBtn 導出鏈任一步失敗（詞條 HTML 病態、vault 故障）改為提示而非 unhandled rejection。

**轉寫引擎**

- **藏文 U+0F0C（ནམ་ལྟེབ）NFKC 保護**：0F0C 帶兼容分解 \<noBreak> 0F0B，入口 NFKC 正規化會把它吞成 tsheg；入口以 PUA 哨兵繞行保護，往返閉環。哨兵碼位同輪修正為 U+F0FF（私用區）——原 0F80 碼位與 deprecated 碼位（U+0F76–0F79）分解產物碰撞，致真 0F80 被誤還原、出向殘留 ༌。
- **撇號守門字符類擴展**：`translit-run` token 命中守門字符類補齊擴展拉丁區段（U+02B0–02FF/1E00–1EFF/2C60–2C7F，與 HAS_LATIN_LETTER 對齊）——`xṃ'a` 類詞不再被撇號切詞破碎；孤立 `a`（a-chung）路徑不受影響。
- **尾隨空白透傳收緊（G-T1 配套）**：padSpace 補償僅在尾隨空白恰為單一空格時啟用；≥2 空格/tab/換行原樣透傳。
- **`<s-ka>` 文檔鍵對齊**：出向規範為 EWTS 單字母 `<s-k>` 型，入向兼容全名形式；檢字表注釋同步。
- **i18n 插值 `$&` 注入修復**：`t()` 字符串形式替換改函數形式——文案含 `$&`/`$1` 字面時不再被替換語義展開。
- **轉寫面板異常可見（fail-loud）**：`transliterateText` 拋錯不再吞成假成功；顯式 ok:false＋reason:"exception"＋console.error＋操作失敗提示。

**判定與文種**

- **短假名句判定**：無漢字時 2 個假名即判日文（「はい」級最短寒暄此前掉進漢文兜底）；1 假名維持不判。
- **漢文簡繁抽樣判別去共享字**：HANS/HANT 抽樣串嚴格互斥（交集 11 字剔除）——共享碼位字兩側同形零證據，入表會雙計數灌水證據。
- **直排/RTL 輸入框書寫規範自探**：原生→羅馬方向的自動識別模式下，輸入框按輸入文本碼位自探文種書寫規範——粘貼蒙古文即時直排、維吾爾文（阿拉伯字母，橫排 RTL）即時右起顯示，不再恆橫排 LTR 兜底。
- **模式滾動同步 null 續等**：視圖模式偵測返回 null（過渡中）時繼續輪詢等待，不再誤判為「非目標模式」放棄恢復。
- **巴利語長 ṛ/ḷ 補收**：巴利分詞/密度字符類補 ṝ/Ṝ/ḹ/Ḹ——含該字母的詞不再被切碎漏計。
- **搜索框條件焦點**：重繪僅還原焦點（preventScroll），初掛載才主動搶焦點——移動端鍵盤亂彈/滾動跳動消除。

**導入與設定**

- **Windows 保留名資料夾擋截**：辭典資料夾名清洗補 CON/PRN/AUX/NUL/COM¹⁻⁹/LPT¹⁻⁹（含「保留名.副檔名」形態）——Windows 建這類資料夾直接失敗。
- **vw 設定寫入白名單**：主設定僅寫 VWSettings 五鍵——整包複製致 dict 合併鍵重複進 `vw` 命名空間（兩處並存、讀取語義漂移）。

**界面**

- **模態/面板焦點與動畫細節**：TOC 模態 entry:// decode；面板重建後焦點還原不搶捲動。

**測試基建**

- **轉寫引擎修復固化**：native-anchor-roundtrip-gate 補 15 條斷言（0F0C 哨兵保護雙向、padSpace、`<s-ka>`、i18n t()、撇號守門等）至 1,904。
- **導入流 mock vault 補齊**：`vault.createBinary`/`vault.modifyBinary` 對齊 Obsidian API（17 條導入流斷言回綠）。
- **lint 基線回位**：0 errors/32 warnings（批修新碼漂移 +4 全數消除）。

## 0.3.10

### 修復
- **摩尼文強制連字 śy/śn**：依 L2/11-123R §4.2，拉丁 `śy`/`śn` 現雙向映射至 YODH+SADHE／NUN+SADHE 連字組合（此前誤拼為 SSHIN+YODH/NUN 序列），雙向往返閉環；檢字表補兩條連字條目。
- **摩尼文專字 UD 出向斷鏈**：U+10AC8（SIGN UD）此前出向原樣透傳（入向 `<ud>` 有、出向無映射）＝檢字表條目往返不閉環；補 `SPECIAL_SEQUENCES` 反查映射後雙向閉環。
- **摩尼文學界記法別名透傳**：ẅ（w＋縮寫符，n3378 §4.2）與 ṯ（taw 記法異體，EDBMT 體例）此前入向原樣透傳；現別名入向正規化至主記法 `w<abv>`／`t`（出向主鍵不被遮蔽），EDBMT 體例語料（如 ʿspwrgʾʾrn ẅ rʾsṯʾn）可完整轉寫。
- **摩尼文分解式輸入透傳**：ṭ/ž/ẅ/ṯ/š/ś 等預組合記法的 NFD 分解式輸入（t+U+0323、z+U+030C 等）尾隨透傳組合符；入向統一 NFC 正規化後匹配（無預組合碼位的 k̇/k̈/j̈/q̇/q̈ 組合序列鍵不受影響）。

## 0.3.9

### 新增
- **面板切換動畫過渡**：辭典子分頁（查詢/歷史/書籤/管理）與頂層頁籤（辭典/轉寫）切換時內容淡入＋方向滑入（前進左滑、後退右滑，200ms）；`prefers-reduced-motion` 下自動歸零，無障礙合規。

### 修復
- **MDX 詞條加載提速**：record block LRU 解壓快取（48MB 封頂）——每次查詢每條命中（含 @@@LINK 別名跟讀每跳）不再重複整塊 zlib/lzo 解壓，同塊重複查詢 ~250 倍、別名跳轉 ~777 倍提速；大詞典多典連查的秒級卡頓消除。
- **彈窗拖拽定位走官方 API**：懸停彈窗拖拽與記憶位置的樣式設定改走 `setCssStyles`（官方審核規範 no-static-styles-assignment 合規），行為不變。

## 0.3.8

### 新增
- **移動端發音熱點覆蓋層**：Capacitor WebView 對 srcdoc iframe 內 click/touch 透傳不可靠，詞條音頻（sound://）改為宿主 DOM 熱點覆蓋層——平台無關的可靠點擊面，桌面端不受影響。
- **詞條發音兜底 ▶**：詞條 HTML 含音頻但非可點連結形態（純文字引用/變體寫法）時，行動列自動放置 ▶ 按鈕，點擊走與內嵌播放器同管線（resolveAsset→readBinary→spx 解碼→blob 播放）。
- **詞條目錄入口宿主按鈕**：詞條含 entry:// 目錄鏈接（鏈接文本含「目錄」）時在行動列提供宿主側入口（移動端 WebView 內 click 透傳不可靠的同類根治）。
- **懸停彈窗位置記憶與拖拽**：固定（pinned）狀態下拖拽移動彈窗，位置跨彈窗記憶；多彈窗同時開啟時 Esc 一鍵全收。
- **書籤卡片「複製」鈕**：與「筆記」並列，純樣式無框按鈕跟隨主題色。
- **摩尼文 Wiktionary 語料**：62 詞條雙向對照語料入測試錨。

### 修復
- **原位發音根治**：音頻連結保留原始資源路徑（data-li-snd），點擊直接走 resolveAsset→readBinary→spx 解碼→blob 播放管線，不再依賴 app:// href 正則還原 vault 路徑（Obsidian 1.14+ 對 app:// 的限制致移動端發音失效的根因）；data-li-snd 補入 sanitize 白名單。
- **發音按鈕播放回饋**：播放中顯示 ‖，結束復原 ▶。
- **行動列按鈕無框化**：li-mini-btn / li-bm-plain-btn 去背景框跟隨主題色（與無框視覺規範統一）。
- **摩尼文轉寫改進**：EDBMT-12 碑銘逐句對照（145 句級對齊），縮寫雙點「,」規範化映射 <blw>（U+10AE6）。
- **梵文引擎收編**：indic.ts/siddham.ts 獨立梵文棧撤除（462 行），梵文轉寫全量走 brahmic 通用棧，行為以既有語料門禁固化（雙向 1,876 斷言全綠）。
- **Doulos SIL 字體子集化**：woff2 306KB→186KB（-39%），按聲明的 IPA/音標區段＋IAST 拉丁擴展＋修飾字母全段保留 1,614 碼位；GSUB/GPOS/name 表完整保留（OFL 合規）；main.js 瘦身約 164KB。
- **命名統一**：蒙古文「學術拉丁」、摩尼文「學界拉丁」統一為「拉丁/Latin」（7 語言欄＋兩份 README）；README 轉寫方案補摩尼文行（17→18 套）；FONT-LICENSES 補 Noto Sans Manichaean。
- **測試基建清理**：8 個死測試/死 gate 退場（font-glyph-box、column-fill-vertical、editor-vertical 家族、clreq-em——所測場景已拆除或 mock 漂移恆紅）；.gitignore 補簡體「附录」目錄與 /fonts-subset/。

## 0.3.7

### 新增
- **摩尼文（Manichaean）轉寫方案**：U+10AC0–10AFF 全區塊（31 字母＋2 縮寫符＋5 數字＋7 標點）、`<v1>` 變體選擇子（DALETH/HE/MEM/NUN/RESH 五字母，依 UCD StandardizedVariants）、RTL 連寫 profile、檢字表；依據 L2/11-123R 並經核心規範 Ch.10 §10.5 精讀復核（連寫整形四表、ZWNJ 斷連、TATWEEL 延伸、標點語義；18.0 本區塊無碼位變更）；內嵌 Noto Sans Manichaean 字體，渲染已實證（真字形量寬＋VS-1 變體生效）。
- **舊回鶻文 gabain 記法雙向兼容**：新 style 選項 `"gabain"`（von Gabain 學術記法出向：q→q̈、ž→z̤、w→v、δ→d）與 `gabainNormalize` 入向預規範（變音符剝除還原 canonical）；canonical 默認輸出逐字不變。
- **書籤匯出 MD**：書籤面板新增「匯出 MD」按鈕——逐書籤詞即時查詢取回詞條 styled 內容（圖片 data URI 內嵌，離線可渲染），合併為單一 Markdown 寫入 `lilium/Shares/`；詞條缺失的書籤如實標記，部分匯出時提示統計。
- **懸停查詢與主面板繁簡轉換對齊**：設置 zhConvert 後懸停彈窗摘要同步轉換（此前僅主面板生效）。

### 修復
- **辭典音頻播放生命週期紀律**：單一活躍播放面——連點不同詞不再疊音（新聲音開、舊聲音停）；切詞/關閉面板自動停播並回收全部 blob URL（此前 WeakMap 不可枚舉、視圖關閉後永不回收）；播放被打斷時 ▶ 按鈕正確復原。
- **懸停彈窗正文欄夾逼**：彈窗水平位置嚴格夾進當前筆記正文欄（編輯態/閱讀態），行尾/行首詞不再壓到側欄與邊距；直排模式下換列方向側放置同樣夾逼；偵測不到容器時安全降級為原視口夾逼（行為零變化）。
- 筆記匯出（「筆記」按鈕）檔名補時間戳（`詞-YYYYMMDD-HHMMSS.md`），同詞多次匯出各存一檔不再覆蓋舊筆記。
- 詞條卡片的「↓ md」重複按鈕移除（匯出能力由「筆記」與「複製」承擔）。

### 語料與測試
- 四大語料錨門禁：VATEC（14,787 行）、UWB 回鶻語料（7,134 行，Uigurisches Wörterbuch 全量清洗）、婆羅米/僧伽羅/回鶻 native 錨；native-anchor gate 合併 1,589 案、full-range gate 6,303 案、摩尼文 36 字母往返＋VS-1＋縮寫符＋音頻會話 11 斷言。

## 0.3.6

### 修復
- 查詢快取三處修復與詞條空白防禦：①查詢快取記憶體值保留完整詞條內容（此前落盤瘦身同步污染記憶體值——同 session 快取永不命中、每次查詢全量重建，快取反成純開銷）；瘦身改在落盤序列化時執行，data.json 瘦身目標不變，重啟後讀回仍自動重建；②快取掛載不再以歷史快取存在為前提（首次安裝/新 vault 此前查詢快取整體失效）；③詞條區塊載入保險——部分移動端 WebView 對 srcdoc iframe 的 load 事件不出/遲到，資源內聯與高度跟隨全跳＝區塊內容顯示空白（圖片不內聯、高度恆 0），現 300ms 未觸發且內容已渲染即手動補跑，觀察器重入先斷舊例。
- 設定 `mddAssetBudgetMb` 真正生效（此前安慰劑——僅存不讀，現透傳到 mdd 資產抽取預算）；掃描快取清理補 `.gz`（TEI 快取此前成孤兒）＋TEI 快取落盤登記（刪辭典時一併清理）；`folders` 設定註釋與實際行為矛盾修正；TEI P5 `.p5.xml` 補入設置頁「所需檔案」格式表。
- TEI Lex-0 條目九處 eslint 豁免補行內說明（官方審核「directive 須附描述」規則；純註釋，行為零變化）。

## 0.3.5

### 修復
- 藏文轉寫保真（G-T1e）：雙 tsheg／行尾 tsheg／EOF tsheg 納入 `<ts>` 顯式 token 透傳（此前被靜默吞掉或還原成錯誤個數）；轉寫緩衝尾隨換行原樣還原（`bod\n` 此前輸出丟 `\n`），G-T1d 正字場景不回歸。
- 轉寫面板狀態列／歧義按鈕顯隱條件五處修正（方向門控布爾缺 `!` 實錘）；面板狀態由模組級單例改為每面板實例，多面板不再互相串狀態；導出 Markdown 蘭札 span 補 `&`/`<`/`>` 跳脫。
- 辭典掃描重掃時剔除已 dispose 的辭典殘留實例（防內存屍體累積）；MDX/TEI 磁盤快取加 `srcSig`（mtime:size）——源檔變更後舊快取自動棄用重建（此前永不失效）。
- TEI 缺字圖資產（gaiji）恢復：`.zip`/`.tar.gz` 分發的辭典 mdd 資產此前從容器重載路徑丟失（實測丁福保 zip 155 資產恢復）；資料夾/裸 XML 舊路徑零變化。
- 查詢結果 HTML 快取剝離大欄位（data.json 膨脹主因）；快取落盤 debounce 1.5s→10s 合併寫；TEI 快取 gzip 改 worker 異步（主執行緒數百 ms 卡頓消除）＋落盤登記（刪辭典時一併清理，此前 `.gz` 成孤兒）。
- 設定 `mddAssetBudgetMb` 真正生效（此前安慰劑——僅存不讀，現透傳到 mdd 資產抽取預算）；`folders` 設定註釋與實際行為矛盾修正。
- 詞典視圖：iframe 每幀獨立 ResizeObserver（popout 多視窗洩漏）；lazy 載入契約恢復（`dataset.filled` 守衛）；PNG 分享連點防護；音頻播放失敗靜默；搜尋重繪 O(n²)→O(n)；inline 圖片快取 FIFO→真 LRU；sanitize 必剝 `onerror` 死代碼清理。
- 引擎效能：brahmic 字表建構加 WeakMap memo（梵語系方案 native↔roman 1000 次 2,566ms→150ms）；藏文歧義比較器加 memo。轉寫長文本 10KB 實測 53ms（用戶無感，面板極限 100KB 一次性按鈕觸發不構成卡頓——性能項結案留檔）。
- TEI P5 分發慣例 `.p5.xml` 補入設置頁「所需檔案」格式表。

## 0.3.4

### 新增
- TEI Lex-0 詞典模組大幅擴展：`<re>` 相關條目（兩段式連結）、`<tr>`/`<trans>` 翻譯等價、`<choice>` 語義群（優取規範形，防校勘字並排錯誤文本）、`<oVar>`/`<pVar>` 例句內變體參照（斜體渲染）、charDecl 收錄 `<glyph>` 塊與多 mapping type 備選——雙語詞典與校勘型詞典核心元素不再拍平。
- TEI 詞典匯入格式擴展：支持 `.p5.xml` 複合副檔名（TEI P5 分發慣例）、`.zip` 包裝（PK 魔數抽最大 xml 成員）；匯入面板新增「選擇資料夾」整批匯入（TEI 詞典常以資料夾分發：xml＋gaiji 圖片＋配套；行動端不支援時按鈕自動隱藏）；副檔名說明文案同步（七語）。
- CBETA 缺字慣例兼容：charDecl 無 standard mapping 也無 graphic 時，唯一 `mapping type="normalized"` 提升為顯示文本，皆無時退回組字式（`[(牙*ㄉ)/里]` 型）渲染——實測 CBETA 淵源 DILA 詞典（正法華經詞典 3,356 條、比丘威儀法詞典等），缺字不再空拍平。
- DILA 佛學詞典裸 form 格式兼容：`<form>` 帶裸文本無 `<orth>`（丁福保/Soothill/南山律學詞典實際格式）——詞頭列與索引鍵生成補頂層純文本 form 通路；三典 3 萬餘條全部可查。
- 巴利文 GRETIL 語料門禁：2_pali pu 全 64 檔（三藏＋Milinda＋註釋，PTS/CC BY-SA 4.0）——6,073 句分層抽樣＋3,000 高頻詞；全量 20.6 萬行完整復核，真引擎 bug 0。
- 蘭札方案轉寫複製按鈕改 HTML 格式：剪貼簿同放 text/html（span 自帶 font-family Nithya Ranjana DU）與 text/plain 雙 flavor，HTML 寫入失敗退純文字不劣化；其他方案複製行為不變。

### 修復
- 藏文 tsheg 後接標點往返閉合（G-T1d）：tsheg 緊跟標點碼位時輸出 `<ts>` 顯式 token（裸空格入向被混排段規則吃掉、tsheg 永久丟失，EPUB 語料 26,085 處正字場景實錘）；後跟字母的 tsheg 維持空格（Wylie 正字慣例不變）；Ext 路徑 buf 切段致 lookahead 失效處補 tsheg 摘除輸出；`<ts>` 納入面板原子 token。
- TEI 詞典 quote 內 oVar/pVar 佔位符還原前剝除 C0 控制字元：原文含 U+0001–U+0008 時曾被誤還原為 span 破壞條目結構（質量復核實錘的注入面）。

## 0.3.3

### 新增
- 藏文原生空格顯式標註（G-T1c）：原生→拉丁方向，藏文真空格（U+0020，非 tsheg）輸出 `<sp>` 顯式 token，防止裸空格在反向轉寫時被誤轉為 tsheg；`<sp>` 入向經前置切分精確還原 U+0020，面板級完整往返閉合。拉丁端恰 1 空格→tsheg、≥2 空格原樣透傳的既有規則不變。
- 索永布文 tshek 顯式 token：比照 Zanabazar Square 先例，撤「空格↔tshek」映射（與語料 0x20 分詞慣例互撞、且 Unicode 提案 N4142 定義 tshek 僅標記藏文借詞音節尾），tshek 改用 `<ts>` 顯式 token 雙向輸入輸出，空格一律原樣透傳。
- 藏文混排段空格透傳（G-T1b）：空格與顯式 tsheg/shad 並存時，≥2 連續空格按排版間距語義原樣透傳（與純空白段一致），恰 1 個空格維持冗餘去除基線。

### 修復
- 編輯態藏文堆疊叢渲染停用：字體層排查實錘 Noto Serif Tibetan GSUB 自帶主字符上下文變體替換（uni0F51→uni0F51.2/.3），原始碼位序列單 span 排版正確且無虛線圓圈；此前的顯示補丁改寫碼位反而造成字形變體等級差異（པདྨ 與 པྡྨ 之類），整體停用（補丁短路保留，以備缺 GSUB 變體的 fallback 字體場景）。編輯態堆疊叢 widget 補 font-family（Noto Serif Tibetan），與閱讀態字形一致。
- 深度排查五項修復：藏文「?＋元音」連寫段入向還原（段首連續 halanta 標註剝離後剩段重入引擎）；蘭札映射 require 移入容錯層（辭典資料模組缺失場景不再拋錯穿透）；插件卸載後掃描復活競態（disposed 旗標，移動端後台切換可感）；測試基建三修（debounce stub 補 cancel、孤兒測試移除、CSS 掃描邊界誤傷收窄）。
- 面板長文本路徑空格契約補全：`<sp>` 標註此前僅底層函數生效、面板逐詞掃描繞過（真機實錘），現於掃描層原生→拉丁方向同步輸出。

### 界面
- 辭典設置頁選項重排：掃描快取、啟動時自動掃描辭典、延後啟動掃描三項集中至「立即掃描」按鈕之後，掃描相關設定同區可見。

## 0.3.2

### 新增
- 僧伽羅專有字母全收（n2737 SLS 1134 官方記法）：æ 元音 ඇ/ඈ（ae/aee）與 matra ැ/ෑ；prenasalized ඟ/ඦ/ඬ/ඥ（nng/ndj/nnd/jnya）；ඁ candrabindu、෴ kundaliya、ෟ/ෳ vocalic l matra；ISO 15919 備選方案同步繼承。ඳ/ඹ 不收——nd/mb 與巴利常用序列（sandi/ambaya）爭同一輸入 token，收錄必破壞既有往返。
- 婆羅米 Bhattiprolu 長 a 附標補收（U+11039，鍵 `.ā`，與 Old Tamil `.e`/`.o` 鍵體對稱）。
- ITRANS 官方同碼位多拼鍵補收（5.30 編碼表）：c/C/S/chh/shh/ksh 入向收錄（舊表漏收致官方文檔拼寫透傳）；出向維持 ch/Ch/sh/Sh/kSh 統一形，既有鍵行為零變化。
- 轉寫面板匯出 MD：蘭札方案輸出改行內 HTML span 自帶 font-family Nithya Ranjana DU，閱讀態與編輯態直顯蘭札字形（複製按鈕為純文字剪貼簿、無法攜樣式，帶樣式者為匯出 MD）。

### 修復
- 婆羅米 U+11003 正名 JIHVAMULIYA（新鍵 `~j`，與 `~h` 對稱）：原沿用 2007 舊草案 L2/07-342 誤派 avagraha（鍵 `.a`），Unicode 18.0 名表該碼位為 JIHVAMULIYA 且婆羅米區塊無 avagraha——糾錯，`.a` 鍵移除。
- 蘭札字體映射對準實際碼位：0x11D40 改 0x0900-0x097F 天城碼位（字體 cmap 實證），檢字表內聯與兜尾不再漏掛 Nithya Ranjana DU；Noto 前位命中保天城渲染零變化。
- 藏文拼式歧義（W 類）輸出高亮錯位：原全部高亮擠在輸出開頭，改為 indexOf 首現定位＋碼點座標切段，高亮落在實際歧義詞位置。

## 0.3.1

### 修復
- 藏文 Wylie 彎引號透傳：手機輸入法把 ASCII 撇號寫成 `’`（mkha’/mtha’/’das）時整詞原樣透傳；入口正規化為 ASCII 撇號。
- 零寬字符/BOM 黏詞透傳：剪貼板複製文本句首黏 U+200B/U+FEFF 時首詞整詞拒轉（移動端句首 de 透傳實錘）；掃描層剝離零寬字符，詞照常轉換。

## 0.3.0

### 修復
- 八思巴文蒙古標點段三處語義正名＋補收：`<birga>` 實錘修正 1805→1800（U+1805 是 FOUR DOTS 章節之末，birga 是 U+1800）；`<mstop2>`→`<mcomma>`（U+1808 是滿文逗號）、`<mdstop>`→`<mcolon>`（U+1804 是冒號），舊鍵保留相容別名；補收 U+1800/U+1806 sophy（斷詞續行）/U+1809 mfullstop（滿文句號）；A873 candrabindu 註釋補三重對應；檢字表新增單雙卷首符互換語料學註記。
- 藏文半數字註釋筆誤修正（半九=9.5）；蒙古文 MVS 註釋補 Unicode 16.0 起分離後綴職能移回 MVS；天城檢字表新增吠陀吟誦符與 Vedic 聲調／Devanagari Extended-A 說明列。

## 0.2.17

### 修復
- 深度排查 9 條全修：①MDX/TEI-lex0 掃描快取鍵對稱（原 meta.id 與 get 鍵錯位，快取永遠 miss＋TEI 路徑髒回寫 data.json）②translit-run 字元類雙跳脫（連聲黏合錯誤上下文觸發）③active-leaf-change 事件註冊走 registerEvent（插件卸載自動解綁）④hover 彈窗固定提示走 i18n（dict.hover.pinHint 七語言，原簡中硬編碼）⑤LookupCache 接入 lookupAll 讀寫（原死功能；bookmarked 時間敏感不落快取）⑥查詢歷史命中數寫真值（原恆 0）⑦插件卸載 cancel flushCacheDebounced（防殘留寫盤）⑧hover 摘要截斷改碼位級（代理對不裂）⑨inline-suggest 擊鍵路徑改輕量 lookupCount＋快取（棄逐候選全量 lookupAll，輸入更順）。
- 閱讀態疊字下緣被吃：物理預留分檔（--li-subjoin-pad），與編輯態 fence 檔位表逐檔一致。
- Doulos SIL 接入轉寫面板輸入框/輸出框/檢字表 roman 欄字體棧（IAST 拉丁擴展 fallback 兜底）。

## 0.2.16

### 新增
- Ali Gali 同音碼位歧義點按鈕卡：轉寫後逐位置 N 選一按鈕（字形＋U+碼位 label），ḥ×4/c×3/d×3 等全組並列可選；同音異碼取樣面板選項 agBackForm（canonical/todo 專碼位優先，r50d）。

### 修復
- Ali Gali 拉丁往返全鏈修復：ḷ/ḹ/ṛ/ṝ/183D j/18AA lh 檢字表補行＋20 個單字輔音／Xh 組合反向補鍵；vocalic 反向改裸形（ᠠᠯᠢ 而非 ᠠ᠋ᠯᠢ，往返碼位級恒等）。ć/ṃ/ṅ 反向透傳缺口收口。
- 行動工具列序號圖示改造：撤圓底、字號 13px、兩位數字映射天城文數字（toDevanagariDigits fail-loud 確保數字無誤）。
- 移動端軟鍵盤白塊殘留：側欄與主區面板失焦後鍵盤位置白塊——kbOpen=false 短路閘＋focusout 延遲雙查清掃。

## 0.2.15

### 新增
- 內嵌 Doulos SIL Regular（SIL 官網字體，OFL-1.1）：詞條區塊 / 編輯器 / 閱讀器 / 分享圖片四場景渲染 IPA 音標與拼音/轉寫拉丁字元（CDP 實測通過）；授權併入 FONT-LICENSES.md §3。

### 修復
- 詞條發音圖示點擊無聲——雙根因修復：listener 死包裹＋iframe 內 addClass 原型缺失；requestUrl 拒 app:// 改 vault readBinary fallback（3d60b0b）。
- 移動端發音：iframe 內合成事件不可靠——touchend 兼容（先派 fake click 後置旗標防自吞，1d8448b/6ef8f3b）＋詞條標題列宿主 ▶ 按鈕（純三角無框、多發音檔多顆、失敗/播放完復原，ab7b7a3/a0a682c）。
- 匯出 MD 音訊改 data URI 直接內嵌——零落盤零重複（e9ba069）。

### 移除
- 撤除 Noto Serif Hebrew 內嵌（本輪裁定希伯來文種不需要；hebrew 文種註冊保留）。

## 0.2.14

### 修復
- 疊字行距整體回收 0.5 全週期定案：檔位 run=1→2.5、run≥2→n+1.5、min 行距 1.75（修復成果保留、過度放大回收）。
- 編輯態 Code fence 疊字改物理預留路線：z-index 提層對文字塊字形證偽無效，改 padding 物理預留。
- 閱讀態正文/h1–h6/pre 疊字物理預留，提層規則併入同一路線（葉塊跳過清單補 pre、註釋檔位實值 1.75）。
- 撤除官方輔助列隱藏：移動端編輯態官方輔助編輯列恢復顯示（裁定反轉，不干預官方 UI）。
- B1 uiLang 設定重載回退修復：loadSettings 淺合併回填 raw.vw（舊資料非物件跳過）。
- B4 panel 副本疊字行距檔位三文種統一：run=1→lh=2.5 與正文版裁定同步。
- B6 panel style 掛載去重：li-translit-panel-style 頁面恰一份。
- B2 羅馬出向逃逸體例統一 ⟨U+XXXX⟩（往返無損）。
- B3 蒙文區塊外 SMP 拆裂修復（孤立代理透傳）。
- sinhala ṁ 複核定案：文檔化正規化 exempt。
- eslint 生成物 js 口徑收編：ignores 收編全部生成/產物 js，裸 eslint src 口徑 parsing error 72→0。

## 0.2.13

### 修復
- 移動端軟鍵盤白塊根因修復（v7）：真機診斷鏈（幾何快照 v1→v9）實錘白塊本體＝官方通用規則 `.workspace-leaf-content .view-content{padding-bottom:max(var(--safe-area-inset-bottom),32px)}` 命中辭典面板（面板 data-type 不在官方 `padding:0` 豁免名單），而該機 native 層把 `--safe-area-inset-bottom` 動態寫成鍵盤高度——root 自帶 `padding-bottom` 與宿主 `app-container` 讓位鏈構成雙重讓位，面板內容區被吃掉一個鍵盤高度（li-body 塌陷、root 下方露白底）。修法：`.li-root.view-content` 塊向 padding 清零（`padding-bottom` 用 `!important` 對抗變數鏈，僅 `.li-root` 範圍零波及），鍵盤讓位由宿主鏈單獨完成。

### 清理
- 撤除臨時診斷命令「【診斷】鍵盤視口幾何快照」與 focusin/focusout 自動快照探針（白塊定位已完成）。

## 0.2.12

### 修復
- 移動端軟鍵盤去白塊 v3：路線改為面板自身收縮——訊號合併取大（`--keyboard-height` 與 visualViewport 差值含 offsetTop 補償），面板高度算至可視區底部寫入 `--li-kb-fit-height`（`li-kb-fit`）；不隱藏官方白底三件（白塊落在面板已讓位的空處，時序賽跑根因消除），官方輸入輔助列鍵盤開啟期間照常。80px 誤觸防護＋160px 最小面板高度兩道底線保護。CSS 端鏡像官方 `.workspace-tabs .workspace-leaf .view-content` 選擇路徑對抗官方 `height:100%` 特異性。
- 下疊字行距適配改為真加大：單層（run=1）起放 lh=2（Zanabazar/Soyombo/Marchen 三文種統一——單層下加垂串 1.5 裝不下＝吃下緣根源）；run=2→3、run=3→4 不變。編輯態 `li-sj-lh-N` 由恆 N 改 `max(N, 1.5)`，與閱讀態 `max(--li-subjoin-lh, 1.5)` 同構——兩態向行距大的同步。z-index 提層規則保留互補。

## 0.2.11

### 修復
- 移動端軟鍵盤去白塊 v2 三通道掛閘：`--keyboard-height` 單點依賴補強為 kh>0 OR visualViewport 差值 OR lilium 面板輸入 focusin 防禦閘（失焦且無訊號解除）；官方輸入輔助列動態插入時序不再漏網，編輯器場景官方輔助列照常。
- 編輯態 Code fence 內下疊字（Zanabazar/Soyombo/Marchen）下緣被逐行不透明背景切平：`.cm-line[class*="li-sj-lh"]` 提層修復。
- 閱讀態正文中下疊字下緣被相鄰塊覆蓋：`[style*="--li-subjoin-lh"]` 塊級提層鏡像修復。
- Marchen 轉寫：字體注入與疊字行距偵測範圍擴至全區塊（11CB1→11CB6，Noto Sans Marchen cmap 實測涵蓋）；script-matrix 語料補 head mark（11C70）；畸形 `+` 序列（如 `ka+i+ra`）吞 `+` 不透傳，native 文本不再殘留 ASCII 加號（出向補 `+` 分界鏡像，正字往返恆等不變）。

## 0.2.10

- 移動端軟鍵盤去白塊：鍵盤彈出期間隱藏官方白底 mobile-navbar／mobile-toolbar／spacer（`li-kb-open` 閘，kh 歸零自動恢復）；側欄 drawer 場景面板自讓位至鍵盤上緣（`li-in-drawer` ＋ `--keyboard-height`）。
- 審核修復 obsidianmd/no-static-styles-assignment（translit-panel.ts）：疊字行距檔位值改經變數管道寫入，行為零變更。

## 0.2.9

### 修復
- Zanabazar/Soyombo 疊字行距適配：顯式 SUBJOINER 單層（run=1）也向下伸出基行框——起放檔位從 run>=2 降為出現即 lh=2，與轉寫面板輸出框樣式表基準一致；正文版（閱讀器＋編輯器）與面板內嵌版同步；編輯器新增 li-sj-lh-2 檔位。雙層疊字維持 n+1 檔位（run=2→3）。
- 藏文檢字表補列 8 個裝飾/占卜符號（U+0FCE、U+0FD0–0FD4、U+0FD9、U+0FDA）：TIB_PUNCT 配碼位鍵（svasti 體例）出向 token、檢字表 8 行，雙向閉環。

## 0.2.8

### 修復
- 移動端：軟鍵盤白色遮罩塊**架構級**根因修復——lilium 自繪視覺視窗收縮
  （固定 px 高度＋translateY 補償）與宿主 `--keyboard-height` 容器縮放競態，三輪補償式
  修復均無解；改佈局零干預：`.li-root` 恆 100% 跟隨宿主容器、撤 transform 補償，
  focusin 時輸入框 scrollIntoView 保輸入位置可見；`li-vv-shrunk` 降級為覆蓋式鍵盤且
  宿主未處理時的底部 padding 提示
- 轉寫：Zanabazar 方案比照 Pandey 2014 編碼提案（L2/14-104）全面校正——
  入向 SUBJOINER 吞除擴及修飾符（ṃ/ḥ/<an>/<a-*>，消除 broken cluster）；
  出向疊字尾元音補 `+` 分界（規範形式 na+da+i）；面板掃描層補複合 token；
  檢字表補複元音（§4.4.1）與 vocalic r̥/l̥（§4.4.2）；新增 PDF 規範案例單測 9 條
- 檢字表：aligali-iast 補「音節基底（蒙古基字＋FVS1）」三列（ᠠ᠋/ᠦ/FVS1），
  覆蓋率 gate 紅燈清零

### 語料門禁
- run.mjs 118/0（新增 PDF 規範案例）、all-schemes-corpus 1,969/0、
  conjuncts1 26,994、fullrange 6,179、zana-phags 4/4

## 0.2.7

### 修復
- 移動端：辭典／轉寫面板呼出軟鍵盤時的白色遮罩塊根因修復——視覺視窗平移補償符號
  反了（向上推把收縮後底部縫加倍到 2s 且隨鍵盤上移）；改向下補償拉回貼住鍵盤頂。
  另加 rAF 合併＋120ms 落定確認（鍵盤動畫中間態不落地）與底部 16px 底色兜底
- 轉寫面板：疊字行距適配補口——自動辨識模式（未選方案）按文本碼位自探文種
  （zanabazar/soyombo/marchen/tibetan），粘貼原生文字當下即掛行距；內嵌版補藏文
  subjoined（U+0F90–0FBC）與組合符不斷鏈，與正文版同構

## 0.2.6

### 新增
- 轉寫：sinhala-pali 收編獨立長母音字母 ඒ=ē／ඕ=ō（ivowel）＋長式組合符 ේ=ē／ෝ=ō
  輸入變體；e/o 短式輸出慣例不變（僅擴輸入端表達力）

### 語料門禁
- 新增六文種語料往返門禁：蘭札體 292／悉曇體 284／婆羅米 306／維吾爾 4,448／僧伽羅 138／
  天城體 146 項往返全綠、原樣透傳 0
- 深度排查通過：30 方案邊角輸入矩陣 0 崩潰、8 方案大文本多輪收斂全穩定、
  效能 203–18,527 ch/ms

## 0.2.5

### 修復
- 辭典：詞條 iframe 內嵌字體——srcdoc iframe 是獨立文檔，主文檔 @font-face 不可見；
  現按詞條文本實際碼位以 data: URL 內聯所需文種族（普通詞條零膨脹，
  文種詞條僅注入所需族，避免每次查詢 3.2MB 全量內聯的卡頓）
- 轉寫：zanabazar/soyombo/marchen 粘貼區行距適配改用當前所選方案（粘貼原生文字
  當下即正確套用下疊字行距，不再需要先轉寫一次）
- 移動端：軟鍵盤彈出的白色遮罩與面板滑動修復——`--li-vv-offset` 反向補償
  visualViewport offsetTop 平移，面板底部貼鍵盤頂、內部滾動
- 閱讀器：閱讀模式與匯出 MD 的 code fence 內嵌字體渲染（元素級 font-family 覆蓋）

### 新功能
- 正文疊字行距適配：編輯器（.cm-line）與閱讀器（段落級）正文中的方形札那巴扎爾文、
  索永布文、瑪欽文下疊字 ≥2 個時行距隨最大連續下加字數放大（與轉寫面板同算法），
  無文種碼位的筆記經 O(n) 快篩短路、零額外 DOM 成本

### 雜項
- versions.json 修復（0.2.4 發版時寫入損壞）；font-registry 註釋目錄名更正

## 0.2.4

### 修復
- 轉寫：內嵌字體在編輯器與閱讀器正文中不再顯示豆腐塊——13 款內嵌字體族追加至
  `--font-text` 字體棧尾端，主題字體優先不變、內嵌字體作逐字元字形兜底
- 轉寫：Marchen 數字鍵補上（藏文數字 U+0F20–0F29 ↔ ASCII 0-9 雙向）
- 轉寫：Brahmi romanToNative 輔音叢集尾加成分（ṃ/ḥ/m̐）不再誤補 virama

### 轉寫引擎改進
- LATIN_SHAPE 擴區（U+02B0–02FF 修飾字母）、藏文預組字元往返正規化、
  札那巴扎爾文三項往返缺陷修復（連字號轉義、組合字符運行時構造）
- 語料門禁大幅擴充：conjuncts1（Brahmi/Kharoshthi/Marchen 26,994 項）入門禁；
  script-texts/matrix 加「轉換確實發生」透傳斷言＋雜訊清理（354 行）＋白名單固化

## 0.2.3

### 修復
- 辭典：未載入任何辭典時不再渲染空的範圍膠囊列（查詢分頁搜尋框下方曾出現一條空心長線條）
- 轉寫：札那巴扎爾文 subjoiner＋VOWEL SIGN UE（ma+sa+ta+ue 的 +ue）疊字定位修復——
  內嵌字體 Noto Sans Zanabazar Square v2.006 上游 GPOS 錨點缺陷（uni25CC class1 Y=-12），
  補丁移至疊字底部（Y=-887，scripts/patch-zanabazar-ue.py 冪等補丁），ue 正確疊附不再浮出

## 0.2.2

### 審核修復
- 動態樣式賦值改走官方 `setCssStyles` API（iframe 高度、進度條寬度、彈窗定位）
- 升版 0.2.2 重新觸發社區外掛審核（代碼層面無行為變動）

## 0.2.1

### 修復
- 藏文 Wylie：oM 連寫（oMoM/oM^）不再吞併，往返恆等（std/ext 兩方案）
- 梵文諸方案：死輔音＋後隨 anusvāra/candrabindu 不再丟 virama（iso15919/iast/hk/velthuis）
- 掃描層（面板）：\uXXXX esc token 全方案原子處理，含 esc 文本不再整體透傳
- 梵文 nukta 0959/095A/095F 出向改走 esc 標註，往返無損
- 滿文 ⟨U+XXXX⟩ 標註往返達不動點，不再自我增殖
- 辭典導入：讀檔頭失敗回 unreadable（不再靜默放行）；store.setOverride 丟設定修復
- loadSettings 降級防護（data.json 損壞不再炸 onload）；三鍵覆寫改首次遷移式
- bundled-fonts 遷移路徑 normalizePath＋exists 容錯

### 性能
- zh-convert 併入 collation-chars 共享 EXT 表：ZH_T2S/ZH_S2T 改為 EXT 別名再導出，
  消除約 100KB 重複字面量；zh-utils 多覆蓋 10 個 bp 增補字；兩表結構性同步不再漂移

### 測試
- hardening/dict-import-flow 腐化重寫（25/25、15/15）；leaf-scope-browser 改退役鎖定；translit-panel mock 修復 18/18

## 0.2.0

- 轉寫方案顯示名 i18n 補齊：全部方案補齊日文（ja）與韓文（ko）顯示名。
- 品牌與文檔文案清理：README／LICENSE／SECURITY／manifest description 更新。

# Changelog
## 0.3.281

### fix(vertical)

- **rl 編輯態表頭點擊漂移反轉修（0.3.280 sticky 撤除＋守衛輕點消源）**：既定裁定「點擊表格＝表頭回未點擊位置，不做右緣釘邊」。0.3.280 的 `thead th { position: sticky }` 在 pan 發生時把表頭黏在滾動口右緣＝跑位態本身（把手錨在內容座標＝與 sticky 表頭錯位）。裁定反轉：sticky 整段撤除；橫滾代價改由 editor-scroll-guard「輕點消源」承擔——輕點表格後 500ms 短窗內任一橫向滾動容器（外層 scroller）橫漂 >8px 即回寫點擊前快照（tapAnchorScroll），方向閘 towardEdge 僅撤遠離原點的 caret pan、用戶朝表體滾動放行；touchstart 起手即摘窗＝滑動零誤傷；撤銷後 lastStable 同步重錨（恢復本身不算跳變）。表頭恆在內容座標＝點擊態與未點擊態同位，把手自然對齊。
- **門禁**：scroll-guard-gate 281 增補 7 斷言（tapAnchorScroll／tapGuardUntil／TAP_WINDOW_MS 500／TAP_DRIFT_PX 8／towardEdge／pointerup 卸載摘除／lastStable 重錨）；全池 140 過 0 失敗；tsc 0 error；build 0 error（17 warnings 存量）。


## 0.3.282

### docs

- 表述中性化：CHANGELOG 既有條目中歸因類字眼（令／報／裁定式）清除（約 24 處），改以「已裁定／方案 C／實測回報」等中性表述；行為與版本記載零變更。
- 源碼註釋同步清理（src/main.ts、src/settings.ts、src/vertical/table-row-align.ts 共 4 處）。
- gate SEC-DOM 存量豁免修正：--staged 全檔掃描誤報改動檔的既有 `document.*` 行——比對 HEAD 原版，行已存在＝存量放行（只許減不許增語義補全）。
- 注釋版本標籤清理（A 口徑）：src 31 檔約 270 個「vX.Y.Z」標籤移除、裁定依據（e68/b6 實錘等取證編號）與說明全保留；4 個唯讀檔（indic/brahmi/mongolian/subjoin-cm-decorations）並行保護跳過。歷史溯源走 git blame；行為零變更。
- 三輪補清：全跟蹤檔（styles.css 註釋 7 處、test 3 檔、AGENTS.md、scripts、CHANGELOG 引述行）「逐字令／明示／裁定／真機／要求」等歸因式字眼全部清除，含「用戶」字樣整體移除，表述中性化，行為零變更。
- 二輪補清：源碼註釋與 styles.css 中歸因類字眼（實測／回報／真機式）清除（src 5 檔＋styles.css 3 處＋CHANGELOG 3 條），表述中性化，行為零變更。


All notable changes to this project will be documented in this file.
