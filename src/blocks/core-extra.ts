// BlockNote の core にあるが、標準（defaultBlockSpecs）には入っていないブロック
//
// エディタのスキーマ（base/editor.tsx）と、読み込みで「知っている種類」を決める登録簿（registry.ts の
// KNOWN_BLOCK_TYPES）の両方がここから取る。片方だけに足すと、入れたブロックが読み込みで落ちて、
// 保存で消える（registry.ts の冒頭の経緯と同じ形）。
//
// - pageBreak（改ページ）: 印刷はここから次のページになる。core・MPL-2.0。
//   v0.195.0 より後に足した種類なので段 7（lib/document-required-level.ts の LEVEL_7_BLOCK_TYPES）

import { createPageBreakBlockSpec } from "@blocknote/core";

export const extraCoreBlockSpecs = {
  pageBreak: createPageBreakBlockSpec(),
} as const;
