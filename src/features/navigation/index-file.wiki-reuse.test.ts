// Wiki の索引の組み直しで、変わっていないページを読み直さないことの試験。
// ノートを 1 件保存するたびに Wiki を全件読み直していて、数千ページの書庫で画面が止まった。

import { describe, it, expect } from "vitest";
import {
  INDEX_SCHEMA_VERSION,
  partitionWikiFilesForIndex,
  type GraphiumIndex,
  type NoteIndexEntry,
} from "./index-file";
import type { GraphiumFile } from "../../lib/document-types";

const T0 = "2026-12-28T05:00:00.000Z";

function file(id: string, modifiedTime = T0): GraphiumFile {
  return { id, name: `${id}.graphium.json`, modifiedTime, createdTime: T0 };
}

function wikiEntry(id: string, extra: Partial<NoteIndexEntry> = {}): NoteIndexEntry {
  return {
    noteId: id,
    title: id,
    modifiedAt: T0,
    fileModifiedAt: T0,
    createdAt: T0,
    source: "ai",
    ...extra,
  } as NoteIndexEntry;
}

function index(notes: NoteIndexEntry[], version = INDEX_SCHEMA_VERSION): GraphiumIndex {
  return { version, updatedAt: T0, notes };
}

describe("partitionWikiFilesForIndex", () => {
  it("変わっていないページは読み直さず、前の行を使う", () => {
    const files = [file("a"), file("b"), file("c")];
    const { reusable, toLoad } = partitionWikiFilesForIndex(files, index([wikiEntry("a"), wikiEntry("b"), wikiEntry("c")]));
    expect(toLoad).toEqual([]);
    expect([...reusable.keys()]).toEqual(["a", "b", "c"]);
  });

  it("ファイルが索引の行より新しいページだけ読み直す", () => {
    const files = [file("a"), file("b", "2026-12-28T05:10:00.000Z")];
    const { reusable, toLoad } = partitionWikiFilesForIndex(files, index([wikiEntry("a"), wikiEntry("b")]));
    expect(toLoad.map((f) => f.id)).toEqual(["b"]);
    expect([...reusable.keys()]).toEqual(["a"]);
  });

  it("1 秒以内の差は同じとみなす（ensureIndex と同じ幅）", () => {
    const files = [file("a", "2026-12-28T05:00:00.900Z"), file("b", "2026-12-28T05:00:01.100Z")];
    const { toLoad } = partitionWikiFilesForIndex(files, index([wikiEntry("a"), wikiEntry("b")]));
    expect(toLoad.map((f) => f.id)).toEqual(["b"]);
  });

  it("索引に無い新しいページは読む", () => {
    const { reusable, toLoad } = partitionWikiFilesForIndex([file("a"), file("new")], index([wikiEntry("a")]));
    expect(toLoad.map((f) => f.id)).toEqual(["new"]);
    expect(reusable.has("new")).toBe(false);
  });

  it("索引が無い・版が違うときは全件読む", () => {
    const files = [file("a"), file("b")];
    expect(partitionWikiFilesForIndex(files, null).toLoad).toHaveLength(2);
    expect(partitionWikiFilesForIndex(files, undefined).toLoad).toHaveLength(2);
    const old = partitionWikiFilesForIndex(files, index([wikiEntry("a"), wikiEntry("b")], INDEX_SCHEMA_VERSION - 1));
    expect(old.toLoad).toHaveLength(2);
    expect(old.reusable.size).toBe(0);
  });

  it("ファイルの更新時刻を持たない行・時刻が読めないものは読み直す", () => {
    const files = [file("a"), file("b", "not a date"), file("c")];
    const { toLoad } = partitionWikiFilesForIndex(
      files,
      index([wikiEntry("a", { fileModifiedAt: undefined }), wikiEntry("b"), wikiEntry("c", { fileModifiedAt: "broken" })]),
    );
    expect(toLoad.map((f) => f.id)).toEqual(["a", "b", "c"]);
  });

  it("通常ノートの行は Wiki の行として使わない", () => {
    const note = wikiEntry("a", { source: "human" } as Partial<NoteIndexEntry>);
    const { reusable, toLoad } = partitionWikiFilesForIndex([file("a")], index([note]));
    expect(reusable.size).toBe(0);
    expect(toLoad.map((f) => f.id)).toEqual(["a"]);
  });

  it("返す行は写しで、ゴミ箱・アーカイブのフラグは外してある", () => {
    const original = wikiEntry("a", { archivedAt: T0, deletedAt: T0 });
    const base = index([original]);
    const { reusable } = partitionWikiFilesForIndex([file("a")], base);
    const got = reusable.get("a")!;
    expect(got).not.toBe(original);
    expect(got.archivedAt).toBeUndefined();
    expect(got.deletedAt).toBeUndefined();
    expect(got.title).toBe("a");
    // 元の索引は書き換えない
    expect(original.archivedAt).toBe(T0);
    expect(original.deletedAt).toBe(T0);
  });
});
