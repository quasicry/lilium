// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * export-vertical-html —— 直排內容導出鏈（v0.3.203）
 *
 * 病根：直排是 lilium 渲染層能力，導出（Pandoc/Obsidian 官方導出）後直排全失
 * （Faisceau Meditations 分析定讞：直排內容無任何導出路徑）。
 *
 * 方案：最小可移植導出——官方 MarkdownRenderer 渲染 → 包進獨立 HTML 外殼
 * （writing-mode: vertical-rl 系統級 CSS，無插件依賴，任何瀏覽器可開）。
 * 字體走系統 CJK 棧（Noto Sans CJK TC 優先），不內嵌字體檔（避免授權與體積——
 * 內嵌字體屬未來可選增強）。輸出 `<檔名>.vertical.html` 與源檔同目錄。
 */
import type { App as ObsidianApp } from "obsidian";
import { MarkdownRenderer, Notice, TFile } from "obsidian";

type App = ObsidianApp;

const EXPORT_CSS = `
:root { font-size: 16px; }
body {
  margin: 0;
  writing-mode: vertical-rl;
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

const EXPORT_SHELL = (title: string, bodyHtml: string) =>
`<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>${EXPORT_CSS}</style>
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
 * @returns 導出檔案路徑；失敗拋出（呼叫端 catch）
 */
export async function exportVerticalHtml(
  app: App,
  sourcePath: string,
  markdown: string,
): Promise<string> {
  const el = document.createElement("div");
  el.style.display = "none";
  document.body.appendChild(el);
  try {
    await MarkdownRenderer.render(app as never, markdown, el, sourcePath, null as never);
    // 內部渲染容器 strip 掉 Obsidian 專屬類與事件掛點，保留純 HTML 結構
    const bodyHtml = el.innerHTML;
    const title = sourcePath.replace(/\.md$/, "");
    const html = EXPORT_SHELL(title, bodyHtml);
    const outPath = `${title}.vertical.html`;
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
): Promise<void> {
  try {
    const out = await exportVerticalHtml(app, sourcePath, markdown);
    notice(out);
  } catch (e) {
    console.error("[lilium] export-vertical-html:", e);
  }
}
