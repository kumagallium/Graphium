// 固定値: 4 共有の読める写し（sharing/readable-copy.ts が組む .prov.jsonld の中身）
//
// 本番の呼び出し元: sharing/share-note.ts:410 が provDoc を組み（withoutUnknownFields →
// stripPrivateHistory → stripMemoTraces、隠す資料があれば stripUnsharedSources）、
// readable-copy.ts:75 の syncReadableCopy が buildNoteProvJsonLdText に includeSourceData: false などで渡す。
// 文脈（索引・素材の索引）は note-app.tsx:4941 の readableCopyContext。
// Tauri の呼び出し（invoke）と Markdown は固定の対象外（ここで固定するのは来歴を組む純粋な部分）。
// 文書は共有を作るときに読み込み済み（移行済み）のもの。ナレッジのページ（isWikiDoc）は対象外。

import { describe, it } from "vitest";
import { buildNoteProvJsonLdText } from "../../../features/prov-export/note-jsonld-text";
import { stripPrivateHistory } from "../../../features/sharing/share-note";
import { stripMemoTraces, stripUnsharedSources } from "../../../features/sharing/strip-memo-traces";
import { withoutUnknownFields } from "../../../lib/document-unknown-fields";
import type { GraphiumDocument } from "../../../lib/document-types";
import { buildCorpus } from "../corpus";
import { capture, expectGolden, useFixedClock, registerGoldenFileCheck } from "./golden-helpers";

useFixedClock();
const corpus = buildCorpus();

/** 共有先に無い資料として外す ID（見本） */
const HIDDEN = new Set(["note-a", "pdf:file-pdf-1", "claim-gluten"]);

function readableProv(doc: GraphiumDocument, noteId: string, hide: boolean): unknown {
  const memoFree = stripMemoTraces(stripPrivateHistory(withoutUnknownFields(doc)));
  const provDoc = hide ? stripUnsharedSources(memoFree, HIDDEN) : memoFree;
  const text = buildNoteProvJsonLdText(provDoc, noteId, {
    noteIndex: corpus.noteIndex,
    mediaIndex: corpus.mediaIndex.media,
    identity: { name: "共有した人" },
    options: { includeChats: false, includeMemos: false, includeGenerator: false },
    includeSourceData: false,
  });
  return text === null ? null : JSON.parse(text);
}

describe("固定値: 共有の読める写し", () => {
  const notes = corpus.migrated.filter((c) => c.dir === "notes");
  it.each(notes.map((c) => [c.id] as const))("%s", async (id) => {
    const c = corpus.migrated.find((x) => x.id === id)!;
    const copy = () => JSON.parse(JSON.stringify(c.doc)) as GraphiumDocument;
    await expectGolden("readable-copy", id, {
      default: capture(() => readableProv(copy(), id, false)),
      hiddenSources: capture(() => readableProv(copy(), id, true)),
    });
  });
});

registerGoldenFileCheck(["readable-copy"]);
