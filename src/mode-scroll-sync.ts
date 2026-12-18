// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry

/**
 * 模式切換滾動位置同步（需求「切換編輯模式和閱讀模式時，
 * 頁面所在的文字位置應該同步」）。
 *
 * 同一 markdown leaf 內的檢視模式切換（source ↔ preview）與分頁接管／解除時，
 * 在**切換前**從舊檢視捕獲一個「文字錨」（可視區頂部可見的一段文字，≥8 個非標點字符），
 * 在**切換後**於新檢視中找到含同一段文字的位置並滾動過去。錨找不到／渲染超時
 * → 完全不滾動（零回歸）。
 *
 * 設計要點：
 * - 只同步「同一 leaf 的模式切換」，不同步跨檔案切換（active-leaf-change 但 file 相同、
 *   mode 相同 → 忽略）。
 * - 採樣以「可視區頂部」為準（三模式共同的視覺錨：編輯 CM visibleRanges 首可見行、
 *   preview / 分頁的可視區首個含文字的塊）。
 * - 文字正規化：壓平空白並剔除全半形標點，只留「實義字符」，避免 markdown 語法
 *   （`#`、`>`、`**`…）在編輯源與渲染後不一致導致錨失配。
 * - 全程防護：任何拋錯都被吞掉（模式切換永不被同步邏輯卡死）。
 */

/** 錨的最短實義字符數（低於此視為太短、定位易誤中，放棄同步） */
const MIN_ANCHOR_CHARS = 8;
/** 切換後等待新檢視渲染就緒的輪詢上限（ms） */
const RESTORE_TIMEOUT_MS = 2000;
/** 輪詢間隔（ms） */
const RESTORE_POLL_MS = 80;

/** 壓平空白：全形空白／換行／連續空白 → 單一空格 */
function normalizeWs(s: string): string {
  return s.replace(/[\s\u3000]+/g, " ").trim();
}

/** 剔除標點與符號，只留「實義字符」（字母／數字／CJK／音節文字等） */
function significant(s: string): string {
  return normalizeWs(s.replace(/[\p{P}\p{S}\p{C}]/gu, ""));
}

/** 從候選片段中挑一段可用的錨文字：夠長、含實義字符；否則回 null */
function pickAnchorText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const sig = significant(raw);
  if (sig.length < MIN_ANCHOR_CHARS) return null;
  return normalizeWs(raw);
}

/**
 * 捕獲當前檢視的文字錨。呼叫端保證 el 仍連著 DOM。
 * @returns 錨描述；無法取錨時回 null（呼叫端放棄同步）
 */
export interface ModeScrollAnchor {
  /** 頂部可見的文字片段（未正規化，正規化在比對時做） */
  text: string;
}

/** CM6 editor 的最小介面（避免引入 obsidian 型別依賴，Node 端可空跑） */
export interface SyncEditorLike {
  lineCount(): number;
  getLine(n: number): string;
  /** CM6 EditorView（可為 null；取 visibleRanges／scrollDOM 用） */
  cm?: {
    visibleRanges?: Array<{ from: number; to: number }>;
    state?: { doc: { toString(): string; line(n: number): { text: string } } };
    /** 直排錨提取改走 DOM 幾何——需要 scroller 及其視野 */
    scrollDOM?: HTMLElement | null;
  } | null;
  getValue?(): string;
  scrollIntoView?(range: { from: { line: number; ch: number }; to: { line: number; ch: number } }, center?: boolean): void;
}

/** 偵測一個 leaf 上的「檢視模式」：source（編輯）／preview（原生閱讀）／paged（分頁接管） */
/**
 * Obsidian 1.14 起 `view.getMode()` 回傳 undefined（API 變更）——
 * 版本相容的檢視模式讀法：優先 getMode()，退化讀 `currentMode`
 * （1.14 為字串 "preview"/"source"），再退化 `getState().state.mode`。
 * 全部取不到時回 null（呼叫端保守處理）。
 */
export function viewModeOf(view: {
  getMode?: () => string;
   
  currentMode?: unknown;
  getState?: () => { state?: { mode?: string } } | undefined;
}): "preview" | "source" | null {
  try {
    if (!view) return null;
    if (typeof view.getMode === "function") {
      const m = view.getMode();
      if (m === "preview" || m === "source") return m;
    }
    const cm = view.currentMode;
    if (typeof cm === "string" && (cm === "preview" || cm === "source")) return cm;
    if (cm && typeof cm === "object" && "type" in cm && ((cm as { type?: unknown }).type === "preview" || (cm as { type?: unknown }).type === "source")) return (cm as { type: "preview" | "source" }).type;
    const st = typeof view.getState === "function" ? view.getState() : undefined;
    const sm = st?.state?.mode;
    if (sm === "preview" || sm === "source") return sm;
    return null;
  } catch {
    return null;
  }
}

export function detectViewMode(view: {
  getMode?: () => string;
  containerEl?: HTMLElement | null;
}): "source" | "preview" | "paged" | null {
  try {
    if (!view) return null;
    // 改走 viewModeOf 兼容讀法（getMode 在 obsidian 1.14 回 undefined）
    const m = viewModeOf(view);
    if (m !== "preview") return "source";
    const ce = view.containerEl;
    if (!ce) return "preview";
    // 分頁接管：.li-native-pages 存在且可見（reader-paged 接管後 reading 容器在 DOM）
    if (ce.querySelector(".li-native-pages")) {
      return "paged";
    }
    return "preview";
  } catch {
    return null;
  }
}

/* ---------------- 錨提取（切換前） ---------------- */

/** 編輯模式：取 CM 可視區頂部第一個可見行、行首起的一段文字 */
export function captureEditorAnchor(editor: SyncEditorLike | null | undefined): ModeScrollAnchor | null {
  try {
    if (!editor) return null;
    const cm = editor.cm;
    const ranges = cm?.visibleRanges;
    if (cm?.state?.doc && ranges && ranges.length) {
      const first = ranges[0];
      // 修：CM6 的 visibleRanges 在**直排**下不可靠——實測（真機 probe，
      // viewport 沿水平軸捲動 scrollLeft=-3000 後）visibleRanges 恆回報全文
      // [0, 2985]＝CM 的 viewport 量測未跟隨 writing-mode 旋轉的捲動軸。
      // 因此直排（scrollDOM writing-mode 為 vertical-*）改走 **DOM 幾何法**：
      // .cm-line 依序對應文件行（CM 渲染順序＝行序），取第一個「盒落在
      // scrollDOM 視野內」且有實義文字的行，從行文本取錨。橫排維持
      // visibleRanges + lineAt（行為不變）。
      const sc = cm.scrollDOM;
      const wm = sc ? (sc.ownerDocument.defaultView ?? window).getComputedStyle(sc).writingMode : "";
      if (wm.startsWith("vertical") && sc) {
        const content = sc.querySelector(".cm-content") ?? sc;
         
        const lineEls = Array.from(content.querySelectorAll(".cm-line")) as HTMLElement[];
        const sr = sc.getBoundingClientRect();
        for (const el of lineEls) {
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          // 直排：行進軸＝物理 X。vertical-rl 首行在右（x 大），一行的「盒右緣」
          // 落入視野即視為可見；vertical-lr 首行在左（x 小）。兩方向統一判斷：
          // 盒與視野在 X 軸有交集且貼近起始側即可（取第一個有實義文字者）。
          const xOverlap = r.right > sr.left && r.left < sr.right;
          if (xOverlap) {
            const t = el.textContent ?? "";
            const a = pickAnchorText(t);
            if (a) return { text: a };
          }
        }
        return null; // 直排下無可見行：放棄（零回歸）
      }
      // 橫排：visibleRanges[0] 即可視區首段；lineAt 轉行號取錨
      const doc = cm.state.doc as unknown as { lineAt?(pos: number): { number: number; text: string } };
      if (typeof doc.lineAt === "function") {
        const l = doc.lineAt(first.from);
        const a = pickAnchorText(l.text);
        if (a) return { text: a };
      }
    }
    // 退化路徑：無 cm（如 mock 環境）→ 取不到可視資訊就放棄（零回歸）。
    return null;
  } catch {
    return null;
  }
}

/** 閱讀（preview）：取 .markdown-preview-view 可視區頂部第一個含足夠文字的塊 */
export function capturePreviewAnchor(preview: HTMLElement | null | undefined): ModeScrollAnchor | null {
  try {
    if (!preview || !preview.isConnected) return null;
    const win = (preview.ownerDocument?.defaultView ?? window.window) as Window | undefined;
    const rect = preview.getBoundingClientRect();
    // 修：直排（writing-mode vertical-*）下「可視區頂部」在物理 X 軸
    // （vertical-rl 首列在右），原 `r.bottom > topY` 判定對所有列恆真 → 恆取
    // DOM 序第一節點＝文首（真機實測錯位）。直排改按 X 軸「起始側」判定：
    // 在視野 X 範圍內的節點中取最靠起始側（vertical-rl 最右、vertical-lr 最左）者。
    const wm = win ? win.getComputedStyle(preview).writingMode : "";
    if (wm.startsWith("vertical")) {
      // v0.3.232 熱修（真機震盪/彈幀/閃跳定讞，cdp-c10/c11 實錘）：直排分支每
      // 150ms（scroll capture 節流週期）用 TreeWalker 遍歷全文 Text 節點＋每節點
      // getBoundingClientRect——305 段長文數千節點，每次觸發都強制全量 reflow，
      // 0.6s 內 9191 次 rect（6× CPU 節流下 long task 120~234ms）＝快速滑動時
      // 主線程被堵死＝震盪、彈幀、閃跳、載入延遲的共同根因。af44 排除時只量
      // mutation gap（P50 27ms）未量 rect 成本＝漏判。
      // 修法：改 O(視口段數) 幾何近似——TreeWalker 限縮到「每個塊級祖先只探測
      // 一個 Text 代表」（先走元素再取其首 Text），且逐塊提前剔除視窗外者；
      // 無塊級命中才退回全文遍歷（舊路徑保留為 fallback，行為零回歸）。
      const rl = wm === "vertical-rl";
      const doc = preview.ownerDocument ?? document;
      const visibleX = (r: DOMRect): boolean => r.width > 0 && r.right > rect.left && r.left < rect.right;
      const sizerEl = preview.querySelector(":scope > .markdown-preview-sizer");
      const root: HTMLElement = sizerEl instanceof HTMLElement ? sizerEl : preview;
      let best: { text: string; edge: number } | null = null;
      // 塊級候選：sizer 直接子節點（live 段）＋段內塊級子孫兩層——rect 只對
      // 視窗附近者計算（先以 sizer 子層 rect 過濾，內層才展開）
      const cw = preview.clientWidth;
      // rl 下 scrollLeft 為負推進量（終端裁定 0.3.209 語義）；lr 恆正
      const docLeft = (rl ? -1 : 1) * preview.scrollLeft;
      const winLo = docLeft - cw;
      const winHi = docLeft + cw * 2;
      const szRect0 = root.getBoundingClientRect();
      const advance0 = (el: Element): number =>
        rl ? szRect0.right - el.getBoundingClientRect().right : el.getBoundingClientRect().left - szRect0.left;
      const blockCandidates: Element[] = [];
      for (const kid of Array.from(root.children)) {
        if (!(kid instanceof HTMLElement)) continue;
        if (kid.classList.contains("markdown-preview-pusher") || kid.dataset.liVirtPh === "1") continue;
        // 推進量過濾：只保留視窗±緩衝附近的塊（其餘塊 rect 都不必展開）
        let adv: number;
        try { adv = advance0(kid); } catch { continue; }
        const stepGuess = kid.getBoundingClientRect().width + 16;
        if (adv + stepGuess < winLo || adv > winHi) continue;
        blockCandidates.push(kid);
        // 兩層展開：段內嵌塊（blockquote/li 内層）也要看，但同樣只對視窗內者
        for (const inner of Array.from(kid.children)) {
          if (inner instanceof HTMLElement && !inner.dataset.liVirtPh) blockCandidates.push(inner);
        }
      }
      for (const block of blockCandidates) {
        const r = block.getBoundingClientRect();
        if (!visibleX(r)) continue;
        // 每塊只探測首個非空 Text（代表錨文字）——成本 O(1) per block
        const walker2 = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let n2 = walker2.nextNode() as Text | null;
        while (n2) {
          const t = n2.textContent ?? "";
          if (!t.trim()) { n2 = walker2.nextNode() as Text | null; continue; }
          const pel = n2.parentElement;
          if (pel && typeof pel.getBoundingClientRect === "function") {
            const pr = pel.getBoundingClientRect();
            if (visibleX(pr)) {
              const edge = rl ? pr.right : pr.left;
              const better = best === null || (rl ? edge > best.edge : edge < best.edge);
              if (better) {
                const a = pickAnchorText(t);
                if (a) best = { text: a, edge };
              }
            }
          }
          break; // 每塊只探首 Text——塊級 anchor 已足夠定位
        }
      }
      if (best) return { text: best.text };
      // fallback：塊級候選未命中（罕見結構）→ 才走全文 Text 遍歷（舊路徑）
      const walker3 = doc.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
      let n3 = walker3.nextNode() as Text | null;
      while (n3) {
        const t = n3.textContent ?? "";
        if (t.trim()) {
          const pel = n3.parentElement;
          if (pel && typeof pel.getBoundingClientRect === "function") {
            const r = pel.getBoundingClientRect();
            if (visibleX(r)) {
              const edge = rl ? r.right : r.left;
              const better = best === null || (rl ? edge > best.edge : edge < best.edge);
              if (better) {
                const a = pickAnchorText(t);
                if (a) best = { text: a, edge };
              }
            }
          }
        }
        n3 = walker3.nextNode() as Text | null;
      }
      return best ? { text: best.text } : null;
    }
    const topY = rect.top;
    const walker = (preview.ownerDocument ?? document).createTreeWalker(preview, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode() as Text | null;
    while (node) {
      const t = node.textContent ?? "";
      if (t.trim()) {
        const pel = node.parentElement;
        if (pel && typeof pel.getBoundingClientRect === "function") {
          const r = pel.getBoundingClientRect();
          if (r.height > 0 && r.bottom > topY) {
            const a = pickAnchorText(t);
            if (a) return { text: a };
          }
        }
      }
      node = walker.nextNode() as Text | null;
    }
    return null;
  } catch {
    return null;
  }
}

/** 分頁（li-native-page）：取當前活動頁頁身頂部文字 */
export function capturePagedAnchor(readingEl: HTMLElement | null | undefined): ModeScrollAnchor | null {
  try {
    if (!readingEl || !readingEl.isConnected) return null;
     
    const active = readingEl.querySelector(".li-native-page.active") as HTMLElement | null
       
      ?? (readingEl.querySelectorAll(".li-native-page") as NodeListOf<HTMLElement>)[0]
      ?? null;
     
    const body = (active?.querySelector(".li-native-page-body") as HTMLElement | null) ?? active;
    if (!body) return null;
    const walker = (body.ownerDocument ?? document).createTreeWalker(body, NodeFilter.SHOW_TEXT);
    // v0.3.242（審計低修）：可視性過濾——舊版恆取頁首第一個非空 Text（頁內已滾動
    // 時錨語義漂移：capture 的文字可能不在視野）。取視口內最靠起始側的塊之文字。
    const vis = body.getBoundingClientRect();
    let node = walker.nextNode() as Text | null;
    while (node) {
      const t = node.textContent ?? "";
      if (t.trim()) {
        const pel = node.parentElement;
        if (pel && typeof pel.getBoundingClientRect === "function") {
          const pr = pel.getBoundingClientRect();
          const inView = pr.height > 0 && pr.top >= vis.top - 4 && pr.top < vis.bottom;
          if (inView) {
            const a = pickAnchorText(t);
            if (a) return { text: a };
          }
        }
      }
      node = walker.nextNode() as Text | null;
    }
    // 視口內無命中（頁面極短/幾何異常）→ 退回頁首首個非空 Text（舊行為，零回歸）
    // v0.3.242（復核修）：fb 必須用**新 walker** 自己的 nextNode 逐節推進——
    // 首版誤用上方可視過濾迴圈已耗盡的 walker，首節不命中後恆 null＝fallback
    // 死路（僅首 Text 恰非空才生效）。
    const fbWalker = (body.ownerDocument ?? document).createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let fb = fbWalker.nextNode() as Text | null;
    while (fb) {
      const t = fb.textContent ?? "";
      if (t.trim()) {
        const a = pickAnchorText(t);
        if (a) return { text: a };
      }
      fb = fbWalker.nextNode() as Text | null;
    }
    return null;
  } catch {
    return null;
  }
}

/* ---------------- 錨恢復（切換後） ---------------- */

/** 文字正規化後的「含」比對（兩側都過 significant） */
function containsAnchor(haystack: string, anchorSig: string): boolean {
  return significant(haystack).indexOf(anchorSig) >= 0;
}

/** →編輯：全文 indexOf 錨片段 → scrollIntoView（行級精度，計劃書接受） */
export function restoreEditorAnchor(
  editor: SyncEditorLike | null | undefined,
  anchor: ModeScrollAnchor,
): boolean {
  try {
    if (!editor) return false;
    const anchorSig = significant(anchor.text);
    if (!anchorSig) return false;
    const value = editor.getValue ? editor.getValue() : (editor.cm?.state?.doc?.toString() ?? null);
    if (!value) return false;
    // 文本級 indexOf 需在「同正規化」的空間做，再折算回行號：逐行累計正規化長度。
    // 更穩的做法：逐行找「該行正規化後含錨片段（或錨片段前綴跨越行界）」。
    const lines = value.split(/\r?\n/);
    // 行界跨越：先把錨按正規化空格拆詞，逐行拼窗匹配（罕用，兜底）
    const words = anchorSig.split(" ");
    // 效能：預先對每行正規化一次（O(L)），再用滑動窗口增量拼接 8 行窗口
    // （每次滑動 O(窗口) 字元拷貝，不再對每個窗口整窗跑正規化 regex＝大檔 O(L×8×normalize)）。
    // 語義不變：significant(a + " " + b) === significant(a) + " " + significant(b)
    //（標點刪除不產生/吃掉拼接空格，正規化冪等），故窗口字串與原實作逐字元一致。
    const sigs = lines.map((l) => significant(l));
    let hitLine = -1;
    // 滑動窗口 [i, i+8) 的正規化拼接字串：窗口以 queue 維護，每步 shift/push；
    // 拼接字串僅在窗口含空行（空 sig 會產生需折疊的連續空格）時重跑 normalizeWs，
    // 常規情況為純字串拷貝——不再對每個窗口整窗跑 regex（原實作大檔 O(L×8×normalize)）。
    const winArr = sigs.slice(0, Math.min(8, sigs.length));
    let win = winArr.some((s) => !s) ? normalizeWs(winArr.join(" ")) : winArr.join(" ");
    for (let i = 0; i < lines.length; i++) {
      if (sigs[i].indexOf(anchorSig) >= 0) { hitLine = i; break; }
      if (words.length > 1 && win.indexOf(anchorSig) >= 0) { hitLine = i; break; }
      // 滑動：丟掉行 i、納入行 i+8（O(8) 元素操作，非整窗重建）
      winArr.shift();
      if (i + 8 < sigs.length) winArr.push(sigs[i + 8]);
      win = winArr.some((s) => !s) ? normalizeWs(winArr.join(" ")) : winArr.join(" ");
    }
    if (hitLine < 0) return false;
    // 修：CM6 在**直排**下 scrollIntoView 無效（與 captureEditorAnchor
    // 同根因——CM viewport 量測未跟隨 writing-mode 旋轉的捲動軸，真機實測
    // scrollIntoView 後 scrollDOM 捲動量不變）。直排改走 DOM 幾何：按行序找到
    // 目標行的 .cm-line 元素，將其盒滾到 scroller 起始側。
    const cm = editor.cm;
    const sc = cm?.scrollDOM;
    const wm = sc ? (sc.ownerDocument.defaultView ?? window).getComputedStyle(sc).writingMode : "";
    if (wm.startsWith("vertical") && sc && cm?.state?.doc) {
      try {
        const lineEl = sc.querySelector(`.cm-line:nth-child(${hitLine + 1})`) ?? null;
        const content = sc.querySelector(".cm-content");
        const els = (content ?? sc).querySelectorAll(".cm-line");
        const el = els[hitLine] ?? lineEl;
        if (el) {
          const sr = sc.getBoundingClientRect();
          const er = el.getBoundingClientRect();
          // vertical-rl：內容從右往左推進（scrollLeft 為負、越捲越負）；
          // 把行的右緣貼到視野右緣。vertical-lr 反向（scrollLeft 為正）。
          if (wm === "vertical-lr") sc.scrollLeft = sc.scrollLeft + (er.left - sr.left);
          else sc.scrollLeft = sc.scrollLeft + (er.right - sr.right);
          return true;
        }
      } catch { /* 幾何失敗 → 退回 scrollIntoView */ }
    }
    editor.scrollIntoView?.({ from: { line: hitLine, ch: 0 }, to: { line: hitLine, ch: 0 } }, true);
    return true;
  } catch {
    return false;
  }
}

/** →閱讀：TreeWalker 找含錨文字的節點 → scrollIntoView(block:start) */
export function restorePreviewAnchor(
  preview: HTMLElement | null | undefined,
  anchor: ModeScrollAnchor,
): boolean {
  try {
    if (!preview || !preview.isConnected) return false;
    const anchorSig = significant(anchor.text);
    if (!anchorSig) return false;
    const walker = (preview.ownerDocument ?? document).createTreeWalker(preview, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode() as Text | null;
    while (node) {
      const t = node.textContent ?? "";
      if (t && containsAnchor(t, anchorSig)) {
        const el = node.parentElement ?? (node as unknown as HTMLElement);
        if (el && typeof el.scrollIntoView === "function") {
          el.scrollIntoView({ block: "start" });
          return true;
        }
      }
      node = walker.nextNode() as Text | null;
    }
    return false;
  } catch {
    return false;
  }
}

/** →分頁：遍歷 .li-native-page 找含錨文字的頁 → handle.goto(該頁) */
export function restorePagedAnchor(
  readingEl: HTMLElement | null | undefined,
  anchor: ModeScrollAnchor,
  goto: (n: number) => void,
): boolean {
  try {
    if (!readingEl || !readingEl.isConnected) return false;
    const anchorSig = significant(anchor.text);
    if (!anchorSig) return false;
     
    const pages = readingEl.querySelectorAll(".li-native-page") as NodeListOf<HTMLElement>;
    for (let i = 0; i < pages.length; i++) {
       
      const body = (pages[i].querySelector(".li-native-page-body") as HTMLElement | null) ?? pages[i];
      if (containsAnchor(body.textContent ?? "", anchorSig)) {
        goto(i + 1);
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/* ---------------- 輪詢恢復（rAF 友善，不阻塞） ---------------- */

/**
 * 切換後輪詢等新檢視渲染就緒再恢復錨。輪詢用 setTimeout（reader-paged 同款）；
 * 每次嘗試都包 try——任何拋錯直接放棄。超時（RESTORE_TIMEOUT_MS）放棄、不滾動。
 * @param probe 就緒偵測＋恢復：回 true 表示已恢復（停止輪詢），false 續等
 */
export function pollRestore(
  probe: () => boolean,
  opts?: { timeoutMs?: number; intervalMs?: number; onDone?: () => void },
): () => void {
  const timeoutMs = opts?.timeoutMs ?? RESTORE_TIMEOUT_MS;
  const intervalMs = opts?.intervalMs ?? RESTORE_POLL_MS;
  const start = Date.now();
  // 取消旗標：呼叫端可提前終止自鏈輪詢（teardown／同 leaf 重入時），
  // 避免沒有句柄的 setTimeout 鏈一直跑到 2s 超時。
  let cancelled = false;
  const done = (): void => {
    if (!opts?.onDone) return;
    try { opts.onDone(); } catch { /* swallow */ }
  };
  const tick = (): void => {
    if (cancelled) { done(); return; }
    try {
      if (probe()) { done(); return; }
    } catch {
      done();
      return; // 任何拋錯：放棄（零回歸）
    }
    if (Date.now() - start >= timeoutMs) { done(); return; }
    const g = window as unknown as { setTimeout?: typeof setTimeout; requestAnimationFrame?: typeof requestAnimationFrame };
    if (typeof g.setTimeout === "function") window.setTimeout(tick, intervalMs);
    else done();
  };
  tick();
  return () => { cancelled = true; };
}

/* ---------------- 協調器 ---------------- */

export interface ModeScrollSyncHost {
  /** 開關（typography.modeScrollSync，默認 true）；false → 完全不走同步路徑 */
  isEnabled(): boolean;
  /** 取 leaf 的 markdown view 側資訊（main.ts 提供真實實作；測試可注入） */
  getView(leaf: unknown): {
    view: {
      getMode?: () => string;
      containerEl?: HTMLElement | null;
      editor?: SyncEditorLike | null;
    } | null;
  } | null;
  /** 分頁 goto：由 main.ts 從 readerPagedHandles 取 handle.goto 注入；無 → null */
  getPagedGoto(leaf: unknown): ((n: number) => void) | null;
}

interface PendingSwitch {
  fromMode: "source" | "preview" | "paged";
  anchor: ModeScrollAnchor;
}

/**
 * 建立 leaf 級同步器。main.ts 在每個 markdown leaf 上掛一個：
 *   beforeSwitch(leaf) 在「模式切換前」呼叫（DOM 還在時提取錨）；
 *   afterSwitch(leaf) 在切換後呼叫（輪詢等渲染就緒再恢復）。
 */
export function createModeScrollSync(host: ModeScrollSyncHost) {
  /** per-leaf 待恢復的錨（鍵：leaf 物件引用） */
  const pending = new Map<unknown, PendingSwitch>();
  /** per-leaf 進行中的 pollRestore 取消句柄（鍵：leaf 物件引用） */
  const activePolls = new Map<unknown, () => void>();
  /**
   * 清除 leaf 的所有同步狀態（pending 錨＋進行中輪詢）。
   * 在 afterSwitch finally、同 leaf 重入、pollRestore 結束時呼叫；
   * 防止 afterSwitch 未被呼叫（如切換失敗／leaf 關閉）時 Map 條目永久殘留。
   * pending 的鍵是強引用 leaf 物件——配合 cancelLeaf，main.ts 在 leaf unload/
   * close 路徑上呼叫本函式即可讓條目不累積（最小侵入，未改鍵結構）。
   */
  function cancelLeaf(leaf: unknown): void {
    pending.delete(leaf);
    const cancel = activePolls.get(leaf);
    if (cancel) {
      try { cancel(); } catch { /* swallow */ }
      activePolls.delete(leaf);
    }
  }

  /** 供 main.ts 攔截點呼叫：切換前提取當前錨（DOM 還在時） */
  function beforeSwitch(leaf: unknown): void {
    try {
      if (!host.isEnabled()) return;
      // v0.3.242（審計低修）：斷連 leaf 自動清掃——leaf 經官方內部路徑（工作區
      // 重組/swap）關閉而未觸發 main.ts 的 cancelLeaf 攔截時，pending/activePolls
      // 以 leaf 強引用為鍵殘留阻礙 GC。此處對已斷連的殘留條目順手清掃（量小）。
      for (const k of Array.from(pending.keys())) {
        const v = host.getView(k);
        const ce = v?.view?.containerEl;
        if (ce && !ce.isConnected) { pending.delete(k); const c = activePolls.get(k); if (c) { try { c(); } catch { /* swallow */ } activePolls.delete(k); } }
      }
      // 同 leaf 重入：取消上一輪還在跑的輪詢，避免舊錨覆蓋新錨
      const prev = activePolls.get(leaf);
      if (prev) { try { prev(); } catch { /* swallow */ } activePolls.delete(leaf); }
      const w = host.getView(leaf);
      const view = w?.view;
      if (!view) return;
      const mode = detectViewMode(view);
      if (!mode) return;
      let anchor: ModeScrollAnchor | null = null;
      if (mode === "source") anchor = captureEditorAnchor(view.editor ?? null);
      else if (mode === "preview") {
        const preview = view.containerEl?.querySelector(".markdown-preview-view") as HTMLElement | null;
        anchor = capturePreviewAnchor(preview);
      } else {
        const reading = view.containerEl?.querySelector(".markdown-reading-view") as HTMLElement | null;
        anchor = capturePagedAnchor(reading);
      }
      if (!anchor) return;
      pending.set(leaf, { fromMode: mode, anchor });
    } catch { /* 錨提取失敗：放棄同步，切換照常 */ }
  }

  /** 供 main.ts 攔截點呼叫：切換後輪詢恢復 */
  function afterSwitch(leaf: unknown): void {
    // 取走並清掉 pending 條目；無論後續成功／失敗／拋錯，輪詢結束（probe 真、
    // 拋錯、超時）都會觸發 onDone → cancelLeaf 清掉 poll 句柄；同 leaf 下一輪
    // beforeSwitch 也會先清。若 afterSwitch 本身拋錯，finally 仍清理。
    try {
      const job = pending.get(leaf);
      pending.delete(leaf);
      if (!job) return;
      // lilium 的分頁接管在 setViewState(preview) 之後才完成（preview→paged
      // 過渡，真機實測 ~600ms 內發生）。若恢復在過渡模式上執行（如把滾動做到
      // 連續 preview 上），接管完成後位置會被頁碼記憶蓋掉。因此 probe 只在
      // 「模式穩定」後恢復：連續兩輪偵測到同一目標模式才動作。
      let lastSeen: string | null = null;
      let pollFinished = false;
      const cancel = pollRestore(() => {
        try {
          if (!host.isEnabled()) return true; // 開關被關：放棄
          const w = host.getView(leaf);
          const view = w?.view;
          if (!view) return false;
          const mode = detectViewMode(view);
          // mode null＝過渡中類型偵測不出（leaf 未掛完）→ 續等；fromMode 回 false 續等、
          // 其它真實模式（非過渡又非目標）放棄（return true 停輪詢）。
          if (mode === null) return false;
          if (mode === job.fromMode) return false;
          if (mode !== lastSeen) { lastSeen = mode; return false; } // 過渡中：續等
          // 目標模式渲染就緒偵測＋恢復
          if (mode === "source") {
            return restoreEditorAnchor(view.editor ?? null, job.anchor);
          }
          if (mode === "preview") {
            const preview = view.containerEl?.querySelector(".markdown-preview-view") as HTMLElement | null;
            return restorePreviewAnchor(preview, job.anchor);
          }
          const reading = view.containerEl?.querySelector(".markdown-reading-view") as HTMLElement | null;
          const goto = host.getPagedGoto(leaf);
          if (!goto) return false; // 分頁 handle 尚未就緒，續等
          return restorePagedAnchor(reading, job.anchor, goto);
        } catch {
          return true; // 恢復拋錯：停止輪詢（零回歸）
        }
      }, {
        // 輪詢結束（恢復／拋錯／超時／取消）時清掉句柄，Map 不殘留
        onDone: () => {
          pollFinished = true;
          activePolls.delete(leaf);
        },
      });
      // pollRestore 同步首輪即結束時 onDone 先於 set 執行——不殘留失效句柄
      if (!pollFinished) activePolls.set(leaf, cancel);
    } catch { /* swallow */ } finally {
      // afterSwitch 拋錯（如 host.getView 拋出）也不留 pending 條目
      pending.delete(leaf);
    }
  }

  return { beforeSwitch, afterSwitch, cancelLeaf };
}

export type ModeScrollSync = ReturnType<typeof createModeScrollSync>;
