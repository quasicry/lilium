// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 直排編輯態滾動守衛（editor-scroll-guard）。
 *
 * ## 症狀（真機回報，v0.3.221）
 * 直排編輯態兩場景 scrollDOM.scrollLeft 被外部代碼一幀歸零（跳文檔開頭）：
 * ① rl 滑到盡頭喚出左面板——面板喚出→官方 workspace 焦點/佈局調整；
 * ② 點擊段落進入編輯——移動端鍵盤彈出→官方 caret/pan 佈局調整。
 * 共通簽名：CM6 直排下視口量測塌縮（editor-vertical-viewport.ts 契約）——
 * 官方任何 scrollIntoView/pan 量測在 vertical-rl 下失去物理座標意義，
 * 把 scroll 寫到「行 0」位置＝scrollLeft 歸 0。桌面 CDP 無鍵盤/無面板動畫
 * 全不復現——純移動端佈局鏈症狀。
 *
 * ## 修法（事件視窗守衛）
 * 直排編輯態（body.li-editor-vertical-active）對活動 scroller 掛 scroll 監聽：
 * 平時記錄 lastStable（|sl|>閾值的最近值）；「外部事件視窗」內
 * （active-leaf-change／visualViewport resize 後 GUARD_WINDOW_MS）若 sl 一幀
 * 從遠離原點跳到近原點（|Δ|>JUMP_PX 且 |sl|<NEAR_ZERO_PX）→ 恢復 lastStable。
 * 視窗外的正常滾動（含用戶慣性甩回開頭）零干預；無事件視窗＝純記錄零成本。
 * 不可誤傷面：恢復只在視窗內且位置接近原點才觸發——用戶主動操作發生在
 * 視窗內的機率低（點擊/喚面板後立刻甩滾），且甩動中間值會先刷新 lastStable。
 */

/** 守衛視窗：外部佈局事件後的保護時長（ms） */
export const GUARD_WINDOW_MS = 600;
/** 近原點閾值：|sl| 低於此視為「跳到開頭」 */
export const NEAR_ZERO_PX = 60;
/** 跳變閾值：與 lastStable 差超過此＝非漸變（用戶慣性不會一幀跳這麼遠到大於此） */
export const JUMP_PX = 2000;

export interface GuardState {
  lastStable: number;
  guardUntil: number;
}

/** 純函式：是否觸發恢復（Node 可直測） */
export function shouldRestore(state: GuardState, sl: number, now: number): boolean {
  if (now > state.guardUntil) return false;
  if (Math.abs(sl) >= NEAR_ZERO_PX) return false;
  return Math.abs(state.lastStable - sl) > JUMP_PX && Math.abs(state.lastStable) > NEAR_ZERO_PX;
}

/** 純函式：更新 lastStable（漸變滾動記錄） */
export function trackStable(state: GuardState, sl: number): void {
  if (Math.abs(sl) > NEAR_ZERO_PX) state.lastStable = sl;
}

/**
 * 安裝直排編輯態滾動守衛（掛 window 級事件，活動 scroller 動態取）。
 * @returns disposer
 */
export function installEditorScrollGuard(opts: {
  isVerticalEditor: () => boolean;
  activeScroller: () => HTMLElement | null;
}): () => void {
  if (typeof document === "undefined") return () => {};
  const state: GuardState = { lastStable: 0, guardUntil: 0 };
  let curEl: HTMLElement | null = null;
  let curHandler: (() => void) | null = null;

  const arm = (): void => {
    if (!opts.isVerticalEditor()) return;
    state.guardUntil = Date.now() + GUARD_WINDOW_MS;
    // 立即記錄事件當下的位置（守衛起點基準）
    const sc = opts.activeScroller();
    if (sc) trackStable(state, sc.scrollLeft);
  };

  const onScroll = (): void => {
    const sc = opts.activeScroller();
    if (!sc) return;
    const sl = sc.scrollLeft;
    if (shouldRestore(state, sl, Date.now())) {
      sc.scrollLeft = state.lastStable; // 恢復：跳開頭撤銷
    } else {
      trackStable(state, sc.scrollLeft);
    }
  };

  const ensureBound = (): void => {
    const sc = opts.activeScroller();
    if (sc === curEl) return;
    if (curEl && curHandler) curEl.removeEventListener("scroll", curHandler);
    curEl = sc;
    if (sc) {
      curHandler = onScroll;
      sc.addEventListener("scroll", onScroll, { passive: true });
    }
  };

  // ① 面板喚出／leaf 切換（症狀①）
  document.addEventListener("active-leaf-change", () => { arm(); ensureBound(); });
  // ② 佈局變化（面板動畫、分屏）
  document.addEventListener("layout-change", () => { arm(); ensureBound(); });
  // ③ 鍵盤彈出（症狀②）——visualViewport resize/scroll 即鍵盤讓位
  const vv = typeof window !== "undefined" ? window.visualViewport : undefined;
  vv?.addEventListener("resize", () => { arm(); ensureBound(); });
  vv?.addEventListener("scroll", () => { arm(); ensureBound(); });
  // 綁定跟隨：scroll 事件綁活動 scroller；定期（每次 arm）刷新
  document.addEventListener("selectionchange", ensureBound);

  return () => {
    if (curEl && curHandler) curEl.removeEventListener("scroll", curHandler);
    document.removeEventListener("active-leaf-change", () => {});
    document.removeEventListener("layout-change", () => {});
    document.removeEventListener("selectionchange", ensureBound);
  };
}
