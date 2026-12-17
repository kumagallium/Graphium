// strategy:"fixed" で浮かせるメニュー（/・@・絵文字・ファイル・書式ツールバー）の
// 「見える範囲」を、画面キーボードで画面がずれているときも正しく測る floating-ui の platform。
//
// ── 何が起きていたか ────────────────────────────────────────────
// iPad / iPhone の WebKit は、キーボードを出すと visualViewport を下へずらす（offsetTop > 0）。
// floating-ui 1.8 は fixed のとき、カーソルの位置と画面の矩形には offsetTop を足すのに、
// 途中のスクロール枠（overflow の要素）の矩形には足さない。基準の違う矩形を重ねるので
// 見える範囲が実際より上へ詰まり、ずれが大きいと hide() が「カーソルは画面の外」と判定して
// メニューを visibility:hidden にする（iPad のアプリでは 498px ずれ、/ も ＋ も無反応に見えた）。
//
// ── 何をするか ──────────────────────────────────────────────────
// 全部の矩形を同じ基準（getBoundingClientRect の座標）で測る absolute で計算し、
// 最後にまとめて offset を足す。ずれが無いとき・WebKit でないときは元の計算のまま。
import { platform as domPlatform } from "@floating-ui/dom";

type GetClippingRect = typeof domPlatform.getClippingRect;

/** floating-ui の isWebKit と同じ見分け方（WebKit だけ座標の基準が visualViewport になる） */
function isWebKit(): boolean {
  return typeof CSS !== "undefined" && !!CSS.supports?.("-webkit-backdrop-filter", "none");
}

const getClippingRect: GetClippingRect = async function (this: unknown, args) {
  const viewport = typeof window === "undefined" ? null : window.visualViewport;
  const dx = viewport?.offsetLeft ?? 0;
  const dy = viewport?.offsetTop ?? 0;
  if (args.strategy !== "fixed" || (dx === 0 && dy === 0) || !isWebKit()) {
    return domPlatform.getClippingRect.call(this, args);
  }
  const rect = await domPlatform.getClippingRect.call(this, { ...args, strategy: "absolute" });
  return { ...rect, x: rect.x + dx, y: rect.y + dy };
};

/** strategy:"fixed" と対で useFloatingOptions に渡す */
export const fixedFloatingPlatform = { ...domPlatform, getClippingRect };
