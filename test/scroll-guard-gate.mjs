// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry

// scroll-guard-gate.mjs · 直排編輯態滾動守衛門禁（納入 run.mjs 主鏈）
// 裁定：每次門禁必跑。紅燈＝具體斷言指名，不得交付。
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.argv[2] || path.resolve(path.dirname(process.argv[1]), "..");
const src = fs.readFileSync(path.join(ROOT, "src", "vertical", "editor-scroll-guard.ts"), "utf8");

// 常量契約
assert.ok(src.includes("GUARD_WINDOW_MS = 600"), "守衛視窗 600ms");
assert.ok(src.includes("NEAR_ZERO_PX = 60"), "近原點閾值");
assert.ok(src.includes("JUMP_PX = 2000"), "跳變閾值");
// 事件視窗三通道
assert.ok(src.includes('"active-leaf-change"'), "①面板喚出／leaf 切換");
assert.ok(src.includes('"layout-change"'), "②佈局變化");
assert.ok(src.includes("visualViewport"), "③鍵盤彈出（vv resize/scroll）");
// 零誤傷面：視窗外不干預＋漸變記錄
assert.ok(src.includes("now > state.guardUntil"), "視窗外零干預");
assert.ok(src.includes("trackStable"), "漸變記錄 lastStable");
assert.ok(src.includes("passive: true"), "scroll 監聽 passive（滾動性能）");
assert.ok(src.includes("removeEventListener"), "卸載摘除");

// 純函式行為抽樣
const mShould = src.match(/export function shouldRestore[\s\S]*?\n}/);
const mTrack = src.match(/export function trackStable[\s\S]*?\n}/);
assert.ok(mShould && mTrack, "純函式可提取");
const lib = new Function(
  "NEAR_ZERO_PX", "JUMP_PX",
  "return {" +
  mShould[0].replace("export function shouldRestore(state: GuardState, sl: number, now: number): boolean {", "shouldRestore: (state, sl, now) => {").replace(/\n}$/, "}") + "," +
  mTrack[0].replace("export function trackStable(state: GuardState, sl: number): void {", "trackStable: (state, sl) => {").replace(/\n}$/, "}") +
  "}",
)(60, 2000);
const { shouldRestore, trackStable } = lib;

// 症狀①簽名：視窗內從 −72425 一幀跳 0 → 恢復
const s1 = { lastStable: -72425, guardUntil: 1000 };
assert.strictEqual(shouldRestore(s1, 0, 800), true, "視窗內歸零＝恢復");
// 視窗外零干預
assert.strictEqual(shouldRestore(s1, 0, 2000), false, "視窗外零干預（慣性甩回開頭不受限）");
// 用戶主動漸變（lastStable 已刷新到近 0）→ 不恢復
const s2 = { lastStable: -30, guardUntil: 1000 };
assert.strictEqual(shouldRestore(s2, 0, 800), false, "lastStable 近原點＝不恢復");
// 小位移不觸發（跳變閾值下）
const s3 = { lastStable: -500, guardUntil: 1000 };
assert.strictEqual(shouldRestore(s3, 0, 800), false, "位移小於 JUMP_PX＝不恢復");
// trackStable：遠值記錄、近零不記錄
const s4 = { lastStable: 0, guardUntil: 0 };
trackStable(s4, -30000);
assert.strictEqual(s4.lastStable, -30000, "遠值記錄");
trackStable(s4, 0);
assert.strictEqual(s4.lastStable, -30000, "近零不覆蓋（保住基準）");
// 正值（lr 慤）對稱
const s5 = { lastStable: 72425, guardUntil: 1000 };
assert.strictEqual(shouldRestore(s5, 0, 800), true, "lr 慤對稱恢復");

const main = fs.readFileSync(path.join(ROOT, "src", "main.ts"), "utf8");
assert.ok(main.includes("installEditorScrollGuard"), "main.ts 接線");

console.log("[scroll-guard-gate] 門禁通過（守衛視窗＋零誤傷面，17 斷言）");
