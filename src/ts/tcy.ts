// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * 縦中横（TCY / Tate-chū-yoko）的純函式規劃層（v2.8.29 / B2-2）。
 *
 * 來源：bambook `lib/src/engine/line_breaker.dart:139-212` 的 TCY 分組演算法
 * （連續 Latin/數字緩衝 → 長度 ≤ N 且全為 Latin/數字 → 整段作為一個 TCY 塊橫排）。
 * 移植時**修正 bambook 的三缺陷**：
 *
 *  1. **ASCII 括號 `Tu` 死代碼** —— bambook 的 `verticalTransformSet` 登記了 ASCII
 *     `()[]{}` 但永遠走不到 `Tu`。`li` 走 `text-combine-upright`（CSS 原子單位），
 *     不複製該 `verticalTransformSet` 路徑，故本缺陷對 `li` **天然不適用（N/A）**。
 *  2. **希臘／西里爾／阿拉伯誤判** —— bambook 把這些當成可直立 TCY。
 *     `li` 的 `latin` 模式**只收 ASCII `[A-Za-z0-9]`**（刻意排除非 ASCII 文種），
 *     由瀏覽器 `text-orientation: mixed` + UTR #50 處理其朝向，從根迴避誤判。
 *  3. **缺 duty 行尾禁則** —— bambook 的 `flushTcyBuffer` 不理行尾禁則。
 *     `li` 的 TCY 塊是 `text-combine-upright: all` 的**原子 inline 單位**，
 *     斷行由 CSS `line-break`／導出 `paginate.ts` 的 UAX #14 以「整塊」為單位處理，
 *     不會把 TCY 塊從中切開；故本缺陷在 `li` 路徑亦不適用。
 *
 * 本模組**只算「哪些區間該 TCY」**，不碰 DOM、不產生 span——與 `pangu.ts` 的
 * 「只算 margin、不改性文字」紀律一致（Finding A 延伸：測量／序列化單一來源）。
 */

/** TCY 三態：
 * - `off`：完全不做 TCY（由 `tcy: boolean` 主開關承載，此處僅作語意完整）。
 * - `digits`：**2–N 位數字**縦中横（既有 LI-TS-202 行為，預設）。
 * - `latin`：任意長度 **ASCII Latin/數字 run** 縦中横（bambook 風格，含英文單字）。
 */
export type TcyMode = "off" | "digits" | "latin";

export interface TcyPlanOptions {
  /** TCY 模式（預設 `digits`）。 */
  mode?: TcyMode;
  /** 最大 run 長度（含）；小於 2 視為 2。預設 2（一格 em 僅容約 2 個半角字）。 */
  maxDigits?: number;
  /** 是否直排（預設 true；橫排下 TCY 無視覺意義，恆回空）。 */
  vertical?: boolean;
}

const TcyModeSet: ReadonlySet<TcyMode> = new Set(["off", "digits", "latin"]);

/** 該字元是否屬 TCY 緩衝集（按模式）。代理對單位永遠 false（由呼叫方以單位遍歷）。 */
function isTcyChar(cp: string, latin: boolean): boolean {
  if (cp.length !== 1) return false; // 代理對 lead/tail 單位
  const code = cp.charCodeAt(0);
  if (code >= 0xd800 && code <= 0xdfff) return false; // 代理對
  if (latin) return /^[A-Za-z0-9]$/.test(cp);
  return code >= 0x30 && code <= 0x39; // '0'..'9'
}

/**
 * 掃描 `text`，回傳應以 `text-combine-upright: all` 合併的區間（UTF-16 code unit 偏移 `[start, end)`）。
 *
 * - `off` 或橫排 → `[]`。
 * - `digits` → 連續數字 run，長度 ∈ [2, maxDigits]。
 * - `latin`  → 連續 ASCII `[A-Za-z0-9]` run，長度 ∈ [2, maxDigits]（非 ASCII 文種不納入）。
 *
 * 純函式、冪等、無 DOM、可在 Node 單測（鐵律二三端可用）。
 */
export function planTcyRuns(text: string, opts: TcyPlanOptions = {}): Array<[number, number]> {
  const mode: TcyMode = TcyModeSet.has(opts.mode as TcyMode) ? (opts.mode as TcyMode) : "digits";
  const max = Math.max(2, opts.maxDigits ?? 2);
  const vertical = opts.vertical !== false;
  if (!vertical || mode === "off") return [];
  const latin = mode === "latin";
  const runs: Array<[number, number]> = [];
  let start = -1;
  const flush = (end: number) => {
    const len = end - start;
    if (len >= 2 && len <= max) runs.push([start, end]);
  };
  for (let i = 0; i < text.length; i++) {
    if (isTcyChar(text[i], latin)) {
      if (start < 0) start = i;
    } else {
      if (start >= 0) {
        flush(i);
        start = -1;
      }
    }
  }
  if (start >= 0) flush(text.length);
  return runs;
}

/** 便捷：整段文字是否為一個合格 TCY 塊（供 pangu 的逐 span 判定複用）。 */
export function isTcySegment(text: string, opts: TcyPlanOptions = {}): boolean {
  if (text.length < 2) return false;
  return planTcyRuns(text, opts).length > 0;
}
