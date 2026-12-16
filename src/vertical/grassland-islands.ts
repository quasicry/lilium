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

/** observer 範圍過濾用：草地字符快篩（v0.3.144 修：蒙文段原誤寫 [\u1800]
 *  單碼位——蒙/滿正文字符 U+1820-1842 等不含 U+1800 即漏判，observer 補拆失效；
 *  對齊 scriptForCode 的 GRASSLAND_RANGES 全段。模組級常量免每回調 new RegExp）。 */
const GRASS_RE = new RegExp("[\u1800-\u18af]|[\u{10f70}-\u{10faf}]|[\u{a840}-\u{a87f}]", "u");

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
		// 草地 run：草地字符＋段內空白/ZWJ 保持連續（v0.3.144 修：v0.3.143 的
		// 純連續截斷把蒙文詞間空格 U+0020 與 ZWJ U+200D 切開成多島——直排下
		// 各島獨立斷列逐詞換列、ZWJ 破壞詞中形式 shaping。語義＝run 內收錄
		// 「草地字符＋空白系＋ZWJ」，僅遇**實義非草地字符**（漢/拉丁/標點等）
		// 截斷——v0.3.143 修的吞字（蒙-漢-蒙整段吞島）同時不復發）。
		let j = i;
		let end = i;
		while (j < text.length) {
			const c2 = text.codePointAt(j)!;
			const isGrass = scriptForCode(c2) !== null;
			const isSep = c2 === 0x0020 || (c2 >= 0x2000 && c2 <= 0x200a) || c2 === 0x200d;
			if (!isGrass && !isSep) break;
			if (isGrass) end = j + (c2 > 0xffff ? 2 : 1);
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
 *  v0.3.70（既定裁定）曾將八思巴改 upright——v0.3.146（既定裁定 A）回退：
 *  languages.ts phagspa profile 註釋明載「同蒙古文版式，字形側立」＝sideways，
 *  且 Noto Sans PhagsPa 字形按側立書寫設計（Unicode 官方豎排側立方案），
 *  upright 疊加旋轉致字形躺倒方向錯誤。蒙/滿/回鶻/八思巴全 sideways 對齊。 */
const UPRIGHT_SCRIPTS: ReadonlySet<string> = new Set([]);

function applyIslandStyle(span: HTMLElement, script: ScriptId): void {
	span.style.setProperty("writing-mode", "vertical-lr");
	span.style.setProperty("text-orientation", UPRIGHT_SCRIPTS.has(script) ? "upright" : "sideways");
	span.style.setProperty("direction", "ltr");
	span.style.display = "inline-block";
	// v0.3.160（直排島列跑位修復·v0.3.159 方案反實錘重做）：島 inline-block
	// 的 block 向厚度＝繼承 line-height。三組實測（preview CDP 幾何）：
	// ①繼承 24px：box 佔滿列行進、起邊 baseline 橫移偏右 3px 侵下列；
	// ②v0.3.159 line-height:1：box 收窄 16px 但 sideways 八思巴字形視覺
	//   寬 22px（字體行高）左右溢出 box 各 3px——左壓同列「他」字
	//   （179-194 交疊 15px）、右侵下列＝「向右跑位更多」真機實錘；
	// ③line-height:1.4＋vertical-align:top：box 174-196（22px 容字形
	//   22px）、不侵下列（199 起）、與列起邊僅差 1px——最優。
	span.style.setProperty("line-height", "1.4");
	span.style.setProperty("vertical-align", "top");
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

/** 復活修：teardown 後已排程的 120ms debounce 回調仍會 applyGrasslandIslands
 *  並因 !islandObservers.has(root) 重新掛 observer（卸載後復活）。per-root
 *  拆除旗標——teardown 置位；apply 入口檢查已拆除即直接 return（不重掃
 *  不重掛）。未拆除的正常 apply 路徑不受影響。 */
const tornDownRoots = new WeakSet<HTMLElement>();

/** WeakMap 無迭代器——另維護活躍 root 集合，供 cleanup 全覆蓋 teardown。 */
const activeObserverRoots = new Set<HTMLElement>();

export function applyGrasslandIslands(root: HTMLElement): void {
	if (tornDownRoots.has(root)) return; // 已拆除：不重掃不重掛（防卸載後復活）
	try {
		// v0.3.145（既定裁定）：編輯態停用草地島——CM6 對編輯器 DOM 有控制權，
		// 外部 replaceChild 插島被立即回滾（cf228/229 實錘 1s 內島數歸 0），
		// 掛了也是白掛還白付 TreeWalker 成本；編輯態字形由 cm-content 字體修復
		// 內嵌族 fallback 供給。閱讀態（preview sizer）不受影響。
		if (root.classList.contains("cm-content")) return;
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
		// 迟到兜底 observer：一次掛上常駐（root 存續期內新增文本自動補拆）。
		// v0.3.143（P0 性能修）：實測滿/蒙文直排插入 ≥4 字元即渲染進程無限凍結
		// （100% CPU >30min，cf204-213 實錘）——舊回調無 debounce 且處理自身
		// mutation 再觸發，每次擊鍵 O(全 root) TreeWalker 重掃失控。修三件：
		// ① mutation 範圍過濾：僅處理「新增了含草地字符的文本節點」的記錄；
		// ② 處理期 disconnect＋處理畢 re-observe：徹底斬斷自觸發遞歸；
		// ③ debounce 120ms：擊鍵突發合併為一次全掃。 */
		if (!islandObservers.has(root)) {
			let timer: ReturnType<typeof setTimeout> | null = null;
			const mo = new MutationObserver((recs) => {
				try {
					// ① 範圍過濾：只認「加入節點含草地文本」的 childList 記錄
					let relevant = false;
					for (const r of recs) {
						if (r.type === "characterData") {
							const t = r.target as Text | null;
							const el = t?.parentElement;
							if (t && el && !el.closest(".li-grassland-island")) {
								const tx = t.textContent ?? "";
								if (tx && (tx.length > 512 || GRASS_RE.test(tx))) { relevant = true; break; }
							}
							continue;
						}
						for (const n of Array.from(r.addedNodes)) {
							if (n.nodeType !== 3) continue;
							const t = n as Text;
							const el = t.parentElement;
							if (!el || el.closest(".li-grassland-island")) continue;
							const tx = t.textContent ?? "";
							if (!tx) continue;
							// v0.3.144：512 上限只作「快篩捷徑」——過大文本直接觸發全掃，
							// 不得靜默丟棄（大段蒙文粘貼漏拆實錘隱患）。
							if (tx.length > 512 || GRASS_RE.test(tx)) { relevant = true; break; }
						}
					if (relevant) break;
				}
				if (!relevant) return;
				if (tornDownRoots.has(root)) return; // 已拆除：不再排程
				// ③ debounce：突發擊鍵合併
				if (timer !== null) return;
					timer = setTimeout(() => {
						timer = null;
						if (tornDownRoots.has(root)) return; // 已拆除：排程回調不得復活 observer
						try {
							// ② 斬自觸發：處理期不聽、畢後恢復
							mo.disconnect();
							applyGrasslandIslands(root);
						} catch (err) {
							console.debug("[lilium] grassland-islands debounce apply failed:", err);
						} finally {
							if (islandObservers.get(root) === mo) {
								mo.observe(root, { childList: true, subtree: true });
							}
						}
					}, 120);
				} catch (err) {
					console.debug("[lilium] grassland-islands mutation handling failed:", err);
				}
			});
			// v0.3.144：補 characterData——CM6 contenteditable 拼寫修正/normalize()
			// 就地改寫文本不產生 addedNodes，舊配置漏掉此類合法更新。
			mo.observe(root, { childList: true, subtree: true, characterData: true, characterDataOldValue: false });
			islandObservers.set(root, mo);
			activeObserverRoots.add(root);
		}
	} catch (err) {
		console.debug("[lilium] grassland-islands apply failed:", err);
	}
}

/** cleanup 全覆蓋用：活躍 root 快照（WeakMap 無迭代器的替代遍歷面） */
export function getActiveGrasslandRoots(): HTMLElement[] {
	return Array.from(activeObserverRoots);
}

/** teardown：斷開 root 的島 observer（插件卸載/切橫排調用） */
export function teardownGrasslandIslands(root: HTMLElement): void {
	try {
		// 復活修：先置拆除旗標，再斷開——已排程的 120ms debounce 回調入口檢查
		// 旗標直接 return，不會因 !islandObservers.has(root) 重新掛 observer。
		tornDownRoots.add(root);
		islandObservers.get(root)?.disconnect();
		islandObservers.delete(root);
		activeObserverRoots.delete(root);
	} catch (err) {
		console.debug("[lilium] grassland-islands teardown failed:", err);
	}
}

/** 切橫排去污染：unwrap 全部島 span 還原文本（cleanup 調用） */
export function cleanupGrasslandIslands(): void {
	try {
		for (const span of Array.from(document.querySelectorAll<HTMLElement>(".li-grassland-island"))) {
			if (!span.parentNode) continue;
			span.parentNode.replaceChild(span.ownerDocument!.createTextNode(span.textContent ?? ""), span);
		}
	} catch (err) {
		console.debug("[lilium] grassland-islands cleanup failed:", err);
	}
}
