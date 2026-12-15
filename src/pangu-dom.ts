import { docCreateEl } from "./dom-win";
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 盤古之白 · DOM 接線（v2.8.30 / LI-TS-302「B1-5 殘留核銷」）
 * ==========================================================
 *
 * 填補字符串層看不到的缺口：已渲染的 `<a>`（wikilink / markdown 連結）把文本流
 * 切成多段，`annotate.ts` 的 `applyPangu` 逐段跑，**跨 `<a>` 的 CJK｜ANS 邊界
 * 全部漏 spacing**——「中文[[Note]]中文」整條邊界無間距，正是 B1-5 標記的
 * wikilink contiguous 殘留。
 *
 * 做法（不重造輪子）：對每個連結，以上下文窗口構造三段式 segments
 * `[前一字符][錨文本(a)][後一字符]`（全部 contiguous——與 `ts/pangu.ts` 的
 * `PANGU_NON_CONTIGUOUS_TAGS`「a 刻意不在其中」同源），複用**已被測試的**
 * `planPanguSpacing`，再把完全落在錨文本上的 spacing span 包進錨內：
 *   · 只包裹錨內文字（不動錨外——錨外的邊界由既有字符串層負責，分工不重疊）；
 *   · 一條規則兩個軸：margin 類名沿用 `li-pangu` / `li-pangu-before/after`，
 *     CSS 在 `PANGU_CSS_RULES`（邏輯屬性）裡，直排自動轉縱向。
 *
 * 冪等（跑 N 次 == 跑 1 次）：
 *   ① 容器打 `data-li-pangu` 標記（`PANGU_PROCESSED_ATTR`），二次調用直接返回；
 *   ② 已在黑名單上下文（pre/code/已包 li-pangu 等）的連結跳過；
 *   ③ 只對「錨文本本身」下手，重渲染會重建 DOM（標記隨之重設）。
 *
 * 黑名單/跳過：沿用 `isPanguSkipped` + `PANGU_SKIP_TAGS`（含 `li-pangu*`），
 * 另跳過 `li-pangu` / `li-pangu-adjacent` / `li-tcy` 包裹子樹（已處理標記）。
 */

import {
  isPanguSkipped,
  PANGU_NON_CONTIGUOUS_TAGS,
  PANGU_PROCESSED_ATTR,
  planPanguSpacing,
} from "./ts/pangu";
import type { TcyMode } from "./ts/tcy";

// activeDocument（obsidian 官方 API；彈出窗安全）。本檔被無 obsidian alias 的 esbuild
// 測試 bundle 載入，不可靜態 import obsidian——以 typeof 守衛回退全域 document（headless/Node 下 activeDocument 未定義）。
const activeDoc = (): Document => (typeof activeDocument !== "undefined" ? activeDocument : document);

export interface PanguDomOptions {
  /** 直排（預設 true，與 planPanguSpacing 一致） */
  vertical?: boolean;
  /** TCY 三態（B2-2 透傳；預設 digits） */
  tcyMode?: TcyMode;
}

/** 需要跨邊界處理的連結選擇器（閱讀視圖 + CM6 兩種 DOM） */
const LINK_SELECTOR = "a.internal-link, a.external-link, a[href]";

/** 已處理/不該再處理的子樹標記（class） */
const PROCESSED_CLASSES = ["li-pangu", "li-pangu-adjacent", "li-tcy"];

function inProcessedSubtree(el: Element, stopAt: Element): boolean {
  let cur: Element | null = el;
  while (cur !== null && cur !== stopAt) {
    const node: Element = cur;
    if (
      node.classList &&
      PROCESSED_CLASSES.some((c) => node.classList.contains(c))
    ) {
      return true;
    }
    if (isPanguSkipped(node.tagName, node.className)) return true;
    cur = node.parentElement;
  }
  return false;
}

/** 取 root 之外、緊鄰 root 的前/後一個非空字符（碼點為單位；僅取一個） */
function boundaryChar(root: Element, dir: -1 | 1): string | null {
  const doc = root.ownerDocument;
  let cur: Node | null = root;
  // 走出 root
  while (cur) {
    let sib: Node | null = dir === 1 ? cur.nextSibling : cur.previousSibling;
    while (sib) {
      if (sib.nodeType === 3) {
        const t = sib as Text;
        const data = t.data;
        if (data.length > 0) {
          return dir === 1 ? firstCodePoint(data) : lastCodePoint(data);
        }
      } else if (sib.nodeType === 1) {
        const el = sib as Element;
        // 塊級/跳過元素 ⇒ 不再是同一行內流
        if (isPanguSkipped(el.tagName, el.className)) return null;
        const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let tn: Node | null = walker.nextNode();
        let picked: string | null = null;
        while (tn) {
          const data = (tn as Text).data;
          if (data.length > 0) {
            picked = dir === 1 ? firstCodePoint(data) : lastCodePoint(data);
            break;
          }
          tn = walker.nextNode();
        }
        if (picked !== null) return picked;
      }
      sib = dir === 1 ? sib.nextSibling : sib.previousSibling;
    }
    cur = cur.parentNode;
    if (!cur || cur.nodeType === 9) break;
    // 到塊級邊界就停（不跨塊找字符）——用與字符串層同一份集合
    if (cur.nodeType === 1) {
      const el = cur as Element;
      const tag = el.tagName.toLowerCase();
      if (PANGU_NON_CONTIGUOUS_TAGS.has(tag)) return null;
    }
  }
  return null;
}

function firstCodePoint(s: string): string {
  const cp = s.codePointAt(0);
  if (cp === undefined) return "";
  return String.fromCodePoint(cp);
}
function lastCodePoint(s: string): string {
  if (!s) return "";
  const last = s.charCodeAt(s.length - 1);
  if (last >= 0xdc00 && last <= 0xdfff && s.length >= 2) {
    const cp = s.codePointAt(s.length - 2);
    if (cp !== undefined) return String.fromCodePoint(cp);
  }
  const cp = s.codePointAt(s.length - 1);
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

/**
 * 把錨內文本 `[s, e)`（UTF-16 偏移）包進帶 margin 類的 span。
 * 僅當區間完全落在單個文本節點內（錨文本被行內元素切碎的多節點情形極罕見，跳過並由
 * 字符串層自理）。成功返回 true。
 */
function wrapAnchorRange(
  anchor: Element,
  s: number,
  e: number,
  cls: string[],
): boolean {
  if (s >= e) return false;
  const doc = anchor.ownerDocument;
  const walker = doc.createTreeWalker(anchor, NodeFilter.SHOW_TEXT);
  let acc = 0;
  let tn: Node | null = walker.nextNode();
  while (tn) {
    const t = tn as Text;
    const len = t.data.length;
    if (s >= acc && e <= acc + len) {
      const startIn = s - acc;
      const endIn = e - acc;
      t.splitText(endIn);
      const mid = startIn > 0 ? t.splitText(startIn) : t;
      const span = docCreateEl(doc, "span");
      span.className = [...new Set(cls)].join(" ");
      mid.parentNode?.insertBefore(span, mid);
      span.appendChild(mid);
      return true;
    }
    acc += len;
    tn = walker.nextNode();
  }
  return false;
}

/**
 * 對已渲染 DOM 執行「連結跨邊界」盤古補口。
 *
 * @param host `.li-doc` 宿主（閱讀視圖 / 導出）
 * @param opts `vertical` / `tcyMode` 透傳（與字符串層同值）
 * @returns 本次包裹的區間數
 */
export function applyPanguForLinks(host: HTMLElement, opts: PanguDomOptions = {}): number {
  if (!host || typeof document === "undefined") return 0;
  if (host.getAttribute(PANGU_PROCESSED_ATTR) === "1") return 0; // 冪等①：整容器已處理
  host.setAttribute(PANGU_PROCESSED_ATTR, "1");

  const vertical = opts.vertical !== false;
  let wrapped = 0;
  const anchors = host.querySelectorAll<HTMLElement>(LINK_SELECTOR);
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    if (inProcessedSubtree(a, host)) continue; // 冪等②：黑名單/已處理子樹
    const anchorText = a.textContent ?? "";
    if (anchorText.length === 0) continue;

    const prevCh = boundaryChar(a, -1);
    const nextCh = boundaryChar(a, 1);
    if (prevCh === null && nextCh === null) continue;

    const segs = [];
    const base = prevCh !== null ? 1 : 0;
    if (prevCh !== null) segs.push({ text: prevCh, contiguous: true });
    segs.push({ text: anchorText, tag: "a", className: a.className });
    if (nextCh !== null) segs.push({ text: nextCh, contiguous: true });

    const plan = planPanguSpacing(segs, { vertical, tcyMode: opts.tcyMode });
    for (const span of plan.spans) {
      // 只認「完全落在錨文本上」的 span（跨到錨外的由字符串層負責）
      if (span.segmentRange[0] !== base || span.segmentRange[1] !== base) continue;
      const s = span.start - base;
      const e = span.end - base;
      if (s < 0 || e > anchorText.length) continue;
      const cls =
        span.kind === "adjacent"
          ? span.classes.slice()
          : [
              "li-pangu",
              ...(span.marginInlineStart !== 0 ? ["li-pangu-before"] : []),
              ...(span.marginInlineEnd !== 0 ? ["li-pangu-after"] : []),
              ...(span.tcy ? ["li-tcy"] : []),
            ];
      if (wrapAnchorRange(a, s, e, cls)) {
        wrapped += 1;
      }
    }
  }
  return wrapped;
}


/* ══════════════════════════════════════════════════════════════════════════
 * v2.8.31 / 原生追平首批：盤古之白·原生閱讀視圖（DOM 處理器）
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 對 root 內每個可處理的文字節點跑 `planPanguSpacing`（與 .li-doc 字符串層
 * 完全同源），把命中的區間包成 `<span class="li-pangu ...">`（含 LI-TS-202 的
 * `.li-tcy`）；跨 `<a>` 邊界由既有的 `applyPanguForLinks` 補齊——兩者分工與
 * .li-doc 側「字符串層 + 連結補丁」一致。
 *
 * 順序（與 annotate.ts 相同）：**盤古先行、標點包裹在後**——若標點先被包進
 * `.li-punct` span，盤古的「標點相鄰」規則（標點接標點收緊）就抓不到邊界。
 * 呼叫方（main.ts）經 `installPreviewPunctuation` 的 beforeWrap 鉤子保證次序。
 *
 * 冪等：
 *  · 已包過（li-pangu* / li-tcy / data-li-pangu 標記）的子樹跳過；
 *  · 命中區間一旦包出，剩餘純文字不再產生新命中（天然冪等）；
 *  · 重渲染重建 DOM，天然重評。
 * 跳過：pre/code/script/style 等（沿用 isPanguSkipped 的 SKIP 集合）。
 */
export function applyPanguToDom(root: HTMLElement, opts: PanguDomOptions = {}): number {
  if (!root || typeof document === "undefined" || typeof activeDoc().createTreeWalker !== "function") return 0;
  const vertical = opts.vertical !== false;
  const walker = activeDoc().createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (isPanguSkipped(parent.tagName, parent.className)) return NodeFilter.FILTER_REJECT;
      if (parent.closest(`[${PANGU_PROCESSED_ATTR}]`)) return NodeFilter.FILTER_REJECT;
      if (inProcessedSubtree(parent, root)) return NodeFilter.FILTER_REJECT;
      return (node.nodeValue ?? "").length > 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });

  const targets: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) targets.push(n as Text);

  let made = 0;
  for (const node of targets) {
    const value = node.nodeValue ?? "";
    const plan = planPanguSpacing(value, { vertical, parseWikilinks: false });
    if (plan.spans.length === 0) continue;
    const frag = createFragment();
    let pos = 0;
    for (const sp of plan.spans) {
      if (sp.start > pos) frag.appendChild(activeDoc().createTextNode(value.slice(pos, sp.start)));
      const span = createSpan();
      span.className = sp.classes.concat(sp.tcy ? ["li-tcy"] : []).join(" ");
      span.textContent = value.slice(sp.start, sp.end);
      frag.appendChild(span);
      pos = sp.end;
      made++;
    }
    if (pos < value.length) frag.appendChild(activeDoc().createTextNode(value.slice(pos)));
    node.parentNode?.replaceChild(frag, node);
  }
  return made;
}
