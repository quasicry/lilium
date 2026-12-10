// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * vertical-ls-fix —— 直排正文漢字疊印校正（v0.3.59 終版：字體族全域根治）
 *
 * 根因定讞鏈（0.3.57~0.3.59 取證）：
 *  - lilith v2.9.182 同源真根因：Obsidian「??」壞族名棧 → fontconfig 鏈外回退
 *    折疊字體（直排 vmtx 步進 0）→ CJK 字形疊畫於一點。
 *  - p17/p18/p54 實驗：font-family 明確指向健康族（Noto Sans CJK SC）即逐字
 *    清晰——字體級根治；letter-spacing 對此型疊印**無效**（推進已正常，字形
 *    仍疊畫；p10-p17 實錘），且無差別拉開拉丁（用戶實錘）＝雙重淘汰。
 *  - 逐 span 拆殼掛覆蓋（0.3.59 中期方案）對紫鏈接混排 run 無效且成本高——
 *    終版改**全域一次性 font-family 覆蓋**（preview sizer 級），拉丁字符由
 *    Noto CJK 自帶拉丁字形渲染（等寬合理），零 DOM 文本改動＝零污染。
 *
 * 拆殼機制（0.3.58 span/data-li-ls-run）整體廢棄；cleanup 只清 sizer 樣式。
 * vmtx 二進位層保留（機制完整落地；內嵌字體無 CJK，實際走全域覆蓋路徑）。
 */

import { readFontVerticalMetricsSync, type FontVerticalMetrics } from "../font-vmetrics";
import { fontVMetrics, setFontVMetricsEntry } from "../font-registry";

/** 疊印快篩：字形矩形寬下限 */
const RECT_MIN_W = 3;

/** 健康族候選（系統實存直排完好字體，按偏好排序；v0.3.60 補跨平臺）：
 *  Linux: Noto CJK 系＋文泉驛＋Droid；macOS/iOS: PingFang/Hiragino/Songti/STHeiti；
 *  Windows: Microsoft YaHei/DengXian/SimSun/KaiTi。逐族實測推進比 ≥0.9 才命中
 *  ——清單只是候選，不認名字認行為，多列不誤傷（未實存的族探測自然落空）。 */
const HEALTHY_FAMILY_CANDIDATES = [
	// Linux（fontconfig 系）
	"Noto Sans CJK SC", "Noto Sans CJK TC", "Noto Sans CJK JP",
	"Noto Serif CJK SC", "Noto Serif CJK TC", "Noto Serif CJK JP",
	"WenQuanYi Zen Hei", "Droid Sans Fallback",
	// macOS / iOS（WebKit 也吃這套探測）
	"PingFang SC", "PingFang TC", "PingFang HK",
	"Hiragino Sans GB", "Hiragino Mincho ProN",
	"Songti SC", "Songti TC", "Heiti SC", "Heiti TC",
	// Windows
	"Microsoft YaHei", "Microsoft JhengHei", "DengXian", "SimSun", "KaiTi",
	"SimHei", "PMingLiU", "MingLiU",
];

let healthyFamily: string | null | undefined = undefined;

/**
 * 健康族探測：頁內建探測 span（直排、移出視口）逐候選族量推進，
 * 選比值 ≥0.9 的第一個。
 * 陷阱（p23 實錘）：visibility:hidden 在 vertical-rl 下量測塌下量測塌縮——須可見＋
 * left:-9999px 移出視口。
 */
function probeHealthyFamily(sample: string): string | null {
	try {
		for (const fam of HEALTHY_FAMILY_CANDIDATES) {
			try {
				const probe = document.createElement("span");
				probe.style.cssText = `font-family:"${fam}";writing-mode:vertical-rl;position:absolute;left:-9999px;top:0;`;
				probe.textContent = sample.slice(0, 4) || "漢字測試";
				document.body.appendChild(probe);
				const han = (probe.textContent.match(/[\u4e00-\u9fff]/g) ?? []).length || 1;
				let adv = 0;
				for (const r of Array.from(probe.getClientRects())) adv += r.height;
				probe.remove();
				if (adv >= han * 16 * 0.9) return fam;
			} catch { /* 逐族隔離 */ }
		}
		return null;
	} catch {
		return null;
	}
}

/** 健康族緩存（防死鎖：null 不入緩存，下輪重試——lilith v2.9.182 教訓） */
function getHealthyFamily(): string | null {
	if (healthyFamily === undefined) {
		const found = probeHealthyFamily("漢字測試");
		if (found) healthyFamily = found;
	}
	return healthyFamily ?? null;
}

/**
 * 直排疊印根治：對 preview sizer 全域掛健康族 font-family（一次）。
 * 壞族名棧在直排下回退折疊字體＝疊畫真根因——全域覆蓋讓 CJK 直接命中健康
 * 族；拉丁由該族自帶拉丁字形渲染，零污染。冪等：data 標防重。
 *
 * v0.3.60 保底層（用戶令）：探測全滅（系統無任何直排健康字體，候選恆 null）
 * 時不坐視疊印——退回 **CJK run 拆殼＋比例補償 letter-spacing**（0.3.59 中期
 * 方案復活為保底）：對疊印最重的 CJK run 逐段掛缺量補償。此法對「字形疊畫、
 * 推進正常」型根治無效（p10-p17 實錘）但對「推進塌縮」型（步進 0/半角）有效，
 * 且有 zero-rect 疊畫快篩閘防誤傷；拉丁污染以「僅 CJK 段拆殼掛 ls」抑制。
 * 保底掛起 data-li-font-fix="ls-fallback" 標（區別於健康族標），cleanup 統一清。
 */
export function applyVerticalLsFix(root: HTMLElement): void {
	try {
		if (root.dataset.liFontFix) return; // 已掛（健康族或保底）
		const fam = getHealthyFamily();
		if (fam) {
			root.style.fontFamily = `"${fam}", "Noto Sans Mono CJK SC", sans-serif`;
			root.dataset.liFontFix = fam;
			return;
		}
		// 探測全滅保底：letter-spacing 比例補償（不緩存失敗，掛標記防重複掃描）
		root.dataset.liFontFix = "fallback-ls";
		let fixed = 0;
		for (const host of Array.from(root.querySelectorAll<HTMLElement>(RUN_HOST_SELECTOR))) {
			for (const node of Array.from(host.childNodes)) {
				if (node.nodeType !== Node.TEXT_NODE) continue;
				const text = node.textContent ?? "";
				if (!/[\u4e00-\u9fff]/.test(text)) continue;
				splitHanRunsLsFallback(node as Text);
			}
		}
	} catch { /* 隔離 */ }
}

/** 保底閘：CJK run 推進 < han×fs×0.55 記一個擠壓 run（正常 ≈1.0） */
const LS_FALLBACK_COMPRESS_RATIO = 0.55;
/** 保底補償目標節距（em）與夾限 */
const LS_FALLBACK_TARGET_EM = 1.0;
const LS_FALLBACK_CLAMP_EM = 1.0;
/** CJK 連續段（含全角標點）；拉丁不入段（用戶實錘：整節點掛 ls 拉開英文） */
const LS_FALLBACK_HAN_RE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+/g;

/**
 * 保底：對文本節點按 CJK 段拆殼，量測擠壓（推進比 <0.55）才掛比例補償
 * fix = clamp(1 − adv/(han×fs), 0, 1)——缺多少補多少，正常推進不動。
 */
function splitHanRunsLsFallback(node: Text): void {
	const host = node.parentNode;
	if (!host) return;
	const doc = host.ownerDocument;
	if (!doc) return;
	const text = node.textContent ?? "";
	if (!/[\u4e00-\u9fff]/.test(text)) return;
	const re = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+/g;
	if (!re.test(text)) return;
	const frag = doc.createDocumentFragment();
	const spans: HTMLElement[] = [];
	let last = 0;
	for (const m of text.matchAll(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+/g)) {
		const start = m.index ?? 0;
		if (start > last) frag.appendChild(doc.createTextNode(text.slice(last, start)));
		const span = doc.createElement("span");
		span.textContent = m[0];
		frag.appendChild(span);
		spans.push(span);
		last = start + m[0].length;
	}
	if (last < text.length) frag.appendChild(doc.createTextNode(text.slice(last)));
	try {
		host.replaceChild(frag, node);
	} catch {
		return;
	}
	for (const span of spans) {
		try {
			const han = (span.textContent ?? "").match(/[\u4e00-\u9fff]/g)?.length ?? 0;
			if (han < 1) continue;
			const range = doc.createRange();
			range.selectNodeContents(span);
			let adv = 0;
			for (const r of Array.from(range.getClientRects())) adv += r.height;
			if (adv <= 0) continue; // 視口外——不動
			const fs = parseFloat(getComputedStyle(span).fontSize) || 16;
			if (adv >= han * fs * LS_FALLBACK_COMPRESS_RATIO) continue; // 推進正常
			const fix = Math.max(0, Math.min(LS_FALLBACK_CLAMP_EM, LS_FALLBACK_TARGET_EM - adv / (han * fs)));
			if (fix < 0.05) continue;
			span.style.letterSpacing = `${fix.toFixed(4)}em`;
			span.dataset.liLsFix = "1";
		} catch { /* 逐段隔離 */ }
	}
}

/** 保底入口：塊級宿主＋inline 元素的文本節點逐段拆殼補償 */
const RUN_HOST_SELECTOR =
	"p, h1, h2, h3, h4, h5, h6, li, td, th, blockquote, figcaption, dt, dd, " +
	"strong, em, b, i, a, code, pre, mark, del, sup, sub";

/** 切橫排去污染：清 sizer font-family 覆蓋（main.ts cleanup 調用） */
export function cleanupVerticalFontFix(): void {
	try {
		for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-li-font-fix]"))) {
			el.style.removeProperty("font-family");
			delete el.dataset.liFontFix;
		}
		// v0.3.60 保底拆殼 span 清理：unwrap 還原＋移除 inline letterSpacing
		for (const el of Array.from(document.querySelectorAll<HTMLElement>("span[data-li-ls-fix]"))) {
			if (el.tagName === "SPAN" && el.parentNode) {
				el.parentNode.replaceChild(el.ownerDocument.createTextNode(el.textContent ?? ""), el);
				continue;
			}
			el.style.removeProperty("letter-spacing");
			delete el.dataset.liLsFix;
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
			setFontVMetricsEntry(f.family, metrics);
		} catch {
			parsedFontIds.delete(f.id); // 解碼失敗可重試
		}
	}
}
