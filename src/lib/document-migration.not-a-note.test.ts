// ノートでない JSON（置き場に紛れた別のアプリのファイルなど）は修理しない。
// 修理すると pages が補われて空のノートに見え、一覧に出て、開いて保存したときに元のファイルを上書きする

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tryBuildIndexEntry } from "../features/navigation/index-file";
import { migrateToLatest } from "./document-migration";
import type { GraphiumDocument } from "./document-types";

const FILE = { id: "x", name: "x.json", modifiedTime: "2026-01-01T00:00:00Z", createdTime: "2026-01-01T00:00:00Z" };

/** 読み込み → 索引の 1 件づくりを通して、一覧に出るか（読み込みが断ったら出ない） */
function listed(raw: unknown): boolean {
  let doc: GraphiumDocument;
  try {
    doc = migrateToLatest(JSON.parse(JSON.stringify(raw)) as GraphiumDocument, "x");
  } catch {
    return false;
  }
  return tryBuildIndexEntry("x", doc, FILE) !== null;
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("migrateToLatest: ノートでない JSON", () => {
  const notNotes: Record<string, unknown> = {
    "別のアプリの JSON": { name: "pkg", version: "1.0.0", dependencies: {} },
    "pages が無い": { title: "t", createdAt: "", modifiedAt: "" },
    "pages が null": { pages: null },
    "pages が文字列": { pages: "abc" },
    "pages が数": { pages: 5 },
    "pages がオブジェクト": { pages: { 0: { blocks: [] } } },
    "pages の要素が文字列だけ": { pages: ["x"] },
    "pages の要素が null だけ": { pages: [null, null] },
    "配列": [1, 2],
  };

  it.each(Object.entries(notNotes))("%s は一覧に出ない", (_name, raw) => {
    expect(listed(raw)).toBe(false);
  });

  it("pages を補って空のノートに作り変えない", () => {
    for (const raw of [{ name: "pkg", version: "1.0.0" }, { pages: null }, { title: "t" }]) {
      const out = migrateToLatest(JSON.parse(JSON.stringify(raw)) as GraphiumDocument, "x") as unknown as { pages?: unknown };
      expect(Array.isArray(out.pages)).toBe(false);
    }
  });

  it("ノートの形のものは、これまでどおり直して一覧に出す", () => {
    expect(listed({ pages: [] })).toBe(true);
    expect(listed({ title: "t", pages: [{ id: "p", blocks: [] }] })).toBe(true);
    // ページ・ブロックの並びに紛れた、オブジェクトでない要素は落とす
    const doc = migrateToLatest(
      { title: "t", pages: [null, "x", { id: "p", blocks: [null, { id: "b", type: "paragraph", content: [] }, 5] }] } as unknown as GraphiumDocument,
      "x",
    );
    expect(doc.pages).toHaveLength(1);
    expect(doc.pages[0].blocks).toHaveLength(1);
    expect(tryBuildIndexEntry("x", doc, FILE)?.title).toBe("t");
  });
});
