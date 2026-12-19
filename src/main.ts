// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * lilium —— 辭典＋轉寫薄殼
 *
 * 本插件只承擔：
 *   1. DictFeature（lilium 辭典全功能：mdx/校勘/hover/全檢/變體標註…）
 *   2. 轉寫文種庫（梵/巴/藏/蒙/滿/回鶻/悉曇/蘭札…）＋選中轉換命令
 *   3. 設置頁（dict 段＋反饋＋贊助）
 *
 * 舊使用者遷移：data.json 的 dict / dictStore / dictLookupCache 命名空間照舊讀寫；
 * vw 命名空間保留不寫不刪（lilium 重新啟用時資料仍在）。
 */
import { Plugin, addIcon, MarkdownView, Platform, setIcon, WorkspaceLeaf, debounce } from "obsidian";
import { LILIUM_ICON_ID, LILIUM_ICON_SVG, LI_DIRECTION_ICON_ID, LI_DIRECTION_ICON_SVG, LI_DIRECTION_ICON_H_ID, LI_DIRECTION_ICON_H_SVG } from "./brand-lilium-icon";
import { registerNumberIcons } from "./command-number-icons";
import { liNotice } from "./ui-hig";
import { guardSync } from "./safety";
import { LangCode, langFromObsidian, t } from "./i18n";
import { listSchemes } from "./translit-common";
import { schemeLabel } from "./translit-ui";
import { MAX_TRANSLIT_CHARS, isTranslitTooLong } from "./dict/translit-run";
import { DictFeature } from "./dict/plugin";
import { attachGlobalKbGate } from "./dict/viewport-fit";
import { DataMutex } from "./shared/data-mutex";
import { VWSettings, DEFAULT_SETTINGS, LiSettingsTabMain } from "./settings";
import { ensureBundledFonts, reattachBundledFontFaces, unloadBundledFontFaces } from "./bundled-fonts";
import { registerSubjoinLineHeight } from "./subjoin-line-height";
import { subjoinLineDecorations } from "./subjoin-cm-decorations";
import { tibSubjoinDisplayDecorations } from "./tib-subjoin-display";
// 轉寫文種庫（registerScheme side-effect）
import "./tibetan";
import "./indic";
import "./aligali";
import "./uyghur";
import "./olduyghur";
import "./manichaean";
import "./brahmic";
import "./siddham";
import "./kharoshthi";
import "./brahmi";
import "./phagspa";
import "./marchen";
import "./zanabazar";
import "./soyombo";
import "./mongolian";
import "./mongolian-ime-scheme";
import { manchuToMollendorff, mollendorffToManchu, looksLikeManchuUnicode } from "./manchu"; // B34：Notice 判定用（pre-B2 原狀）
import { paraHighlightExtension, forceParaHighlightRefresh } from "./editor-para-highlight";
import { installPinchZoom, stepZoom, clampZoom, ZOOM_DEFAULT } from "./editor-pinch-zoom";
import { flowFor } from "./vertical/script-flow";
import { applyEditorFlow, teardownEditorFlow } from "./vertical/apply-editor-mode";
import { buildVerticalViewportExtension, syncEditorViewport, unpatchAllEditorViews } from "./vertical/editor-vertical-viewport";
import { installEditorScrollGuard } from "./vertical/editor-scroll-guard";
import { cleanupTableRowAlign } from "./vertical/table-row-align";
import { quoteBlockExtension } from "./editor-quote-block";
import { buildPanguExtension, forcePanguRefresh } from "./pangu-editor";
import { applyPanguToDom } from "./pangu-dom";
import { installTableCellVerticalNav } from "./editor-table-cell-nav";
import { buildVerticalSelectExtension } from "./vertical/vertical-select";
import { installFoldClickGate } from "./vertical/fold-click-gate";
import { installSwipeBlocker } from "./mobile-swipe-blocker";
import { installPreviewVirtualizer, type PreviewVirtualizer } from "./vertical/preview-virtualizer";
import { extractHeadingsFromLines, neighborHeading, verticalDirSign } from "./vertical/vertical-navigate";
import { runExportVerticalHtml } from "./vertical/export-vertical-html";
import { previewCacheFlowKey, previewCacheHas, previewCachePutFromSections, previewCacheInject, previewCacheDrop, previewCacheSetStat, previewCacheStatMatch, previewCacheDynamicIndexes } from "./vertical/preview-snapshot-cache";
import { applyVerticalLsFix, cleanupVerticalFontFix, ensureBundledVMetrics } from "./vertical/vertical-ls-fix";
import { createModeScrollSync, detectViewMode, viewModeOf, type ModeScrollSync } from "./mode-scroll-sync";

export default class VerticalWriterPlugin extends Plugin {
  /** v0.3.77：toggle 重入閘 */
  private flowToggleBusy = false;
  /** 虛擬化器所屬書向（lr/rl 隔離——書向翻轉即全拆重掛，防座標語義跨態污染） */
  private pvVirtFlow: string | null = null;
  settings!: VWSettings;
  dict?: DictFeature;
  /** 全域鍵盤閘卸載函式（attachGlobalKbGate 返回，onunload 摘除）。 */
  kbGateDetach?: () => void;
  /** 捏合縮放手勢卸載函式（installPinchZoom 返回，onunload 摘除）。 */
  private disposePinchZoom: (() => void) | null = null;
  /** 縮放倍率快取（寫入比較用——避免每幀重寫 CSS 變數）。 */
  private zoomCache: number = ZOOM_DEFAULT;
  /** 縮放落盤 debounce 計時器（手勢停穩 300ms 才 saveSettings——效能語義）。 */
  private zoomSaveTimer: number | null = null;
  /* 直排／橫排切換常駐入口 */
  private dirStatusEl: HTMLElement | null = null;
  private dirHeaderBtns: HTMLElement[] = [];
  /** 直排閱讀模式虛擬化器（leaf → 安裝實例） */
  private pvVirts = new Map<HTMLElement, PreviewVirtualizer>();
  private pvVirtTimer: number | null = null;
  // 預熱輪詢錶：須記錄到實例欄位，onunload 才能清（否則卸載窗口內殘留）
  private warmTimer: number | null = null;
  // v0.3.234（e68 定讞）：warm 與 install 解耦——leaf 復用重開新檔時
  // install 塊跳過＝新檔快照永不 put。記正在 warm 的 path 防重掛。
  private warmPath: string | null = null;
  // v0.3.234 常駐快照注入 observer（onload 一次建立、插件生命週期常駐）
  private injectMo: MutationObserver | null = null;
  /** v0.3.222（lilith v3.1.9 修法移植）：模式切換滾動錨定——孤兒模組接線。
   *  症狀＝模式切換/面板喚出後跳文檔開頭；錨定（beforeSwitch/afterSwitch）為正統通路，
   *  與 editor-scroll-guard（事件視窗守衛）並行補覆蓋。 */
  private modeScrollSync: ModeScrollSync = createModeScrollSync({
    isEnabled: () => true,
    getView: (leaf) => {
      const v = (leaf as { view?: unknown }).view;
      if (!v || typeof (v as { getMode?: unknown }).getMode !== "function") {
        // getMode 缺失仍允許（viewModeOf 兼容讀法處理 1.14 API 變更）
        if (!v || typeof (v as { currentMode?: unknown }).currentMode === "undefined") return null;
      }
      return {
        view: {
          getMode: () => viewModeOf(v) ?? "source",
          containerEl: (v as { containerEl?: HTMLElement }).containerEl ?? null,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CM6 內部 API 動態訪問（型別化需自寫 .d.ts，另行立項）——審計批次四。
          editor: (v as { editor?: any }).editor ?? null,
        },
      };
    },
    getPagedGoto: () => null, // lilium 無分頁接管
  });
  /** 每個 markdown leaf 上次見到的檢視模式（mode 變化＝切換發生，r72 W2 契約） */
  private modeLeaves = new WeakMap<object, string>();
  dataMutex!: DataMutex;
  /** 命令 id → 行動工具列序號圖示 id（registerNumberIcons 產物）。 */
  commandIconMap?: Record<string, string>;

  async onload(): Promise<void> {
    // v0.3.150b：構建版本自證——manifest 版本可被舊 main.js 冒用（iPad 真機
    // 實錘：manifest 顯示新版而行為是舊版，同步鏈只傳了 manifest 未傳 main.js）。
    // 階段化防護原則：loadSettings（data.json 讀取/解析）失敗不得拖垮整個插件載入——
    // 降級為默認設置繼續（命令註冊、dict 模組等後續階段照常），僅 console 留痕。
    this.dataMutex = new DataMutex(this);
    try {
      await this.loadSettings();
    } catch (e) {
      console.error("[lilium] 設置讀取失敗（data.json 損壞？），降級為默認設置:", e);
      this.settings = Object.assign({}, DEFAULT_SETTINGS);
    }
    // 撤：值殼拆包守衛——面板改橫排島，拆包機制整體廢止

    // 行動版工具列序號圖示：命令註冊順序即序號（01 起）。
    // dict 模組命令在 dict.init() 內註冊，序號延續（見 commandIconMap 傳入）。
    const translitCommandIds: string[] = [];
    for (const scheme of listSchemes()) {
      if (scheme.skipAutoCommands || scheme.hiddenFromPicker) continue;
      translitCommandIds.push(`${scheme.id}-convert`, `${scheme.id}-to-roman`, `${scheme.id}-to-native`);
    }
    translitCommandIds.push("manchu-mollendorff-to-unicode", "manchu-unicode-to-mollendorff");
    // dict 模組 6 個命令（plugin.ts 註冊）——序號延續：
    translitCommandIds.push("open-dictionary-view", "lookup-selection", "rescan-dictionaries", "open-bookmarks", "open-history", "fulltext-search");
    this.commandIconMap = registerNumberIcons(translitCommandIds);

    // 全域鍵盤閘：鍵盤開啟 → body.li-kb-open（CSS 藏官方白底三件）。全域生效——
    // 編輯器場景不豁免（官方輔助列鍵盤開啟期間藏，kh 歸零恢復）。
    this.kbGateDetach = attachGlobalKbGate(window);


    // 轉寫命令（選中轉換：→拉丁文 / →原文字；逐 scheme 註冊）
    // 命令名走 {scheme} 變數——T 透傳 vars 給 t()（i18n 層代換）。
    const T = (k: string, vars?: Record<string, string | number>) => t(this.uiLang(), k, vars);
    for (const scheme of listSchemes()) {
      if (scheme.skipAutoCommands) continue; // 蒙文 IME：下方專命令接管
      if (scheme.hiddenFromPicker) continue; // 隱藏方案不出命令面板（功能保留）
      // 命令名跟隨介面語言：schemeLabel 依 uiLang 取 label（zh-TW 全鍵備齊），
      // 後綴走 cmd.translitConvert/ToRoman/ToNative i18n——撤簡中硬編碼。
      const label = schemeLabel(scheme, this.uiLang());
      // 補回逐方案「自動互轉」命令
      this.addCommand({
        id: `${scheme.id}-convert`,
        icon: this.commandIconMap?.[`${scheme.id}-convert`],
        name: T("cmd.translitConvert", { scheme: label }),
        editorCallback: (editor) => {
          // 軟閘控：轉寫實驗關閉時，命令仍註冊（Obsidian 不支援運行時反註冊），
          // 但回調直接提示去開啟，保證「關實驗即零誤操作入口」。
          if (!this.settings.enableTransliteration) {
            liNotice(T("cmd.translitDisabled"));
            return;
          }
          try {
            const sel = editor.getSelection();
            const input = sel || editor.getValue();
            // A7：命令路徑與 translit-run.ts 面板路徑同閘——超長輸入提示分段，不轉
            //（面板探針實測 1MB 輸入即秒級凍結，防護必須對稱）。
            if (isTranslitTooLong(input)) {
              liNotice(T("dict.collation.translitTooLong").replace("{n}", MAX_TRANSLIT_CHARS.toLocaleString()), 6000);
              return;
            }
            const out = scheme.convert(input);
            if (sel) editor.replaceSelection(out);
            else editor.setValue(out);
            liNotice(out === input ? T("cmd.translitNoChange") : T("cmd.translitConverted"));
          } catch (e) {
            console.error(`[lilium] ${scheme.id}-convert:`, e);
            liNotice(T("common.operationFailed"));
          }
        },
      });
      this.addCommand({
        id: `${scheme.id}-to-roman`,
        icon: this.commandIconMap?.[`${scheme.id}-to-roman`],
        name: T("cmd.translitToRoman", { scheme: label }),
        editorCallback: (editor) => {
          try {
            const sel = editor.getSelection();
            const input = sel || editor.getValue();
            // A7 對稱閘：與 -convert 同閘，nativeToRoman 1MB 級輸入同樣可凍結 UI。
            if (isTranslitTooLong(input)) {
              liNotice(T("dict.collation.translitTooLong").replace("{n}", MAX_TRANSLIT_CHARS.toLocaleString()), 6000);
              return;
            }
            const out = scheme.nativeToRoman(input);
            if (sel) editor.replaceSelection(out);
            else editor.setValue(out);
            liNotice(T("cmd.translitConverted"));
          } catch (e) {
            console.error(`[lilium] ${scheme.id}-to-roman:`, e);
            liNotice(T("common.operationFailed"));
          }
        },
      });
      this.addCommand({
        id: `${scheme.id}-to-native`,
        icon: this.commandIconMap?.[`${scheme.id}-to-native`],
        name: T("cmd.translitToNative", { scheme: label }),
        editorCallback: (editor) => {
          try {
            const sel = editor.getSelection();
            const input = sel || editor.getValue();
            // A7 對稱閘：與 -convert 同閘。
            if (isTranslitTooLong(input)) {
              liNotice(T("dict.collation.translitTooLong").replace("{n}", MAX_TRANSLIT_CHARS.toLocaleString()), 6000);
              return;
            }
            const out = scheme.romanToNative(input);
            if (sel) editor.replaceSelection(out);
            else editor.setValue(out);
            liNotice(T("cmd.translitConverted"));
          } catch (e) {
            console.error(`[lilium] ${scheme.id}-to-native:`, e);
            liNotice(T("common.operationFailed"));
          }
        },
      });
    }
    // —— 蒙古文輸入法（自研）——
    // 將拉丁輸入轉為標準蒙古文 Unicode（U+1820–U+183D + FVS），
    // 由 Noto Sans Mongolian（OFL-1.1）渲染，無需任何商業字型。
    // 三個蒙文 IME 專命令撤除（能力休眠保留於
    // mongolian-ime-scheme.ts 註冊面——面板／檢字表通路不受影響；
    // 恢復＝還原本檔 git 歷史中的三個 addCommand 塊）。

    // —— 滿文：Möllendorff 轉寫 ↔ Unicode 傳統滿文 ——
    // 命令名回 i18n（cmd.manchuMolToUni/cmd.manchuUniToMol）＋
    // 轉換結果 Notice。
    this.addCommand({
      id: "manchu-mollendorff-to-unicode",
      icon: this.commandIconMap?.["manchu-mollendorff-to-unicode"],
      name: T("cmd.manchuMolToUni"),
      editorCallback: (editor) => {
        // B2：try/catch——與同檔其他命令一致，mollendorffToManchu 對畸形輸入
        // 拋錯時不得成為未捕獲異常（safety.ts「絕不產生未捕獲異常」原則）。
        try {
          const sel = editor.getSelection();
          const input = sel || editor.getValue();
          // A7 對稱閘：滿文引擎 1MB 實測 m2r 5s/r2m 0.5s，與面板同閘擋超長。
          if (isTranslitTooLong(input)) {
            liNotice(T("dict.collation.translitTooLong").replace("{n}", MAX_TRANSLIT_CHARS.toLocaleString()), 6000);
            return;
          }
          const out = mollendorffToManchu(input);
          if (sel) editor.replaceSelection(out);
          else editor.setValue(out);
          liNotice(out === input || !looksLikeManchuUnicode(out) ? T("cmd.manchuNoChange") : T("cmd.manchuConverted"));
        } catch (e) {
          console.error("[lilium] manchu mollendorff→unicode:", e);
          liNotice(T("common.operationFailed"));
        }
      },
    });
    this.addCommand({
      id: "manchu-unicode-to-mollendorff",
      icon: this.commandIconMap?.["manchu-unicode-to-mollendorff"],
      name: T("cmd.manchuUniToMol"),
      editorCallback: (editor) => {
        // B2：try/catch——同上。
        try {
          const sel = editor.getSelection();
          const input = sel || editor.getValue();
          // A7 對稱閘：同上。
          if (isTranslitTooLong(input)) {
            liNotice(T("dict.collation.translitTooLong").replace("{n}", MAX_TRANSLIT_CHARS.toLocaleString()), 6000);
            return;
          }
          const out = manchuToMollendorff(input);
          if (sel) editor.replaceSelection(out);
          else editor.setValue(out);
          liNotice(looksLikeManchuUnicode(input) ? T("cmd.manchuConverted") : T("cmd.manchuNoChange"));
        } catch (e) {
          console.error("[lilium] manchu unicode→mollendorff:", e);
          liNotice(T("common.operationFailed"));
        }
      },
    });

    // 設置頁（dict 段＋反饋）
    // 單一原生 tab，dict/about 改頁內膠囊分頁切換
    // （renderLiSettingsTabs；桌面/移動同一結構，窄屏 flex-wrap 換行）。
    const mainTab = new LiSettingsTabMain(this.app, this);
    // B12：強寫內部欄位保留（排查裁定：無安全公開替代——PluginSettingTab 無
    // 顯示名 API），補 try/catch＋保護性判斷：Obsidian 版本變動使欄位消失或
    // 只讀時靜默跳過，不得讓 onload 崩潰。
    try {
      const desc = Object.getOwnPropertyDescriptor(mainTab, "name")
        ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(mainTab), "name");
      if (!desc || desc.writable !== false) {
        (mainTab as unknown as { name: string }).name = "lilium";
      }
    } catch (e) {
      console.warn("[lilium] settings tab rename skipped:", e);
    }
    this.addSettingTab(mainTab);

    // 內嵌字體：落盤＋@font-face 注入 document.head——
    // 編輯器與閱讀視圖共用同一 document，注入一次全端可用；失敗降級系統字體不阻斷。
    // v0.3.79（onload 壓縮 A1）：字體落盤出關鍵路徑——@font-face 注入對渲染非關鍵
    //（失敗僅豆腐塊），首啟 16 檔 base64 落盤 200-800ms 不應卡載入；改 fire-and-forget
    //，layout-change reattach 兜底重掛機制不變（字體未就緒時首次渲染由它補）。
    try {
      void ensureBundledFonts(this.app, this.settings.fontStackOverride !== false).then(() => reattachBundledFontFaces());
      this.registerEvent(this.app.workspace.on("layout-change", () => reattachBundledFontFaces()));
    } catch (e) {
      console.error("[lilium] 內嵌字體初始化失敗（已隔離）:", e);
    }

    // 內嵌字體 vmtx/VORG 二進位解析 → font-registry 索引（直排步進
    // 確定值層；系統字體由 vertical-ls-fix 的 DOM 實測降級承接）。
    try {
      const { BUNDLED_NOTO_FONT_FILES } = await import("./vendor/noto-fonts.generated");
      const { BUNDLED_SIDDHAM_LANTSA_FONT_FILES } = await import("./vendor/siddham-lantsa.generated");
      const { BUNDLED_DOULOS_FONT_FILES } = await import("./vendor/doulos-sil.generated");
      void ensureBundledVMetrics([...BUNDLED_NOTO_FONT_FILES, ...BUNDLED_SIDDHAM_LANTSA_FONT_FILES, ...BUNDLED_DOULOS_FONT_FILES]);
    } catch (e) {
      console.error("[lilium] vmtx 解析初始化失敗（已隔離，DOM 實測降級）:", e);
    }

    // 正文疊字行距適配（編輯器＋閱讀器）：marchen/zanabazar/soyombo 下加字
    // 疊 2 個以上時 line-height 隨最大連續下加字數放大。隔離初始化，失敗不阻斷。
    try {
      registerSubjoinLineHeight(this);
      this.registerEditorExtension(subjoinLineDecorations);
      this.registerEditorExtension(tibSubjoinDisplayDecorations);
    } catch (e) {
      console.error("[lilium] 正文疊字行距初始化失敗（已隔離）:", e);
    }

    // 段落高亮／其餘變暗（預設開）。
    // 隔離初始化：任何異常不得拖垮載入（與同檔其他擴充同規）。
    try {
      this.registerEditorExtension(
        paraHighlightExtension(() => this.settings.editorParaHighlight !== false),
      );
    } catch (e) {
      console.error("[lilium] 段落高亮初始化失敗（已隔離）:", e);
    }

    // 盤古之白（v0.3.177，自 lilith pangu 模組移植）：CM6 Decoration.mark
    // 只掛 class（li-pangu*/li-tcy）不改 DOM——靜態裝飾不參與直排虛擬化
    // 重算（0.3.167 教訓：動態追補＝閃跳）。開關＝body.li-pangu-on 閘。
    try {
      this.registerEditorExtension(buildPanguExtension());
    } catch (e) {
      console.error("[lilium] 盤古之白初始化失敗（已隔離）:", e);
    }
    // 啟動閘：按設置打 body class（設置頁 onChange 同步，此處為載入初值）
    document.body.classList.toggle("li-pangu-on", this.settings.pangu !== false);

    // 閱讀態盤古之白（v0.3.184 接線，餘項補完）：官方 MarkdownPostProcessor
    // 在預覽每塊渲染後回調——pangu-dom.applyPanguToDom 冪等（data-li-pangu
    // 標記＋PROCESSED_CLASSES），重複回調收斂；lilith r60-C 同款缺口防禦：
    // 首輪跑在渲染中空窗時清標記重跑，避免 walker 全數 FILTER_REJECT。
    try {
      this.registerMarkdownPostProcessor((el) => {
        if (!document.body.classList.contains("li-pangu-on")) return;
        const root = el;
        if ((root.textContent ?? "").length > 0 && root.querySelectorAll(".li-pangu").length === 0) {
          root.removeAttribute("data-li-pangu");
        }
        applyPanguToDom(root);
      });
    } catch (e) {
      console.error("[lilium] 盤古之白閱讀態初始化失敗（已隔離）:", e);
    }

    // —— 文種驅動 auto 直排（錨定蒙/滿/回鶻/錫伯/八思巴五文種；rl 明確排除）——
    // 基建兩件（方向無關）：viewport patch（CM6 直排虛擬化塌縮實錘的解）＋選區/點擊修正。
    try {
      this.registerEditorExtension(buildVerticalViewportExtension());
      // 引用塊整體結構標記（lilith r69 editor-quote-block 提取）——
      // 連續 > 行 run 掛 li-quote-first/last/span2/3，直排 CSS 閘消費。
      this.registerEditorExtension(quoteBlockExtension());
      // v0.3.109（既定裁定 A）：JS 覆蓋層退役——邊線改回原生 CSS ::after/bg 畫法
      // （代價＝亞像素左右差 0.8~1.2px，用戶知情接受）。模組檔保留（git 歷史可恢復）。
      // 表格直排互動層——
      // 嵌套格 ArrowUp/Down 列軸導航＋拖移把手直排語義接管（document 級捕獲）。
      this.register(installTableCellVerticalNav(
        (typeof activeDocument !== "undefined" ? activeDocument : document).documentElement,
      ));
      this.registerEditorExtension(buildVerticalSelectExtension(() => this.isDocVertical()));
      // 移動端 swipe 手勢抑制（官方 data-ignore-swipe 開關）：**僅右起直排**——
      // 正文列自右向左推進，觸屏向左滑＝滾動方向，與「向左滑喚出左面板」手勢
      // 同向衝突（真機症狀回報）。左起直排向左滑與滾動反向＝官方手勢天然無衝突、
      // 滑到盡頭自然喚面板——0.3.213 一刀切把 lr 也阻斷＝症狀回報「左起滑到盡頭
      // 無法喚面板」真根因（v0.3.219 收口：閘加 li-vert-rl 限定）。
      // v0.3.220：rl 也解除常掛阻斷，改 touchstart 捕獲階段同步判定（0.3.216
      // scroll 預掛通路時序競態真機證死已回滾）——未到盡頭掛屬性保滾動、
      // 到盡頭摘屬性放手勢喚面板、touchend 復位；取不到容器保守保滾動。
      try {
        this.register(installSwipeBlocker({
          enabled: () => Platform.isMobile && this.isDocVertical()
            && (typeof activeDocument !== "undefined" ? activeDocument : document).body?.classList?.contains("li-vert-rl"),
          workspaceContainer: () => (this.app.workspace as unknown as { containerEl?: HTMLElement }).containerEl ?? null,
          activeScroller: () => {
            const view = this.app.workspace.getActiveViewOfType(MarkdownView);
            if (!view) return null;
            return view.getMode() === "preview"
              ? (view.contentEl.querySelector(".markdown-preview-view") as HTMLElement | null)
              : (view.contentEl.querySelector(".cm-scroller") as HTMLElement | null);
          },
        }));
      } catch (e) {
        console.warn("[lilium] swipe blocker 安裝失敗（已隔離）:", e);
      }
      // v0.3.249（症狀回報：多標題折疊下展開/折疊連帶＋指示器間歇失效）——
      // 防雙發點擊閘：真機一次觸摸派生兩發 click 時，第二發 toggle 同一指示器
      // ＝淨零（失效）；重排後命中鄰列指示器＝連帶折疊/展開。捕獲階段 350ms
      // 同源抑制（見 fold-click-gate.ts 頭註）。
      try {
        this.register(installFoldClickGate(
          typeof activeDocument !== "undefined" ? activeDocument : document,
          () => this.isDocVertical(),
        ));
      } catch (e) {
        console.warn("[lilium] fold click gate 安裝失敗（已隔離）:", e);
      }
      this.registerEvent(this.app.workspace.on("active-leaf-change", () => {
        this.refreshVerticalFlow();
        this.updateDirectionIndicator();
        this.debouncedTickModeScrollSync();
        // v0.3.242（審計中修）：bornPath 即時檢查——leaf 復用換檔後至下一次
        // schedulePreviewVirtualizer（≥500ms debounce）間，舊虛擬化器（舊快照＋舊
        // ph 鏈）仍掛在新檔 sizer 上活動（pollTimer/scroll rAF 對新檔段落以舊
        // 座標判定→可卸載新檔視口段/插入舊帳殭屍）。此攔截點即時比對、不等
        // debounce——換檔瞬間舊實例即拆；重裝由後續 layout-change/
        // refreshVerticalFlow 的 schedulePreviewVirtualizer 接管（此刻 sections
        // 未就緒，急裝反而拿到殘缺帳）。
        try {
          this.app.workspace.iterateAllLeaves((leaf) => {
            const leafEl = leaf.view?.containerEl?.closest(".workspace-leaf") as HTMLElement | null;
            if (!leafEl) return;
            const virt = this.pvVirts.get(leafEl);
            if (!virt) return;
            const pathNow = (leaf.view as { file?: { path?: string } | null } | null)?.file?.path ?? null;
            if (virt.bornPath() !== pathNow) {
              virt.teardown();
              this.pvVirts.delete(leafEl);
            }
          });
        } catch { /* 隔離 */ }
      }));
      this.registerEvent(this.app.workspace.on("layout-change", () => {
        this.refreshVerticalFlow();
        this.ensureDirectionHeaderButtons();
        this.updateDirectionIndicator();
        this.debouncedTickModeScrollSync();
        // 空殼 leaf 清理：view.file 無者＝歷次 openFile/分屏累積殘留，
        // 疊多了拖慢直排切換（CM6 對每 leaf 重排）。layout-change 收口自動 detach。
        try {
          for (const l of this.app.workspace.getLeavesOfType("markdown")) {
            const vw = l.view as unknown as { file?: unknown } | null;
            if (!vw || !vw.file) l.detach();
          }
        } catch { /* 隔離 */ }
        // 直排態 layout-change 重跑疊印校正——sweep 卸載/重掛會丟
        // data 標，週期性重跑補覆蓋（data 標防同元素重入，成本可控）
        try {
          if (document.body.classList.contains("li-editor-vertical-active")) {
            for (const pv of Array.from(document.querySelectorAll<HTMLElement>(".markdown-preview-sizer"))) {
              applyVerticalLsFix(pv);
            }
            // 編輯態 cm-content 同權重週期補掛（疊印紅燈修）
            for (const cm of Array.from(document.querySelectorAll<HTMLElement>(".cm-content"))) {
              applyVerticalLsFix(cm);
            }
          }
        } catch { /* 隔離 */ }
      }));
      // 檔案編輯即棄該檔快照（內容 hash 由 key 承擔——同 hash 不會
      // 錯配；這裡 drop 是提前釋放內存＋防 hash 碰撞極端態）。
      this.registerEvent(this.app.vault.on("modify", (f) => {
        try { if (f && "path" in f) previewCacheDrop((f as { path: string }).path); } catch { /* 隔離 */ }
      }));
      this.refreshVerticalFlow();
      // v0.3.222（lilith v3.1.9 修法移植②持續取樣）：錨只在事件輪取樣會過期——
      // 捲動後若無新事件，pending 錨停留在進入那一刻（捲動前位置）→ 切回必跳開頭。
      // 補「持續取樣」：捕獲層監聽 scroll，對發生源所在 markdown leaf 節流刷新錨
      // （beforeSwitch）。原生捲動事件不攔不阻（capture 僅讀），行為零副作用。
      // v0.3.232 持續取樣修：150ms 節流在長文（305 段）直排下仍不夠——
      // capturePreviewAnchor 直排分支 O(視窗塊) 量測單次 ~50ms（6× CPU 節流
      // 手機實測），快速滑動中每 150ms 一次＝主線程持續被堵＝真機「震盪、
      // 彈幀、閃跳」主兇（cdp-c10/c11 rect 9191 次/0.6s 實錘）。
      // 修：①滾動速率閘——高速（>1200px/s）慣性滾動中錨必然過期，跳過捕獲；
      // 滾動停止後首個低速 scroll 事件自然刷新。②節流改 300ms（錨本為
      // 「模式切換前」快照，300ms 內的滾動終點偏差可由停點後刷新補正）。
      const syncThrottle = new WeakMap<object, number>();
      const syncLastSl = new WeakMap<object, number>();
      this.registerDomEvent(activeDocument ?? document, "scroll", (ev: Event) => {
        try {
          const t = ev.target as HTMLElement | null;
          if (!t || !t.isConnected) return;
          const viewEl = t.closest(".workspace-leaf");
          if (!viewEl) return;
          let hitLeaf: WorkspaceLeaf | null = null;
          this.app.workspace.iterateAllLeaves((l) => {
            if (hitLeaf) return;
            const ce = (l as WorkspaceLeaf & { containerEl?: HTMLElement }).containerEl;
            if (ce && (ce === viewEl || ce.contains(viewEl))) hitLeaf = l;
          });
          if (!hitLeaf) return;
          // 滾動速率閘：同 leaf 記上次 scroll 事件的滾動位置，Δpx/Δms > 1.2
          // ＝高速慣性滾動中，跳過錨捕獲（停止後低速事件補刷新）
          const scrollEl = t;
          const now = Date.now();
          const last = syncThrottle.get(hitLeaf) ?? 0;
          if (now - last < 300) return; // 300ms 節流
          const slNow = typeof scrollEl.scrollLeft === "number" ? scrollEl.scrollLeft : 0;
          const slLast = syncLastSl.get(hitLeaf);
          const dt = now - last;
          if (slLast !== undefined && dt > 0) {
            const speed = Math.abs(slNow - slLast) / dt; // px per ms
            if (speed > 1.2) {
              syncThrottle.set(hitLeaf, now);
              syncLastSl.set(hitLeaf, slNow);
              return; // 高速滾動中——跳過
            }
          }
          syncThrottle.set(hitLeaf, now);
          syncLastSl.set(hitLeaf, slNow);
          this.modeScrollSync.beforeSwitch(hitLeaf);
        } catch { /* 取樣失敗零副作用 */ }
      }, { capture: true, passive: true } as AddEventListenerOptions);
      // 直排編輯態滾動守衛（v0.3.221 事件視窗版真機無效，v0.3.222 常駐化）：
      // 面板 drawer 開合不發 layout-change/active-leaf-change/vv resize——
      // 改為常駐物理簽名判定（一幀 |Δ|>2000 且落到近原點＝非慣性，撤銷），
      // 合法歸零操作（書向切換／檔案切換）走豁免視窗。
      try {
        this.register(installEditorScrollGuard({
          isVerticalEditor: () => (typeof activeDocument !== "undefined" ? activeDocument : document).body?.classList?.contains("li-editor-vertical-active") ?? false,
          activeScroller: () => {
            const view = this.app.workspace.getActiveViewOfType(MarkdownView);
            if (!view) return null;
            return view.getMode() === "preview"
              ? (view.contentEl.querySelector(".markdown-preview-view") as HTMLElement | null)
              : (view.contentEl.querySelector(".cm-scroller") as HTMLElement | null);
          },
          // v0.3.276 方案 A：真選字判定——提供活動編輯器 cm6 view 供選區快照
          activeEditorView: () => {
            const view = this.app.workspace.getActiveViewOfType(MarkdownView);
            if (!view || view.getMode() === "preview") return null;
            const ed = (view as unknown as { editor?: { cm?: unknown } }).editor;
            const cm = ed?.cm as { state?: { selection?: { main?: { anchor: number; head: number } } } } | undefined;
            if (!cm?.state?.selection?.main) return null;
            return cm as unknown as { state: { selection: { main: { anchor: number; head: number } } } };
          },
        }));
      } catch (e) {
        console.warn("[lilium] scroll guard 安裝失敗（已隔離）:", e);
      }

      // v0.3.266（用戶裁定 E）：撤行帶拉齊——直排表格＝行帶不等厚常態
      //（各帶厚＝自身內容寬，零留白；橫向格線不對齊是直排表格本質形態，
      // lr 表格行高亦隨內容不同；表頭帶在右起始側＝帶序語義正確）。
      // 掃描掛網拆除；一次性 cleanup 撤 0.3.265 殘留 inline 樣式＋observer。
      try {
        cleanupTableRowAlign();
      } catch (e) {
        console.warn("[lilium] 表格行帶 cleanup 失敗（已隔離）:", e);
      }
    } catch (e) {
      console.error("[lilium] 直排基建初始化失敗（已隔離）:", e);
    }

    // 捏合縮放字級（縮的是字級非畫面——CM6 幾何假設保護）。
    // 範圍＝編輯＋閱讀兩態：within() 命中 .cm-editor / .markdown-preview-view。
    try {
      this.applyEditorZoom(this.settings.editorZoom || ZOOM_DEFAULT, true);
      this.disposePinchZoom = installPinchZoom({
        enabled: () => true,
        getZoom: () => this.zoomCache,
        setZoom: (z) => this.applyEditorZoom(z),
        within: (target) => {
          try {
            const el = target as Element | null;
            return !!el && typeof el.closest === "function"
              && !!el.closest(".cm-editor, .markdown-preview-view");
          } catch { return false; }
        },
      });
    } catch (e) {
      console.error("[lilium] 捏合縮放初始化失敗（已隔離）:", e);
    }

    // 縮放命令三條（zoom-in/out/reset；無條件可達——桌面不捏合也能用）
    const Tc = (k: string) => t(this.uiLang(), k);
    this.addCommand({
      id: "zoom-in",
      name: Tc("cmd.zoomIn"),
      callback: () => this.applyEditorZoom(stepZoom(this.zoomCache, 1)),
    });
    this.addCommand({
      id: "zoom-out",
      name: Tc("cmd.zoomOut"),
      callback: () => this.applyEditorZoom(stepZoom(this.zoomCache, -1)),
    });
    this.addCommand({
      id: "zoom-reset",
      name: Tc("cmd.zoomReset"),
      callback: () => this.applyEditorZoom(ZOOM_DEFAULT),
    });

    // 直排／橫排切換——命令＋狀態列＋header 常駐入口
    this.addCommand({
      id: "toggle-flow",
      name: Tc("cmd.toggleFlow"),
      callback: () => this.toggleVerticalFlow(),
    });
    this.mountDirectionToggle();

    // v0.3.202 直排跳轉／定位（DECISIONS 決策 8/10：標題錨點語彙）——
    // 編輯態：游標跳到上一個／下一個標題（CM dispatch 自帶直排視覺座標滾動）；
    // 閱讀態：虛擬化器 reveal 強制插回目標段再滾動；非直排時行為退化為普通跳轉，
    // 不額外設閘（同一命令橫排下語義不變、仍然正確）。
    // 共享命令（閱讀/編輯兩態一條）：checkCallback 判當前 leaf——編輯態走 CM
    // 游標跳轉；閱讀態走虛擬化器 reveal。id 沿舊名（已綁快捷鍵不失）。
    this.addCommand({
      id: "jump-prev-heading",
      name: Tc("cmd.jumpPrevHeading"),
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (checking) return !!view?.file;
        if (!view?.file) return;
        if (this.visiblePreviewEl(view)) {
          this.jumpPreviewHeading(-1, view);
        } else {
          const editor = view.editor;
          try {
            // 消重：標題掃描走 vertical-navigate.ts 共享核心（圍欄感知＋0-3 縮進）
            const headings = extractHeadingsFromLines(editor.getValue().split("\n"));
            if (!headings.length) return;
            const curLine = editor.getCursor().line;
            const target = neighborHeading(headings, curLine, -1);
            if (!target) return;
            editor.setCursor({ line: target.line, ch: 0 });
            editor.scrollIntoView({ from: { line: target.line, ch: 0 }, to: { line: target.line, ch: 0 } }, true);
          } catch (e) {
            console.error("[lilium] jump-prev-heading:", e);
          }
        }
      },
    });
    // 共享命令（閱讀/編輯兩態一條）——分流同 jump-prev-heading。
    this.addCommand({
      id: "jump-next-heading",
      name: Tc("cmd.jumpNextHeading"),
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (checking) return !!view?.file;
        if (!view?.file) return;
        if (this.visiblePreviewEl(view)) {
          this.jumpPreviewHeading(1, view);
        } else {
          const editor = view.editor;
          try {
            // 消重：標題掃描走 vertical-navigate.ts 共享核心（圍欄感知＋0-3 縮進）
            const headings = extractHeadingsFromLines(editor.getValue().split("\n"));
            if (!headings.length) return;
            const curLine = editor.getCursor().line;
            const target = neighborHeading(headings, curLine, 1);
            if (!target) return;
            editor.setCursor({ line: target.line, ch: 0 });
            editor.scrollIntoView({ from: { line: target.line, ch: 0 }, to: { line: target.line, ch: 0 } }, true);
          } catch (e) {
            console.error("[lilium] jump-next-heading:", e);
          }
        }
      },
    });
    // v0.3.203 直排導出鏈：當前文檔導出為直排獨立 HTML（writing-mode 可移植，
    // 無插件依賴任何瀏覽器可開）。雙命令：vertical-rl＝從右往左（傳統中文直排）、
    // vertical-lr＝從左往右（未來 lr 直排模式預留）；檔名帶方向後綴區分互不覆蓋。
    this.addCommand({
      id: "export-vertical-html",
      name: Tc("cmd.exportVerticalHtml"),
      checkCallback: (checking) => {
        const leaf = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = leaf?.file;
        if (checking) return !!file;
        if (!file) return;
        this.app.vault.read(file).then((md) =>
          runExportVerticalHtml(this.app, file.path, md, (out) =>
            liNotice(`${Tc("cmd.exportDone")}: ${out}`, 6000), "vertical-rl"),
        ).catch((e) => console.error("[lilium] export-vertical-html:", e));
      },
    });
    this.addCommand({
      id: "export-vertical-lr-html",
      name: Tc("cmd.exportVerticalLrHtml"),
      checkCallback: (checking) => {
        const leaf = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = leaf?.file;
        if (checking) return !!file;
        if (!file) return;
        this.app.vault.read(file).then((md) =>
          runExportVerticalHtml(this.app, file.path, md, (out) =>
            liNotice(`${Tc("cmd.exportDone")}: ${out}`, 6000), "vertical-lr"),
        ).catch((e) => console.error("[lilium] export-vertical-lr-html:", e));
      },
    });

    // 辭典模組（隔離初始化：失敗不拖垮載入——階段化降級原則）
    try {
      // 蘭札體品牌 icon 註冊——ribbon/面板統一走此 id。
      addIcon(LILIUM_ICON_ID, LILIUM_ICON_SVG);
      addIcon(LI_DIRECTION_ICON_ID, LI_DIRECTION_ICON_SVG);
      addIcon(LI_DIRECTION_ICON_H_ID, LI_DIRECTION_ICON_H_SVG);
      this.dict = new DictFeature(this);
      // v0.3.79（onload 壓縮 A2）：dict.init 出關鍵路徑——store 讀檔＋4×ensureFolder
      // 落盤 50-150ms；init 內部 registerView/commands 須在 onload 同步完成否則
      // 視圖註冊遲到——保留 init 本體同步，僅把 store 持久化 IO 交 init 內部既有
      // 容錯（此處不改，見 dict.init 自身 deferStartupScan 已 defer 重活）。
      await this.dict.init();
      this.addRibbonIcon(LILIUM_ICON_ID, "Lilium", () => this.openLilium());
    } catch (e) {
      console.error("[lilium] 辭典模組初始化失敗（已隔離）:", e);
    }
  }

  onunload(): void {
    guardSync("onunload.kbgate", () => this.kbGateDetach?.());
    guardSync("onunload.pinch", () => this.disposePinchZoom?.());
    if (this.zoomSaveTimer !== null) window.clearTimeout(this.zoomSaveTimer);
    guardSync("onunload.verticalFlow", () => teardownEditorFlow());
    guardSync("onunload.pvVirt", () => {
      for (const [, virt] of this.pvVirts) virt.teardown();
      this.pvVirts.clear();
      // v0.3.242（h55/h63 定讞）：停用路徑對帳兜底——閉包 restore 可能因模式
      // 切換換 renderer 實例而失效，掃全部 leaf renderer 還原殘留劫持。
      try {
        this.app.workspace.iterateAllLeaves((leaf) => {
          const rend = (leaf.view as unknown as { previewMode?: { renderer?: { renderExtra?: number; __liReOrig?: number } } | null } | null)?.previewMode?.renderer;
          if (rend && typeof rend.__liReOrig === "number") {
            rend.renderExtra = rend.__liReOrig;
            delete rend.__liReOrig;
          }
        });
      } catch { /* 隔離 */ }
      if (this.pvVirtTimer !== null) window.clearTimeout(this.pvVirtTimer);
      // 預熱輪詢錶同清——否則卸載後 900ms 間隔的 interval 殘留
      if (this.warmTimer !== null) {
        window.clearInterval(this.warmTimer);
        this.warmTimer = null;
      }
      // v0.3.234 常駐注入 observer 斷開
      this.injectMo?.disconnect();
      this.injectMo = null;
    });
    guardSync("onunload.dirToggle", () => this.unmountDirectionToggle());
    guardSync("onunload.dict", () => this.dict?.unload());
    guardSync("onunload.fontfaces", () => unloadBundledFontFaces());
    // v0.3.77（審計修）：卸載清字體棧覆蓋＋草地島拆殼＋observer 斷開——
    // 否則 MutationObserver 成幽靈，禁用後繼續改 DOM（審計高嚴度項）。
    guardSync("onunload.fontFix", () => cleanupVerticalFontFix());
    // v0.3.79（審計 B1）：卸載主動 unpatch CM6 viewState——不等 ViewPlugin.destroy
    //（直排中禁用插件時 patch 殘留至視圖銷毀，且重載實例共用旗標命名空間）。
    guardSync("onunload.vpPatch", () => unpatchAllEditorViews(this.app));
    guardSync("onunload.flowFade", () => {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>(".workspace-leaf-content.li-flow-fade-out, .workspace-leaf-content.li-flow-fade-in"))) {
        el.classList.remove("li-flow-fade-out", "li-flow-fade-in");
      }
    });
  }

  /**
   * 寫入縮放倍率（提取自 lilith applyEditorZoom；消費點改掛 Obsidian 官方
   * `--font-text-size`——lilium 無 lilith typeset 體系，倍率乘官方字級，
   * 與用戶 Obsidian 設置的字級疊加正確）。
   * @param z 目標倍率（內部 clamp 0.5–3）
   * @param skipPersist 啟動恢復時 true（值未變不落盤）
   */
  private applyEditorZoom(z: number, skipPersist = false): void {
    const next = clampZoom(z);
    const prev = this.zoomCache;
    this.zoomCache = next;
    try {
      // 彈出窗安全：寫 activeDocument.body（lint obsidianmd/prefer-active-doc）
      const body = (typeof activeDocument !== "undefined" ? activeDocument : document).body;
      body.style.setProperty("--li-zoom", String(next));
    } catch (e) {
      console.warn("[lilium] zoom CSS write skipped:", e);
    }
    if (next !== prev && !skipPersist) {
      if (this.settings) this.settings.editorZoom = next;
      // 落盤 debounce 300ms：捏合 touchmove 每幀到這裡，手勢停穩才 saveSettings。
      if (this.zoomSaveTimer !== null) window.clearTimeout(this.zoomSaveTimer);
      this.zoomSaveTimer = window.setTimeout(() => {
        this.zoomSaveTimer = null;
        void this.saveSettings().catch(() => {});
      }, 300);
      // 字級變了 → CM6 既有量測失效；請求重測（lilium 無 lilith 私有 remeasure，
      // 走 CM 官方 requestMeasure；游標捲回不做——lilium 無 scrollCaretIntoViewAll）。
      try {
        const md = this.app.workspace.getActiveViewOfType(MarkdownView) as unknown as { editor?: { cm?: { requestMeasure?: () => void } } } | null;
        md?.editor?.cm?.requestMeasure?.();
      } catch {
        // 非致命：CM 下次 update 自動重量測
      }
    }
  }

  openLilium(): void {
    if (this.dict) {
      void this.dict.activateView();
      return;
    }
    liNotice(t(this.uiLang(), "LI_PLUS_DICT_NOT_READY"), 6000);
  }

  /** v0.3.202 閱讀態直排跳轉定位：經虛擬化器 reveal 強制插回＋scrollIntoView */
  /** 閱讀態判定（沿 L1095 isPreview 慣例）：getMode() 在部分版本 source 態誤回 preview——
   *  以實際可見容器寬度為準（leaf 隱藏 .cm-editor 寬 0 不可作依據的反向同理）。 */
  private visiblePreviewEl(view: import("obsidian").MarkdownView): HTMLElement | null {
    try {
      const pv = (view.containerEl.querySelector?.(".markdown-preview-view")
        ?? (view.contentEl as HTMLElement | undefined)?.querySelector?.(".markdown-preview-view")) as HTMLElement | null;
      return pv && pv.getBoundingClientRect().width > 0 ? pv : null;
    } catch { return null; }
  }

  /** 共享跳轉（閱讀態核心）：dir=1 下一個 / -1 上一個——dirSign 統一公式 lr/rl 同構。 */
  private jumpPreviewHeading(dir: -1 | 1, view?: import("obsidian").MarkdownView): void {
    try {
      const mdv = (view && this.visiblePreviewEl(view)) || null;
      if (!mdv) return;
      let headings = Array.from(mdv.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"));
      if (!headings.length) {
        // 虛擬化器已把視口外段落全部卸載（長文檔常态）——sweep 全插回再取，
        // 取完由既有滾動監聽自然重 sweep，不殘留。
        const leafEl = mdv.closest(".workspace-leaf") as HTMLElement | null;
        const virt = leafEl ? this.pvVirts.get(leafEl) : undefined;
        try { virt && !virt.isStale() && virt.sweep(); } catch { /* 隔離 */ }
        headings = Array.from(mdv.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"));
        if (!headings.length) return;
      }
      // dirSign 把 x 轉成「從前緣起算的正推進量」（rl：dx = frontEdge - left；
      // lr：dx = left - frontEdge）——排序升序＋前緣判定單一公式對 lr/rl 同構。
      const pvRect = mdv.getBoundingClientRect();
      const sign = verticalDirSign((typeof activeDocument !== "undefined" ? activeDocument : document)?.body ?? null, mdv);
      const frontEdge = sign === -1 ? pvRect.right : pvRect.left;
      const front = headings
        .map((h) => ({ h, dx: sign === -1 ? frontEdge - h.getBoundingClientRect().left : h.getBoundingClientRect().left - frontEdge }))
        .sort((a, b) => a.dx - b.dx);
      // 當前＝前緣已越過（dx <= 1）的最後一個標題；無（idx=-1）時視「虛擬當前」在前緣外——
      // dir=1 取 front[0]、dir=-1 無操作；已到端點時無操作返回。
      let idx = -1;
      for (let i = front.length - 1; i >= 0; i--) {
        if (front[i].dx <= 1) { idx = i; break; }
      }
      const target = dir === 1
        ? (idx === front.length - 1 ? null : (idx < 0 ? front[0] : front[idx + 1]).h)
        : (idx <= 0 ? null : front[idx - 1].h);
      if (!target) return;
      this.revealPreviewHeading(mdv, target);
    } catch (e) {
      console.error("[lilium] jumpPreviewHeading:", e);
    }
  }

  private revealPreviewHeading(mdv: HTMLElement, target: HTMLElement): void {
    try {
      const leafEl = mdv.closest(".workspace-leaf") as HTMLElement | null;
      const virt = leafEl ? this.pvVirts.get(leafEl) : undefined;
      if (virt && !virt.isStale()) {
        if (!virt.reveal(target)) {
          // 未掛載（快照無記錄）——退回普通 scrollIntoView（目標不在樹上時無效，靜默）
          target.scrollIntoView({ block: "nearest", inline: "start" });
        }
      } else {
        target.scrollIntoView({ block: "nearest", inline: "start" });
      }
    } catch (e) {
      console.error("[lilium] revealPreviewHeading:", e);
    }
  }

  /** 當前文檔是否直排（vertical-select 擴充閉包消費） */
  isDocVertical(): boolean {
    try {
      const body = (typeof activeDocument !== "undefined" ? activeDocument : document).body;
      return !!body?.classList?.contains("li-editor-vertical-active");
    } catch {
      return false;
    }
  }

  /* ---------- 直排／橫排切換 ---------- */

  /**
   * 切換 verticalFlow（lilium 三態體系：off/on 二元切換，auto 態按當前實際方向反推）。
   * lilith 的 frontmatter 鎖定檢查不取——lilium 無 writingDirection frontmatter。
   */
  async toggleVerticalFlow(): Promise<void> {
    // v0.3.77（審計修）：重入閘——快速連點（狀態列/命令/header 鈕）兩個 async
    // 執行體交錯會反轉錯位書向＋動畫類疊加；180ms 窗口內直接忽略後續點擊。
    if (this.flowToggleBusy) return;
    this.flowToggleBusy = true;
    try {
      const cur = this.settings.verticalFlow ?? "auto";
      const verticalNow =
        cur === "on" || cur === "onR" || (cur === "auto" && this.isDocVertical());
      // lr/rl 隔離裁定延伸：切回直排恢復記憶書向（設置頁最後選的 on/onR）；
      // 切直排時同步更新記憶（onR→off→切回＝右起；on→off→切回＝左起）。
      if (verticalNow) {
        if (cur === "on" || cur === "onR") this.settings.lastVerticalFlow = cur;
      } else {
        this.settings.verticalFlow = this.settings.lastVerticalFlow ?? "on";
      }
      if (verticalNow) this.settings.verticalFlow = "off";
      await this.saveSettings();
      // 去污染：切橫排時清掉直排疊印校正殘留（font-family 覆蓋不清＝污染橫排字體）。
      if (verticalNow) {
        try {
          // 字體族全域覆蓋清除
          cleanupVerticalFontFix();
          // 拆殼 span 歷史殘留 unwrap（升級兜底）
          for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-li-ls-fix]"))) {
            if (el.tagName === "SPAN" && el.parentNode) {
              el.parentNode.replaceChild(document.createTextNode(el.textContent ?? ""), el);
            } else {
              el.style.removeProperty("letter-spacing");
              el.style.removeProperty("font-family");
              delete el.dataset.liLsFix;
            }
          }
        } catch { /* 隔離 */ }
      }
      // 切換滑動過渡動畫——writing-mode 不可 CSS 過渡，
      // 「淡出→切換→淡入」編排掩蓋重建閃變（CSS 見 .li-flow-fade-out/in）。
      // 失敗隔離：動畫不工作是純視覺，不阻斷書向切換本體。
      const fadeTargets = Array.from(document.querySelectorAll<HTMLElement>(".workspace-leaf-content[data-type='markdown']"));
      try {
        fadeTargets.forEach((el) => el.classList.add("li-flow-fade-out"));
        // v0.3.91（切換性能優化）：fade-out 180→80ms——切換本體僅 ~15ms
        // （zr3/zr4 實證 refreshVerticalFlow 2-3ms、applyEditorFlow ~10ms），
        // 體感瓶頸是人工等待；80ms 淡出後切換，wm 重建（~220ms）落在
        // fade-in 窗口（80~240ms）內仍被掩蓋。CSS 過渡同步 80ms。
        // v0.3.93（既定裁定）：動畫時序還原原版 180/240——性能收益保留在
        // 切換本體（本來就僅 ~15ms），節奏以用戶體感為準。
        await new Promise((r) => window.setTimeout(r, 180));
      } catch { /* 隔離 */ }
      this.refreshVerticalFlow();
      try {
        fadeTargets.forEach((el) => {
          el.classList.remove("li-flow-fade-out");
          el.classList.add("li-flow-fade-in");
          window.setTimeout(() => el.classList.remove("li-flow-fade-in"), 260);
        });
      } catch { /* 隔離 */ }
      this.updateDirectionIndicator();
      liNotice(
        verticalNow ? t(this.uiLang(), "flow.horizontal") : t(this.uiLang(), "flow.vertical"),
      );
    } catch (e) {
      console.warn("[lilium] toggleVerticalFlow failed:", e);
    } finally {
      // v0.3.77（審計修）：fade 保險——中途拋錯/卸載窗口不讓 fade-out 永久殘留。
      this.flowToggleBusy = false;
      try {
        for (const el of Array.from(document.querySelectorAll<HTMLElement>(".workspace-leaf-content.li-flow-fade-out"))) {
          el.classList.remove("li-flow-fade-out");
        }
      } catch { /* 隔離 */ }
    }
  }

  /** 狀態列常駐鈕（Obsidian 狀態列＝右下角）＋各 markdown 視圖 header 切換鈕。 */
  private mountDirectionToggle(): void {
    try {
      // v0.3.76：設置開關 showFlowToggle（lilith showDirToggle 同構）——
      // 關閉時卸載常駐入口（命令不受影響，切換本體效果無損）。
      if (this.settings.showFlowToggle === false) {
        this.unmountDirectionToggle();
        return;
      }
      if (!this.dirStatusEl) {
        this.dirStatusEl = this.addStatusBarItem();
        this.dirStatusEl.addClass("li-status-dir");
        this.dirStatusEl.setAttribute("role", "button");
        this.dirStatusEl.setAttribute("tabindex", "0");
        const fire = (e: Event) => {
          e.preventDefault();
          void this.toggleVerticalFlow();
        };
        this.dirStatusEl.addEventListener("click", fire);
        this.dirStatusEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") fire(e);
        });
      }
      this.ensureDirectionHeaderButtons();
      this.updateDirectionIndicator();
    } catch (e) {
      console.warn("[lilium] mountDirectionToggle failed:", e);
    }
  }

  /** 為所有 markdown 視圖 header 注入切換鈕（與編輯/閱讀模式切換同排，插最左）。 */
  private ensureDirectionHeaderButtons(): void {
    // v0.3.77（審計修）：設置閘——showFlowToggle=false 時 layout-change 不得
    // 重新注入 header 鈕（舊版只攔 mount，layout 回呼繞過＝開關失效）。
    if (this.settings.showFlowToggle === false) return;
    try {
      this.app.workspace.iterateAllLeaves((leaf) => {
        try {
          const view = leaf.view;
          if (!(view instanceof MarkdownView)) return;
          const actions = view.containerEl?.querySelector?.(".view-header .view-actions");
          if (!actions || actions.querySelector(".li-header-dir")) return;
          const btn = createEl("button", {
            cls: "clickable-icon li-header-dir",
            attr: { type: "button", "aria-label": t(this.uiLang(), "cmd.toggleFlow") },
          });
          btn.addEventListener("click", (ev) => {
            ev.preventDefault();
            void this.toggleVerticalFlow();
          });
          actions.prepend(btn);
          this.dirHeaderBtns.push(btn);
          // v0.3.78（審計低修 L1）：按所在 leaf 的書向繪製（多 leaf 混排下
          // 各鈕顯示自身書向，而非 body 全域態錯位）。
          this.paintDirectionButton(btn, leaf);
        } catch {
          /* 非 markdown 視圖：安靜跳過 */
        }
      });
    } catch {
      /* 無 iterateAllLeaves 的環境：安靜跳過 */
    }
  }

  /**
   * v0.3.178：設置頁開關即時生效——向所有 markdown leaf 的 CM6 實例
   * 派發 StateEffect 強制重算裝飾（段落高亮／盤古之白共用工序）。
   * 病竈：ViewPlugin.update 只響應 doc/selection/viewport 變更，
   * 設置 toggle 不觸發任何 update，裝飾停留舊態至下次輸入。
   */
  /** 內部僅 settings 頁調用；public 供設置回呼。 */
  refreshEditorDecorations(): void {
    try {
      this.app.workspace.iterateAllLeaves((leaf) => {
        try {
          const view = leaf.view;
          if (!(view instanceof MarkdownView)) return;
          const cm = ((view.editor as unknown as { cm?: { dispatch?: (spec: unknown) => void } | null }).cm ?? null);
          if (!cm || typeof cm.dispatch !== "function") return;
          cm.dispatch({
            effects: [forceParaHighlightRefresh.of(null), forcePanguRefresh.of(null)],
          });
        } catch {
          /* 非 markdown 視圖：安靜跳過 */
        }
      });
    } catch {
      /* 無 iterateAllLeaves 的環境：安靜跳過 */
    }
  }

  /** 雙態圖示：直排＝li-direction-v（四線方陣）；橫排＝旋轉 90° 同形（lilith v2.8.7 同構）。
   * v0.3.78（審計低修 L1）：可傳 leaf——按該 leaf 的 data-liFlow 繪製；
   * 未傳（狀態列等全域入口）沿用 body 全域態。 */
  private paintDirectionButton(btn: HTMLElement, leaf?: WorkspaceLeaf): void {
    let vertical = this.isDocVertical();
    if (leaf) {
      const leafEl = leaf.view?.containerEl?.closest(".workspace-leaf") as HTMLElement | null;
      const lf = leafEl?.dataset?.liFlow;
      if (lf === "vert" || lf === "horz") vertical = lf === "vert";
    }
    const label = vertical ? t(this.uiLang(), "flow.vertical") : t(this.uiLang(), "flow.horizontal");
    btn.setAttribute("aria-label", `${t(this.uiLang(), "cmd.toggleFlow")}（${label}）`);
    btn.toggleClass("li-header-vertical", vertical);
    setIcon(btn, vertical ? LI_DIRECTION_ICON_ID : LI_DIRECTION_ICON_H_ID);
  }

  /** 設置頁改動開關後重建入口（lilith refreshDirectionToggle 同構）。 */
  refreshDirectionToggle(): void {
    this.unmountDirectionToggle();
    this.mountDirectionToggle();
  }

  /** 卸載：狀態列＋header 鈕一併移除（Obsidian 自回收狀態列項，header 鈕須手動）。 */
  private unmountDirectionToggle(): void {
    this.dirStatusEl?.remove();
    this.dirStatusEl = null;
    for (const b of this.dirHeaderBtns) b.remove();
    this.dirHeaderBtns = [];
  }

  /** 右下角狀態指示同步：直排＝主題色（--interactive-accent）覆蓋＋文字「直排」；橫排＝灰。 */
  private updateDirectionIndicator(): void {
    try {
      const vertical = this.isDocVertical();
      const label = vertical ? t(this.uiLang(), "flow.vertical") : t(this.uiLang(), "flow.horizontal");
      if (this.dirStatusEl) {
        this.dirStatusEl.setText(label);
        this.dirStatusEl.setAttribute("aria-label", `${t(this.uiLang(), "cmd.toggleFlow")}（${label}）`);
        this.dirStatusEl.toggleClass("li-status-vertical", vertical);
      }
      // v0.3.77（審計修）：清失效引用——Obsidian 重建 view-header 後舊鈕脫離 DOM。
      if (this.dirHeaderBtns.some((b) => !b.isConnected)) {
        this.dirHeaderBtns = this.dirHeaderBtns.filter((b) => b.isConnected);
      }
      for (const b of this.dirHeaderBtns) this.paintDirectionButton(b);
    } catch (e) {
      console.warn("[lilium] updateDirectionIndicator failed:", e);
    }
  }


  /**
   * v0.3.222（lilith v3.1.9 修法移植）：模式切換滾動同步的模式對比鉤。
   * 逐 leaf 對比前後模式：模式不變 → beforeSwitch 刷新錨；模式變化 → afterSwitch 輪詢恢復。
   * 保守性：只對「同一 leaf 的模式變化」觸發；跨檔案切換模式不變 → 不觸發。
   */
  private tickModeScrollSync(): void {
    try {
      let leaves;
      try {
        leaves = this.app.workspace.getLeavesOfType("markdown");
      } catch {
        return;
      }
      for (const leaf of leaves) {
        try {
          const view = (leaf as { view?: unknown }).view as { getMode?: () => string; currentMode?: unknown } | null;
          if (!view) continue;
          const mode = detectViewMode(view);
          if (!mode) continue;
          const prev = this.modeLeaves.get(leaf);
          if (prev === mode) {
            this.modeScrollSync.beforeSwitch(leaf);
          } else {
            this.modeLeaves.set(leaf, mode);
            if (prev !== undefined) {
              this.modeScrollSync.afterSwitch(leaf);
            }
          }
        } catch { /* 單 leaf 失敗不影響其餘 */ }
      }
    } catch { /* 同步偵測失敗不影響既有行為 */ }
  }

  /** 80ms debounce（切換後 layout-change 連發合併成一輪） */
  private debouncedTickModeScrollSync = debounce(() => this.tickModeScrollSync(), 80, true);

  /**
   * 應用書向（核心）：文種偵測→flowFor 解析→DOM 寫入。
   * 文種來源＝dict.refreshCurrentScript 已維護的 currentScriptId（frontmatter
   * script:/lang: 優先、正文偵測次之、葉切換自動刷新）；dict 未載入時退橫排。
   */
  refreshVerticalFlow(): void {
    try {
      const scriptId = this.dict?.currentScriptId ?? "han";
      const mode = flowFor(scriptId, this.settings.verticalFlow ?? "auto");
      applyEditorFlow(mode);
      // 直排閱讀模式虛擬化驅動（延遲 debounce——官方 preview 掛載是漸進的，
      // 立即 snapshot 會漏段；500ms 後再採樣，期間官方已完成首屏掛載）。
      this.schedulePreviewVirtualizer();
      // 切回直排時 pvVirts 已存在（舊 leaf 復用）→ main.ts:776 接線跳過，
      // sweep 只覆蓋掛載段——此處補延遲校正兜底（官方漸進掛載完成後全掃一次）。
      // rl 接入：字體淨化（mono/標題/表格/草地島）方向無關——直排兩態都跑
      if (mode === "vertical-lr" || mode === "vertical-rl") {
        // （疊字過渡可見期過長）：toggle 後 1370ms 全在等
        // 1500ms setTimeout（zc1 實證 wmAt 220ms/fixAt 1592ms＝書向已直排
        // 而字體修復未掛＝疊字裸奔期）。修：rAF×2（DOM 書向類落定後下一幀）
        // 即同步跑一輪 applyVerticalLsFix——healthyFamily 有緩存時同步探測
        // 成本極低；1500ms 兜底保留（官方漸進掛載後的全掃仍需要）。
        const fastFix = () => {
          try {
            this.app.workspace.iterateAllLeaves((leaf) => {
              const sz = leaf.view?.containerEl?.querySelector?.(".markdown-preview-sizer") as HTMLElement | null;
              if (sz) applyVerticalLsFix(sz);
              const cm = leaf.view?.containerEl?.querySelector?.(".cm-content") as HTMLElement | null;
              if (cm) applyVerticalLsFix(cm);
            });
          } catch { /* 隔離 */ }
          // v0.3.231 同步快照注入通道（cdp-b11/b12/b24 定讞）：原注入點躲在
          // schedulePreviewVirtualizer 500ms debounce 後——hook 跑到時官方漸進
          // 掛載已掛 13~50 段，`childElementCount <= 2` 條件永不滿足＝緩存
          // 永不命中＝每次開檔 1.4s+ 官方慢掛載（真機「不能照常加載」根因）。
          // b24 實證窗口：sizer 首現 265ms（kids=0）、layout-change 412ms、
          // 500ms hook 更晚——全部錯過 kids<=2 窗口。本通道用 sizer 首現
          // 即時注入：observe preview container（subtree）首見 sizer 且
          // kids<=2 時命中注入；一次性（注入或首輪 sweep 後斷開）。
          // v0.3.234 常駐注入 observer（e31/e32 定讞）：rAF×2 後建的 mo 在
          // 6× 節流真機上晚於官方 batch1（1194ms vs mo ~1335ms）＝窗口
          // 永遠錯過。改為 onload 常駐（observe document.body 一次性建立），
          // 回調輕量化＋50ms 節流，命中 kids<=2 即注入；WeakSet 防重注入。
          try {
            if (!this.injectMo) {
              const tried = new WeakMap<Element, { path: string; ts: number }>(); // leafEl→上次注入記錄（v0.3.236 時間窗防重）
              let pend = false;
              this.injectMo = new MutationObserver((muts) => {
                // v0.3.242（審計中修）：body 級常駐 observer 舊版對每次擊鍵/任意
                // DOM 變更都展開全 leaf 掃描（iterateAllLeaves＋每 leaf 強制 layout
                // 的 width 判定）＝輸入高峰持續背景開銷。先便宜判斷：mutations 全
                // 部與 preview/sizer 無關（無 preview-view/sizer/markdown 節點）時
                // 直接短路，零 leaf 掃描。
                let relevant = false;
                for (const m of muts) {
                  for (const n of m.addedNodes) {
                    if (!(n instanceof Element)) continue;
                    // 命中三態：新增節點本身是 preview/sizer、內含 sizer（容器級）、
                    // 或位於 preview 內（官方 batch 往 sizer 加段的常態）
                    if (n.classList.contains("markdown-preview-view") || n.classList.contains("markdown-preview-sizer") || n.querySelector?.(".markdown-preview-sizer") || n.closest?.(".markdown-preview-view")) { relevant = true; break; }
                  }
                  if (relevant) break;
                  if (m.type === "characterData" && m.target instanceof Element) {
                    const anc = m.target.closest?.(".markdown-preview-view");
                    if (anc) { relevant = true; break; }
                  }
                }
                if (!relevant) return;
                if (pend) return;
                pend = true;
                window.setTimeout(() => {
                  pend = false;
                  try {
                    this.app.workspace.iterateAllLeaves((leaf) => {
                      const leafEl = leaf.view?.containerEl?.closest?.(".workspace-leaf") as HTMLElement | null;
                      if (!leafEl) return;
                      // v0.3.236 防重改版（k3 定讞）：tried 只記 leafEl＝同 leaf
                      // 第二次開檔（含換檔往返）永不重注入＝快照命中卻走官方
                      // 6s 慢掛載。改 WeakMap 記「leafEl→上次注入 path」：同
                      // leaf 同 path 不重注入（防 MO 風暴重入），換 path 即重置。
                      const pvEl = leafEl.querySelector(".markdown-preview-view") as HTMLElement | null;
                      if (!pvEl || pvEl.getBoundingClientRect().width <= 0) return;
                      // v0.3.234 條件放寬（e39/e40 定讞）：真實時序官方首 batch 一次
                      // 插 13 段，kids<=2 在 DOM 觀測粒度上不存在——條件改為
                      // renderer.sections 齊備且有未渲染段（e30 實證：kids=103 時
                      // 清段＋重建＋sections.el 全換＋rendered=true，官方後續
                      // append 全跳過＝注入段存活，無需 kids<=2 窗口）。
                      const mv = leaf.view as unknown as {
                        file?: { path?: string; stat?: { mtime: number; size: number } } | null;
                        previewMode?: { renderer?: { sections?: Array<{ el?: unknown; rendered?: boolean }> } };
                      } | null;
                      const path = mv?.file?.path;
                      if (!path) return;
                      // v0.3.236 防重時間窗（m5/m6 定讞）：同 leaf 同 path 且
                      // 1.5s 內不重入（防 MO 風暴）；窗後允許重注入——同 path
                      // 重開檔（切走切回）正是最需要重注入的場景，永久擋死＝
                      // 快照命中卻走官方 6s 慢掛載。
                      const triedEntry = tried.get(leafEl);
                      if (triedEntry && triedEntry.path === path && performance.now() - triedEntry.ts < 1500) return;
                      const secs = mv.previewMode?.renderer?.sections;
                      if (!secs || secs.length === 0) return;
                      // v0.3.236 切換注入（h9 實錘）：書向切換後官方把樹清到視口
                      // 帶（sizer 僅 ~12 段）且 sections 全 rendered——舊條件
                      // some(!rendered) 恆 false＝注入恆 miss＝空白期全靠官方
                      // 慢掛載（模擬 3.1s／真機數十秒）。補第二態：sections 全
                      // rendered 但 sizer kids 遠小於 sections（切換滯留態）也
                      // 注入。e30 結論（sections.el 替換官方零覆蓋）對切換態
                      // 同樣成立——官方認可替換段不再重掛。
                      const szKids = pvEl.querySelector(":scope > .markdown-preview-sizer")?.childElementCount ?? 0;
                      const stalled = secs.every((s) => s.rendered) && szKids + 8 < secs.length;
                      if (!secs.some((s) => !s.rendered) && !stalled) return;
                      tried.set(leafEl, { path, ts: performance.now() });
                      try {
                        // v0.3.234 stat 核對（e55 定讞）：掛載期間 view.data 不可用
                        //（TypeError），改 flowKey＋TFile.stat 同步核對新鮮度。
                        const key = previewCacheFlowKey(path);
                        if (!previewCacheHas(key) || !previewCacheStatMatch(key, mv.file?.stat)) {
                          tried.delete(leafEl);
                          return;
                        }
                        const szNow = pvEl.querySelector(":scope > .markdown-preview-sizer") as HTMLElement | null;
                        if (!szNow) { tried.delete(leafEl); return; }
                        const snapEls = previewCacheInject(key, szNow);
                        if (!snapEls || snapEls.length !== secs.length) { tried.delete(leafEl); return; }
                        // v0.3.234 sections 對齊注入（e28~e30 定讞）：官方 renderer
                        // 持 sections 段隊列漸進掛載，單純清段注入會被後續 batch
                        // replace（e20 實錘）。把 sections[i].el 換成快照段＋
                        // rendered=true——官方認可替換、跳過重掛＝注入段存活。
                        // v0.3.242（審計高修）：動態段（canvas/iframe/video/input/
                        // footnotes，dataset.liSnapDynamic 標）**不**頂替——保持
                        // rendered=false＋官方原 el 引用不動，官方漸進渲染即重掛
                        // 該段真身（快照靜態殼被官方 replace）＝交互元素不再是死 HTML。
                        try {
                          const dynIdx = previewCacheDynamicIndexes(snapEls);
                          const dynSet = new Set(dynIdx);
                          for (let i = 0; i < secs.length; i++) {
                            if (dynSet.has(i)) continue; // 動態段：交回官方重掛
                            secs[i].el = snapEls[i];
                            secs[i].rendered = true;
                          }
                        } catch { /* 對齊失敗＝官方照舊掛載，快照段被 replace（零回歸） */ }
                        // v0.3.236 缺尾修（h1 round2 實錘）：注入後 100ms 即
                        // snapshot——此時 sizer kids 可能未到 305（官方 batch
                        // 補掛中），快照帳殘缺＋mountStable 兩輪同數停輪＝尾部
                        // 段永無帳＝ph 鏈蓋不住尾部＝總寬縮水滾不到底。改：等
                        // kids==snapEls.length（注入段全在樹）再採樣。
                        window.setTimeout(() => {
                          try {
                            const virt = this.pvVirts.get(leafEl);
                            if (!virt) { tried.delete(leafEl); return; }
                            const waitSnap = (): void => {
                              try {
                                if (szNow.childElementCount >= snapEls.length) { virt.snapshot(); virt.sweep(); return; }
                                window.setTimeout(waitSnap, 120);
                              } catch { /* 隔離 */ }
                            };
                            waitSnap();
                          } catch { /* 隔離 */ }
                        }, 100);
                      } catch { tried.delete(leafEl); }
                    });
                  } catch { /* 隔離 */ }
                }, 50);
              });
              this.injectMo.observe(document.body, {childList: true, subtree: true});
            }
          } catch { /* 隔離 */ }
        };
        window.requestAnimationFrame(() => window.requestAnimationFrame(fastFix));
        window.setTimeout(() => {
          try {
            this.app.workspace.iterateAllLeaves((leaf) => {
              const sz = leaf.view?.containerEl?.querySelector?.(".markdown-preview-sizer") as HTMLElement | null;
              if (sz) applyVerticalLsFix(sz);
              // 編輯態（source mode）疊印修——applyVerticalLsFix 全部
              // 調用點此前只餵 .markdown-preview-sizer，.cm-content 無人掛
              // inline 淨化棧（z63 實證 fix=null、棧頭「??」＝編輯態全文疊字
              // 紅燈）。補 cm-content 同權重掛載（data-li-font-fix 冪等防重入）。
              const cm = leaf.view?.containerEl?.querySelector?.(".cm-content") as HTMLElement | null;
              if (cm) applyVerticalLsFix(cm);
            });
          } catch { /* 隔離 */ }
        }, 1500);
      }
      // 直排 viewport patch 驅動（lilith 107ad 教訓：extension 遲到的 editor 無人驅動
      // sync——主鏈直驅所有葉，確保 patch／分批視口在每次書向刷新後就位）
      this.app.workspace.iterateAllLeaves((leaf) => {
        const mdView = leaf.view as unknown as { editor?: { cm?: unknown } } | undefined;
        syncEditorViewport(() => (mdView?.editor?.cm as never) ?? null);
      });
      // 書向切換後 CM 量測失效，請求重測
      const md = this.app.workspace.getActiveViewOfType(MarkdownView) as unknown as { editor?: { cm?: { requestMeasure?: () => void } } } | null;
      md?.editor?.cm?.requestMeasure?.();
      // 屬性面板列厚自適應（鍵名長的列厚一點，短鍵名窄列——
      // 「每列按照鍵名安排寬度」；官方固定 144px 在直排下把鍵名吞掉）。
      // 撤：屬性面板改「橫排島」（官方原生樣式原樣呈現）——列厚/拆包/
      // observer 全鏈隨直排面板適配一并廢止，applyMetadataColWidths
      // 僅保留橫排態拆還原分支以清掃舊殘留（升級用戶首次切換時清理 0.3.46/47 span）。
      this.applyMetadataColWidths();
      // leaf 級書向標——面板 CSS 作用域從 body 類收窄到 leaf 標，
      // 根治「直排面板污染橫排面板」（多 leaf 混排場景 body 類命中所有 leaf）。
      this.app.workspace.iterateAllLeaves((leaf) => {
        const leafEl = leaf.view?.containerEl?.closest(".workspace-leaf") as HTMLElement | null;
        if (!leafEl) return;
        leafEl.dataset.liFlow = mode !== "horizontal-tb" ? "vert" : "horz";
        // 直排下屬性面板改「點擊彈窗」——走官方
        // is-collapsed 路徑（heading 點擊 toggle 官方內建，a02/a03 實錘雙向）。
        // 僅首次摺疊（data 標防重入，用戶手動展開後不強制收回）；切回橫排即還原。
        // v0.3.245（既定裁定）：rl 同適配——0.3.224 只收 vertical-lr，rl 直排
        // 屬性彈窗漏配預設展開（p48 實錘 collapsed=false once=null）＝彈窗佔位
        // 蓋正文；rl/lr 同屬直排點擊彈窗語義，統一首次摺疊。
        if (mode === "vertical-lr" || mode === "vertical-rl") {
          const mc = leafEl.querySelector<HTMLElement>(".metadata-container");
          if (mc && !mc.dataset.liCollapseOnce) {
            mc.dataset.liCollapseOnce = "1";
            mc.classList.add("is-collapsed");
          }
        } else {
          const mc = leafEl.querySelector<HTMLElement>(".metadata-container");
          if (mc) {
            delete mc.dataset.liCollapseOnce;
            // v0.3.78（審計低修 L2）：直排強制摺疊後切回橫排還原 is-collapsed
            //（與註釋「切回橫排即還原」對齊；橫排屬性面板官方原生展開態）。
            mc.classList.remove("is-collapsed");
          }
        }
      });
      // v0.3.206（既定裁定）：書向刷新後同步一鍵切換按鈕態——設置頁改
      // verticalFlow 只走本入口（不觸 active-leaf-change/layout-change），
      // 狀態列＋header 鈕停留舊態；toggleVerticalFlow 路徑原本就補調，
      // 此處統一收口（冪等，重複調無副作用）。
      this.updateDirectionIndicator();
    } catch (e) {
      console.warn("[lilium] refreshVerticalFlow failed:", e);
    }
  }

  /**
   * 直排屬性面板列厚自適應。
   * 量鍵名 input 的豎排文字長度（value.length），換算列厚 clamp(56,120)px inline 注入。
   * 純 CSS max-content 被官方 flex 鏈蓋掉（rowW 恆 144 實錘），JS 注入才生效。
   */
  applyMetadataColWidths(): void {
    try {
      // 面板改橫排島——直排分支（列寬注入＋漢字拆包）全撤。
      // 本函數僅餘橫排態拆還原：清掃 0.3.46/0.3.47 拆包 span 殘留（升級清理）。
      const vertical = document.body.classList.contains("li-editor-vertical-active");
      document.querySelectorAll<HTMLElement>(".metadata-property-value .metadata-input-longtext[data-li-han-split]").forEach((el) => {
        if (!el.contains(document.activeElement)) {
          el.replaceChildren(document.createTextNode(el.textContent ?? ""));
          delete el.dataset.liHanSplit;
        }
      });
      // 直排態還須清舊列寬 inline 殘留（0.3.41 注入的 row.style.width）
      document.querySelectorAll<HTMLElement>(".metadata-container .metadata-property").forEach((row) => {
        if (row.style.width || row.style.minWidth || row.style.maxWidth) {
          row.style.removeProperty("width");
          row.style.removeProperty("min-width");
          row.style.removeProperty("max-width");
        }
        delete row.dataset.liProp;
      });
      if (vertical) return; // 橫排島＝官方原生樣式，無需任何注入
    } catch (e) {
      console.warn("[lilium] applyMetadataColWidths failed:", e);
    }
  }

  /* v0.3.48 撤：metadataObserver（值殼拆包守衛）——面板改橫排島，拆包機制整體廢止。 */

  /* v0.3.48 撤：splitHanRuns——面板改橫排島，拆包機制整體廢止。 */

  /**
   * v0.3.40：直排閱讀模式虛擬化管理（preview-virtualizer 安裝/拆除）。
   * 病根＝官方漸進渲染在直排 wm 下失效（全文一次掛載，CDP 實錘 4419 節點 vs 橫排 297）。
   * 條件＝body 直排閘＋leaf 是 markdown preview（.markdown-preview-sizer 存在且無 .cm-editor）。
   * 橫排態或編輯態 leaf 一律拆除（官方原生漸進已在橫排生效，不干預）。
   */
  /**
   * v0.3.234 預熱（warm put）：與 install 解耦。完成信號＝renderer.sections
   * 全 rendered（官方權威；e59/e60 定讞「兩輪 kids 相等」在節流真機永不成立）。
   * 鍵＝flowKey（無 hash，e55：掛載期間 view.data 不可用）＋stat 對核對新鮮度。
   * 每 900ms 輪詢一次，put 成功或 16s 兜底停錶。
   */
  private ensureWarm(leaf: unknown, _leafEl: HTMLElement, _sz: HTMLElement): void {
    // v0.3.234（e81 定讞）：mv2/閉包 view 物件在官方開檔流程中整個換新——
    // 閉包捕獲的舊 view.data 恆不是函數、舊 sections 恆不全 rendered＝
    // 輪詢 16s 空轉。改每輪動態讀 leaf.view。
    const view0 = (leaf as { view?: { file?: { path?: string } | null } } | null)?.view;
    const path = view0?.file?.path;
    if (!path) return;
    if (this.warmPath === path) return; // 已在輪詢同檔
    if (this.warmTimer !== null) { window.clearInterval(this.warmTimer); this.warmTimer = null; }
    this.warmPath = path;
    // v0.3.242（審計低修＋復核修）：16s 兜底歸屬——首版 genTimer() 讀「呼叫當下」
    // 的 this.warmTimer，換檔後 B 輪新建 interval 時 A 輪的 warmBoot 到點會拿到
    // B 的 timer id＝照樣誤殺（復核子代理實錘）。終版：先建 interval，warmBoot
    // 內捕獲**本輪 id**，到點僅當 this.warmTimer === myId 才清。
    const warmBoot = window.setTimeout(() => {
      const myId = this.warmTimer;
      if (myId !== null && this.warmTimer === myId) {
        window.clearInterval(this.warmTimer);
        this.warmTimer = null;
        this.warmPath = null;
      }
    }, 16000);
    const warmIntervalId = window.setInterval(() => {
      try {
        const view = (leaf as {
          view?: {
            containerEl?: HTMLElement | null;
            file?: { path?: string; stat?: { mtime: number; size: number } } | null;
            data?: string | (() => Promise<string>);
            previewMode?: { renderer?: { sections?: Array<{ rendered?: boolean }> } };
          } | null;
        })?.view;
        // v0.3.234（e88 定讞）：本 Obsidian 版本 view.data 是**檔案內容字串**
        // （快取屬性，非函數）——0.3.231 的 mv.data() 假設在此版恆失敗。
        // 兩態兼容：string 直接取值；函數則調用。
        const dataVal = view?.data;
        const rawReady = typeof dataVal === "string" ? dataVal : typeof dataVal === "function";
        if (!view || !rawReady) return; // 掛載中 data 尚不可用——續輪詢
        const secs = view.previewMode?.renderer?.sections;
        if (secs && secs.length > 0 && secs.every((s) => s.rendered)) {
          // v0.3.252（真機症狀回報：閱讀態折疊連帶展開/折疊定讞）：折疊態拒存——
          // 快照 outerHTML 會凍結 is-collapsed class，注入後官方 sections 賬本
          // （headingCollapsed/shown）與注入 DOM 折疊態錯位：用戶 toggle 一個標
          // 題 → updateShownSections 依賬本重算 shown → sweep hiddenEls（按賬
          // 本）與實際 DOM 錯位 → 該隱藏的復掛/該顯示的被卸＝「展開一個其他跟
          // 著展開、折疊一個其他跟著折疊」。快照只存全展開態（任一折疊即跳過
          // 本輪、續輪詢——用戶稍後展開仍有機會存到全展開態；16s 兜底停錶）。
          const folded = secs.some((s) => (s as { headingCollapsed?: boolean }).headingCollapsed === true);
          if (folded) return;
          window.clearInterval(this.warmTimer!);
          this.warmTimer = null;
          this.warmPath = null;
          const key = previewCacheFlowKey(path);
          previewCacheSetStat(key, view.file?.stat ?? { mtime: 0, size: 0 });
          // v0.3.235（真機「加載到中途後面內容沒有」定讞）：sizer children 源
          // 受虛擬化卸載污染（遠段已換 ph 空殼）→ 改官方 sections el 為源
          // （卸載段 el 仍被官方持有、內容完整、天然 1:1 對齊）。
          previewCachePutFromSections(key, secs);
        }
      } catch { window.clearInterval(this.warmTimer!); this.warmTimer = null; this.warmPath = null; }
    }, 900);
    this.warmTimer = warmIntervalId;
    // v0.3.242：16s 兜底歸屬修復見上方 warmBoot（捕獲本輪 id 判屬）。
    void warmBoot;
  }

  private schedulePreviewVirtualizer(): void {
    if (this.pvVirtTimer !== null) window.clearTimeout(this.pvVirtTimer);
    this.pvVirtTimer = window.setTimeout(() => {
      this.pvVirtTimer = null;
      try {
        const body = document.body;
        const vertical = body.classList.contains("li-editor-vertical-active");
        // lr/rl 隔離裁定：書向翻轉（lr↔rl 直切）＝座標語義反號——舊虛擬化器
        // 快照與佔位鏈按舊書向錨定，跨態複用＝錯位污染。先全拆再由本輪重掛。
        const flowNow = body.classList.contains("li-vert-rl") ? "rl"
          : body.classList.contains("li-vert-lr") ? "lr" : "tb";
        if (this.pvVirtFlow && flowNow !== this.pvVirtFlow) {
          for (const [, virt] of this.pvVirts) virt.teardown();
          this.pvVirts.clear();
          const cleanup = (): void => {
            try { cleanupVerticalFontFix(); } catch { /* 隔離 */ }
          };
          cleanup();
          window.setTimeout(cleanup, 300);
        }
        this.pvVirtFlow = flowNow;
        // 先拆：橫排態全部拆除（官方漸進接管）
        if (!vertical) {
          for (const [, virt] of this.pvVirts) virt.teardown();
          this.pvVirts.clear();
          // v0.3.242（h55/h63 定讞）：renderExtra 對帳兜底——模式切換間 renderer
          // 可能換新實例致閉包 restore 失效，殘留 2000＝官方虛擬化被永久關閉
          // （橫排大文檔 DOM/記憶體暴增）。掃全部 leaf renderer，凡帶 __liReOrig
          // 標記即還原（teardown 正常跑過會先刪標記，此處只接漏網）。
          try {
            this.app.workspace.iterateAllLeaves((leaf) => {
              const rend = (leaf.view as unknown as { previewMode?: { renderer?: { renderExtra?: number; __liReOrig?: number } } | null } | null)?.previewMode?.renderer;
              if (rend && typeof rend.__liReOrig === "number") {
                rend.renderExtra = rend.__liReOrig;
                delete rend.__liReOrig;
              }
            });
          } catch { /* 隔離 */ }
          // v0.3.57 去污染：teardown 把直排期卸載（detached、querySelectorAll
          // 夠不著）的校正元素插回官方流——此刻才清得掉。延後一幀兜兩輪。
          const cleanup = (): void => {
            try {
              cleanupVerticalFontFix();
              // 0.3.58 拆殼 span 歷史殘留 unwrap（升級兜底，一輪後無殘）
              for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-li-ls-fix]"))) {
                if (el.tagName === "SPAN" && el.parentNode) {
                  el.parentNode.replaceChild(document.createTextNode(el.textContent ?? ""), el);
                  continue;
                }
                el.style.removeProperty("letter-spacing");
                delete el.dataset.liLsFix;
              }
            } catch { /* 隔離 */ }
          };
          cleanup();
          window.setTimeout(cleanup, 300);
          return;
        }
        const active = new Set<HTMLElement>();
        this.app.workspace.iterateAllLeaves((leaf) => {
          const leafEl = leaf.view?.containerEl?.closest(".workspace-leaf") as HTMLElement | null;
          if (!leafEl) return;
          const sz = leafEl.querySelector(".markdown-preview-sizer") as HTMLElement | null;
          const pvEl = leafEl.querySelector(".markdown-preview-view") as HTMLElement | null;
          // 閱讀態判定：preview-view 實際可見（leaf 內常駐隱藏 .cm-editor——寬 0——不能作為依據）
          const isPreview = !!sz && !!pvEl && pvEl.getBoundingClientRect().width > 0;
          if (!isPreview) return;
          active.add(leafEl);
          // 渲染快照緩存——首次渲染完成後存快照；
          // 二次開檔（sizer 段未掛全／掛載中）時注入快照跳過解析渲染。
          // key＝檔案路徑＋原文 hash（編輯即失效）；僅直排態讀寫（橫排零污染）。
          try {
            const mv = leaf.view as unknown as { file?: { path?: string; stat?: { mtime: number; size: number } } | null; data?: string | (() => Promise<string>) } | null;
            const path = mv?.file?.path;
            const dval = mv?.data;
            if (path && (typeof dval === "string" || typeof dval === "function") && sz.childElementCount <= 2) {
              // sizer 只剩 pusher（掛載剛開始）——此時機點才注入（晚了官方已掛完）
              // v0.3.234（e88）：view.data 兩態兼容（string＝內容快取；function＝方法）
              const onData = (): void => {
                try {
                  const key = previewCacheFlowKey(path);
                  if (previewCacheHas(key) && previewCacheStatMatch(key, mv.file?.stat)) {
                    previewCacheInject(key, sz);
                    // v0.3.55 關鍵：注入改變 sizer 內容——虛擬化快照須重採，否則
                    // 舊快照 x（注入前）與實際佔位錯位→sweep 恆卸載不插回
                    //（f05/f06 實錘滾全文 maxLive 3685 << 30780）。
                    window.setTimeout(() => {
                      try {
                        const virt = this.pvVirts.get(leafEl);
                        if (virt) { virt.snapshot(); virt.sweep(); }
                      } catch { /* 隔離 */ }
                    }, 100);
                  }
                } catch { /* 隔離 */ }
              };
              if (typeof dval === "string") onData();
              else void (dval as () => Promise<string>)().then(onData);
            }
          } catch { /* 隔離 */ }
          const mv2 = leaf.view as unknown as { file?: { path?: string; stat?: { mtime: number; size: number } } | null; data?: () => Promise<string>; previewMode?: { renderer?: { renderExtra?: number } } | null } | null;
          const warmPath = mv2?.file?.path;
          if (!this.pvVirts.has(leafEl)) {
            // v0.3.239：安裝時記錄出生檔案路徑（跨檔污染判定源）
            // v0.3.242：renderer 由安裝點傳入（審計高修——舊版虛擬化器內部以
            // getMostRecentLeaf 反查，多 leaf 時可能劫持非目標 leaf 的 renderer）。
            const virt = installPreviewVirtualizer(leafEl, { bornPath: warmPath ?? null, renderer: mv2?.previewMode?.renderer ?? null });
            if (virt) {
              this.pvVirts.set(leafEl, virt);
              // v0.3.57：直排正文 code/pre 漢字疊印校正（lilith 字體度量自適應
              // 精簡移植——vmtx 確定值層＋DOM 實測降級；疊印快篩閘門防誤傷）
              try { applyVerticalLsFix(sz); } catch { /* 隔離 */ }
              window.setTimeout(() => {
                try { applyVerticalLsFix(sz); } catch { /* 隔離 */ }
              }, 1200);
              // 掛載可能仍未完成（官方漸進）——二次 snapshot 延遲補採
              window.setTimeout(() => {
                try { virt.snapshot(); virt.sweep(); } catch { /* 隔離 */ }
              }, 1200);
            }
          }
          // v0.3.234（e68 定讞）：warm 與 install 解耦——leaf 復用（已裝）重開
          // 新檔時 install 塊跳過＝新檔快照永不 put（「兩輪穩定」時代的
          // 首開-only 假設崩塌）。每次 schedule 輪詢對當前檔案 ensureWarm。
          this.ensureWarm(leaf, leafEl, sz);
          if (this.pvVirts.has(leafEl)) {
            const virt = this.pvVirts.get(leafEl)!;
            // v0.3.239（b6 實錘）：跨檔污染判定——leaf 復用重開檔時 pv/sz 元素
            // 不換新＝isStale 恆 false＝舊實例（連同 ph 佔位鏈）跨檔存活。切檔
            // 後舊 ph 佔位符留新檔 sizer（b6 實錘 39 個空殼、sw 3818→3850）
            // ＝佔位鏈頂替內容＋sweep 座標錯亂＝震盪彈幀（真機「兩文檔內容
            // 混到一起」同鏈）。出生路徑 ≠ 當前路徑即強制重裝。
            const pathNow = mv2?.file?.path ?? null;
            if (virt.isStale() || virt.bornPath() !== pathNow) {
              // leaf 復用重開檔：舊實例捕獲的 sizer 已換新（或跨檔污染）——拆除重裝
              virt.teardown();
              this.pvVirts.delete(leafEl);
              const fresh = installPreviewVirtualizer(leafEl, { bornPath: pathNow, renderer: mv2?.previewMode?.renderer ?? null });
              if (fresh) {
                this.pvVirts.set(leafEl, fresh);
                window.setTimeout(() => {
                  try { fresh.snapshot(); fresh.sweep(); } catch { /* 隔離 */ }
                }, 1200);
              }
            } else {
              // 已裝（layout-change 重入）——重採樣（官方可能重渲染過）
              virt.snapshot();
              virt.sweep();
            }
          }
        });
        // 摘除已關閉 leaf 的實例
        for (const [leafEl, virt] of this.pvVirts) {
          if (!active.has(leafEl) || !leafEl.isConnected) {
            virt.teardown();
            this.pvVirts.delete(leafEl);
          }
        }
      } catch (e) {
        console.warn("[lilium] preview virtualizer failed:", e);
      }
    }, 500);
  }

  async loadSettings(): Promise<void> {
    let raw: Record<string, unknown> = {};
    // A1：第二參數 save=false——loadSettings 只讀快照，不得回寫 data.json
    //（舊行為每次啟動無謂落盤，且 loadData 暫態故障返回 {} 時會把空物件寫回、有抹資料風險）。
    await this.dataMutex.mutate((r) => {
      raw = r;
    }, false);
    // vw 命名空間淺合併回填：saveSettings 把 settings 寫進 raw.vw（磁碟已證），
    // 載入端必須把 raw.vw 內鍵合併回來覆蓋預設，否則重載後 uiLang 等回退為預設值。
    // 舊資料保護：raw.vw 非物件（或不存在）時跳過合併，保持原頂層淺合併行為。
    const vw = (raw ?? {})["vw"];
    const base = Object.assign({}, DEFAULT_SETTINGS, raw ?? {});
    this.settings = typeof vw === "object" && vw !== null && !Array.isArray(vw)
      ? Object.assign(base, vw as Record<string, unknown>)
      : base;
  }

  async saveSettings(): Promise<void> {
    // lilium 設定寫頂層 dict 鍵（dict.saveSettings）；本方法只寫 vw 命名空間的
    // VWSettings 白名單五鍵——整包 this.settings 含 dict 合併鍵會重複進 vw
    //（data.json 兩處並存，舊版讀取端淺合併順序不同＝語義漂移）。
    await this.dataMutex.mutate((raw) => {
      raw.vw = {
        uiLang: this.settings.uiLang,
        feedbackEmail: this.settings.feedbackEmail,
        sponsorshipUrl: this.settings.sponsorshipUrl,
        enableTransliteration: this.settings.enableTransliteration,
        translitVisibleGroups: this.settings.translitVisibleGroups,
        // v0.3.77（審計修）：白名單漏 4 鍵＝設置重啟回退默認——補齊全量落盤。
        verticalFlow: this.settings.verticalFlow,
        showFlowToggle: this.settings.showFlowToggle,
        editorParaHighlight: this.settings.editorParaHighlight,
        editorZoom: this.settings.editorZoom,
      };
    });
  }

  uiLang(): LangCode {
    if (this.settings.uiLang !== "auto") return this.settings.uiLang;
    // obsidianmd/prefer-get-language：觀察（window as any）.getLanguage() 為未公開 API，
    // localStorage 為既有行為；離散規則關閉如下。
        // 優先官方 i18n.getLanguage()（1.7.2+ 公開），守衛式呼叫；舊環境回退 localStorage。
    const i18n = (this.app as unknown as { i18n?: { getLanguage?: () => string } }).i18n;
    const lang = typeof i18n?.getLanguage === "function" ? i18n.getLanguage() : null;
    const lsLang = "language";
    const ls = lang ?? window.localStorage?.getItem(lsLang) ?? null;
    if (ls) return langFromObsidian(ls);
    // C4：行動端/capacitor 環境可能無 localStorage「language」鍵（或存取拋錯）
    // ——退回 navigator.language（langFromObsidian 自行處理 zh-Hant 等地區別名），再不行才 en。
    try {
      const nav = (typeof navigator !== "undefined" && navigator.language) || "";
      if (nav) return langFromObsidian(nav);
    } catch { /* 環境異常一律 en */ }
    return "en";
  }

  getVaultRoot(): string {
    const adapter = this.app.vault.adapter as unknown as { basePath?: string };
    const vault = this.app.vault as unknown as { configDir?: string };
    return adapter.basePath ?? vault.configDir ?? "";
  }

  // B3：原 nextAvailablePath 已刪除——全樹零引用死代碼，且其
  // exists→create 檢查本身是 TOCTOU 模式；匯出通路的落點唯一化見 dict/export.ts
  //（exportMarkdownToVault create 失敗即升級檔名重試，收斂了原「要用它防碰撞」的訴求）。
}
