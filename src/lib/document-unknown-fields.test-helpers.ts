// 「このアプリが知らないもの」を持つ見本（テスト用。実装は document-unknown-fields.ts）
//
// この版より新しい版のアプリや、ほかの道具が、既存のファイルに次を足しているとする。
// 既存の文書を書き直す経路ごとに、この見本を通して「書いたあとも残るか」をテストで固定する。
// 書く経路を足したら、その経路のテストにも 1 件足す。
//
//   (a)  文書の直下の、知らない欄
//   (a') wikiMeta の直下の、知らない欄（ナレッジのページだけ）
//   (a'') skillMeta の直下の、知らない欄（スキルのページだけ）
//   (b)  先頭ページの直下の、知らない欄
//   (c)  2 ページ目以降（先頭ページの ID も、足したときのまま保つこと）
//   (d)  この版より新しい版の番号

import type { GraphiumDocument } from "./document-types";
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "./document-version";

/** (d) この版より新しい版の番号 */
export const FUTURE_VERSION = MAX_DOCUMENT_VERSION + 1;

/** (a) 文書の直下の、知らない欄 */
const FUTURE_DOC_FIELDS: Record<string, unknown> = {
  futureRelations: [{ type: "derivedFrom", to: { note: "note-9" } }],
  futureFlag: true,
};

/** (a') wikiMeta の直下の、知らない欄 */
const FUTURE_WIKI_META_FIELDS: Record<string, unknown> = {
  futureReview: { by: "someone", at: "2027-01-01T00:00:00.000Z" },
};

/** (a'') skillMeta の直下の、知らない欄 */
const FUTURE_SKILL_META_FIELDS: Record<string, unknown> = {
  futureScope: { appliesTo: ["ingest", "chat"] },
};

/** (b) 先頭ページの直下の、知らない欄 */
const FUTURE_PAGE_FIELDS: Record<string, unknown> = {
  futureRowNotes: { row_1: "note-2" },
};

/** (c) 2 ページ目以降（ページの中にも、知らない欄を持たせる） */
const FUTURE_REST_PAGES: unknown[] = [
  {
    id: "future-page-2",
    title: "付録",
    blocks: [
      {
        id: "future-page-2-block-1",
        type: "paragraph",
        props: {},
        content: [{ type: "text", text: "2 ページ目の本文", styles: {} }],
        children: [],
      },
    ],
    labels: {},
    provLinks: [],
    knowledgeLinks: [],
    futurePageKind: "appendix",
  },
  { id: "future-page-3", title: "控え", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] },
];

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** 欄の並びに左右されない形の文字列にする（比べるため） */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/**
 * doc に (a)〜(d) を足した写しを返す（doc は書き換えない）。
 * 1 ページの文書に使う。(a') は wikiMeta を持つ文書にだけ、(a'') は skillMeta を持つ文書にだけ足す。
 */
export function withFutureFields(
  doc: GraphiumDocument,
  opts?: { newerVersion?: boolean },
): GraphiumDocument {
  if (doc.pages.length !== 1) throw new Error("withFutureFields は 1 ページの文書に使う");
  return {
    ...doc,
    ...clone(FUTURE_DOC_FIELDS),
    // 関所があるので、新しい版の番号（d）つきの文書は書き直す経路が断る。「残る」を見る場面は
    // { newerVersion: false } で（d）を外し、「断る・ファイルは変わらない」を見る場面は既定のまま使う
    ...(opts?.newerVersion === false ? {} : { version: FUTURE_VERSION }),
    pages: [{ ...doc.pages[0], ...clone(FUTURE_PAGE_FIELDS) }, ...clone(FUTURE_REST_PAGES)],
    ...(doc.wikiMeta ? { wikiMeta: { ...doc.wikiMeta, ...clone(FUTURE_WIKI_META_FIELDS) } } : {}),
    ...(doc.skillMeta ? { skillMeta: { ...doc.skillMeta, ...clone(FUTURE_SKILL_META_FIELDS) } } : {}),
  } as unknown as GraphiumDocument;
}

/**
 * withFutureFields で足したもののうち、written（書いたあとの文書）から欠けたものの名前を返す。
 * すべて残っていれば空。seeded は withFutureFields の戻り値（(a')・(a'') を足したかを、ここから読む）。
 *
 * `expect(lostFutureFields(next, seeded)).toEqual([])` で使う。落ちたとき、何が欠けたかが出る。
 */
export function lostFutureFields(written: GraphiumDocument, seeded: GraphiumDocument): string[] {
  const lost: string[] = [];
  const docRecord = written as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(FUTURE_DOC_FIELDS)) {
    if (stable(docRecord[key]) !== stable(value)) lost.push(`(a) 文書の直下: ${key}`);
  }
  if (seeded.wikiMeta) {
    const metaRecord = (written.wikiMeta ?? {}) as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(FUTURE_WIKI_META_FIELDS)) {
      if (stable(metaRecord[key]) !== stable(value)) lost.push(`(a') wikiMeta の直下: ${key}`);
    }
  }
  if (seeded.skillMeta) {
    const metaRecord = (written.skillMeta ?? {}) as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(FUTURE_SKILL_META_FIELDS)) {
      if (stable(metaRecord[key]) !== stable(value)) lost.push(`(a'') skillMeta の直下: ${key}`);
    }
  }
  const pages: unknown[] = Array.isArray(written.pages) ? written.pages : [];
  const firstRecord = (pages[0] ?? {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(FUTURE_PAGE_FIELDS)) {
    if (stable(firstRecord[key]) !== stable(value)) lost.push(`(b) 先頭ページの直下: ${key}`);
  }
  if (stable(pages.slice(1)) !== stable(FUTURE_REST_PAGES)) lost.push("(c) 2 ページ目以降");
  // 2 ページ目以降が、先頭ページを ID で指していることがある。先頭ページの ID も、足したときのまま
  const seededFirstId = (seeded.pages[0] as { id?: unknown } | undefined)?.id;
  if (firstRecord.id !== seededFirstId) lost.push("(c) 先頭ページの ID");
  if (written.version !== seeded.version) lost.push("(d) 新しい版の番号");
  return lost;
}
