// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * vertical-navigate —— 直排模式的跳轉／定位（v0.3.202）
 *
 * 病根：直排下官方大綱（Outline）按「文檔縱向位置」定位——但直排塊軸是物理 x 軸，
 * 官方 scrollIntoView／setPosition 的滾動語義在 writing-mode 變換後錯位；且兩處
 * 虛擬化（編輯態 CM 批次視口 / 閱讀態 preview-virtualizer 離屏卸載）使目標標題
 * 的 DOM 可能不在樹上，跳轉落空。
 *
 * 設計（最小命令版，不建自訂目錄面板）：
 * - 編輯態：命令「跳到上一個／下一個標題」——讀 CM doc 標題行（HeadingCache 語義
 *   直接掃 doc 行前綴），dispatch selectionAndRanges ⇒ CM 自帶 scrollIntoView
 *   （直排下走視覺座標，正確）。CM 虛擬化已被 editor-vertical-viewport 統一出口
 *   接管（小檔整篇、大檔批次）——批次未達目標行時先 rearm 成長再跳。
 * - 閱讀態：preview-virtualizer 新增 reveal(el)——目標段若被卸載，先按快照插回
 *   （sweep 判定基於快照 x，滾動到位後下一輪 sweep 不會再卸它），再 scrollIntoView。
 * - 標題錨點語彙（DECISIONS 決策 8）：一律以標題為定位單位，不碰 block-id。
 */

/**
 * 共享的圍欄感知標題掃描核心（main.ts 跳轉命令與 extractHeadings 消重）。
 * 規則：
 * - 標題判定：^( {0,3}#{1,6})([ 	])——支援行首 0–3 空格縮進標題，level 取 # 數。
 * - 圍欄代碼塊（``` / ~~~ 開閉行）內的行不作標題判定。
 */
function scanHeadings(lines: string[]): Array<{ line: number; text: string; level: number }> {
	const out: Array<{ line: number; text: string; level: number }> = [];
	// 圍欄狀態旗標：遇 ```/~~~ 開頭行翻轉；圍欄內行一律跳過標題判定
	let inFence = false;
	for (let i = 0; i < lines.length; i++) {
		const text = lines[i];
		if (/^(```|~~~)/.test(text)) {
			inFence = !inFence;
			continue;
		}
		if (inFence) continue;
		// eslint-disable-next-line no-control-regex -- tab 為標題判定合法分隔（CommonMark）
		const m = /^( {0,3}#{1,6})([ 	])/.exec(text);
		if (m) {
			// v0.3.215：level 只取 # 數——m[1] 含前導空格（( {0,3}#{1,6}) 單 group），
			// 直接 length 會把縮進計入級別（3 空格+##＝5 級＝錯）。
			const level = m[1].replace(/ /g, "").length;
			// eslint-disable-next-line no-control-regex -- tab 為標題判定合法分隔（CommonMark）
			out.push({ line: i, text: text.replace(/^ {0,3}#{1,6}[ 	]*/, ""), level });
		}
	}
	return out;
}

/** 從 CM 文檔提取標題行（行號 0-based）與其文字 */
export function extractHeadings(
	doc: { lines: number; line: (n: number) => { text: string } },
): Array<{ line: number; text: string; level: number }> {
	const lines: string[] = [];
	for (let i = 0; i < doc.lines; i++) lines.push(doc.line(i + 1).text);
	return scanHeadings(lines);
}

/**
 * 從已切分的行陣列提取標題（main.ts jump-prev/next-heading 命令消重入口）——
 * 共享 scanHeadings 圍欄感知核心，與 extractHeadings 語義一致。
 */
export function extractHeadingsFromLines(
	lines: string[],
): Array<{ line: number; text: string; level: number }> {
	return scanHeadings(lines);
}

/** 當前游標行 → 上一個／下一個標題行（0-based；無則 null） */
export function neighborHeading(
	headings: Array<{ line: number }>,
	curLine: number,
	dir: -1 | 1,
): { line: number; text: string; level: number } | null {
	if (dir === -1) {
		// 上一個：游標在標題行上時跳到前一個（含游標行本身則視為「當前」跳過）
		let best: { line: number; text: string; level: number } | null = null;
		for (const h of headings) {
			if (h.line < curLine) best = h as { line: number; text: string; level: number };
		}
		return best;
	}
	for (const h of headings) {
		if (h.line > curLine) return h as { line: number; text: string; level: number };
	}
	return null;
}

/**
 * 直排塊軸幾何的方向因子（v0.3.209 rl 鏡像基建，提案 §4.1/§4.2 共享）。
 *
 * 病根：直排下 preview 沿塊軸＝物理 x 軸推進，但 vertical-rl 下列從右往左推進——
 * ① rect 相對 sizer 的 x 語義反轉（x 越小＝越靠後的列）；② Chrome 規範行為：
 * rl 容器 scrollLeft 為負（起始 0→越捲越負）。lr/rl 共享一套虛擬化/跳轉幾何，
 * 用 dirSign 統一化成「從前緣起算的正推進量」：
 * - lr：dirSign=1，所有公式退化為現值（數學等價→lr 零回歸）；
 * - rl：dirSign=-1，px = dirSign * (el.left - szRect.left)＝從右緣起的推進距離，
 *   docLeft = dirSign * scrollLeft（負值乘 -1 得正推進量）。
 *
 * 判定來源優先序：body `li-vert-rl` class（任務② apply-editor-mode 寫入端契約）
 * → fallback 讀容器 getComputedStyle().writingMode。兩者皆不可得時按 lr（dirSign=1）。
 * @param bodyEl 文檔 body（activeDocument.body）；不可得時傳 null 走 fallback
 * @param container 直排容器（preview-view / sizer 等），供 writingMode fallback
 */
export function verticalDirSign(bodyEl: HTMLElement | null, container: HTMLElement | null): 1 | -1 {
	try {
		if (bodyEl?.classList?.contains("li-vert-rl")) return -1;
		const wm = container ? getComputedStyle(container).writingMode : "";
		if (wm === "vertical-rl") return -1;
	} catch { /* 隔離：判定失敗按 lr 處理 */ }
	return 1;
}
