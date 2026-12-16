// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 原生編輯器「編輯中段落高亮／其餘段落變暗」（v2.8.0，任務線 #2）。
 *
 * 可行性結論（見《原生編輯器段落高亮與變暗-調研與設計報告》）：
 * Obsidian 原生編輯器 = CodeMirror 6；插件經 `registerEditorExtension` 注入本 ViewPlugin，
 * 以 Decoration.mark 包裹段落文字——字體變色（非行背景）的官方支援路徑。
 * 注意：li 直排視圖為 textarea（無法行級著色），本擴充僅作用於原生 CM6 編輯器。
 *
 * 行為（字體變色——非行背景）：
 *  - 空行劃分段落；以 **Decoration.mark** 包住段落**文字範圍**：
 *    游標所在段落掛 `li-para-active`（完整亮度）、其餘非空段落掛 `li-para-dim`（變暗色）；
 *  - CSS 以 color + !important 統一字色（語法高亮色一併轉為段落色——「整段變色」語義）；
 *  - 僅 docChanged／selectionSet 時重建（O(行數)）；
 *  - 開關由設置頁控制（getEnabled 閉包讀 settings.editorParaHighlight），關閉即清空裝飾。
 */
import { Decoration, DecorationSet, EditorView, PluginValue, ViewPlugin, ViewUpdate } from "@codemirror/view";
import { StateEffect } from "@codemirror/state";
import type { Extension } from "@codemirror/state";

function buildDecorations(view: EditorView): DecorationSet {
  try {
    return buildDecorationsInner(view);
  } catch (e) {
    // 最終防線：任何異常（極端文檔/主題差異）→ 空裝飾，絕不向 CM6 拋錯（文檔必開）
    console.error("[lilium] para-highlight degraded:", e);
    return Decoration.none;
  }
}

function buildDecorationsInner(view: EditorView): DecorationSet {
  const decos: Array<{ from: number; to: number; deco: Decoration }> = [];
  const doc = view.state.doc;
  const cursorLine = doc.lineAt(view.state.selection.main.head).number;

  // 以空行劃分段落，記錄每段的首尾位置（行 from → 行 to）
  const paras: Array<{ start: number; end: number; lines: number[] }> = [];
  let prevBlank = true;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const blank = line.text.trim().length === 0;
    if (!blank) {
      if (prevBlank) paras.push({ start: line.from, end: line.to, lines: [n] });
      else {
        const p = paras[paras.length - 1];
        p.end = line.to;
        p.lines.push(n);
      }
    }
    prevBlank = blank;
  }

  // 找游標所在段落
  let activeIdx = -1;
  for (let i = 0; i < paras.length; i++) {
    if (cursorLine >= paras[i].lines[0] && cursorLine <= paras[i].lines[paras[i].lines.length - 1]) {
      activeIdx = i;
      break;
    }
  }

  paras.forEach((p, i) => {
    const cls = i === activeIdx ? "li-para-active" : "li-para-dim";
    decos.push({ from: p.start, to: p.end, deco: Decoration.mark({ class: cls }) });
    // r78（v2.9.84）：行級 class 同步——mark 無法跨塊級 widget 邊界（表格／行間公式
    // 是 cm-embed-block 塊級 widget、在 mark 範圍外），行 class 讓 CSS 後代規則覆蓋
    // 表格／MathJax／刪除線等內建 mark 與 widget 的著色。
    for (const n of p.lines) {
      const line = doc.line(n);
      decos.push({ from: line.from, to: line.from, deco: Decoration.line({ class: cls }) });
    }
  });
  // Decoration.set 需依位置排序
  return Decoration.set(
    decos.map((d) => d.deco.range(d.from, d.to)),
    true,
  );
}


/**
 * r78（v2.9.84）：塊級 embed widget（表格等）段落歸屬掛 class。
 * Decoration.line 無法觸達被 widget 完全取代的行（cm-embed-block 是行的兄弟 DOM），
 * 故直接以 posAtDOM 反查 doc 位置→段落歸屬→toggle 行級 class（冪等）。
 */
function applyEmbedBlockClasses(view: EditorView): void {
  try {
    const doc = view.state.doc;
    const cursorLine = doc.lineAt(view.state.selection.main.head).number;
    // v0.3.74（既定裁定回裝）：![[嵌入塊]]（.internal-embed.markdown-embed）適配
    // 段落高亮——嵌入是 cm-content 直接子 widget（無 .cm-line 祖先，CSS 後代
    // 規則永不命中），與 cm-embed-block 同病——納入同一 posAtDOM 反查段落
    // 歸屬邏輯，直接掛 active/dim class（0.3.73 曾實作驗證，暫撤後既定裁定回裝）。
    // v0.3.80（既定裁定：表格表頭適配）：**表格 widget posAtDOM 恆返 0**（zg14 實證，
    // widget 內容不在 doc 座標系，與嵌入塊不同）——posAtDOM 路徑對表格段落歸屬
    // 全錯。表格本體改「源碼序號對位」：doc 掃描表格語法段（≥2 連續 | 開頭行）
    // 序號 ↔ DOM .cm-table-widget 出現序號一一對位。
    const blocks = view.dom.querySelectorAll<HTMLElement>(".cm-embed-block, .internal-embed.markdown-embed");
    // 先掃表格段落表（文種無關：| 開頭＝表格語法行；≥2 連續行成段）
    const tableParas: Array<{ start: number; end: number }> = [];
    {
      let n = 1;
      while (n <= doc.lines) {
        if (doc.line(n).text.trimStart().startsWith("|")) {
          const st = n;
          let e2 = n;
          while (e2 + 1 <= doc.lines && doc.line(e2 + 1).text.trimStart().startsWith("|")) e2++;
          if (e2 > st) tableParas.push({ start: st, end: e2 });
          n = e2 + 1;
        } else n++;
      }
    }
    let tableIdx = -1;
    blocks.forEach((b) => {
      // v0.3.80：表格 widget（cm-table-widget）走序號對位；posAtDOM 恆 0 對表格全錯。
      const isTable = b.classList.contains("cm-table-widget");
      let start: number, end: number;
      if (isTable) {
        tableIdx++;
        const tp = tableParas[tableIdx];
        if (!tp) { b.classList.remove("li-para-active", "li-para-dim"); return; }
        start = tp.start; end = tp.end;
      } else {
        const pos = view.posAtDOM(b, 0);
        const n = doc.lineAt(pos).number;
        start = n;
        while (start > 1 && doc.line(start - 1).text.trim().length > 0) start--;
        end = n;
        while (end < doc.lines && doc.line(end + 1).text.trim().length > 0) end++;
      }
      const active = cursorLine >= start && cursorLine <= end;
      b.classList.toggle("li-para-active", active);
      b.classList.toggle("li-para-dim", !active);
    });
  } catch (e) {
    console.error("[lilium] para-highlight embed-block degraded:", e);
  }
}

/** Obsidian 未導出 Extension 型別——從 registerEditorExtension 參數反取 */
type EditorExt = Extension;

/**
 * v0.3.178：設置頁開關即時生效——CM6 ViewPlugin.update 只在
 * docChanged/selectionSet 時重算，toggle 不觸發任何 update。派發本
 * StateEffect 強制重算（0.3.177 病竈：關閉須等下次輸入才生效）。
 */
export const forceParaHighlightRefresh = StateEffect.define<null>();

export function paraHighlightExtension(getEnabled: () => boolean): EditorExt {
  return ViewPlugin.fromClass(
    class ParaHighlight implements PluginValue {
      decorations: DecorationSet = Decoration.none;

      constructor(view: EditorView) {
        try {
          if (getEnabled()) { this.decorations = buildDecorations(view); applyEmbedBlockClasses(view); }
        } catch (e) {
          console.error("[lilium] para-highlight init degraded:", e);
        }
      }

      update(u: ViewUpdate): void {
        try {
          // v0.3.178：設置派發的強制刷新——無 doc/selection 變更也重算。
          const forced = u.transactions.some((tr) =>
            tr.effects.some((e) => e.is(forceParaHighlightRefresh)),
          );
          if (!u.docChanged && !u.selectionSet && !forced && this.decorations !== Decoration.none) return;
          if (!getEnabled()) {
            if (this.decorations !== Decoration.none) this.decorations = Decoration.none;
            u.view.dom.querySelectorAll(".cm-embed-block, .internal-embed.markdown-embed").forEach((b) => b.classList.remove("li-para-active", "li-para-dim"));
            return;
          }
          if (u.docChanged || u.selectionSet || this.decorations === Decoration.none) {
            this.decorations = buildDecorations(u.view);
            applyEmbedBlockClasses(u.view);
          }
        } catch (e) {
          console.error("[lilium] para-highlight update degraded:", e);
        }
      }
    },
    { decorations: (v: { decorations: DecorationSet }) => v.decorations },
  );
}
