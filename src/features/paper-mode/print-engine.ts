// 改ページの目安 — 印刷を組むエンジンの違い
//
// 印刷はアプリが動いているブラウザのエンジンが組む。デスクトップ版の macOS は WKWebView（WebKit）、
// Windows は WebView2（Chromium）、Web 版はそのブラウザ。目安の決まり（page-breaks.ts）は
// Chromium の実測から作ってあり、WebKit では次の 4 点が違う（2026-12-09、デスクトップ版と同じ
// WKWebView の printOperation で A4 に印刷して実測）:
//   - 1 ページに入る高さ: WebKit は紙の大きさの 1.25 倍（最小の縮小率）の CSS px でページを組み、
//     それを縮めて刷る。@page の余白は @media print の中にあるので、組む大きさを決める時点では効かず、
//     紙の全体（A4 595 × 842pt）が基準になる。1 ページは 842 × 1.25 ≒ 1052px（Chromium は約 1009px）。
//     本文が組む幅（595 × 1.25 ≒ 744px）より広いときは、さらに縮めて刷るのでページも同じ比で高くなる
//   - 見出しの break-after: avoid が効かない（見出しだけがページの末尾に残る）。印刷の木のその見出しに
//     break-before: page を付けて、Chromium と同じに送る（measure-print-layout.ts の applyPrintPageBreaks）
//   - コードのブロック（スクロールする箱 pre を含むもの）は、1 ページに収まるなら途中で分けない。
//     効いているのは overflow ではなく、その箱が BlockNote の .bn-block-content（display: flex）の
//     flex item であること（2026-12-18 に確かめた。flex でない overflow-x: auto の箱だけなら分かれる）。
//     表は丸ごと送らないので、印刷と測る木で表のブロックの flex を外してある（app.css）
//   - 表の行の break-inside: avoid も break-before: page も効かない。行は丸ごと送る（ページより高い行を除く）ので、
//     印刷の木でその行の所で表を 2 つに分け、後ろの表に break-before: page を付ける（applyPrintPageBreaks）
//   - ページより高い行を分けるとき、次のページはセルの余白の内側から始まる（上の枠と余白 5px は前のページに残る）。
//     セルの中の文字の行は、孤立行・寡婦行が効かず 1 行ずつでも分かれる（段落では 2 行で同じ）
// 図の break-inside: avoid は同じ。

import { PRINT_PAGE_CONTENT_HEIGHT_PX } from "./paper-layout";

export type PrintEngine = "chromium" | "webkit";

/** A4 の紙の大きさ（pt） */
const A4_WIDTH_PT = (210 * 72) / 25.4;
const A4_HEIGHT_PT = (297 * 72) / 25.4;

/** WebKit の印刷の最小の縮小率（WebCore の printingMinimumShrinkFactor） */
const WEBKIT_MIN_SHRINK = 1.25;

/** WebKit が 1 ページを組む幅と高さ（CSS px）。紙の大きさ × 最小の縮小率 */
export const WEBKIT_PAGE_LAYOUT_WIDTH_PX = A4_WIDTH_PT * WEBKIT_MIN_SHRINK;
export const WEBKIT_PAGE_LAYOUT_HEIGHT_PX = A4_HEIGHT_PT * WEBKIT_MIN_SHRINK;

/**
 * 印刷を組むエンジン。WebKit（macOS の WKWebView。Safari も同じに見分けるが、Safari の印刷は実測していない）だけを見分け、ほかは Chromium の決まりで見る。
 * WKWebView の UA は "Safari" を含まない（"AppleWebKit/… (KHTML, like Gecko)" で終わる）。
 * テストの jsdom も AppleWebKit を名乗るので除く。
 */
export function detectPrintEngine(userAgent: string = typeof navigator === "undefined" ? "" : navigator.userAgent): PrintEngine {
  if (!/AppleWebKit\//.test(userAgent)) return "chromium";
  if (/(Chrome|Chromium|CriOS|Edg|EdgiOS|FxiOS|jsdom)\//.test(userAgent)) return "chromium";
  return "webkit";
}

/**
 * 1 ページの本文の高さ（測る木の CSS px）。
 * layoutWidthPx は印刷される文書の幅（印刷の木の幅。はみ出す表などがあればその幅）。
 * WebKit は組む幅より広い文書を縮めて刷るので、ページの高さも同じ比で高くなる。
 */
export function printPageContentHeight(engine: PrintEngine, layoutWidthPx: number): number {
  if (engine !== "webkit") return PRINT_PAGE_CONTENT_HEIGHT_PX;
  const widen = layoutWidthPx > WEBKIT_PAGE_LAYOUT_WIDTH_PX ? layoutWidthPx / WEBKIT_PAGE_LAYOUT_WIDTH_PX : 1;
  return WEBKIT_PAGE_LAYOUT_HEIGHT_PX * widen;
}
