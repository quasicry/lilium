// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * preview-virtualizer —— 直排閱讀模式虛擬化
 *
 * 病根（CDP 實錘）：Obsidian 官方閱讀模式漸進渲染（視口附近段落才掛載＋離屏卸載，
 * 橫排滾動時節點數 40-519 波動）在直排 writing-mode 變換下失效——全文判「可見」，
 * 一次掛載 4419+ 節點（大文檔），首次載入延遲放大（真機 CPU 降速下 ~10s 級）。
 *
 * 原理：直排下 preview 沿塊軸＝物理 x 軸推進（scrollLeft）。v0.3.209 rl 鏡像：
 * vertical-rl 下列從右往左推進、scrollLeft 為負（Chrome 規範）——幾何全量 dirSign
 * 化（x＝從前緣起算的正推進量；lr 恆 dirSign=1 數學等價＝零回歸，見 vertical-navigate
 * 的 verticalDirSign 與提案 §4.1）。
 * ① snapshot：掛載完成後記錄每個頂層 el-* 段的 offsetLeft（x）與步進寬
 *    （到下一段的 offsetLeft 差；官方段間距 = 內部 p/h 的 margin-block 1rem，
 *    el-* 殼 offsetWidth 不含——步進寬才是真實佈局佔位）。
 * ② sweep：快照 x 在視口緩衝（±2×clientWidth）外→佔位符（同步進寬的空 block）
 *    頂替真節點（真 detach——style/layout/paint 全省）；回到緩衝內→插回原位。
 * ③ 判定一律用快照值（卸載後佈局塌縮不影響判定正確性——原型二版教訓）。
 * ④ 佔位寬用快照步進（原型三版教訓：offsetWidth 不含段間距會塌縮 13%）。
 *
 * 紅燈欄：快照後文檔編輯（閱讀模式不可編輯，風險低）；官方重新渲染（如主題切換）
 * 須重 snapshot——監聽 sizer 子樹重建由 layout-change 驅動重裝兜底。
 */

/** 每個被卸載段的佔位記錄 */
interface VirtEntry {
	ph: HTMLDivElement;
}

/** 視口緩衝倍數：前後各 2 個視口寬 */
import { applyVerticalLsFix } from "./vertical-ls-fix";
import { verticalDirSign } from "./vertical-navigate";

const BUFFER_MULT = 2;

export interface PreviewVirtualizer {
	/** 觸發一次離屏卸載/插回 sweep */
	sweep(): void;
	/** 重新採樣段落幾何（掛載變化後） */
	snapshot(): void;
	/** 拆除：全部插回＋事件解綁 */
	teardown(): void;
	/** 當前卸載段數 */
	detached(): number;
	/** 實例是否失效（安裝時的 preview/sizer 已脫離 DOM） */
	isStale(): boolean;
	/**
	 * v0.3.239（b6 實錘）：安裝時捕獲的檔案路徑。leaf 復用重開檔時 pv/sz
	 * 元素不換新＝isStale 恆 false＝舊實例（連同 ph 佔位鏈）跨檔存活——切檔
	 * 後舊 ph 佔位符留新檔 sizer（39 個空殼實錘、sw 3818→3850）＝佔位鏈
	 * 頂替內容＋座標錯亂＝震盪彈幀。主鏈每輪輪詢對照此值，變化即強制重裝。
	 */
	bornPath(): string | null;
	/**
	 * 直排跳轉定位（v0.3.202）：確保目標段在樹上並滾動到視覺視口。
	 * 目標段被卸載時先按快照強制插回，再 scrollIntoView（直排 writing-mode
	 * 下走視覺座標）。目標不在快照（官方漸進尚未掛載）→ false。
	 */
	reveal(target: HTMLElement): boolean;
}

/**
 * 對一個閱讀模式 leaf 容器安裝虛擬化器。
 * @param leafEl `.workspace-leaf` 元素（內含 .markdown-preview-view）
 * @returns 安裝成功返回 Virtualizer；容器不含 preview（編輯態等）返回 null
 */
export function installPreviewVirtualizer(
	leafEl: HTMLElement,
	opts?: { bornPath?: string | null; renderer?: { renderExtra?: number } | null },
): PreviewVirtualizer | null {
	const pv = leafEl.querySelector(".markdown-preview-view") as HTMLElement | null;
	const sz = leafEl.querySelector(".markdown-preview-sizer") as HTMLElement | null;
	if (!pv || !sz) return null;
	// v0.3.239：出生檔案路徑（跨檔污染判定源，見下方 bornPath 注釋）
	const bornPathIn = opts?.bornPath ?? null;

	// v0.3.238 官方虛擬化帶欺騙（z19 定讞，來回滑動整頁空白最終真兇）：
	// 官方 renderer.updateShownSections 按「垂直累加高度 ±renderExtra×視口高」
	// 判渲染帶——直排下所有段堆在同一垂直位置（水平推進），累加高度遠超帶界
	// ＝官方把帶外 ~90% 段持續 detach（3s 370 段實錘、el 100% 斷連接）＝本
	// 插件帳上真身枯竭＝視口佔位符永無真身可插＝「整頁空白」。修：renderExtra
	// 放大（2000×視口高 ≈ 全檔累加高度）＝官方帶覆蓋全檔＝官方不再 detach
	// 任何段。驗證 z19：maxBlank 990ms→90ms。副作用：官方自身虛擬化在直排
	// 失效（其帶判定本就對直排語義錯誤）＝接受；橫排不裝本虛擬化＝無回歸面。
	// renderer 經 DOM 反查：pv → previewMode 由 main.ts 傳入（安裝點有 leaf.view）
	// ——此處以偵測路徑兜底：window 上 active leaf 反查同 pv。
	// v0.3.242（審計紅燈修）：renderExtra 劫持收斂——①renderer 由 main.ts 安裝點
	// 傳入（不再 getMostRecentLeaf 反查——多 leaf 時可能改到非目標 leaf 的 renderer，
	// 外洩到橫排/其他 leaf）；②安裝時記原值，teardown 還原——舊版永不還原＝插件
	// 停用/切回橫排後官方虛擬化被永久關閉（renderExtra=2000×視口高≈全檔常駐 DOM，
	// 橫排大文檔記憶體與渲染成本暴增；重載插件再劫持另一 leaf）。
	let origRenderExtra: number | null = null;
	try {
		const rend = (opts?.renderer ?? null) as { renderExtra?: number; __liReOrig?: number } | null;
		if (rend && typeof rend.renderExtra === "number") {
			origRenderExtra = rend.renderExtra;
			// v0.3.242（h55/h63 定讞）：還原標記寫在 renderer 對象自體——模式切換
			// 間 renderer 可能換新實例／閉包引用與活躍 leaf 錯位，僅靠閉包還原
			// 實測不可靠；主鏈（main.ts schedule）掃 __liReOrig 對帳兜底。
			rend.__liReOrig = origRenderExtra;
			rend.renderExtra = 2000;
		}
	} catch { /* 隔離：官方 API 變動時靜默降級（退回漸進插回路徑） */ }
	/** v0.3.242：還原官方 renderExtra（teardown 唯一調用點） */
	const restoreRenderExtra = (): void => {
		try {
			const rend = (opts?.renderer ?? null) as { renderExtra?: number; __liReOrig?: number } | null;
			if (rend && origRenderExtra !== null && typeof rend.renderExtra === "number") {
				rend.renderExtra = origRenderExtra;
			}
			if (rend) delete rend.__liReOrig;
		} catch { /* 隔離 */ }
		origRenderExtra = null;
	};

	const ph = new Map<HTMLElement, VirtEntry>();
	// v0.3.78（審計低修 L5）：佔位高度快照化——原硬編 648px 在 editorZoom 300%/
	// 大字級主題下與實際列高不符（插回瞬間版面跳動）；直排塊軸是水平（寬=捲動軸），
	// 高度用段快照 h 還原。
	let snap: Map<HTMLElement, { x: number; w: number; h: number }> | null = null;
	let raf = 0;
	// 拆除旗標：teardown 後（或 leaf 復用重開檔致 sizer 已 detach）不再查詢
	let disposed = false;
	// v0.3.239（b6 實錘）：出生檔案路徑快照——leaf 復用重開檔時 pv/sz 不換新
	//（isStale 恆 false），主鏈輪詢以「當前 view.file.path ≠ bornPath」判跨檔
	// 污染（舊 ph 佔位鏈帶入新檔＝震盪彈幀）並強制重裝。安裝點 view 可得：
	// leafEl 由 main.ts install 傳入，路徑經 containerEl 反查 view 不可靠，
	// 改由 main.ts 以選項注入（installPreviewVirtualizer 第三參）。
	let bornPath: string | null = bornPathIn;
	// v0.3.231 震盪修（真機「震盪、彈幀」定讞）：掛載期（snap.size 仍在成長）
	// sweep 卸載會與官方漸進掛載拉鋸——官方掛段→sweep 卸段→官方再掛→視覺
	// 震盪彈幀（cdp-b21 實錘掛載期末 sweep 即啟動卸載 42 段）。掛載穩定前
	// sweep 只採樣不卸載（mountStable 翻真後放行）。宣告須在 sweep 之前
	//（B42 TDZ 實錘：sweep 首調早於後置 let＝ReferenceError 全滅）。
	let mountStable = false;
	// v0.3.209（提案 §4.1）：直排塊軸方向因子——rl 下 x 語義反轉＋scrollLeft 為負。
	// dirSign 每輪 snapshot/sweep 時重讀（書向可切換，不得安裝時定死）。
	// 快照 x 統一化：x = dirSign * (el.left - szRect.left)——lr 恆為現值（零回歸），
	// rl＝從右緣起算的正推進距離（第一列在最右＝x≈0，越靠後越大）。
	const dirSign = (): 1 | -1 => verticalDirSign(document.body, pv);

	// v0.3.215 推進量幾何修正：v0.3.209 的 sign*(el.left - szRect.left) 在 rl 下
	// 給出負值（CDP 實錘 diff 恆正 0~4058：vertical-rl 首列在最右，sizer rect.left
	// ＝最左邊界，任何段 left − szRect.left 皆 ≥0），與 docLeft（−scrollLeft ≥0）
	// 永不相交→遠端視窗判定恆 off＝萬段佔位鏈衰減紅燈真根因。rl 正推進量
	// ＝從右前緣起算＝szRect.right − elRect.right；lr 數學等價不變。
	const advanceX = (el: Element, szRect: DOMRect, sign: 1 | -1): number =>
		sign === 1
			? el.getBoundingClientRect().left - szRect.left
			: szRect.right - el.getBoundingClientRect().right;

	const snapshot = (): void => {
		// 拆除/失效早退：teardown 後（或 leaf 復用重開檔致 sizer 已 detach）不再查詢
		if (disposed || !sz.isConnected) return;
		// v0.3.43 關鍵修 2：snapshot 改合併式——不得全量重建。舊版每輪 poll 以樹上
		// 非 ph 段重建 next，**已卸載段（不在樹上）條目被剔除**→sweep 遍歷 snapMap
		// 時看不到它們→插回分支永不觸發（0.3.40-0.3.42 紅燈定讞：滾動後視口段
		// 停在佔位符、live 段恆 0-2）。合併式：先繼承舊快照全部條目，再更新樹上段
		// 的最新幾何（掛載中官方漸進新段自動納入）。
		// v0.3.235 排污修（真機「加載到中途後面內容沒有」f21 定讞）：繼承條目
		// 剔除已脫離本 sizer 的 el——leaf 復用重開檔時 pv/sz 元素不換新（isStale
		// false）＝舊實例連同舊 snapMap/ph 記錄被帶入新檔；注入清段後舊 el 全部
		// detach，殘留條目在 sweep 插回分支走「僵屍 ph」路徑被 appendChild 到
		// sizer 尾部＝重複段＋佔位鏈重複累加（f21 實錘 kids 611／scrollWidth
		// -71545 兩代鏈共存）。舊 el 重開後永不會以合法途徑回到樹上（新檔段全
		// 是新 el）＝剔除零風險；樹上卸載段（本檔虛擬化正常態）el 雖 detach 但
		// 有 ph 記錄在樹——須保留（0.3.43 修的語義不變），以 ph 記錄存在為準。
		const inherited = new Map<HTMLElement, { x: number; w: number; h: number }>();
		if (snap) for (const [el, s] of snap) {
			// v0.3.236 語義修正（m3/m7 定讞）：官方 preview 自身虛擬化 remove 的
			// 段 el 仍 isConnected（detached 自 sizer 但引用存活）＝須留帳供
			// sweep 復掛分支插回；只剔真正斷引用的（重開檔換代舊 el）。
			// v0.3.238 語義再修（y1/y3 定讞）：滑動中官方 remove 的 el 實測
			// 100% isConnected=false（x30：370/370）——isConnected 前置條件把
			// 這些段全數剔帳＝sweep 遍歷 snapMap 看不到＝視口 ph 永無真身可插
			// ＝「來回滑動整頁空白」最終真兇。改斷連準則：el 有本插件 ph 記錄
			// （樹上佔位符在帳＝本檔正常卸載態）或 el 仍連通——兩者皆否才剔
			// （重開檔換代舊 el 既無 ph 記錄又斷連，剔除語義不變）。
			if (ph.has(el) || el.isConnected) inherited.set(el, s);
		}
		const merged = new Map<HTMLElement, { x: number; w: number; h: number }>(inherited);
		// v0.3.43 關鍵修：直排下 offsetLeft 語義失真（CDP 實錘 mod-header offL=33 vs
		// rect 內 x=1；offsetParent 是 preview-view 非 sizer）＝快照 x 全錯→sweep
		// off 判定恆真→全卸不插回。改用 getBoundingClientRect 相對 sizer 的 x——
		// ph 佔位鏈保住佈局，rect 可靠。
		// v0.3.209：rl 下 rect left 差語義反轉（x 越小＝越靠後）——乘 dirSign 統一
		// 成「從前緣（rl＝右緣）起算的正推進量」；步進寬取差值絕對值（寬恆正）。
		const sign = dirSign();
		const szRect = sz.getBoundingClientRect();
		const kids = Array.from(sz.children).filter(
			(e) => !(e.instanceOf(HTMLElement) && (e.classList.contains("markdown-preview-pusher") || e.dataset.liVirtPh === "1")),
		) as HTMLElement[];
		kids.forEach((el, i) => {
			const x = advanceX(el, szRect, sign);
			// 步進寬 = 到下一段的推進量差（含段間距）；末段用自身寬＋段距常量 16px（--p-spacing 1rem）
			const step = i < kids.length - 1
				? Math.abs(advanceX(kids[i + 1], szRect, sign) - x)
				: el.getBoundingClientRect().width + 16;
			merged.set(el, { x, w: step, h: el.getBoundingClientRect().height || 648 });
		});
		snap = merged;
	};

	const sweep = (): void => {
		if (!snap) return;
		// v0.3.242（審計中修）：clientWidth=0 防護——leaf 暫時不可見（分屏切換/
		// 摺疊/佈局過渡）時視窗帶塌縮為 0＝全文檔被判帶外＝sweep 一次把全文換成
		// 佔位符（恢復可見後靠輪詢逐步插回＝「切視窗回來整頁空白」）。零尺寸早退。
		if (pv.clientWidth <= 0 || pv.offsetHeight <= 0) return;
		// v0.3.231 掛載穩定前禁卸載（見 pollTimer 註釋）——snapshot 自身會把
		// 樹上新段納帳，卸載放行由 mountStable 閘控制。
		if (!mountStable) return;
		const snapMap = snap;
		// v0.3.237 滑動態輕量化（p10/r1 定讞）：來回滑動中每幀全量插回＝
		// 巨型 long task 佔滿主執行緒、rAF 丟幀＝視口段插回排不上＝「整頁
		// 空白」。滑動中（250ms 內有 scroll）只保證視口核心帶插回（小預算），
		// 緩衝帶漸進；靜止後全量預算收斂。
		const scrolling = performance.now() - lastScrollT < 250;
		// v0.3.238 單輪預算：滑動中 8 段（z6 殘留 990ms＝4 段漸進追不上官方
		// remove 速率，8 段×rAF 幀率仍遠低於 long task 閾值）、靜止 20 收斂。
		const budgetCap = scrolling ? 8 : 20;
		// v0.3.230 閃跳定讞修（尾部拖動實錘）：佔位符寬（快照 step）與真實段
		// 佔位不一致（live 段寬 1092 對應佔位符 706 實錘）→每次卸載/插回總寬漂移
		// →scrollWidth 變→rl 尾部 scrollLeft 被 clamp 反彈（-38106↔-38090 每幀
		// 實錘）→視窗判定反覆穿越→視口段每幀在 live↔佔位符翻轉＝閃跳本體。
		// 修法①（終版裁定）：**佔位符寬恆用快照 step、禁止即時校正**——
		// cdp-af45 閉環實錘：任何即時改寬都會 self-excited（改寬→總寬變→sl 補償
		// →scroll 事件→sweep 再改寫→每幀振盪 488px 實錘）。快照 step 來自掛載
		// 穩定後量測，靜態偏差可容忍；動態改寫必振盪。
		// 修法②判定滯回：卸載邊界（3×clientWidth）比插回邊界（2×）寬——
		// 邊界段不會因 ±1px 抖動在兩態間反覆 toggle。
		const UNLOAD_MULT = BUFFER_MULT + 1;
		const LOAD_MULT = BUFFER_MULT;
		const sign = dirSign();
		const szRect = sz.getBoundingClientRect();
		// v0.3.247（症狀回報：多標題折疊下手動展開其一，其餘折疊標題連帶展開）
		// ——帶欺騙 renderExtra=2000 下官方折疊靠 updateShownSections 把
		// shown=false 段 detach 隱藏；本 sweep 帳（snap）無 shown 概念，
		// 「官方清理段復掛」與佔位插回分支把 shown=false 段當普通段復掛＝
		// 折疊段內容全數復活（k10/k11 實錘 headingCollapsed=true 而內容全在
		// DOM）＝「其他小標題跟著自動展開」。修：sweep 建官方 shown=false 段
		// 集合，收集/插回兩分支皆跳過、已插回者卸載——折疊隱藏交還官方語義。
		const hiddenEls = new Set<HTMLElement>();
		try {
			const rend = (opts?.renderer ?? null) as { sections?: Array<{ shown?: boolean; headingCollapsed?: boolean; el?: HTMLElement & { classList: DOMTokenList } }> | null };
			if (rend?.sections) {
				// v0.3.248 定讞勘誤：只收 shown===false（被折疊隱藏的「內容段」）。
				// 0.3.248 初版曾把 headingCollapsed=true 的「折疊源標題段」也列入
				// ——標題行被 sweep 卸載＝指示器從 DOM 消失＝用戶點不到展開
				// （m28 實錘 pt4 null、c4 恆 true）＝「指示器按下去失效」本體。
				// 官方語義：折疊源標題段 shown=true 恆可見可點（updateShownSections
				// 只把 level>e 的後續段 shown=false）。headingCollapsed/is-collapsed
				// 是同步信號但語義是「折疊源」非「被隱藏」——不採。
				for (const sec of rend.sections) {
					if (sec.el && sec.shown === false) hiddenEls.add(sec.el);
				}
			}
		} catch { /* 隔離：官方 API 變動時靜默降級 */ }
		for (const kid of Array.from(sz.children)) {
			if (!(kid.instanceOf(HTMLElement))) continue;
			if (kid.classList.contains("markdown-preview-pusher") || kid.dataset.liVirtPh === "1") continue;
			// v0.3.233 v3 漂移修（cdp-d13/d17 實錘）：快照 step 是掛載穩定期量測，
			// 字體後載/pangu 後處理後真實推進已變（遠滾回滾淨漂移 +219px）——
			// 佔位寬與真實推進的系統差在滾動中每次卸載/插回瞬時改變總寬→rl 尾
			// clamp→列位移＝「加載錯位」。v2（自身寬+16）在直下列寬語義下嚴重
			// 不足（佔位鏈塌縮→總寬爆塌→sl 彈回 -4582 實錘）＝廢棄。
			// v3：**視口附近 live 段每次 sweep 重採推進差**（先推進量預判，僅對
			// 視窗±緩衝帶內的段做 rect 重採——d22 實錘：無預判對樹上 304 段全量
			// 重採＝rect 風暴復活 long task 21 個 ltMax 340）。掛載期過時 step
			// 隨滾動覆蓋逐步被當下真值取代——佔位寬（=s.w）隨之精確。
			// 無即時改寫已插出佔位符＝不自激（af45 教訓保持：改的是快照帳，
			// 佔位符 DOM 寫一次終身不動）。
			const s0 = snapMap.get(kid);
			if (!s0) {
				snapMap.set(kid, {
					x: advanceX(kid, szRect, sign),
					w: kid.getBoundingClientRect().width + 16,
					h: kid.getBoundingClientRect().height || 648,
				});
			} else {
				// v0.3.234（e100/e101 定讞）：帶外預判提前——用快照帳 s0.x/s0.w
				// 先判帶內外，帶外直接 continue（零 rect）。原實現 advanceX 即時
				// rect 在預判前＝每段 1~4 rect × 305 段 × 每幀 sweep＝8k+ rect/s
				// （注入態 305 live 全在樹時實錘）＝0.3.232 rect 風暴規模復活。
				// 帳面 x 漂移由帶寬（BUFFER_MULT=2×cw）容錯＋帶內重採修正。
				const cw0 = pv.clientWidth;
				const docL0 = sign * pv.scrollLeft;
				if (s0.x + s0.w < docL0 - BUFFER_MULT * cw0 || s0.x > docL0 + cw0 * (UNLOAD_MULT + 1)) continue;
				const x0 = advanceX(kid, szRect, sign);
				const sib = kid.nextElementSibling;
				const sibLive = sib?.instanceOf(HTMLElement) && sib.dataset.liVirtPh !== "1" && !sib.classList.contains("markdown-preview-pusher");
				const prev = kid.previousElementSibling;
				const prevLive = prev?.instanceOf(HTMLElement) && prev.dataset.liVirtPh !== "1" && !prev.classList.contains("markdown-preview-pusher");
				let w0 = s0.w;
				if (sibLive) w0 = Math.abs(advanceX(sib as HTMLElement, szRect, sign) - x0);
				else if (prevLive) w0 = Math.abs(x0 - advanceX(prev as HTMLElement, szRect, sign));
				// v0.3.256 勘誤：曾試 64px 死區壓表格段步進寬微抖——u7 實錘放大
				// （swJumps 0→53/280、swRange ±618px）＝死區鎖死真實漂移修正，
				// 快照帳與真實推進背離→佔位寬錯位→總寬大幅漂移。撤（回 v3 即時
				// 重採機制原樣——0.3.230 佔位寬恆快照＋帶內重採的既定裁定）。
				if (w0 > 0 && w0 < 4096) {
					snapMap.set(kid, { x: x0, w: w0, h: kid.getBoundingClientRect().height || s0.h || 648 });
				}
			}
		}
		// v0.3.209（提案 §4.1）：視窗判定改 dirSign 化推進座標。Chrome 規範行為：
		// rl 容器 scrollLeft 起始 0→越捲越負；docLeft = sign * scrollLeft（rl 下乘
		// -1 得正推進量，lr 下＝現值 scrollLeft，數學等價→lr 零回歸）。視窗
		// [docLeft - 緩衝, docLeft + clientWidth + 緩衝] 對 lr/rl 語義一致。
		// v0.3.237 大步滑動帶寬補償：滑動中帶寬納入上一輪步長（t2 實錘 1800px
		// 步進＝4.9 視口寬，滯回 1cw 追不上＝插回/卸載抖動＋連續空白 1350ms）。
		// 靜止後步長衰減不影響（scrolling=false 時 lastStep 不再更新、帶回常規）。
		const stepBand = scrolling ? lastStep : 0;
		const docLeft = sign * pv.scrollLeft;
		// v0.3.242（審計中修）：左側滯回——舊版左側 offUnload 與 offLoad 共用 vl
		//（2cw）＝x+s.w 恰在 vl 附近的段（rl 快速回捲時常見）無滯回，±1px 抖動即在
		// 卸載/插回兩態翻轉＝0.3.230 要消滅的閃跳形態在另一半軸復活。卸載邊界改
		// 獨立 vlUnload（1cw 更寬），與插回 vl 保持 1cw 滯回。
		const vlLoad = docLeft - (BUFFER_MULT * pv.clientWidth + stepBand);
		const vlUnload = docLeft - ((BUFFER_MULT + 1) * pv.clientWidth + stepBand);
		const vrUnload = docLeft + pv.clientWidth * (UNLOAD_MULT + 1) + stepBand;
		const vrLoad = docLeft + pv.clientWidth * (LOAD_MULT + 1) + stepBand;
		// v0.3.237 漸進插回（p10 實錘：8s 來回滑動 45 long tasks 總 6.1s
		// ltMax 476ms＝6× 真機視覺凍結數秒＝「來回滑動整頁空白」）：大距離跳
		// 一次進帶 ~100 段，單幀全量復掛/插回＝巨型 long task。單輪上限
		// SWEEP_BUDGET 段，超出留待下輪（scroll rAF 連續→數幀內補完）；本輪
		// 優先插回最靠視口的段（帳序遍歷天然從頭——改為先把本輪候選收集後
		// 按 |x−docLeft| 排序取最近者）。零預算輪（無候選）零成本。
		// v0.3.236 官方清理段復掛（m3/m4/m7 定讞）：注入態下官方 preview 自身
		// 虛擬化會在滾動時直接 remove 視口外段（無佔位符、sections.el 仍指向
		// detached el、rendered=true 擋官方重掛）＝sizer 永久缺段、總寬縮水
		// （kids 305→222、sw 36k→26k、滾不到尾＝真機「後面內容沒有」殘留）。
		// 對帳內 el detached 且無本插件 ph 記錄的段：視口帶內→按帳序插回。
		let lastTreeEl: Element | null = null;
		// v0.3.237 候選收集兩段式（r2 實錘：帳序遍歷＋break 使遠端段先耗盡
		// 預算、視口核心段排不上＝可視帶全佔位符＝「整頁空白」）。第一段只
		// 讀帳面/佔位符 rect 收集插回候選，按 |x−docLeft| 升序——核心段必先
		// 插回；第二段才做 DOM 變更。
		type LoadCand = { el: HTMLElement; s: { x: number; w: number; h: number }; phEl: HTMLElement | null; d: number; lastTreeEl: Element | null };
		const loadCands: LoadCand[] = [];
		const unloadOps: HTMLElement[] = [];
		for (const [el, s] of snapMap) {
			const cur0 = ph.get(el);
			// v0.3.215 快照座標錯位修：已卸載段的凍結 x 可能記於官方掛載早期
			// （段寬未穩定），之後永不更新→遠端視口的佔位段被判 off 恆不插回
			// （30 標題長文檔 sl=-2600 實錘：佔位鏈 rect 位置正確鋪滿 4114px、
			// heads=0 恆不插回）。佔位符本身在樹上、位置即真實推進量——卸載段
			// 的有效 x 以其佔位符 rect 為準（在樹節點，dirSign 化公式同 snapshot）。
			let x = s.x;
			if (cur0 && cur0.ph.parentNode === sz) {
				x = advanceX(cur0.ph, szRect, sign);
			}
			const offUnload = x + s.w < vlUnload || x > vrUnload;
			const offLoad = x + s.w < vlLoad || x > vrLoad;
			const cur = ph.get(el);
			// v0.3.242 D 項拉鋸根治（h79 實錘：靜止態 kids 305↔2003 每 ~2s 一輪
			// 循環、ltAfter 1833ms）——帶欺騙（renderExtra=2000）下官方帶覆蓋全
			// 檔＝官方 setChildrenInPlace 永遠把帶內段全插回，插件 sweep 卸載後
			// 官方再插回＝靜態拉鋸無限循環，卸載省下的 DOM 全被官方放回＝純成
			// 本零收益。靜止退讓：非滑動態不卸載（收斂到全 live 穩態）；滑動中
			// 卸載保留（滑動流暢優先，卸載的段滾出帶外官方也不會立刻插回）。
			const yieldUnload = !scrolling;
			// v0.3.236 官方清理段復掛分支：帳內 el 已 detach（被官方 preview 自身
			// 虛擬化 remove）、無本插件 ph 記錄、視口帶內→插回。錨位＝帳序中
			// 前一個在樹上的段之後（appendChild 兜底僅在無前序錨時用——帳序保障
			// 下 append 到已插回前序段之後的位置語義正確，非 0.3.235 廢除的
			// 「僵屍排污 append」）。
			// v0.3.238 視口核心優先：預算不再在帳序首段遍歷中消耗（w6 實錘：
			// 帳序在前的遠端段候選先耗盡 budget、視口中段候選根本沒被收集＝
			// ltMax 69ms 卻連續空白 1440ms——空白與 long task 脫鉤的另一條
			// 真兇）。首段只收集；第二段按距離排序後取前 budgetCap 個插回。
			// v0.3.238 復掛分支收斷連接段（x30 實錘：滑動中官方虛擬化 remove 的
			// 370 個 el 100% isConnected=false——舊條件 el.isConnected 把這些段
			// 全數排除＝兩分支都收不到＝視口 ph 永無真身可插＝持續全空白）。
			// 帳內 el detached 無論連通否都納入插回候選；錨位由 lastTreeEl 保序，
			// 非 0.3.235 廢除的「無錨位僵屍 append」場景（無錨位仍拒插）。
			if (!cur && el.parentNode !== sz && !offLoad) {
				// v0.3.247：官方折疊隱藏段（shown=false）不得復掛——見上方 hiddenEls 註釋
				if (!hiddenEls.has(el)) loadCands.push({ el, s, phEl: null, d: Math.abs(x - docLeft), lastTreeEl });
				continue;
			}
			if (el.parentNode === sz && el.isConnected) lastTreeEl = el;
			if (offUnload && !cur && el.parentNode === sz) {
				// v0.3.242 D 項：靜止退讓閘——非滑動態跳過卸載（見上方 yieldUnload 註釋）
				// v0.3.247：折疊隱藏段例外——無論滑動與否一律卸載（隱藏語義優先）
				if (!yieldUnload || hiddenEls.has(el)) unloadOps.push(el);
			} else if (!offLoad && cur) {
				// v0.3.247：折疊隱藏段不插回
				if (!hiddenEls.has(el)) loadCands.push({ el, s, phEl: cur.ph, d: Math.abs(x - docLeft), lastTreeEl });
			}
		}
		// v0.3.237 第二段 DOM 變更：候選按 |x−docLeft| 升序（視口核心段必先
		// 插回），v0.3.238 取前 budgetCap 個——預算是「本輪插回上限」而非
		// 「收集配額」；無錨位候選（0.3.235 廢 append 語義）先剔除再執行。
		// 卸載在插回後做（新鮮錨位基於本輪插回後樹態）。
		loadCands.sort((a, b) => a.d - b.d);
		const accepted = loadCands.slice(0, budgetCap);
		for (const cand of accepted) {
			if (cand.phEl) {
				const cur = ph.get(cand.el);
				if (!cur || cur.ph !== cand.phEl) continue;
				const anchor: ChildNode | null = cand.phEl.parentNode === sz ? cand.phEl : null;
				if (cand.phEl.parentNode && cand.phEl.parentNode !== sz) cand.phEl.remove();
				if (!anchor) {
					// v0.3.235（f21 定讞）：無錨位＝ph 記錄已失效（重開檔排污場景）
					// ——append 到 sizer 尾部會造成重複段＋佈局錯位，拒插（下輪
					// snapshot 排污繼承會把此 el 條目剔除，el 交由 GC）。
					ph.delete(cand.el);
					continue;
				}
				sz.insertBefore(cand.el, anchor);
				cand.phEl.remove();
				ph.delete(cand.el);
			} else {
				// 官方清理段復掛：錨位＝帳序中前一個在樹上的段之後。帳序遍歷
				// 在第一段已完成（lastTreeEl 為本 el 的前序樹上段）。
				let anchor = cand.lastTreeEl;
				if (anchor === cand.el) anchor = null;
				if (anchor && anchor.parentNode === sz) {
					const tail = anchor.nextSibling;
					if (tail) sz.insertBefore(cand.el, tail);
					else sz.appendChild(cand.el);
				} else {
					// 無錨位拒插（v0.3.235 f21 定讞：append 尾部＝重複段排污）
					continue;
				}
			}
			try { applyVerticalLsFix(cand.el); } catch { /* 隔離 */ }
		}
		for (const el of unloadOps) {
			const s = snapMap.get(el);
			if (!s || el.parentNode !== sz) continue;
			const placeholder = createDiv();
			placeholder.dataset.liVirtPh = "1";
			placeholder.style.cssText = `display:block;width:${s.w}px;height:${s.h || 648}px;margin:0;`;
			el.parentNode!.insertBefore(placeholder, el);
			el.remove();
			ph.set(el, { ph: placeholder });
		}
	};

	let lastScrollT = 0;
	let lastStep = 0;
	let lastSl = 0;
	const onScroll = (): void => {
		lastScrollT = performance.now();
		// v0.3.237 大步滑動帶寬補償：每輪 jump 可達數個視口寬（1800px 實測），
		// 滯回（1cw）遠小於步長→剛插回的段下一輪即判卸載＝插回/卸載抖動、
		// 核心帶追不上＝連續空白 1350ms 實錘（t2）。帶寬動態納入上一輪步長。
		lastStep = Math.min(Math.abs(pv.scrollLeft - lastSl), 8 * pv.clientWidth);
		lastSl = pv.scrollLeft;
		if (raf) return;
		raf = window.requestAnimationFrame(() => {
			raf = 0;
			sweep();
		});
	};

	pv.addEventListener("scroll", onScroll, { passive: true });
	snapshot();
	sweep();
	// 掛載輪詢：官方漸進掛載未完時首輪 snapshot 只抓到首屏段——每 800ms 重採，
	// 段數連續兩輪相同（≥5 段）即視為掛載完成停輪（上限 15 輪＝12s 防呆）。
	let pollCount = 0;
	let lastCount = -1;
	const pollTimer = window.setInterval(() => {
		pollCount++;
		try {
			snapshot();
			sweep();
			const n = snap ? snap.size : 0;
			// v0.3.242（審計低修）：停止條件補「兩輪同數即穩定」（含 0/1 段短文）
			//——舊條件 n>=5 對短文永不滿足＝空轉滿 15 輪（12s）；短檔快速切換多 leaf
			// 時多個 pollTimer 並存空轉。
			if ((n === lastCount && n >= 2) || pollCount >= 15) {
				mountStable = true;
				window.clearInterval(pollTimer);
			}
			lastCount = n;
		} catch {
			// v0.3.242（審計低修）：僅在 sizer 真斷連（換代/關閉）時放行卸載——
			// 舊 catch 分支把任何瞬時異常都直接 mountStable=true＝一次 snapshot
			// 異常後的 sweep 可能用殘缺帳卸載。
			if (!sz.isConnected) mountStable = true;
			window.clearInterval(pollTimer);
		}
	}, 800);

	return {
		sweep,
		snapshot,
		teardown: () => {
			disposed = true;
			window.clearInterval(pollTimer);
			restoreRenderExtra();
			for (const [el, entry] of ph) {
				if (entry.ph.parentNode) {
					entry.ph.parentNode.insertBefore(el, entry.ph);
					entry.ph.remove();
					// v0.3.242（審計低修）：插回段補掛字體淨化棧——此前可能因官方重建
					// 丟過 data 標，插回後無人補掛＝還原後至切換完成間可見一幀疊印殘樣。
					try { applyVerticalLsFix(el); } catch { /* 隔離 */ }
				} else if (sz.isConnected) {
					// v0.3.235（f21 定讞）：僵屍 ph 的 el 不再 append 回 sizer——teardown
					// 場景（leaf 關閉／重開檔重裝）sizer 已屬新內容，舊 el append＝重複段
					// ＋佈局錯位。直接丟棄記錄，el 交由 GC。
				}
			}
			ph.clear();
			pv.removeEventListener("scroll", onScroll);
			if (raf) window.cancelAnimationFrame(raf);
		},
		detached: () => ph.size,
		/** 實例是否失效：安裝時捕獲的 preview/sizer 已脫離 DOM（leaf 復用重開檔場景） */
		isStale: () => !pv.isConnected || !sz.isConnected || pv.getBoundingClientRect().width <= 0,
		// v0.3.239（b6 實錘）：出生檔案路徑——主鏈輪詢對照用（見介面注釋）
		bornPath: () => bornPath,
		/** v0.3.202 直排跳轉定位：目標段強制插回＋滾動到視覺視口 */
		reveal: (target: HTMLElement): boolean => {
			if (disposed || !pv.isConnected || !sz.isConnected) return false;
			// 不在樹上＝可能被卸載（有佔位記錄）或官方尚未掛載（無記錄）
			if (target.parentNode !== sz) {
				const entry = ph.get(target);
				if (!entry || entry.ph.parentNode !== sz) return false; // 未掛載，無法定位
				entry.ph.parentNode.insertBefore(target, entry.ph);
				entry.ph.remove();
				ph.delete(target);
				try { applyVerticalLsFix(target); } catch { /* 隔離 */ }
			}
			try {
				target.scrollIntoView({ block: "nearest", inline: "start" });
				return true;
			} catch {
				return false;
			}
		},
	};
}
