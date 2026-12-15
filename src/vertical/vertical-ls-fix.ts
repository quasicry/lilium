// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * vertical-ls-fix —— 直排正文漢字疊印校正（字體族全域根治）
 *
 * 根因定讞鏈（取證）：
 *  - 真根因：Obsidian「??」壞族名棧 → fontconfig 鏈外回退
 *    折疊字體（直排 vmtx 步進 0）→ CJK 字形疊畫於一點。
 *  - 實驗：font-family 明確指向健康族（Noto Sans CJK SC）即逐字
 *    清晰——字體級根治；letter-spacing 對此型疊印**無效**（推進已正常，字形
 *    仍疊畫；實錘），且無差別拉開拉丁＝雙重淘汰。
 *  - 逐 span 拆殼掛覆蓋（中期方案）對紫鏈接混排 run 無效且成本高——
 *    終版改**全域一次性 font-family 覆蓋**（preview sizer 級），拉丁字符由
 *    Noto CJK 自帶拉丁字形渲染（等寬合理），零 DOM 文本改動＝零污染。
 *
 * 拆殼機制（span/data-li-ls-run）整體廢棄；cleanup 只清 sizer 樣式。
 * vmtx 二進位層保留（機制完整落地；內嵌字體無 CJK，實際走全域覆蓋路徑）。
 */

import { readFontVerticalMetricsSync, type FontVerticalMetrics } from "../font-vmetrics";
import { fontVMetrics, setFontVMetricsEntry } from "../font-registry";
import { Platform } from "obsidian";
import { fullBundledFamilyTail } from "../bundled-fonts";
import { applyGrasslandIslands, cleanupGrasslandIslands, getActiveGrasslandRoots, teardownGrasslandIslands } from "./grassland-islands";

/** 疊印快篩：字形矩形寬下限 */
const RECT_MIN_W = 3;

/** 健康族候選（系統實存直排完好字體，按偏好排序；補跨平臺）：
 *  Linux: Noto CJK 系＋文泉驛＋Droid；macOS/iOS: PingFang/Hiragino/Songti/STHeiti；
 *  Windows: Microsoft YaHei/DengXian/SimSun/KaiTi。逐族實測推進比 ≥0.9 才命中
 *  ——清單只是候選，不認名字認行為，多列不誤傷（未實存的族探測自然落空）。 */
const HEALTHY_FAMILY_CANDIDATES = [
	// 規則：TC／HK 優先於 SC——繁體環境（iPad 預設
	// PingFang HK 等）不得被簡體族搶先覆蓋；SC 排後僅作簡體環境兜底。
	// TC／HK（繁體優先）
	// v0.3.98（用戶令：匹配更多免費主流港台字體）：補 Noto HK 系＋開源港台字體
	// ——行為探測把關（推進比 ≥0.9），未實存的族自然落空不誤傷；仍 TC/HK＞SC。
	"Noto Sans CJK TC", "Noto Serif CJK TC",
	"Noto Sans HK", "Noto Serif HK", "Noto Sans CJK HK", "Noto Serif CJK HK",
	"Source Han Sans TC", "Source Han Serif TC", "Source Han Sans HC", "Source Han Serif HC",
	"Sarasa Gothic TC", "Sarasa Gothic HC", "Sarasa Term TC", "Sarasa Mono TC",
	"GenSenRounded TC", "GenRyuMin TC", "GenWanMin TC", "GenJyuuGothic TC",
	"LXGW WenKai TC", "LXGW WenKai Mono TC", "霞鶩文楷 TC", "霞鶩文楷",
	"Chiron Hei HK", "Iansui", "芫荽", "jf open 粉圓", "JF OpenHuninn",
	"TW-Kai", "TW-Sung", "全字庫楷體", "全字庫正楷體", "全字庫正宋體",
	"PingFang TC", "PingFang HK",
	"Microsoft JhengHei", "PMingLiU", "MingLiU", "Songti TC", "Heiti TC",
	// SC／其他（簡體兜底）
	"Noto Sans CJK SC", "Noto Sans CJK JP",
	"Noto Serif CJK SC", "Noto Serif CJK JP",
	"WenQuanYi Zen Hei", "Droid Sans Fallback",
	"Hiragino Sans GB", "Hiragino Mincho ProN",
	"Songti SC", "Heiti SC",
	"Microsoft YaHei", "DengXian", "SimSun", "KaiTi", "SimHei",
];

let healthyFamily: string | null | undefined = undefined;

/**
 * 用戶自裝字體兜底：Local Font Access API
 * （queryLocalFonts，Chromium/Electron 支援、須用戶手勢授權）枚舉本機全部
 * 已安裝字體族，過濾 CJK 相關族名關鍵字後併入候選尾隊——用戶自裝的健康直排
 * 字體（霞鶩文楷、思源系等）由此入選；行為探測（推進比 ≥0.9）統一把關，
 * 不認名字認行為，壞字體混入也會被量測淘汰。
 * 授權拒絕／API 不存在 → 回空（維持靜態候選清單）。
 * 提示：無手勢直接調用會 reject——只記開發者通知，不彈窗打擾（主動權在用戶）。
 */
let localFontsProbe: Promise<void> | null = null;

/** CJK 相關族名關鍵字（過濾 queryLocalFonts 結果控探測成本） */
const LOCAL_FONT_CJK_HINTS = [
	"cjk", "han", "hei", "song", "kai", "ming", "gothic", "mincho",
	"yanti", "yuan", "fang", "kai", "wenkai", "hanz", "ideograph",
	"pingfang", "yahei", "jhenghei", "heiti", "dengxian", "simsun",
	"wqy", "wenkai", "noto", "source han", "sarasa", "更纱", "思源", "文楷",
	// v0.3.98（免費主流港台字體）：本地枚舉過濾關鍵字補港台系
	// （不列 "tc"——拉丁族名常含，探測成本無謂膨脹；行為探測最終把關）
	"hk", "hc", "tw-", "openhuninn", "粉圓", "芫荽", "ian sui",
	"chiron", "gensen", "genryu", "genwan", "genjyuu", "全字庫",
];

async function enumerateLocalCJKFamilies(): Promise<string[]> {
	// 途徑 1（實證打通）：Obsidian 桌面渲染進程 require('child_process') 可用
	// → 跨平臺系統字體枚舉（Linux fc-list／macOS 字體目錄／Windows 註冊表）。
	const viaNode = enumerateViaNode();
	if (viaNode.length) return viaNode;
	// 途徑 2：Web Local Font Access API（瀏覽器態備用；Obsidian Electron 未啟用，
	// 實證 navigator.queryLocalFonts undefined——保留為未來啟用時的通路）
	try {
		const nav = navigator as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> };
		const q = nav.queryLocalFonts;
		if (typeof q !== "function") return [];
		const fonts = await q.call(navigator);
		const seen = new Set<string>();
		for (const f of fonts) {
			const fam = f.family ?? "";
			if (!fam) continue;
			const lower = fam.toLowerCase();
			if (HEALTHY_FAMILY_CANDIDATES.some((c) => c.toLowerCase() === lower.toLowerCase())) continue;
			if (LOCAL_FONT_CJK_HINTS.some((h) => lower.includes(h))) seen.add(fam);
		}
		return Array.from(new Set(seen));
	} catch {
		return []; // 授權拒絕／不支援——靜默降級
	}
}

/**
 * Node 途徑系統字體枚舉（Obsidian 桌面渲染進程 require('child_process') 可用，
 * 實證：Linux fc-list；macOS/Windows 掃字體目錄檔名。族名去 .otf/.ttf/.ttc
 * 副檔名後直接當 family 嘗試（fontconfig 名與 CSS family 名可能略有出入，
 * 行為探測把關：量不到推進的自然淘汰，零誤傷）。
 */
function enumerateViaNode(): string[] {
	try {
		const req = (window as unknown as { require?: (m: string) => unknown }).require;
		if (typeof req !== "function") return [];
		const cp = req("child_process") as { execSync?: (c: string, o?: unknown) => Buffer } | undefined;
		if (!cp?.execSync) return [];
		const out: string[] = [];
		// 平臺判斷用 obsidian Platform（門禁 [API-NODE] 禁 process.*）
		if (Platform.isMacOS) {
			// macOS：掃字體目錄檔名去副檔名與樣式尾近似族名
			const osMod = window.require("os") as { homedir?: () => string };
			const home = typeof osMod?.homedir === "function" ? osMod.homedir() : "~/Library/Fonts";
			for (const dir of ["/System/Library/Fonts", "/Library/Fonts", `${home}/Library/Fonts`]) {
				try {
					const ls = cp.execSync(`ls "${dir}"`, { timeout: 5000 }).toString();
					for (const f of ls.split("\n")) {
						if (!/\.(otf|ttf|ttc)$/i.test(f)) continue;
						const fam = f.replace(/\.(otf|ttf|ttc)$/i, "").replace(/[- ](Bold|Light|Regular|Medium|Heavy|Italic)$/i, "");
						out.push(fam);
					}
				} catch { /* 目錄不存在 */ }
			}
		} else if (Platform.isWin) {
			try {
				const reg = cp.execSync('reg query "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts"', { timeout: 5000 }).toString();
				for (const line of reg.split("\n")) {
					const m = line.match(/REG_SZ\s+(.+?)\s+\((TrueType|OpenType)\)/);
					if (m?.[1]) out.push(m[1].trim());
				}
			} catch { /* 註冊表讀取失敗 */ }
		} else {
			try { out.push(...cp.execSync("fc-list :lang=zh family", { timeout: 5000 }).toString().split("\n")); } catch { /* fc-list 無則空 */ }
		}
		// 過濾：非空、非靜態清單已有、CJK 線索命中
		const seen = new Set<string>();
		for (const fam of out) {
			const f = fam.trim();
			if (!f) continue;
			if (HEALTHY_FAMILY_CANDIDATES.some((c) => c.toLowerCase() === f.toLowerCase())) continue;
			const lower = f.toLowerCase();
			if (LOCAL_FONT_CJK_HINTS.some((h) => lower.includes(h))) seen.add(f);
		}
		return Array.from(seen);
	} catch {
		return [];
	}
}

/** 本地字體枚舉緩存（一次；空結果不緩存——授權可能下次手勢後取得） */
let localFamilies: string[] | undefined = undefined;

async function getLocalCJKFamilies(): Promise<string[]> {
	if (localFamilies !== undefined) return localFamilies;
	const list = await enumerateLocalCJKFamilies();
	if (list.length) localFamilies = list; // 空結果不緩存（授權拒絕可重試）
	return list;
}

/**
 * 健康族探測：頁內建探測 span（直排、移出視口）逐候選族量推進，
 * 選比值 ≥0.9 的第一個。
 * 陷阱（實錘）：visibility:hidden 在 vertical-rl 下量測塌下量測塌縮——須可見＋
 * left:-9999px 移出視口。
 */
function probeHealthyFamily(sample: string, extraCandidates: readonly string[] = []): string | null {
	try {
		for (const fam of [...extraCandidates, ...HEALTHY_FAMILY_CANDIDATES]) {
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

/**
 * 修：官方「文字字型」的族**優先成為探測候選**。
 * 病竈：iPad 用戶在官方設置預設 PingFang HK 作為文字字型——探測候選清單
 * 裡 PingFang SC 排前，若命中別的族，healthyFamily 固定＝官方棧被覆蓋到
 * 別的字體去。正解：解析 --font-text 棧頭的用戶族（剔除「??」後）放探測
 * 候選**最前**——用戶選的族直排健康（PingFang 系本來健康）即直接命中它，
 * 用戶選擇最高優先；用戶族 unhealthy（罕見）才輪到靜態清單兜底。
 */
function getOfficialFirstFamilies(): string[] {
	try {
		const v = getComputedStyle(document.body).getPropertyValue("--font-text").trim();
		if (!v) return [];
		// 逐族解析：引號族名與裸族名；剔除「??」壞族與 generic（serif/sans-serif 等）
		const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "inherit"]);
		const fams: string[] = [];
		for (const m of v.matchAll(/"([^"]+)"|([^,]+)/g)) {
			const f = (m[1] ?? m[2] ?? "").trim();
			if (!f) continue;
			const lower = f.toLowerCase();
			if (lower === "??" || GENERIC.has(lower)) continue;
			if (!fams.some((x) => x.toLowerCase() === lower)) fams.push(f);
		}
		return fams;
	} catch {
		return [];
	}
}

let healthyOfficialHead: string | null = null;
/** 健康族緩存（防死鎖：null 不入緩存，下輪重試——教訓） */
function getHealthyFamily(): string | null {
	// v0.3.64：官方「文字字型」用戶族最優先探測——用戶選擇最高優先。
	// 官方棧頭變動（用戶改設置）→緩存失效重探：healthyFamily 若非官方首族
	// 則作廢（用戶改選字型後須重新對準）。
	const officialFams = getOfficialFirstFamilies();
	const officialHead = officialFams[0] ?? "";
	// v0.3.77（審計修）：舊邏輯「healthyFamily!==officialHead 即作廢」在命中
	// 靜態候選族（≠官方棧頭，常態）時每輪恒真→緩存永久失效、每次調用全量重探。
	// 改：緩存以「官方棧頭指紋」記錄——棧頭沒變就沿用緩存（用戶改設置仍會失效重探）。
	if (healthyFamily !== undefined && officialHead && healthyFamily !== officialHead) {
		if ((healthyOfficialHead ?? null) === officialHead) {
			// 棧頭未變而緩存值≠棧頭＝正常命中態（用戶自選族），保留緩存
		} else {
			healthyFamily = undefined;
		}
	}
	healthyOfficialHead = officialHead;
	if (healthyFamily === undefined) {
		const found =
			probeHealthyFamily("漢字測試", officialFams) ??
			null;
		if (found) {
			healthyFamily = found;
			healthyOfficialHead = officialHead;
		}
	}
	return healthyFamily ?? null;
}

/**
 * 全量健康族解析（含本地枚舉）：靜態候選探測失敗時，枚舉用戶自裝
 * 字體（queryLocalFonts，須授權；拒絕/不支援靜默回空）併入候選尾隊重探。
 * applyVerticalLsFix 主入口保持同步冪等——本地枚舉為異步補充路徑：每次主掃描
 * 未命中時觸發一次（localFontsProbe 防重入），命中後寫 healthyFamily 緩存，
 * 下輪 applyVerticalLsFix 正常掛上。
 */
function probeWithLocalFonts(): void {
	if (localFontsProbe) return; // 防重入
	const run = async (): Promise<void> => {
		const extra = await getLocalCJKFamilies();
		if (extra.length) {
			const found = probeHealthyFamily("漢字測試", extra);
			if (found) healthyFamily = found;
		}
	};
	localFontsProbe = run()
		.then(() => { localFontsProbe = null; })
		.catch(() => { localFontsProbe = null; });
}

/**
 * 讀官方「外觀→字型」設置並重組棧。Obsidian 官方設置存在 body
 * cssSettings：--font-text（文字字型）等。兩個關鍵：
 *  1. 官方預設（用戶未設）也回完整棧，且棧頭是「??」壞族名（s02 實證）——
 *     壞族對 CJK 有字形（折疊渲染）＝疊印元兇，**須從官方棧剔除**。
 *  2. 用戶選的官方字型若是健康拉丁族，保留在棧頭（拉丁渲染跟官方設置）；
 *     若用戶明確選了某 CJK 族，該族保留在健康族之後（先試健康族保命，
 *     用戶族緊隨——若用戶族直排健康，probe 應直接命中它，棧頭即它）。
 * 重組：剔除「??」壞族 → `官方棧(淨化), "<健康族>", sans-serif`。
 */
function getOfficialFontStack(): string {
	try {
		const v = getComputedStyle(document.body).getPropertyValue("--font-text").trim();
		if (!v) return "";
		// 剔除「??」壞族名（疊印元兇；可能出現多次）
		const cleaned = v.replace(/"\?\?",\s*/g, "").replace(/"\?\?",\s*/g, "").replace(/^\s*,\s*/, "");
		return cleaned;
	} catch {
		return "";
	}
}

/**
 * 代碼區塊（pre/code）等寬疊印修。官方 --font-monospace 預設棧頭
 * 「??」壞族（v01 CDP 實證），code/pre 元素自帶 font-family 規則、sizer 覆蓋
 * 斷不進——逐元素掛淨化等寬棧：官方等寬棧（剔除「??」與 generic 佔位）＋
 * 健康等寬族＋健康族兜底。同 data-li-font-fix 標（cleanup 統一清）、切橫排
 * 零殘留。冪等：逐元素已有標即跳過。
 */
const MONO_HOST_SELECTOR = "pre, pre code, code";

function getOfficialMonoStack(): string {
	try {
		const v = getComputedStyle(document.body).getPropertyValue("--font-monospace").trim();
		if (!v) return "";
		const GENERIC = new Set(["monospace", "ui-monospace", "inherit"]);
		const fams: string[] = [];
		// v0.3.66 實證：值內引號位置不定（有嵌套引號實錘）——先剝全部引號再
		// 逗號切分，引用時統一加引號（含 ? 壞族剔除）。
		for (const part of v.replace(/"/g, "").split(",")) {
			const f = part.trim();
			if (!f) continue;
			const lower = f.toLowerCase();
			if (lower === "??" || GENERIC.has(lower)) continue;
			if (!fams.some((x) => x.toLowerCase() === lower)) fams.push(f);
		}
		return fams.map((f) => (/^[A-Za-z0-9_-]+$/.test(f) ? f : `"${f}"`)).join(", ");
	} catch {
		return "";
	}
}

function applyMonospaceFontFix(root: HTMLElement, healthyFam: string): void {
	const official = getOfficialMonoStack();
	const stack = `${official}, "Noto Sans Mono CJK SC", "${healthyFam}", monospace`;
	root.style.setProperty("--li-mono-fixed", stack);
	for (const el of Array.from(root.querySelectorAll<HTMLElement>(MONO_HOST_SELECTOR))) {
		if (el.dataset.liFontFix) continue;
		el.style.setProperty("font-family", "var(--li-mono-fixed)", "important");
		el.dataset.liFontFix = "mono";
	}
}

/**
 * v0.3.72：標題疊印修（用戶紅燈：inline-title 檔名標題疊字）——官方 app.css
 * `.inline-title { font-family: … }` 直接命中標題元素、蓋過繼承的淨化棧
 * （z90 實證 inline-title 棧頭「??」而 cm-header 已隨 cm-content 淨化）。
 * 編輯態與閱讀態 .inline-title 都逐個掛 inline important 淨化棧（同族組合
 * 與主棧一致：官方淨化棧＋健康族＋內嵌族尾）。冪等：li-title-fix 標防重。
 */
function applyTitleFontFix(root: HTMLElement, healthyFam: string): void {
	const official = getOfficialFontStack();
	const stack = `${official}, "${healthyFam}", ${fullBundledFamilyTail()}, sans-serif`;
	// v0.3.72 陷阱修正：編輯態 inline-title 在 .cm-sizer（cm-content 的兄弟），
	// root=cm-content 時 querySelector 挖不到（z92 實證）——掃描域上提至
	// 最近共同容器（cm-editor / preview sizer）。
	const scope = root.closest(".cm-editor") ?? root.closest(".markdown-preview-sizer") ?? root;
	for (const el of Array.from(scope.querySelectorAll<HTMLElement>(".inline-title"))) {
		if (el.dataset.liTitleFix) continue;
		el.style.setProperty("font-family", stack, "important");
		el.dataset.liTitleFix = "1";
	}
}

/**
 * v0.3.80（用戶令：表格疊字）：表格 cell 疊印修——官方 app.css 對 td/th 有直接
 * font-family 規則（zh1 實證：td/th computed 棧頭「??」, "??"，繼承斷裂＝疊字；
 * 同 0.3.72 標題病）。逐元素掛 inline important 淨化棧（官方棧＋健康族＋內嵌族尾）。
 * 掃描域同標題修：closest('.cm-editor'/'preview sizer')（table widget 是 cm-content
 * 直接子元素，root=cm-content 可命中；閱讀態走 sizer）。同 data-li-font-fix 標防重。
 */
function applyTableFontFix(root: HTMLElement, fam: string): void {
	try {
		const official = getOfficialFontStack();
		const stack = `${official}, "${fam}", ${fullBundledFamilyTail()}, sans-serif`;
		const scope = root.closest(".cm-editor") ?? root.closest(".markdown-preview-sizer") ?? root;
		for (const el of Array.from(scope.querySelectorAll<HTMLElement>("td, th"))) {
			if (el.dataset.liTableFix) continue;
			el.style.setProperty("font-family", stack, "important");
			el.dataset.liTableFix = "1";
		}
	} catch { /* 隔離 */ }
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
		// v0.3.66：mono 掛載須獨立於 root 早退——code/pre 漸進渲染後到，
		// 重調時（sweep/輪詢）須對新出現的元素補掛。
		const famEarly = root.dataset.liFontFix && root.dataset.liFontFix !== "fallback-ls"
			? root.dataset.liFontFix
			: null;
		if (famEarly) {
			applyMonospaceFontFix(root, famEarly);
			// v0.3.72：標題補掛（重入路徑：官方漸進渲染後到的 inline-title）
			applyTitleFontFix(root, famEarly);
			// v0.3.80：表格 cell 補掛（漸進渲染後到的 table widget）
			applyTableFontFix(root, famEarly);
			// v0.3.68：草地文種直排島補掛（漸進渲染後到的文本節點）
			applyGrasslandIslands(root);
			return;
		}
		if (root.dataset.liFontFix) return; // 已掛（保底）
		const fam = getHealthyFamily();
		if (fam) {
			// v0.3.63：接入官方「外觀→字型」設置——官方「文字字型」（--font-text）
			// 優先（用戶在官方設置選什麼渲染什麼），健康族兜底治疊印；等寬
			// （code/pre）由官方 --font-monospace 繼承鏈自然生效（本覆蓋只掛
			// sizer 級，code/pre 的 monospace 棧由官方 CSS 變數供給，健康族追加）。
			// 注意：inline style 會斷 CSS 變數繼承——須把官方棧值拼進 inline 棧頭。
			const official = getOfficialFontStack();
			// v0.3.67：棧尾補全量內嵌族——sizer inline 棧斷 body !important 棧
			// 繼承，八思巴/回鶻等文種字元須 fallback 內嵌族才有正常字形。
			// v0.3.71：inline 加 !important——bundled-fonts 的
			// `.cm-editor .cm-content { font-family: var(--font-text)… !important }`
			// 直接命中 cm-content（作者 !important 勝 inline normal，z71 實證
			// computed 仍「??」棧＝編輯態疊印紅燈根因）；sizer 不被該規則命中
			// 故 0.3.63 起閱讀態一直正常。inline important 勝 stylesheet
			// important（同 0.3.66 mono 修先例）＋bundled-fonts 豁免選擇器。
			root.style.setProperty("font-family", `${official}, "${fam}", ${fullBundledFamilyTail()}, sans-serif`, "important");
			root.dataset.liFontFix = fam;
			// v0.3.66：代碼區塊（pre/code）疊印修——等寬棧由官方 --font-monospace
			// 供給，預設棧頭「??」壞族（v01 實證）且 sizer 覆蓋斷不了 code 自己
			// 的 font-family 規則——逐元素掛淨化棧：官方等寬棧（淨化）＋健康等寬
			// ＋健康族兜底。同 data-li-font-fix 標，cleanup 統一清。
			applyMonospaceFontFix(root, fam);
			// v0.3.72：標題（inline-title）疊印修——官方 app.css 直接命中標題
			applyTitleFontFix(root, fam);
			// v0.3.80：表格 cell 疊印修——官方 td/th 直接 font-family 規則斷繼承
			applyTableFontFix(root, fam);
			// v0.3.68：草地文種（蒙/滿/回鶻/八思巴）直排島——文種專用棧＋
			// vertical-lr＋sideways，對齊轉寫面板渲染效果
			applyGrasslandIslands(root);
			return;
		}
		// 探測未全滅前，先觸發本地字體枚舉（異步補充路徑：用戶自裝字體兜底；
		// 命中後寫 healthyFamily 緩存，下一輪 applyVerticalLsFix 主路徑掛上）
		probeWithLocalFonts();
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
		// v0.3.66：等寬淨化棧變數清理
		for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-li-font-fix='mono'], [style*='--li-mono-fixed']"))) {
			el.style.removeProperty("--li-mono-fixed");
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
		// v0.3.68：草地文種直排島 unwrap 還原
		cleanupGrasslandIslands();
		// v0.3.72：標題 inline 淨化棧清理（還原官方 .inline-title 規則供給）
		for (const el of Array.from(document.querySelectorAll<HTMLElement>(".inline-title[data-li-title-fix]"))) {
			el.style.removeProperty("font-family");
			delete el.dataset.liTitleFix;
		}
		// v0.3.80：表格 cell 淨化棧清理
		for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-li-table-fix]"))) {
			el.style.removeProperty("font-family");
			delete el.dataset.liTableFix;
		}
		// observer teardown：root 樹即將拆——斷開全部觀察。
		// 全覆蓋修：原僅對 querySelectorAll('.markdown-preview-sizer, .cm-content')
		// teardown，漏掉選擇器不匹配但仍掛著 observer 的 root（如被插件自建容器、
		// 類名變動後的舊 root）——卸載後 observer 仍在、debounce 回調仍可能復活。
		// islandObservers 是 WeakMap 無迭代器，grassland-islands.ts 已另維護
		// activeObserverRoots（Set<HTMLElement>），遍歷它對全部活躍 root teardown。
		for (const root of Array.from(getActiveGrasslandRoots())) {
			teardownGrasslandIslands(root);
		}
		for (const sz of Array.from(document.querySelectorAll<HTMLElement>(".markdown-preview-sizer, .cm-content"))) {
			teardownGrasslandIslands(sz); // 保底（含選擇器命中但未入 Set 的極端情況）
		}
	} catch (err) {
		console.debug("[lilium] vertical font fix cleanup failed:", err);
	}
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
