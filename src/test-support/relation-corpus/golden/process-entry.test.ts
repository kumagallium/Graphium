// 固定値: 10 手順の控え（network-graph/process-index.ts の buildProcessEntry）
//
// 本番の呼び出し元:
//   - app: use-file-manager.ts:1350（保存のたび）・process-index.ts:703（ensureProcessIndex）。
//     ストレージが移行を通した文書と、ファイル（modifiedTime）を渡す。ナレッジのページは呼ばない
//   - 共有の閲覧: sharing/shared-projection.ts:134。共有の封筒から読んだ文書をそのまま渡す（移行は通らない）
// 全ページを連結して投影する。手順が 1 つも無いノートは null

import { describe, it } from "vitest";
import { buildProcessEntry } from "../../../features/network-graph/process-index";
import { buildCorpus, fileOf } from "../corpus";
import { byRoute, capture, expectGolden, useFixedClock, registerGoldenFileCheck } from "./golden-helpers";

useFixedClock();
const corpus = buildCorpus();
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe("固定値: 手順の控え", () => {
  it.each(corpus.migrated.map((c) => [c.id] as const))("%s", async (id) => {
    const app = corpus.migrated.find((x) => x.id === id)!;
    const raw = corpus.raw.find((x) => x.id === id)!;
    await expectGolden(
      "process-entry",
      id,
      byRoute(
        capture(() => buildProcessEntry(id, clone(app.doc), fileOf(id, app.doc))),
        capture(() => buildProcessEntry(id, clone(raw.doc), { modifiedTime: "2026-03-02T10:31:00.000Z" })),
      ),
    );
  });
});

describe("固定値: 手順の控えのフォーク元（既存の控えから引き継ぐ）", () => {
  it("prior の forkedFrom を持ち越す", async () => {
    const c = corpus.migrated.find((x) => x.id === "step-knead")!;
    const prior = buildProcessEntry("step-knead", clone(c.doc), fileOf(c.id, c.doc))!;
    const withFork = { ...prior, forkedFrom: { noteId: "note-a", title: "ノートA", forkedAt: "2026-03-01T09:30:00.000Z" } };
    await expectGolden("process-entry", "_forked-from", buildProcessEntry("step-knead", clone(c.doc), fileOf(c.id, c.doc), withFork));
  });
});

registerGoldenFileCheck(["process-entry"]);
