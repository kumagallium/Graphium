// 固定値: 7 来歴 — 本体が読めず索引だけで辿る経路と、古い索引（v32 以前）で通る経路
//
// prov-graph/lineage.ts は、本体を読めないとき（チャットの読み口はアプリで開いたノートの本体しか持たない）に
// 索引の写しから線を読む（upstreamFromIndex）。また v32 以前の索引は noteLinks の印（via）を持たないので、
// connectionsOf は via === undefined の線を本体の noteLinks で確かめる。
// どちらも reader を差し替えた場面として固定する:
//   - indexOnly: entries は今の索引（fm.noteIndex）、readNote は常に null
//   - oldIndex: entries は outgoingLinks の via を外した索引（v32 以前の形）、readNote は移行済みの本体

import { describe, it } from "vitest";
import * as core from "../../../features/prov-graph/lineage";
import type { ProvGraphReader } from "../../../features/prov-graph/reader";
import { buildCorpus } from "../corpus";
import { capture, expectGolden, registerGoldenFileCheck, useFixedClock } from "./golden-helpers";

useFixedClock();
const corpus = buildCorpus();
const docs = new Map(corpus.migrated.map((c) => [c.id, c.doc]));
const titleOf = (id: string) => corpus.noteIndex.notes.find((n) => n.noteId === id)?.title ?? id;

const indexOnly: ProvGraphReader = {
  entries: () => corpus.visibleNoteIndex.notes,
  readNote: () => null,
  sourceTitle: (id) => titleOf(id),
};

const oldIndex: ProvGraphReader = {
  entries: () =>
    corpus.visibleNoteIndex.notes.map((n) => ({
      ...n,
      outgoingLinks: n.outgoingLinks.map(({ via: _via, ...rest }) => rest),
    })),
  readNote: (id) => docs.get(id) ?? null,
  sourceTitle: (id) => titleOf(id),
};

function all(id: string, r: ProvGraphReader) {
  return {
    upstreamOf: core.upstreamOf(id, r),
    downstreamOf: core.downstreamOf(id, r),
    connectionsOf: core.connectionsOf(id, r),
    upstreamKnowledgeOf: core.upstreamKnowledgeOf(id, r),
    downstreamKnowledgeOf: core.downstreamKnowledgeOf(id, r),
    traceLineage: core.traceLineage(id, { direction: "both", depth: 2 }, r),
  };
}

describe("固定値: 来歴（索引だけ・古い索引）", () => {
  it.each(corpus.migrated.map((c) => [c.id] as const))("%s", async (id) => {
    await expectGolden("lineage-index", id, {
      indexOnly: capture(() => all(id, indexOnly)),
      oldIndex: capture(() => all(id, oldIndex)),
    });
  });
});

registerGoldenFileCheck(["lineage-index"]);
