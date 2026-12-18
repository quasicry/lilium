/**
 * v0.3.249：直排標題折疊指示器「防雙發點擊閘」。
 *
 * 真機症狀：多標題折疊下，展開一個其他跟著展開／折疊一個其他跟著折疊；
 * 指示器按下去有時失效。桌面 CDP 模擬全通路不可再現（m1~m34），唯一同時
 * 解釋兩症狀的機制＝真機一次觸摸派生兩發 click：
 *   ① 兩發命中同一指示器（toggle×2＝淨零）＝「按了失效」；
 *   ② 第一發 toggle 後直排帶重排、第二發落點命中鄰列另一標題指示器
 *      ＝「其他標題跟著折疊/展開」。
 * 官方 handler（onHeadingCollapseClick）掛在 preview delegate，無法替換，
 * 改在捕獲階段抑制第二發：首次 click 於指示器（或其祖先 collapse-icon）
 * 後 350ms 內的後續 click 一律 stopPropagation＋preventDefault（不 stop
 * 立即傳播——第一發須走完整通路）。桌面連續快速操作間隔 >350ms 不受影響。
 *
 * 安裝面：document 捕獲（閱讀態 preview delegate 在 leaf 內部，捕獲先於
 * 目標）；lilium 直排 active 才掛（橫排零介入）。
 */

export function installFoldClickGate(doc: Document, isActive: () => boolean): () => void {
  let lastTs = 0;
  const onCapture = (e: MouseEvent): void => {
    if (!isActive()) return;
    const tgt = e.target;
    if (!(tgt instanceof Element)) return;
    // v0.3.249 收口（n11 定讞）：真機一次觸摸派生兩發 click，第二發可能因
    // 直排帶重排落點偏移到**鄰列**另一指示器（≠第一發目標）——舊 same 判定
    // 放行＝連帶折疊/展開。350ms 內人手不可能物理點擊兩個不同標題，第二發
    // 必為派生/誤觸：一律抑制（不分同源異源）。
    const ind = tgt.closest(".heading-collapse-indicator, .collapse-indicator");
    if (!ind) return;
    const now = performance.now();
    if (now - lastTs < 350) {
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    lastTs = now;
  };
  doc.addEventListener("click", onCapture, true);
  return () => doc.removeEventListener("click", onCapture, true);
}
