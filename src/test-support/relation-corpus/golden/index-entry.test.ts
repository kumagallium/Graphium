// 固定値: 5 一覧の索引の 1 件（navigation/index-file.ts の buildIndexEntry と逆引き）
//
// 本番の呼び出し元:
//   - app: use-file-manager.ts:1120（索引の作り直し）・:1510（保存のたびの updateIndexEntry）。
//     ストレージが移行を通した文書と、ファイルの時刻（file）を渡す
//   - mcp: mcp/upkeep/index-store.ts:78（手入れの書き込み）。readNote が読んだ保存されたままの文書を、
//     移行を通さず・file なしで渡す
// 逆引き: findIncomingReferences / findIncomingReferencesMap（参照警告・参照数）・buildKnowledgeMap

import { describe, it } from "vitest";
import {
  buildIndexEntry,
  buildKnowledgeMap,
  findIncomingReferences,
  findIncomingReferencesMap,
} from "../../../features/navigation/index-file";
import { buildCorpus, fileOf } from "../corpus";
import { byRoute, capture, expectGolden, useFixedClock, registerGoldenFileCheck } from "./golden-helpers";

useFixedClock();
const corpus = buildCorpus();
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe("固定値: 索引の 1 件", () => {
  it.each(corpus.migrated.map((c) => [c.id] as const))("%s", async (id) => {
    const app = corpus.migrated.find((x) => x.id === id)!;
    const raw = corpus.raw.find((x) => x.id === id)!;
    await expectGolden("index-entry", id, {
      entry: byRoute(
        capture(() => buildIndexEntry(id, clone(app.doc), fileOf(id, app.doc))),
        capture(() => buildIndexEntry(id, clone(raw.doc))),
      ),
      // この索引（corpus.noteIndex）で、このノートを指しているノート
      incomingReferences: findIncomingReferences(corpus.noteIndex, id).map((n) => n.noteId),
    });
  });

  it("索引全体の逆引き・ナレッジの対応", async () => {
    const ids = corpus.noteIndex.notes.map((n) => n.noteId);
    const incoming = findIncomingReferencesMap(corpus.noteIndex, ids);
    await expectGolden("index-entry", "_corpus", {
      incomingReferencesMap: Object.fromEntries([...incoming].map(([k, v]) => [k, v.map((n) => n.noteId)])),
      knowledgeMap: Object.fromEntries(
        [...buildKnowledgeMap(corpus.noteIndex)].map(([k, v]) => [k, v.map((n) => n.noteId)]),
      ),
    });
  });
});

registerGoldenFileCheck(["index-entry"]);
