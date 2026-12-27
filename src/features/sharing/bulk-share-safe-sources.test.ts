// @vitest-environment jsdom
// フォルダの共有で、単発の共有なら聞くことを安全な側へ倒しているか（safeSources）
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import { bulkShare, type BulkShareDeps } from "./bulk-share";
import { __setSharedLibraryLoaderForTest, refreshSharedLibrary } from "./shared-library-store";
import type { GraphiumDocument } from "../../lib/document-types";
import type { AuthorIdentity } from "../document-provenance/types";

const author: AuthorIdentity = { name: "Ada", email: "a@b.co" };

class FakeFs {
  entries = new Map<string, string>();
  /** key = hash → base64（素材の blob） */
  blobs = new Map<string, string>();
  /** key = fileId → base64（read_media_file の戻り値） */
  mediaFiles = new Map<string, string>();
  install() {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string, args: any) => {
      switch (cmd) {
        case "shared_write":
          this.entries.set(`${args.entryType}/${args.id}`, args.content);
          return null;
        case "shared_read": {
          const v = this.entries.get(`${args.entryType}/${args.id}`);
          if (!v) throw new Error("not found");
          return v;
        }
        case "read_media_file": {
          const v = this.mediaFiles.get(args.fileId);
          if (!v) throw new Error(`media not found: ${args.fileId}`);
          return v;
        }
        case "shared_blob_write":
          this.blobs.set(args.hash, args.contentBase64);
          return null;
        case "shared_blob_exists":
          return this.blobs.has(args.hash);
        default:
          throw new Error(`unmocked: ${cmd}`);
      }
    });
  }
}

let fs: FakeFs;
beforeEach(() => {
  fs = new FakeFs();
  fs.install();
});

function makeNote(title: string): GraphiumDocument {
  return {
    version: 5,
    title,
    pages: [
      {
        id: "p1",
        title,
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "hi" }] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-05-04T00:00:00Z",
    modifiedAt: "2026-05-04T00:00:00Z",
  } as GraphiumDocument;
}

function makeDeps(overrides: Partial<BulkShareDeps>) {
  const savedNotes = new Map<string, GraphiumDocument>();
  const deps: BulkShareDeps = {
    root: "/shared",
    author,
    // safeSources は、渡された選びによらず外す（"keep" を渡しても外れることを、下の試験が確かめる）
    unsharedSources: "keep",
    loadNote: async () => null,
    saveNote: async (id, doc) => {
      savedNotes.set(id, doc);
    },
    loadKnowledge: async () => null,
    saveKnowledge: async () => true,
    ...overrides,
  };
  return { deps, savedNotes };
}

describe("bulkShare safeSources（フォルダの共有）", () => {
  const linking = (title: string, targetNoteId: string) => {
    const d = makeNote(title);
    // @ でつないだノートは、本文の青い文字とリンクの記録の両方を持つ（文字を消した相手の記録は共有しない）
    d.pages[0].blocks = [
      { id: "b1", type: "paragraph", content: [{ type: "text", text: "@相手のノート", styles: { textColor: "blue" } }] },
    ] as never;
    d.pages[0].knowledgeLinks = [
      { id: `l-${title}`, sourceBlockId: "b1", targetBlockId: "", targetNoteId, type: "reference", layer: "knowledge", createdBy: "human" },
    ] as never;
    return d;
  };
  const bodyOf = (doc: GraphiumDocument | undefined) => {
    const raw = fs.entries.get(`notes/${doc?.sharedRef?.id}`);
    return raw ? new TextDecoder().decode(Uint8Array.from(atob(JSON.parse(raw).body_base64), (c) => c.charCodeAt(0))) : "";
  };

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("graphium-shared-folders", JSON.stringify([{ id: "a", name: "", root: "/shared" }]));
  });
  afterEach(() => localStorage.clear());

  it("共有先に無いノートへのつながりは外し、手元のノートには残す", async () => {
    const docs: Record<string, GraphiumDocument> = { a: linking("A", "secret-note"), "secret-note": makeNote("Secret") };
    const { deps, savedNotes } = makeDeps({ loadNote: async (id) => docs[id] ?? null, safeSources: true });
    await bulkShare([{ id: "a", kind: "note" }], deps);
    expect(bodyOf(savedNotes.get("a"))).not.toBe("");
    expect(bodyOf(savedNotes.get("a"))).not.toContain("secret-note");
    expect(JSON.stringify(savedNotes.get("a"))).toContain("secret-note");
  });

  it("一緒に共有するノートどうしのつながりは残す", async () => {
    const docs: Record<string, GraphiumDocument> = { a: linking("A", "note-b"), "note-b": makeNote("B") };
    const { deps, savedNotes } = makeDeps({ loadNote: async (id) => docs[id] ?? null, safeSources: true });
    await bulkShare([{ id: "a", kind: "note" }, { id: "note-b", kind: "note" }], deps);
    expect(bodyOf(savedNotes.get("a"))).toContain("note-b");
  });

  const targets = (...ids: string[]) => ids.map((id) => ({ id, kind: "note" as const }));

  it("一緒に共有するはずの相手が失敗したら、その題とつながりは出さない", async () => {
    const b = makeNote("B");
    b.sharedRef = { id: "gone", type: "note", sharedAt: "x", hash: "h" };
    const docs: Record<string, GraphiumDocument> = { a: linking("A", "note-b"), "note-b": b };
    const { deps, savedNotes } = makeDeps({ loadNote: async (id) => docs[id] ?? null, safeSources: true });
    const summary = await bulkShare(targets("a", "note-b"), deps);
    expect([summary.shared, summary.failed]).toEqual([1, 1]);
    expect(bodyOf(savedNotes.get("a"))).not.toBe("");
    expect(bodyOf(savedNotes.get("a"))).not.toContain("note-b");
  });

  it("互いに参照していても、両方共有できたら両方のつながりが残り、件数は 2 件のまま", async () => {
    const docs: Record<string, GraphiumDocument> = { "note-a": linking("A", "note-b"), "note-b": linking("B", "note-a") };
    const { deps, savedNotes } = makeDeps({ loadNote: async (id) => docs[id] ?? null, safeSources: true });
    const saveNote = deps.saveNote;
    deps.saveNote = async (id, doc) => { docs[id] = doc; await saveNote(id, doc); };
    const summary = await bulkShare(targets("note-a", "note-b"), deps);
    expect([summary.shared, summary.updated, summary.results.length]).toEqual([2, 0, 2]);
    expect(bodyOf(savedNotes.get("note-a"))).toContain("note-b");
    expect(bodyOf(savedNotes.get("note-b"))).toContain("note-a");
    expect(fs.entries.size).toBe(2);
  });

  it("途中でキャンセルしたら、共有していない相手の題は残らない", async () => {
    const docs: Record<string, GraphiumDocument> = { "note-a": linking("A", "note-b"), "note-b": linking("B", "note-a") };
    const { deps, savedNotes } = makeDeps({ loadNote: async (id) => docs[id] ?? null, safeSources: true });
    deps.isCancelled = () => savedNotes.size > 0;
    const summary = await bulkShare(targets("note-a", "note-b"), deps);
    expect(summary.cancelled).toBe(true);
    expect(savedNotes.size).toBe(1);
    const [id, doc] = [...savedNotes][0];
    expect(bodyOf(doc)).not.toBe("");
    expect(bodyOf(doc)).not.toContain(id === "note-a" ? "note-b" : "note-a");
  });

  it("共有をやめたノートは、まとめて共有で元に戻さない", async () => {
    const d = makeNote("Withdrawn");
    d.sharedRef = { id: "withdrawn", type: "note", sharedAt: "x", hash: "h" };
    const { deps, savedNotes } = makeDeps({ loadNote: async () => d, safeSources: true });
    const summary = await bulkShare(targets("a"), deps);
    expect(summary.failed).toBe(1);
    expect(savedNotes.size + fs.entries.size).toBe(0);
  });

  it("別の共有フォルダに写しがあるノートは、そこだけを更新し、選んだ共有先へは書かない", async () => {
    localStorage.setItem(
      "graphium-shared-folders",
      JSON.stringify([{ id: "a", name: "", root: "/shared" }, { id: "b", name: "部署A", root: "/dept" }]),
    );
    const sharedId = "0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee";
    __setSharedLibraryLoaderForTest((async (root: string) => ({
      entries: {
        note: root === "/dept" ? [{ id: sharedId, type: "note" }] : [],
        knowledge: [], reference: [], "data-manifest": [], template: [], report: [], comment: [], proposal: [],
      },
      errors: {},
    })) as never, { roots: ["/shared", "/dept"] });
    await refreshSharedLibrary();
    const a = linking("A", "note-b");
    a.sharedRef = { id: sharedId, type: "note", sharedAt: "x", hash: "h" };
    const docs: Record<string, GraphiumDocument> = { "note-a": a, "note-b": linking("B", "note-a") };
    const { deps } = makeDeps({ loadNote: async (id) => docs[id] ?? null, safeSources: true });
    deps.saveNote = async (id, doc) => { docs[id] = doc; };
    const summary = await bulkShare(targets("note-a", "note-b"), deps);
    __setSharedLibraryLoaderForTest(null);
    expect(summary.failed).toBe(0);
    const writes = invokeMock.mock.calls
      .filter(([cmd]) => cmd === "shared_write")
      .map(([, args]) => [args.root, args.id === sharedId ? "a" : "b"].join(" "));
    expect(new Set(writes)).toEqual(new Set(["/dept a", "/shared b"]));
    expect(bodyOf(docs["note-a"])).not.toContain("note-b");
    expect(bodyOf(docs["note-b"])).not.toContain("note-a");
  });

  it("計画ノートを先に共有し、行のノートへのつながりはあとから入れ直す", async () => {
    const docs: Record<string, GraphiumDocument> = { plan: linking("Plan", "note-row"), "note-row": makeNote("Row") };
    const saved: string[] = [];
    const { deps } = makeDeps({ loadNote: async (id) => docs[id] ?? null, safeSources: true });
    deps.noteIndex = { notes: [{ noteId: "plan", title: "Plan", kind: "plan", modifiedAt: "x", outgoingLinks: [{ targetNoteId: "note-row" }] }] } as never;
    deps.saveNote = async (id, doc) => { docs[id] = doc; saved.push(id); };
    await bulkShare(targets("note-row", "plan"), deps);
    expect(saved).toEqual(["plan", "note-row", "plan"]);
    expect(bodyOf(docs.plan)).toContain("note-row");
  });

  it("別の共有フォルダのものを引用しているノートは、共有せずに理由を返す", async () => {
    localStorage.setItem(
      "graphium-shared-folders",
      JSON.stringify([{ id: "a", name: "", root: "/shared" }, { id: "b", name: "部署A", root: "/dept" }]),
    );
    const id = "0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee";
    __setSharedLibraryLoaderForTest((async (root: string) => ({
      entries: {
        note: root === "/dept" ? [{ id, type: "note" }] : [],
        knowledge: [], reference: [], "data-manifest": [], template: [], report: [], comment: [], proposal: [],
      },
      errors: {},
    })) as never,
      { roots: ["/shared", "/dept"] });
    await refreshSharedLibrary();
    const citing = makeNote("A");
    citing.pages[0].blocks = [{ id: "c", type: "sharedCitation", props: { sharedId: id } }] as never;
    const { deps, savedNotes } = makeDeps({ loadNote: async () => citing, safeSources: true });
    const summary = await bulkShare([{ id: "a", kind: "note" }], deps);
    __setSharedLibraryLoaderForTest(null);
    expect(summary.failed).toBe(1);
    expect(summary.results[0].error).toContain("部署A");
    expect(savedNotes.size).toBe(0);
  });
});
