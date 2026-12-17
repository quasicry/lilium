// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry

// mode-scroll-sync-gate.mjs · 模式切換滾動錨定接線門禁（v0.3.222 孤兒模組收口）
// 紅燈＝具體斷言指名，不得交付。
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.argv[2] || path.resolve(path.dirname(process.argv[1]), "..");
const main = fs.readFileSync(path.join(ROOT, "src", "main.ts"), "utf8");
const mss = fs.readFileSync(path.join(ROOT, "src", "mode-scroll-sync.ts"), "utf8");

// 接線完整性（孤兒定讞後收口——移植必審接線教訓固化）
assert.ok(main.includes("createModeScrollSync"), "createModeScrollSync 已接線");
assert.ok(main.includes("this.modeScrollSync.beforeSwitch"), "beforeSwitch 呼叫存在");
assert.ok(main.includes("this.modeScrollSync.afterSwitch"), "afterSwitch 呼叫存在");
assert.ok(main.includes("tickModeScrollSync"), "模式對比鉤");
assert.ok(main.includes("debouncedTickModeScrollSync"), "80ms debounce");
assert.ok(main.includes('this.debouncedTickModeScrollSync()'), "active-leaf-change/layout-change 驅動");
assert.ok(main.includes('getPagedGoto: () => null'), "lilium 無分頁接管（null 通路）");
// 持續取樣（lilith v3.1.9 修法②）
assert.ok(main.includes('150ms 節流') || main.includes("now - last < 150"), "持續取樣 150ms 節流");
assert.ok(main.includes('"scroll"'), "scroll capture 監聽");
assert.ok(main.includes("capture: true"), "捕獲層（不攔不阻，僅讀）");
assert.ok(main.includes("modeLeaves"), "per-leaf 模式快照 WeakMap");
// 模組本體契約
assert.ok(mss.includes("export function createModeScrollSync"), "協調器導出");
assert.ok(mss.includes("cancelLeaf"), "leaf 卸載清理（Map 不殘留）");
assert.ok(mss.includes("viewModeOf"), "1.14 API 相容讀法");

console.log("[mode-scroll-sync-gate] 門禁通過（接線完整性＋持續取樣，14 斷言）");
