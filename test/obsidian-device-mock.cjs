"use strict";
/*
 * 裝置模擬冒煙測試用 obsidian 模擬（Phase 5）。
 * 在 obsidian-mock.cjs 基礎上補齊「融合後 main.ts.onload()」在 headless 下實際
 * 引用、但共享 mock 未提供的符號與 workspace/document 行為，並支援「桌面 / 移動」
 * 兩種環境切換（window.matchMedia 的 (pointer: coarse)）。
 */
const base = require("./obsidian-mock.cjs");

// 0.3.281 修（device-smoke harness 債）：src 以 value import 引用 Platform
// （bundled-fonts.ts reattachBundledFontFaces / dict/plugin.ts idle timeout /
// main.ts 命令 enabled 判定）——esbuild alias 後 Platform undefined，
// onload 鏈尾 ensureBundledFonts().then(reattachBundledFontFaces) 讀
// Platform.isMobile 即崩（8 項冒煙過後頂層 TypeError，實錘）。
// 此前 mock 無此符號＝裝置模擬的核心語義（桌面/移動分流）本身沒被模擬。
// Platform 做成可變單例：makeApp(mobile) 按環境寫入字段——
// device-smoke 先 desktop 後 mobile 兩次 scenario，字段隨每次 makeApp 重設。
const Platform = {
  isMobile: false, isDesktopApp: true, isIosApp: false,
  isMacOS: false, isWin: false,
};

// lilium view.ts 在模塊載入/運行期引用
class EditorSuggest { constructor(app) { this.app = app; } }
class MarkdownView { constructor() { this.editor = { getCursor: () => ({ line: 0, ch: 0 }), getLine: () => "", getSelection: () => "" }; } }
class TFile { constructor(path, ext) { this.path = path; this.extension = ext || "md"; } }
class TFolder { constructor(path) { this.path = path; } }
class WorkspaceLeaf {
  constructor(ws) { this.workspace = ws; this.view = null; this.viewState = null; }
  setViewState(s) { this.viewState = s; return Promise.resolve(); }
  getViewState() { return this.viewState; }
}
class Workspace {
  constructor() { this._layoutReady = []; this.containerEl = null; this.activeLeaf = null; }
  onLayoutReady(cb) { this._layoutReady.push(cb); }
  flushLayoutReady() { const cbs = this._layoutReady; this._layoutReady = []; return Promise.all(cbs.map((c) => { try { return c(); } catch (e) { return Promise.reject(e); } })); }
  on(evt, cb) { return { evt, cb }; }
  off() {}
  getLeavesOfType() { return []; }
  getActiveViewOfType() { return null; }
  getActiveFile() { return null; }
  getRightLeaf() { return new WorkspaceLeaf(this); }
  getLeaf() { return new WorkspaceLeaf(this); }
  revealLeaf() {}
  getContainer() { return this.containerEl; }
  iterateAllLeaves(cb) { if (typeof cb === "function") cb({ view: this.activeLeaf && this.activeLeaf.view }); }
}
class Vault {
  constructor() { this.adapter = { mkdir: async () => {}, writeBinary: async () => {}, write: async () => {}, read: async () => "", readBinary: async () => new Uint8Array(0), exists: async () => false, rmdir: async () => {}, remove: async () => {}, getResourcePath: (p) => "app://mock/" + String(p).replace(/\\/g, "/") }; }
  getAbstractFileByPath() { return null; }
  // 辭典掃描改全庫掃描，起點是 vault.getFiles()（真實 Obsidian API）。
  // headless mock 必須提供，空陣列＝「這個 mock vault 沒有檔案」。
  getFiles() { return []; }
  createFolder() { return Promise.resolve(); }
  modify() { return Promise.resolve(); }
  read() { return Promise.resolve(""); }
  readBinary() { return Promise.resolve(new Uint8Array(0)); }
  on(_evt, _cb) { return {}; }
}

function makeDocument() {
  const doc = {
    _listeners: {},
    head: base_makeEl("head"),
    body: base_makeEl("body"),
    // v2.9.4：installTableCellVerticalNav(document.documentElement) 需要 documentElement
    documentElement: base_makeEl("html"),
    createElement: (t) => base_makeEl(t),
    createTextNode: (s) => ({ textContent: s }),
    addEventListener(type, cb) { (this._listeners[type] ||= []).push(cb); },
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  return doc;
}
// 從共享 mock 借用 makeEl（未匯出），這裡重寫一份最小版
function base_makeEl(tag) {
  const el = {
    tagName: tag, id: "", className: "", textContent: "", innerHTML: "", dataset: {},
    style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => "" },
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, f) { if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); } else { f ? this._s.add(c) : this._s.delete(c); } }, contains(c) { return this._s.has(c); } },
    appendChild(c) { return c; }, removeChild() {}, remove() {}, contains() { return false; },
    setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, children: [],
    setIcon() {}, empty() {}, setText(t) { this.textContent = String(t); },
  };
  el.toggleClass = (c, f) => el.classList.toggle(c, f);
  el.addClass = (c) => el.classList.add(c);
  el.removeClass = (c) => el.classList.remove(c);
  return el;
}

function makeApp(mobile) {
  const doc = makeDocument();
  const ws = new Workspace();
  ws.containerEl = doc.body;
  globalThis.window = globalThis.window || {};
  // 批次一 prefer-window-timers 後代碼走 window.setTimeout 等；
  // node 全域同名函數別名補齊（等價語義，測試環境適配）。
  for (const k of ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"]) {
    if (globalThis[k] && globalThis.window[k] === undefined) globalThis.window[k] = (...a) => globalThis[k](...a);
  }
  // attachGlobalKbGate（viewport-fit）走 window.addEventListener("focusin"/"focusout")——
  // Node 無此全局，補 no-op 訂閱（語義等價：mock 環境無真實焦點事件）。
  if (!globalThis.window.addEventListener) globalThis.window.addEventListener = () => {};
  if (!globalThis.window.removeEventListener) globalThis.window.removeEventListener = () => {};
  // attachGlobalKbGate 讀 win.document（真實環境 window.document 恆存在）。
  globalThis.window.document = doc;
  globalThis.window.matchMedia = (q) => ({ matches: !!mobile && /coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });

  // Platform 按環境寫入（見文件頭 Platform 塊註釋）。
  Platform.isMobile = !!mobile;
  Platform.isDesktopApp = !mobile;
  globalThis.window.Platform = Platform;
  globalThis.document = doc;
  return {
    workspace: ws,
    vault: new Vault(),
    metadataCache: { getFirstLinkpathDest: () => null },
    loadData: async () => null,
    saveData: async () => {},
    setting: { open() {}, openTabById() {} },
  };
}

module.exports = Object.assign({}, base, {
  EditorSuggest, MarkdownView, TFile, TFolder, WorkspaceLeaf, Workspace, Vault,
  normalizePath: (p) => String(p).replace(/\\/g, "/"),
  makeApp, makeDocument,
  Platform,
  // main.ts:1097 命令回調 setIcon(btn, …)——onload 不觸發命令，補樁防後患
  //（真實 Obsidian 為模塊級函數，base mock 同步補）。
  setIcon: () => {},
});
