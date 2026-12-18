// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 直排編輯器滑鼠選取接管
 *
 * 問題：CodeMirror 6 的 `posAtCoords` 內部按「水平書寫」的幾何假設換算座標
 * （行高、rect 邊界、塊流方向）。`cm-scroller` 套上 `writing-mode: vertical-rl`
 * 後，這些假設全部失效——滑鼠點擊/拖選時光標跳到不相鄰的位置，或完全無法
 * 選中預期文字。
 *
 * 方案：直排激活時，在 `mousedown` 階段攔截（`EditorView.domEventHandlers`
 * 的用戶 handler 先於 CM 內建執行，返回 true 即阻止內建處理）：
 *   1. 用瀏覽器 caret API（`caretRangeFromPoint` / `caretPositionFromPoint`）
 *      取得點擊處的 DOM text node + offset——瀏覽器按排版樹計算，直排下天然正確；
 *   2. `view.posAtDOM(node, offset)` 做 DOM→文檔座標的精確映射（純樹遍歷，
 *      不涉及幾何假設）；
 *   3. `view.dispatch({ selection })` 設置/擴展選區；選區高亮由瀏覽器原生
 *      DOM selection 渲染，直排下顯示正確。
 *
 * 防護原則：
 *  - 任何一步失敗（API 缺失 / 點擊落在 contentDOM 外 / posAtDOM 拋異常）
 *    → 返回 false 交回 CM 內建行為，寧可「與舊版一樣」也不崩潰；
 *  - 雙擊 / 三擊（detail > 1）不接管，保留 CM 的選詞 / 選行邏輯；
 *  - 橫排模式（含 RTL 橫排）與直排關閉時完全不接管，原生行為零改動；
 *  - 拖選跟蹤掛在 document（capture），滑鼠拖出視圖邊界仍能更新與釋放。
 */

import { EditorView } from "@codemirror/view";

// 彈出窗安全（obsidianmd/prefer-active-doc）：活躍窗口文檔；headless/Node 回退全域 document。
const activeDoc = (): Document => (typeof activeDocument !== "undefined" ? activeDocument : document);
import { Prec, Annotation } from "@codemirror/state";
import type { Extension } from "@codemirror/state";

/**
 * v3.1.9（既定裁定「直排編輯模式點擊段落滾動跳位」）：點擊選區註記。
 * vertical-select 派發的 selection transaction 帶上此註記，讓
 * editor-caret-scroll 的游標跟隨滾動跳過——點擊的位置本來就在使用者眼前的
 * 視口內，再套用打字用的「游標捲回可視區」（margin 24px＋lead 1 列）會把
 * 視口推走，點中的段落反而跑出畫面＝「點擊後滾動跳到其它位置」。
 */
export const liClickSelection = Annotation.define<boolean>();

/** 拖選會話狀態（模組級單例：同一時刻只有一個拖選） */
interface DragSession {
  view: EditorView;
}

/**
 * v3.1.9：hit-test 命中驗證。
 * 命中的 node／offset 處的字符矩形是否貼近點擊點（容差＝2 列，直排列距 ~23px×2）。
 * Chromium 直排 caretRangeFromPoint 對行內空白區回「行尾兜底位置」，與點擊處
 * 相距可達數百 px —— 此情況下返回 false，呼叫端改走行級自解析。
 */
function hitNearby(node: Node, offset: number, x: number, y: number): boolean {
  try {
    const range = activeDoc().createRange();
    const len = node.nodeType === 3 ? (node as Text).length : 0;
    range.setStart(node, Math.min(offset, len));
    range.setEnd(node, Math.min(offset, len));
    let r = range.getBoundingClientRect();
    // 崩塌 Range 回零矩形時退回字符矩形 [offset-1, offset]
    if ((!r || (r.width === 0 && r.height === 0)) && len > 0 && offset > 0) {
      range.setStart(node, offset - 1);
      range.setEnd(node, offset);
      r = range.getBoundingClientRect();
    }
    if (!r || (r.width === 0 && r.height === 0)) return true; // 量不到——不判偽，走原路徑
    const tol = 46; // ≈2 列
    return Math.abs(y - Math.max(r.top, Math.min(y, r.bottom))) < tol &&
           Math.abs(x - Math.max(r.left, Math.min(x, r.right))) < tol;
  } catch {
    return true;
  }
}

/**
 * v3.1.9：行級字符自解析。
 * 遍歷行元素內所有文字節點，對每個字符邊界建 Range 量視口矩形，
 * 找與點擊點視覺距離（塊軸為主）最近的邊界 → posAtDOM。
 * 用於 caretRangeFromPoint 兜底命中（行內空白區）時的精準定位。
 */
function resolveInLine(view: EditorView, lineEl: Element, x: number, y: number): number | null {
  try {
    const walker = activeDoc().createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
    // v0.3.242（審計低修）：舊版對行內每個字符建 Range＋posAtDOM（O(字符數)，
    // 直排長段一行可達數千字元＝單次 mousedown 數十至數百 ms 長任務）。改兩級：
    // ①先對字符 Range 矩形做二分（行盒沿 y 排序單調——先粗定位到 ±64 字符窗），
    // ②窗內才逐字符精掃＋posAtDOM。語義不變（仍取視覺距離最近邊界），成本
    // O(log n) rect ＋ O(窗) posAtDOM。
    const charRect = (tn: Text, i: number): DOMRect | null => {
      try {
        const range = activeDoc().createRange();
        range.setStart(tn, i);
        range.setEnd(tn, Math.min(i + 1, tn.data.length));
        const r = range.getBoundingClientRect();
        return r.width === 0 && r.height === 0 ? null : r;
      } catch { return null; }
    };
    // 收集（text, index) 平面序列供二分
    const seq: Array<{ tn: Text; i: number }> = [];
    let tn0 = walker.nextNode() as Text | null;
    while (tn0) {
      for (let i = 0; i <= tn0.data.length; i++) seq.push({ tn: tn0, i });
      tn0 = walker.nextNode() as Text | null;
    }
    if (!seq.length) return null;
    // 二分：矩形中心 y 單調（直排行盒自上而下）。找第一個 r.bottom >= y 的邊界。
    let lo = 0, hi = seq.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const r = charRect(seq[mid].tn, seq[mid].i);
      if (!r) { lo = mid + 1; continue; }
      if (r.bottom < y) lo = mid + 1; else hi = mid;
    }
    const WIN = 64;
    const from = Math.max(0, lo - WIN);
    const to = Math.min(seq.length, lo + WIN + 1);
    let best: { pos: number; dist: number } | null = null;
    for (let k = from; k < to; k++) {
      const { tn, i } = seq[k];
      const r = charRect(tn, i);
      if (!r) continue;
      const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const dist = dy * 1000 + dx;
      let pos: number;
      try {
        pos = view.posAtDOM(tn, i);
      } catch {
        continue;
      }
      if (!Number.isFinite(pos)) continue;
      if (!best || dist < best.dist) best = { pos, dist };
    }
    if (!best) return null;
    return Math.max(0, Math.min(view.state.doc.length, best.pos));
  } catch {
    return null;
  }
}

/**
 * 構建直排選取接管擴展。
 * @param isVertical 動態判斷當前是否處於「直排接管」狀態
 *   （settings.mode === "vertical" 且當前文種非 horizontal-tb）。每次 mousedown
 *   時調用，切換橫直排無需重建擴展。
 */
export function buildVerticalSelectExtension(isVertical: () => boolean): Extension[] {
  let drag: DragSession | null = null;
  /** v3.1.9：移動端 tap 會話（touchstart→touchend 之間有效） */
  let touchSession: { x: number; y: number; start: number; target: HTMLElement | null } | null = null;

  /** 命中點 → 本視圖文檔座標；失敗返回 null（交回內建） */
  const posAtMouse = (view: EditorView, event: MouseEvent): number | null => {
    let node: Node | null = null;
    let offset = 0;
    const doc = activeDoc() as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    // Chromium / Electron（Obsidian 桌面與移動端 WebView 均為 Chromium 系）
    if (typeof doc.caretRangeFromPoint === "function") {
      const r = doc.caretRangeFromPoint(event.clientX, event.clientY);
      if (r) {
        node = r.startContainer;
        offset = r.startOffset;
      }
    } else if (typeof doc.caretPositionFromPoint === "function") {
      // 標準 API（Firefox / 未來 Chromium）
      const p = doc.caretPositionFromPoint(event.clientX, event.clientY);
      if (p) {
        node = p.offsetNode;
        offset = p.offset;
      }
    }
    if (!node) return null;
    // 點擊必須落在本視圖正文內（cm-content），gutter / 其他區域不管
    if (!view.contentDOM.contains(node)) return null;
    // v3.1.9：hit-test 驗證——Chromium caretRangeFromPoint 在直排下的行為：
    // 點擊落在行內「字符之外的空白」（直排行盒比文本長，行尾下方大片空白屬於
    // 同一行元素）時，回傳的是「行尾附近字符」的兜底位置，視覺上與點擊處相距
    // 數百 px——使用者點到哪一段就跳到別處＝「點擊跳位／無法插入光標」。
    // 驗證：命中的 node 矩形距點擊點超過一列（行）距離時，視為兜底命中，
    // 改走行級自解析（在該行所有文字節點中找視覺距離最近的字符邊界）。
    try {
      const near = hitNearby(node, offset, event.clientX, event.clientY);
      if (!near) {
        const lineEl2 = (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest(".cm-line");
        if (lineEl2) {
          const resolved = resolveInLine(view, lineEl2, event.clientX, event.clientY);
          if (resolved !== null) return resolved;
        }
        // 行級解析也失敗——維持原命中（寧可與舊版一致）
      }
    } catch {
      /* 驗證失敗走原路徑 */
    }
    try {
      const pos = view.posAtDOM(node, offset);
      return Math.max(0, Math.min(view.state.doc.length, pos));
    } catch {
      return null;
    }
  };

  /**
   * v3.1.9：雙擊點 → 詞邊界選區。
   * caretRangeFromPoint 定位文字節點；在該節點內向兩側擴展：
   * 拉丁字母/數字/底線連續段為一詞；其餘（CJK 等）每字元一詞。
   * 任何一步失敗返回 null（交回內建，與接管防護原則一致）。
   */
  const wordRangeAt = (view: EditorView, event: MouseEvent): { anchor: number; head: number } | null => {
    const doc2 = activeDoc() as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    let node: Node | null = null;
    let offset = 0;
    if (typeof doc2.caretRangeFromPoint === "function") {
      const r = doc2.caretRangeFromPoint(event.clientX, event.clientY);
      if (r) { node = r.startContainer; offset = r.startOffset; }
    } else if (typeof doc2.caretPositionFromPoint === "function") {
      const p = doc2.caretPositionFromPoint(event.clientX, event.clientY);
      if (p) { node = p.offsetNode; offset = p.offset; }
    }
    if (!node || node.nodeType !== 3) return null; // 非文字節點（如標記裝飾）交回內建
    if (!view.contentDOM.contains(node)) return null;
    const text = node.textContent ?? "";
    if (!text.length) return null;
    const isWord = (ch: string): boolean => /[\w]/.test(ch);
    const idx = Math.min(offset, text.length - 1);
    if (idx < 0) return null;
    const chAt = text[idx] ?? "";
    let lo = idx;
    let hi = idx + 1;
    if (chAt && isWord(chAt)) {
      while (lo > 0 && isWord(text[lo - 1] ?? "")) lo--;
      while (hi < text.length && isWord(text[hi] ?? "")) hi++;
    }
    // else：CJK／標點＝單字元一詞，lo/hi 保持 idx/idx+1
    try {
      const anchor = view.posAtDOM(node, lo);
      const head = view.posAtDOM(node, hi);
      return { anchor: Math.max(0, Math.min(view.state.doc.length, anchor)), head: Math.max(0, Math.min(view.state.doc.length, head)) };
    } catch {
      return null;
    }
  };

  /** 拖動中：head 跟隨滑鼠，anchor 保持拖選起點 */
  const extendTo = (view: EditorView, event: MouseEvent): void => {
    const head = posAtMouse(view, event);
    if (head === null) return;
    view.dispatch({
      selection: { anchor: view.state.selection.main.anchor, head },
      scrollIntoView: false,
      annotations: liClickSelection.of(true),
    });
  };

  const endDrag = (cleanup: () => void): void => {
    drag = null;
    cleanup();
  };

  return [
    // Prec.highest 是必需的，不是保險：CM6 的 DOM handler 按擴展優先級排序執行
    // （runHandlers 遇到返回 true 的 handler 即 break），核心的 mouseSelection
    // （@codemirror/view 的 handlers.mousedown）註冊在前，若本擴展不提到最前，
    // 事件會被核心的直排失效邏輯吃掉，接管根本不會執行。
    Prec.highest(
    EditorView.domEventHandlers({
      // v3.1.9：移動端觸控接管——真機 tap 的原生 caret placement 在直排下把光標
      // 放到段落第一列（WebView 原生定位按水平書寫幾何假設計算，直排全錯），
      // 且不經過 mousedown handler 的接管路徑（實測 touch tap 後無任何 dispatch）。
      // 解法：單指快速 tap（移動 <10px、按壓 <500ms）在 touchend 攔下，
      // preventDefault 阻止原生 placement 與合成 mouse 事件，改由 posAtMouse
      // 解析並 dispatch 選區。長按選詞／捲動手勢不在此列。
      touchstart(event, view) {
        if (!isVertical()) return false;
        if (event.touches.length !== 1) return false;
        const t = event.touches[0];
        const target = event.target as HTMLElement | null;
        if (!target || !target.closest || !view.contentDOM.contains(target)) return false;
        touchSession = { x: t.clientX, y: t.clientY, start: Date.now(), target };
        return false; // 不阻止——讓後續 touchmove/touchend 正常流動
      },
      touchmove(event) {
        if (!touchSession) return false;
        const t = event.touches[0];
        if (t && Math.hypot(t.clientX - touchSession.x, t.clientY - touchSession.y) > 10) {
          touchSession = null; // 捲動／拖曳手勢，放棄接管
        }
        return false;
      },
      touchend(event, view) {
        if (!isVertical() || !touchSession) return false;
        const session = touchSession;
        touchSession = null;
        if (event.changedTouches.length !== 1) return false;
        if (Date.now() - session.start > 500) return false; // 長按——交回內建
        const x = session.x;
        const y = session.y;
        const target = session.target;
        if (!target || !view.contentDOM.contains(target)) return false;
        const fake = { clientX: x, clientY: y, target, button: 0, detail: 1, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false } as unknown as MouseEvent;
        const pos = posAtMouse(view, fake);
        if (pos === null) {
          // v3.1.9（r155）：同 mousedown——定位失敗不交回內建（直排下內建
          // posAtCoords 會跳到文檔前部並滾回開頭）。preventDefault 擋掉
          // 後續合成 mouse 事件，本 tap 無操作。
          event.preventDefault();
          return true;
        }
        event.preventDefault();
        view.focus();
        view.dispatch({
          selection: { anchor: pos, head: pos },
          scrollIntoView: false,
          annotations: liClickSelection.of(true),
        });
        return true;
      },
      mousedown(event, view) {
        if (!isVertical()) return false;
        // 僅主鍵；帶修飾鍵的點擊交回內建
        if (event.button !== 0) return false;
        if (event.ctrlKey || event.metaKey || event.altKey) return false;
        const target = event.target as HTMLElement | null;
        if (!target || !target.closest || !view.contentDOM.contains(target)) return false;

        // v3.1.9（既定裁定「直排編輯模式點擊段落跳到其它位置」）：接管雙擊選詞。
        // 舊防護「detail > 1 交回內建」失效——CM 內建選詞走 posAtCoords，直排下
        // 幾何假設崩壞，雙擊實測選中視口外 line0 的詞並把捲動歸零（跳回文檔開頭）。
        // 自實現選詞：caret API 定位 → 文字節點內按詞邊界擴展
        // （拉丁/數字連續段為一詞；CJK 每字一詞）→ dispatch 選區。
        // 三擊（detail > 2，選行）仍交回內建（原樣保留，未實錘受害）。
        if (event.detail === 2) {
          const hit = wordRangeAt(view, event);
          if (!hit) return false; // 量測失敗交回內建，寧可與舊版一致
          event.preventDefault();
          view.focus();
          view.dispatch({ selection: { anchor: hit.anchor, head: hit.head }, scrollIntoView: false, annotations: liClickSelection.of(true) });
          return true;
        }
        if (event.detail > 2) return false;

        const pos = posAtMouse(view, event);
        if (pos === null) {
          // v3.1.9（r155）：posAtMouse 失敗時絕不交回 CM 內建。實錘：直排下內建
          // posAtCoords 幾何錯亂，點 contentDOM 空白區（行盒未覆蓋處）會定位到
          // 文檔前部（line 11）並把 scrollLeft 從 -40000 拉回 -113＝「點擊後面
          // 內容自動滾回前面」。寧可無操作，也不允許內建在直排下定位捲動。
          event.preventDefault();
          return true;
        }

        // Shift+點擊：以現有選區錨點爲起點擴展（直排下內建的 shift 擴展同樣錯亂）
        const anchor = event.shiftKey ? view.state.selection.main.anchor : pos;

        event.preventDefault();
        // preventDefault 會阻止 mousedown 默認聚焦，主動補上
        view.focus();
        view.dispatch({
          selection: { anchor, head: pos },
          scrollIntoView: false,
          annotations: liClickSelection.of(true),
        });

        // 非 shift 的普通點擊 → 進入拖選會話
        if (!event.shiftKey) {
          drag = { view };
          const onMove = (ev: MouseEvent): void => {
            if (drag && drag.view === view) extendTo(view, ev);
          };
          const onUp = (): void => {
            endDrag(() => {
              activeDocument.removeEventListener("mousemove", onMove, true);
              activeDocument.removeEventListener("mouseup", onUp, true);
            });
          };
          activeDocument.addEventListener("mousemove", onMove, true);
          activeDocument.addEventListener("mouseup", onUp, true);
        }
        // 返回 true：阻止 CM 內建 mouseSelection 在直排座標系下的錯誤處理
        return true;
      },
    }),
    ),
  ];
}
