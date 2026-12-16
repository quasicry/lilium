// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 引用塊邊線整數繪製覆蓋層（v0.3.105，既定裁定：以列盒中心為基準邊線絕對左右對稱）。
 *
 * 根 limitation（cf15/cf18/cf29 像素定讞）：列寬 36.78125 非整數 → CSS 絕對定位
 * 線端點落亞像素座標 → 瀏覽器左進位右捨去 = 左右差 0.8~1.2px 固定偏側。
 * CSS 已到物理極限；本模組以 DOM 覆蓋層畫線：座標 Math.round 到裝置像素
 * （x*dpr 取整/dpr）＝數學保證兩端對稱。
 *
 * 幾何語義（承 0.3.100-103 終案）：
 *  - 主線：塊首列左緣+9.6 .. 塊尾列右緣-9.6（單列塊兩端各 9.6 對稱）；
 *  - 嵌套線：y = 0.48em+22px（二層）/ +45px（三層），起=first-N 列左緣+9.6、
 *    尾=last-N 列右緣-9.6；
 *  - 線一條連續（不再逐列分段——覆蓋層跨列無縫，溢出橋接退役）。

 * 僅直排閱讀線體系（body.li-editor-vertical-active）；橫排零改動。
 */
import { EditorView, ViewPlugin, PluginValue } from "@codemirror/view";
import type { Extension } from "@codemirror/state";

const INSET = 9.6;
const NEST_Y = [22, 45]; // 二層/三層嵌套線 y 偏移（px）
const LINE_H = 2;

function quoteLevel(text: string): number {
  const t = text.trimStart();
  if (!t.startsWith(">")) return 0;
  let n = 0;
  for (const m of t.matchAll(/^\s*(?:>\s?)+/g)) {
    n = (m[0].match(/>/g) || []).length;
  }
  return Math.max(1, n);
}

interface LineInfo { lvl: number; el: HTMLElement; first2: boolean; last2: boolean; first3: boolean; last3: boolean; }

export function quoteLineOverlayExtension(): Extension {
  return ViewPlugin.fromClass(
    class QuoteLineOverlay implements PluginValue {
      private overlay: HTMLDivElement | null = null;
      private host: HTMLElement | null = null;
      private rafId = 0;
      private detachListeners: (() => void)[] = [];

      private bodyObs: MutationObserver | null = null;

      constructor(private view: EditorView) {
        this.schedule();
        const sc = view.scrollDOM;
        const onScroll = () => this.schedule();
        sc.addEventListener("scroll", onScroll, { passive: true });
        window.addEventListener("resize", onScroll);
        this.detachListeners.push(() => sc.removeEventListener("scroll", onScroll));
        this.detachListeners.push(() => window.removeEventListener("resize", onScroll));
        // v0.3.106（病症①修）：橫→直切換只改 body class/writing-mode（applyEditorFlow），
        // CM6 無 docChanged/geometryChanged → overlay update 不觸發＝切換後邊線消失
        // （cf61/cf63 實錘：切回直排後 ovCount 0、滾動/等待均不恢復）。修：observe
        // body class 變化，li-editor-vertical-active 增減即 schedule 重畫。
        this.bodyObs = new MutationObserver(() => this.schedule());
        this.bodyObs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
        this.detachListeners.push(() => { this.bodyObs?.disconnect(); this.bodyObs = null; });
      }

      update(u: { docChanged: boolean; geometryChanged: boolean; view: EditorView }): void {
        if (u.docChanged || u.geometryChanged) this.schedule();
      }

      destroy(): void {
        this.detachListeners.forEach((f) => f());
        if (this.rafId) cancelAnimationFrame(this.rafId);
        this.overlay?.remove();
        this.overlay = null;
      }

      private schedule(): void {
        if (this.rafId) cancelAnimationFrame(this.rafId);
        this.rafId = requestAnimationFrame(() => { this.rafId = 0; this.draw(); });
      }

      private draw(): void {
        try {
          const view = this.view;
          const content = view.contentDOM;
          // 直排閘：非直排全卸
          if (!document.body.classList.contains("li-editor-vertical-active")) { this.overlay?.remove(); return; }
          // 收集可見 quote 行（含 class 標記）
          const lines: LineInfo[] = [];
          for (const el of content.querySelectorAll<HTMLElement>(".cm-line.HyperMD-quote")) {
            const r = el.getBoundingClientRect();
            if (r.width < 2 && r.height < 2) continue;
            lines.push({
              lvl: el.classList.contains("HyperMD-quote-3") ? 3 : el.classList.contains("HyperMD-quote-2") ? 2 : 1,
              el,
              first2: el.classList.contains("li-quote-first-2"),
              last2: el.classList.contains("li-quote-last-2"),
              first3: el.classList.contains("li-quote-first-3"),
              last3: el.classList.contains("li-quote-last-3"),
            });
          }
          if (!lines.length) { this.overlay?.remove(); return; }
          // host＝本 view 的 cm-editor（absolute 基準）——多 leaf 各 instance 畫自己的，
          // 不會跨 leaf 疊加（fixed+body 版會把其他 leaf 的行也收進來＝cf33 錯位真因）。
          const editor = content.closest(".cm-editor") as HTMLElement | null;
          if (!editor) return;
          this.host = editor;
          // v0.3.106（病症①真因）：remove 分支只摘 DOM 不清引用——this.overlay 非 null
          // 時不會再 appendChild＝切回直排後線永遠不回。修：掛載前補 isConnected 檢查。
          if (this.overlay && !this.overlay.isConnected) { this.overlay = null; }
          if (!this.overlay) {
            this.overlay = document.createElement("div");
            this.overlay.className = "li-quote-line-overlay";
            this.overlay.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:5;overflow:visible;";
            editor.appendChild(this.overlay);
          }
          const ov = this.overlay;
          ov.replaceChildren();
          const dpr = window.devicePixelRatio || 1;
          // 裝置像素對齊：線兩端各自 snap 到裝置網格。editor 原點亞像素偏移對兩端
          // 同值共享（列盒亦含同偏移）→「以列盒中心為基準」的對稱不受破壞（cf31 識別、
          // cf32 實證中心偏差 ≤0.25px＝dpr=1 物理極限）。
          const snap = (v: number) => Math.round(v * dpr) / dpr;
          const eR = editor.getBoundingClientRect();
          const ox = snap(eR.left);
          const edX = (v: number) => snap(v) - ox;
          const edY = (v: number) => snap(v - eR.top);
          // v0.3.105a：按塊分段（first..last 標記收束）——空行隔斷的多塊各自畫線。
          const hasLast = (l: LineInfo) => l.el.classList.contains("li-quote-last");
          const hasFirst2 = (l: LineInfo) => l.first2 || l.first3;
          const hasLast2or3 = (l: LineInfo) => l.last2 || l.last3;
          let blockIdx = 0;
          while (blockIdx < lines.length) {
            let end = blockIdx;
            while (end < lines.length && !hasLast(lines[end])) end++;
            if (end >= lines.length) end = lines.length - 1;
            const block = lines.slice(blockIdx, end + 1);
            const fR = block[0].el.getBoundingClientRect();
            const lR = block[block.length - 1].el.getBoundingClientRect();
            const baseY = fR.top + 0.48 * 16;
            const makeLine = (x1: number, x2: number, y: number, o: number) => {
              const d = document.createElement("div");
              // 整數對稱核心：兩端各自 snap 到裝置網格、座標即 viewport 裝置座標
              // （fixed 基準）＝兩端到列盒距離僅差列盒自身亞像素、線本身對稱居中。
              d.style.cssText = `position:absolute;left:${edX(x1)}px;top:${edY(y)}px;height:${LINE_H}px;width:${snap(x2) - snap(x1)}px;background:var(--blockquote-border-color, var(--background-modifier-border));border-radius:1px;opacity:${o};`;
              ov.appendChild(d);
            };
            // 主線：塊首列左緣+9.6 .. 塊尾列右緣-9.6
            makeLine(fR.left + INSET, lR.right - INSET, baseY, 1);
            // 嵌套線：first-2/3 標記列 .. last-2/3 標記列（無標記尾時=塊尾）
            for (const isL3 of [false, true]) {
              const sIdx = block.findIndex((l) => (isL3 ? l.first3 : l.first2));
              if (sIdx < 0) continue;
              let eIdx = -1;
              for (let i = block.length - 1; i >= 0; i--) { if (isL3 ? block[i].last3 : block[i].last2) { eIdx = i; break; } }
              if (eIdx < 0) eIdx = block.length - 1;
              const sR = block[sIdx].el.getBoundingClientRect();
              const eR2 = block[eIdx].el.getBoundingClientRect();
              makeLine(sR.left + INSET, eR2.right - INSET, baseY + (isL3 ? NEST_Y[1] : NEST_Y[0]), 1);
            }
            blockIdx = end + 1;
          }
        } catch (e) {
          console.error("[li] quote-line-overlay degraded:", e);
        }
      }
    },
  );
}
