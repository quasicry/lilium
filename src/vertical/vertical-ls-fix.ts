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

/** 健康族候選（系統實存直排完好字體，按偏好排序） */
const HEALTHY_FAMILY_CANDIDATES = [
	"Noto Sans CJK SC", "Noto Sans CJK TC", "Noto Sans CJK JP",
	"Noto Serif CJK SC", "Noto Serif CJK TC", "Noto Serif CJK JP",
	"WenQuanYi Zen Hei", "Droid Sans Fallback",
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
 */
export function applyVerticalLsFix(root: HTMLElement): void {
	try {
		if (root.dataset.liFontFix) return; // 已掛
		const fam = getHealthyFamily();
		if (!fam) return; // 探測未成——下輪重試（null 不緩存）
		root.style.fontFamily = `"${fam}", "Noto Sans Mono CJK SC", sans-serif`;
		root.dataset.liFontFix = fam;
	} catch { /* 隔離 */ }
}

/** 切橫排去污染：清 sizer font-family 覆蓋（main.ts cleanup 調用） */
export function cleanupVerticalFontFix(): void {
	try {
		for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-li-font-fix]"))) {
			el.style.removeProperty("font-family");
			delete el.dataset.liFontFix;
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
