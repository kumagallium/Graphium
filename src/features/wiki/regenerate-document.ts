// ナレッジの「再生成」で書く文書を組み立てる（純関数）
//
// 呼ぶのは note-app.tsx の regenerateWikiById（洞察 = atom と、知見 = claim などの 2 つの枝）。
// 生成器（buildAtomDocument / buildWikiDocument）が作った新しい文書を土台に、元の文書から
// 決まった欄を戻して、書く文書にする。話題（topic）・要約・資料つきページの再生成は、元の文書を
// 広げて作り直す（rebuildSourceBackedWikiDocument）ので、ここは通らない。
//
// 文書の欄は 3 通りに分けて扱う（REGENERATE_FIELD_POLICY。GraphiumDocument に欄を足すと、
// 分類を足すまで型エラーになる）:
//   - generated: 生成器が作る欄。新しい文書の値を使う
//   - carried:   生成器が作らない管理の欄（共有の印・派生元・チャット・資料の出どころなど）。
//                元の文書に値があるものだけ戻す（無い欄のキーは足さない）
//   - body:      本文から決まる欄。新しい文書にあればそれ、無ければ付かない（元の文書からは戻さない）
//   - notWiki:   ナレッジの文書には無い欄
// このアプリが知らない欄（文書の直下・先頭ページの直下・wikiMeta の直下）と 2 ページ目以降は、
// 新しい版のアプリやほかの道具が足したもの。消してよいかを、この版は判断できないので残す
// （lib/document-unknown-fields.ts）。
//
// 版の番号: 元の文書が「知らないもの」を持つときだけ、元の番号のほうが大きければその番号で書く。
// 残した 2 ページ目以降は元の版の形をしているので、番号を下げると次の読み込みで移行がもう一度
// かかる（system-skill-replace.ts と同じ理由）。知らないものが何も無い文書は、これまでどおり
// 生成器の番号で書く（読み込んだ文書は移行済みで番号が最新になっているため、毎回その番号に
// 書き換わって、ふつうの再生成の結果が変わるのを避ける）。

import type { GraphiumDocument, WikiMeta } from "../../lib/document-types";
import {
  carryUnknownFields,
  carryUnknownWikiMetaFields,
  unknownDocumentFields,
  unknownPageFields,
  unknownWikiMetaFields,
} from "../../lib/document-unknown-fields";
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "../../lib/document-version";
import type { AsterismSettings } from "../settings/store";
import { applyAsterismDefaults } from "./asterism-link";
import { mergeFrame } from "./merge-frame";
import { ownGet, ownSet } from "../../lib/own-table";

type FieldPolicy = "generated" | "carried" | "body" | "notWiki";

/** 再生成での、文書の直下の欄の扱い。欄を足したら、ここにも足す（足し忘れると型エラー） */
export const REGENERATE_FIELD_POLICY: Record<keyof GraphiumDocument, FieldPolicy> = {
  // 生成器が作る
  version: "generated",
  title: "generated",
  pages: "generated",
  source: "generated",
  generatedBy: "generated",
  wikiMeta: "generated",
  modifiedAt: "generated",
  // 元の文書から戻す
  documentProvenance: "carried",
  createdAt: "carried",
  chats: "carried",
  sharedRef: "carried",
  forkedFrom: "carried",
  templateFrom: "carried",
  fullWidth: "carried",
  paperSize: "carried",
  noteContexts: "carried",
  kind: "carried",
  partOfPlanNoteId: "carried",
  importSource: "carried",
  sourceDate: "carried",
  sourceDateKind: "carried",
  derivedFromNoteId: "carried",
  derivedFromBlockId: "carried",
  sourceUrl: "carried",
  sourceFetchedAt: "carried",
  sourceTitle: "carried",
  sourceTextFileId: "carried",
  sourcePdfFileId: "carried",
  sourcePdfName: "carried",
  sourceDocumentFileId: "carried",
  sourceDocumentName: "carried",
  // 本文から決まる
  noteLinks: "body",
  citedAssetFileIds: "body",
  // ナレッジには無い
  skillMeta: "notWiki",
};

/** documentProvenance と createdAt は、これまでの書き方（無くてもキーを書く・作成日時は新しい文書へ戻す）を保つ */
const CARRIED_WITH_OWN_RULE = new Set<keyof GraphiumDocument>(["documentProvenance", "createdAt"]);

/** 元の文書から、値のある管理の欄だけを戻す（無い欄のキーは足さない） */
function carryManagedFields(built: GraphiumDocument, previous: GraphiumDocument): GraphiumDocument {
  const out = built as unknown as Record<string, unknown>;
  const prev = previous as unknown as Record<string, unknown>;
  for (const [key, policy] of Object.entries(REGENERATE_FIELD_POLICY)) {
    if (policy !== "carried" || CARRIED_WITH_OWN_RULE.has(key as keyof GraphiumDocument)) continue;
    if (ownGet(prev, key) !== undefined) ownSet(out, key, ownGet(prev, key)!);
  }
  return built;
}

/** 元の文書が、このアプリの知らないものを持つか（文書・先頭ページ・wikiMeta の直下の欄、2 ページ目以降） */
function hasUnknownThings(previous: GraphiumDocument): boolean {
  return (
    Object.keys(unknownDocumentFields(previous)).length > 0 ||
    Object.keys(unknownPageFields(previous.pages?.[0])).length > 0 ||
    Object.keys(unknownWikiMetaFields(previous.wikiMeta)).length > 0 ||
    (Array.isArray(previous.pages) && previous.pages.length > 1)
  );
}

/** 組み立ての最後。管理の欄と知らない欄を元の文書から戻し、版の番号を決める。入力は書き換えない */
function finish(
  built: GraphiumDocument,
  previous: GraphiumDocument,
  generatedVersion: GraphiumDocument["version"],
): GraphiumDocument {
  const withManaged = carryManagedFields({ ...built }, previous);
  const carried = carryUnknownFields(withManaged, previous);
  // 知らないものが無いのに、元の番号（読み込みで最新に移行済み）へ書き換えない
  const newerThanApp = typeof previous.version === "number" && previous.version > MAX_DOCUMENT_VERSION;
  if (!hasUnknownThings(previous) && !newerThanApp && carried.version !== generatedVersion) {
    return { ...carried, version: generatedVersion };
  }
  return carried;
}

/**
 * 洞察（atom）の再生成で書く文書。
 *
 * newDoc は buildAtomDocument の結果。derivedFromClaims は呼び出し側が決めた列（元の列を温存）。
 * conflictsWith は再生成の対象ではないので元のまま（元に無ければ undefined のキーが付く）。
 * wikiMeta は newDoc のものから作り直し、元の wikiMeta にあった知らない欄だけ戻す。
 */
export function buildRegeneratedAtomDocument(input: {
  newDoc: GraphiumDocument;
  previous: GraphiumDocument;
  derivedFromClaims: string[];
  model: string;
  modifiedAt: string;
}): GraphiumDocument {
  const { newDoc, previous, derivedFromClaims, model, modifiedAt } = input;
  const wikiMeta: WikiMeta = carryUnknownWikiMetaFields(
    {
      ...newDoc.wikiMeta!,
      derivedFromClaims,
      conflictsWith: previous.wikiMeta?.conflictsWith,
      generatedBy: { model, version: "1.0.0" },
    },
    previous.wikiMeta,
  );
  const built: GraphiumDocument = {
    ...newDoc,
    // 成長履歴（リビジョン連鎖）を、再生成 1 回で消さない
    documentProvenance: previous.documentProvenance,
    createdAt: previous.createdAt ?? newDoc.createdAt,
    modifiedAt,
    wikiMeta,
  };
  return finish(built, previous, BASE_DOCUMENT_VERSION);
}

/**
 * 知見（claim など）の再生成で書く文書。
 *
 * newDoc は buildWikiDocument の結果。frame 群は mergeFrame で元と突き合わせ（人が付けた欄・
 * 確認済みの frame を消さない）、Asterism の型は merge のあとに現在の設定で再計算する。
 * wikiMeta の知らない欄は、元の wikiMeta から戻す。
 */
export function buildRegeneratedWikiDocument(input: {
  newDoc: GraphiumDocument;
  previous: GraphiumDocument;
  derivedFromNotes: string[];
  model: string;
  modifiedAt: string;
  asterism: AsterismSettings;
  asterismEnabled: boolean;
}): GraphiumDocument {
  const { newDoc, previous, derivedFromNotes, model, modifiedAt, asterism, asterismEnabled } = input;
  const wikiMeta: WikiMeta = carryUnknownWikiMetaFields(
    applyAsterismDefaults(
      mergeFrame(previous.wikiMeta, {
        ...newDoc.wikiMeta!,
        derivedFromNotes,
        derivedFromChats: previous.wikiMeta?.derivedFromChats ?? [],
        generatedBy: { model, version: "1.0.0" },
      }),
      asterism,
      asterismEnabled,
    ),
    previous.wikiMeta,
  );
  const built: GraphiumDocument = {
    ...newDoc,
    documentProvenance: previous.documentProvenance,
    createdAt: previous.createdAt ?? newDoc.createdAt,
    modifiedAt,
    wikiMeta,
  };
  return finish(built, previous, BASE_DOCUMENT_VERSION);
}
