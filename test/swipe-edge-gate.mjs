// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry

// swipe-edge-gate.mjs · 右起直排 swipe 邊界感知門禁（納入 run.mjs 主鏈）
// 裁定：每次門禁必跑。紅燈＝具體斷言指名，不得交付。
// 用法：node test/swipe-edge-gate.mjs <tree-root>
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert";

const ROOT = process.argv[2] || path.resolve(path.dirname(process.argv[1]), "..");
const src = fs.readFileSync(path.join(ROOT, "src", "mobile-swipe-blocker.ts"), "utf8");
assert.ok(src.includes('IGNORE_SWIPE_ATTR = "data-ignore-swipe"'), "官方豁免屬性常量");
assert.ok(src.includes("capture: true"), "window 捕獲階段（先於手勢 handler）");
assert.ok(src.includes("judgeScrollEdge"), "同步盡頭判定函數");
assert.ok(src.includes("EDGE_TOLERANCE_PX"), "盡頭容差");
assert.ok(src.includes("max <= 0"), "不可橫滾視同盡頭放行");
assert.ok(src.includes("atEdge: sl <= -max + EDGE_TOLERANCE_PX"), "rl 起點 0 推進負＝盡頭 −max");
assert.ok(src.includes("touchcancel"), "取消態復位");
assert.ok(src.includes("保守掛屬性"), "取不到容器保守保滾動");

// 幾何抽樣驗證 judgeScrollEdge（對源碼 extract 後 eval）
const m = src.match(/export function judgeScrollEdge[\s\S]*?\n}/);
assert.ok(m, "judgeScrollEdge 可提取");
const judgeFn = new Function("EDGE_TOLERANCE_PX",
  "return (" + m[0].replace("export function judgeScrollEdge(sc: HTMLElement | null): ScrollEdge {", "function (sc) {").replace(/\\n?\}\s*$/, "}") + ")");
const judge = judgeFn(2);
const el = (sw, cw, sl) => ({ scrollWidth: sw, clientWidth: cw, scrollLeft: sl });
assert.deepStrictEqual(judge(el(3000, 300, 0)), { atEdge: false, valid: true }, "起點未到盡頭");
assert.deepStrictEqual(judge(el(3000, 300, -2700)), { atEdge: true, valid: true }, "−max＝到盡頭");
assert.deepStrictEqual(judge(el(3000, 300, -2699)), { atEdge: true, valid: true }, "容差 2px 內＝到盡頭");
assert.deepStrictEqual(judge(el(3000, 300, -2697)), { atEdge: false, valid: true }, "容差外＝未到盡頭");
assert.deepStrictEqual(judge(el(300, 300, 0)), { atEdge: true, valid: true }, "不可橫滾＝放行");
assert.deepStrictEqual(judge(null), { atEdge: false, valid: false }, "無容器＝invalid（保守保滾動）");

const main = fs.readFileSync(path.join(ROOT, "src", "main.ts"), "utf8");
assert.ok(main.includes("activeScroller"), "main.ts 接線＝活動滾動容器供給");
assert.ok(main.includes("li-vert-rl"), "閘＝僅右起直排");

console.log("[swipe-edge-gate] 門禁通過（同步判定通路，13 斷言）");
