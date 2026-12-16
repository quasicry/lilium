// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 表格格內直排的 ArrowDown 跨格導航（v2.9.4-P1 重寫）
 * ========================================================
 *
 * ## 根因（真機鐵證閉環，obsidian97 輪）
 * Tab 進格時 cursor 落在格尾（直排 inline 軸正向端點）。首按 ArrowDown：
 * CM6 moveVertically 在 vertical-rl 單列格內找不到下一列（content ~28×17 單列），
 * DOM caret 崩到列底邊界（Range rect 高 0、y＝列底）而 CM state cursor 不動
 * → 用戶看到「首按不動」。第二按時 caret 已在列底端點，CM 內建放行，
 * Obsidian 表格插件跨格 handler 接管 → 跨格成功。
 * ArrowUp 無此問題（格尾 Up 是 inline 反向，原生正確），故本攔截器只接管 ArrowDown。
 *
 * ## 方案（v2.9.4-P1 定稿，取代已撤銷的 Selection.modify 版）
 * Selection.modify 會動 DOM selection 但不同步 CM6 state，加劇錯位（已撤銷）。
 * 同步重派合成 keydown 也失效（真機實測：orig 事件處理管線未落地，合成事件被忽略）。
 * 定稿：單列格＋ArrowDown 時**放行 orig**（CM 內建把 caret 推到列底端點），
 * setTimeout(~40ms) 後若焦點仍在原格 content 內（orig 未成功跨格），
 * 補派一個合成 keydown——此時 caret 已在列底端點，CM 放行，Obsidian 表格
 * 插件跨格 handler 接管（真機驗證內部 handler 不查 isTrusted；此為未記錄
 * 行為，若未來 Obsidian 收緊則退回「按兩次 Down」的現狀，無副作用）。
 * 淨效果＝一次 Down 完成跨格。真機驗證：30:9 →(D1)→ 31:8 三輪 3/3 穩定；
 * 連續 Down 乙→丑→寅→出表序列正常。
 *
 * ## gate（收緊）
 * 直排激活＋activeElement 在嵌套 .cm-content＋computed writing-mode 為
 * vertical-rl（LR 書向靜默放行）＋格為單列（content 寬 < 3em；直排列沿
 * 水平堆疊，多列格的 Down 由 CM 內建正常處理，不需接管）。
 */

import { installTableDragVertical } from "./editor-table-drag-vertical";

/** 單列判定閾值：content 寬小於 3em 視為單列（直排列沿水平堆疊）。 */
const SINGLE_COLUMN_EM = 3;

/** 判斷事件是否落在表格嵌套直排（vertical-rl）單列 CM 編輯器內。 */
function isSingleColumnVerticalCell(): HTMLElement | null {
  const active = document.activeElement;
  if (!active || !(active.instanceOf(HTMLElement))) return null;
  if (!document.body.classList.contains("li-editor-vertical-active")) return null;
  const content = active.closest(".cm-content");
  if (!content || !active.closest(".cm-table-widget")) return null;
  const wm = getComputedStyle(content).writingMode;
  if (wm !== "vertical-rl") return null; // LR 書向靜默放行
  const em = parseFloat(getComputedStyle(content).fontSize) || 16;
  const w = content.getBoundingClientRect().width;
  if (w >= SINGLE_COLUMN_EM * em) return null; // 多列格放行（CM 內建正常）
  return content as HTMLElement;
}

/** 安裝 DOM 捕獲層 keydown 攔截。回傳卸載函數。 */
export function installTableCellVerticalNav(host: HTMLElement): () => void {
  const disposeDrag = installTableDragVertical(host);
  const onKeyDown = (ev: KeyboardEvent): void => {
    try {
      if (ev.key !== "ArrowDown") return; // Up 原生正確，放行
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
      if ((ev as KeyboardEvent & { __liRedispatch?: boolean }).__liRedispatch) return;
      const content = isSingleColumnVerticalCell();
      if (!content) return;
      // 放行 orig（CM 內建把 caret 推到列底端點）；異步補派一次合成 Down，
      // 此時 CM 放行、Obsidian 表格插件跨格 handler 接管 → 一次 Down 跨格。
      // eslint-disable-next-line obsidianmd/prefer-instanceof -- 主窗 ev.target 恆主窗 Element（合成事件非彈窗轉發）
      const target = ev.target instanceof Element ? ev.target : content;
      window.setTimeout(() => {
        try {
          const active = document.activeElement;
          // 焦點已離開原格（orig 已跨格成功）→ 不補射，避免跳兩格。
          if (!(active && content.contains(active))) return;
          const e2 = new KeyboardEvent("keydown", {
            key: "ArrowDown",
            code: "ArrowDown",
            keyCode: 40,
            which: 40,
            bubbles: true,
            cancelable: true,
          });
          (e2 as KeyboardEvent & { __liRedispatch?: boolean }).__liRedispatch = true;
          target.dispatchEvent(e2);
        } catch {
          /* 靜默 */
        }
      }, 40);
    } catch {
      /* 靜默放行：寧可退回按兩次的現狀也不崩潰 */
    }
  };
  host.addEventListener("keydown", onKeyDown, true);
  return () => {
    host.removeEventListener("keydown", onKeyDown, true);
    disposeDrag();
  };
}
