// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry

// scroll-guard-gate.mjs · 直排編輯態滾動守衛門禁（v0.3.222 常駐簽名版，納入 run.mjs 主鏈）
// 裁定：每次門禁必跑。紅燈＝具體斷言指名，不得交付。
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.argv[2] || path.resolve(path.dirname(process.argv[1]), "..");
const src = fs.readFileSync(path.join(ROOT, "src", "vertical", "editor-scroll-guard.ts"), "utf8");

// 常量契約（v0.3.222 常駐化：守衛視窗廢除，改豁免視窗＋物理簽名）
assert.ok(src.includes("EXEMPT_WINDOW_MS = 700"), "豁免視窗（合法歸零後暫停）");
assert.ok(src.includes("NEAR_ZERO_PX = 60"), "近原點閾值");
assert.ok(src.includes("JUMP_PX = 2000"), "跳變閾值（慣性每幀 ≤200px 永不命中）");
assert.ok(!src.includes("GUARD_WINDOW_MS"), "舊事件視窗常量已廢除");
// 常駐化簽名：事件只管 exempt/ensureBound
assert.ok(src.includes('"active-leaf-change"'), "綁定跟隨①leaf 切換");
assert.ok(src.includes('"layout-change"'), "豁免②佈局變化");
assert.ok(src.includes("visualViewport"), "豁免③鍵盤讓位");
assert.ok(src.includes('window.addEventListener("resize"'), "豁免④window resize（drawer 動畫收尾）");
assert.ok(src.includes("exemptUntil"), "豁免截止狀態");
// 零誤傷面
assert.ok(src.includes("trackStable"), "漸變記錄 lastStable");
assert.ok(src.includes("passive: true"), "scroll 監聽 passive（滾動性能）");
assert.ok(src.includes("removeEventListener"), "卸載摘除");
assert.ok(src.includes("if (!opts.isVerticalEditor()) return;"), "橫排零干預");

// 純函式行為抽樣
const mShould = src.match(/export function shouldRestore[\s\S]*?\n}/);
const mTrack = src.match(/export function trackStable[\s\S]*?\n}/);
assert.ok(mShould && mTrack, "純函式可提取");
const lib = new Function(
  "NEAR_ZERO_PX", "JUMP_PX", "JUMP_FRACTION",
  "return {" +
  mShould[0].replace("export function shouldRestore(state: GuardState, sl: number, now: number, scrollMax = 0): boolean {", "shouldRestore: (state, sl, now, scrollMax = 0) => {").replace(/\n}$/, "}") + "," +
  mTrack[0].replace("export function trackStable(state: GuardState, sl: number): void {", "trackStable: (state, sl) => {").replace(/\n}$/, "}") +
  "}",
)(60, 2000, 0.8);
const { shouldRestore, trackStable } = lib;

// 症狀簽名：常駐——無視窗限制，任何時刻一幀從遠處跳近原點＝恢復
const s1 = { lastStable: -72425, exemptUntil: 0 };
assert.strictEqual(shouldRestore(s1, 0, 800), true, "常駐歸零＝恢復（面板開出後任何時刻）");
assert.strictEqual(shouldRestore(s1, 0, 99000), true, "無視窗：晚於 600ms 的跳變也恢復（0.3.221 漏洞收口）");
// 豁免視窗（書向切換／檔案切換合法歸零：exemptUntil 之內零干預）
const s1e = { lastStable: -72425, exemptUntil: 600 };
assert.strictEqual(shouldRestore(s1e, 0, 500), false, "豁免視窗內零干預");
assert.strictEqual(shouldRestore(s1e, 0, 700), true, "豁免過後恢復守衛");
// 用戶主動漸變（lastStable 已刷新到近 0）→ 不恢復
const s2 = { lastStable: -30, exemptUntil: 0 };
assert.strictEqual(shouldRestore(s2, 0, 800), false, "lastStable 近原點＝不恢復");
// 慣性甩動：每幀 ≤200px，永不觸發
const s3 = { lastStable: -500, exemptUntil: 0 };
assert.strictEqual(shouldRestore(s3, 0, 800), false, "位移小於 JUMP_PX＝不恢復");
// v0.3.241 小文檔比例閾：max<2000 文檔跳開頭也須恢復（f4 定讞）
assert.strictEqual(shouldRestore({lastStable: -2377, exemptUntil: 0}, 0, 800, 2377), true, "小文檔（max 2377）跳開頭＝比例閾恢復");
assert.strictEqual(shouldRestore({lastStable: -500, exemptUntil: 0}, 0, 800, 2377), false, "小文檔漸變（每幀 200px 級）＝不誤傷");
// trackStable：遠值記錄、近零不記錄
const s4 = { lastStable: 0, exemptUntil: 0 };
trackStable(s4, -30000);
assert.strictEqual(s4.lastStable, -30000, "遠值記錄");
trackStable(s4, 0);
assert.strictEqual(s4.lastStable, -30000, "近零不覆蓋（保住基準）");
// 正值（lr 側）對稱
const s5 = { lastStable: 72425, exemptUntil: 0 };
assert.strictEqual(shouldRestore(s5, 0, 800), true, "lr 側對稱恢復");

const main = fs.readFileSync(path.join(ROOT, "src", "main.ts"), "utf8");
assert.ok(main.includes("installEditorScrollGuard"), "main.ts 接線");

console.log("[scroll-guard-gate] 門禁通過（常駐簽名版，17 斷言）");

// v0.3.276 方案 A：真選字判定斷言（純滾動放行、真選字才撤）
assert.ok(src.includes("activeEditorView"), "276/A 接線：activeEditorView 選區快照");
assert.ok(src.includes("selectionSnapshot"), "276/A selection 基準快照");
assert.ok(src.includes("isRealSelection"), "276/A 真選字判定閘");
assert.ok(src.includes('"pointerdown"'), "276/A pointerdown 記基準");
assert.ok(src.includes('document.removeEventListener("pointerdown", onPointerDown'), "276/A 卸載摘除 pointerdown");
console.log("[scroll-guard-gate] 276/A 增補 5 斷言通過");

// 0.3.281 輕點消源（點擊表格＝表頭回未點擊位置，不釘右緣）：
// 輕點快照 + 500ms 短窗 + 方向閘（遠離原點 pan 才撤）+ 卸載摘除
assert.ok(src.includes("tapAnchorScroll"), "281 輕點橫漂錨（tapAnchorScroll 快照）");
assert.ok(src.includes("tapGuardUntil"), "281 輕點守衛短窗（tapGuardUntil）");
assert.ok(src.includes("TAP_WINDOW_MS = 500"), "281 輕點短窗常量 500ms");
assert.ok(src.includes("TAP_DRIFT_PX = 8"), "281 輕點漂移閾 8px");
assert.ok(src.includes("towardEdge"), "281 方向閘：僅遠離原點的 pan 撤銷");
assert.ok(src.includes('document.removeEventListener("pointerup", onPointerUp'), "281 卸載摘除 pointerup");
assert.ok(src.includes("lastStable = sl;"), "281 撤銷後重錨 lastStable");
console.log("[scroll-guard-gate] 281 輕點消源 7 斷言通過");
