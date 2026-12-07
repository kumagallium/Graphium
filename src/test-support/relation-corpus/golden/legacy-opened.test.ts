// 固定値: 古い形の文書を編集画面で開いたあと（migrateTableMeta を通したもの）を読み手に通す
//
// 旧 indexTables / logTables は、migrateToLatest では変換されず、編集画面を開いたとき
// （note-app.tsx:6963 の migrateTableMeta）に tableMeta へ変換される。保存は新形式のみなので、
// 開いて保存し直した文書は tableMeta を持ち、旧欄を持たない。その文書を、
// 索引（buildIndexEntry）・計画の行（collectOperationRows）・ノートの書き出し（アプリ）に通して固定する。

import { describe, it } from "vitest";
import { buildIndexEntry } from "../../../features/navigation/index-file";
import { collectOperationRows } from "../../../features/network-graph/plan-flow";
import { migrateTableMeta } from "../../../features/table-meta/migration";
import type { GraphiumDocument } from "../../../lib/document-types";
import { buildCorpus, fileOf } from "../corpus";
import { appNoteExport } from "./app-inputs";
import { capture, expectGolden, registerGoldenFileCheck, useFixedClock } from "./golden-helpers";

useFixedClock();
const corpus = buildCorpus();
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 編集画面を開いて保存し直した形: tableMeta を作り、旧欄を落とす */
function opened(doc: GraphiumDocument): GraphiumDocument {
  const next = clone(doc);
  for (const page of next.pages) {
    const tableMeta = migrateTableMeta(page);
    delete page.indexTables;
    delete page.logTables;
    if (tableMeta) page.tableMeta = tableMeta;
  }
  return next;
}

describe("固定値: 開いたあとの古い形", () => {
  it.each([["legacy-v1"], ["legacy-v2"]] as const)("%s", async (id) => {
    const c = corpus.migrated.find((x) => x.id === id)!;
    const doc = opened(c.doc);
    await expectGolden("legacy-opened", id, {
      tableMeta: doc.pages[0].tableMeta ?? null,
      indexEntry: capture(() => buildIndexEntry(id, clone(doc), fileOf(id, doc))),
      // 計画の行（表の 1 列目に note-link が付くので、行として読める）
      planRows: capture(() => collectOperationRows(doc, corpus.noteIndex)),
      noteExport: capture(() => appNoteExport(corpus, { ...c, doc })),
    });
  });
});

registerGoldenFileCheck(["legacy-opened"]);
