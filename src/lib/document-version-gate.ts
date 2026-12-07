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

/**
 * 共有フォルダ側の本文（パース済みの JSON。形は信用しない）が、このアプリの知っている版より
 * 新しい版の文書か。`version` が、知っている版より大きい数（数字だけの文字列も数として読む。
 * 手元の文書を見る isNewerDocumentVersion が、比較で文字列を数に読むのと揃える）のときだけ true。
 * 読めなかった本文・オブジェクトでない値・`version` の無い本文・数として読めない値は false
 * （今までどおり書く）。
 */
export function isNewerSharedBody(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const raw = (body as { version?: unknown }).version;
  const version = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  return version > LATEST_DOCUMENT_VERSION;
}

/**
 * 共有の入口が、共有フォルダ側の本文が新しい版のときに上書きを断るエラー
 * （再共有・他人のノートへの反映の結果の error にそのまま入る）
 */
export const NEWER_SHARED_COPY_ERROR =
  "The shared copy was saved by a newer version of Graphium, so this version does not overwrite it. Update Graphium and try again.";
