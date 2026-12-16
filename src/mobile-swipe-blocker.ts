// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 移動端側欄手勢抑制——官方 data-ignore-swipe 開關（逆向鐵證，承 lilith v2.9.208 r146）。
 *
 * ## 逆向鐵證（obsidian.asar 安裝包反解，dg 手勢追蹤器）
 * Obsidian mobile 的 swipe 手勢判定（workspace.containerEl 上的 touchstart→touchmove）
 * 在 touchstart 起點的祖先鏈遍歷中：**任何帶 data-ignore-swipe 屬性的元素 → 整個手勢
 * 直接放棄**（drawer tab select、resize handle、canvas 官方自用的豁免開關）。
 * DOM 攔截證死的真因：手勢不用滾動，registerCallback move 直接寫
 * drawer.style.transform——preventDefault 無效；touchstart 起點記錄先於攔截意圖。
 *
 * ## 症狀與修法
 * 右起直排（vertical-rl）正文列自右向左推進——觸屏向左滑＝內容滾動方向，
 * 與官方「向左滑喚出左面板」手勢同向衝突，手勢吃掉滾動。
 * 直排閘＋移動端下，給 workspace 根容器掛 `data-ignore-swipe="true"`
 * → 全 app 左右滑手勢不觸發（touchstart target 祖先鏈必過 workspace 容器）；
 * 橫排時移除。屬性在祖先鏈上即生效——無需攔事件，手勢根本不開始。
 *
 * ## 副作用控制
 * 僅移動端＋直排閘；橫排/桌面零影響；官方屬性；直排態側欄走抽屜鈕。
 */

/** 官方 swipe 豁免屬性 */
export const IGNORE_SWIPE_ATTR = "data-ignore-swipe";

export interface SwipeBlockerOptions {
  /** 是否啟用（移動端＋直排閘） */
  enabled: () => boolean;
  /** 取得 workspace 根容器 */
  workspaceContainer: () => HTMLElement | null;
}

/**
 * 安裝 swipe 手勢阻斷（data-ignore-swipe 官方開關）。@returns disposer
 */
export function installSwipeBlocker(opts: SwipeBlockerOptions): () => void {
  if (typeof document === "undefined") return () => {};
  let lastApplied: boolean | null = null;

  const apply = (): void => {
    const want = opts.enabled();
    if (want === lastApplied) return;
    lastApplied = want;
    const el = opts.workspaceContainer();
    if (!el) return;
    if (want) {
      el.setAttribute(IGNORE_SWIPE_ATTR, "true");
    } else {
      el.removeAttribute(IGNORE_SWIPE_ATTR);
    }
  };

  // 初始＋佈局變化時重申（workspace 容器可能重建）
  apply();
  const mo = new MutationObserver(() => apply());
  mo.observe(document.body, { childList: true, subtree: false });
  const onLayout = (): void => apply();
  document.addEventListener("layout-change", onLayout);
  window.addEventListener("resize", onLayout);

  return () => {
    mo.disconnect();
    document.removeEventListener("layout-change", onLayout);
    window.removeEventListener("resize", onLayout);
    const el = opts.workspaceContainer();
    if (el && lastApplied) el.removeAttribute(IGNORE_SWIPE_ATTR);
    lastApplied = null;
  };
}
