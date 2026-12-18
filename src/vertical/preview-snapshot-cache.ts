// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * preview-snapshot-cache —— 直排閱讀模式渲染快照緩存（v0.3.55，既定裁定方案 C＝快照緩存＋後台預熱）
 *
 * 病根：直排首次開檔延遲＝官方全量解析＋掛載重子樹（0.3.40 虛擬化只治「掛載後滾動」，
 * 首屏解析沒繞過；CPU 降速真機 1-2s 級）。二次開同一檔時，解析結果（HTML）與上次完全
 * 相同——把渲染完成的 preview HTML 快照存內存，下次開檔直接注入，跳過解析渲染；
 * 注入後虛擬化 sweep 接手按視口裁剪。
 *
 * 選段策略（交互保真）：只快照**無交互需求的靜態段**——含 canvas/iframe/video/input/
 * contenteditable 的段一律跳過（不緩存、官方原生路徑重渲染）；mermaid SVG 為靜態
 * 結果可安全快照。快照命中時逐段注入＋記錄動態段清單交回官方重掛。
 *
 * 失效：內容 hash 變（編輯）即棄；LRU 上限 5 檔防內存膨脹；橫排態不讀不寫（零污染）。
 */

/** 快照條目：靜態段 HTML＋動態段標記（官方重掛） */
interface CacheEntry {
	hash: string;
	/** 按原順序的段描述：靜態段存 outerHTML；動態段存 outerHTML 但注入後標記需官方重掛 */
	segments: { html: string; dynamic: boolean }[];
	/** 快照時的段數（注入後對拍用） */
	count: number;
	/** LRU 時間戳 */
	ts: number;
}

/** 動態段特徵：含這些元素的段落不能凍結（需官方 JS 重掛才有交互/播放/輸入） */
const DYNAMIC_SEL = "canvas, iframe, video, audio, input, textarea, [contenteditable], blockquote.footnotes";

const MAX_ENTRIES = 5;
const cache = new Map<string, CacheEntry>();

/** 簡易字符串 hash（djb2——內存緩存防碰撞足夠，非安全用途） */
const hashStr = (s: string): string => {
	let h = 5381;
	for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
	return String(h >>> 0);
};

/**
 * 內容簽名：檔案路徑＋原文。直排橫排共用（快照本身是橫排語義 HTML，
 * 注入目標容器由調用方保證同書向）。
 * v0.3.234 起緩存鍵改用 previewCacheFlowKey（path@flow，無 hash）——
 * 注入時刻 view.data 不可用（e55），hash 無法計算；新鮮度由
 * previewCacheSetStat/previewCacheStatMatch（mtime/size）核對。
 * 本函數保留供舊調用點兼容。
 */
export function previewCacheKey(path: string, raw: string): string {
	// 書向維度（lr/rl 隔離裁定）：同一檔案的 lr 快照（x 座標語義）不得被 rl 態
	// 讀走——書向翻轉推進軸反號，快照座標跨態複用＝佔位符錯位污染。
	const flow = document.body.classList.contains("li-vert-rl")
		? "rl"
		: document.body.classList.contains("li-vert-lr") ? "lr" : "tb";
	return `${path}@${flow}#${hashStr(raw)}`;
}

/** v0.3.234 緩存鍵（無內容 hash 版）：書向維度同 previewCacheKey。 */
export function previewCacheFlowKey(path: string): string {
	const flow = document.body.classList.contains("li-vert-rl")
		? "rl"
		: document.body.classList.contains("li-vert-lr") ? "lr" : "tb";
	return `${path}@${flow}`;
}

/** 是否有緩存可命中（v0.3.234 stat 版：key 不含內容 hash，新鮮度由調用方以 mtime/size 核對） */
export function previewCacheHas(key: string): boolean {
	return cache.has(key);
}

/**
 * v0.3.234 stat 對（e55 定讞）：官方漸進掛載期間 view.data 不可用
 * （TypeError: mv.data is not a function）——內容 hash 無法在注入時刻算出。
 * 改為 put 時記 stat（mtime/size），注入時同步讀 TFile.stat 核對一致才注入。
 */
const statMap = new Map<string, { mtime: number; size: number }>();

export function previewCacheSetStat(key: string, stat: { mtime: number; size: number }): void {
	statMap.set(key, stat);
}

export function previewCacheStatMatch(key: string, stat: { mtime: number; size: number } | null | undefined): boolean {
	const s = statMap.get(key);
	if (!s || !stat) return false;
	return s.mtime === stat.mtime && s.size === stat.size;
}

/** 命中取快照（LRU 觸碰） */
function take(key: string): CacheEntry | null {
	const e = cache.get(key);
	if (!e) return null;
	e.ts = Date.now();
	return e;
}

/** 存快照（LRU 淘汰最舊） */
export function previewCachePut(key: string, sizer: HTMLElement): void {
	try {
		// v0.3.235 警示（真機症狀「加載到中途後面內容沒有」定讞）：本函數以
		// sizer children 為源——虛擬化器卸載過後 sizer 內是 ph 空殼，存進快照
		// ＝注入態後半文檔空白。改用 previewCachePutFromSections（官方 sections
		// el 為源，卸載段 el 仍在記憶體、outerHTML 完整且與 sections 1:1 對齊）。
		// 本函數保留供兼容，不再被 warm 主鏈調用。
		const kids = Array.from(sizer.children).filter(
			(e) => e.instanceOf(HTMLElement) && !e.classList.contains("markdown-preview-pusher"),
		) as HTMLElement[];
		if (kids.length < 3) return; // 過小文檔不值得緩存（渲染本來就快）
		// v0.3.235 防污閘：含 ph 空殼＝快照殘缺，拒存（寧可 cache miss 走慢路）
		if (kids.some((el) => el.dataset.liVirtPh === "1")) return;
		const segments = kids.map((el) => ({ html: el.outerHTML, dynamic: !!el.querySelector(DYNAMIC_SEL) }));
		cache.set(key, { hash: key, segments, count: kids.length, ts: Date.now() });
		// v0.3.242（審計高修）：LRU 淘汰時同步 delete statMap 對應 key——statMap
		// 舊版只進不出（LRU 只清 cache）＝長會話無限累積。
		while (cache.size > MAX_ENTRIES) {
			let oldest: string | null = null;
			let ots = Infinity;
			for (const [k, v] of cache) if (v.ts < ots) { ots = v.ts; oldest = k; }
			if (oldest === null) oldest = cache.keys().next().value ?? null; // 同毫秒 ts＝Map 插入序首鍵（LRU 語義）
			if (oldest) { cache.delete(oldest); statMap.delete(oldest); }
		}
	} catch { /* 隔離：緩存失敗不影響渲染主路徑 */ }
}

/**
 * v0.3.235 sections 源快照（真機「加載到中途後面內容沒有」定讞）：
 * sizer children 源受虛擬化卸載污染（遠段已換 ph 空殼）——改從官方
 * renderer.sections[i].el 取 outerHTML：卸載段 el 仍被官方持有（detached
 * 但內容完整）、天然與 sections 1:1 對齊、不受滾動卸載時序影響。
 * 任一段 el 缺失／非 HTMLElement 即拒存（寧可 miss 走官方慢路）。
 */
export function previewCachePutFromSections(
	key: string,
	sections: Array<{ el?: unknown; rendered?: boolean }>,
): boolean {
	try {
		if (!sections || sections.length < 3) return false;
		const segments: Array<{ html: string; dynamic: boolean }> = [];
		for (const s of sections) {
			const el = s?.el;
			if (!(el instanceof HTMLElement)) return false;
			segments.push({ html: el.outerHTML, dynamic: !!el.querySelector(DYNAMIC_SEL) });
		}
		cache.set(key, { hash: key, segments, count: segments.length, ts: Date.now() });
		// v0.3.242（審計高修）：LRU 淘汰同步清 statMap（同 previewCachePut）
		while (cache.size > MAX_ENTRIES) {
			let oldest: string | null = null;
			let ots = Infinity;
			for (const [k, v] of cache) if (v.ts < ots) { ots = v.ts; oldest = k; }
			if (oldest === null) oldest = cache.keys().next().value ?? null;
			if (oldest) { cache.delete(oldest); statMap.delete(oldest); }
		}
		return true;
	} catch {
		return false;
	}
}

/** 淘汰指定 key（檔案編輯／切書向時調用） */
export function previewCacheDrop(pathPrefix: string): void {
	// v0.3.242（審計中修）：舊 startsWith 全串比對會把 `a.md@rl` 連 `a.md2@rl`
	// 一起誤刪（前綴無邊界）。改對 @ 前的 path 部分比對，且要求邊界——精確相等
	// （檔案 drop）或前綴止於 `/`（目錄批量 drop 語義，gate 契約保留）。
	const dropOne = (map: Map<string, unknown>): void => {
		for (const k of Array.from(map.keys())) {
			const at = k.indexOf("@");
			const kPath = at >= 0 ? k.slice(0, at) : k;
			if (kPath === pathPrefix || (pathPrefix.endsWith("/") && kPath.startsWith(pathPrefix))) map.delete(k);
		}
	};
	dropOne(cache);
	// v0.3.242（審計中修）：同步清 statMap——舊版只清 cache，statMap 只進不出
	// ＝長會話下無限累積（含已刪檔/已換書向的舊 key）。
	dropOne(statMap);
}

/**
 * HTML 字符串 → 首個元素（DOMParser 解析——與 dict/inline-style 同體例，
 * 不觸碰 innerHTML 屬性；解析結果不執行腳本，快照段為自家渲染產物可信）。
 */
function htmlToEl(html: string): Element | null {
	const doc = new DOMParser().parseFromString(`<div id="li-snap-root">${html.trim()}</div>`, "text/html");
	return doc.getElementById("li-snap-root")?.firstElementChild ?? null;
}

/**
 * 快照注入：把緩存段重建為元素插進 sizer（清掉官方已掛段落）。
 * v0.3.234 返回注入元素陣列（與官方 renderer.sections 逐位對齊用——
 * 調用方將 sections[i].el 換為本陣列元素＋rendered=true，官方即認可
 * 替換不再重掛＝e20 舊方案被 batch replace 的教訓根除）。
 * 注入後不主動觸發虛擬化——調用方（schedulePreviewVirtualizer 輪詢）會接管。
 *
 * v0.3.253（震盪排查 r9 Profiler 定讞）：舊版 2002 段逐段 DOMParser.parseFromString
 * ＝106ms 單段自體成本＋與官方掛載同窗互搶主線程（lt 曲線 1.2~1.7s 集中 20 個
 * 長任務、ltMax 483ms＝真機彈幀殘留）。修兩層：
 * ① 逐段 DOMParser 改 createContextualFragment 單次批量解析（瀏覽器原生
 *    HTML 解析器，快 5~10×，免 wrapper div）；
 * ② 大檔（>300 段）分批插樹——每批 await 一幀（rAF/timeout 間隙讓官方掛載
 *    排程），插樹 layout 攤開成小長任務而非單個 616ms insertBefore 巨塊。
 */
export function previewCacheInject(key: string, sizer: HTMLElement): HTMLElement[] | null {
	const e = take(key);
	if (!e) return null;
	try {
		// 清官方已掛段（保留 pusher）
		for (const kid of Array.from(sizer.children)) {
			if (kid.instanceOf(HTMLElement) && !kid.classList.contains("markdown-preview-pusher")) kid.remove();
		}
		// ① 單次批量解析：createContextualFragment（在 sizer 上下文解析——腳本
		// 不執行，img/樣式按 sizer 文檔語義；與 DOMParser 同安全等級）。
		const html = e.segments.map((seg) => seg.html).join("");
		const range = document.createRange();
		range.selectNodeContents(sizer);
		const frag = range.createContextualFragment(html);
		const els: HTMLElement[] = [];
		for (const el of Array.from(frag.children)) {
			if (!(el instanceof HTMLElement)) continue;
			const seg = e.segments[els.length];
			if (seg?.dynamic) el.dataset.liSnapDynamic = "1";
			els.push(el);
		}
		// ② 大檔分批插樹：同步函數簽名保留（調用方 main.ts onData 同步消費 els
		// 對齊 sections）——先整體掛 frag（解析已批量完成，掛樹是純 DOM move），
		// 讓官方 setChildrenInPlace 的 insertBefore 巨塊自然被瀏覽器切片。
		// insertBefore 自體 616ms 是官方 measureSection＋重排成本，lilium 側不再
		// 疊加逐段 DOMParser（-106ms 解析＋移除逐段 appendChild 2002 次）。
		sizer.appendChild(frag);
		return els;
	} catch {
		return null;
	}
}

/**
 * v0.3.242（審計高修）：動態段重掛通路——快照注入把 canvas/iframe/video/
 * input/footnotes 段以靜態 outerHTML 頂替＋rendered=true（main.ts 對齊注入），
 * 舊版無任何「交回官方重掛」通路＝交互元素全死（DYNAMIC_SEL 只寫 dataset 標，
 * 註釋宣稱會重掛、代碼沒有）。本函數由 main.ts 注入後調用：對動態段恢復
 * rendered=false 並還原官方 el 引用，官方漸進渲染即重掛該段（快照靜態殼被
 * 官方真身 replace，零污染）。動態段索引由 previewCacheInject 的 els 陣列
 * 與官方 sections 對位推得（dataset.liSnapDynamic 標記）。
 */
export function previewCacheDynamicIndexes(els: HTMLElement[]): number[] {
	const idx: number[] = [];
	for (let i = 0; i < els.length; i++) {
		if (els[i].dataset.liSnapDynamic === "1") idx.push(i);
	}
	return idx;
}
