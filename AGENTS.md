# AGENTS.md · lilium 工作樹項目規則

> 任何 AI agent（Hermes / Claude Code / Codex / OpenCode / Goose …）進入本倉庫必讀。
> 本檔是 lilium 工作樹的項目級規則；卷根 `../../AGENTS.md` 是交接卷總入口，兩者互補不衝突。

## 項目是什麼

lilium＝Obsidian 轉寫/直排插件（quasicry/lilium，v0.3.280+）。源碼在 `src/`（145 個 TS 檔），esbuild 打包為單檔 `main.js`；`styles.css` 是直排 CSS 主戰場。姊妹插件 lilith 已凍結（只讀歸檔），**lilium 是唯一可編輯工作線**。

## 門禁命令（每次改碼後必跑，全綠才准 commit）

```bash
# 環境前綴必帶（node v22 在 /usr/local/bin，test/run.mjs 依賴它）
export PATH=/home/agentuser/bin:/usr/local/bin:$PATH \
  LI_CHROMIUM=/home/agentuser/bin/chromium \
  CHROME_BIN=/home/agentuser/bin/chromium

npx tsc -noEmit -skipLibCheck     # 型別檢查，0 error
npx eslint 'src/**/*.ts'          # 基線 0E/32W——新 warning 須歸零或對齊基線
node test/run.mjs                 # CI 主池（讀尾行「通过/失败」計數，禁 tail ✓ 宣稱全綠）
npm run build                     # tsc + esbuild production
npm run test:fast                 # 快速並行池 26 項；全量 test:all（state 在 test/build/，假綠先 rm 對應 runner-state*.json）
```

- **已知存量紅燈（2026-12-20 實測 test:fast 24/26 綠）**：`test/translit-run.mjs`（標註鍵 ། 往返還原斷言）與 `test/classical-corpus.mjs`（tibetan-wylie `bkra shis`→`bkar shis` 往返 1 條）單跑復現、非環境抖動，屬存量債——**修復它們算還債，新增行為不得引入第三個紅燈**；跑紅先對照此清單分類，勿慌。

- 測試計數以 runner 尾行 `PARALLEL-RUNNER: N done, exit=X` 為準；SKIP state 會假綠。
- chromium 子進程閘偶發環境抖動紅：單跑與整輪重跑皆綠即雜訊，勿為它改閘。
- pre-commit hook（`git config core.hooksPath .githooks`）比手動 gate 嚴（SEC-DOM 類）——被攔時按 hook 違規行修（如 innerHTML 改 DOMParser），勿 stash 繞過。

## Commit 規範

- message 走 `<type>: <subject>` 或版本節點 `v<semver>: <type>(<scope>) …`（type ∈ feat|fix|docs|refactor|test|chore|gate）；**勿用** `v0.3.14/r162:` 帶斜槓形態或 `docs(changelog):` 帶括號 scope（都不過閘）。
- **逐檔 `git add`，禁 `git add -A`**（有吞進未跟蹤 zip 的前科）；commit 前 `git status`＋`git diff`——外部不明進程會剝註釋，發現即 `git checkout` 還原，勿當自己的改動提交。
- commit 前 grep 清探針：`grep 'TEMP-DEBUG|probe|warm-|inject-probe' src/ main.ts 目標模組`——debug 行殘留入庫是高發事故。

## 源碼修改鐵律

- **偵察先於動碼**：每項修復先 grep/讀源碼證實問題真實存在，精準定位再 patch。
- **TDD 測試先行**：修復/新功能動碼前先寫失敗的測試（RED→GREEN→REFACTOR 五步），完整流程見 `docs/TDD工作流.md`；「改動很簡單不用測」是 0.3.108 懸空選擇器事故的直接成因，僅純文檔/版本件/環境抖動復位三類豁免。
- **注釋詞彙淨化**：新注釋禁「用戶令/用戶報/用戶裁定」字眼——裁定類寫「既定裁定」、回報類寫「症狀回報」、警示類寫「警示」。patch 注釋後 grep 自查。
- **python replace 後必跑 tsc/esbuild 驗證**（反斜線數極易算錯弄壞正則）；優先用 patch 工具。
- **門禁規則禁 `process.*`**——平台判定一律用 obsidian 模塊的 `Platform.*`；函數參數命名避開裸 `app`（[API-APP] 閘會攔）。
- **新增設置鍵三件同輪**：saveSettings 白名單＋settings UI＋i18n（zh-TW＋en 兩鍵起步），並 CDP 驗 data.json 真落盤。
- **常駐掛載必配 onunload teardown**（MutationObserver/monkeypatch/inline style——漏清＝幽靈行為）。
- styles.css 動 CSS 區塊走「切塊驗證門禁」（六道審計，見 skill `lilium-plugin-maintenance`）；改 rl 分支時逐行核對通用選擇器行未被捲入。

## 版本與交付（每修必升版，用戶令）

1. 修復本體 commit → `npm version patch`（version-bump.mjs 同步 manifest/versions.json）→ 補 CHANGELOG 頂節點 → commit 版本件
2. **versions.json 的值語義是 minAppVersion（抄 manifest.json），不是日期**——bump 後人工對拍尾鍵值
3. rebuild → python zipfile 打包 main.js/manifest.json/styles.css（環境無 `zip` 命令）＋md5 三方對拍
4. 部署兩 vault（`~/Vaults/lilium-test` 鐵律禁主 vault `~/Vaults/main`＋副本 `/home/agentuser/lilium-test-vault`）逐檔 md5 對拍
5. **Obsidian 必須重啟進程才載新 bundle**（disable/enablePlugin 不重讀磁碟）；CDP 驗 `app.plugins.plugins.lilium.manifest.version` 已變
6. 交付物：`/home/agentuser/lilium-<ver>.zip` ＋ md5/sha256 ＋ 安裝說明
7. push 用 PAT 嵌 URL（`git push https://quasicry:${PAT}@github.com/quasicry/lilium.git main`）；**成功與否唯 `git ls-remote origin refs/heads/main` 哈希對拍本地 HEAD 定讞**，勿信退出碼

## 測試環境

- 測試 vault：`/home/agentuser/Vaults/lilium-test`（禁主 vault）
- Obsidian 測試啟動/CDP 配方：見 Hermes skill `lilium-plugin-maintenance`（內含單例鎖、systemd 常駐停啟、raw CDP 直連等全套坑位）
- 深度參考：skill 的三份 references（vertical-lr 整合、rl 表格幾何、rl 表頭漂移）

## 工作線邊界

- **只能動 lilium 樹**（本目錄）；lilith 樹（`../lilith-handoff`）凍結只讀。
- 兩樹問題歸屬先實證再判定，勿把一樹的混淆帶進另一樹。
- 提案文檔放 repo 根目錄入庫；`附錄/` 在 .gitignore——活檔別放那。
- 無主檔案先看內容再定去留；真實工作檔（Spec/Plan）入庫，勿漂在樹外。
