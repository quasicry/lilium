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
 * ## 修法（v0.3.222 常駐物理簽名守衛；0.3.221 事件視窗版真機無效已廢）
 * 直排編輯態（body.li-editor-vertical-active）對活動 scroller 掛 scroll 監聽：
 * 平時記錄 lastStable（|sl|>閾值的最近值）；任何時刻若 sl 一幀從遠離原點
 * 跳到近原點（|Δ|>JUMP_PX 且 |sl|<NEAR_ZERO_PX）→ 恢復 lastStable。
 * 0.3.221 教訓：事件視窗 arm 依賴三通道事件，但面板 drawer 開合可能不發
 * layout-change/active-leaf-change/vv resize，跳變也可能晚於視窗——改為常駐判定，
 * 事件只負責豁免刷新與綁定跟隨。物理依據：用戶慣性甩動每幀 ≤200px，
 * 永不命中 JUMP_PX=2000；官方佈局調整則一幀清零——精確區分。
 * 合法歸零操作（書向切換／檔案切換）走 EXEMPT_WINDOW_MS 豁免視窗。
 */

/** 近原點閾值：|sl| 低於此視為「跳到開頭」 */
export const NEAR_ZERO_PX = 60;
/** 跳變閾值：與 lastStable 差超過此＝非漸變。常駐守衛的物理依據：
 *  用戶慣性甩動每幀最大位移約 100–200px（60fps 動量上限），永不會一幀 2000+px；
 *  官方佈局調整（面板動畫收尾／鍵盤讓位重排）則是把 scroll 一幀清零——精確命中。
 *  v0.3.241（真機復測定讞）：JUMP_PX 絕對閾值對小文檔（max<2000）失效——
 *  lastStable 最遠只到 −max，|lastStable−sl| 上限＝max＜2000＝shouldRestore
 *  恆 false＝跳開頭不撤銷。改「絕對閾值或全文檔 80%」二擇一命中：
 *  max 大時用絕對閾（防誤傷），max 小時按檔案比例閾（慣性每幀 ≤200px
 *  仍永不會一幀跳 0.8×max，max≥250 時 0.8×max≥200 安全）。 */
export const JUMP_PX = 2000;
/** 比例閾係數：小文檔跳變判定用 max 的 80%（f4：max 2377 文檔 JUMP_PX 2000 命中邊緣） */
export const JUMP_FRACTION = 0.8;
/** 豁免視窗：合法歸零操作（書向切換／檔案切換）後暫停守衛的時長（ms） */
export const EXEMPT_WINDOW_MS = 700;

export interface GuardState {
  lastStable: number;
  /** 豁免截止（合法歸零操作——書向切換／檔案切換——後暫停守衛） */
  exemptUntil: number;
}

/**
 * 純函式：是否觸發恢復（Node 可直測）。v0.3.222 常駐化：
 * 0.3.221 事件視窗版（arm 於三通道）真機無效——面板 drawer 開合不發 layout-change/
 * active-leaf-change/vv resize，或跳變發生在視窗之外。常駐判定只認物理簽名：
 * 「一幀從 |sl|>JUMP_PX 遠處跳到近原點」——慣性甩動每幀 ≤200px 永不誤命中。
 */
export function shouldRestore(state: GuardState, sl: number, now: number, scrollMax = 0): boolean {
  if (now < state.exemptUntil) return false;
  if (Math.abs(sl) >= NEAR_ZERO_PX) return false;
  const delta = Math.abs(state.lastStable - sl);
  // v0.3.241：絕對閾或比例閾二擇一（小文檔比例閾補位，見 JUMP_FRACTION 注釋）
  const jumpAbs = delta > JUMP_PX;
  const jumpFrac = scrollMax > 0 && delta > scrollMax * JUMP_FRACTION;
  return (jumpAbs || jumpFrac) && Math.abs(state.lastStable) > NEAR_ZERO_PX;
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
  /** v0.3.276 方案 A：真選字判定用——活動編輯器 cm6 view（選區快照） */
  activeEditorView?: () => { state: { selection: { main: { anchor: number; head: number } } } } | null;
}): () => void {
  if (typeof document === "undefined") return () => {};
  const state: GuardState = { lastStable: 0, exemptUntil: 0 };
  let curEl: HTMLElement | null = null;
  let curHandler: (() => void) | null = null;

  /** 合法歸零操作（書向切換／檔案切換）後豁免一拍：摘守衛＋重錨基準 */
  const exempt = (): void => {
    state.exemptUntil = Date.now() + EXEMPT_WINDOW_MS;
    const sc = opts.activeScroller();
    if (sc) state.lastStable = sc.scrollLeft;
  };

  // v0.3.258 選字防禦（症狀：真機點表格內文字選字→官方 caret/selection
  // 佈局 pan→外層 scroller 一幀小幅跳變（非跳開頭，跳開頭已有 shouldRestore
  // 覆蓋）→widget 移出視區＝「文字在表格不見」）。攔法：pointerup 落在
  // .cm-table-widget 內後 400ms 短窗，外層 sl 一幀跳變 >SELECTION_JUMP_PX
  // 即恢復 lastStable。
  // v0.3.259 紅燈修正（真機「lr/rl 編輯滑動不了，一直回開頭」y1 復現實錘）：
  // 撤銷無方向判定——真機滑動手勢在表格上起滑也發 pointerup＝短窗必 arm，
  // 慣性單幀 150px>120px 閾＝漸進滑動被當跳變撤銷回 lastStable（趨向 0）＝
  // 「一直回開頭」。修＝撤銷加方向閘：僅「朝開頭方向收縮」（|sl|<|lastStable|
  // 且變幅>閾）才撤——選字 pan 的物理簽名就是把視口拉回起點側；用戶遠離
  // 開頭的正常滑動（|sl| 增大）一律放行。
  // v0.3.276 方案 A（裁定）：真選字判定——短窗撤銷僅當 selection 實際變化
  // 才執行。物理依據：選字 pan 必伴隨官方 selection 佈局調整＝selection 邊界
  // 一幀變化；用戶單純滑動手勢看表頭（selection 不變）一律放行。純滾動
  // （朝表頭/朝開頭都不撤）＝rl 編輯態最右表頭滑動解禁；選字 pan 防禦
  // （v0.3.258 症狀）不損。selection 快照取 cm6 編輯器選區端點序（anchor/head
  // line+ch 序列化），pointerdown 時記基準、短窗內比對。
  const SELECTION_WINDOW_MS = 400;
  const SELECTION_JUMP_PX = 120;
  // 0.3.281 輕點消源（點擊表格＝表頭回未點擊位置，不釘右緣）：rl 編輯態
  // 表格上「無位移輕點」後 500ms 短窗內，任一橫向滾動容器（外層 scroller／
  // widget 本體）橫漂 >8px 即回寫點擊前快照＝官方 caret scrollIntoView 的
  // scrollBy 消源；用戶滑動（touchstart 起手）不 arm＝零誤傷；滑動會話後
  // pointerup 落表格才 arm——選字 pan（真選字）由 276/A 短窗先判（撤銷後
  // return 不再進本閘）；快照取「點擊前」值，撤銷後 lastStable 同步重錨，
  // 常駐簽名守衛不把恢復本身當跳變。
  const TAP_WINDOW_MS = 500;
  const TAP_DRIFT_PX = 8;
  let tapGuardUntil = 0;
  let tapAnchorScroll = 0;
  let selectionArmUntil = 0;
  let selectionSnapshot = "";
  const selSnapshotOf = (): string => {
    const view = opts.activeEditorView?.();
    if (!view) return "";
    const s = view.state.selection.main;
    return `${s.anchor},${s.head}`;
  };
  const onPointerDown = (ev: PointerEvent): void => {
    if (!opts.isVerticalEditor()) return;
    const target = ev.target as Element | null;
    if (target && target.closest?.(".cm-table-widget")) {
      selectionSnapshot = selSnapshotOf();
      // 0.3.281 輕點消源：點擊落表格即取「點擊前」橫滾錨（外層 scroller
      // 為準——官方 pan 寫它；widget 本體橫滾由 scroll 跟蹤補位）。
      const sc = opts.activeScroller();
      if (sc) tapAnchorScroll = sc.scrollLeft;
    }
  };
  document.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
  const onPointerUp = (ev: PointerEvent): void => {
    if (!opts.isVerticalEditor()) return;
    const target = ev.target as Element | null;
    if (target && target.closest?.(".cm-table-widget")) {
      selectionArmUntil = Date.now() + SELECTION_WINDOW_MS;
      // 0.3.281 輕點守衛 arm：pointerup 落表格＝輕點結束，短窗開始。
      // 滑動手勢不會走到這（touchstart 已清窗且 pointerup 後臂由
      // onPointerDown 每次重設）——輕點＝按下與抬起間視口未動。
      tapGuardUntil = Date.now() + TAP_WINDOW_MS;
    }
  };
  document.addEventListener("pointerup", onPointerUp, { capture: true, passive: true });

  const onScroll = (): void => {
    if (!opts.isVerticalEditor()) return;
    const sc = opts.activeScroller();
    if (!sc || sc !== curEl) return;
    const sl = sc.scrollLeft;
    // 0.3.281 輕點消源（先於 276/A 短窗）：輕點表格後短窗內橫漂 >8px＝
    // 官方 caret scrollIntoView 的 pan——回寫點擊前快照＋重錨 lastStable。
    // 方向閘 towardEdge：僅「遠離原點」（|sl| 增大，rl＝朝文檔開頭/表頭側）
    // 的漂移撤銷；用戶朝表體的滾動（|sl| 收縮）放行。點擊態表頭恆在
    // 未點擊位置＝「點擊時表頭跑位」消源；非輕點時段零干預。
    if (Date.now() < tapGuardUntil) {
      const drift = sl - tapAnchorScroll;
      const towardEdge = Math.abs(sl) > Math.abs(tapAnchorScroll) + TAP_DRIFT_PX;
      if (Math.abs(drift) > TAP_DRIFT_PX && towardEdge) {
        sc.scrollLeft = tapAnchorScroll;
        state.lastStable = tapAnchorScroll; // 重錨：恢復本身不算跳變
        tapGuardUntil = 0;
        return;
      }
    }
    // v0.3.258→259：選字短窗撤銷——加朝開頭方向閘（見上注釋）
    // v0.3.276 方案 A：真選字判定——selection 與 pointerdown 基準一致＝純滾動
    // 手勢，一律放行（rl 朝表頭滑動解禁）；selection 變化才執行撤銷。
    if (Date.now() < selectionArmUntil) {
      const delta = Math.abs(state.lastStable - sl);
      const towardZero = Math.abs(sl) < Math.abs(state.lastStable);
      const selNow = selSnapshotOf();
      const isRealSelection = selectionSnapshot !== "" && selNow !== "" && selNow !== selectionSnapshot;
      if (delta > SELECTION_JUMP_PX && towardZero && Math.abs(state.lastStable) >= NEAR_ZERO_PX && isRealSelection) {
        sc.scrollLeft = state.lastStable;
        selectionArmUntil = 0;
        return;
      }
    }
    // v0.3.241：傳入全文檔橫滾上限供比例閾（小文檔跳變判定，見 shouldRestore）
    if (shouldRestore(state, sl, Date.now(), sc.scrollWidth - sc.clientWidth)) {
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
      // 換綁＝leaf／檔案切換（合法歸零場景）——豁免一拍＋重錨基準
      exempt();
    }
  };

  // v0.3.260 觸摸滑動豁免（0.3.259 真機復測紅燈定讞）：真機「編輯滑動
  // 不了＋一直回開頭＋抖動」＝選字短窗撤銷在真機無法區分「官方 pan」與
  // 「用戶滑動」——①反向滑回（|sl| 收縮>120px）被誤撤＝拉鋸抖動；②表格
  // 上起滑必 arm＝每次滑動都被判。修＝touchstart 摘除短窗（觸摸會話期間
  // 短窗不判定）：用戶手指在屏上＝必然是用戶操作，官方 selection pan 只
  // 發生在 pointerup 之後的無觸摸時段。touchend 後短窗重新 arm（保選字
  // 防禦）；桌面滑鼠點擊不受影響。
  const onTouchStart = (): void => {
    selectionArmUntil = 0;
    tapGuardUntil = 0; // 0.3.281 滑動起手＝非輕點，消源窗即撤
  };
  document.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
  const onTouchEnd = (): void => {
    // 觸摸結束後由 onPointerUp 依終點是否落表格內重新 arm；此處清殘窗防串場
    selectionArmUntil = 0;
  };
  document.addEventListener("touchend", onTouchEnd, { capture: true, passive: true });

  // 綁定跟隨＋豁免刷新（v0.3.222 常駐化：事件只管 exempt/ensureBound，判定靠物理簽名）
  const vv = typeof window !== "undefined" ? window.visualViewport : undefined;
  const onLayoutChange = (): void => { exempt(); ensureBound(); };
  const onWinResize = (): void => { exempt(); ensureBound(); };
  const onVvResize = (): void => { exempt(); ensureBound(); };
  document.addEventListener("active-leaf-change", ensureBound);
  document.addEventListener("layout-change", onLayoutChange);
  vv?.addEventListener("resize", onVvResize);
  window.addEventListener("resize", onWinResize);
  document.addEventListener("selectionchange", ensureBound);

  return () => {
    if (curEl && curHandler) curEl.removeEventListener("scroll", curHandler);
    document.removeEventListener("pointerup", onPointerUp, { capture: true } as EventListenerOptions);
    document.removeEventListener("pointerdown", onPointerDown, { capture: true } as EventListenerOptions);
    document.removeEventListener("touchstart", onTouchStart, { capture: true } as EventListenerOptions);
    document.removeEventListener("touchend", onTouchEnd, { capture: true } as EventListenerOptions);
    document.removeEventListener("active-leaf-change", ensureBound);
    document.removeEventListener("layout-change", onLayoutChange);
    vv?.removeEventListener("resize", onVvResize);
    window.removeEventListener("resize", onWinResize);
    document.removeEventListener("selectionchange", ensureBound);
  };
}
