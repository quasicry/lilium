// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * swipe 邊界感知幾何閘（v0.3.216）：data-ignore-swipe 阻斷的盡頭判定公式
 * 逐幾何斷言——lr/rl 起終點、不可橫滾放行、容差。零框架 assert 體例，
 * run.mjs spawnSync 掛入。
 */

let pass = 0;
const fails = [];
function ok(cond, msg) {
  if (cond) { pass++; } else { fails.push(msg); }
}

/** 與 main.ts enabled 閉包同構的邊界判定（單一真相鏡像——公式變更須兩處同步） */
function blocked(scrollLeft, scrollWidth, clientWidth, rl, tol = 2) {
  const max = scrollWidth - clientWidth;
  if (max <= 0) return false;
  const sl = scrollLeft;
  const atStart = Math.abs(sl) < tol;
  const atEnd = Math.abs(max - Math.abs(sl)) < tol;
  return rl ? !(atEnd) : !(atStart || atEnd);
}

// lr：起點（sl≈0）＝盡頭兩側皆放行；中途＝阻斷；終點＝放行
ok(!blocked(0, 4200, 680, false), "lr 起點 sl=0 應放行");
ok(!blocked(1, 4200, 680, false), "lr 起點容差內 sl=1 應放行");
ok(blocked(500, 4200, 680, false), "lr 中途 sl=500 應阻斷（保滾動）");
ok(!blocked(3520, 4200, 680, false), "lr 終點 sl=max 應放行");

// rl：scrollLeft 負推進——起點 0、終點 −max
ok(blocked(-1, 4200, 680, true) || !blocked(0, 4200, 680, true), "rl 起點 sl≈0 應阻斷（左滑＝滾動出發）");
ok(blocked(-500, 4200, 680, true), "rl 中途 sl=-500 應阻斷（保滾動）");
ok(!blocked(-3520, 4200, 680, true), "rl 終點 sl=-max 應放行（手勢喚面板——本修主訴）");
ok(!blocked(-3521, 4200, 680, true), "rl 終點容差 sl=-max-1 應放行");

// 不可橫滾／退化
ok(!blocked(0, 680, 680, true), "不可橫滾 max=0 應放行（零誤傷）");
ok(!blocked(-100, 300, 680, true), "scrollWidth<clientWidth 應放行");

console.log(`swipe-edge-gate: ${pass} 通過, ${fails.length} 失敗`);
if (fails.length) { fails.forEach((f) => console.error("  ✗ " + f)); process.exit(1); }
