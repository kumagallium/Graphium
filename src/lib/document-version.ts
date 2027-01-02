// 文書の版の番号（D-12 の案 a。2026-12-09）
//
// 番号は 2 つの意味に分ける。取り違えないよう、名前も 2 つにして、もとの 1 つの定数は無くした。
//   - BASE_DOCUMENT_VERSION（6）: 読み込みの移行が揃える番号。ふつうのノートは、この番号で書く
//   - MAX_DOCUMENT_VERSION（15）: このアプリが読み書きできる、いちばん新しい番号。これより大きい
//     番号のノートは、新しい版のアプリが保存したものとして読むだけにする（document-version-gate.ts）
//
// 7 と 8 は「v0.195.0（関所が入った版）より後に足した保存の形」を含むノートの番号
// （document-required-level.ts の LEVEL_7_FEATURES）。そういうノートにだけ 7 を書く。
// 関所のある古い版（v0.195.0〜）は 7 のノートを読むだけで開くので、足した形を黙って消さない。
// v0.194 以前の版には関所が無いので、今までどおり消える（直せない）。
//
// 番号は保存のたびに本文から計算する（stampDocumentVersion）。足した形を消せば 6 に戻る。
// 新しく保存の形を足すときは、document-required-level.ts の表に足し、必要なら番号を 1 つ上げる。
// 段は表（LEVEL_7_FEATURES）の level に持たせ、requiredDocumentLevel は「その文書が含む形のうち、いちばん
// 新しい段」を返す。8 は v0.219.0 の python.output（v0.214.0〜v0.218.x は 7 までしか知らないので別の段にした）。
// 9 は mcpApp.openGate、10 は calc.scope（計算ブロックの間の変数の受け渡し）、11 は mcpApp.inputSources・serverReport（図の出どころと版）、12 は手書きの欄（ink ブロック）、13 は calc.units（表の見出しの単位を使う計算）、14 は python.caption（Python の結果のキャプション）、15 は ink.fromImage（書き直し中の画像の設定）。次に上げるときは、LATEST_DOCUMENT_LEVEL と DocumentVersion の型を上げる。共有の写しの持ち越し
// （features/sharing/entry-unknown-fields.ts）は 6〜上限を同じ形として扱っている。

import type { GraphiumDocument } from "./document-types";
import { BASE_DOCUMENT_LEVEL, LATEST_DOCUMENT_LEVEL, requiredDocumentLevel } from "./document-required-level";
import { migrateToLatest } from "./document-migration";

export type DocumentVersion = GraphiumDocument["version"];

/** 読み込みの移行が揃える番号。ふつうのノートの番号 */
export const BASE_DOCUMENT_VERSION = BASE_DOCUMENT_LEVEL as 6;
/** このアプリが読み書きできる、いちばん新しい番号 */
export const MAX_DOCUMENT_VERSION = LATEST_DOCUMENT_LEVEL as 15;

/** 本文から計算した、この文書に書く番号（6・7・8） */
export function documentVersionFor(doc: unknown): DocumentVersion {
  return requiredDocumentLevel(doc) as DocumentVersion;
}

/**
 * 書く文書に、本文から計算した番号を付けて返す（書き込みはこの関数を通す）。
 * - 番号が 6・7・8 のときだけ付け直す。番号が同じなら、受け取った文書そのものを返す（書き換えない）
 * - 6 より小さい番号は触らない（読み込みの移行がまだかかっていない本文。番号だけ上げると移行が飛ぶ）
 * - 8 より大きい番号は触らない（新しい版の文書。書く前に関所が止める）
 */
export function stampDocumentVersion<T extends GraphiumDocument>(doc: T): T {
  const v = (doc as { version?: unknown })?.version;
  if (typeof v !== "number" || !Number.isInteger(v) || v < BASE_DOCUMENT_VERSION || v > MAX_DOCUMENT_VERSION) return doc;
  const next = documentVersionFor(doc);
  return next === v ? doc : ({ ...doc, version: next } as T);
}

/**
 * 古い番号の形で組んだ文書を、書く前に今の形にして番号を付ける（渡した文書は書き換えない）。
 * 読み込みの移行（migrateToLatest）を書く前にかけるので、できあがる中身は「古い番号のまま書いて、
 * 開いたときに読み込みの移行が作る中身」と同じになる（移行は 2 回かけても同じ）。
 *
 * 使う所: AI の答えから作る派生ノート（features/ai-assistant/note-builder.ts は版 2 の形で組む）。
 * stampDocumentVersion は 6 未満の番号を触らないので、版 2 のまま書くと、答えの HTML から入れた
 * 自作の HTML のブロック（版 7 の形）を含むノートが、最初に編集されるまで版 2 のまま残り、
 * 関所のある古い版でも関所に当たらず、編集して保存すると消える（D-12）。
 */
export function migrateAndStampDocumentVersion(doc: GraphiumDocument): GraphiumDocument {
  return stampDocumentVersion(migrateToLatest(structuredClone(doc)));
}
