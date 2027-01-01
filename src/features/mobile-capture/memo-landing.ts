// メモの付け先を開いたとき、どこに着くかを求める純関数。
// 実際の着地に合わせる: 文やページまで進めるのは PDF だけ（MediaPreview の focus）。
// Web・文書は先頭から、ノートは段落のメモでもノートを開くだけ。

import { spellExponents } from "../../lib/exponents";
import { normalizeNfkc } from "../../lib/normalize-text";
import type { CaptureEntry } from "./capture-store";
import { splitMemoBodyAndSource } from "./memo-insert";
import type { MemoSourceView } from "./memo-source";

export type MemoLanding = "quote" | "page" | "top" | "asset" | "note" | "assetMissing" | "noteMissing";

export function memoLanding(source: MemoSourceView): MemoLanding {
  if (!source.open) return source.kind === "asset" ? "assetMissing" : "noteMissing";
  if ("noteId" in source.open) return "note";
  const { quote, pageNumber } = source.open.asset;
  switch (source.assetType) {
    case "pdf":
      // 文が見つからないときは、開いた側が引用したページを見せる
      if (quote) return "quote";
      return pageNumber === undefined ? "top" : "page";
    case "url":
    case "document":
      return "top";
    default:
      return "asset";
  }
}

/** 空白と全角半角の違いを除く。10³ と 103 は別の値のまま残す（PDF では「10 ³」と割れるので、空白を先に除く） */
const squash = (text: string) => normalizeNfkc(spellExponents(text.replace(/\s+/g, "")));

/**
 * 引用した文を、読む形で返す。sourceAsset.quote は PDF の中を探すための形で、合字の割れ（fi rst）が残る。
 * 保存したときの整えた文が書き直しの履歴にあれば、そちらを使う
 */
export function memoQuoteText(memo: Pick<CaptureEntry, "sourceAsset" | "editHistory">): string | null {
  const exact = memo.sourceAsset?.quote?.exact.trim();
  if (!exact) return null;
  const saved = splitMemoBodyAndSource(memo.editHistory?.[0]?.previousText ?? "").body.trim();
  return saved && squash(saved) === squash(exact) ? saved : exact;
}

/** メモの本文に引用した文がそのまま入っているか（保存したまま・問いを書き足しただけのメモ） */
export function memoRepeatsQuote(text: string, quote: string): boolean {
  return squash(text).includes(squash(quote));
}
