// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry

/**
 * lilium 品牌圖示（蘭札體「लि」）——與倉庫根 icon.svg 幾何同形。
 * 供圖（2026-10-22，Nithya Ranjana，SIL OFL 1.1）；單色 currentColor 嵌入副本，
 * 行動端無檔案系統可讀。lilith插件為悉曇體同字（brand.ts），lilium 蘭札體以資區別。
 */
export const LILIUM_ICON_ID = "lilium-brand";
export const LILIUM_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M7.19 22.56 7.44 22.11 6.33 21.48C5.32 20.90 4.95 20.37 4.95 19.34V6.47C3.99 6.07 3.54 5.61 3.54 4.86C3.54 4.18 4.14 3.73 5.00 3.73C5.95 3.73 7.13 4.53 7.56 5.87L8.62 5.46C7.76 2.29 5.80 1.44 4.27 1.44C2.58 1.44 1.45 2.37 1.45 3.73C1.45 4.36 1.78 5.04 2.43 5.54V20.17C3.26 20.65 5.12 21.60 7.19 22.56Z M14.58 18.39C15.18 18.39 15.41 18.19 15.41 17.61V12.96C16.11 13.16 16.89 13.43 17.54 13.73V20.17C18.37 20.65 20.23 21.60 22.30 22.56L22.55 22.11L21.44 21.48C20.44 20.90 20.06 20.37 20.06 19.34V5.66L19.83 5.46H5.80L5.70 5.66C6.33 7.52 8.19 8.61 11.46 8.61C13.09 8.61 15.58 8.40 17.54 8.08V12.20C16.49 11.47 14.83 10.54 13.37 10.01L13.02 10.24V11.67C12.31 11.20 11.53 10.92 10.55 10.92C7.94 10.92 6.38 12.38 6.38 14.82C6.38 17.28 8.01 18.99 12.11 20.75L16.31 22.56L16.59 22.03L13.27 20.30C10.48 18.84 9.35 17.61 9.35 15.97C9.35 14.21 10.38 13.18 12.11 13.18C12.39 13.18 12.67 13.23 13.02 13.31V14.49C12.14 14.74 11.53 15.39 11.53 16.17C11.53 17.23 13.14 18.39 14.58 18.39Z"/></svg>';

/**
 * v0.3.26：方向切換圖示（lilith brand.ts LI_DIRECTION_ICON 同構提取）——
 * 四線方陣無框；橫排態＝同形 rotate(90 12 12)（同一組 path 精確旋轉）。
 */
export const LI_DIRECTION_ICON_ID = "li-direction-v";
export const LI_DIRECTION_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><g><path d="M5.7 5.7 V18.3"/><path d="M9.9 5.7 V18.3"/><path d="M14.1 5.7 V18.3"/><path d="M18.3 5.7 V18.3"/></g></svg>';
export const LI_DIRECTION_ICON_H_ID = "li-direction-h";
export const LI_DIRECTION_ICON_H_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><g transform="rotate(90 12 12)"><path d="M5.7 5.7 V18.3"/><path d="M9.9 5.7 V18.3"/><path d="M14.1 5.7 V18.3"/><path d="M18.3 5.7 V18.3"/></g></svg>';
