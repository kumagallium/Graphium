// 横のパネルを Esc で閉じる。
//
// 先に閉じるべきもの（/ メニュー・@ 候補・ポップアップ・ダイアログ・日本語変換）があるときは
// 何もしない。それらは自分の Esc 処理で先に消えてしまうので、押した瞬間（capture）に覚えておき、
// ほかの処理が終わってから（defaultPrevented も見て）閉じる。

import { useEffect, useRef } from "react";

/** 開いていれば Esc を譲る相手 */
const OVERLAY_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  "[data-modal-portal]",
  "[data-esc-layer]",
  // 全画面のダイアログ・グラフの最大化（ui/z-layers の DIALOG_LAYER）
  ".gph-dialog-layer",
  "[data-selection-pill]",
  ".bn-suggestion-menu",
  ".mantine-Popover-dropdown",
  ".mantine-Menu-dropdown",
].join(",");

export function useEscapeClose(onClose: () => void, enabled: boolean = true): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!enabled) return;
    let blocked = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const before = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const target = e.target instanceof Element ? e.target : null;
      blocked =
        e.isComposing ||
        e.keyCode === 229 ||
        // 入力欄の Esc は、その欄の取り消し
        !!target?.closest("input, select, textarea") ||
        !!document.querySelector(OVERLAY_SELECTOR);
    };
    const after = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || blocked || e.repeat) return;
      // 同じ window や document に後から付いた処理も終わってから判定する
      timer = setTimeout(() => {
        if (!e.defaultPrevented) onCloseRef.current();
      }, 0);
    };
    window.addEventListener("keydown", before, true);
    window.addEventListener("keydown", after);
    return () => {
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", after);
      if (timer) clearTimeout(timer);
    };
  }, [enabled]);
}
