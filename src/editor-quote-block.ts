// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 引用塊整體結構標記。
 *
 * 直排編輯模式嵌套引用應是「跨列的同一塊圓角方形底子」，
 * 而非各自逐行的圓角塊；第一層首列邊線橫跨包含第二層所在列，
 * 第二層邊線縮進。CM6 行是獨立 DOM，CSS 無法知道「哪行是塊首/塊尾/最大層級」，
 * 故由 ViewPlugin 掃描文檔：對每一段連續的引用行（trimStart 以 ">" 開頭）：
 *  - 首行掛 li-quote-first（灰底右側圓角＋邊線橫跨整塊寬）；
 *  - 末行掛 li-quote-last（灰底左側圓角）；
 *  - run 內最大層級 ≥2 時首行加掛 li-quote-span2（邊線向左多跨 21px）、≥3 掛 li-quote-span3（42px）。
 * O(行數) 掃描，僅 docChanged 時重建；零誤傷橫排（類僅供直排 CSS 閘取用）。
 * 不使用 Ob【x】has【x】 型偽類（審查紅線，門禁 test 1.26）。
 */
import { Decoration, DecorationSet, EditorView, PluginValue, ViewPlugin } from "@codemirror/view";
import type { Extension } from "@codemirror/state";

const FIRST = "li-quote-first";
const LAST = "li-quote-last";
const SPAN2 = "li-quote-span2";
const SPAN3 = "li-quote-span3";
// （編輯態嵌套層/嵌套線對齊閱讀態）：每層自己的塊首標記——
// 閱讀態每層 blockquote 各有一條塊頂分層線（y 階梯下移）；編輯態須知曉
// 「level n 的第一列」才能在該列畫 n 層線。掛 li-quote-first-2/first-3。
const FIRST2 = "li-quote-first-2";
const FIRST3 = "li-quote-first-3";
// （嵌套線結束端與開始端對稱）：嵌套區段塊尾標記——
// level ≥2 區段（run 內 lvl 從 ≥2 跳回 1 的前一列）末列掛 li-quote-last-2、
// ≥3 區段末列掛 li-quote-last-3；直排 CSS 以此在該列畫嵌套線尾端 9.6px 內縮。
const LAST2 = "li-quote-last-2";
const LAST3 = "li-quote-last-3";

function quoteLevel(text: string): number {
  const t = text.trimStart();
  if (!t.startsWith(">")) return 0;
  let n = 0;
  for (const m of t.matchAll(/^\s*(?:>\s?)+/g)) {
    n = (m[0].match(/>/g) || []).length;
  }
  return Math.max(1, n);
}

/**
 * v0.3.183：引用塊延續行判定——Obsidian 寬鬆解析把「quote 行後跟
 * 縮進 ≥2 空格的列表行」渲染為引用塊延續（CM 掛 HyperMD-quote），
 * 但源碼無「>」前綴，quoteLevel 返 0 → run 提前斷、前一列被誤標
 * li-quote-last → 塊尾收短規則（right:4.8）與延續列線（left:0）之間
 * 留 4.8px 斷口（真機「引用邊線兩處斷口」debug296 像素實錘：
 * x285-289、x406-410 純白）。本判定與 CM 渲染同步：延續行按 lvl 1
 * 計入 run（塊尾正確移到真正的最後延續列）。
 */
function isQuoteContinuation(text: string): boolean {
  const m = text.match(/^(  +)([-*+]|\d+[.)])\s/);
  return !!m;
}

function buildLineDecorations(view: EditorView): DecorationSet {
  try {
    const decos: Array<{ from: number; to: number; deco: Decoration }> = [];
    const doc = view.state.doc;
    let runStart = 0;
    let runMax = 0;
    let inRun = false;
    let prevLvl = 0;
    const flush = (endLine: number) => {
      if (!inRun) return;
      const firstDeco = Decoration.line({ class: FIRST + (runMax >= 3 ? " " + SPAN3 : runMax >= 2 ? " " + SPAN2 : "") });
      decos.push({ from: runStart, to: runStart, deco: firstDeco });
      // run 尾列若停在最深層（嵌套塊以深層結尾），同掛嵌套區段塊尾標記。
      const lastCls = LAST + (prevLvl >= 3 ? " " + LAST3 : prevLvl >= 2 ? " " + LAST2 : "");
      decos.push({ from: endLine, to: endLine, deco: Decoration.line({ class: lastCls }) });
      inRun = false;
      runMax = 0;
      prevLvl = 0;
    };
    for (let n = 1; n <= doc.lines; n++) {
      const line = doc.line(n);
      let lvl = quoteLevel(line.text);
      // v0.3.183：寬鬆延續行（quote 行後的縮進列表行）按 lvl 1 計入 run
      if (lvl === 0 && inRun && prevLvl >= 1 && isQuoteContinuation(line.text)) lvl = 1;
      if (lvl > 0) {
        if (!inRun) {
          inRun = true;
          runStart = line.from;
        }
        if (lvl > runMax) runMax = lvl;
        // level 深化處＝該層塊首（prevLvl < lvl 且非 run 首）——掛該層 first-N。
        // run 首行已由 FIRST 承擔（lvl=1 時）；n≥2 層塊首＝lvl 從淺跳深的行。
        if (lvl >= 2 && prevLvl < lvl) {
          decos.push({ from: line.from, to: line.from, deco: Decoration.line({ class: lvl >= 3 ? FIRST3 : FIRST2 }) });
        }
        // level 淺化處＝嵌套區段塊尾在上一列（prevLvl ≥2 且 lvl <2）——
        // 掛 LAST2/LAST3（區段最大深度取 prevLvl：3 層塊尾掛 last-3，2 層掛 last-2）。
        if (lvl === 1 && prevLvl >= 2) {
          decos.push({ from: doc.line(n - 1).from, to: doc.line(n - 1).from, deco: Decoration.line({ class: prevLvl >= 3 ? LAST3 : LAST2 }) });
        }
        prevLvl = lvl;
      } else if (inRun) {
        // flush 用「上一行」作塊尾——僅在 run 存在時求值，避免首行即空行時 doc.line(0) RangeError。
        flush(doc.line(n - 1).from);
      }
    }
    flush(doc.line(doc.lines).from);
    return Decoration.set(
      decos.map((d) => d.deco.range(d.from, d.to)),
      true,
    );
  } catch (e) {
    console.error("[li] quote-block degraded:", e);
    return Decoration.none;
  }
}

type EditorExt = Extension;

export function quoteBlockExtension(): EditorExt {
  return ViewPlugin.fromClass(
    class QuoteBlock implements PluginValue {
      decorations: DecorationSet = Decoration.none;

      constructor(view: EditorView) {
        try {
          this.decorations = buildLineDecorations(view);
        } catch (e) {
          console.error("[li] quote-block init degraded:", e);
        }
      }

      update(u: { docChanged: boolean; view: EditorView }): void {
        try {
          if (u.docChanged) this.decorations = buildLineDecorations(u.view);
        } catch (e) {
          console.error("[li] quote-block update degraded:", e);
        }
      }
    },
    { decorations: (v: { decorations: DecorationSet }) => v.decorations },
  );
}
