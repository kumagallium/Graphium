// テンプレートの「版」（個人テンプレートの記録と .graphium-template ファイルで共通）。
//
// ふつうは 1。v0.195.0 より後に足した形（lib/document-required-level.ts の表）を本文に
// 含むときだけ 2。古い版（v0.217.1 まで）は記録もファイルも 1 しか受け付けないので、
// 2 にしておけば、その版のエディタで開いて保存し、知らない形を黙って消すことがない。
// 本文から毎回計算するので、形を消せば 1 に戻る（ふつうのテンプレートは 1 バイトも変えない）。

import { level7FeaturesOf } from "../../lib/document-required-level";
import type { PageTemplate } from "./types";

export type TemplateVersion = 1 | 2;

/** この本文を書くのに要る版（新しい形を含めば 2・それ以外は 1）。子のブロックも見る */
export function templateVersionFor(template: Pick<PageTemplate, "blocks">): TemplateVersion {
  return level7FeaturesOf({ pages: [{ blocks: template.blocks }] }).length > 0 ? 2 : 1;
}
