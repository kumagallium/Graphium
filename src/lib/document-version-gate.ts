// 関所: 文書の版（version）がこのアプリの知っている版より新しいときは、書かない。
//
// 新しい版のアプリが保存したページを、この版が知らない形のまま書き戻すと、
// 新しい版が足した欄や形を壊す。版 6 以下の文書には何も起きない（判定は false）。

import type { GraphiumDocument } from "./document-types";
import { LATEST_DOCUMENT_VERSION } from "./document-migration";

/** 文書の版が、このアプリの知っている版より新しいか（version 無しは 1 として扱う） */
export function isNewerDocumentVersion(doc: { version?: number } | null | undefined): boolean {
  return (doc?.version ?? 1) > LATEST_DOCUMENT_VERSION;
}

/** 新しい版のページを書こうとしたときに投げる */
export class NewerDocumentVersionError extends Error {
  readonly title?: string;
  constructor(title?: string) {
    super("This page was saved by a newer version of Graphium, so this version does not write it.");
    this.name = "NewerDocumentVersionError";
    this.title = title;
  }
}

/** 書く前に呼ぶ。新しい版の文書なら投げる（ファイルには触れない） */
export function assertWritableDocumentVersion(doc: GraphiumDocument | { version?: number; title?: string } | null | undefined): void {
  if (isNewerDocumentVersion(doc)) {
    throw new NewerDocumentVersionError((doc as { title?: string } | null | undefined)?.title);
  }
}

/** 共有の入口が、新しい版のページを断るときのエラー（共有の結果の error にそのまま入る） */
export const NEWER_VERSION_SHARE_ERROR =
  "This page was saved by a newer version of Graphium, so this version does not share it. Update Graphium and try again.";
