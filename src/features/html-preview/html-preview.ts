// AI の回答やノートの HTML を「押したときだけ」隔離した枠で動かして見る機能の決め事（純ロジック）
//
// 枠は MCP Apps と同じ隔離ページ（/mcp-app-sandbox。mcp-apps/sandbox.ts）。許可先は渡さない
// （通信は connect-src 'none'、外部の読み込みは全部不可）。橋（AppBridge）は作らない。
// 親がするのは、その枠の ready を受けて HTML を 1 回渡すことだけ。

import { Children, isValidElement, type ReactNode } from "react";

/** 動かす HTML の大きさの上限（文字数）。MCP Apps のパネルの結果の上限（512 KB）に合わせる */
export const HTML_PREVIEW_MAX_CHARS = 512 * 1024;
/** 枠の高さ: 初期・下限・上限（px）。自動の高さ合わせはしない。利用者が縦に伸縮できる */
export const HTML_PREVIEW_INITIAL_HEIGHT = 360;
export const HTML_PREVIEW_MIN_HEIGHT = 120;
export const HTML_PREVIEW_MAX_HEIGHT = 2400;
/** 隔離ページからの ready を待つ上限（ms）。来なければ「隔離ページに届かない環境」とみなす */
export const HTML_PREVIEW_READY_TIMEOUT_MS = 5000;

/** 空のブロックに入れる例 */
export const HTML_PREVIEW_EXAMPLE =
  '<!doctype html>\n<html>\n<body style="font-family: sans-serif">\n  <h1>Hello</h1>\n  <button onclick="this.textContent = \'Clicked\'">Click me</button>\n</body>\n</html>';

/** 動かせる大きさか */
export function isRunnableHtmlSize(html: string): boolean {
  return html.length <= HTML_PREVIEW_MAX_CHARS;
}

/** props から文を読む（文字列でなければ空） */
export function htmlSourceOf(props: { source?: unknown } | null | undefined): string {
  return typeof props?.source === "string" ? props.source : "";
}

/** コードブロックの className（language-xxx）が html / htm か */
export function isHtmlClassName(className: unknown): boolean {
  if (typeof className !== "string") return false;
  return className.split(/\s+/).some((c) => c === "language-html" || c === "language-htm");
}

/** ReactNode から文字だけを集める */
function textOf(node: ReactNode): string {
  let out = "";
  Children.forEach(node, (child) => {
    if (typeof child === "string" || typeof child === "number") out += String(child);
    else if (isValidElement(child)) out += textOf((child.props as { children?: ReactNode }).children);
  });
  return out;
}

/**
 * <pre> の子（react-markdown が作る <code className="language-xxx">）が html / htm なら、その中身を返す。
 * それ以外（ほかの言語・言語なし）は null。
 */
export function htmlSourceFromPreChildren(children: ReactNode): string | null {
  const arr = Children.toArray(children);
  if (arr.length !== 1) return null;
  const only = arr[0];
  if (!isValidElement(only)) return null;
  const props = only.props as { className?: unknown; children?: ReactNode };
  if (!isHtmlClassName(props.className)) return null;
  return textOf(props.children).replace(/\n$/, "");
}
