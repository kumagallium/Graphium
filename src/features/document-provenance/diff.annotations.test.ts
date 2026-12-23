// 画像などのラベル（mediaInlineLabels）と表の注釈（tableMeta）の差分が版になることを検証する

import { describe, expect, it } from "vitest";
import { computeRevisionSummary, isEmptySummary } from "./diff";
import { recordRevision } from "./tracker";
import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";

const para = (id: string) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text: id, styles: {} }], children: [] });
const tbl = (id: string) => ({
  id,
  type: "table",
  props: {},
  content: {
    type: "tableContent",
    rows: [{ cells: [[{ type: "text", text: "名前", styles: {} }], [{ type: "text", text: "値", styles: {} }]] }],
  },
  children: [],
});
const img = (id: string) => ({ id, type: "image", props: { url: "u" }, children: [] });

function page(extra: Partial<GraphiumPage> = {}, blocks: any[] = [para("p1"), tbl("t1"), img("i1")]): GraphiumPage {
  return { id: "pg", title: "t", blocks, labels: {}, provLinks: [], knowledgeLinks: [], ...extra } as any;
}
const sum = (a: GraphiumPage, b: GraphiumPage) => computeRevisionSummary(a, b);

describe("computeRevisionSummary: 画像などのラベル", () => {
  it("付いた・変わった・外れた", () => {
    const a = sum(page(), page({ mediaInlineLabels: { i1: { label: "material", entityId: "e1" } } }));
    expect(a.mediaLabelsChanged).toEqual(["i1"]);
    expect(isEmptySummary(a)).toBe(false);
    const withL = (label: any, entityId: string) => page({ mediaInlineLabels: { i1: { label, entityId } } });
    expect(sum(withL("material", "e1"), withL("tool", "e1")).mediaLabelsChanged).toEqual(["i1"]);
    expect(sum(withL("material", "e1"), withL("material", "e2")).mediaLabelsChanged).toEqual(["i1"]);
    expect(sum(withL("material", "e1"), page()).mediaLabelsChanged).toEqual(["i1"]);
    expect(isEmptySummary(sum(withL("material", "e1"), withL("material", "e1")))).toBe(true);
  });

  it("ブロックごと足した・消したときは載せない（ブロックの増減に数える）", () => {
    const withImg = page({ mediaInlineLabels: { i2: { label: "output", entityId: "e" } } }, [para("p1"), img("i2")]);
    const without = page({}, [para("p1")]);
    const add = sum(without, withImg);
    expect(add.mediaLabelsChanged).toBeUndefined();
    expect(add.blocksAdded).toBe(1);
    expect(sum(withImg, without).mediaLabelsChanged).toBeUndefined();
    // 消えたブロックの古いラベルが片方にだけ残っている
    const stale = page({ mediaInlineLabels: { gone: { label: "tool", entityId: "e" } } });
    expect(isEmptySummary(sum(page(), stale))).toBe(true);
  });

  it("mediaOcr・blockAlignments だけの変更は空のまま", () => {
    const next = page({
      mediaOcr: { i1: { text: "x" } } as any,
      blockAlignments: { p1: "center" } as any,
    });
    expect(isEmptySummary(sum(page(), next))).toBe(true);
  });
});

describe("computeRevisionSummary: 表の注釈", () => {
  const base = { caption: "表" } as any;
  const cases: [string, any, string][] = [
    ["columns", { columns: { 名前: ["note-link"] } }, "columns"],
    ["noteLinks", { noteLinks: { r1: "n1" } }, "noteLinks"],
    ["edgeLabels", { edgeLabels: { a: { b: "x" } } }, "edgeLabels"],
    ["source", { source: { kind: "delimited-file", fileName: "a.csv", importedAt: "t", options: {} } }, "source"],
    ["choices", { choices: { 名前: ["a", "b"] } }, "choices"],
  ];
  for (const [name, patch, field] of cases) {
    it(`${name} だけの変更は tableMetaChanged に載る`, () => {
      const s = sum(page({ tableMeta: { t1: base } }), page({ tableMeta: { t1: { ...base, ...patch } } }));
      expect(s.tableMetaChanged).toEqual([{ blockId: "t1", fields: [field] }]);
      expect(isEmptySummary(s)).toBe(false);
    });
  }

  it("caption だけの変更は空のまま", () => {
    const s = sum(page({ tableMeta: { t1: { caption: "a" } } }), page({ tableMeta: { t1: { caption: "b" } } }));
    expect(isEmptySummary(s)).toBe(true);
    expect(s.tableMetaChanged).toBeUndefined();
  });

  it("古い形（logTables / indexTables）と同じ意味の tableMeta は空。変換は引数を書き換えない", () => {
    const old = page({
      logTables: { t1: { name: "記録" } },
      indexTables: { t1: { r1: "n1" } },
    } as any);
    const snapshot = JSON.stringify(old);
    const now = page({
      tableMeta: { t1: { caption: "記録", columns: { 名前: ["datetime-auto", "note-link"] }, noteLinks: { r1: "n1" } } },
    });
    const s = sum(old, now);
    expect(isEmptySummary(s)).toBe(true);
    expect(JSON.stringify(old)).toBe(snapshot);
  });

  it("キー順・空の入れ物・undefined のキーだけの違いは空", () => {
    const a = page({
      tableMeta: {
        t1: {
          columns: { 名前: ["note-link", "datetime-auto"] },
          noteLinks: { r1: "n1", r2: "n2" },
          source: { kind: "delimited-file", fileName: "a", importedAt: "t", options: {} } as any,
        },
        // 注釈そのものが空
        i1: {},
      },
    });
    const b = page({
      tableMeta: {
        t1: {
          source: { options: {}, importedAt: "t", fileName: "a", kind: "delimited-file", fileId: undefined } as any,
          noteLinks: { r2: "n2", r1: "n1" },
          columns: { 名前: ["datetime-auto", "note-link"], 値: [] },
          edgeLabels: { a: {} },
          caption: undefined,
        },
      },
    });
    expect(isEmptySummary(sum(a, b))).toBe(true);
    expect(isEmptySummary(sum(b, a))).toBe(true);
    const empties = page({ tableMeta: { t1: { columns: {}, noteLinks: {}, edgeLabels: {} } } });
    expect(isEmptySummary(sum(page(), empties))).toBe(true);
  });

  it("表を注釈ごと足した・消したときは載せない。消えた表の古い注釈が片方に残っても空", () => {
    const withT = page({ tableMeta: { t2: { columns: { 名前: ["note-link"] } } } }, [para("p1"), tbl("t2")]);
    const without = page({}, [para("p1")]);
    const add = sum(without, withT);
    expect(add.tableMetaChanged).toBeUndefined();
    expect(add.blocksAdded).toBe(1);
    expect(sum(withT, without).tableMetaChanged).toBeUndefined();
    const stale = page({ tableMeta: { gone: { columns: { x: ["note-link"] } } } });
    expect(isEmptySummary(sum(page(), stale))).toBe(true);
  });
});

describe("recordRevision: 注釈だけの保存", () => {
  const doc = (p: GraphiumPage): GraphiumDocument =>
    ({ version: 5, title: "t", pages: [p], createdAt: "2026-12-07T00:00:00Z", modifiedAt: "2026-12-07T00:00:00Z" }) as any;

  it("ラベル・列の注釈だけの変更で版が増え、contentHash は前の版と同じ。caption だけでは増えない", async () => {
    const p0 = page({ tableMeta: { t1: { caption: "a" } } });
    const first = await recordRevision(doc(p0), null, "human_edit");
    expect(first.documentProvenance!.revisions).toHaveLength(1);

    const p1 = page({ tableMeta: { t1: { caption: "a", columns: { 名前: ["note-link"] } } } });
    const chained = { ...doc(p1), documentProvenance: first.documentProvenance };
    const rec = await recordRevision(chained, p0, "human_edit");
    const revs = rec.documentProvenance!.revisions;
    expect(revs).toHaveLength(2);
    expect(revs[1].summary.tableMetaChanged).toEqual([{ blockId: "t1", fields: ["columns"] }]);
    expect(revs[1].contentHash).toBe(revs[0].contentHash);

    const p2 = page({ ...p1, tableMeta: { t1: { caption: "b", columns: { 名前: ["note-link"] } } } });
    const same = await recordRevision({ ...doc(p2), documentProvenance: rec.documentProvenance }, p1, "human_edit");
    expect(same.documentProvenance!.revisions).toHaveLength(2);

    const p3 = page({ ...p2, mediaInlineLabels: { i1: { label: "tool", entityId: "e" } } });
    const lab = await recordRevision({ ...doc(p3), documentProvenance: rec.documentProvenance }, p2, "human_edit");
    expect(lab.documentProvenance!.revisions).toHaveLength(3);
    expect(lab.documentProvenance!.revisions[2].summary.mediaLabelsChanged).toEqual(["i1"]);
  });
});

describe("computeRevisionSummary: 注釈の比較の穴", () => {
  const src = (extra: any = {}): any => ({
    kind: "delimited-file",
    fileName: "a.csv",
    importedAt: "t",
    options: { startRow: 1, endRow: 10 },
    ...extra,
  });

  it("JSON を往復した形と、ストアから組み直した形（undefined・空の入れ物つき）は空", () => {
    const stored = page({
      tableMeta: { t1: { caption: "表", columns: { 名前: ["note-link"] }, noteLinks: { r1: "n1" }, source: src({ meta: { k: "v" } }) } },
      mediaInlineLabels: { i1: { label: "material", entityId: "e1" } },
    });
    const roundTripped = JSON.parse(JSON.stringify(stored));
    const rebuilt = page({
      tableMeta: {
        t1: {
          caption: "表",
          columns: { 名前: ["note-link"] },
          noteLinks: { r1: "n1" },
          edgeLabels: undefined,
          source: src({ meta: { k: "v" }, fileId: undefined }),
        },
      },
      mediaInlineLabels: { i1: { label: "material", entityId: "e1" } },
    });
    expect(isEmptySummary(sum(roundTripped, rebuilt))).toBe(true);
    expect(isEmptySummary(sum(rebuilt, roundTripped))).toBe(true);
  });

  it("古い形どうし・古い形と新しい形で意味が違う（紐づけ先が違う）と noteLinks が載る", () => {
    const oldA = page({ indexTables: { t1: { r1: "n1" } } } as any);
    const oldB = page({ indexTables: { t1: { r1: "n2" } } } as any);
    expect(sum(oldA, oldB).tableMetaChanged).toEqual([{ blockId: "t1", fields: ["noteLinks"] }]);
    const now = page({ tableMeta: { t1: { columns: { 名前: ["note-link"] }, noteLinks: { r1: "n2" } } } });
    expect(sum(oldA, now).tableMetaChanged).toEqual([{ blockId: "t1", fields: ["noteLinks"] }]);
  });

  it("入れ子（children）の中の表も比べる", () => {
    const nested = (): any[] => [{ ...para("s1"), children: [tbl("t9")] }];
    const a = page({ tableMeta: { t9: { noteLinks: { r1: "n1" } } } }, nested());
    const b = page({ tableMeta: { t9: { noteLinks: { r1: "n2" } } } }, nested());
    expect(sum(a, b).tableMetaChanged).toEqual([{ blockId: "t9", fields: ["noteLinks"] }]);
  });

  it("source の深い違いは載り、meta: [] と無しは空", () => {
    const a = page({ tableMeta: { t1: { source: src() } } });
    const b = page({ tableMeta: { t1: { source: src({ options: { startRow: 1, endRow: 20 } }) } } });
    expect(sum(a, b).tableMetaChanged).toEqual([{ blockId: "t1", fields: ["source"] }]);
    const c = page({ tableMeta: { t1: { source: src({ meta: [] }) } } });
    expect(isEmptySummary(sum(a, c))).toBe(true);
    // 後から fileId が入る保存は source の変更
    const d = page({ tableMeta: { t1: { source: src({ fileId: "f1" }) } } });
    expect(sum(a, d).tableMetaChanged).toEqual([{ blockId: "t1", fields: ["source"] }]);
  });

  it("1 つの表で複数の欄が同時に変わる", () => {
    const a = page({ tableMeta: { t1: { caption: "x" } } });
    const b = page({
      tableMeta: { t1: { caption: "x", columns: { 名前: ["note-link"] }, noteLinks: { r1: "n1" }, edgeLabels: { a: { b: "e" } } } },
    });
    expect(sum(a, b).tableMetaChanged).toEqual([{ blockId: "t1", fields: ["columns", "noteLinks", "edgeLabels"] }]);
  });

  it("prevPage が null（初回保存）のときは 2 欄が付かない", () => {
    const s = computeRevisionSummary(
      null,
      page({ tableMeta: { t1: { columns: { 名前: ["note-link"] } } }, mediaInlineLabels: { i1: { label: "tool", entityId: "e" } } }),
    );
    expect(s.mediaLabelsChanged).toBeUndefined();
    expect(s.tableMetaChanged).toBeUndefined();
  });

  it("列名だけの付け替えは空。種類が増えたときは載る", () => {
    const a = page({ tableMeta: { t1: { columns: { "": ["note-link"] } } } });
    const b = page({ tableMeta: { t1: { columns: { 名前: ["note-link"] } } } });
    expect(isEmptySummary(sum(a, b))).toBe(true);
    expect(isEmptySummary(sum(b, a))).toBe(true);
    const c = page({ tableMeta: { t1: { columns: { 名前: ["note-link", "protected"] } } } });
    expect(sum(b, c).tableMetaChanged).toEqual([{ blockId: "t1", fields: ["columns"] }]);
  });
});
