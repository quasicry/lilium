// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry
/**
 * 文種→文檔書向解析（B' 案：文種驅動 auto 直排，錨定五草原文種）。
 *
 * 語義沿 lilith resolveWritingDirection（typeset.ts:613）的 auto 態——
 * 「完全採用 script.writingMode」——但 lilium 簡化為雙向態：
 *   - 五草原文種（蒙/滿/回鶻/錫伯/八思巴）＝天生 vertical-lr（自左向右列進），
 *     直排是它們的唯一正確排版形態（非可選書向）；
 *   - 其餘文種（含漢文/日文/韓文 rl）＝horizontal-tb——rl 是另一深水區，
 *     本輪明確排除；引擎骨架方向無關，未來補 rl 只加分支。
 *
 * 設置三態（verticalFlow）：auto＝跟隨本表；off＝強制全橫排；on＝強制全 vertical-lr。
 */

export type VerticalFlowSetting = "auto" | "off" | "on" | "onR";
export type FlowMode = "vertical-lr" | "vertical-rl" | "horizontal-tb";

/** 五草原文種 id（languages.ts SCRIPTS 權威表的鍵；語義與該表 writingMode: vertical-lr 一致） */
const GRASSLAND_SCRIPTS: ReadonlySet<string> = new Set([
  "mongolian",
  "manchu",
  "olduyghur",
  "xibe",
  "phagspa",
]);

/** 文種是否天生左起直排（供測試斷言與設置頁說明） */
export function isGrasslandScript(scriptId: string): boolean {
  return GRASSLAND_SCRIPTS.has(scriptId);
}

/**
 * 解析文檔書向（純函數）。
 * @param scriptId  當前文種 id（dict refreshCurrentScript 產出）
 * @param flow      設置三態
 */
export function flowFor(scriptId: string, flow: VerticalFlowSetting): FlowMode {
  if (flow === "off") return "horizontal-tb";
  if (flow === "on") return "vertical-lr";
  // onR＝右起直排預留：解析為 vertical-rl。rl 渲染深水區未動工，
  // applyEditorFlow 現階段把非 lr 的直一律當 lr 處理（見 apply-editor-mode.ts）——
  // 接入 rl 時在此分流出即可，設置層已備妥。
  if (flow === "onR") return "vertical-rl";
  // auto：跟隨文種本質屬性
  return isGrasslandScript(scriptId) ? "vertical-lr" : "horizontal-tb";
}
