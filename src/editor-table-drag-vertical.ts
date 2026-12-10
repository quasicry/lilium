// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 官方表格拖移把手在直排下的互動軸向修復（v2.9.45 / r37）
 * ========================================================
 *
 * ## 偵察結論（obsidian.asar app.js 3.8MB 反白，1.14.4）
 * 官方 createDragHandle 的 pointerdown handler 全為橫排假設：
 *   · 拖移軸取樣：`b = l ? e.x : e.y`——col 拖讀 clientX、row 拖讀 clientY；
 *   · rAF 迴圈只寫 `style.left/top`（物理軸）；
 *   · drop 區間：col 拖用 rows[0].cells 各格 `left/right`、row 拖用各 tr
 *     的 `top/bottom`。直排（writing-mode: vertical-*）下 md-row 退化為
 *     視覺垂直條，所有 tr 的 top/bottom 完全相同 → drop 區間塌縮成
 *     「永遠命中第 0 列」，且拖移方向與視覺軸正交。
 * 這些是閉包內運行時邏輯，**CSS 無法修復**（r37 styles.css 段僅修幾何錯位）。
 *
 * ## 方案：li 層捕獲攔截＋自繪拖移
 * 在捕獲層攔截把手 pointerdown（stopPropagation 阻官方 handler 啟動），
 * 自行實作直排語義拖移，drop 時呼叫官方控制器方法：
 *   · 控制器取得：`.cm-table-widget` 節點的 `cmTile.widget` expando
 *     （CDP 實測：widget.rows / alignments / moveRow / moveColumn 可達，
 *     官方 code 路徑 `moveColumn(r, f.index, 0)` / `moveRow(i, f.index, 0)`）。
 *   · 直排語義（用戶裁定）：md row ↔ 視覺垂直列（右→左堆疊，LR 反向）、
 *     md col ↔ 視覺水平行（上→下）。
 *   · row 拖：沿**水平**軸取樣 pointer x，drop 區間＝各 md-row 視覺條的
 *     [left,right]（由該列所有 cell rect 聯集）。
 *   · col 拖：沿**垂直**軸取樣 pointer y，drop 區間＝各 md-col 視覺帶
 *     [top,bottom]（由該 col 所有 cell rect 聯集）。
 *   · drop：target≠source 時 `moveRow(i, t, 0)` / `moveColumn(i, t, 0)`。
 *   · Escape 取消；pointercancel/blur 清理；拖移中在 tableEl 上自繪
 *     `li-table-drag-target` 指示條（官方 .table-drag-target 樣式基於
 *     橫排 inset 邏輯，直排下不適用）。
 *
 * ## gate（全部成立才接管，否則放行官方）
 * body.li-editor-vertical-active ＋ pointerdown target 為
 * .table-row-drag-handle / .table-col-drag-handle ＋ 所在 .cm-table-widget
 * 的 content computed writing-mode 含 vertical ＋ `cmTile.widget` 可達且
 * moveRow/moveColumn 為函式（版本守衛：官方結構變了就整段靜默放行，
 * 退化為現狀錯位而非崩潰）。
 */

/** 探測官方表格控制器（cmTile.widget），不可達則回 null。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-redundant-type-constituents -- CM6 內部 API 動態探針（型別化另行立項）——審計批次四。
function probeTableController(widget: HTMLElement): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
    const tile = (widget as any).cmTile;
    const ctrl = tile && tile.widget;
    if (
      ctrl &&
      typeof ctrl.moveRow === "function" &&
      typeof ctrl.moveColumn === "function" &&
      Array.isArray(ctrl.rows) &&
      ctrl.tableEl instanceof HTMLElement
    ) {
      return ctrl;
    }
  } catch {
    /* 版本守衛：結構不符靜默放行 */
  }
  return null;
}

/** 是否直排（computed writing-mode 含 vertical）。 */
function isVertical(el: Element | null): boolean {
  if (!el) return false;
  return (getComputedStyle(el).writingMode || "").includes("vertical");
}

/** LR 書向（.li-vert-lr 由插件寫入；沙箱無則預設 RL）。 */
function _isLr(): boolean {
  return document.body.classList.contains("li-vert-lr");
}

interface Band {
  index: number;
  min: number;
  max: number;
}

/**
 * 取 md-row（kind="row"，視覺垂直條，沿 x 分帶）或 md-col
 * （kind="col"，視覺水平帶，沿 y 分帶）的視覺區間。
 * 區間由「該 md 列/欄所有 cell rect」聯集而得；cell 取自
 * ctrl.rows[i][j].el（官方 rows 為雙重索引，CDP 實測 rows[0].cells 亦同源）。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
function buildBands(ctrl: any, kind: "row" | "col"): Band[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
  const rows: any[] = ctrl.rows;
  const nRows = rows.length;
  const nCols = rows[0].cells
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
    ? (rows[0].cells as any[]).length
    : typeof rows[0].length === "number"
      ? (rows[0].length as number)
      : 0;
  const bands: Band[] = [];
  const outer = kind === "row" ? nRows : nCols;
  for (let k = 0; k < outer; k++) {
    let min = Infinity;
    let max = -Infinity;
    const inner = kind === "row" ? nCols : nRows;
    for (let j = 0; j < inner; j++) {
      const cell = kind === "row" ? rows[k][j] : rows[j][k];
      const el = cell && cell.el;
      if (!(el instanceof HTMLElement)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const lo = kind === "row" ? r.left : r.top;
      const hi = kind === "row" ? r.right : r.bottom;
      if (lo < min) min = lo;
      if (hi > max) max = hi;
    }
    if (min <= max) bands.push({ index: k, min, max });
  }
  return bands;
}

/** 安裝 DOM 捕獲層 pointerdown 攔截。回傳卸載函數。 */
export function installTableDragVertical(host: HTMLElement): () => void {
  const onPointerDown = (ev: PointerEvent): void => {
    try {
      if (!ev.isPrimary || ev.button !== 0) return;
      if (!document.body.classList.contains("li-editor-vertical-active")) return;
      const target = ev.target instanceof Element ? ev.target : null;
      const handle = target?.closest(
        ".table-row-drag-handle, .table-col-drag-handle",
      ) as HTMLElement | null;
      if (!handle) return;
      const kind: "row" | "col" = handle.classList.contains("table-row-drag-handle")
        ? "row"
        : "col";
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- 斷言為 CM6 動態型別窄化防護（批次一實錘 auto 刪除破壞型別），保留——審計批次四。
      const widget = handle.closest(".cm-table-widget") as HTMLElement | null;
      if (!widget || !isVertical(widget)) return;
      const ctrl = probeTableController(widget);
      if (!ctrl) return;
      const bands = buildBands(ctrl, kind);
      if (bands.length < 1) return;
      // 源帶：把手所在 cell 的 md 索引。把手掛在 cell el 內。
      const cellEl = handle.parentElement;
      let srcIndex = -1;
      if (cellEl) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
        const rows: any[] = ctrl.rows;
        for (let i = 0; i < rows.length && srcIndex < 0; i++) {
          // 官方 rows[i] 為自訂 row 物件（cellCollection，非真 Array）：
          // 優先取 .cells，退化取 rows[i] 本身的 length 索引。
          const cells = rows[i].cells || rows[i];
          const n = cells && typeof cells.length === "number"
            ? cells.length
            : 0;
          for (let j = 0; j < n; j++) {
            const c = cells[j];
            if (c && c.el === cellEl) {
              srcIndex = kind === "row" ? i : j;
              break;
            }
          }
        }
      }
      if (srcIndex < 0) return;

      ev.preventDefault();
      ev.stopImmediatePropagation(); // 阻官方 pointerdown handler 啟動

      const tableEl = ctrl.tableEl as HTMLElement;
      const startCoord = kind === "row" ? ev.clientX : ev.clientY;
      const src = bands.find((b) => b.index === srcIndex);
      const span = src ? Math.max(1, src.max - src.min) : 20;

      // 自繪指示條（absolute，掛在 tableEl 的 offsetParent 內、以 tableEl 為基準）
      const hostRect = tableEl.getBoundingClientRect();
      const indicator = createDiv();
      indicator.className = "li-table-drag-target";
      const style = indicator.style;
      style.position = "absolute";
      style.zIndex = "3";
      style.background = "var(--interactive-accent, #7c6cf0)";
      style.opacity = "0.35";
      style.pointerEvents = "none";
      if (kind === "row") {
        style.top = `${hostRect.top - (indicator.offsetParent?.getBoundingClientRect().top ?? 0)}px`;
        style.height = `${hostRect.height}px`;
        style.width = `${span}px`;
      } else {
        style.left = `${hostRect.left - (indicator.offsetParent?.getBoundingClientRect().left ?? 0)}px`;
        style.width = `${hostRect.width}px`;
        style.height = `${span}px`;
      }
      const offsetParent = tableEl.offsetParent || document.body;
      offsetParent.appendChild(indicator);

      const place = (clientCoord: number): void => {
        const base = indicator.offsetParent?.getBoundingClientRect();
        if (!base) return;
        const center = clientCoord - span / 2;
        if (kind === "row") {
          style.left = `${center - base.left}px`;
        } else {
          style.top = `${center - base.top}px`;
        }
        // 命中帶高亮
        const hit = bands.find((b) => clientCoord >= b.min && clientCoord <= b.max);
        if (hit && hit.index !== srcIndex) {
          style.opacity = "0.55";
        } else {
          style.opacity = "0.2";
        }
      };
      place(startCoord);

      let lastCoord = startCoord;
      const onMove = (m: PointerEvent): void => {
        if (m.pointerId !== ev.pointerId) return;
        lastCoord = kind === "row" ? m.clientX : m.clientY;
        place(lastCoord);
      };
      const cleanup = (): void => {
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onUp, true);
        window.removeEventListener("keydown", onKey, true);
        indicator.remove();
      };
      const onKey = (k: KeyboardEvent): void => {
        if (k.key === "Escape") cleanup();
      };
      const onUp = (u: PointerEvent): void => {
        const coord =
          u.type === "pointerup"
            ? kind === "row"
              ? u.clientX
              : u.clientY
            : lastCoord;
        cleanup();
        if (u.type !== "pointerup") return;
        // 帶中心距最近者為落點（容忍區間間隙）
        let best: Band | null = null;
        let bestDist = Infinity;
        for (const b of bands) {
          const c = (b.min + b.max) / 2;
          const d = Math.abs(coord - c);
          if (d < bestDist) {
            bestDist = d;
            best = b;
          }
        }
        if (!best || best.index === srcIndex) return;
        try {
          if (kind === "row") ctrl.moveRow(srcIndex, best.index, 0);
          else ctrl.moveColumn(srcIndex, best.index, 0);
        } catch {
          /* 官方 API 變動：靜默退化 */
        }
      };
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onUp, true);
      window.addEventListener("keydown", onKey, true);
    } catch {
      /* 靜默放行：寧可退回官方錯位行為也不崩潰 */
    }
  };
  host.addEventListener("pointerdown", onPointerDown, true);
  return () => host.removeEventListener("pointerdown", onPointerDown, true);
}
