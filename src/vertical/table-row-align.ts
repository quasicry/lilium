/**
 * v0.3.266：rl 編輯態表格「按欄寬同步」（用戶裁定修訂：窄內容的行不留白）。
 *
 * 0.3.265「全 tr 拉齊最寬帶」被真機否決：欄間內容量差異大時，窄行被迫
 * 撐到最寬＝大量留白，且總寬爆炸（861>420 視窗）。撤回。
 *
 * 真機根因（9453 實例 CDP 實測）：vertical-rl 表格中同一欄的 th 帶厚與
 * td 帶厚不相等（th 38~164 vs td 205）＝表頭欄與表體欄格線不對齊＝
 * 表頭文字「疊到其他列」；各欄互不同步。
 *
 * 修（A 修訂版）：逐「欄」同步——對第 i 欄取 {thead th[i], tbody 各行
 * td[i]} 的最寬 cell，整欄設同同寬。欄格線全對齊、窄欄寬＝自身內容寬
 * （零留白）、總寬＝各欄自然寬之和（不爆）。編輯重建由 widget 級
 * MutationObserver 重入。僅命中 rl 編輯直排，閱讀態/lr 零接觸。
 */

/** 標記：cell 已被本模組同步 */
const ALIGN_MARK = "data-li-col-align";
/** 標記：widget 已掛 observer（防重掛） */
const OBS_MARK = "data-li-col-align-obs";

function isRlVerticalActive(): boolean {
	try {
		return (
			typeof document !== "undefined" &&
			document.body.classList.contains("li-editor-vertical-active") &&
			document.body.classList.contains("li-vert-rl")
		);
	} catch {
		return false;
	}
}

/** 對單一表格逐欄同步寬度。返回是否有改動。 */
function alignTable(table: HTMLTableElement): boolean {
	const headRows = Array.from(table.querySelectorAll<HTMLTableRowElement>("thead tr"));
	const bodyRows = Array.from(table.querySelectorAll<HTMLTableRowElement>("tbody tr"));
	const allRows = [...headRows, ...bodyRows];
	if (allRows.length < 1) return false;
	// 欄數＝各行 cell 數最大值（容錯不齊行）
	let nCols = 0;
	for (const tr of allRows) nCols = Math.max(nCols, tr.children.length);
	if (nCols < 1) return false;
	let changed = false;
	for (let i = 0; i < nCols; i++) {
		// 該欄全部 cell（th+td）取最寬（display:none rect=0 自動排除）
		let max = 0;
		const cells: HTMLElement[] = [];
		for (const tr of allRows) {
			const cell = tr.children[i] as HTMLElement | undefined;
			if (!cell) continue;
			const w = cell.getBoundingClientRect().width;
			if (w > max) max = w;
			cells.push(cell);
		}
		if (max <= 1 || cells.length < 2) continue;
		const px = `${Math.ceil(max)}px`;
		for (const cell of cells) {
			// 只在需要時寫入（減少無謂 style 抖動）
			if (cell.style.width !== px) {
				cell.style.setProperty("width", px, "important");
				cell.style.setProperty("min-width", px, "important");
				cell.setAttribute(ALIGN_MARK, "1");
				changed = true;
			}
		}
	}
	return changed;
}

/** 清理：撤銷同步 inline 樣式＋斷 observer（cleanup 棧語義） */
export function cleanupTableRowAlign(root?: ParentNode): void {
	try {
		const scope = root ?? document;
		for (const cell of Array.from(
			scope.querySelectorAll<HTMLElement>(`[${ALIGN_MARK}]`),
		)) {
			cell.style.removeProperty("width");
			cell.style.removeProperty("min-width");
			cell.removeAttribute(ALIGN_MARK);
		}
		for (const widget of Array.from(
			scope.querySelectorAll<HTMLElement>(`[${OBS_MARK}]`),
		)) {
			const obs = (widget as unknown as Record<string, unknown>).__liColAlignObs;
			if (obs instanceof MutationObserver) obs.disconnect();
			delete (widget as unknown as Record<string, unknown>).__liColAlignObs;
			widget.removeAttribute(OBS_MARK);
		}
	} catch {
		// 清理失敗靜默（teardown 慣例）
	}
}

/** widget 內掛 observer：官方重建/編輯後重入同步（debounce 60ms） */
function observeWidget(widget: HTMLElement): void {
	if (widget.hasAttribute(OBS_MARK)) return;
	widget.setAttribute(OBS_MARK, "1");
	let scheduled = 0;
	const obs = new MutationObserver(() => {
		if (scheduled) return;
		scheduled = window.setTimeout(() => {
			scheduled = 0;
			try {
				if (!widget.isConnected || !isRlVerticalActive()) return;
				applyTableRowAlign();
			} catch {
				// 單次回調失敗隔離
			}
		}, 60) as unknown as number;
	});
	obs.observe(widget, { childList: true, subtree: true });
	(widget as unknown as Record<string, unknown>).__liColAlignObs = obs;
}

/** 全文檔掃描入口：編輯態 rl 直排下全部表格 widget 逐欄同步 */
export function applyTableRowAlign(): void {
	if (!isRlVerticalActive()) return;
	for (const widget of Array.from(
		document.querySelectorAll<HTMLElement>(".cm-table-widget"),
	)) {
		const table = widget.querySelector("table");
		if (!table) continue;
		alignTable(table as HTMLTableElement);
		observeWidget(widget);
	}
}
