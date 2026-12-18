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
 * ## 症狀與修法（v0.3.220 同步判定通路）
 * 右起直排（vertical-rl）正文列自右向左推進——觸屏向左滑＝內容滾動方向，
 * 與官方「向左滑喚出左面板」手勢同向衝突，手勢吃掉滾動（真機症狀回報）。
 * 0.3.216 邊界感知用 scroll 事件預掛/預摘屬性＝屬性切換跟不上手勢起點判定
 * （時序競態）真機證死已回滾。本版改 **touchstart 捕獲階段同步判定**：
 * 捕獲監聽掛 window（capture 先於 containerEl 的手勢 handler），同一個
 * touchstart 內當場量活動編輯器滾動位置、當場掛/摘屬性——官方祖先鏈判定
 * 在其後執行時屬性已正確，零時序競態：
 * - 未到盡頭 → 掛屬性＝手勢放棄，滾動自然進行（保滾動）；
 * - 已到盡頭（或不可橫滾） → 摘屬性＝手勢喚出面板；
 * - touchend/touchcancel 一律摘除復位（不留殘留）。
 * 左起直排向左滑與滾動反向＝官方手勢天然無衝突，不干預（0.3.219）。
 *
 * ## 副作用控制
 * 僅移動端＋右起直排閘；橫排/左起/桌面零影響；官方屬性；判定取不到
 * 滾動容器＝保守掛屬性（保滾動優先）。
 */

/** 官方 swipe 豁免屬性 */
export const IGNORE_SWIPE_ATTR = "data-ignore-swipe";

/** 盡頭判定容差（px） */
const EDGE_TOLERANCE_PX = 2;

/**
 * v0.3.241（f1/f3 定讞，官方 asar 手勢閉包逆向）：官方 touchmove 對可滾
 * 祖先鏈的取消判定寫死「正推進語義」——`x<0 && scrollLeft < max-1`＝向左滑
 * 取消。rl 直推進用負 scrollLeft（起點 0、盡頭 −max），到盡頭時
 * −max < max−1 恆真＝**即使到了盡頭官方仍取消向左滑手勢＝右面板喚不出**
 * （data-ignore-swipe 摘除救不了——判定在官方 listener 內部）。
 * 通路：官方 touchstart 用 `elementFromPoint(觸點)` 取目標並沿祖先鏈判可滾；
 * 哨兵（fixed、蓋觸點、祖先鏈＝body/html 皆不可橫滾）令檢查全跳過＝手勢
 * 放行。f3 桌面實證：命中哨兵→ancestorCancels false。
 * 生命週期：touchstart capture 判「rl 已到盡頭」→插哨兵；touchend/cancel
 * →移除（官方手勢確認於 touchmove，哨兵只須存活到手勢確認）。
 */
const SENTINEL_ID = "li-swipe-edge-sentinel";
const ensureSentinel = (x: number, y: number): void => {
  let s = document.getElementById(SENTINEL_ID) as HTMLElement | null;
  if (!s) {
    s = document.createElement("div");
    s.id = SENTINEL_ID;
    s.style.cssText =
      "position:fixed;width:8px;height:8px;z-index:2147483647;pointer-events:none;contain:strict;";
    document.body.appendChild(s);
  }
  s.style.left = `${x - 4}px`;
  s.style.top = `${y - 4}px`;
  // f2 教訓：pointer-events:none 令 elementFromPoint 穿透——哨兵不可帶。
  // contain:strict 脫離佈局流；觸摸事件目標由 touchstart 的 target 決定
  //（不受哨兵影響，官方照常收到手勢）。
  s.style.display = "block";
};
const removeSentinel = (): void => {
  document.getElementById(SENTINEL_ID)?.remove();
};

export interface SwipeBlockerOptions {
  /** 是否啟用（移動端＋右起直排閘） */
  enabled: () => boolean;
  /** 取得 workspace 根容器 */
  workspaceContainer: () => HTMLElement | null;
  /** 取得活動編輯器的橫向滾動容器（編輯態 .cm-scroller／閱讀態 .markdown-preview-view） */
  activeScroller: () => HTMLElement | null;
}

interface ScrollEdge {
  /** 是否已到推進盡頭（或不可橫滾） */
  atEdge: boolean;
  /** 是否取得到有效容器 */
  valid: boolean;
}

/**
 * 右起直排盡頭判定：起點 scrollLeft≈0，推進為負，盡頭≈−max。
 * max≤0＝不可橫滾＝視同盡頭（放行手勢）。
 */
export function judgeScrollEdge(sc: HTMLElement | null): ScrollEdge {
  if (!sc) return { atEdge: false, valid: false };
  const max = sc.scrollWidth - sc.clientWidth;
  if (max <= 0) return { atEdge: true, valid: true };
  const sl = sc.scrollLeft;
  return { atEdge: sl <= -max + EDGE_TOLERANCE_PX, valid: true };
}

/**
 * 安裝右起直排 swipe 邊界感知守衛（同步判定通路）。
 * @returns disposer
 */
export function installSwipeBlocker(opts: SwipeBlockerOptions): () => void {
  if (typeof document === "undefined") return () => {};
  const el = (): HTMLElement | null => opts.workspaceContainer();

  const attach = (on: boolean): void => {
    const c = el();
    if (!c) return;
    if (on) c.setAttribute(IGNORE_SWIPE_ATTR, "true");
    else c.removeAttribute(IGNORE_SWIPE_ATTR);
  };

  const onTouchStart = (ev: TouchEvent): void => {
    if (!opts.enabled()) return;
    const edge = judgeScrollEdge(opts.activeScroller());
    // 取不到容器＝保守掛屬性（保滾動優先）；到盡頭＝摘屬性放手勢
    attach(!(edge.valid && edge.atEdge));
    // v0.3.241：到盡頭→插哨兵（官方 elementFromPoint 祖先鏈可滾判定失配
    // rl 負推進，見上方注釋）；未到盡頭→清哨兵（防殘留）
    if (edge.valid && edge.atEdge) {
      const t = ev.touches[0];
      if (t) ensureSentinel(t.clientX, t.clientY);
    } else {
      removeSentinel();
    }
  };

  // v0.3.240（d8/官方 asar 定讞）：release 無條件摘除復位——舊版
  // `if (!opts.enabled()) return` 在 enabled 瞬間翻假（切換態/視圖切換窗口）
  // 時 touchend 不摘＝data-ignore-swipe 殘留＝之後所有側欄手勢被擋＝真機
  // 「右起直排到底喚不出右面板」。摘除是復位語義，不該依賴閘狀態。
  const release = (): void => {
    attach(false);
    // v0.3.241：手勢結束移除哨兵（官方手勢確認於 touchmove——哨兵只須
    // 存活到手勢確認；殘留會把正文觸點劫走＝點擊失效）
    removeSentinel();
  };

  // v0.3.240 第二缺陷：判定只做在 touchstart——rl 閱讀/編輯態的推進慣性
  // （fling）在手指抬起後才把 sl 推到 −max；若 touchstart 當下未到盡頭即掛
  // 屬性，官方手勢 handler 在 touchstart 起點已記錄豁免判定＝本手勢被吃
  // ＝「滑到底（慣性）後繼續滑喚不出右面板」。touchmove 捕獲階段補判定：
  // 一旦到盡頭即摘屬性（此時官方 handler 尚在 touchmove 鏈中，屬性掛摘
  // 影響的是「下一次」手勢的起點判定——本手勢已無法救援，但屬性摘除讓
  // 連續第二段手勢（真機用戶自然會再滑一次）立即放行；touchstart 極速
  // 競態窗口被壓縮到「單手勢內」而非「永久殘留」。
  const onTouchMove = (): void => {
    if (!opts.enabled()) return;
    const edge = judgeScrollEdge(opts.activeScroller());
    if (edge.valid && edge.atEdge) attach(false);
  };

  // window 捕獲階段：先於 workspace.containerEl 手勢 handler，同步判定
  document.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
  document.addEventListener("touchmove", onTouchMove, { capture: true, passive: true });
  document.addEventListener("touchend", release, { capture: true, passive: true });
  document.addEventListener("touchcancel", release, { capture: true, passive: true });

  return () => {
    document.removeEventListener("touchstart", onTouchStart, { capture: true } as EventListenerOptions);
    document.removeEventListener("touchmove", onTouchMove, { capture: true } as EventListenerOptions);
    document.removeEventListener("touchend", release, { capture: true } as EventListenerOptions);
    document.removeEventListener("touchcancel", release, { capture: true } as EventListenerOptions);
    attach(false);
  };
}
