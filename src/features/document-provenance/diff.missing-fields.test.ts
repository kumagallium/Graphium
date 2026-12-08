// 欄が欠けたページでも、版の記録の差分と記録が投げないこと。
// 差分は保存のたびに呼ばれるので、ここで投げると保存が毎回失敗し、打った内容が書かれない
// （labels の欄が無いノートで実際に起きた。「未保存」のまま保存されない）
import { describe, expect, it } from "vitest";
import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";
import { computeRevisionSummary } from "./diff";
import { recordRevision } from "./tracker";
import { buildDocumentProvenanceBundle } from "./prov-output";
import type { DocumentProvenance } from "./types";

const T = (text: string) => ({ type: "text", text, styles: {} });
const para = (id: string, text: string) => ({ id, type: "paragraph", props: {}, content: [T(text)], children: [] });
const fullPage = (blocks: unknown[] = [para("b1", "本文")], extra: Record<string, unknown> = {}): GraphiumPage =>
  ({ id: "main", title: "t", blocks, labels: {}, provLinks: [], knowledgeLinks: [], ...extra }) as unknown as GraphiumPage;
const page = (fields: Record<string, unknown>): GraphiumPage => ({ id: "main", title: "t", ...fields }) as unknown as GraphiumPage;
const link = (id: string) => ({ id, sourceBlockId: "b1", targetBlockId: "", type: "informed_by", layer: "prov", createdBy: "human" });

describe("computeRevisionSummary: 前の形のページの欄が欠けている", () => {
  const current = fullPage([para("b1", "本文x")], { labels: { b1: "material" }, provLinks: [link("p1")], knowledgeLinks: [link("k1")] });

  it("labels が無い・null: 投げず、今のラベルを変更として数える", () => {
    for (const labels of [undefined, null]) {
      const prev = page({ blocks: [para("b1", "本文")], labels, provLinks: [], knowledgeLinks: [] });
      const s = computeRevisionSummary(prev, current);
      expect(s.blocksModified).toBe(1);
      expect(s.labelsChanged).toEqual(["material"]);
    }
  });

  it("provLinks・knowledgeLinks が無い・null・配列でない: 投げず、今のリンクを追加として数える", () => {
    for (const bad of [undefined, null, {}, 5, "abc"]) {
      const prev = page({ blocks: [para("b1", "本文")], labels: {}, provLinks: bad, knowledgeLinks: bad });
      const s = computeRevisionSummary(prev, current);
      expect([s.provLinksAdded, s.provLinksRemoved, s.knowledgeLinksAdded, s.knowledgeLinksRemoved]).toEqual([1, 0, 1, 0]);
    }
  });

  it("リンクの配列に null・数が混じる: 投げず、オブジェクトの要素だけを数える", () => {
    const prev = page({ blocks: [para("b1", "本文")], labels: {}, provLinks: [null, 5, link("p0")], knowledgeLinks: [null] });
    const s = computeRevisionSummary(prev, current);
    expect([s.provLinksAdded, s.provLinksRemoved]).toEqual([1, 1]);
    expect([s.knowledgeLinksAdded, s.knowledgeLinksRemoved]).toEqual([1, 0]);
  });

  it("blocks が無い・配列でない・要素が null: 投げず、今のブロックを追加として数える", () => {
    for (const blocks of [undefined, null, {}, "x"]) {
      const s = computeRevisionSummary(page({ blocks, labels: {}, provLinks: [], knowledgeLinks: [] }), current);
      expect(s.blocksAdded).toBe(1);
      expect(s.addedBlockIds).toEqual(["b1"]);
    }
    const s = computeRevisionSummary(page({ blocks: [null, 5, para("b1", "本文")], labels: {}, provLinks: [], knowledgeLinks: [] }), current);
    expect([s.blocksAdded, s.blocksModified, s.blocksRemoved]).toEqual([0, 1, 0]);
  });

  it("欄が全部ある（アプリが書く形）ときの結果は、直す前と同じ", () => {
    const prev = fullPage([para("b1", "本文"), para("b2", "消える")], { labels: { b1: "tool", b2: "material" }, provLinks: [link("p0")], knowledgeLinks: [link("k1")] });
    expect(computeRevisionSummary(prev, current)).toEqual({
      blocksAdded: 0,
      blocksRemoved: 1,
      blocksModified: 1,
      addedBlockIds: undefined,
      removedBlockIds: ["b2"],
      modifiedBlockIds: ["b1"],
      contentDiff: [
        { blockId: "b1", type: "modify", before: "本文", after: "本文x" },
        { blockId: "b2", type: "remove", before: "消える" },
      ],
      labelsChanged: ["material"],
      provLinksAdded: 1,
      provLinksRemoved: 1,
      knowledgeLinksAdded: 0,
      knowledgeLinksRemoved: 0,
    });
  });

  it("初回の保存（前の形なし）で、今のページの欄が欠けていても投げない", () => {
    const s = computeRevisionSummary(null, page({ blocks: [para("b1", "本文")] }));
    expect(s.blocksAdded).toBe(1);
    expect(s.labelsChanged).toEqual([]);
    expect([s.provLinksAdded, s.knowledgeLinksAdded]).toEqual([0, 0]);
  });
});

describe("recordRevision: 欄が欠けた形でも版を記録して返す（保存を止めない）", () => {
  const docOf = (extra: Record<string, unknown> = {}): GraphiumDocument =>
    ({ version: 6, title: "t", createdAt: "x", modifiedAt: "x", pages: [fullPage([para("b1", "本文x")])], ...extra }) as unknown as GraphiumDocument;

  it("前の形のページに labels が無い: 版が 1 件付き、今のページに欄を書き足さない", async () => {
    const doc = docOf();
    const prev = page({ blocks: [para("b1", "本文")], provLinks: [], knowledgeLinks: [] });
    const out = await recordRevision(doc, prev, "human_edit");
    expect(out.documentProvenance?.revisions.length).toBe(1);
    expect(out.documentProvenance?.revisions[0].summary.blocksModified).toBe(1);
    expect(out.documentProvenance?.activities[0].type).toBe("human_edit");
    // 文書のページは受け取ったまま（同じオブジェクト）。前の形にも欄を足していない
    expect(out.pages).toBe(doc.pages);
    expect("labels" in (prev as unknown as Record<string, unknown>)).toBe(false);
  });

  it("来歴の欄が欠けている（配列でない・無い）: 空として続きを足す。元の文書は書き換えない", async () => {
    for (const broken of [{}, { revisions: null, activities: "x", agents: 5 }, { revisions: [null, { id: 7 }, { id: "rev_003" }], activities: [null], agents: [null] }]) {
      const doc = docOf({ documentProvenance: broken });
      const snapshot = JSON.stringify(doc);
      const out = await recordRevision(doc, fullPage([para("b1", "本文")]), "human_edit");
      const prov = out.documentProvenance!;
      expect(Array.isArray(prov.revisions) && Array.isArray(prov.activities) && Array.isArray(prov.agents)).toBe(true);
      const last = prov.revisions[prov.revisions.length - 1];
      expect(last.summary.blocksModified).toBe(1);
      expect(JSON.stringify(doc)).toBe(snapshot);
    }
    // 連番は、読める id のうち最大の次（rev_003 があれば rev_004）
    const doc = docOf({ documentProvenance: { revisions: [null, { id: 7 }, { id: "rev_003" }], activities: [], agents: [] } });
    const out = await recordRevision(doc, fullPage([para("b1", "本文")]), "human_edit");
    const revs = out.documentProvenance!.revisions;
    expect(revs[revs.length - 1].id).toBe("rev_004");
  });

  it("変更が無ければ、来歴が欠けた形でも文書をそのまま返す（欄を書き足さない）", async () => {
    const doc = docOf({ documentProvenance: {} });
    const out = await recordRevision(doc, fullPage([para("b1", "本文x")]), "human_edit");
    expect(out).toBe(doc);
  });
});

describe("buildDocumentProvenanceBundle: 来歴の配列が欠けている", () => {
  it("版・活動・作者のどれかが配列でなければ、投げずに束を作らない（版が無いのと同じ）", () => {
    for (const broken of [{}, { revisions: null, activities: [], agents: [] }, { revisions: [], activities: "x", agents: [] }, { revisions: [{ id: "rev_001" }], activities: [], agents: 5 }]) {
      expect(buildDocumentProvenanceBundle(broken as unknown as DocumentProvenance)).toBeUndefined();
    }
  });

  it("アプリが書く形の来歴では、今までどおり束を作る", () => {
    const provenance = {
      revisions: [{ id: "rev_001", savedAt: "2026-01-01T00:00:00.000Z", summary: { blocksAdded: 1, blocksRemoved: 0, blocksModified: 0, labelsChanged: [], provLinksAdded: 0, provLinksRemoved: 0, knowledgeLinksAdded: 0, knowledgeLinksRemoved: 0 }, contentHash: "h", wasGeneratedBy: "edit_001" }],
      activities: [{ id: "edit_001", type: "human_edit", startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:00:00.000Z", wasAssociatedWith: "agent_human" }],
      agents: [{ id: "agent_human", type: "human", label: "user" }],
    } as unknown as DocumentProvenance;
    const bundle = buildDocumentProvenanceBundle(provenance);
    expect(bundle?.["@type"]).toBe("prov:Bundle");
    expect(bundle?.["@graph"].length).toBeGreaterThanOrEqual(3);
    expect(buildDocumentProvenanceBundle({ revisions: [], activities: [], agents: [] })).toBeUndefined();
  });
});
