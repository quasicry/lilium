/**
 * v0.3.249：直排標題折疊指示器「防雙發點擊閘」。
 *
 * 真機症狀：多標題折疊下，展開一個其他跟著展開／折疊一個其他跟著折疊（且
 * 主要連帶**前面**標題）；指示器按下去有時失效。桌面 CDP 模擬全通路不可再
 * 現（m1~m34），v0.3.249~250 時間窗閘真機仍殘餘連帶＝第二發假說不完整。
 *
 * v0.3.251 根因改判：真機單發 click 本身落點偏移——折疊/展開後直排列位移，
 * 瀏覽器合成的 click 座標映射到**位移後**的 DOM 落點，命中前面標題的指示器
 * ＝一次觸摸 toggle 兩個標題（目標＋前面）；單發就連帶，時間窗閘擋不住。
 *
 * 修法（起點綁定）：pointerdown 記錄命中的指示器（手指物理落點不受重排影
 * 響），click 到達時其指示器若≠起點指示器＝合成落點被重排帶走＝抑制；同源
 * 且 350ms 內的第二發（雙發派生）仍一律抑制。
 *
 * 官方 handler（onHeadingCollapseClick）掛在 preview delegate，無法替換，
 * 改在捕獲階段抑制。安裝面：document 捕獲（閱讀態 preview delegate 在 leaf
 * 內部，捕獲先於目標）；lilium 直排 active 才掛（橫排零介入）。
 */

export function installFoldClickGate(doc: Document, isActive: () => boolean): () => void {
  let lastTs = 0;
  let downInd: Element | null = null;
  const indOf = (tgt: EventTarget | null): Element | null => {
    if (!(tgt instanceof Element)) return null;
    return tgt.closest(".heading-collapse-indicator, .collapse-indicator");
  };
  const onDown = (e: MouseEvent): void => {
    if (!isActive()) return;
    downInd = indOf(e.target);
  };
  const onClick = (e: MouseEvent): void => {
    if (!isActive()) return;
    const ind = indOf(e.target);
    if (!ind) return;
    const now = performance.now();
    // ① 起點綁定：click 指示器≠pointerdown 指示器＝落點被重排帶走＝誤觸
    if (downInd !== null && ind !== downInd) {
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    // ② 時間窗：350ms 內第二發（雙發派生同源）一律抑制
    if (now - lastTs < 350) {
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    lastTs = now;
  };
  doc.addEventListener("pointerdown", onDown, true);
  doc.addEventListener("click", onClick, true);
  return () => {
    doc.removeEventListener("pointerdown", onDown, true);
    doc.removeEventListener("click", onClick, true);
  };
}
