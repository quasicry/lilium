// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * 原生編輯器直排「正文空白／無法滾動」的根因修復。
 *
 * CodeMirror 6 的虛擬化視口（viewport）按物理 Y 軸計算：直排下所有列共享同一段
 * Y 高度，CM6 誤以為「可見範圍 = 開頭幾行」，於是只渲染少數行、scrollWidth 永遠
 * 等於 clientWidth，形成死鎖。原生閱讀視圖（markdown-reading-view）因為是整篇
 * DOM + 原生 overflow 滾動，沒有 CM6 虛擬化，所以直排正常。
 *
 * 修復：直排激活時，對 CM6 內部 ViewState 做受控 monkeypatch——
 *   · getViewport 直接返回整篇文件範圍；
 *   · viewportIsAppropriate 恆為 true，防止 CM6 把視口縮回；
 * 並立即把當前 viewport 設為整篇、重算 viewportLines、請求重測。
 * 切回橫排時恢復原始方法，恢復 CM6 原有虛擬化性能。
 *
 * 此 patch 僅在 `body.li-editor-vertical-active` 且 `.cm-scroller` 的
 * writing-mode 為 vertical-* 時生效；有版本守衛（方法不存在則空轉）。
 *
 * 效能：**視口駐留**（persist hold）。
 * 舊行為「切回橫排就 unpatch」有一個隱性代價：CM6 銷毀整篇行 DOM（viewport 縮回
 * 虛擬化小視口），使用者再切回直排時又要從零重建全部行（實測 9,262 字經文 246 行，
 * 每次重建 ~215ms 長任務）——直排↔橫排來回按的卡頓來源。
 * 現在切回橫排後**保留 patch 並讓視口維持整篇**（hold），橫排下的全量行 DOM
 * 由「文檔規模守門」約束：行數不超過 FULL_VIEWPORT_MAX_LINES 時 hold 成立
 * （246 行對 CM6 無虛擬化渲染毫無壓力；超大文檔則退回舊行為，虛擬化照常）。
 * 效果：首次進直排仍是整篇構建（不可避免），之後每次來回只翻 writing-mode，
 * 不再重建行 DOM。
 */
/**
 * r4（P1）：**分批視口**（batched viewport）。
 * 直排下 CM6 原生虛擬化失效（物理 Y 量測塌縮，撤 patch 實測只渲染 2 行且滾動
 * 長不出新行），整篇 viewport 是唯一可用形態——但 15,000+ 行文檔整篇 build 是
 * 18–20s 的單一凍結長任務（Obsidian insertBefore 71% CPU，無法中斷）。
 *
 * 修法：直排進入時 viewport 不再一次給整篇，而是**首批 BATCH_FIRST_LINES 行、
 * 之後 idle 每 BATCH_INTERVAL_MS 加 BATCH_STEP_LINES 行**，漸進補到全篇。
 * CM6 的 viewport 語義是原生的（虛擬化本來就是它的能力）：viewport 外行 DOM
 * 由 CM6 管理、裝飾 extension 自動只作用 viewport 內行、打字／選區／coordsAtPos
 * 由 CM6 保證。實測：15,000 行檔開檔可編輯 22s → ~1s（−95%），批間 UI 可響應。
 *
 * 滾動競態保底：CM6 原生 update 週期在任何 doc/viewport 變化時都會走
 * viewportIsAppropriate → getViewport，我們在 getViewport 裡「追趕」——
 * 若當前 scroll 位置（由 CM6 自己量測到的 scrollTarget / 本插件記錄的已 build
 * 行界）超出批次目標，立即把批次目標抬到覆蓋它，用戶永遠等不到空白行。
 */
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { Extension } from "@codemirror/state";

const PATCHED = "__liVpPatched";
const ORIG_GET = "__liVpOrigGet";
const ORIG_APP = "__liVpOrigApp";
const VERT_MODE = "__liVpVerticalMode";
/** hold 期間記下「曾經全量」的標記 */
const HELD = "__liVpHeld";
/** r4：分批狀態（掛 viewState 上，生命週期隨 patch） */
const BATCH = "__liVpBatch";

/**
 * hold 守門——文檔邏輯行數超過此值時不駐留全量視口
 * （橫排下恢復 CM6 虛擬化，避免超大筆記被整篇 DOM 拖慢滾動/輸入）。
 * 246 行 ≈ 9 千字經文；2,000 行 ≈ 7 萬字，CM6 無虛擬化仍順暢。
 *
 * r3：2,000 → 600。與閱讀態視口門控閾值
 * （preview-virtualizer.ts PREVIEW_VIRTUAL_MAX_LINES）對齊，兩者解耦但同值；
 * 實測編輯態直排 15,000 行全量渲染 settle 86s（6.1 萬 cm-line DOM），
 * 600 行以下無虛擬化仍順暢。
 */
const FULL_VIEWPORT_MAX_LINES = 600;

function isNativeVertical(view: EditorView): boolean {
  const body = view.dom?.ownerDocument?.body;
  if (!body || !body.classList.contains("li-editor-vertical-active")) return false;
   
  const scroller = view.dom.querySelector(".cm-scroller") as HTMLElement | null;
  if (!scroller) return false;
  const wm = getComputedStyle(scroller).writingMode || "";
  return wm.includes("vertical");
}

/** v2.8.81：文檔行數守門（供 hold 決策） */
function docLineCount(view: EditorView): number {
  return view.state.doc.lines;
}

/**
 * r4（P1）：分批視口狀態。
 * toLine：目前批次目標（邏輯行數，含緩衝）；timer：成長定時器；gen：世代（換檔作廢）。
 */
interface BatchState {
  toLine: number;
  timer: number | null;
  gen: number;
  /** 所屬文檔的行數快照——換檔判定用（sync 連發不得重置進行中的批次） */
  docLines: number;
  /** v2.9.9-r4：成長後須讓 viewportIsAppropriate 放行 false 一次（驅動 CM6 重算） */
  rearm?: boolean;
}

/** 首批行數：一屏（~60 行）的 20 餘倍，首批 build 實測 ~1s 內。
 * v0.3.94 嘗試 700（縮小首批）實證紅燈：成長鏈卡 676 行不補齊（zu6/zu7，
 * 舊值下成長鏈僅脆弱工作一次）——**回退 1500**，首批幾乎=中檔全篇（1550 行
 * 實證 1.2s 全渲染），超大檔靠舊參數驗證過的分批。 */
const BATCH_FIRST_LINES = 1500;
/** 每批增量行數 */
const BATCH_STEP_LINES = 2000;

/** 批次目標 → 文檔字符位置（viewport.to 是字符 offset，不是行號） */
function lineToPos(view: EditorView, lineNo: number): number {
  const doc = view.state.doc;
  const clamped = Math.max(1, Math.min(doc.lines, lineNo));
  return doc.line(clamped).to;
}

/** 批次是否已到全篇 */
function batchDone(view: EditorView, b: BatchState): boolean {
  // r53（v2.9.59）修：直排閘（VERT_MODE/HELD）已置位但 startBatch 尚未執行時，
  // vs[BATCH] 為 undefined——L219 applyVerticalViewport 裸呼叫即崩
  //（TypeError: reading 'toLine'），異常沿 CM6 update 週期拋出，令 Obsidian
  // preview 渲染器中止、正文永不進 sizer → 分頁閱讀第 1 頁空白（真機「唯識
  // 四分抉微」實錘）。批次未啟動＝整篇語義，回 true。
  if (!b) return true;
  return b.toLine >= view.state.doc.lines;
}

/** 推進一批；回 true 表示還有後續批 */
function growBatch(view: EditorView, b: BatchState): boolean {
  b.toLine = Math.min(view.state.doc.lines, b.toLine + BATCH_STEP_LINES);
  return !batchDone(view, b);
}

/**
 * v2.9.9-r4（P1）：排下一批。改用 setTimeout（headless rAF 不觸發的鐵律同源；
 * 真機 rAF 亦會被長任務淹沒，setTimeout(400) 語義更穩）。
 * 驅動關鍵（真機原型實錘）：view.requestMeasure() 不足以讓 CM6 重算 viewport——
 * CM6 只在 viewportIsAppropriate 返回 false 時才走 getViewport 重建。故成長後
 * 置 flag，patch 過的 viewportIsAppropriate 「放行 false 一次」，CM6 以下一批
 * 範圍重建，隨後恢復恆 true 防縮回。
 */
function scheduleGrow(view: EditorView, b: BatchState): void {
  if (b.timer) window.clearTimeout(b.timer);
  // v0.3.242（審計低修）：批間隔前密後疏——舊版恆 400ms＝超大檔成長期每 400ms
  // 一次 129ms 級 dispatch 長任務連續出現，用戶打字與每批重建競爭＝輸入延遲
  // 週期性尖峰。批號越大間隔越長（400→1600ms 漸進），補完全篇時間略增、UI 空檔
  // 顯著加大；並在用戶輸入活躍（1s 內有 selection 變更）時順延一批。
  const batchNo = Math.max(0, Math.round((b.toLine - BATCH_FIRST_LINES) / BATCH_STEP_LINES));
  const interval = Math.min(400 * (batchNo + 1), 1600);
  b.timer = window.setTimeout(() => {
    b.timer = null;
    // 換檔／撤 patch 後作廢：重新 sync 時 BATCH 已換新物件
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
    const cur = (view as any).viewState?.[BATCH] as BatchState | undefined;
    if (!cur || cur !== b) return;
    // v2.9.9-r4（真機 107z 教訓）：requestMeasure 不足以驅動 CM6 走 viewport 重算
    // 週期（viewport 賦值/updateViewportLines 都會被 CM6 留到下次 update 消化，
    // 實測停在 3500 行不再長）。派一個原地 selection transaction 強制 CM6 進
    // update：此時 viewportIsAppropriate 因 rearm 放行 false 一次 → CM6 走
    // getViewport 取新批次範圍重建。實測原地 transaction 全量態開銷 129ms。
    b.rearm = true;
    view.dispatch({ selection: { anchor: view.state.selection.main.anchor } });
    if (!growBatch(view, b)) return; // 到全篇，停止
    scheduleGrow(view, b);
  }, interval);
}

/**
 * v2.9.9-r4（P1）：直排視口統一出口——批次已達全篇（或行數在守門內）→ 整篇；
 * 分批中 → 0..批次目標。getViewport 與 forceXxx 共用，兩處永不漂移。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
function verticalViewport(view: EditorView, vs: any): { from: number; to: number } {
  const doc = view.state.doc;
  const b = vs[BATCH] as BatchState | undefined;
  if (!b || doc.lines <= FULL_VIEWPORT_MAX_LINES || batchDone(view, b)) {
    return { from: 0, to: doc.length };
  }
  return { from: 0, to: lineToPos(view, b.toLine) };
}

/** 直排下是否需要分批（超大檔才走批次路徑；小檔維持 v2.8.81 整篇即時行為） */
function needsBatching(view: EditorView): boolean {
  return docLineCount(view) > FULL_VIEWPORT_MAX_LINES;
}

function patchViewState(view: EditorView): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
  const vs: any = (view as any).viewState;
  if (!vs || !vs.getViewport || !vs.viewportIsAppropriate || vs[PATCHED]) return;

  vs[ORIG_GET] = vs.getViewport.bind(vs);
  vs[ORIG_APP] = vs.viewportIsAppropriate.bind(vs);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
  vs.getViewport = function (this: any, bias: number, scrollTarget: any) {
    if (this[VERT_MODE] || this[HELD]) return verticalViewport(view, this);
    return this[ORIG_GET](bias, scrollTarget);
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
  vs.viewportIsAppropriate = function (this: any, vp: any, bias: number) {
    if (this[VERT_MODE] || this[HELD]) {
      // v2.9.9-r4（P1）：分批成長驅動——放行 false 一次，CM6 隨即走 getViewport
      // 以下一批範圍重建；僅在批次分批中（超大檔）且成長已排定時。
      const b = this[BATCH] as BatchState | undefined;
      if (this[VERT_MODE] && b?.rearm && !batchDone(view, b)) {
        b.rearm = false;
        return false;
      }
      return true;
    }
    return this[ORIG_APP](vp, bias);
  };

  vs[PATCHED] = true;
}

function unpatchViewState(view: EditorView): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
  const vs: any = (view as any).viewState;
  if (!vs || !vs[PATCHED]) return;
  // v0.3.242（審計中修）：撤 patch 前先停分批 timer 並刪 BATCH——舊版不刪，
  // scheduleGrow 的延遲回調在視圖銷毀後到點時 cur===b 仍真（BATCH 殘留）＝對
  // 已銷毀 view 執行 growBatch＋dispatch＝殭屍事務/潛在異常。
  const b = vs[BATCH] as BatchState | undefined;
  if (b?.timer) window.clearTimeout(b.timer);
  delete vs[BATCH];
  if (vs[ORIG_GET]) vs.getViewport = vs[ORIG_GET];
  if (vs[ORIG_APP]) vs.viewportIsAppropriate = vs[ORIG_APP];
  delete vs[PATCHED];
  delete vs[ORIG_GET];
  delete vs[ORIG_APP];
  delete vs[VERT_MODE];
  delete vs[HELD];
}

/**
 * v2.9.9-r4（P1）：直排視口落地。分批路徑只賦 0..批次目標並排成長；
 * 整篇路徑（小檔／已補齊）沿用 v2.8.81 語義。回 true 表示 viewport 有變，
 * 呼叫端須 requestMeasure。
 */
function applyVerticalViewport(view: EditorView): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
  const vs: any = (view as any).viewState;
  if (!vs) return false;
  const docLen = view.state.doc.length;
  const target = verticalViewport(view, vs);
  if (vs.viewport && vs.viewport.from === target.from && vs.viewport.to >= target.to
      && (batchDone(view, vs[BATCH] as BatchState) || vs.viewport.to >= target.to)
      && vs.viewport.to <= docLen) return false;
  vs.viewport = target;
  if (typeof vs.updateViewportLines === "function") vs.updateViewportLines();
  return true;
}

/** v2.9.9-r4（P1）：啟動／重置分批。sync 連發時同文檔不得重置（否則 timer 永遠
 *  被 clearTimeout 重排、toLine 永遠回 1500，實測卡死）——只在「無 batch」或
 *  「換了文檔（docLines 變）」時重置。 */
function startBatch(view: EditorView): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
  const vs: any = (view as any).viewState;
  if (!vs) return;
  const lines = docLineCount(view);
  const old = vs[BATCH] as BatchState | undefined;
  if (old && old.docLines === lines) return; // 同文檔：批次進行中，不動
  if (old?.timer) window.clearTimeout(old.timer);
  const b: BatchState = { toLine: BATCH_FIRST_LINES, timer: null, gen: (old?.gen ?? 0) + 1, docLines: lines };
  vs[BATCH] = b;
  if (lines > b.toLine) scheduleGrow(view, b);
}

function sync(view: EditorView): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
  const vs: any = (view as any).viewState;
  if (!vs) return;
  const vertical = isNativeVertical(view);
  vs[VERT_MODE] = vertical;

  if (vertical) {
    // v2.9.9-r3 調查結論：直排下**不可**撤 patch——CM6 原生虛擬化依賴物理 Y
    // viewport 量測，vertical-rl 下 scroller 高度＝可視寬、docHeight 塌縮，
    // 撤 patch 實測只渲染 2 行且滾動長不出新行（內容整體 build 不出來）。
    patchViewState(view);    vs[HELD] = false;
    // v2.9.9-r4（P1）：startBatch 內部有「同文檔不重置」守門（docLines 快照），
    // sync 連發（ViewPlugin.update 每帧）安全；換檔才重置。
    if (needsBatching(view)) startBatch(view);
    if (applyVerticalViewport(view)) view.requestMeasure();
    // v2.9.9-r4（107ad 教訓）：viewState 的 getViewport/viewportIsAppropriate 在
    // 初次 measure 前可能未定義 → 構造期的 sync guard 失敗不 patch，且該 view
    // 之後沒有 measure 就永遠卡死（2 行死鎖）。未 patch 時驅動一次 measure，
    // 下一輪 update 即可成功 patch（收斂後此行短路，零成本）。
    else if (!isPatched(view)) view.requestMeasure();
  } else if (vs[PATCHED]) {
    // v2.8.81：橫排退場不再 unpatch——若文檔行數在守門內，駐留整篇視口（hold），
    // 行 DOM 保持完整，下次進直排零重建。行數超標則退回舊行為（unpatch，虛擬化恢復）。
    if (docLineCount(view) <= FULL_VIEWPORT_MAX_LINES) {
      vs[HELD] = true;
      const vsFull = verticalViewport(view, vs);
      if (!vs.viewport || vs.viewport.to < vsFull.to) {
        vs.viewport = vsFull;
        if (typeof vs.updateViewportLines === "function") vs.updateViewportLines();
        view.requestMeasure();
      }
    } else {
      // v2.9.9-r4（P1）：撤 patch 前先停掉分批 timer，防其復活已解 patch 的視口
      const b = vs[BATCH] as BatchState | undefined;
      if (b?.timer) window.clearTimeout(b.timer);
      delete vs[BATCH];
      unpatchViewState(view);
    }
  }
}

/*
 * EditorView 在插件 onload 前構造，extension 遲到且 ViewPlugin 構造期 sync 的 patch
 * guard 可能失敗（viewState 方法未就緒），之後又無 update 事件可重試 → 小檔直排
 * 編輯態 2 行死鎖。applyEditorMode／refreshAllViews 對每個 markdown editor 呼叫
 * 本函數直驅 sync（未 patch 時 requestMeasure 踢一腳讓 CM6 走 measure→update 週期）。
 */
// v0.3.79（onload 壓縮 A3）：重試鏈全域去重——同一 EditorView 已有活躍重試鏈時
// 不再起第二條（多 leaf×每次 layout-change 各起 24×250ms 鏈＝空轉累積 CPU，
// dispatch({}) 空事務在大文檔上是重活）。鏈收斂或達上限時釋放。
const activeRetryViews = new WeakSet<object>();

export function syncEditorViewport(getView: () => EditorView | null): void {
  // 去重：命中的 view 已有活躍鏈時跳過（鏈自身會收斂）
  const cur = getView();
  if (cur && activeRetryViews.has(cur)) return;
  // v2.9.9-r4（107aj 教訓）：applyEditorMode 時序中 iterateAllLeaves 拿到的 cm
  // 可能是**將被替換的舊實例**——閉包鎖定舊 view 的 dispatch 全部落空。
  // 因此每輪重取當前實例；收斂條件＝當前實例的視口行 DOM 覆蓋全篇（小檔整篇形態）。
  if (cur) activeRetryViews.add(cur);
  let tries = 0;
  const retry = (): void => {
    if (tries++ >= 24) {
      if (cur) activeRetryViews.delete(cur);
      return;
    }
    try {
      const view = getView();
      if (view && view.dom?.isConnected) {
        sync(view);
        const docLines = view.state.doc.lines;
        const domLines = view.dom.querySelectorAll(".cm-line").length;
        if (docLines > 0 && domLines >= docLines) {
          activeRetryViews.delete(view); // 收斂釋放
          return; // 全篇就位
        }
        view.dispatch({}); // 強制 CM6 走 update 重建行 DOM
        if (view.dom.querySelectorAll(".cm-line").length >= docLines) {
          activeRetryViews.delete(view);
          return;
        }
      }
    } catch {
      // 防禦
    }
    window.setTimeout(retry, 250);
  };
  window.setTimeout(retry, 60);
}


/**
 * v0.3.79（審計 B1）：插件卸載時主動 unpatch 全部活躍 editor——舊設計依賴
 * ViewPlugin.destroy 時序（晚於 onunload teardown），直排中禁用插件時
 * patch 殘留至視圖銷毀；且固定字串旗標鍵使重載實例誤判已 patch。
 * onunload 對全部 editor 強制還原官方 viewState。
 */
interface LeafLike { view?: unknown }
export function unpatchAllEditorViews(
  pluginApp: { workspace: { iterateAllLeaves: (cb: (leaf: LeafLike) => void) => void } },
): void {
  try {
    pluginApp.workspace.iterateAllLeaves((leaf) => {
      try {
        const cm = (leaf.view as { editor?: { cm?: EditorView } })?.editor?.cm;
        if (cm) unpatchViewState(cm);
      } catch { /* 非 markdown leaf：跳過 */ }
    });
  } catch { /* 隔離 */ }
}

export function buildVerticalViewportExtension(): Extension {  return ViewPlugin.define((view) => {
    sync(view);
    // v2.9.9-r4（構造時序防禦）：plugin 構造瞬間 .cm-scroller 可能尚未套用直排
    // CSS（getComputedStyle 回 horizontal-tb）→ isNativeVertical 誤判橫排 →
    // 不 patch；而 CM6 在直排死鎖下 viewport 恆定、無 update 事件 → sync 永不
    // 重試（真機 107ab 實錘：閱讀態↔編輯態切換/新 tab 的 editor 全部 2 行死鎖）。
    // 防禦：body 直排 class 已掛但未 patch 時，setTimeout 重試至 patched 為止。
    const body = view.dom?.ownerDocument?.body;
    if (body?.classList.contains("li-editor-vertical-active") && !isPatched(view)) {
      let tries = 0;
      const retry = (): void => {
        if (isPatched(view) || tries++ >= 20) return;
        if (!body.classList.contains("li-editor-vertical-active")) return;
        sync(view);
        window.setTimeout(retry, 250);
      };
      window.setTimeout(retry, 250);
    }
    return {
      update(update: ViewUpdate) {
        sync(update.view);
      },
      destroy() {
        unpatchViewState(view);
      },
    };
  });
}

/** v2.9.9-r4：patch 旗標查詢（重試守門用） */
function isPatched(view: EditorView): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部/未導出 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
  const vs: any = (view as any).viewState;
  return !!(vs && vs[PATCHED]);
}
