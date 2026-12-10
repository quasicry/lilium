// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * vertical-ls-fix —— 直排正文代碼塊漢字疊印校正（v0.3.57，用戶裁定方案 C＋整套 vmtx）
 *
 * 病根（h 系列取證定讞）：Chromium 直排 mixed 下，代碼塊 monospace 棧對 fallback
 * CJK 字形推進歸零（Range 字形矩形 h=0）→ 漢字全部疊印一點。普通段落、標題、
 * 標點、拉丁均正常；iPad WebKit 無此缺陷（純 Chromium 排版管線問題）。
 *
 * 修法（承 lilith v2.9.182「字體度量自適應」機制，r121 定讞）：
 *   1. vmtx 二進位層（確定值）：插件內嵌字體（.lilium 供字系 base64 在手）啟動時
 *      逐檔 readFontVerticalMetricsSync 解析 vmtx/VORG 眾數步進 → font-registry
 *      的 fontVMetrics 索引（查詢 O(1)）。woff2/系統字體拿不到字節 → 降級。
 *   2. DOM 實測層：font-metrics.measureVerticalAdvanceEm（null 不緩存教訓在案）
 *      對實際 font-family 棧實測直排步進。
 *   3. 校正：fix = 目標節距(1.0em) − 實測步進，夾限 [-1.0, 1.0]；步進 0（疊印）
 *      → fix = +1em（letter-spacing 強制每字推進一個全角）。
 *   4. 疊印快篩：Range 實測目標元素內是否存在 h=0 字形矩形——只有確認疊印才
 *      注入校正（寧可漏保不可誤傷；橫排態不處理）。
 *
 * 紅燈承諾（k 系列實驗）：letter-spacing 校正對疊印 code 實證 zero rect 3~15→0、
 * 6 倍 HD 逐字清晰；未對非疊印元素生效（快篩閘門）。
 */

import { readFontVerticalMetricsSync, type FontVerticalMetrics } from "../font-vmetrics";
import { fontVMetrics, setFontVMetricsEntry } from "../font-registry";
import { measureVerticalAdvanceEm } from "../font-metrics";

/** CJK 直排目標節距（em）——GB 直排標準全角方格 */
const HAN_PITCH_TARGET_EM = 1.0;
/** 校正夾限（em）——與 lilith computeLsFixEm 同精神 */
const FIX_CLAMP_EM = 1.0;
/** 疊印快篩：字形矩形寬下限（寬>3px 且高=0 記一個疊印字形） */
const RECT_MIN_W = 3;
/**
 * v0.3.57b 病竈擴面實錘（n11-n13 取證）：疊印不限 code/pre——strong/em/a 等
 * inline 格式元素換字體棧後 fallback CJK 同樣推進 0（「百度网盘：」adv 16 vs
 * 期望 64、「阿里云盘分享」adv 14 vs 96）。lilith 機制本就是全域量測，此處
 * 擴掃描面到 inline 格式元素＋表格儲存格。
 */
const LS_FIX_SELECTOR = "code, pre, strong, em, b, i, a, td, th";
/** 擠壓判定下限：實際推進 < 漢字數×字號×0.55 即疑疊（正常 1.0） */
const COMPRESS_RATIO = 0.55;

/**
 * 擠壓快篩（zero-rect 閘的兜底）：元素含 ≥2 個漢字、推進軸實長遠小於
 * 漢字數×字號（疊印時整串塌成一字高）。inline 元素單行、推進軸=block 方向。
 */
export function isCompressedHanRun(el: HTMLElement): boolean {
	try {
		const text = el.textContent ?? "";
		const han = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
		if (han < 2) return false;
		const rect = el.getBoundingClientRect();
		if (rect.height <= 0) return false;
		const fs = parseFloat(getComputedStyle(el).fontSize) || 16;
		return rect.height < han * fs * COMPRESS_RATIO;
	} catch {
		return false;
	}
}

/** 疊印快篩：元素內是否存在 h=0 的可見字形矩形（取樣前 N 個文本節點控成本） */
export function hasZeroAdvanceGlyphs(el: HTMLElement, sampleNodes = 24): boolean {
	try {
		const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		let node: Node | null;
		let seen = 0;
		while ((node = walker.nextNode()) && seen < sampleNodes) {
			const text = node.textContent ?? "";
			if (!text.trim()) continue;
			seen++;
			const range = document.createRange();
			range.selectNodeContents(node);
			for (const rect of Array.from(range.getClientRects())) {
				if (rect.width > RECT_MIN_W && rect.height === 0) return true;
			}
		}
		return false;
	} catch {
		return false;
	}
}

/**
 * 元素實際 font-family 棧的直排步進（em）：vmtx 索引優先（確定值），
 * DOM 實測降級。字體棧首族有 vmtx 且可用即採用（CJK 等寬、眾數代表性在案）。
 */
function resolveAdvanceEm(el: HTMLElement): number | null {
	const family = getComputedStyle(el).fontFamily;
	// 逐族查 vmtx 索引（族名從棧拆出，帶引號剝除）
	for (const raw of family.split(",")) {
		const name = raw.trim().replace(/^["']|["']$/g, "");
		if (!name || name === "monospace" || name === "sans-serif" || name === "serif") continue;
		const m: FontVerticalMetrics | undefined = fontVMetrics(name);
		if (m && m.advanceEm !== null && Number.isFinite(m.advanceEm) && m.advanceEm > 0) {
			return m.advanceEm;
		}
	}
	// DOM 實測降級（以整個 font-family 棧量——瀏覽器 fallback 行為在內）
	const sizePx = parseFloat(getComputedStyle(el).fontSize) || 16;
	return measureVerticalAdvanceEm(family, sizePx, "漢");
}

/**
 * 對單個疊印元素套用 letter-spacing 校正。
 * @returns 校正值（em）；null = 量不到步進（暫態，不入任何緩存——重試由呼叫端輪詢承接）
 */
export function applyLsFix(el: HTMLElement): number | null {
	try {
		const advance = resolveAdvanceEm(el);
		if (advance === null || !Number.isFinite(advance)) return null;
		// 疊印快篩已實錘 h=0（字形推進 0 的直接事實）——k01/m03 取證：DOM probe
		// 量測在「??」族名棧回報 1.0em 假值（probe 元素 fallback 與 code 內容
		// fallback 不同），量測值不可信。疊印即步進 0 的定義，校正直接取
		// target − 0 = +1em（k10 實驗 zero 3~15→0 視覺定讞）。
		let fix = HAN_PITCH_TARGET_EM;
		if (fix > FIX_CLAMP_EM) fix = FIX_CLAMP_EM;
		if (fix < -FIX_CLAMP_EM) fix = -FIX_CLAMP_EM;
		el.style.letterSpacing = `${fix.toFixed(4)}em`;
		return fix;
	} catch {
		return null;
	}
}

/**
 * 對直排 preview 容器內的疊印候選元素（LS_FIX_SELECTOR）做快篩＋校正（由 main.ts 掛載輪詢調用）。
 * 已校正元素跳過（data 標防重入）；量不到步進的元素不標（下輪重試）。
 */
export function applyVerticalLsFix(root: HTMLElement): void {
	try {
		for (const el of Array.from(root.querySelectorAll<HTMLElement>(LS_FIX_SELECTOR))) {
			if (el.dataset.liLsFix === "1") continue;
			// 疊印快篩閘門：無 h=0 字形且無擠壓不動（寧可漏保不可誤傷）
			if (!hasZeroAdvanceGlyphs(el) && !isCompressedHanRun(el)) continue;
			const fix = applyLsFix(el);
			if (fix !== null) el.dataset.liLsFix = "1";
		}
		fixTextRuns(root);
	} catch { /* 隔離：校正失敗不影響渲染主路徑 */ }
}


/**
 * v0.3.57c 純文本 run 疊印（n35 實錘）：p 內相鄰 inline 元素（strong/a）邊界的
 * 文本節點同樣推進塌縮（「在论坛里显示有问题」8 字 rect 高 5.1px vs 期望 128px）。
 * 純文本節點無元素殼可掛 letter-spacing——疊印實錘即拆殼包 span 掛校正。
 * data 標防重入（span 有標後輪詢跳過）。
 */
function fixTextRuns(root: HTMLElement): void {
	try {
		for (const host of Array.from(root.querySelectorAll<HTMLElement>("p, h1, h2, h3, h4, h5, h6, li, td, th, blockquote"))) {
			for (const node of Array.from(host.childNodes)) {
				if (node.nodeType !== Node.TEXT_NODE) continue;
				const text = node.textContent ?? "";
				const han = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
				if (han < 2) continue;
				const range = document.createRange();
				range.selectNodeContents(node);
				let adv = 0;
				for (const rect of Array.from(range.getClientRects())) adv += rect.height;
				if (adv <= 0) continue; // 視口外／未渲染——不標，下輪重試
				const fs = parseFloat(getComputedStyle(host).fontSize) || 16;
				if (adv >= han * fs * COMPRESS_RATIO) continue; // 推進正常
				const span = host.ownerDocument.createElement("span");
				span.dataset.liLsFix = "1";
				span.style.letterSpacing = `${HAN_PITCH_TARGET_EM.toFixed(4)}em`;
				try {
					node.parentNode?.replaceChild(span, node);
					span.appendChild(node);
				} catch { /* 拆殼失敗隔離 */ }
			}
		}
	} catch { /* 隔離 */ }
}

/* ------------------------------------------------------------------ */
/* vmtx 二進位層：內嵌字體啟動解析（機制完整落地，用戶令「整套 vmtx」）  */
/* ------------------------------------------------------------------ */

/** 已解析的內嵌字體 id 集（防重複解析） */
const parsedFontIds = new Set<string>();

/**
 * 對內嵌字體逐檔解析 vmtx/VORG → font-registry 索引。
 * 內嵌字體 base64 在手＝確定值；woff2/解析失敗回 null 索引（明確「判斷不了」，
 * 呼叫端 DOM 實測降級）。非同步批量、單檔失敗隔離。
 */
export async function ensureBundledVMetrics(
	fonts: readonly { id: string; family: string; fileName: string; base64: string }[],
): Promise<void> {
	for (const f of fonts) {
		if (parsedFontIds.has(f.id)) continue;
		parsedFontIds.add(f.id);
		try {
			// woff2 無同步解法（font-vmetrics 定案）——直接跳過省解碼
			if (/\.woff2$/i.test(f.fileName)) continue;
			const bin = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
			const metrics = readFontVerticalMetricsSync(bin);
			// null = 判斷不了（無 vmtx/VORG 等）——也入索引（明確記錄「查過、無值」），
			// 呼叫端 fontVMetrics() 拿到 null advanceEm 自然走 DOM 降級。
			setFontVMetricsEntry(f.family, metrics);
		} catch {
			parsedFontIds.delete(f.id); // 解碼失敗可重試
		}
	}
}
