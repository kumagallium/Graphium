// @vitest-environment jsdom
// 共有の記録（sharedRef）があるだけでは「共有先にある」と決めない。
// 共有をやめたノート・別の共有フォルダへ出していたノートは、手元に記録だけが残る。共有フォルダが
// 1 件のときにそれを「ある」とみなすと、そのノートの題や一節が、聞かれないまま共有先に出る。
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import { findSourcesToHide, reloadEntryRootsOnce } from "./share-source-choice";
import { __setSharedLibraryLoaderForTest, refreshSharedLibrary } from "./shared-library-store";
import type { GraphiumDocument } from "../../lib/document-types";

const ROOT = "/shared";
const emptyByType = {
  note: [],
  reference: [],
  "data-manifest": [],
  template: [],
  knowledge: [],
  report: [],
  comment: [],
  proposal: [],
};

function note(title: string, extra: Partial<GraphiumDocument> = {}): GraphiumDocument {
  return {
    version: 5,
    title,
    pages: [{ id: "p1", title, blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-05-04T00:00:00Z",
    modifiedAt: "2026-05-04T00:00:00Z",
    ...extra,
  } as GraphiumDocument;
}

function linking(title: string, targetNoteId: string): GraphiumDocument {
  const d = note(title);
  d.pages[0].knowledgeLinks = [
    { id: "l1", sourceBlockId: "b1", targetBlockId: "", targetNoteId, type: "reference", layer: "knowledge", createdBy: "human" },
  ] as never;
  return d;
}

/** 共有フォルダにあるノートの写しの id（読み直すたびに、そのときの中身を返す） */
let inFolder: string[] = [];
let loads = 0;

beforeEach(() => {
  inFolder = [];
  loads = 0;
  localStorage.clear();
  localStorage.setItem("graphium-shared-folders", JSON.stringify([{ id: "a", name: "", root: ROOT }]));
  __setSharedLibraryLoaderForTest(
    async () => {
      loads++;
      return { entries: { ...emptyByType, note: inFolder.map((id) => ({ id, type: "note" }) as never) }, errors: {} };
    },
    { roots: [ROOT] },
  );
});

afterEach(() => {
  __setSharedLibraryLoaderForTest(null, { root: null });
  localStorage.clear();
});

const sharedRef = (id: string) => ({ id, type: "note" as const, sharedAt: "x", hash: "h" });

describe("共有先に無い資料の判定（共有フォルダが 1 件）", () => {
  it("共有をやめたノート（記録だけが残り、写しが無い）は、共有先に無いものとして数える", async () => {
    const docs: Record<string, GraphiumDocument> = { b: note("B", { sharedRef: sharedRef("gone") }) };
    await refreshSharedLibrary();
    const hide = await findSourcesToHide(linking("A", "b"), ROOT, { selfIds: ["a"], loadDoc: async (id) => docs[id] ?? null });
    expect([...hide]).toEqual(["b"]);
  });

  it("共有した直後で控えが古いときは、読み直して「ある」と分かる", async () => {
    const docs: Record<string, GraphiumDocument> = { b: note("B", { sharedRef: sharedRef("just-shared") }) };
    await refreshSharedLibrary();
    // 控えを読んだあとで、写しが共有フォルダに入った
    inFolder = ["just-shared"];
    const before = loads;
    const hide = await findSourcesToHide(linking("A", "b"), ROOT, { selfIds: ["a"], loadDoc: async (id) => docs[id] ?? null });
    expect([...hide]).toEqual([]);
    expect(loads - before).toBe(1);
  });

  it("控えに写しがあれば読み直さない", async () => {
    const docs: Record<string, GraphiumDocument> = { b: note("B", { sharedRef: sharedRef("here") }) };
    inFolder = ["here"];
    await refreshSharedLibrary();
    const before = loads;
    const hide = await findSourcesToHide(linking("A", "b"), ROOT, { selfIds: ["a"], loadDoc: async (id) => docs[id] ?? null });
    expect([...hide]).toEqual([]);
    expect(loads - before).toBe(0);
  });

  it("共有の記録が無い資料だけなら読み直さない", async () => {
    const docs: Record<string, GraphiumDocument> = { b: note("B") };
    await refreshSharedLibrary();
    const before = loads;
    const hide = await findSourcesToHide(linking("A", "b"), ROOT, { selfIds: ["a"], loadDoc: async (id) => docs[id] ?? null });
    expect([...hide]).toEqual(["b"]);
    expect(loads - before).toBe(0);
  });

  it("まとめて確かめるときは、読み直しを 1 回の作業で 1 回にできる", async () => {
    const docs: Record<string, GraphiumDocument> = {
      b: note("B", { sharedRef: sharedRef("gone-1") }),
      c: note("C", { sharedRef: sharedRef("gone-2") }),
    };
    await refreshSharedLibrary();
    const before = loads;
    const reloadEntryRoots = reloadEntryRootsOnce();
    const opts = { selfIds: ["a"], loadDoc: async (id: string) => docs[id] ?? null, reloadEntryRoots };
    expect([...(await findSourcesToHide(linking("A", "b"), ROOT, opts))]).toEqual(["b"]);
    expect([...(await findSourcesToHide(linking("A2", "c"), ROOT, opts))]).toEqual(["c"]);
    expect(loads - before).toBe(1);
  });
});
