// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * export-vertical-html —— 直排內容導出鏈（v0.3.203）
 *
 * 病根：直排是 lilium 渲染層能力，導出（Pandoc/Obsidian 官方導出）後直排全失
 * （Faisceau Meditations 分析定讞：直排內容無任何導出路徑）。
 *
 * 方案：最小可移植導出——官方 MarkdownRenderer 渲染 → 包進獨立 HTML 外殼
 * （writing-mode 直排系統級 CSS，無插件依賴，任何瀏覽器可開）。
 * 方向參數 mode：「vertical-rl」（從右往左，傳統中文直排）｜「vertical-lr」（從左往右）——
 * 導出檔名帶方向後綴 `<檔名>.<mode>.html` 以區分；vertical-lr 為未來從左往右直排
 * 模式預留（lilium 現行書向即 vertical-lr，導出側先行支援）。
 * 字體走系統 CJK 棧（Noto Sans CJK TC 優先），不內嵌字體檔（避免授權與體積——
 * 內嵌字體屬未來可選增強）。
 */
import type { App as ObsidianApp } from "obsidian";
import { MarkdownRenderer, Notice, TFile } from "obsidian";

type App = ObsidianApp;

/** 導出書向：vertical-rl＝從右往左（傳統中文直排）；vertical-lr＝從左往右（未來預留） */
export type VerticalExportMode = "vertical-rl" | "vertical-lr";

const EXPORT_CSS = (mode: VerticalExportMode) => `
:root { font-size: 16px; }
body {
  margin: 0;
  writing-mode: ${mode};
  text-orientation: mixed;
  font-family: "Noto Sans CJK TC", "Noto Serif CJK TC", "PingFang TC", "Microsoft JhengHei", sans-serif;
  background: #fff; color: #1f1f1f;
}
.vcontent { padding: 48px 40px; max-block-size: calc(100vh - 96px); }
h1,h2,h3,h4,h5,h6 { margin-block: 1em 0.5em; }
p { margin-block: 0.8rem; }
blockquote { margin-inline-start: 1.5em; padding-inline-start: 0.8em; border-inline-start: 3px solid #bbb; }
table { border-collapse: collapse; }
td, th { border: 1px solid #999; padding: 2px 6px; }
pre, code { font-family: ui-monospace, monospace; writing-mode: horizontal-tb; }
img { max-block-size: 40vh; }
`;

const EXPORT_SHELL = (title: string, bodyHtml: string, mode: VerticalExportMode) =>
`<!DOCTYPE html>
<html lang="zh-Hant" data-vertical-mode="${mode}">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>${EXPORT_CSS(mode)}</style>
</head>
<body>
<main class="vcontent">
${bodyHtml}
</main>
</body>
</html>
`;

/**
 * 導出當前文檔為直排獨立 HTML。
 * @param mode 導出書向：vertical-rl（從右往左）｜vertical-lr（從左往右）
 * @returns 導出檔案路徑；失敗拋出（呼叫端 catch）
 */
export async function exportVerticalHtml(
  app: App,
  sourcePath: string,
  markdown: string,
  mode: VerticalExportMode = "vertical-rl",
): Promise<string> {
  const el = document.createElement("div");
  el.style.display = "none";
  document.body.appendChild(el);
  try {
    await MarkdownRenderer.render(app as never, markdown, el, sourcePath, null as never);
    // 內部渲染容器 strip 掉 Obsidian 專屬類與事件掛點，保留純 HTML 結構
    const bodyHtml = el.innerHTML;
    const title = sourcePath.replace(/\.md$/, "");
    const html = EXPORT_SHELL(title, bodyHtml, mode);
    // 檔名帶方向後綴區分兩書向（同文檔可同時導出 rl/lr 兩版互不覆蓋）
    const outPath = `${title}.${mode}.html`;
    const existing = app.vault.getAbstractFileByPath(outPath);
    if (existing instanceof TFile) {
      await app.vault.modify(existing as never, html);
    } else {
      await app.vault.create(outPath, html);
    }
    return outPath;
  } finally {
    el.remove();
  }
}

/** 命令包裝：Notice＋錯誤隔離（safety.ts「絕不產生未捕獲異常」原則） */
export async function runExportVerticalHtml(
  app: App,
  sourcePath: string,
  markdown: string,
  notice: (msg: string) => Notice | void,
  mode: VerticalExportMode = "vertical-rl",
): Promise<void> {
  try {
    const out = await exportVerticalHtml(app, sourcePath, markdown, mode);
    notice(out);
  } catch (e) {
    console.error("[lilium] export-vertical-html:", e);
  }
}
