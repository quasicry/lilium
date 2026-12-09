
// activeDocument（obsidian 官方 API；彈出窗安全）。本檔被無 obsidian alias 的 esbuild
// 測試 bundle 載入，不可靜態 import obsidian——以 typeof 守衛回退全域 document（headless/Node 下 activeDocument 未定義）。
const activeDoc = (): Document => (typeof activeDocument !== "undefined" ? activeDocument : document);
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 原生編輯器的捏合縮放（v2.8.37）——**縮的是字級，不是畫面**
 *
 * ## 為什麼不做「畫面縮放」
 * 1. Obsidian 的 WebView 通常鎖 `user-scalable=no`，插件拿不到 viewport 縮放權；
 * 2. 就算硬用 CSS `zoom` / `transform: scale`，CodeMirror 6 的 `posAtCoords`、
 *    viewport 裁剪、行高量測全部建立在「未縮放」的幾何假設上，一縮就錯位
 *    （同一個假設讓直排選取失效，見 `src/vertical-select.ts`）。
 *
 * 所以改縮 `--li-fs`（字級）：觸發的是**真正的重排**，CM6 幾何全程正確，
 * 直排的每列字數／列數會跟著重算，`requestMeasure()` 也能正確補度量。
 * 代價是它是「字變大」不是「畫面放大」——這是刻意的取捨，不是妥協。
 *
 * 附帶好處：`--li-ls-fix`（字體步進校正）與 `--li-chars`（每列字數）都以
 * `em` 為單位，字級一變兩者自動等比縮放，**不需要重跑字體適配**。
 *
 * ## 三端與等價入口（鐵律二第 3 條）
 * 手勢只是其中一個入口；另有 `zoom-in` / `zoom-out` / `zoom-reset` 三條
 * **無條件可達**的命令（命令面板、可指派快捷鍵），桌面上不需要捏合也能用。
 */

/** 縮放下限（0.5×）——再小就失去可讀性 */
export const ZOOM_MIN = 0.5;
/** 縮放上限（3×）——配合字級上限，避免單字占滿整列 */
export const ZOOM_MAX = 3;
/** 命令一步的倍率 */
export const ZOOM_STEP = 1.1;
/** 預設（＝不改字級） */
export const ZOOM_DEFAULT = 1;

/** 夾限並去掉浮點雜訊（1.1000000000000003 這種值不該寫進 CSS） */
export function clampZoom(z: number): number {
  const v = typeof z === "number" && Number.isFinite(z) ? z : ZOOM_DEFAULT;
  return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v)) * 1000) / 1000;
}

/** 命令用：按一步倍率放大（dir > 0）或縮小（dir < 0） */
export function stepZoom(current: number, dir: number): number {
  const base = typeof current === "number" && Number.isFinite(current) ? current : ZOOM_DEFAULT;
  return clampZoom(dir > 0 ? base * ZOOM_STEP : base / ZOOM_STEP);
}

/**
 * 捏合用：由兩指起始距離與當前距離換算縮放值。
 * 傳入 `startZoom` 而非當前值 —— 捏合是**連續手勢**，必須以手勢起點為基準，
 * 否則每帧累乘會讓縮放失控（指頭微動就跳一大格）。
 */
export function pinchZoom(startDistance: number, distance: number, startZoom: number): number {
  if (!Number.isFinite(startDistance) || !Number.isFinite(distance)) return ZOOM_DEFAULT;
  if (startDistance <= 0) return clampZoom(startZoom);
  const base = Number.isFinite(startZoom) ? startZoom : ZOOM_DEFAULT;
  return clampZoom((base * distance) / startDistance);
}

/** 兩指距離（只取 clientX/clientY，不依賴 Touch 型別 —— Node 單測也能餵） */
export function touchDistance(
  a: { clientX: number; clientY: number },
  b: { clientX: number; clientY: number },
): number {
  if (!a || !b) return 0;
  const dx = a.clientX - b.clientX;
  const dy = a.clientY - b.clientY;
  const d = Math.sqrt(dx * dx + dy * dy);
  return Number.isFinite(d) ? d : 0;
}

export interface PinchZoomOptions {
  /** 是否接管（例如只在原生直排編輯器生效） */
  enabled: () => boolean;
  /** 目前縮放值 */
  getZoom: () => number;
  /** 寫入縮放值（由呼叫端負責寫 CSS 變數與重度量） */
  setZoom: (z: number) => void;
  /** 命中判定：事件目標是否在原生編輯器內 */
  within: (target: EventTarget | null) => boolean;
}

/**
 * 安裝捏合縮放手勢。
 *
 * 掛在 `document`（capture）而不是某個固定元素：筆記切換會換掉 DOM 節點，
 * 掛死了就得一直重綁。命中與否由 `within` 每次事件現判（與既有的滾輪攔截
 * `handleNativeEditorWheel` 同一手法）。
 *
 * 兩指落下時即 `preventDefault()`：不這麼做，瀏覽器會先把這個手勢認成
 * 捲動（`touch-action: pan-x`）而讓後續 `touchmove` 變成不可取消，捏合就失效。
 *
 * @returns disposer
 */
export function installPinchZoom(opts: PinchZoomOptions): () => void {
  if (typeof document === "undefined") return () => {};
  let active = false;
  let startDistance = 0;
  let startZoom = ZOOM_DEFAULT;

  // 只讀 clientX/clientY —— touchDistance 的簽名刻意用最簡結構，Node 單測也能餵
  const dist = (touches: TouchList): number => {
    if (!touches || touches.length < 2) return 0;
    const a = touches[0];
    const b = touches[1];
    return a && b ? touchDistance(a, b) : 0;
  };

  const onStart = (evt: TouchEvent): void => {
    if (!opts.enabled()) return;
    if (!opts.within(evt.target)) return;
    if (!evt.touches || evt.touches.length < 2) return;
    const d = dist(evt.touches);
    if (d <= 0) return;
    active = true;
    startDistance = d;
    startZoom = opts.getZoom();
    if (evt.cancelable) evt.preventDefault();
  };

  // v2.9.197（r136）：touchmove → rAF 合併。touchmove 以輸入頻率（可達 60–120Hz）
  // 連發，而 setZoom 每次都觸發整篇重排＋量測——事件流直接灌寫入路徑會讓手勢卡頓。
  // 合併語義：同幀多次 move 只保留**最新**換算值、在下一動畫幀寫入一次；
  // 手勢結束（onEnd）時若有未寫入的 pending 就補發一次，急停尾部不丟幀。
  let pendingZoom: number | null = null;
  let rafId = 0;
  const flushPending = (): void => {
    rafId = 0;
    const z = pendingZoom;
    pendingZoom = null;
    if (z !== null) opts.setZoom(z);
  };
  const onMove = (evt: TouchEvent): void => {
    if (!active) return;
    if (!evt.touches || evt.touches.length < 2) {
      active = false;
      return;
    }
    const d = dist(evt.touches);
    if (d <= 0 || startDistance <= 0) return;
    const next = pinchZoom(startDistance, d, startZoom);
    // 變化小於 0.5% 不寫 —— 手指微動不該觸發整篇重排
    if (Math.abs(next - opts.getZoom()) < 0.005 && pendingZoom === null) return;
    pendingZoom = next;
    if (!rafId && typeof window.requestAnimationFrame === "function") {
      rafId = window.requestAnimationFrame(flushPending);
    } else if (!rafId) {
      // 無 rAF 環境（Node 單測）退回同步寫入，語義與舊版一致
      flushPending();
    }
    if (evt.cancelable) evt.preventDefault();
  };

  const onEnd = (evt: TouchEvent): void => {
    if (evt.touches && evt.touches.length < 2) {
      active = false;
      startDistance = 0;
      // 手勢急停：補發尚未寫入的最新縮放值（連同已排隊的 rAF 一併取消——
      // 手勢結束就該定格，不再等下一幀）
      if (pendingZoom !== null) {
        if (rafId && typeof window.cancelAnimationFrame === "function") window.cancelAnimationFrame(rafId);
        rafId = 0;
        flushPending();
      }
    }
  };

  activeDoc().addEventListener("touchstart", onStart, { passive: false, capture: true });
  activeDoc().addEventListener("touchmove", onMove, { passive: false, capture: true });
  activeDoc().addEventListener("touchend", onEnd, { passive: true, capture: true });
  activeDoc().addEventListener("touchcancel", onEnd, { passive: true, capture: true });

  return () => {
    if (rafId && typeof window.cancelAnimationFrame === "function") window.cancelAnimationFrame(rafId);
    rafId = 0;
    pendingZoom = null;
    activeDoc().removeEventListener("touchstart", onStart, { capture: true });
    activeDoc().removeEventListener("touchmove", onMove, { capture: true });
    activeDoc().removeEventListener("touchend", onEnd, { capture: true });
    activeDoc().removeEventListener("touchcancel", onEnd, { capture: true });
    active = false;
  };
}
