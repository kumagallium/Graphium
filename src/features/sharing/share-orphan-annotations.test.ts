// @vitest-environment jsdom
// 本文から消したもの（表の名前・画像から読み取った文字・`@…` の相手・Python の書き込みの控えなど）が、
// 手元の外へ出る写しに載らないことを、口ごとに確かめる。落とす決まりそのものの試験は
// block-lifecycle/orphan-annotations.test.ts・shared-scope.test.ts・gone-links.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { shareGraphiumDocument, shareNote } from "./share-note";
import { shareKnowledge } from "./share-knowledge";
import { shareTemplate } from "./share-template";
import { setAcceptsUpdates, updateSharedNoteFromCopy } from "./update-shared-note";
import { forkSharedNote } from "./fork-note";
import { stringifyPythonOutput } from "../python-block/python";
import { createSharedFolder, setSharedFolders } from "../../lib/storage/shared/config";
import type { GraphiumDocument } from "../../lib/document-types";

const ROOT = "/tmp/shared";
const author = { name: "Ada", email: "ada@example.com" };
const other = { name: "Bob", email: "bob@example.com" };
const options = { root: ROOT, author, hideSourceIds: "keep" as const };

const stored = new Map<string, string>();
const readable: { markdown: string; prov: string }[] = [];

beforeEach(() => {
  localStorage.clear();
  stored.clear();
  readable.length = 0;
  setSharedFolders([{ ...createSharedFolder(ROOT), readableCopies: true }]);
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: any) => {
    const key = `${args.entryType}/${args.id}`;
    if (cmd === "shared_write") return void stored.set(key, args.content);
    if (cmd === "shared_read") {
      if (!stored.has(key)) throw new Error("not found");
      return stored.get(key);
    }
    if (cmd === "shared_readable_sync") return void readable.push(args);
    throw new Error(`unmocked: ${cmd}`);
  });
});

/** 書き込まれた 1 件（封筒と本文） */
function written(): { entry: any; body: any; all: string } {
  expect(stored.size).toBe(1);
  const { entry, body_base64 } = JSON.parse([...stored.values()][0]);
  const body = new TextDecoder().decode(Uint8Array.from(atob(body_base64), (c) => c.charCodeAt(0)));
  return { entry, body: JSON.parse(body), all: JSON.stringify(entry) + body };
}

const cell = (t: string) => ({ type: "tableCell", props: {}, content: [{ type: "text", text: t, styles: {} }] });

/** 1 つのブロックに付く情報。mark が、どちらのブロックのものかの目印 */
const attached = (id: string, mark: string) => ({
  labels: { [id]: `${mark}_label` },
  tableMeta: {
    [id]: {
      caption: `${mark}_caption`,
      columns: { 名前: ["note-link"] },
      noteLinks: { 行1: `${mark}_note` },
      source: { kind: "delimited-file", fileName: `${mark}.csv`, meta: [{ key: `${mark}_key`, value: `${mark}_value` }] },
    },
  },
  mediaOcr: { [`${id}-img`]: { text: `${mark}_ocr`, altText: `${mark}_alt` } },
  imageAnnotations: { [`${id}-img`]: [{ id: "a", kind: "text", x: 0, y: 0, text: `${mark}_annotation` }] },
  mediaInlineLabels: { [`${id}-img`]: { label: "output", entityId: `${mark}_entity` } },
  blockAlignments: { [id]: "center" },
});

/** live の表と画像だけが本文にあり、gone の分は付随の欄にだけ残っているノート */
function noteWithLeftovers(): GraphiumDocument {
  const live = attached("live", "LIVE") as any;
  const gone = attached("gone", "GONE") as any;
  const both = Object.fromEntries(Object.keys(live).map((k) => [k, { ...live[k], ...gone[k] }]));
  const table = {
    id: "live",
    type: "table",
    props: {},
    content: { type: "tableContent", columnWidths: [null], headerRows: 1, rows: [{ cells: [cell("名前")] }, { cells: [cell("行1")] }] },
    children: [],
  };
  /** 消した表に書き込んだ値の控えを持つ Python ブロック */
  const python = {
    id: "py",
    type: "python",
    props: {
      code: "print(1)",
      output: stringifyPythonOutput({
        v: 1,
        ranAt: "2026-05-04T00:00:00.000Z",
        codeSha256: "0".repeat(64),
        runtime: "pyodide 314.0.8",
        packages: [],
        stdout: "LIVE_stdout",
        stderr: "",
        repr: "",
        error: "",
        images: [],
        writes: [{ tableBlockId: "gone", column: "GONE_column", texts: ["GONE_value"], rows: "1:" }],
      }),
    },
    children: [],
  };
  return {
    version: 6,
    title: "ノート",
    createdAt: "2026-05-04T00:00:00Z",
    modifiedAt: "2026-05-04T00:00:00Z",
    pages: [
      {
        id: "p1",
        title: "ノート",
        blocks: [
          { id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text: "本文", styles: {} }], children: [table] },
          { id: "live-img", type: "image", props: { url: "" }, children: [] },
          python,
        ],
        provLinks: [],
        knowledgeLinks: [],
        ...both,
      },
    ],
  } as any;
}
const liveAnnotations = () => attached("live", "LIVE") as Record<string, unknown>;

/**
 * つなぎの記録だけが残っている（本文に @ の文字は無い）相手。
 * LIVE_note は表の行が指しているので、まだ見えている（来歴にも題が付く: prov-export/relation-lines.ts）
 */
const knowledgeLinks = ["LIVE_note", "GONE_note", "pdf:GONE_asset"].map((targetNoteId) => ({
  id: `link-${targetNoteId}`,
  sourceBlockId: "b1",
  targetBlockId: "",
  targetNoteId,
  type: "reference",
  layer: "knowledge",
  createdBy: "human",
}));
const known = {
  noteIndex: {
    notes: [
      { noteId: "LIVE_note", title: "残っている行の先" },
      { noteId: "GONE_note", title: "消した行の先" },
    ],
  },
  mediaIndex: [{ fileId: "GONE_asset", type: "pdf", name: "消した資料.pdf", url: "media-server://GONE_asset" }],
};
const withLinks = (doc: GraphiumDocument) =>
  ({
    ...doc,
    pages: [{ ...doc.pages[0], knowledgeLinks }],
    noteLinks: ["LIVE_note", "GONE_note"].map((targetNoteId) => ({ targetNoteId, sourceBlockId: "b1", type: "derived_from" })),
    citedAssetFileIds: ["GONE_asset"],
  }) as GraphiumDocument;

describe("本文から消したものを、手元の外へ出さない", () => {
  it("ノートの共有: 残っているブロックの分だけを載せる。手元のノートは変えない", async () => {
    const doc = noteWithLeftovers();
    const before = structuredClone(doc);
    const shared = await shareNote(doc, options);
    if (!shared.ok) throw new Error(shared.error);
    const { body, all } = written();
    expect(all).not.toContain("GONE");
    expect(body.pages[0]).toEqual(expect.objectContaining(liveAnnotations()));
    expect(all).toContain("LIVE_stdout");
    expect(doc).toEqual(before);
    expect(shared.doc.pages).toEqual(before.pages);
  });

  it("ノートの共有: 本文から消した相手の記録も載せない", async () => {
    const doc = withLinks(noteWithLeftovers());
    const before = structuredClone(doc);
    const shared = await shareNote(doc, { ...options, readable: { noteId: "note-1", ...known } as any });
    if (!shared.ok) throw new Error(shared.error);
    const { body, all } = written();
    expect(all).not.toContain("GONE");
    expect(body.pages[0].knowledgeLinks).toEqual([knowledgeLinks[0]]);
    expect(body.noteLinks).toEqual([before.noteLinks![0]]);
    expect(shared.doc.noteLinks).toEqual(before.noteLinks);
    expect(shared.doc.citedAssetFileIds).toEqual(before.citedAssetFileIds);
  });

  it("読める写し（文章と来歴）", async () => {
    const shared = await shareNote(noteWithLeftovers(), { ...options, readable: { noteId: "note-1" } as any });
    expect(shared.ok).toBe(true);
    expect(readable).toHaveLength(1);
    expect(readable[0].markdown).toContain("行1");
    expect(readable[0].markdown + readable[0].prov).not.toContain("GONE");
  });

  it("読める写しの来歴: 本文から消した相手の、題・名前・id を書かない", async () => {
    const shared = await shareNote(withLinks(noteWithLeftovers()), { ...options, readable: { noteId: "note-1", ...known } as any });
    expect(shared.ok).toBe(true);
    expect(readable[0].prov).toContain("残っている行の先");
    expect(readable[0].prov).not.toContain("消した");
    expect(readable[0].prov).not.toContain("GONE");
  });

  it("ナレッジの共有と、変更の提案", async () => {
    const page = { ...noteWithLeftovers(), source: "ai", wikiMeta: { kind: "topic" } } as unknown as GraphiumDocument;
    expect((await shareKnowledge(page, options)).ok).toBe(true);
    expect(written().all).not.toContain("GONE");
    stored.clear();
    expect((await shareGraphiumDocument(noteWithLeftovers(), "proposal", {}, options, ["target-1"])).ok).toBe(true);
    expect(written().all).not.toContain("GONE");
  });

  it("名前を引く一覧を known で渡しても、同じように落とす（本文と来歴）", async () => {
    // 残っている `@…` がだれを指すかは、名前を引けないと分からない（分からなければ、消えたとは決めない）
    const doc = withLinks(noteWithLeftovers());
    (doc.pages[0].blocks[0] as any).content.push({ type: "text", text: "@残っている行の先", styles: { textColor: "blue" } });
    const named = { known: { noteId: "note-1", ...known }, readable: { noteId: "note-1" } } as any;
    const shared = await shareNote(doc, { ...options, ...named });
    if (!shared.ok) throw new Error(shared.error);
    expect(written().all + readable[0].prov).not.toContain("GONE");

    const id = shared.doc.sharedRef!.id;
    expect((await setAcceptsUpdates(id, true, { root: ROOT, author })).ok).toBe(true);
    const copy = await forkSharedNote(id, { root: ROOT });
    if (!copy.ok) throw new Error("fork failed");
    readable.length = 0;
    const mine = { ...doc, forkedFrom: copy.doc.forkedFrom };
    expect((await updateSharedNoteFromCopy(mine, { ...options, author: other, ...named })).ok).toBe(true);
    expect(written().all + readable[0].prov).not.toContain("GONE");
  });

  it("受け付け中の共有ノートへの更新（本文と来歴）", async () => {
    const shared = await shareNote({ ...noteWithLeftovers(), pages: [{ ...noteWithLeftovers().pages[0], blocks: [] }] }, options);
    if (!shared.ok) throw new Error(shared.error);
    const id = shared.doc.sharedRef!.id;
    expect((await setAcceptsUpdates(id, true, { root: ROOT, author })).ok).toBe(true);
    const copy = await forkSharedNote(id, { root: ROOT });
    if (!copy.ok) throw new Error("fork failed");
    const mine = { ...withLinks(noteWithLeftovers()), forkedFrom: copy.doc.forkedFrom };
    readable.length = 0;
    const updated = await updateSharedNoteFromCopy(mine, { ...options, author: other, readable: { noteId: "note-2", ...known } as any });
    if (!updated.ok) throw new Error(JSON.stringify(updated));
    expect(readable).toHaveLength(1);
    expect(written().body.pages[0]).toEqual(expect.objectContaining(liveAnnotations()));
    expect(written().all).not.toContain("GONE");
    expect(readable[0].prov).toContain("残っている行の先");
    expect(readable[0].prov).not.toContain("消した");
    expect(readable[0].prov).not.toContain("GONE");
  });

  it("差し替える前の画像から読んだ文字も載せない", async () => {
    const doc = noteWithLeftovers();
    const extractedAt = "2026-05-04T00:00:00Z";
    doc.pages[0].blocks.push({ id: "img", type: "image", props: { url: "https://example.com/new.png" }, children: [] } as any);
    doc.pages[0].mediaOcr!.img = { text: "GONE_before", confidence: 90, lang: "jpn", extractedAt };
    const mediaIndex = [{ fileId: "new", type: "image", name: "new.png", url: "https://example.com/new.png", uploadedAt: "2026-05-05T00:00:00Z" }];
    expect((await shareNote(doc, { ...options, readable: { noteId: "note-1", mediaIndex } as any })).ok).toBe(true);
    expect(written().all).not.toContain("GONE");
    expect(written().body.pages[0].mediaOcr).toEqual({ "live-img": doc.pages[0].mediaOcr!["live-img"] });
  });

  it("テンプレートの共有: 行からノートへの紐付けも載せない", async () => {
    const doc = noteWithLeftovers();
    const before = structuredClone(doc);
    const step = { checked: true } as any;
    const shared = await shareTemplate(doc, doc.pages[0], {
      sharedRoot: ROOT,
      author,
      title: "ひな形",
      attributes: [["live", step], ["gone", { ...step, executor: "GONE_name" }]] as any,
    });
    if (!shared.ok) throw new Error(shared.error);
    const { body, all } = written();
    expect(all).not.toContain("GONE");
    expect(all).not.toContain("LIVE_note");
    expect(body.tableMeta.live).toEqual(expect.objectContaining({ caption: "LIVE_caption", columns: { 名前: ["note-link"] } }));
    expect(body.labels).toEqual([["live", "LIVE_label"]]);
    expect(body.attributes).toEqual([["live", step]]);
    expect(body.mediaInlineLabels).toEqual({ "live-img": { label: "output", entityId: "LIVE_entity" } });
    expect(doc).toEqual(before);
  });
});
