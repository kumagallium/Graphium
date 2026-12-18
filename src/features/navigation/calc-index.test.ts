import { describe, it, expect } from "vitest";
import { buildIndexEntry, INDEX_SCHEMA_VERSION } from "./index-file";
import { generateProvDocument } from "../prov-generator/generator";
import { findNotesUsing, listEntities } from "../prov-graph/entities";
import type { GraphiumDocument } from "../../lib/document-types";

// 計算ブロックで出した値を索引に載せ（v42）、find_notes_using / list_entities で引く

const calc = (id: string, source: string, props: Record<string, unknown> = {}) => ({
  id,
  type: "calc",
  props: { source, results: "", targets: "", name: "", scope: "note", ...props },
  children: [],
});
const table = (id: string) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: [{ cells: [] }] },
  children: [],
});
const chart = (id: string, config: unknown) => ({
  id,
  type: "chart",
  props: { config: JSON.stringify(config), sourceBlockId: "" },
  children: [],
});

function makeDoc(title: string, blocks: any[]): GraphiumDocument {
  return {
    version: 2,
    title,
    createdAt: "2026-12-18T00:00:00.000Z",
    modifiedAt: "2026-12-18T00:00:00.000Z",
    pages: [{ id: "p1", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
  } as unknown as GraphiumDocument;
}

// 上の計算が kappa を作り、下の計算が借りて ZT を出す。ZT は表へ書き戻し、T と ZT をチャートが読む
const ztBlocks = () => [
  table("t-zem"),
  calc("c-fit", ["x = 2", "tmp = x * 3 # 途中", "kappa = tmp + 1 # 熱伝導率"].join("\n")),
  calc(
    "c-zt",
    ["T = 300 # 温度", "S2 = 4", "ZT = S2 * T / kappa # 性能指数"].join("\n"),
    { targets: JSON.stringify({ ZT: { tableBlockId: "t-zem", column: "ZT" } }) },
  ),
  chart("ch", { series: [{ sourceBlockId: "c-zt", xColumn: "T", yColumn: "ZT" }] }),
];

describe("索引の calcValues（v42）", () => {
  it("版は 42 以上", () => {
    expect(INDEX_SCHEMA_VERSION).toBeGreaterThanOrEqual(42);
  });

  it("外へ出た値だけを、変数名・注釈・Entity の id で載せる（途中の値は載せない）", () => {
    const entry = buildIndexEntry("n1", makeDoc("ZT の計算", ztBlocks()));
    const byName = new Map((entry.calcValues ?? []).map((v) => [`${v.blockId}/${v.name}`, v]));
    // 上のブロック: kappa は下が借りたので出る。x と tmp は途中の値
    expect(byName.get("c-fit/kappa")).toEqual({
      blockId: "c-fit",
      name: "kappa",
      label: "熱伝導率",
      entityId: "calcvalue_c-fit_kappa",
    });
    expect(byName.has("c-fit/x")).toBe(false);
    expect(byName.has("c-fit/tmp")).toBe(false);
    // 下のブロック: ZT は結果、T はチャートが読んだ値。S2 は途中の値
    expect(byName.get("c-zt/ZT")?.label).toBe("性能指数");
    expect(byName.get("c-zt/T")?.label).toBe("温度");
    expect(byName.has("c-zt/S2")).toBe(false);
  });

  it("索引の entityId は、来歴の書き出しの Entity の id と一致する", () => {
    const blocks = ztBlocks();
    const entry = buildIndexEntry("n1", makeDoc("ZT の計算", blocks));
    const doc = generateProvDocument({ blocks, labels: new Map(), links: [] });
    const provValues = new Set(
      doc["@graph"].map((n: any) => n["@id"] as string).filter((id) => id.startsWith("calcvalue_")),
    );
    expect(new Set((entry.calcValues ?? []).map((v) => v.entityId))).toEqual(provValues);
  });

  it("計算ブロックが無いノート・式が空の計算ブロックだけのノートでは undefined", () => {
    expect(buildIndexEntry("n0", makeDoc("空", [table("t")])).calcValues).toBeUndefined();
    expect(buildIndexEntry("n0", makeDoc("空", [calc("c", "")])).calcValues).toBeUndefined();
  });
});

describe("find_notes_using / list_entities の calculated", () => {
  const entries = () => [
    buildIndexEntry("n1", makeDoc("試料 A の ZT", ztBlocks())),
    buildIndexEntry("n2", makeDoc("試料 B の ZT", [calc("c", "ZT = 0.8 # 無次元性能指数")])),
    buildIndexEntry("n3", makeDoc("関係ないノート", [calc("c", "y = 1")])),
  ];

  it("変数名で、ZT を出したノートを横断で引く", () => {
    const groups = findNotesUsing(entries(), { text: "ZT", label: "calculated" });
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("calculated");
    expect(groups[0].text).toBe("ZT");
    expect(groups[0].notes.map((n) => n.noteId).sort()).toEqual(["n1", "n2"]);
    expect(groups[0].aliases).toEqual(["性能指数", "無次元性能指数"]);
    expect(groups[0].notes.find((n) => n.noteId === "n1")?.entityIds).toEqual(["calcvalue_c-zt_ZT"]);
  });

  it("行の注釈でも当たる", () => {
    const groups = findNotesUsing(entries(), { text: "熱伝導率" });
    expect(groups.map((g) => `${g.label}:${g.text}`)).toEqual(["calculated:kappa"]);
  });

  it("entityId でも引ける", () => {
    const groups = findNotesUsing(entries(), { entityId: "calcvalue_c-fit_kappa" });
    expect(groups.map((g) => g.text)).toEqual(["kappa"]);
  });

  it("list_entities に calculated として並び、種別で絞れる", () => {
    const all = listEntities(entries(), { label: "calculated" });
    expect(all[0]).toMatchObject({ label: "calculated", text: "ZT", noteCount: 2 });
    expect(all.every((g) => g.label === "calculated")).toBe(true);
    expect(listEntities(entries(), { label: "material" })).toEqual([]);
  });
});
