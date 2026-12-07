// 固定値: 4 共有の閲覧側の投影（sharing/shared-projection.ts の projectSharedNote と buildReverseLinks）
//
// 本番の呼び出し元: shared-projection.ts の reconcile（共有の封筒の本文を JSON として読み、
// 移行を通さずに projectSharedNote へ渡す）。ここでは、共有する側が書いた文書（移行済み）を渡す。
// 引用（sharedCitation ブロック）・fork 元・雛形の共有 id の逆引き、見出し・手順・ラベル・手順の控えを持ち帰る。
// 共有 id は `shared-of-<ノート id>` とする（見本の中の引用・fork・雛形がこの id を指している）。
// buildReverseLinks は、全ノートの投影から「このエントリを引用・fork・雛形にしているもの」の逆引き表を作る。

import { describe, it } from "vitest";
import type { SharedEntry } from "../../../lib/storage/shared/types";
import {
  buildReverseLinks,
  projectSharedNote,
  SHARED_PROJECTION_VERSION,
  type SharedProjection,
  type SharedProjectionEntry,
} from "../../../features/sharing/shared-projection";
import { buildCorpus } from "../corpus";
import { byRoute, capture, expectGolden, registerGoldenFileCheck, useFixedClock } from "./golden-helpers";

useFixedClock();
const corpus = buildCorpus();
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function entryOf(id: string): SharedEntry {
  return {
    id: `shared-of-${id}`,
    hash: `hash-of-${id}`,
    updated_at: "2026-03-02T10:32:00.000Z",
    created_at: "2026-03-01T09:05:00.000Z",
    author: { name: "共有した人", email: "sharer@example.com" },
    extra: {},
  } as unknown as SharedEntry;
}

const notes = corpus.migrated.filter((c) => c.dir === "notes");

describe("固定値: 共有の投影", () => {
  it.each(notes.map((c) => [c.id] as const))("%s", async (id) => {
    const app = corpus.migrated.find((x) => x.id === id)!;
    const raw = corpus.raw.find((x) => x.id === id)!;
    await expectGolden(
      "shared-projection",
      id,
      byRoute(
        capture(() => projectSharedNote(entryOf(id), clone(app.doc))),
        capture(() => projectSharedNote(entryOf(id), clone(raw.doc))),
      ),
    );
  });

  it("逆引き表（引用・fork・雛形。自分自身への線は出ない）", async () => {
    const entries: Record<string, SharedProjectionEntry> = {};
    for (const c of notes) entries[`shared-of-${c.id}`] = projectSharedNote(entryOf(c.id), clone(c.doc));
    const projection: SharedProjection = {
      version: SHARED_PROJECTION_VERSION,
      logic: { index: 0, process: 0 },
      updatedAt: "2026-03-02T10:32:00.000Z",
      entries,
    };
    await expectGolden("shared-projection", "_reverse-links", Object.fromEntries(buildReverseLinks(projection)));
  });
});

registerGoldenFileCheck(["shared-projection"]);
