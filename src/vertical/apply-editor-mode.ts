// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 直排寫入端（apply-editor-mode）——lilium 版 lilith applyEditorMode 的書向切片。
 *
 * 職責：把 flowFor() 解析結果寫到 DOM——
 *   1. body class：`li-editor-vertical-active`（直排閘——viewport/select/mode-scroll-sync/
 *      vertical-anchor 等**現成消費端**的命中條件）＋`li-vert-lr`／`li-vert-rl`
 *      （方向閘——lr/rl CSS 分支，依解析後書向二擇一掛）
 *   2. body 變數：`--li-editor-writing-mode`（vertical-anchor 三層偵測第 3 層消費）
 *   3. 目標容器（.cm-scroller / .markdown-preview-view）`writing-mode` 實際值
 *
 * class/變數命名完全沿用 lilith 契約——lilium 既有消費端零改動自動命中。
 * 對稱清理：切回橫排時全部摘除（冪等，重複呼叫無副作用）。
 */
import type { FlowMode } from "./script-flow";

/** 目標容器選擇器（編輯態 scroller＋閱讀態 preview） */
const CONTAINER_SELECTOR = ".cm-scroller, .markdown-preview-view";

export function applyEditorFlow(mode: FlowMode): void {
  try {
    const body = (typeof activeDocument !== "undefined" ? activeDocument : document).body;
    if (!body || typeof body.classList !== "object" || !body.classList) return;
    // 方向分流（提案 §1）：lr/rl 各掛自己的方向閘 class，互斥二擇——
    // rl 態不再誤掛 li-vert-lr（否則 rl 態讀 CSS 會誤判自己是 lr）。
    const vertical = mode !== "horizontal-tb";
    body.classList.toggle("li-editor-vertical-active", vertical);
    // li-editor-horizontal-active：vertical-anchor 第 3 層的橫排優先閘（寫入端契約）
    body.classList.toggle("li-editor-horizontal-active", !vertical);
    if (vertical) {
      body.classList.toggle("li-vert-lr", mode === "vertical-lr");
      body.classList.toggle("li-vert-rl", mode === "vertical-rl");
      body.style.setProperty("--li-editor-writing-mode", mode);
    } else {
      body.classList.remove("li-vert-lr", "li-vert-rl");
      body.style.removeProperty("--li-editor-writing-mode");
    }
    // 容器 writing-mode：CSS 消費點（lilium styles.css vertical-active 段的目標）
    const doc = body.ownerDocument;
    if (!doc) return;
    doc.querySelectorAll<HTMLElement>(CONTAINER_SELECTOR).forEach((el) => {
      if (vertical) el.style.setProperty("writing-mode", mode);
      else el.style.removeProperty("writing-mode");
    });
  } catch (e) {
    console.warn("[lilium] applyEditorFlow failed:", e);
  }
}

/** 卸載清場（onunload）——摘除全部直排標記與容器 writing-mode */
export function teardownEditorFlow(): void {
  try {
    const body = (typeof activeDocument !== "undefined" ? activeDocument : document).body;
    if (!body) return;
    body.classList.remove("li-editor-vertical-active", "li-vert-lr", "li-vert-rl", "li-editor-horizontal-active");
    body.style.removeProperty("--li-editor-writing-mode");
    const doc = body.ownerDocument;
    doc?.querySelectorAll<HTMLElement>(CONTAINER_SELECTOR).forEach((el) => {
      el.style.removeProperty("writing-mode");
    });
  } catch (e) {
    console.warn("[lilium] teardownEditorFlow failed:", e);
  }
}
