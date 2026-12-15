// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 盤古之白·原生編輯器（CM6 裝飾線）—— v2.8.31 追平首批（LI-TS-302）
 * lilium 0.3.177：自 lilith 移植；leaf-gate 門控改 body-class 慣例
 * ====================================================================
 * 與原生閱讀（pangu-dom.applyPanguToDom）/.li-doc（annotate.applyPangu）
 * 共用**同一份** `planPanguSpacing`（純函式）——單一真值，三個消費面。
 *
 * 邊界與設計
 * ----------
 * · CM6 不能改 DOM（contentDOM 歸 CM6 所有）——用 `Decoration.mark` 只掛
 *   class（`li-pangu*` / `li-tcy`），換行/選取/IME 全不受影響；
 * · 逐**行**處理可見區（viewport）：`planPanguSpacing` 以行為單位跑，
 *   與閱讀側逐文字節點同粒度；
 * · 含行內連結語法（`[[` / `](`）的行跳過——與 annotate.ts 的既有護欄
 *   逐字同規（未渲染語法不得被算進 ANS 邊界）；
 * · 代碼區（圍欄/行內）不做語法樹判斷（編輯器無 @codemirror/language 依賴），
 *   裝飾照鋪、由 styles.css 的 `.HyperMD-codeblock` / `.cm-inline-code`
 *   中和（margin 歸零）——與既有的「內部橫排元素復位」同一架構慣例；
 * · 開關＝body.li-pangu-on（applyNativeTypesetVars 按 shouldApplyPangu 打）；
 *   關閉時 `Decoration.none`，零成本。
 */
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import { planPanguSpacing } from "./ts/pangu";
import { StateEffect } from "@codemirror/state";

const PANGU_ON_CLASS = "li-pangu-on";

/** v0.3.178：設置頁開關即時生效——派發強制重算（toggle 不觸發 CM update）。 */
export const forcePanguRefresh = StateEffect.define<null>();

export function buildPanguExtension(): Extension[] {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }
      update(u: ViewUpdate) {
        const forced = u.transactions.some((tr) =>
          tr.effects.some((e) => e.is(forcePanguRefresh)),
        );
        if (!u.docChanged && !u.viewportChanged && !forced) return;
        this.decorations = this.build(u.view);
      }
      build(view: EditorView): DecorationSet {
        // lilium 0.3.177 改寫：lilium 無 leaf-gate 模組，門控循 lilium
        // body-class 慣例（li-pangu-on 由 settings 打在 body；直排閘＝
        // li-editor-vertical-active——lilium 以直排為主軸，橫排時
        // vertical=false）。
        if (typeof document === "undefined" || !document.body.classList.contains(PANGU_ON_CLASS)) {
          return Decoration.none;
        }
        const vertical = document.body.classList.contains("li-editor-vertical-active");
        const marks: { from: number; to: number; cls: string }[] = [];
        for (const span of view.visibleRanges) {
          let pos = span.from;
          while (pos <= span.to) {
            const line = view.state.doc.lineAt(pos);
            const text = line.text;
            // 未渲染語法護欄：含行內連結語法的行跳過（與 annotate.ts 同規）
            if (text && !/\[\[|\]\(/.test(text)) {
              const plan = planPanguSpacing(text, { vertical, parseWikilinks: false });
              for (const sp of plan.spans) {
                marks.push({
                  from: line.from + sp.start,
                  to: line.from + sp.end,
                  cls: sp.classes.concat(sp.tcy ? ["li-tcy"] : []).join(" "),
                });
              }
            }
            if (line.to >= span.to) break;
            pos = line.to + 1;
          }
        }
        marks.sort((a, b) => (a.from - b.from) || (a.to - b.to));
        const deco = marks.map((m) => Decoration.mark({ class: m.cls }).range(m.from, m.to));
        return Decoration.set(deco, true);
      }
    },
    { decorations: (v) => v.decorations },
  );

  return [plugin];
}
