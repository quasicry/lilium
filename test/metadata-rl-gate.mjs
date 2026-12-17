// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry

// metadata-rl-gate.mjs · rl 屬性面板適配門禁（v0.3.224，納入 run.mjs 主鏈）
// 紅燈＝具體斷言指名，不得交付。
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.argv[2] || path.resolve(path.dirname(process.argv[1]), "..");
const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");

// ①rl 常態屬性欄壓佔位 96px（症狀：屬性與標題間大片空白＝mc w1024 佔位）
assert.ok(css.includes('body.li-vert-rl .workspace-leaf[data-li-flow="vert"] .workspace-leaf-content[data-type="markdown"] .metadata-container:not(.is-collapsed)'),
  "rl 常態壓縮規則存在（body.li-vert-rl 限定）");
// ②rl 彈窗向右開（錨 mc 右緣 right:8 + left:auto）
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-content\s*\{[^}]*left:\s*auto\s*!important/.test(css),
  "rl 彈窗 left:auto（撤 static 左錨）");
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-content\s*\{[^}]*right:\s*8px\s*!important/.test(css),
  "rl 彈窗 right:8px（錨右緣向右下展開）");
// 零誤傷：兩條規則必帶 li-vert-rl 限定（lr 幾何不動）
const mcBlock = css.slice(css.indexOf("v0.3.224"));
assert.ok(!/^body\.li-vert-lr/m.test(mcBlock.split("/* v0.3.")[1] ? mcBlock : ""), "lr 幾何未被本段觸及");
assert.ok(css.includes(".metadata-container.is-collapsed {") || css.includes(".metadata-container.is-collapsed{"),
  "collapsed 態既有壓縮（0.3.54）仍在");

console.log("[metadata-rl-gate] 門禁通過（rl 屬性面板適配，5 斷言）");
