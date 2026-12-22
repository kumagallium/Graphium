// 手書きの欄 → Markdown（純ロジック）
//
// 書きかけの筆跡は Markdown では表せないので、欄そのものは書き出さない（子だけ残す）。
// 書き終えた手書きは画像ブロックになっていて、画像として書き出される。

import type { BlockToMarkdown } from "../markdown-block";

export const inkToMarkdown: BlockToMarkdown = (_block, ctx) => [...ctx.children];
