// Reader 本文のリンクのクリック処理（SVG の <a> は href が SVGAnimatedString・xlink:href のみの場合もある）。
//
// 何もしないと既定動作でメインのタブ（ウィンドウ）自体が外部ページへ遷移する。
// 行き先を持つ祖先があるクリックは常に既定動作を止め、いちばん近い行き先が http(s) / mailto の
// ときだけ新しいタブ（Tauri は OS ブラウザ）で開く。HTML と SVG のリンクが重なっていても、
// どれが働くかを画面任せにしない。
// SVG の use が複製した中身は、クリックが use 要素から届いて中のリンクが見えないので、
// そこでのクリックも既定動作を止める（本文を清める側の判定だけに頼らない）。

import { findClosestLink, openExternalUrl } from "./external-link";
import { safeExternalHref } from "./safe-href";

/** 押された場所が SVG の use（またはその中）か。 */
function isThroughSvgUse(target: EventTarget | null): boolean {
  for (let el = target as Element | null; el; el = el.parentElement) {
    if (el.localName === "use" && el.namespaceURI === "http://www.w3.org/2000/svg") return true;
  }
  return false;
}

export function interceptSvgAnchorClick(e: {
  target: EventTarget | null;
  defaultPrevented: boolean;
  preventDefault: () => void;
}): void {
  if (e.defaultPrevented) return; // Tauri のグローバルハンドラが処理済み
  const link = findClosestLink(e.target);
  if (!link) {
    if (isThroughSvgUse(e.target)) e.preventDefault();
    return;
  }
  e.preventDefault();
  const safe = safeExternalHref(link.href);
  if (safe) void openExternalUrl(safe);
}
