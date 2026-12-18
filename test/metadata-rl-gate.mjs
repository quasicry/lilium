// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry

// metadata-rl-gate.mjs · rl 屬性面板適配門禁（v0.3.224，納入 run.mjs 主鏈）
// 紅燈＝具體斷言指名，不得交付。
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.argv[2] || path.resolve(path.dirname(process.argv[1]), "..");
const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");

// ①rl 常態屬性欄壓佔位 112px（v0.3.229 加寬：96→112，右緣貼標題列；原 0.3.224 96px 空白收口）
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-container:not\(\.is-collapsed\)\s*\{[^}]*width:\s*112px\s*!important/.test(css),
  "rl 常態欄寬 112px（往右延伸到接近「屬性」詞／標題列）");
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-container\.is-collapsed\s*\{[^}]*width:\s*112px\s*!important/.test(css),
  "rl collapsed 態欄寬同步 112px");
// ②rl 彈窗向左開（錨 mc 右緣，v0.3.244 right:27＝彈窗右緣距 mc 右緣 27px，
//   與「屬性」詞左緣間距 8px——0.3.226 的 104px 是 mc 96px 時代幾何，0.3.229
//   mc 加寬 112 後間距拉大到 85px，既定裁定收口）
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-content\s*\{[^\}]*left:\s*auto\s*!important/.test(css),
  "rl 彈窗 left:auto（撤 static 左錨）");
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-content\s*\{[^\}]*right:\s*27px\s*!important/.test(css),
  "rl 彈窗 right:27px（右緣貼「屬性」詞左側 8px＝向左開）");
// ③「屬性」詞（heading）推到屬性面板欄右緣
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-container:not\(\.is-collapsed\)\s*\{[^}]*text-align:\s*right\s*!important/.test(css),
  "rl heading 推欄右（text-align:right）");
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-container\.is-collapsed\s*\{[^}]*text-align:\s*right\s*!important/.test(css),
  "rl collapsed 態 heading 同步右移");
// ④面板大小對齊 lr（v0.3.226）：content min-width 260＋屬性行撐滿
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-content\s*\{[^}]*min-width:\s*260px\s*!important/.test(css),
  "rl content min-width 260px（對齊 lr 實測展開寬）");
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-property\s*\{[^}]*width:\s*100%\s*!important/.test(css),
  "rl 屬性行撐滿 content");
// ⑤彈窗內部恢復原生（v0.3.227）：text-align start＋Add property 橫排
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-content\s*\{[^}]*text-align:\s*start\s*!important/.test(css),
  "rl 彈窗內 text-align 覆回 start（撤 right 繼承污染）");
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-content \.metadata-add-button\s*\{[^}]*writing-mode:\s*horizontal-tb\s*!important/.test(css),
  "rl 彈窗內 Add property 恢復橫排原生");
// ⑥rl 屬性折疊指示器朝左‹（v0.3.228 用戶裁定）
assert.ok(/body\.li-vert-rl[^\{]*\.metadata-properties-heading \.collapse-indicator svg\.svg-icon\s*\{[^}]*transform:\s*rotate\(90deg\)\s*!important/.test(css),
  "rl 屬性指示器 chevron 尖朝左（rotate 90deg）");
// 零誤傷：兩條規則必帶 li-vert-rl 限定（lr 幾何不動）
const mcBlock = css.slice(css.indexOf("v0.3.224"));
assert.ok(!/^body\.li-vert-lr/m.test(mcBlock.split("/* v0.3.")[1] ? mcBlock : ""), "lr 幾何未被本段觸及");
assert.ok(css.includes(".metadata-container.is-collapsed {") || css.includes(".metadata-container.is-collapsed{"),
  "collapsed 態既有壓縮（0.3.54）仍在");

console.log("[metadata-rl-gate] 門禁通過（rl 屬性面板適配，13 斷言）");
