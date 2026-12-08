// フォルダへ書き出す流れ（folder-output.ts）のテスト。invoke は偽物に差し替える

import { describe, expect, it } from "vitest";
import type { BulkProvEntries } from "../prov-export/bulk-export";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { batchTextFiles, runFolderExport, WRITE_BATCH_CHARS, WRITE_BATCH_FILES, type FolderInvoke } from "./folder-output";

function entries(files: Map<string, string>, extra: Partial<BulkProvEntries> = {}): BulkProvEntries {
  return {
    files,
    binaries: new Map(),
    materials: 0,
    placedBytes: 0,
    skippedMaterials: 0,
    exported: 1,
    failed: 0,
    plans: 0,
    knowledge: 0,
    ...extra,
  };
}

function fakeInvoke(opts: { begin?: unknown; writeResult?: (n: number) => number; failWrite?: boolean } = {}) {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke: FolderInvoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "export_folder_begin") {
      return (opts.begin === undefined ? { token: "tk", folderName: "Graphium-export-x" } : opts.begin) as T;
    }
    if (command === "export_folder_write_texts") {
      if (opts.failWrite) throw new Error("write failed");
      const n = (args!.files as unknown[]).length;
      return (opts.writeResult ? opts.writeResult(n) : n) as T;
    }
    if (command === "export_folder_copy_media") return { file: `materials/${args!.base}.png`, bytes: 7 } as T;
    return null as T;
  };
  return { invoke, calls };
}

describe("batchTextFiles", () => {
  it("50 件ごとに分け、index.jsonld は最後に置く", () => {
    const m = new Map<string, string>([["index.jsonld", "{}"]]);
    for (let i = 0; i < 120; i++) m.set(`notes/${i}.md`, "x");
    const batches = batchTextFiles(m);
    expect(batches.map((b) => b.length)).toEqual([WRITE_BATCH_FILES, WRITE_BATCH_FILES, 21]);
    const flat = batches.flat();
    expect(flat).toHaveLength(121);
    expect(flat[flat.length - 1].path).toBe("index.jsonld");
  });

  it("文字数の合計が上限を超えないように分け、1 件で超えるものは単独の束にする", () => {
    const half = "a".repeat(WRITE_BATCH_CHARS / 2 - 20);
    const m = new Map<string, string>([
      ["notes/1.md", half],
      ["notes/2.md", half],
      ["notes/3.md", half],
      ["notes/huge.md", "b".repeat(WRITE_BATCH_CHARS + 1)],
    ]);
    const batches = batchTextFiles(m);
    for (const b of batches) {
      if (b.length > 1) expect(b.reduce((s, f) => s + f.path.length + f.content.length, 0)).toBeLessThanOrEqual(WRITE_BATCH_CHARS);
    }
    expect(batches.flat().map((f) => f.path)).toEqual(["notes/1.md", "notes/2.md", "notes/3.md", "notes/huge.md"]);
    expect(batches.find((b) => b.some((f) => f.path === "notes/huge.md"))).toHaveLength(1);
  });
});

describe("runFolderExport", () => {
  it("begin が null なら何も書かず、build も呼ばず、end も呼ばない", async () => {
    const { invoke, calls } = fakeInvoke({ begin: null });
    let built = false;
    const run = await runFolderExport({
      invoke,
      fileIdOf: (e) => e.fileId,
      build: async () => {
        built = true;
        return entries(new Map());
      },
    });
    expect(run).toEqual({ cancelled: true });
    expect(built).toBe(false);
    expect(calls.map((c) => c.command)).toEqual(["export_folder_begin"]);
  });

  it("束ねて書き、index.jsonld が最後で、end を呼ぶ。place は copy_media に token と fileId を渡す", async () => {
    const files = new Map<string, string>([["index.jsonld", "{}"]]);
    for (let i = 0; i < 60; i++) files.set(`notes/${i}.md`, "x");
    const { invoke, calls } = fakeInvoke();
    const progress: string[] = [];
    let placed: unknown;
    const run = await runFolderExport({
      invoke,
      fileIdOf: (e) => `id-${e.fileId}`,
      onProgress: (p) => progress.push(`${p.phase}:${p.done}/${p.total}`),
      build: async (place) => {
        placed = await place({ fileId: "m1" } as MediaIndexEntry, "m1");
        return entries(files);
      },
    });
    expect(placed).toEqual({ file: "materials/m1.png", bytes: 7 });
    expect(calls[1]).toEqual({ command: "export_folder_copy_media", args: { token: "tk", fileId: "id-m1", base: "m1" } });
    const writes = calls.filter((c) => c.command === "export_folder_write_texts");
    expect(writes.map((w) => (w.args!.files as unknown[]).length)).toEqual([50, 11]);
    const last = writes[1].args!.files as { path: string }[];
    expect(last[last.length - 1].path).toBe("index.jsonld");
    expect(calls[calls.length - 1]).toEqual({ command: "export_folder_end", args: { token: "tk" } });
    expect(progress[progress.length - 1]).toBe("writing:61/61");
    expect(run).toMatchObject({ cancelled: false, folderName: "Graphium-export-x", writeFailed: 0 });
  });

  it("書けた件数がファイル数より少なければ、差を writeFailed にする", async () => {
    const files = new Map<string, string>([["index.jsonld", "{}"], ["notes/a.md", "x"], ["notes/b.md", "y"]]);
    const { invoke } = fakeInvoke({ writeResult: (n) => n - 1 });
    const run = await runFolderExport({ invoke, fileIdOf: (e) => e.fileId, build: async () => entries(files) });
    expect(run).toMatchObject({ cancelled: false, writeFailed: 1 });
  });

  it("書き込みが失敗しても end は必ず呼ぶ", async () => {
    const { invoke, calls } = fakeInvoke({ failWrite: true });
    await expect(
      runFolderExport({ invoke, fileIdOf: (e) => e.fileId, build: async () => entries(new Map([["index.jsonld", "{}"]])) }),
    ).rejects.toThrow("write failed");
    expect(calls[calls.length - 1].command).toBe("export_folder_end");
  });

  it("組み立てが失敗しても end は必ず呼ぶ", async () => {
    const { invoke, calls } = fakeInvoke();
    await expect(
      runFolderExport({
        invoke,
        fileIdOf: (e) => e.fileId,
        build: async () => {
          throw new Error("build failed");
        },
      }),
    ).rejects.toThrow("build failed");
    expect(calls.map((c) => c.command)).toEqual(["export_folder_begin", "export_folder_end"]);
  });

  it("ノートもナレッジも書き出せなかったときは、文字のファイルを書かない", async () => {
    const { invoke, calls } = fakeInvoke();
    await runFolderExport({
      invoke,
      fileIdOf: (e) => e.fileId,
      build: async () => entries(new Map([["index.jsonld", "{}"]]), { exported: 0 }),
    });
    expect(calls.some((c) => c.command === "export_folder_write_texts")).toBe(false);
  });
});
