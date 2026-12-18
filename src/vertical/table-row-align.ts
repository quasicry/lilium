/**
 * v0.3.265：rl 編輯態表格行帶厚度統一（用戶裁定 A）。
 *
 * 根因（9452 實例 CDP 實測＋真機截圖取證）：vertical-rl 表格每一「行」
 * 是一條豎帶從右往左排，帶厚（物理寬）由該行內容自適應——表頭內容少
 * ＝窄帶、表體內容多＝厚帶，帶厚互不相同＝欄格線不對齊。真機三症狀
 * 同源：①表頭帶窄貼右＝「表頭不可見/窄條」②表體厚帶向左溢出＝「左側
 * 多空白列」③編輯時官方重建行帶重算＝表頭文字「疊到其他列」。
 *
 * 修（用戶裁定 A：行帶厚度統一）：量測表格內最寬 tr 帶厚，全部 tr
 * （含 thead）設同寬＝格線全對齊。lilith §5「表格內部 lr 不鏡像」裁定
 * 的鏡像撤回（0.3.264①）已讓表格回穩定態；本修只拉齊帶厚，不改
 * writing-mode、不做間隙位移。
 *
 * 邊界（不能誤傷）：
 * - 僅命中 body.li-editor-vertical-active.li-vert-rl 下的
 *   .cm-table-widget（編輯態表格 widget）；閱讀態/lr 零接觸。
 * - 編輯時官方 table-editor 重建 DOM（editTableCell 嵌套容器）→
 *   MutationObserver 於 widget 內重入對齊；widget 級標記防重掛。
 * - 帶厚動態量測（隨內容/字體變化），不寫死數值。
 * - 窄內容行留白為用戶明示接受（裁定 A 代價）。
 */

/** 標記：tr 已被本模組對齊 */
const ALIGN_MARK = "data-li-row-align";
/** 標記：widget 已掛 observer（防重掛） */
const OBS_MARK = "data-li-row-align-obs";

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

/** 對單一表格：量最寬 tr 帶厚 → 全部 tr 拉齊。返回是否有改動。 */
function alignTable(table: HTMLTableElement): boolean {
	const trs = Array.from(table.querySelectorAll<HTMLTableRowElement>("tr"));
	if (trs.length < 2) return false;
	// 只量有渲染結果的帶（display:none 的 tr rect 為 0，須排除）
	let max = 0;
	for (const tr of trs) {
		const w = tr.getBoundingClientRect().width;
		if (w > max) max = w;
	}
	if (max <= 1) return false;
	const px = `${Math.ceil(max)}px`;
	for (const tr of trs) {
		tr.style.setProperty("width", px, "important");
		tr.style.setProperty("min-width", px, "important");
		tr.setAttribute(ALIGN_MARK, "1");
	}
	return true;
}

/** 清理：撤銷對齊 inline 樣式＋斷 observer（cleanup 棧語義） */
export function cleanupTableRowAlign(root?: ParentNode): void {
	try {
		const scope = root ?? document;
		for (const tr of Array.from(
			scope.querySelectorAll<HTMLElement>(`[${ALIGN_MARK}]`),
		)) {
			tr.style.removeProperty("width");
			tr.style.removeProperty("min-width");
			tr.removeAttribute(ALIGN_MARK);
		}
		for (const widget of Array.from(
			scope.querySelectorAll<HTMLElement>(`[${OBS_MARK}]`),
		)) {
			const obs = (widget as unknown as Record<string, unknown>).__liRowAlignObs;
			if (obs instanceof MutationObserver) obs.disconnect();
			delete (widget as unknown as Record<string, unknown>).__liRowAlignObs;
			widget.removeAttribute(OBS_MARK);
		}
	} catch {
		// 清理失敗靜默（teardown 慣例）
	}
}

/** widget 內掛 observer：官方重建/編輯後重入對齊（debounce 60ms） */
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
	(widget as unknown as Record<string, unknown>).__liRowAlignObs = obs;
}

/** 對單一 widget 執行對齊（供掃描與 observer 復用） */
function alignTableInWidget(widget: HTMLElement): void {
	const table = widget.querySelector("table");
	if (!table) return;
	alignTable(table as HTMLTableElement);
	observeWidget(widget);
}

/** 全文檔掃描入口：編輯態 rl 直排下全部表格 widget 對齊 */
export function applyTableRowAlign(): void {
	if (!isRlVerticalActive()) return;
	for (const widget of Array.from(
		document.querySelectorAll<HTMLElement>(".cm-table-widget"),
	)) {
		alignTableInWidget(widget);
	}
}
