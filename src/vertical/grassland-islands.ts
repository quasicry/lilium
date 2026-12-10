// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * v0.3.68：草地文種（蒙/滿/回鶻/八思巴）直排島——文檔正文對齊轉寫面板效果。
 *
 * 病根（w01/w04/w06 CDP 實證）：文檔直排＝整篇 vertical-rl + mixed + 全域棧，
 * 草地文種字符（蒙 U+1800–18AA、回鶻 U+10F70–10FAF、八思巴 U+A840–A87F）混在
 * 漢字直排裡：書向錯（蒙/回/八思巴天生 vertical-lr、字形側立 sideways）、字體
 * 錯（轉寫面板走 SCRIPTS.fontStack 文種專用棧，正文走全域棧靠 fallback）。
 *
 * 修法（對齊 translit-panel setWriting＋groupFontStack）：
 * 逐文本節點碼位偵測草地文種 run → 拆 inline-block span「直排島」——
 *   writing-mode: vertical-lr + text-orientation: sideways + 文種專用棧
 *   （buildScriptFontStack(scriptId)，用戶導入字體優先同轉寫面板）。
 * vertical-rl 容器內 inline-block vertical-lr 島＝獨立書向（CSS 規範），
 * 列進方向隨島自帶 vertical-lr，不擾動外層 rl 列序。
 *
 * 冪等：span 掛 data-li-grassland 標防重；cleanup unwrap 還原零殘留。
 */
import { buildScriptFontStack } from "../font-registry";
import { cssFontStack } from "../translit-ui";
import type { ScriptId } from "../languages";

/** 草地文種碼位 → ScriptId（對齊 SCRIPTS 權威表的碼位區段） */
const GRASSLAND_RANGES: ReadonlyArray<[number, number, ScriptId]> = [
	[0x1800, 0x18af, "mongolian"], // 蒙古文（含滿文/錫伯補充區同段）
	[0x10f70, 0x10faf, "olduyghur"], // 回鶻文（含組合點/標點）
	[0xa840, 0xa87f, "phagspa"], // 八思巴文
];

/** 字符碼位 → 草地文種 id（非草地回 null） */
function scriptForCode(cp: number): ScriptId | null {
	for (const [lo, hi, id] of GRASSLAND_RANGES) {
		if (cp >= lo && cp <= hi) return id;
	}
	return null;
}

/** 文本節點是否含草地文種字符 */
function hasGrassland(text: string): boolean {
	for (const ch of text) {
		if (scriptForCode(ch.codePointAt(0)!)) return true;
	}
	return false;
}

/** 拆 span 標（dataset 鍵禁連字號——「li-grassland」作 dataset 鍵拋
 *  SyntaxError 實錘；駝峰鍵 data 屬性自動映射連字號） */
const ISLAND_TAG = "liGrassland";

/**
 * 對一個文本節點做草地 run 拆殼：逐字符掃描，連續同文種字符（連同
 * 緊鄰的同文種組合符/空白間隔）合併成 run，拆出 inline-block 島 span。
 * 純漢文/拉丁文本節點不動（無碼位命中即跳過，零成本）。
 */
function splitGrasslandRuns(node: Text): void {
	const text = node.textContent ?? "";
	if (!hasGrassland(text)) return;
	const doc = node.ownerDocument;
	const frag = doc.createDocumentFragment();
	let i = 0;
	let touched = false;
	while (i < text.length) {
		const cp = text.codePointAt(i)!;
		const script = scriptForCode(cp);
		if (!script) {
			// 非草地字符：連續非草地段直接落 frag
			let j = i + (cp > 0xffff ? 2 : 1);
			while (j < text.length && !scriptForCode(text.codePointAt(j)!)) {
				j += text.codePointAt(j)! > 0xffff ? 2 : 1;
			}
			frag.appendChild(doc.createTextNode(text.slice(i, j)));
			i = j;
			continue;
		}
		// 草地 run：連續草地字符（同文種段內任意字符都收——蒙/滿同段混排常態）
		let j = i;
		let end = i;
		while (j < text.length) {
			const c2 = text.codePointAt(j)!;
			if (scriptForCode(c2)) {
				end = j + (c2 > 0xffff ? 2 : 1);
			}
			j += c2 > 0xffff ? 2 : 1;
		}
		const span = doc.createElement("span");
		span.className = "li-grassland-island";
		span.dataset[ISLAND_TAG] = script;
		span.textContent = text.slice(i, end);
		applyIslandStyle(span, script);
		frag.appendChild(span);
		i = end;
		touched = true;
	}
	if (!touched) return;
	node.parentNode?.replaceChild(frag, node);
}

/** 島樣式：vertical-lr＋sideways＋文種專用棧（同轉寫面板 setWriting＋groupFontStack）
 *  v0.3.70（用戶令）：八思巴文逐字符 upright 直立——八思巴 Unicode 字形本按
 *  直立繪製（與蒙/滿/回鶻的側立設計不同），sideways 會把頭轉向右側呈側躺；
 *  用戶裁定八思巴字符須「順時針旋轉90°直立起來」（即 upright 直立、列自上
 *  而下），蒙/滿/回鶻維持 sideways 不動（轉寫面板書向不受影響）。 */
const UPRIGHT_SCRIPTS: ReadonlySet<string> = new Set(["phagspa"]);

function applyIslandStyle(span: HTMLElement, script: ScriptId): void {
	span.style.setProperty("writing-mode", "vertical-lr");
	span.style.setProperty("text-orientation", UPRIGHT_SCRIPTS.has(script) ? "upright" : "sideways");
	span.style.setProperty("direction", "ltr");
	span.style.display = "inline-block";
	const stack = buildScriptFontStack(script);
	if (stack && stack.length) {
		span.style.setProperty("font-family", cssFontStack(stack));
	}
}

/**
 * 入口：root（preview sizer / cm-content）內全部文本節點做草地拆殼。
 * 冪等：已有島標的元素跳過；已是島內文本不重入（TreeWalker 不入 span 子樹
 * 由 span 過濾器擋）。
 *
 * v0.3.68 迟到兜底：首輪拆殼時正文可能未掛（官方漸進渲染／快照注入後到），
 * 外部重調源不可靠（x01/x09 實證：szTag 已掛、島恆 0）——掛 MutationObserver
 * 觀察 root 子樹新增文本節點，自動補拆（防重：全量碼位快篩＋島標防重入；
 * observer 每 root 一個、root 移除時斷開）。
 */
const islandObservers = new WeakMap<HTMLElement, MutationObserver>();

export function applyGrasslandIslands(root: HTMLElement): void {
	try {
		const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
			acceptNode(n: Text): number {
				const el = n.parentElement;
				if (!el) return NodeFilter.FILTER_REJECT;
				// 島內／已處理元素內不重入
				if (el.closest(".li-grassland-island") || el.closest(`[data-${ISLAND_TAG.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}]`)) {
					return NodeFilter.FILTER_REJECT;
				}
				return NodeFilter.FILTER_ACCEPT;
			},
		});
		const targets: Text[] = [];
		let n: Node | null;
		while ((n = walker.nextNode())) targets.push(n as Text);
		for (const t of targets) splitGrasslandRuns(t);
		// 迟到兜底 observer：一次掛上常駐（root 存續期內新增文本自動補拆）
		if (!islandObservers.has(root)) {
			const mo = new MutationObserver(() => {
				try { applyGrasslandIslands(root); } catch { /* 隔離 */ }
			});
			mo.observe(root, { childList: true, subtree: true });
			islandObservers.set(root, mo);
		}
	} catch {
		/* 隔離 */
	}
}

/** teardown：斷開 root 的島 observer（插件卸載/切橫排調用） */
export function teardownGrasslandIslands(root: HTMLElement): void {
	try {
		islandObservers.get(root)?.disconnect();
		islandObservers.delete(root);
	} catch {
		/* 隔離 */
	}
}

/** 切橫排去污染：unwrap 全部島 span 還原文本（cleanup 調用） */
export function cleanupGrasslandIslands(): void {
	try {
		for (const span of Array.from(document.querySelectorAll<HTMLElement>(".li-grassland-island"))) {
			if (!span.parentNode) continue;
			span.parentNode.replaceChild(span.ownerDocument!.createTextNode(span.textContent ?? ""), span);
		}
	} catch {
		/* 隔離 */
	}
}
