// PROV-JSON-LD の一括書き出し（buildProvZipFiles）のテスト

import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { GraphiumIndex } from "../navigation/index-file";
import { buildNoteProvJsonLdText } from "./note-jsonld-text";
import { buildProvZipFiles, PROV_ZIP_INDEX } from "./bulk-export";

function heading(id: string, title: string) {
  return { id, type: "heading", props: { level: 2 }, content: [{ type: "text", text: title }], children: [] };
}
const cell = (text: string) => ({ type: "tableCell", content: [{ type: "text", text, styles: {} }], props: {} });
const entry = (noteId: string, extra: Record<string, unknown> = {}) => ({
  noteId, title: noteId, modifiedAt: "2026-08-01T00:00:00.000Z", createdAt: "2026-08-01T00:00:00.000Z",
  headings: [], labels: [], outgoingLinks: [], ...extra,
});

/** 計画 → 工程 step1、step1 から派生した child、child は @ で other を指す、other は step1 の出力を使う */
function fixture() {
  const docs: Record<string, unknown> = {
    plan1: {
      version: 6, title: "計画", noteContexts: ["計画"],
      pages: [{
        id: "p", blocks: [{
          id: "t1", type: "table", props: {}, children: [],
          content: { type: "tableContent", rows: [{ cells: [cell("工程")] }, { cells: [cell("焼成")] }] },
        }],
        labels: {}, provLinks: [], tableMeta: { t1: { noteLinks: { 焼成: "step1" }, columns: { 工程: ["note-link"] } } },
      }],
    },
    step1: {
      version: 6, title: "焼成ノート",
      noteLinks: [{ targetNoteId: "child", sourceBlockId: "h1", type: "derived_from" }],
      pages: [{ id: "p", blocks: [heading("h1", "1. 焼く")], labels: { h1: "procedure" }, provLinks: [] }],
    },
    child: {
      version: 6, title: "派生ノート", derivedFromNoteId: "step1",
      noteLinks: [{ targetNoteId: "other", sourceBlockId: "h2", type: "derived_from" }],
      pages: [{ id: "p", blocks: [heading("h2", "1. 冷ます")], labels: { h2: "procedure" }, provLinks: [] }],
    },
    other: {
      version: 6, title: "index",
      pages: [{
        id: "p", blocks: [heading("h3", "1. 測る")], labels: { h3: "procedure" },
        provLinks: [{ id: "l", sourceBlockId: "h3", targetBlockId: "x", targetNoteId: "step1", targetEntityId: "e1", type: "informed_by", layer: "prov", createdBy: "human" }],
      }],
    },
  };
  const index = {
    version: 1, updatedAt: "2026-08-01T00:00:00.000Z",
    notes: [
      entry("plan1", { noteContexts: ["計画"], kind: "plan" }),
      entry("step1"),
      entry("child", { derivedFromNoteId: "step1", archivedAt: "2026-09-01T00:00:00.000Z" }),
      entry("other"),
    ],
  } as unknown as GraphiumIndex;
  const load = async (id: string) => {
    if (id === "broken") throw new Error("broken");
    const d = docs[id];
    if (!d) throw new Error(`missing ${id}`);
    return structuredClone(d) as GraphiumDocument;
  };
  return { docs, index, load };
}

const now = new Date("2026-12-02T00:00:00.000Z");

describe("buildProvZipFiles", () => {
  it("1 ノート 1 ファイル・計画の PROV・index.jsonld を組み、どれも JSON として読める", async () => {
    const { index, load } = fixture();
    const r = await buildProvZipFiles(["plan1", "step1", "child", "other"], load, { noteIndex: index }, now);
    expect(r.exported).toBe(4);
    expect(r.failed).toBe(0);
    expect(r.plans).toBe(1);
    expect([...r.files.keys()].sort()).toEqual([
      "index.jsonld",
      "notes/index.jsonld",
      "notes/計画.jsonld",
      "notes/派生ノート.jsonld",
      "notes/焼成ノート.jsonld",
      "plans/計画.plan.jsonld",
    ].sort());
    for (const text of r.files.values()) expect(() => JSON.parse(text)).not.toThrow();
    // 計画の PROV は工程ノートの手順を含む
    expect(r.files.get("plans/計画.plan.jsonld")).toContain("p-plan:Plan");
    expect(r.files.get("plans/計画.plan.jsonld")).toContain("焼く");
  });

  it("各ノートの中身は保存済みノートからの書き出し（buildNoteProvJsonLdText。MCP の export_prov と同じ）と同じ", async () => {
    const { index, load, docs } = fixture();
    const r = await buildProvZipFiles(["other"], load, { noteIndex: index }, now);
    const single = buildNoteProvJsonLdText(docs.other as GraphiumDocument, "other", {
      noteIndex: index, captureIndex: null, mediaIndex: null, planContext: { index, planDocs: new Map() },
      options: { includeChats: false },
    });
    expect(r.files.get("notes/index.jsonld")).toBe(single);
  });

  it("index.jsonld にノートの一覧・ファイル・保管の印・ノート間の線が残る", async () => {
    const { index, load } = fixture();
    const r = await buildProvZipFiles(["plan1", "step1", "child", "other"], load, { noteIndex: index }, now);
    const idx = JSON.parse(r.files.get(PROV_ZIP_INDEX)!);
    expect(idx["@context"]).toBeDefined();
    const byId = new Map<string, any>(idx["@graph"].map((n: any) => [n["@id"], n]));
    const col = byId.get("graphium:export/2026-12-02T00:00:00.000Z");
    expect(col["prov:hadMember"]).toHaveLength(4);

    const plan = byId.get("graphium:note/plan1");
    expect(plan["graphium:file"]).toBe("notes/計画.jsonld");
    expect(plan["graphium:planFile"]).toBe("plans/計画.plan.jsonld");
    expect(plan["graphium:noteKind"]).toBe("plan");

    // 派生: 子の側に wasDerivedFrom、親の noteLinks（派生の線）は references に出ない
    const child = byId.get("graphium:note/child");
    expect(child["prov:wasDerivedFrom"]).toEqual([{ "@id": "graphium:note/step1" }]);
    expect(child["graphium:archivedAt"]).toBe("2026-09-01T00:00:00.000Z");
    expect(byId.get("graphium:note/step1")["dcterms:references"]).toBeUndefined();
    // 本文の @（向きの無いつながり）
    expect(child["dcterms:references"]).toEqual([{ "@id": "graphium:note/other" }]);
    // 他ノートの出力を使った
    expect(byId.get("graphium:note/other")["prov:wasInfluencedBy"]).toEqual([{ "@id": "graphium:note/step1" }]);
  });

  it("ノートでない相手（data: などの素材）は index.jsonld のノート間の線に入れない", async () => {
    const load = async () => ({
      title: "素材を指す",
      pages: [{
        id: "p", blocks: [heading("h", "1. x")], labels: { h: "procedure" }, provLinks: [],
        knowledgeLinks: [
          { id: "k1", sourceBlockId: "h", targetBlockId: "", targetNoteId: "data:abc", type: "reference", layer: "knowledge", createdBy: "human" },
          { id: "k2", sourceBlockId: "h", targetBlockId: "", targetNoteId: "n2", type: "reference", layer: "knowledge", createdBy: "human" },
        ],
      }],
    }) as unknown as GraphiumDocument;
    const r = await buildProvZipFiles(["n1"], load, { noteIndex: null }, now);
    const node = JSON.parse(r.files.get(PROV_ZIP_INDEX)!)["@graph"][1];
    expect(node["dcterms:references"]).toEqual([{ "@id": "graphium:note/n2" }]);
  });

  it("各ノートの .jsonld にもノート間の線が出ている", async () => {
    const { index, load } = fixture();
    const r = await buildProvZipFiles(["child", "other"], load, { noteIndex: index }, now);
    const child = r.files.get("notes/派生ノート.jsonld")!;
    expect(child).toContain("graphium:note/step1");
    expect(child).toContain("dcterms:references");
    expect(r.files.get("notes/index.jsonld")).toContain("graphium:note/step1/output/e1");
  });

  it("読めないノートは数えて続け、index.jsonld に残す", async () => {
    const { index, load } = fixture();
    const r = await buildProvZipFiles(["step1", "broken"], load, { noteIndex: index }, now);
    expect(r.exported).toBe(1);
    expect(r.failed).toBe(1);
    const idx = JSON.parse(r.files.get(PROV_ZIP_INDEX)!);
    const col = idx["@graph"][0];
    expect(col["graphium:failed"]).toEqual([{ "graphium:noteId": "broken", "graphium:failedFile": "note" }]);
  });

  it("ページの無いノートも失敗として数える", async () => {
    const load = async () => ({ title: "空", pages: [] }) as unknown as GraphiumDocument;
    const r = await buildProvZipFiles(["e"], load, { noteIndex: null }, now);
    expect(r.exported).toBe(0);
    expect(r.failed).toBe(1);
  });

  it("索引が無くても書き出せる（計画の PROV は作らない）", async () => {
    const { load } = fixture();
    const r = await buildProvZipFiles(["plan1", "step1"], load, { noteIndex: null }, now);
    expect(r.exported).toBe(2);
    expect(r.plans).toBe(0);
  });

  it("計画の PROV のファイル名はノートのファイル名と対になる（同じ題が並んでも）", async () => {
    const { index, load, docs } = fixture();
    const twin = { ...(docs.plan1 as object), title: "焼成ノート" };
    const load2 = async (id: string) => (id === "plan1" ? (structuredClone(twin) as GraphiumDocument) : load(id));
    const r = await buildProvZipFiles(["step1", "plan1"], load2, { noteIndex: index }, now);
    expect(r.files.has("notes/焼成ノート.jsonld")).toBe(true);
    expect(r.files.has("notes/焼成ノート-plan1.jsonld")).toBe(true);
    expect(r.files.has("plans/焼成ノート-plan1.plan.jsonld")).toBe(true);
  });

  it("同じ題のノートは ID で名前を分ける", async () => {
    const load = async (id: string) => ({
      title: "同じ題", pages: [{ id: "p", blocks: [heading("h", "1. x")], labels: { h: "procedure" }, provLinks: [] }],
    }) as unknown as GraphiumDocument;
    const r = await buildProvZipFiles(["a", "b"], load, { noteIndex: null }, now);
    expect([...r.files.keys()].filter((k) => k.startsWith("notes/")).sort()).toEqual([
      "notes/同じ題-b.jsonld",
      "notes/同じ題.jsonld",
    ]);
  });
});

describe("IRI にできない ID", () => {
  it("孤立サロゲートの ID を持つノートがあっても、索引ごと止まらない", async () => {
    const load = async (id: string) =>
      ({
        title: id,
        derivedFromNoteId: "\ud800",
        noteLinks: [{ targetNoteId: "\udc00x", sourceBlockId: "h", type: "derived_from" }],
        pages: [{ id: "p", blocks: [heading("h", "1. x")], labels: { h: "procedure" }, provLinks: [] }],
      }) as unknown as GraphiumDocument;
    // 各ノートの .jsonld はそのノートだけ失敗する（既存の動き）。Markdown は書けるので一覧には載る
    const r = await buildProvZipFiles(["n1", "n2"], load, { noteIndex: null }, now, {
      markdown: async (_d, title) => `# ${title}`,
    });
    expect(r.exported).toBe(2);
    expect(r.failed).toBe(2);
    const g = JSON.parse(r.files.get(PROV_ZIP_INDEX)!)["@graph"];
    const n1 = g.find((n: any) => n["@id"] === "graphium:note/n1");
    expect(n1).toBeDefined();
    expect(n1["prov:wasDerivedFrom"]).toBeUndefined();
    expect(n1["dcterms:references"]).toBeUndefined();
  });
});
