// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry

/**
 * vertical 模組測試閘（v0.3.215）——補 vertical/ 子目錄 6 個零測模組：
 * preview-snapshot-cache、vertical-navigate、vertical-ls-fix、
 * grassland-islands、preview-virtualizer、export-vertical-html。
 * 純函數走 esbuild bundle 實跑斷言；DOM 側走源碼契約斷言（沿 swipe 測試體例）。
 * 用法：node test/vertical-modules-gate.mjs
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const TMP = path.join(ROOT, "test", "build");
fs.mkdirSync(TMP, { recursive: true });

// 最小 DOM stub：previewCacheKey 讀 document.body 的書向 class（Node 無 DOM）。
// 僅需 classList 三方法——沿 obsidian-mock.cjs 體例。
const bodyCls = new Set();
class FakeEl {
  instanceOf(cls) { return this instanceof cls || cls === FakeEl; } // obsidian 元素慣例 stub
}
globalThis.HTMLElement = FakeEl;
globalThis.document = {
  body: {
    classList: {
      contains: (c) => bodyCls.has(c),
      add: (...cs) => cs.forEach((c) => bodyCls.add(c)),
      remove: (...cs) => cs.forEach((c) => bodyCls.delete(c)),
    },
  },
};

let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push({ name, e });
    console.error(`  ✗ ${name}\n    ${e.message}`);
  }
}

/** esbuild 打包單一 src 入口為可導入 ESM */
function bundle(entry, outfile, externals = []) {
  const args = [
    entry,
    "--bundle",
    `--outfile=${outfile}`,
    "--format=esm",
    "--platform=node",
  ];
  for (const ext of externals) args.push(`--external:${ext}`);
  execFileSync(path.join(ROOT, "node_modules", ".bin", "esbuild"), args, { stdio: "pipe" });
  return outfile;
}

// ── vertical-navigate：純函數實跑 ──
const navBundle = bundle(
  path.join(ROOT, "src", "vertical", "vertical-navigate.ts"),
  path.join(TMP, "vertical-navigate.test.mjs"),
  ["obsidian"],
);
const nav = await import(navBundle);

test("vertical-navigate：scanHeadings 圍欄內 # 行不作標題", () => {
  const lines = ["# A", "```", "## not-heading", "~~~", "# B", "### C"];
  const hs = nav.extractHeadingsFromLines(lines);
  assert.deepStrictEqual(hs.map((h) => h.line), [0, 4, 5]);
  assert.deepStrictEqual(hs.map((h) => h.level), [1, 1, 3]);
});

test("vertical-navigate：縮進標題與超限行為（實際 regex 契約固化）", () => {
  const lines = ["   ## indented", "    # code-block", "####### too-many", " \t## tab-after"];
  const hs = nav.extractHeadingsFromLines(lines);
  assert.ok(hs.some((h) => h.text === "indented" && h.level === 2), "3 空格縮進標題命中");
  assert.ok(!hs.some((h) => h.text === "too-many"), "7 個 # 不命中");
  assert.ok(!hs.some((h) => h.text === "tab-after"), "空格+tab 混合前綴不命中");
});

test("vertical-navigate：neighborHeading dir=-1 取當前行之前最後一個、頂部邊界 null", () => {
  const hs = [{ line: 0 }, { line: 5 }, { line: 9 }];
  assert.strictEqual(nav.neighborHeading(hs, 5, -1)?.line, 0);
  assert.strictEqual(nav.neighborHeading(hs, 0, -1), null);
  assert.strictEqual(nav.neighborHeading(hs, 3, 1)?.line, 5);
  assert.strictEqual(nav.neighborHeading(hs, 9, 1), null);
});

test("vertical-navigate：verticalDirSign body class 契約 rl=-1／lr/橫排=1", () => {
  const mk = (...cls) => ({ classList: { contains: (c) => cls.includes(c) } });
  assert.strictEqual(nav.verticalDirSign(mk("li-vert-rl"), null), -1);
  assert.strictEqual(nav.verticalDirSign(mk("li-vert-lr"), null), 1);
  assert.strictEqual(nav.verticalDirSign(mk(), null), 1);
  assert.strictEqual(nav.verticalDirSign(null, null), 1);
});

// ── preview-snapshot-cache：key/hash/LRU（DOM 無關部分） ──
const cacheBundle = bundle(
  path.join(ROOT, "src", "vertical", "preview-snapshot-cache.ts"),
  path.join(TMP, "preview-snapshot-cache.test.mjs"),
  ["obsidian"],
);
const cache = await import(cacheBundle);

test("preview-snapshot-cache：previewCacheKey 格式 path@flow#hash", () => {
  document.body.classList.remove("li-vert-rl", "li-vert-lr");
  const key = cache.previewCacheKey("a/b.md", "raw");
  assert.match(key, /^a\/b\.md@tb#[0-9]+$/);
  const key2 = cache.previewCacheKey("a/b.md", "raw");
  assert.strictEqual(key, key2, "同輸入 hash 穩定");
  const key3 = cache.previewCacheKey("a/b.md", "raw2");
  assert.notStrictEqual(key, key3, "內容變 hash 變");
});

test("preview-snapshot-cache：書向維度——rl/lr/tb 鍵互不相同", () => {
  const keys = [];
  for (const cls of ["li-vert-rl", "li-vert-lr", null]) {
    document.body.classList.remove("li-vert-rl", "li-vert-lr");
    if (cls) document.body.classList.add(cls);
    keys.push(cache.previewCacheKey("x.md", "same"));
  }
  document.body.classList.remove("li-vert-rl", "li-vert-lr");
  assert.strictEqual(new Set(keys).size, 3, "lr/rl/tb 三鍵互異＝書向隔離");
});

test("preview-snapshot-cache：put/has/drop 生命週期＋LRU 上限 5", () => {
  document.body.classList.remove("li-vert-rl", "li-vert-lr");
  const sizer = () => {
    const kids = [];
    const mk = () => Object.assign(new FakeEl(), { outerHTML: "<p></p>", querySelector: () => null, classList: { contains: () => false }, dataset: {} });
    const el = {
      children: kids,
      appendChild: (c) => kids.push(c),
    };
    for (let i = 0; i < 4; i++) el.appendChild(mk());
    return el;
  };
  const keys = [];
  for (let i = 0; i < 7; i++) {
    const k = cache.previewCacheKey(`lru/${i}.md`, "raw");
    cache.previewCachePut(k, sizer());
    keys.push(k);
  }
  assert.ok(keys.slice(0, 2).every((k) => !cache.previewCacheHas(k)), "最舊 2 鍵被 LRU 淘汰");
  assert.ok(keys.slice(-5).every((k) => cache.previewCacheHas(k)), "最新 5 鍵在存");
  cache.previewCacheDrop("lru/");
  assert.ok(keys.slice(-5).every((k) => !cache.previewCacheHas(k)), "pathPrefix drop 全清");
});

// ── DOM 側模組：源碼契約斷言 ──
const readSrc = (...seg) => fs.readFileSync(path.join(ROOT, "src", "vertical", ...seg), "utf8");
const virt = readSrc("preview-virtualizer.ts");
const lsfix = readSrc("vertical-ls-fix.ts");
const grass = readSrc("grassland-islands.ts");
const exportV = readSrc("export-vertical-html.ts");

test("preview-virtualizer：rl 推進量幾何＝szRect.right − elRect.right（v0.3.215 修）", () => {
  assert.ok(virt.includes("szRect.right - el.getBoundingClientRect().right"), "rl 分支 right 差");
  assert.ok(virt.includes("advanceX"), "統一幾何助手");
  assert.ok(virt.includes("cur0.ph.parentNode === sz"), "卸載段 x 以佔位符 rect 為準");
  assert.ok(!virt.includes("sign * (kid.getBoundingClientRect().left - szRect.left)"), "舊 rl 負值公式已除");
});

test("preview-virtualizer：合併式快照＋掃描卸載/插回＋掛載輪詢", () => {
  assert.ok(virt.includes("merged = new Map"), "合併式（v0.3.43 契約）");
  assert.ok(virt.includes("BUFFER_MULT"), "視窗緩衝");
  assert.ok(virt.includes("setInterval"), "掛載輪詢");
  assert.ok(virt.includes("reveal"), "卸載段插回入口");
});

test("vertical-ls-fix：直排行間修復契約", () => {
  assert.ok(lsfix.includes("applyVerticalLsFix") && lsfix.includes("cleanupVerticalFontFix"), "兩入口");
  assert.ok(lsfix.includes("--ls-fix") || lsfix.includes("cssText") || lsfix.includes("setProperty"), "樣式寫入");
});

test("grassland-islands：草地文種直排島——dataset 標防重入＋清理", () => {
  assert.ok(grass.includes("applyGrasslandIslands") && grass.includes("cleanupGrasslandIslands"), "掛/清入口");
  assert.ok(grass.includes("dataset"), "防重入標記");
});

test("export-vertical-html：導出走系統 CJK 棧不內嵌字體（授權紅線）", () => {
  assert.ok(exportV.includes("@font-face") === false, "無 @font-face 內嵌");
  assert.ok(!exportV.includes("data:font"), "無字體 data URI");
});

// ── 終局紅綠 ──
console.log(`\nvertical-modules-gate: ${passed} 通过, ${failures.length} 失败`);
if (failures.length) {
  process.exit(1);
}
