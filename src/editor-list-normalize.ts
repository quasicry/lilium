// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 直排編輯態嵌套列表列起正規化（v0.3.165，用戶裁定 A：解禁 JS 正規化）。
 *
 * 病史（0.3.162-164 實證鏈）：
 *  - CM6 直排列表行起 x＝內部動態計算，隨開啟狀態/捲動/換列漂移
 *    （同一檔實測兩組分佈：124/172/220/268/292/340 vs 124/148/172/220/292/316）；
 *  - inline 懸掛對（text-indent/padding-inline-start）逐行動態、與語義深度脫鉤；
 *  - 純 CSS（深度類 translateX／inline 屬性選擇器模式規則）基準隨狀態漂移
 *    ＝0.3.164 疊字回歸（二層第二項與三層第二項疊印，用戶報）。
 *  - indent 盒 display:none、統一行寬、蓋 inline 為 0 皆實證無效（佈局不受 CSS 主導）。
 *
 * 本模組（唯一穩定解）：以 CM 穩定信號 HyperMD-list-line-N（N=嵌套深度，
 * 0.3.162 定讞）為錨，實時讀行 rect，按正規化階梯（STEP=24px，對齊閱讀態）
 * 設 inline transform 補償 Δ＝目標x−當前x——CM raw 漂移被自動吸收。
 * 基準＝首個深度 1 行的當前 x（每次 draw 重讀，無全域快取＝無漂移累積）。
 *
 * 配套：styles.css 的 0.3.162-164 深度類 transform 規則全撤（CSS !important
 * 會壓過 JS inline transform）；嵌套線 ::before 規則保留（隨行平移）。
 *
 * 僅直排編輯態（body.li-editor-vertical-active）；橫排/閱讀態零改動。
 */
import { EditorView, ViewPlugin, PluginValue } from "@codemirror/view";
import type { Extension } from "@codemirror/state";

const STEP = 24; // 正規化列距（px）＝閱讀態正規化階梯
const BASE_INSET = 56; // 一層行目標 x（相對 source-view 容器）。閱讀態 li 盒=+80、閱讀正文=盒+7=131；編輯正文=盒+31（懸掛標記佔左）——盒對齊 +80 會使正文右 24；取 +56 使編輯正文=131/155/179/203 與閱讀正文逐列一致（debug255 實測）。代價：編輯態圓點/標記比閱讀態圓點左 24（兩態圓點-正文結構距離不同，不可兼得，正文對齊優先）。
const DEPTH_CLASSES = [1, 2, 3, 4, 5, 6, 7, 8, 9];

function depthOf(el: HTMLElement): number {
  for (const n of DEPTH_CLASSES) {
    if (el.classList.contains(`HyperMD-list-line-${n}`)) return n;
  }
  return 0;
}

export function listNormalizeExtension(): Extension {
  return ViewPlugin.fromClass(
    class ListNormalize implements PluginValue {
      private rafId = 0;
      private pollId = 0;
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
        // 橫↔直切換：body class 變化 → schedule（同 quote-line-overlay 0.3.106 範式）
        this.bodyObs = new MutationObserver(() => this.schedule());
        this.bodyObs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
        this.detachListeners.push(() => { this.bodyObs?.disconnect(); this.bodyObs = null; });
        // 低頻輪詢（0.3.40 sweep 同範式）：toggle-flow 的 CM 重建/時序
        // 競態與背景 tab timer 節流下，observer/補跑鏈可能全數失效
        // （debug257/258 實錘：切換後 tr 不設、docChanged 才恢復）——
        // apply 輕量且 tr 值不變時不重寫，500ms 輪詢開銷可忽略。
        this.pollId = window.setInterval(() => this.schedule(), 500);
        this.detachListeners.push(() => { if (this.pollId) { window.clearInterval(this.pollId); this.pollId = 0; } });
      }

      update(u: { docChanged: boolean; geometryChanged: boolean }): void {
        if (u.docChanged || u.geometryChanged) this.schedule();
      }

      destroy(): void {
        this.detachListeners.forEach((f) => f());
        if (this.rafId) cancelAnimationFrame(this.rafId);
      }

      private schedule(): void {
        if (this.rafId) cancelAnimationFrame(this.rafId);
        this.rafId = requestAnimationFrame(() => { this.rafId = 0; this.apply(); });
        // 啟動/開檔競態補跑（0.3.75 fastFix 同範式）：首次 apply 時
        // 行類/容器可能未就緒（return 無效化），延遲二跑補收。
        window.setTimeout(() => this.apply(), 300);
        window.setTimeout(() => this.apply(), 1000);
        window.setTimeout(() => this.apply(), 2600);
      }

      private apply(): void {
        try {
          if (!document.body.classList.contains("li-editor-vertical-active")) return;
          const content = this.view.contentDOM;
          // 對齊閱讀態基準（v0.3.166）：閱讀態 li 逐列 x（相對容器）
          // ＝80+(N-1)*24——目標錨＝source-view 容器左緣（兩態容器
          // 同構同 padding），不再依 l1 行當前 rect（CM raw 漂移）。
          const host = content.closest(".markdown-source-view") as HTMLElement | null;
          if (!host) return;
          const hostX = host.getBoundingClientRect().x;
          const lines: { depth: number; el: HTMLElement; x: number }[] = [];
          for (const el of content.querySelectorAll<HTMLElement>(".cm-line.HyperMD-list-line")) {
            const r = el.getBoundingClientRect();
            if (r.width < 2 && r.height < 2) continue; // 殘留 0 寬 leaf 過濾（0.3.106 教訓）
            const d = depthOf(el);
            if (d) lines.push({ depth: d, el, x: r.x });
          }
          if (!lines.length) return;
          for (const l of lines) {
            const target = hostX + BASE_INSET + (l.depth - 1) * STEP;
            const delta = Math.round((target - l.x) * 100) / 100;
            const cur = l.el.style.transform;
            const want = delta === 0 ? "" : `translateX(${delta}px)`;
            if (cur !== want && !(cur === "" && want === "")) {
              if (delta === 0) {
                l.el.style.removeProperty("transform");
              } else {
                l.el.style.setProperty("transform", want, "important");
              }
            }
          }
        } catch (e) {
          console.error("[lilium] list-normalize degraded:", e);
        }
      }
    },
  );
}
