// @vitest-environment jsdom
// 回帰テスト: 「共有先に無い資料の扱い」を必ず通すこと、相手が共有先に入ったらつながりが戻ること、
// 更新で本文から外した画像が置き場に残らないこと。

import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
const chooseMock = vi.hoisted(() => vi.fn());
vi.mock("../../ui/confirm-dialog", () => ({ chooseAction: chooseMock, confirmAction: async () => true }));

import { shareNote, shareGraphiumDocument, type ShareNoteOptions } from "./share-note";
import { shareProposal } from "./share-proposal";
import { bulkShare, type BulkShareDeps } from "./bulk-share";
import { askSourcesToHide } from "./share-source-choice";
import { loadAllSharedEntries } from "./shared-library-loader";
import { __setSharedLibraryLoaderForTest } from "./shared-library-store";
import { unshareEntry } from "./unshare-entry";
import { createSharedFolder, setSharedFolders } from "../../lib/storage/shared/config";
import type { GraphiumDocument } from "../../lib/document-types";

const ROOT = "/tmp/shared-d3c";
const BLOB = "/tmp/blobs-d3c";
const author = { name: "Ada", email: "a@b.co" };
const media = {
  extractFileId: (url: string) => url.match(/^file-media:\/\/(.+)$/)?.[1] ?? null,
  fetchBytes: async (id: string) => new TextEncoder().encode(`bytes-${id}`),
};

const entries = new Map<string, string>();
const blobs = new Set<string>();
const versions: Record<string, Record<string, string>> = {};
let failBlobDelete = false;

beforeEach(() => {
  localStorage.clear();
  entries.clear();
  blobs.clear();
  for (const k of Object.keys(versions)) delete versions[k];
  failBlobDelete = false;
  chooseMock.mockReset();
  setSharedFolders([{ ...createSharedFolder(ROOT), blobRoot: BLOB }]);
  // 共有先に何があるかは、共有フォルダの一覧から決まる
  __setSharedLibraryLoaderForTest(loadAllSharedEntries, { roots: [ROOT] });
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: any) => {
    switch (cmd) {
      case "shared_write":
        entries.set(`${args.entryType}/${args.id}`, args.content);
        return null;
      case "shared_read": {
        const v = entries.get(`${args.entryType}/${args.id}`);
        if (!v) throw new Error("not found");
        return v;
      }
      case "shared_list":
        return [...entries].filter(([k]) => k.startsWith(`${args.entryType}/`)).map(([, v]) => v);
      case "shared_delete":
        entries.set(`${args.entryType}/${args.id}`, args.tombstoneContent);
        return null;
      case "shared_versions_list":
        return Object.keys(versions[args.id] ?? {});
      case "shared_version_read":
        return versions[args.id][args.name];
      case "shared_blob_write":
        blobs.add(args.hash);
        return null;
      case "shared_blob_exists":
        return blobs.has(args.hash);
      case "shared_blob_delete":
        if (failBlobDelete) throw new Error("busy");
        blobs.delete(args.hash);
        return null;
      case "shared_readable_sync":
        return null;
      default:
        throw new Error(`unmocked: ${cmd}`);
    }
  });
});

afterEach(() => {
  __setSharedLibraryLoaderForTest(null);
});

function note(title: string, blocks: unknown[] = [], extra: Partial<GraphiumDocument> = {}): GraphiumDocument {
  return {
    version: 6,
    title,
    pages: [{ id: "p1", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-05-04T00:00:00Z",
    modifiedAt: "2026-05-04T00:00:00Z",
    ...extra,
  } as unknown as GraphiumDocument;
}

/** 共有していないノート secret への @ を持つノート */
const linking = () =>
  note(
    "Public",
    [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "@Secret title", styles: { textColor: "blue" } }] }],
    { noteLinks: [{ targetNoteId: "secret", sourceBlockId: "b1", type: "reference" }] } as never,
  );

const sharedBody = (folder: string, id: string) =>
  atob(JSON.parse(entries.get(`${folder}/${id}`)!).body_base64);
const sharedExtra = (folder: string, id: string) => JSON.parse(entries.get(`${folder}/${id}`)!).entry.extra;

function deps(docs: Map<string, GraphiumDocument>, choice: "strip" | "keep" = "strip"): BulkShareDeps {
  return {
    root: ROOT,
    author,
    unsharedSources: choice,
    loadNote: async (id) => docs.get(id) ?? null,
    saveNote: async (id, doc) => void docs.set(id, doc),
    loadKnowledge: async () => null,
    saveKnowledge: async () => true,
  };
}

describe("共有先に無い資料の扱いは必ず渡す", () => {
  it("渡さない呼び出しは型で書けず、実行しても何も書かない", async () => {
    // @ts-expect-error hideSourceIds が無い呼び出しは書けない
    const r = await shareNote(linking(), { root: ROOT, author });
    // @ts-expect-error 共有の本体も同じ
    const r2 = await shareGraphiumDocument(linking(), "note", {}, { root: ROOT, author });
    expect(r.ok || r2.ok).toBe(false);
    expect(entries.size).toBe(0);
  });

  it("まとめて共有は既定で外し、相手が同じ共有先に入ったら、次の共有でつながりが戻る", async () => {
    const docs = new Map([["n1", linking()], ["secret", note("Secret title")]]);
    await bulkShare([{ id: "n1", kind: "note" }], deps(docs));
    const ref = docs.get("n1")!.sharedRef!;
    expect(sharedBody("notes", ref.id)).not.toContain("Secret title");
    // 手元の文書は変えない
    expect(JSON.stringify(docs.get("n1")!.pages)).toContain("Secret title");

    // 相手が共有先に無いあいだは、共有し直しても外れたまま
    await bulkShare([{ id: "n1", kind: "note" }], deps(docs));
    expect(sharedBody("notes", ref.id)).not.toContain("Secret title");

    await bulkShare([{ id: "secret", kind: "note" }], deps(docs));
    await bulkShare([{ id: "n1", kind: "note" }], deps(docs));
    expect(docs.get("n1")!.sharedRef!.id).toBe(ref.id);
    expect(sharedBody("notes", ref.id)).toContain("Secret title");
  });

  it("同じ回に出すノート同士のつながりは残る。keep を選べばそのまま載る", async () => {
    const together = new Map([["n1", linking()], ["secret", note("Secret title")]]);
    await bulkShare([{ id: "n1", kind: "note" }, { id: "secret", kind: "note" }], deps(together));
    expect(sharedBody("notes", together.get("n1")!.sharedRef!.id)).toContain("Secret title");

    const kept = new Map([["n2", linking()]]);
    await bulkShare([{ id: "n2", kind: "note" }], deps(kept, "keep"));
    expect(sharedBody("notes", kept.get("n2")!.sharedRef!.id)).toContain("Secret title");
  });

  const both = [{ id: "n1", kind: "note" as const }, { id: "secret", kind: "note" as const }];

  it("相手を共有する前に中止したら、相手の題は載らない", async () => {
    const docs = new Map([["n1", linking()], ["secret", note("Secret title")]]);
    let calls = 0;
    const s = await bulkShare(both, { ...deps(docs), isCancelled: () => calls++ > 0 });
    expect(s.cancelled).toBe(true);
    expect(docs.get("secret")!.sharedRef).toBeUndefined();
    expect(sharedBody("notes", docs.get("n1")!.sharedRef!.id)).not.toContain("Secret title");
  });

  it("相手の共有が失敗したら、相手の題は載らない", async () => {
    // 相手（本文が "Secret title" の題を持つノート）の書き込みだけを失敗させる
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args: any) => {
      if (cmd === "shared_write" && JSON.parse(args.content).entry.extra.title === "Secret title") {
        throw new Error("disk full");
      }
      return base(cmd, args);
    });
    const docs = new Map([["n1", linking()], ["secret", note("Secret title")]]);
    const s = await bulkShare(both, deps(docs));
    expect(s.failed).toBe(1);
    expect(sharedBody("notes", docs.get("n1")!.sharedRef!.id)).not.toContain("Secret title");
  });

  it("相手をあとから共有できたら、つながりを戻す", async () => {
    const back = note("Secret title", [], {
      noteLinks: [{ targetNoteId: "n1", sourceBlockId: "b", type: "reference" }],
    } as never);
    const docs = new Map([["n1", linking()], ["secret", back]]);
    const s = await bulkShare(both, deps(docs));
    expect(s.shared).toBe(2);
    expect(sharedBody("notes", docs.get("n1")!.sharedRef!.id)).toContain("Secret title");
  });

  it("1 件の共有の確認は、共有先に無い資料だけを数える。開けない資料も数える", async () => {
    const opts = { selfIds: ["n1"], isKnowledge: false, t: (k: string) => k };
    const missing = await askSourcesToHide(linking(), ROOT, {
      ...opts,
      ask: () => "confirm",
      loadDoc: async () => null,
    });
    expect([...missing!]).toEqual(["secret"]);

    // 相手が同じ共有先にあるなら聞かない
    const docs = new Map([["secret", note("Secret title")]]);
    await bulkShare([{ id: "secret", kind: "note" }], deps(docs));
    let asked = 0;
    const present = await askSourcesToHide(linking(), ROOT, {
      ...opts,
      ask: () => (asked++, "confirm"),
      loadDoc: async (id) => docs.get(id) ?? null,
    });
    expect(asked).toBe(0);
    expect([...present!]).toEqual([]);
  });

  describe("確認に並べる題", () => {
    const itemsFor = async (doc: GraphiumDocument, opts: Partial<Parameters<typeof askSourcesToHide>[2]> = {}) => {
      let items: string[] = [];
      const hidden = await askSourcesToHide(doc, ROOT, {
        selfIds: ["n1"],
        isKnowledge: false,
        t: (k, v) => `${k}:${v?.count ?? ""}`,
        loadDoc: async () => null,
        ask: (q) => ((items = q.items), "confirm"),
        ...opts,
      });
      return { items, hidden: [...hidden!] };
    };
    const blue = (id: string, ...titles: string[]) => ({
      id,
      type: "paragraph",
      content: titles.map((title) => ({ type: "text", text: `@${title}`, styles: { textColor: "blue" } })),
    });
    const line = (targetNoteId: string, sourceBlockId: string) => ({ targetNoteId, sourceBlockId, type: "reference" });

    it("開けたノートは、いまの題を出す", async () => {
      const { items } = await itemsFor(linking(), { loadDoc: async () => note("Renamed title") });
      expect(items).toEqual(["Renamed title"]);
    });

    it("素材は、素材の名前を出す", async () => {
      const doc = note("Public", [blue("b1", "x.pdf")], { noteLinks: [line("pdf:f1", "b1")] } as never);
      const media = [{ fileId: "f1", name: "x.pdf", type: "pdf", url: "" }] as never;
      expect((await itemsFor(doc, { known: { mediaIndex: media } })).items).toEqual(["x.pdf"]);
    });

    it("開けないノートは本文の @ の題を出し、どれか決められないときは件数だけ出す", async () => {
      expect((await itemsFor(linking())).items).toEqual(["Secret title"]);
      const two = note("Public", [blue("b1", "A", "B")], { noteLinks: [line("a", "b1"), line("b", "b1")] } as never);
      expect((await itemsFor(two)).items).toEqual(["share.unsharedSources.untitled:2"]);
    });

    it("本文から消した相手は並べないが、外す候補には残す", async () => {
      const titles: Record<string, string> = { secret: "Secret title", removed: "Removed title" };
      const doc = linking();
      doc.pages[0].blocks.push({ id: "b2", type: "paragraph", content: [{ type: "text", text: "no mention", styles: {} }] } as never);
      doc.pages[0].knowledgeLinks = [
        { id: "k", targetBlockId: "", layer: "knowledge", createdBy: "human", ...line("removed", "b2") },
      ] as never;
      const { items, hidden } = await itemsFor(doc, { loadDoc: async (id) => note(titles[id]) });
      expect(items).toEqual(["Secret title"]);
      expect(hidden.sort()).toEqual(["removed", "secret"]);
    });
  });

  it("提案は扱いを聞く。やめれば何も書かない", async () => {
    chooseMock.mockResolvedValue("cancel");
    const r = await shareProposal(
      linking(),
      { target: "t1", targetHash: "h", targetTitle: "T" },
      { root: ROOT, author, blobRoot: BLOB },
    );
    expect(r.ok).toBe(false);
    expect(entries.size).toBe(0);
    expect(blobs.size).toBe(0);
  });
});

describe("更新で外した画像は置き場に残さない", () => {
  const image = (id: string) => ({ id: `b-${id}`, type: "image", props: { url: `file-media://${id}` } });
  const options: ShareNoteOptions = { root: ROOT, author, blobRoot: BLOB, hideSourceIds: "keep", __test: media };
  async function share(doc: GraphiumDocument) {
    const r = await shareNote(doc, options);
    if (!r.ok) throw new Error(r.error);
    return r;
  }

  it("外した画像だけが消え、残した画像は消えない", async () => {
    const first = await share(note("n", [image("A"), image("B")]));
    expect(blobs.size).toBe(2);
    await share(note("n", [image("A")], { sharedRef: first.doc.sharedRef }));
    expect(blobs.size).toBe(1);
  });

  it("新しい本文が shared-blob: で指したままの画像は消さず、封筒にも残す", async () => {
    const first = await share(note("n", [image("A")]));
    const [hash] = [...blobs];
    const kept = { id: "b", type: "image", props: { url: `shared-blob:${hash}` } };
    const second = await share(note("n", [kept], { sharedRef: first.doc.sharedRef }));
    expect(blobs.has(hash)).toBe(true);
    expect(sharedExtra("notes", second.doc.sharedRef!.id).blobs.map((b: { hash: string }) => b.hash)).toEqual([hash]);
  });

  it("ほかの共有物が指していれば残る", async () => {
    const first = await share(note("n", [image("A")]));
    await share(note("other", [image("A")]));
    await share(note("n", [], { sharedRef: first.doc.sharedRef }));
    expect(blobs.size).toBe(1);
  });

  it("前の版が指していれば残し、共有解除で版と一緒に片付ける", async () => {
    const first = await share(note("n", [image("A")]));
    const id = first.doc.sharedRef!.id;
    versions[id] = { v1: entries.get(`notes/${id}`)! };
    await share(note("n", [], { sharedRef: first.doc.sharedRef }));
    expect(blobs.size).toBe(1);
    expect(sharedExtra("notes", id).retiredBlobs).toHaveLength(1);

    const r = await unshareEntry(id, { root: ROOT, author, blobRoot: BLOB });
    expect(r.ok).toBe(true);
    expect(blobs.size).toBe(0);
  });

  it("消すのに失敗しても更新は成功し、次の更新でやり直す", async () => {
    const first = await share(note("n", [image("A")]));
    failBlobDelete = true;
    const second = await share(note("n", [], { sharedRef: first.doc.sharedRef }));
    expect(blobs.size).toBe(1);
    failBlobDelete = false;
    await share(note("n2", [], { sharedRef: second.doc.sharedRef }));
    expect(blobs.size).toBe(0);
  });
});
