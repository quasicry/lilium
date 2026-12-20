/* 頭無（headless）測試用的最小 obsidian 模擬實現。
 * 僅覆蓋本插件在 onload / onunload / 命令回調路径中實際引用的符號；
 * 真實瀏覽器行為（CM6 編輯器、MarkdownRenderer 等）不在此範圍。 */
"use strict";

class Plugin {
  constructor(app, manifest) {
    this.app = app;
    this.manifest = manifest || {};
    this._commands = [];
    this._views = [];
    this._events = [];
    this._tabs = [];
  }
  addCommand(cmd) { this._commands.push(cmd); return cmd; }
  registerView(type, factory) { this._views.push({ type, factory }); }
  registerEvent(evt) { this._events.push(evt); return evt; }
  /* 標準 Obsidian Plugin.register(cb)：註冊卸載回調。device-smoke 的 headless 環境
     此前缺失此方法，致 main.ts 中未加 guard 的 `this.register(() => {...})` 卸載回調
     在 mock 下拋 "this.register is not a function"，中斷 onload → DictFeature 等後續模組
     無法掛載。補齊後 onload 不再中斷。 */
  register(cb) { (this._registrations ||= []).push(cb); return cb; }
  registerInterval(id) { return id; }
  addRibbonIcon() { return makeEl("div"); }
  addStatusBarItem() { return makeEl("div"); }
  addSettingTab(tab) { this._tabs.push(tab); }
  registerEditorSuggest(s) { (this._suggest ||= []).push(s); return s; }
  /* 直排選取接管（CM6 擴展）註冊。真實 Obsidian 為 Plugin 方法，
     mock 只記錄，供斷言使用。 */
  registerEditorExtension(ext) { (this._editorExtensions ||= []).push(ext); return ext; }
  registerMarkdownPostProcessor(fn) { (this._mdPostProcessors ||= []).push(fn); return fn; }
  /* 全域滾輪攔截（capture）。mock 的 document / body 未必實現
     事件接口，故加 try 保護——無 DOM 事件能力時僅記錄，不拋錯。 */
  registerDomEvent(el, type, handler, opts) {
    try {
      if (el && typeof el.addEventListener === "function") el.addEventListener(type, handler, opts);
    } catch { /* headless mock 無事件能力 */ }
    (this._domEvents ||= []).push({ el, type, handler });
    return handler;
  }
  async loadData() { return null; }
  async saveData() {}
}

class PluginSettingTab {
  constructor(app, plugin) { this.app = app; this.plugin = plugin; }
  display() {}
}

class ItemView extends Plugin {
  constructor(leaf) { super(leaf?.app, {}); this.leaf = leaf; this.containerEl = makeEl("div"); }
}

class Modal {
  constructor(app) { this.app = app; this.contentEl = makeEl("div"); this.titleEl = makeEl("div"); }
  open() {} close() {} onOpen() {} onClose() {}
}

/**
 * mock 缺它會讓「class extends undefined」在模組載入期直接炸掉整條 smoke／hardening
 * 流水線 —— 教訓：任何在模組頂層 extends 的 Obsidian 類別，mock 都必須有對應樁。
 */
class FuzzySuggestModal extends Modal {
  constructor(app) { super(app); this.placeholder = ""; }
  setPlaceholder(p) { this.placeholder = p; }
  getItems() { return []; }
  getItemText(item) { return String(item); }
  onChooseItem() {}
}

class Component {
  constructor() { this._children = []; }
  registerEvent(e) { return e; }
  registerInterval(i) { return i; }
  load() {} unload() {}
}

class Setting {
  constructor(containerEl) { this.containerEl = containerEl || makeEl("div"); }
  setName() { return this; } setDesc() { return this; } addButton(cb) { cb({ onClick: () => {}, setButtonText: () => ({}) }); return this; }
  addDropdown(cb) { cb({ onChange: () => {}, setValue: () => ({}) }); return this; }
  addToggle(cb) { cb({ onChange: () => {}, setValue: () => ({}) }); return this; }
  addSlider() { return this; } addText() { return this; }
}

class ButtonComponent { constructor() { this.buttonEl = makeEl("button"); } setButtonText() { return this; } onClick(cb) { this._cb = cb; return this; } }
class DropdownComponent { constructor() {} onChange() { return this; } setValue() { return this; } }
class Menu { constructor() { this.items = []; } addItem(cb) { cb({ setTitle: () => ({}) }); return this; } }

/** 行內查詞建議器基類（辭典模組 InlineDictSuggest 繼承） */
class EditorSuggest {
  constructor(plugin) { this.plugin = plugin; }
}

/** Markdown 編輯/預覽視圖（getActiveViewOfType 參數，運行時作值引用；非基類實例化） */
class MarkdownView {}

/** 資料夾（辭典掃描遞歸用） */
class TFolder {
  constructor(path) { this.path = path; this.children = []; this.name = String(path || "").split("/").pop() || ""; }
}

/** 編輯器類型佔位（hover-lookup 以值引用） */
class Editor {}

function normalizePath(p) { return String(p).replace(/\\/g, "/"); }

/* Platform 樁（0.3.281 device-smoke harness 債同步補齊）：src value import 引用
   Platform.*——headless 測試統一桌面態；裝置模擬（device-mock）在 makeApp(mobile)
   內按環境重寫字段。 */
const Platform = {
  isMobile: false, isDesktopApp: true, isIosApp: false,
  isMacOS: false, isWin: false,
};
function setIcon(el, iconId) { if (el && typeof el.setIcon === "function") el.setIcon(iconId); }

class MarkdownRenderer {
  static async render() { return ""; }
}
MarkdownRenderer.renderMarkdown = async () => "";

class Notice {
  constructor(msg) { this.message = msg; }
  setMessage(m) { this.message = m; return this; }
  hide() {}
}

function getFrontMatterInfo(text) {
  return { frontmatter: null, contentStart: 0 };
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return typeof btoa === "function" ? btoa(bin) : Buffer.from(bin, "binary").toString("base64");
}

function debounce(fn) {
  // Debouncer 介面：obsidian 真 API 提供 cancel/run（插件 unload 依賴 cancel）
  let timer = null;
  const d = (...args) => { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; fn(...args); }, 0); return d; };
  d.cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  d.run = (...args) => { d.cancel(); fn(...args); };
  return d;
}

async function requestUrl(opts) {
  throw new Error("requestUrl 在 headless 测试中不可用（需联网下载字体）"); }

function makeEl(tag) {
  const el = {
    tagName: tag, id: "", className: "", textContent: "", innerHTML: "", dataset: {},
    style: { setProperty() {}, removeProperty() {}, getPropertyValue() { return ""; } },
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      toggle(c, f) { if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); } else { f ? this._s.add(c) : this._s.delete(c); } },
      contains(c) { return this._s.has(c); },
    },
    appendChild(c) { return c; }, removeChild() {}, remove() {},
    setAttribute() {}, getAttribute() { return null; }, addEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, children: [],
    setIcon() {}, empty() {}, setText(t) { this.textContent = String(t); },
  };
  el.toggleClass = (c, f) => el.classList.toggle(c, f);
  el.addClass = (c) => el.classList.add(c);
  el.removeClass = (c) => el.classList.remove(c);
  return el;
}

/* R1：模組級自訂圖示註冊（headless 無 UI，記錄以供需要時斷言）。 */
const _iconsRegistered = [];
function addIcon(iconId, svgContent) { _iconsRegistered.push({ iconId, svgContent }); }

/* R1 修復（基線既有破損）：M3 起 foliate/text-walker.js 頂層求值 NodeFilter 常量，
   headless Node 無此全域 → 打包 main.ts 的冒煙測試在 import 期即崩。
   補上 W3C DOM NodeFilter 常量（數值依規範），僅供常量求值，不做遍歷。 */
if (typeof globalThis.NodeFilter === "undefined") {
  globalThis.NodeFilter = {
    FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3,
    SHOW_ALL: 4294967295, SHOW_ELEMENT: 1, SHOW_ATTRIBUTE: 2,
    SHOW_TEXT: 4, SHOW_CDATA_SECTION: 8, SHOW_ENTITY_REFERENCE: 16,
    SHOW_ENTITY: 32, SHOW_PROCESSING_INSTRUCTION: 64, SHOW_COMMENT: 128,
    SHOW_DOCUMENT: 256, SHOW_DOCUMENT_TYPE: 512, SHOW_DOCUMENT_FRAGMENT: 1024,
    SHOW_NOTATION: 2048,
  };
}
/* R1 修復（續）：foliate view.js / paginator.js 頂層 class extends HTMLElement
   與 customElements.define —— headless 補最小樁（僅求值，不構造、不掛載；
   class 欄位初始化在構造期才跑，冒煙測試不會構造 foliate 元素）。 */
if (typeof globalThis.HTMLElement === "undefined") {
  globalThis.HTMLElement = class HTMLElement {};
}
if (typeof globalThis.customElements === "undefined") {
  globalThis.customElements = { define() {}, get() { return undefined; }, upgrade() {} };
}

/* 2026-12 排查補齊（與 obsidian-device-mock.cjs 同配方）：attachGlobalKbGate
   （dict/viewport-fit 行動端鍵盤閘）走 window.addEventListener("focusin"/"focusout")
   與 document.body——headless Node 無此全域，onload 在命令註冊前炸＝全命令 0。
   僅求值/記錄，不做分發。 */
if (typeof globalThis.window === "undefined" || !globalThis.window.addEventListener) {
  const winStub = globalThis.window || {};
  winStub.addEventListener = winStub.addEventListener || (() => {});
  winStub.removeEventListener = winStub.removeEventListener || (() => {});
  winStub.requestAnimationFrame = winStub.requestAnimationFrame || (() => 0);
  winStub.cancelAnimationFrame = winStub.cancelAnimationFrame || (() => {});
  winStub.requestIdleCallback = winStub.requestIdleCallback || undefined;
  winStub.matchMedia = winStub.matchMedia || ((q) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {},
  }));
  globalThis.window = winStub;
}
/* Obsidian 全局 createEl（bundled-fonts 建 <style> 等用）——headless 補樁，
   語義等價 document.createElement。 */
/* Obsidian 全局 activeDocument（直排基建等讀當前文檔）——真實語義是「值」
   （main.ts 405/419/515 直接當 document 用），且隨環境切換動態跟隨——
   getter 形態，device-mock makeApp(mobile) 重寫 globalThis.document 後
   activeDocument 自動跟隨新 doc。 */
if (!Object.getOwnPropertyDescriptor(globalThis, "activeDocument")) {
  Object.defineProperty(globalThis, "activeDocument", { get: () => globalThis.document, configurable: true });
}
if (typeof globalThis.createEl === "undefined") {
  globalThis.createEl = (tag) => globalThis.document.createElement(tag);
}
if (typeof globalThis.document === "undefined") {
  const docBody = makeEl("body");
  globalThis.document = {
    head: makeEl("head"),
    body: docBody,
    // documentElement 亦須備（CodeMirror 頂層瀏覽器偵測讀
    // document.documentElement.style——缺了會炸 import 期，device-smoke 實錘）。
    documentElement: makeEl("html"),
    createElement: (tag) => makeEl(tag),
    createDocumentFragment: () => makeEl("#fragment"),
    addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [],
  };
}

module.exports = {
  Plugin, PluginSettingTab, ItemView, Modal, Component, Setting, FuzzySuggestModal,
  ButtonComponent, DropdownComponent, Menu, MarkdownRenderer, Notice,
  getFrontMatterInfo, arrayBufferToBase64, debounce, requestUrl,
  EditorSuggest, MarkdownView, TFolder, Editor, normalizePath,
  addIcon, Platform, setIcon, activeDocument,
  // 僅作類型佔位的值符號（插件以 value import 引入，但僅作類型使用）
  App: class {}, TFile: class {}, WorkspaceLeaf: class {},
};
