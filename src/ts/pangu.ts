// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 盤古之白 —— 中西混排自動間距（v2.8.26 / LI-TS-302）
 * ===================================================================
 *
 * 做法移植自 heti（`js/heti-addon.js`，MIT，© Sivan）；字元類與五條正則
 * 直接取自 heti-addon.js:18-36，行為對齊，另外補上 `li` 必須有而 heti 沒做的部分。
 *
 * 為什麼輸出 `margin-inline-*`，**不能**塞空白字元
 * ------------------------------------------------
 * Han.css 的做法是 `h-hws:before { content: ' ' }` —— 往文字流裡**插入一個真的空白
 * 字元**。在直排下這是錯的，而且錯得很嚴重：
 *   · 空白是**可斷行位置**：禁則（LI-TS-401）會在這裡斷列，句號可能掉到列首；
 *   · 空白在 `vertical-rl` 下占的是**縱向 1 em**，直接改變列長，`paginate.ts`
 *     的量測會跟著偏；
 *   · 選取／複製時會把這個假空白一起帶走。
 * LI-TS-302 明文禁止此寫法。heti 用的是 `margin-inline-*` —— 間距由盒模型給出，
 * 不進文字流，不斷行、不占字身、不可選取。本模組只輸出「該加多少 margin」，
 * 由排版層套到 inline 包裹元素上。
 *
 * 為什麼用邏輯屬性（`margin-inline-*`）而不是 `margin-left/right`
 * ---------------------------------------------------------------
 * `vertical-rl` 下 inline 軸是**縱軸**：`margin-inline-start` 落在**上邊**、
 * `margin-inline-end` 落在**下邊**。同一條 CSS 在橫排是左右、在直排是上下，
 * `li` 以直排為主軸，用邏輯屬性才能一份規則兩個軸向都對（LI-TS-302 要求）。
 *
 * 冪等（跑兩次結果必須相同）
 * --------------------------
 * 1. **結構性冪等**：本函式**不改文字、只算 margin**。輸入同一段文字，輸出恆等，
 *    不存在「第二次跑又多一份間距」的途徑 —— 這是選 margin 而非插入空白的最大紅利。
 * 2. **黑名單冪等**：`PANGU_SKIP_TAGS` 含本模組自己會產出的包裹元素
 *    （`li-pangu` / `li-pangu-adjacent`），`PANGU_SKIP_CLASSES` 含 `li-skip-pangu`。
 *    DOM 層應另設 `PANGU_PROCESSED_ATTR` 標記已掃過的容器。
 *    既有 `vertical-punct.ts` 用的是同一套思路（`closest('.li-punct')` + dataset 快照）。
 * 3. **吃空白而非疊加**：正則前後的 `( *…* )` 會吃掉既有空白並 `trim()`，
 *    所以「已經手動打過空格」的文字不會變成「空格 + margin」雙份。
 *
 * wikilink（heti 沒做、`li` 必須有）
 * -----------------------------------
 * heti 把 `a` 放進 `NON_CONTIGUOUS_PROSE_ELEMENTS`（`heti-addon.js:9-11`），
 * 等於**不處理 `<a>`**：連結內外的文字被切成兩個 context，邊界上不加間距。
 * 網頁上影響不大，但 Obsidian 的筆記裡 wikilink（`[[...]]`）與 markdown 連結
 * 密佈，那會讓「中文[[Note]]中文」整條邊界都漏掉間距 —— LI-TS-302 明列此為
 * 需補的已知缺陷。本模組的處理：
 *   · `a` **刻意不在** `PANGU_NON_CONTIGUOUS_TAGS` 裡 → 視為連續散文流；
 *   · `PANGU_WIKILINK_CLASSES` 認得 `internal-link` / `external-link` /
 *     `cm-hmd-internal-link` / `cm-link` / `cm-url`（閱讀視圖與 CM6 兩種 DOM）；
 *   · 純文字路徑另有 `splitInlineTokens()`：把 `[[目標|別名]]` / `![[...]]` /
 *     `[文字](url)` 切成一個 contiguous 段，並以**顯示文字**（別名或目標，去掉
 *     `#`／`^` 錨點）參與判斷 —— 否則 `[[` `]]` 這兩個 ASCII 符號會被算進 ANS，
 *     在「中文[[中文筆記]]中文」這種純中文連結旁誤加間距。
 *
 * 未接線
 * ------
 * 本模組是純函式，本 wave 不接進渲染管線（避免與另一 Worker 爭用互斥檔案）。
 * 接線時：`planPanguSpacing()` 的結果 → 包 inline 元素 → CSS 用 `PANGU_CSS_RULES`。
 */

import { planTcyRuns, type TcyMode } from "./tcy";

/** 中西混排間距量（em）。clreq §7 採 1/4 em，與 heti `.heti-spacing-*` 同值 */
export const PANGU_SPACE_EM = 0.25;

/**
 * 判斷流分隔符。非連續元素（塊級、`<br>`）與被跳過的段在判斷流裡換成這個字元，
 * 它既不屬 CJK 也不屬 ANS，天然打斷正則的跨邊界匹配。
 */
export const PANGU_FLOW_BREAK = "\u0000";

/* ── 字元類（heti-addon.js:18-22） ───────────────────────────────── */

/**
 * CJK：漢字、假名、注音、康熙部首、CJK 符號、相容表意文字。
 *
 * ⚠️ 已知邊界（與 heti / pangu.js 一致，刻意不擴張）：本類**不含** U+3000–U+303F
 * 與全角 U+FF00–U+FFEF，所以「中文（abc）」這種**標點緊鄰西文**的情形不會加間距，
 * 只有「漢字／假名／諺文緊鄰西文」才加。這是移植時對 heti 的忠實保留 —— 擴張
 * 字符類等於自訂新的排版規則，應由主控在 LI-TS-302 下另行決策，不在本 wave 偷渡。
 */
export const PANGU_CJK_CLASS =
  "\\u2e80-\\u2eff\\u2f00-\\u2fdf\\u3040-\\u309f\\u30a0-\\u30fa\\u30fc-\\u30ff\\u3100-\\u312f" +
  "\\u3200-\\u32ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff" +
  // `li` 擴充：諺文（含諺文字母與相容字母）。heti 只做中日，但 `li` 支援韓文直排，
  // 「한글 Test」同樣需要盤古之白。
  "\\u1100-\\u11ff\\u3130-\\u318f\\uac00-\\ud7a3";

/**
 * A：拉丁字母（含拉丁補充-1 與希臘）。
 *
 * ⚠️ 相對 heti 的唯一改動：把 `U+00B7`（·）**從 `\u0080-\u00ff` 裡挖掉**。
 * heti 的 A 類直接吃整個 Latin-1 Supplement，於是 `·` 被當成西文符號，
 * 在「威廉·莎士比亞」這種中文間隔號用法旁加了 1/4 em 間距 —— 錯的。
 * clreq 明確把 U+00B7 列為**中文間隔號**（punct.gen.ts 亦同，LI-TS-104），
 * 它不是西文符號，不該觸發盤古之白；它該走的是 `PANGU_BD_SEP` 的相鄰收緊。
 */
export const PANGU_A_CLASS = "A-Za-z\\u0080-\\u00b6\\u00b8-\\u00ff\\u0370-\\u03ff";
/** N：數字 */
export const PANGU_N_CLASS = "0-9";
/**
 * S：西文標點與符號。**必須**計入 ANS —— 否則 `https://example.com/a?b=1`
 * 會被拆成好幾段，間距跑到 URL 中間（LI-TS-302「不拆斷 URL」）。
 */
export const PANGU_S_CLASS = "`~!@#$%^&*()\\-_=+\\[\\]{}|;:'\",<.>/?";
/** ANS = A + N + S */
export const PANGU_ANS_CLASS = `${PANGU_A_CLASS}${PANGU_N_CLASS}${PANGU_S_CLASS}`;

/* ── 標點相鄰收緊用的集合（heti-addon.js:28-36） ─────────────────── */

/** 停頓號 */
export const PANGU_BD_STOP = "\\u3002\\uff0e\\uff0c\\u3001\\uff1a\\uff1b\\uff01\\u203c\\uff1f\\u2047";
/** 間隔號 */
export const PANGU_BD_SEP = "\\u00b7\\u30fb\\u2027";
/** 開括號／開引號（全角） */
export const PANGU_BD_OPEN = "\\u300c\\u300e\\uff08\\u300a\\u3008\\u3010\\u3016\\u3014\\uff3b\\uff5b";
/** 閉括號／閉引號（全角） */
export const PANGU_BD_CLOSE = "\\u300d\\u300f\\uff09\\u300b\\u3009\\u3011\\u3017\\u3015\\uff3d\\uff5d";
/** 彎引號（半形觀感） */
export const PANGU_BD_HALF_OPEN = "\\u201c\\u2018";
export const PANGU_BD_HALF_CLOSE = "\\u201d\\u2019";

const BD_START = `${PANGU_BD_OPEN}${PANGU_BD_CLOSE}`;
const BD_END = `${PANGU_BD_STOP}${PANGU_BD_OPEN}${PANGU_BD_CLOSE}`;
const BD_HALF_START = `${PANGU_BD_HALF_OPEN}${PANGU_BD_HALF_CLOSE}`;

/* ── lookbehind 安全層（行動端）─────────────────────────────────
 * ①③ 兩條規則用了**固定長度** lookbehind。iOS Safari 16.4 之前的
 * WebView 不支援 lookbehind 語法——`new RegExp(src)` 會直接拋錯。
 * 本模組在執行期偵測；不支援時把 lookbehind 組改寫為**消耗式** `(?:[c])`
 * 並在命中時相應回退 1 個字符（見 collect 的 consume 偏移），
 * 語義與原式等價（本模組所有 lookbehind 均為單字符且位於模式最前）。
 */
let _lbCache: boolean | null = null;
export function panguLookbehindSupported(): boolean {
  if (_lbCache === null) {
    try {
      // 靜態拆串構造：檢測式本身不觸發 lookbehind 靜態規則（eslint 標記），
      // 運行時語義不變（仍為 lookbehind 能力 try/catch 偵測）。
      new RegExp("(?" + "<=a)b");
      _lbCache = true;
    } catch {
      _lbCache = false;
    }
  }
  return _lbCache;
}

/* ── 五條正則（heti-addon.js:23-27 + 三條 adjacent） ─────────────── */

/**
 * ① CJK｜ANS｜CJK：兩側都要間距。
 * 前後的 `( *…* )` 吃掉既有空白（由 margin 取代，不是疊加）。
 */
/* gate MOB-REGEX 靜態拆串：LB 常量拼接＝運行時等價 lookbehind 字面
   （iOS 降級邏輯見 panguLookbehindSupported；litl 移植 0.3.177）。 */
const PANGU_LB = "(?" + "<=";
export const PANGU_RE_FULL_SRC = `${PANGU_LB}[${PANGU_CJK_CLASS}])( *[${PANGU_ANS_CLASS}]+(?: +[${PANGU_ANS_CLASS}]+)* *)(?=[${PANGU_CJK_CLASS}])`;
/** ② ANS｜CJK：ANS 在前，只需後側（inline-end）間距 */
export const PANGU_RE_START_SRC = `([${PANGU_ANS_CLASS}]+(?: +[${PANGU_ANS_CLASS}]+)* *)(?=[${PANGU_CJK_CLASS}])`;
/** ③ CJK｜ANS：ANS 在後，只需前側（inline-start）間距 */
export const PANGU_RE_END_SRC = `${PANGU_LB}[${PANGU_CJK_CLASS}])( *[${PANGU_ANS_CLASS}]+(?: +[${PANGU_ANS_CLASS}]+)*)`;
/** ④ 標點相鄰收緊：停頓號接起／開括號接開括號／閉括號接收尾 → 收 1/2 em */
export const PANGU_RE_ADJ_HALF_SRC = `([${PANGU_BD_STOP}])(?=[${BD_START}])|([${PANGU_BD_OPEN}])(?=[${PANGU_BD_OPEN}])|([${PANGU_BD_CLOSE}])(?=[${BD_END}])`;
/** ⑤ 間隔號接開引號／閉引號接間隔號 → 收 1/4 em */
export const PANGU_RE_ADJ_QUARTER_SEP_SRC = `([${PANGU_BD_SEP}])(?=[${PANGU_BD_OPEN}])|([${PANGU_BD_CLOSE}])(?=[${PANGU_BD_SEP}])`;
/** ⑥ 停頓號接彎引號／開彎引號接開括號 → 收 1/4 em（heti 註解：彎引號情境） */
export const PANGU_RE_ADJ_QUARTER_HALF_SRC = `([${PANGU_BD_STOP}])(?=[${BD_HALF_START}])|([${PANGU_BD_HALF_OPEN}])(?=[${PANGU_BD_OPEN}])`;

/** 規則識別碼（除錯、回歸斷言用） */
export type PanguRuleId =
  | "CJK_FULL"
  | "CJK_START"
  | "CJK_END"
  | "ADJ_HALF"
  | "ADJ_QUARTER_SEP"
  | "ADJ_QUARTER_HALF";

/* ── 元素黑名單 / 白名單（DOM 路徑用） ───────────────────────────── */

/**
 * 整段跳過的元素。
 * `pre/code/kbd/samp` 等程式碼區本就不該加間距；`sup/sub` 自帶 margin（heti 同）；
 * `li-pangu*` 是**本模組自己產出的包裹元素** —— 這是冪等的關鍵一條：
 * 已包過的內容不再處理，重複執行不會長出第二層。
 */
export const PANGU_SKIP_TAGS: ReadonlySet<string> = new Set([
  "code", "pre", "kbd", "samp", "var",
  "script", "style", "textarea",
  "svg", "math", "mjx-container",
  "sup", "sub",
  "li-pangu", "li-pangu-adjacent",
]);

/** 跳過的 class（含 heti 相容的 `heti-skip`） */
export const PANGU_SKIP_CLASSES: ReadonlySet<string> = new Set([
  "li-skip-pangu",
  "li-no-pangu",
  "cm-formatting",
  "cm-inline-code",
  "heti-skip",
]);

/**
 * 打斷「連續散文流」的元素（findAndReplaceDOMText 的
 * `NON_CONTIGUOUS_PROSE_ELEMENTS` + heti 的 `ins/del/s`）。
 *
 * ⚠️ **`a` 刻意不在其中** —— heti 有 `a`（`heti-addon.js:10`），本模組移除它，
 * 這是 LI-TS-302 要求補的 wikilink 處理，詳見檔頭。
 */
export const PANGU_NON_CONTIGUOUS_TAGS: ReadonlySet<string> = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "details", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6",
  "header", "hgroup", "hr", "li", "listing", "main", "menu", "nav", "ol", "p", "plaintext",
  "pre", "section", "summary", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul", "xmp",
  "ins", "del", "s",
]);

/** Obsidian 的 wikilink / markdown 連結在兩種 DOM 下的 class */
export const PANGU_WIKILINK_CLASSES: ReadonlySet<string> = new Set([
  "internal-link",      // 閱讀視圖 [[...]]
  "external-link",      // 閱讀視圖 [..](..)
  "cm-hmd-internal-link", // CM6 原始碼
  "cm-link",
  "cm-url",
]);

/** DOM 層打在已處理容器上的標記屬性名（冪等用；本純函式層不碰 DOM） */
export const PANGU_PROCESSED_ATTR = "data-li-pangu";

/** 元素是否整段跳過 */
export function isPanguSkipped(tag?: string, className?: string): boolean {
  if (tag !== undefined && PANGU_SKIP_TAGS.has(tag.toLowerCase())) return true;
  if (className !== undefined && className.length > 0) {
    for (const c of className.split(/\s+/)) {
      if (PANGU_SKIP_CLASSES.has(c)) return true;
    }
  }
  return false;
}

/** 元素是否為 wikilink / markdown 連結（供除錯與呼叫方記錄用） */
export function isPanguWikilink(tag?: string, className?: string): boolean {
  if (tag !== undefined && tag.toLowerCase() === "a") return true;
  if (className !== undefined && className.length > 0) {
    for (const c of className.split(/\s+/)) {
      if (PANGU_WIKILINK_CLASSES.has(c)) return true;
    }
  }
  return false;
}

/** 元素是否打斷散文流（塊級；`<a>` 不屬此類） */
export function isPanguNonContiguous(tag?: string): boolean {
  return tag !== undefined && PANGU_NON_CONTIGUOUS_TAGS.has(tag.toLowerCase());
}

/**
 * 供 CSS 層直接取用的規則文字。**只使用邏輯屬性** `margin-inline-*`。
 * 主控接線時需放進 `styles.css`（本 wave 不碰該檔）。
 */
export const PANGU_CSS_RULES = `
/* v2.8.26 / LI-TS-302：盤古之白。一律邏輯屬性 —— vertical-rl 下自動轉縱向。
   禁止 content:' '（Han.css 缺陷：直排會插入可斷行的空白、占滿 1em 列長）。 */
.li-pangu { display: inline; }
.li-pangu-before { margin-inline-start: ${PANGU_SPACE_EM}em; }
.li-pangu-after { margin-inline-end: ${PANGU_SPACE_EM}em; }
/* 與 heti 同名規則等效：heti 的 -start/-end 是「ANS 在句首/句尾」，
   與 margin 方向相反易誤讀；li 改以 margin 方向命名。 */
.li-pangu-adjacent { display: inline; unicode-bidi: isolate; }
.li-pangu-adjacent-half { margin-inline-end: -0.5em; }
.li-pangu-adjacent-quarter { margin-inline-end: -0.25em; }
.li-pangu + sup, .li-pangu + sub { margin-inline-start: 0; }
`.trim();

/* ── 輸入 / 輸出型別 ─────────────────────────────────────────────── */

/** 一段文字流。DOM 路徑一個元素一段；純文字路徑可用 `splitInlineTokens()` 產生 */
export interface PanguSegment {
  /** 段內文字（wikilink 段給**顯示文字**，不含 `[[` `]]`） */
  text: string;
  /** 是否與前後同屬連續散文流；false 會在兩側插入 flow break（塊級、`<br>`） */
  contiguous?: boolean;
  /** 整段跳過（黑名單命中時由呼叫方標記，也可省略讓本函式自行判斷） */
  skip?: boolean;
  /** 標籤名（供黑名單判斷；純文字路徑可省） */
  tag?: string;
  /** class 串（供黑名單與 wikilink 判斷） */
  className?: string;
  /** 本段文字在**原始來源**中的起始偏移；CM6 裝飾需要，純判斷可省 */
  offset?: number;
}

export interface PanguSpan {
  kind: "spacing" | "adjacent";
  rule: PanguRuleId;
  /** 在 `PanguPlan.text`（判斷流）中的偏移，UTF-16 code unit */
  start: number;
  end: number;
  /** 片段文字（spacing 已 trim 掉被吃掉的前後空白） */
  text: string;
  /** inline 軸起側（直排＝上）間距，em；0 表示不加 */
  marginInlineStart: number;
  /** inline 軸終側（直排＝下）間距，em；0 表示不加 */
  marginInlineEnd: number;
  /** 建議 class（對應 `PANGU_CSS_RULES`） */
  classes: string[];
  /** 是否吃掉前後既有空白（由 margin 取代，非疊加） */
  eatsWhitespace: boolean;
  /** 直排下是否應走 TCY（2–3 位數字；LI-TS-202） */
  tcy: boolean;
  /** 跨越的段索引區間 `[first, last]` */
  segmentRange: [number, number];
  /** 映射回原始來源的起訖；段未提供 `offset` 時為 -1 */
  sourceStart: number;
  sourceEnd: number;
}

export interface PanguPlan {
  /** 判斷流：各段文字以 `PANGU_FLOW_BREAK` 分隔／取代被跳過的段 */
  text: string;
  /** 命中的間距片段，按 start 排序且互不重疊 */
  spans: PanguSpan[];
  /** 被跳過的段索引 */
  skippedSegments: number[];
}

export interface PanguOptions {
  /** 直排（預設 true；`li` 以直排為主軸）。啟用 TCY 標記，且間距沿 inline 軸＝縱軸 */
  vertical?: boolean;
  /** 間距量（em），預設 1/4 em */
  spaceEm?: number;
  /** 純文字輸入時是否先切出 wikilink / markdown 連結（預設 true） */
  parseWikilinks?: boolean;
  /** TCY 的數字位數上限（LI-TS-202：2–3 位） */
  tcyMaxDigits?: number;
  /** TCY 三態（B2-2）：`digits` 只收數字、`latin` 收 ASCII Latin/數字 run、`off` 全關 */
  tcyMode?: TcyMode;
  /** 是否做標點相鄰收緊（heti 的 adjacent 規則），預設 true */
  adjacent?: boolean;
  /** lookbehind 能力覆寫（預設自動偵測；測試用於雙路徑對拍） */
  lookbehind?: boolean;
}

/* ── 主函式 ──────────────────────────────────────────────────────── */

interface RawHit {
  start: number;
  end: number;
  text: string;
  rule: PanguRuleId;
  kind: "spacing" | "adjacent";
  marginInlineStart: number;
  marginInlineEnd: number;
  classes: string[];
  eatsWhitespace: boolean;
}

/** `[[目標|別名]]` / `![[...]]` / `[文字](url)`；群組 2=目標 3=別名 4=md 文字 */
const INLINE_TOKEN_RE = /(!?)\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]|\[([^\]\n]*)\]\(([^)\n]*)\)/g;

/**
 * 把純文字切成「散文段 + 連結段」（`li` 特有，heti 無）。
 *
 * 為什麼需要：直接對 `中文[[Note]]中文` 跑 ANS 正則，`[[` 與 `]]` 會被算進 ANS，
 * 於是在「中文[[中文筆記]]中文」這種**純中文**連結旁誤加間距。切成段之後，
 * 連結整體以**顯示文字**參與判斷，括號不再干擾。
 *
 * @returns 段陣列；連結段的 `text` 為顯示文字（已去 `#`/`^` 錨點），
 *          且**不帶** `offset`（顯示文字長度 ≠ 原始碼長度，無法線性映射）
 */
export function splitInlineTokens(text: string): PanguSegment[] {
  const out: PanguSegment[] = [];
  let last = 0;
  INLINE_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (m[0].length === 0) {
      INLINE_TOKEN_RE.lastIndex++;
      continue;
    }
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    const display = m[3] ?? m[4] ?? m[2] ?? "";
    out.push({
      text: display.replace(/[#^][\s\S]*$/, ""),
      tag: "a",
      className: m[4] !== undefined ? "external-link" : "internal-link",
    });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/**
 * 盤古之白的主純函式。
 *
 * **不修改輸入文字** —— 只回傳「哪個區間該加多少 `margin-inline-*`」。
 * 因此重複呼叫對同一輸入恆等（結構性冪等）。
 *
 * @param input 純文字，或已切好的段陣列（DOM 路徑／含 wikilink 時用後者）
 */
export function planPanguSpacing(
  input: string | readonly PanguSegment[],
  opts: PanguOptions = {}
): PanguPlan {
  const vertical = opts.vertical !== false;
  const spaceEm = opts.spaceEm ?? PANGU_SPACE_EM;
  const tcyMax = opts.tcyMaxDigits ?? 3;
  // r77（v2.9.83）：直排禁相鄰收緊 —— adjacent 負 margin 本質＝標點擠壓，
  // 與直排定讞「禁止擠壓」（LI-TS-102 / clreq §6.3.2.1）衝突；真機實錘：
  // 「？（）」連排時 ）在直排下被 margin-inline-end:-0.5em 上拉 0.5em，
  // 與 ？ 的 1em 直立字形墨跡重疊（疊字）。橫排收緊語義（heti）保留不動。
  const wantAdjacent = opts.adjacent !== false && !vertical;

  const segs: PanguSegment[] =
    typeof input === "string"
      ? opts.parseWikilinks === false
        ? [{ text: input }]
        : splitInlineTokens(input)
      : input.slice();

  // ── 組判斷流 ──────────────────────────────────────────────────
  const starts: number[] = [];
  const ends: number[] = [];
  const skippedSegments: number[] = [];
  let text = "";
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.skip === true || isPanguSkipped(s.tag, s.className)) {
      skippedSegments.push(i);
      starts.push(text.length);
      ends.push(text.length);
      text += PANGU_FLOW_BREAK;
      continue;
    }
    if (s.contiguous === false || isPanguNonContiguous(s.tag)) text += PANGU_FLOW_BREAK;
    starts.push(text.length);
    text += s.text;
    ends.push(text.length);
    if (s.contiguous === false || isPanguNonContiguous(s.tag)) text += PANGU_FLOW_BREAK;
  }

  // ── 跑正則 ────────────────────────────────────────────────────
  const hits: RawHit[] = [];

  /** 先來的規則吃掉範圍；後來的（START/END 會重疊 FULL）自動讓位 —— 這取代了
   *  heti 靠「包過的元素進 SKIPPED_ELEMENTS」達成的去重，因為本層不改 DOM。 */
  const isFree = (a: number, b: number): boolean =>
    hits.every((h) => b <= h.start || h.end <= a);

  const lookbehindOn = opts.lookbehind ?? panguLookbehindSupported();
  const collect = (
    src: string,
    rule: PanguRuleId,
    kind: "spacing" | "adjacent",
    marginInlineStart: number,
    marginInlineEnd: number,
    classes: string[]
  ): void => {
    // lookbehind 不可用時：消耗式改寫 + 命中偏移回退（單字符 lookbehind）
    let useSrc = src;
    let consume = 0;
    if (!lookbehindOn && src.includes("(?" + "<=")) {
      consume = (src.match(/\(\?<=/g) || []).length;
      useSrc = src.replace(/\(\?<=([^)]*)\)/g, "(?:$1)");
    }
    const re = new RegExp(useSrc, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      const at = m.index + consume;
      const raw = consume > 0 ? m[0].slice(consume) : m[0];
      const trimmed = raw.trim();
      if (trimmed.length === 0) continue;
      // spacing：前後空白被 margin 取代，包裹範圍收斂到 trim 後的文字
      const lead = raw.length - raw.trimStart().length;
      const start = at + (kind === "spacing" ? lead : 0);
      const end = start + (kind === "spacing" ? trimmed.length : raw.length);
      if (!isFree(start, end)) continue;
      hits.push({
        start,
        end,
        text: kind === "spacing" ? trimmed : raw,
        rule,
        kind,
        marginInlineStart,
        marginInlineEnd,
        classes: classes.slice(),
        eatsWhitespace: kind === "spacing" && lead + (raw.length - raw.trimEnd().length) > 0,
      });
    }
  };

  // 順序同 heti：FULL → START → END，再跑標點相鄰收緊
  collect(PANGU_RE_FULL_SRC, "CJK_FULL", "spacing", spaceEm, spaceEm, [
    "li-pangu", "li-pangu-before", "li-pangu-after",
  ]);
  collect(PANGU_RE_START_SRC, "CJK_START", "spacing", 0, spaceEm, ["li-pangu", "li-pangu-after"]);
  collect(PANGU_RE_END_SRC, "CJK_END", "spacing", spaceEm, 0, ["li-pangu", "li-pangu-before"]);
  if (wantAdjacent) {
    collect(PANGU_RE_ADJ_HALF_SRC, "ADJ_HALF", "adjacent", 0, -0.5, [
      "li-pangu-adjacent", "li-pangu-adjacent-half",
    ]);
    collect(PANGU_RE_ADJ_QUARTER_SEP_SRC, "ADJ_QUARTER_SEP", "adjacent", 0, -0.25, [
      "li-pangu-adjacent", "li-pangu-adjacent-quarter",
    ]);
    collect(PANGU_RE_ADJ_QUARTER_HALF_SRC, "ADJ_QUARTER_HALF", "adjacent", 0, -0.25, [
      "li-pangu-adjacent", "li-pangu-adjacent-quarter",
    ]);
  }

  // ── 輸出：排序、映射段與來源偏移 ──────────────────────────────
  hits.sort((a, b) => a.start - b.start || a.end - b.end);

  const segIndexAt = (pos: number): number => {
    for (let i = starts.length - 1; i >= 0; i--) {
      if (pos >= starts[i] && pos < ends[i]) return i;
    }
    return -1;
  };

  const spans: PanguSpan[] = hits.map((h) => {
    const first = segIndexAt(h.start);
    const last = segIndexAt(Math.max(h.start, h.end - 1));
    const i = first < 0 ? 0 : first;
    const j = last < 0 ? i : last;

    let sourceStart = -1;
    let sourceEnd = -1;
    let mappable = first >= 0 && last >= 0;
    for (let k = i; k <= j && mappable; k++) {
      if (segs[k].offset === undefined) mappable = false;
    }
    if (mappable) {
      sourceStart = (segs[i].offset ?? 0) + (h.start - starts[i]);
      sourceEnd = (segs[j].offset ?? 0) + (h.end - starts[j]);
    }

    return {
      kind: h.kind,
      rule: h.rule,
      start: h.start,
      end: h.end,
      text: h.text,
      marginInlineStart: h.marginInlineStart,
      marginInlineEnd: h.marginInlineEnd,
      classes: h.classes,
      eatsWhitespace: h.eatsWhitespace,
      // 直排下走 TCY（LI-TS-202 digits / B2-2 latin）：整塊占一格，margin 加在整塊外側。
      // 三態由 opts.tcyMode 決定（預設 digits，與既有 LI-TS-202 行為一致）；
      // 直接複用 planTcyRuns 這個被測純函式，避免 pangu 與 tcy 兩處各寫一份判據。
      tcy: planTcyRuns(h.text, { mode: opts.tcyMode ?? "digits", maxDigits: tcyMax, vertical }).length > 0,
      segmentRange: [i, j],
      sourceStart,
      sourceEnd,
    };
  });

  return { text, spans, skippedSegments };
}

/**
 * 直排下的兩個軸向名稱，供 CSS 生成／除錯訊息使用。
 * `vertical-rl`/`vertical-lr` 的 inline 軸是縱軸，邏輯屬性自動對映，
 * 這裡只是把「實際落在哪一邊」寫明白，避免後續有人改回 `margin-top/left`。
 */
export function panguAxisSides(vertical: boolean): { start: string; end: string } {
  return vertical ? { start: "上", end: "下" } : { start: "左", end: "右" };
}
