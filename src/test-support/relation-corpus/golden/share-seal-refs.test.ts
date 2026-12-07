// 固定値: 11 共有・封印・版の参照
//   sharing/unshared-sources.ts の collectReferencedSourceIds・version-seal/manifest.ts の collectSealMediaRefs と
//   collectBlockMediaNames・version-snapshots/snapshot-refs.ts の findSnapshotsReferencingAsset
//
// 本番の呼び出し元:
//   - collectReferencedSourceIds: decideHiddenSources（note-app.tsx:4965 → unshared-sources.ts:158）。
//     共有する文書（移行済み）と selfIds（この文書自身の id）を渡す
//   - collectSealMediaRefs: seal-store.ts:116。loadSnapshot が返した版の全文（保存した時点の文書）と、
//     プロバイダの extractFileId を渡す。デスクトップ版は ServerFilesystemProvider（media-server://）
//   - findSnapshotsReferencingAsset: use-file-manager.ts:3118。索引の全ノートの版を走査し、素材（fileId・種類・url）を渡す
// 版（スナップショット）は、現在の文書を takeSnapshot でそのまま残したものとする。

import { describe, it } from "vitest";
import { collectReferencedSourceIds } from "../../../features/sharing/unshared-sources";
import { collectBlockMediaNames, collectSealMediaRefs } from "../../../features/version-seal/manifest";
import { takeSnapshot } from "../../../features/version-snapshots/snapshot-store";
import { findSnapshotsReferencingAsset } from "../../../features/version-snapshots/snapshot-refs";
import { LocalFilesystemProvider } from "../../../lib/storage/providers/filesystem";
import { ServerFilesystemProvider } from "../../../lib/storage/providers/server-fs";
import type { StorageProvider } from "../../../lib/storage/types";
import { buildCorpus } from "../corpus";
import { byRoute, capture, captureAsync, expectGolden, useFixedClock, registerGoldenFileCheck } from "./golden-helpers";

useFixedClock();
const corpus = buildCorpus();
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const serverFs = new ServerFilesystemProvider();
const localFs = new LocalFilesystemProvider();

const toObj = (m: Map<string, Set<string>>) => Object.fromEntries([...m].map(([k, v]) => [k, [...v]]));

describe("固定値: 共有・封印の参照（文書ごと）", () => {
  it.each(corpus.migrated.map((c) => [c.id] as const))("%s", async (id) => {
    const app = corpus.migrated.find((x) => x.id === id)!;
    const raw = corpus.raw.find((x) => x.id === id)!;
    await expectGolden("share-seal-refs", id, {
      // 共有する前に決める「共有先に無い資料」の候補。文書は読み込み済み（移行済み）
      referencedSourceIds: byRoute(
        capture(() => collectReferencedSourceIds(clone(app.doc), [id])),
        capture(() => collectReferencedSourceIds(clone(raw.doc), [id])),
      ),
      // 封印する版の素材の参照（デスクトップ版の ServerFilesystemProvider。ほかのプロバイダも）
      sealMediaRefs: {
        serverFs: capture(() => toObj(collectSealMediaRefs(clone(app.doc), (u) => serverFs.extractFileId(u)))),
        filesystem: capture(() => toObj(collectSealMediaRefs(clone(app.doc), (u) => localFs.extractFileId(u)))),
      },
      blockMediaNames: capture(() => Object.fromEntries(collectBlockMediaNames(clone(app.doc), (u) => serverFs.extractFileId(u)))),
    });
  });
});

/** readAppData / writeAppData だけを in-memory で持つプロバイダ（snapshot-refs.test.ts と同じ） */
function memoryProvider(): StorageProvider {
  const store = new Map<string, unknown>();
  return {
    readAppData: async (k: string) => (store.has(k) ? store.get(k) : null),
    writeAppData: async (k: string, v: unknown) => {
      store.set(k, v);
    },
  } as unknown as StorageProvider;
}

describe("固定値: 版を参照している素材（snapshot-refs）", () => {
  it("素材ごとに、参照している版（ノート・版の番号）", async () => {
    const provider = memoryProvider();
    for (const c of corpus.migrated) await takeSnapshot(provider, c.id, clone(c.doc));
    const noteIds = corpus.noteIndex.notes.map((n) => n.noteId);
    const out: Record<string, unknown> = {};
    for (const m of corpus.mediaIndex.media) {
      const refs = await captureAsync(() =>
        findSnapshotsReferencingAsset(provider, noteIds, { fileId: m.fileId, type: m.type, url: m.url }),
      );
      // 版の id は乱数なので載せない（ノートと版の番号で足りる）
      out[m.fileId] = Array.isArray(refs) ? refs.map((r) => ({ noteId: r.noteId, version: r.version })) : refs;
    }
    await expectGolden("share-seal-refs", "_snapshot-refs", out);
  });
});

registerGoldenFileCheck(["share-seal-refs"]);
