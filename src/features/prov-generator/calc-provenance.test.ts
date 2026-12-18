import { describe, it, expect } from "vitest";
import { generateProvDocument, extractRelations, isSystemActivity, withoutCalculations } from "./generator";
import { provDocToFlowGraph } from "../network-graph/activity-graph-adapter";
import { t } from "../../i18n";

// 計算ブロック → 計算の来歴（graphium:Calculation）

const cell = (text: string) => ({ type: "tableCell", content: text ? [{ type: "text", text, styles: {} }] : [], props: {} });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
  children: [],
});
const calc = (id: string, source: string, props: Record<string, unknown> = {}) => ({
  id,
  type: "calc",
  props: { source, results: "", targets: "", name: "", scope: "note", ...props },
  children: [],
});
const chart = (id: string, config: unknown) => ({
  id,
  type: "chart",
  props: { config: JSON.stringify(config), sourceBlockId: "" },
  children: [],
});
const heading = (id: string, text: string) => ({
  id,
  type: "heading",
  props: { level: 2 },
  content: [{ type: "text", text, styles: {} }],
  children: [],
});

const measured = table("t1", [
  ["試料", "温度", "α"],
  ["A", "300", "1.2"],
  ["B", "400", "1.1"],
]);

function generate(blocks: any[], captions: Record<string, string> = {}, labels = new Map<string, string>(), links: any[] = []) {
  return generateProvDocument({ blocks, labels, links, getTableCaption: (id) => captions[id] ?? "" });
}

const byId = (doc: any, id: string) => doc["@graph"].find((n: any) => n["@id"] === id);

describe("計算ブロックの来歴", () => {
  it("計算 1 つが Activity になり、読んだ表を使い、結果を作る（式は属性に）", () => {
    const blocks = [
      measured,
      calc("c1", ['T = col("測定", "温度")', 'a = col("測定", "α")', "k = a * T # 熱伝導率"].join("\n"), { name: "熱伝導率の計算" }),
    ];
    const doc = generate(blocks, { t1: "測定" });
    const act = byId(doc, "calc_c1");
    expect(act["@type"]).toBe("prov:Activity");
    expect(act["prov:type"]).toBe("graphium:Calculation");
    expect(act["rdfs:label"]).toBe("熱伝導率の計算");
    expect(act["graphium:expression"]).toContain("k = a * T");
    expect(isSystemActivity(act)).toBe(true);

    const rels = extractRelations(doc);
    expect(rels).toContainEqual(expect.objectContaining({ "@type": "prov:used", from: "calc_c1", to: "block_t1" }));
    // 表の Entity は表の名前で呼ぶ（ブロック id の頭にしない）
    expect(byId(doc, "block_t1")["rdfs:label"]).toBe("測定");

    const k = byId(doc, "calcvalue_c1_k");
    expect(k["@type"]).toBe("prov:Entity");
    expect(k["rdfs:label"]).toBe("熱伝導率");
    expect(k["graphium:variable"]).toBe("k");
    expect(rels).toContainEqual(expect.objectContaining({ "@type": "prov:wasGeneratedBy", from: "calcvalue_c1_k", to: "calc_c1" }));
    // 途中の値（T・a）は Entity にしない
    expect(byId(doc, "calcvalue_c1_T")).toBeUndefined();
    expect(byId(doc, "calcvalue_c1_a")).toBeUndefined();
  });

  it("無名の表は自動名（表 1）で引き当てる。知らない表の名前は線を引かない", () => {
    // 自動名は画面の言語に従う（計算ブロックも同じ名前で表を読む）
    const auto = t("tableMeta.autoName", { n: "1" });
    const doc = generate([measured, calc("c1", `x = sum(col("${auto}", "温度"))\ny = col("どこにもない", "a")`)]);
    const rels = extractRelations(doc).filter((r) => r.from === "calc_c1" && r["@type"] === "prov:used");
    expect(rels.map((r) => r.to)).toEqual(["block_t1"]);
  });

  it("上の計算から借りた値は、上の Activity が作った Entity を使う", () => {
    const doc = generate([calc("c1", "a = 2 # 係数\nb = a * 3"), calc("c2", "y = a + 1")]);
    const rels = extractRelations(doc);
    expect(byId(doc, "calcvalue_c1_a")["rdfs:label"]).toBe("係数");
    expect(rels).toContainEqual(expect.objectContaining({ "@type": "prov:wasGeneratedBy", from: "calcvalue_c1_a", to: "calc_c1" }));
    expect(rels).toContainEqual(expect.objectContaining({ "@type": "prov:used", from: "calc_c2", to: "calcvalue_c1_a" }));
    // c1 の結果（b）と c2 の結果（y）も出る
    expect(byId(doc, "calcvalue_c1_b")).toBeDefined();
    expect(byId(doc, "calcvalue_c2_y")).toBeDefined();
  });

  it("書き戻した値は Entity になり、書き戻したあとの表の版がそこから派生する（元の表の改めた版）", () => {
    const targets = JSON.stringify({ w: { tableBlockId: "t2", column: "質量" } });
    const doc = generate([
      calc("c1", "w = 5 * 2\nz = w + 1", { targets }),
      table("t2", [["試料", "質量"], ["A", ""]]),
    ]);
    const rels = extractRelations(doc);
    expect(byId(doc, "calcvalue_c1_w")).toBeDefined();
    expect(rels).toContainEqual(expect.objectContaining({ "@type": "prov:wasDerivedFrom", from: "calctable_t2", to: "calcvalue_c1_w" }));
    expect(rels).toContainEqual(
      expect.objectContaining({ "@type": "prov:wasDerivedFrom", from: "calctable_t2", to: "block_t2", linkType: "revision_of" }),
    );
    expect(byId(doc, "calctable_t2")["prov:wasRevisionOf"]).toEqual([{ "@id": "block_t2" }]);
    // 元の表は値から派生しない（読んだ表と書いた表を分けるので、輪にならない）
    expect(rels.some((r: any) => r.from === "block_t2" && r.to === "calcvalue_c1_w")).toBe(false);
  });

  it("表 → 計算 → 表 → チャート: 書き戻した表を描いたチャートは、書き戻したあとの版から派生する", () => {
    const doc = generate(
      [
        table("t1", [["温度", "ZT"], ["300", ""], ["400", ""]]),
        calc("c1", 'T = col("測定", "温度")\nZT = T / 1000', {
          targets: JSON.stringify({ ZT: { tableBlockId: "t1", column: "ZT" } }),
        }),
        chart("ch1", { caption: "ZT の温度依存", series: [{ sourceBlockId: "t1", xColumn: "温度", yColumn: "ZT" }] }),
      ],
      { t1: "測定" },
    );
    const chain = extractRelations(doc).map((r: any) => `${r.from} ${r["@type"]} ${r.to}`);
    expect(chain).toEqual(
      expect.arrayContaining([
        "calc_c1 prov:used block_t1",
        "calcvalue_c1_ZT prov:wasGeneratedBy calc_c1",
        "calctable_t1 prov:wasDerivedFrom calcvalue_c1_ZT",
        "calctable_t1 prov:wasDerivedFrom block_t1",
        "block_ch1 prov:wasDerivedFrom calctable_t1",
      ]),
    );
    expect(byId(doc, "calctable_t1")["rdfs:label"]).toBe("測定 (after the calculation)");
    expect(byId(doc, "block_ch1")["rdfs:label"]).toBe("ZT の温度依存");
    // 印刷の図では、計算のためだけの流れ（書き戻したあとの版・それを描いたチャート）は消える
    expect(withoutCalculations(doc)["@graph"]).toEqual([]);
  });

  it("書き戻していない表を描いたチャートは、これまでどおり来歴に出さない", () => {
    const doc = generate([
      table("t1", [["温度", "ZT"], ["300", "0.3"]]),
      chart("ch1", { caption: "図", series: [{ sourceBlockId: "t1", xColumn: "温度", yColumn: "ZT" }] }),
    ]);
    expect(byId(doc, "block_ch1")).toBeUndefined();
  });

  it("チャートが読んだ値は Entity になり、チャートはそこから派生する（名前はチャートのキャプション）", () => {
    const doc = generate([
      calc("c1", "T = [300, 400]\nmid = T * 2\nZT = mid / 100"),
      chart("ch1", { caption: "ZT の温度依存", series: [{ sourceBlockId: "c1", xColumn: "T", yColumn: "ZT" }] }),
    ]);
    const rels = extractRelations(doc);
    // x 軸に使った途中の値（T）も、チャートが読んだので外へ出た値になる
    expect(byId(doc, "calcvalue_c1_T")).toBeDefined();
    expect(byId(doc, "calcvalue_c1_mid")).toBeUndefined();
    expect(byId(doc, "block_ch1")["rdfs:label"]).toBe("ZT の温度依存");
    expect(rels).toContainEqual(expect.objectContaining({ "@type": "prov:wasDerivedFrom", from: "block_ch1", to: "calcvalue_c1_ZT" }));
    expect(rels).toContainEqual(expect.objectContaining({ "@type": "prov:wasDerivedFrom", from: "block_ch1", to: "calcvalue_c1_T" }));
  });

  it("式が空の計算ブロックは何も出さない", () => {
    const doc = generate([calc("c1", "")]);
    expect(doc["@graph"].some((n: any) => String(n["@id"]).includes("c1"))).toBe(false);
  });

  it("工程グラフ（ステップのフロー）には計算も値も出ず、書き戻し先の表へ引いたリンクは残る", () => {
    const targets = JSON.stringify({ w: { tableBlockId: "t2", column: "質量" } });
    const blocks = [
      heading("h1", "秤量"),
      calc("c1", "w = 5 * 2", { targets }),
      table("t2", [["試料", "質量"], ["A", ""]]),
      heading("h2", "焼成"),
      { id: "p1", type: "paragraph", props: {}, content: [{ type: "text", text: "焼いた試料", styles: {} }], children: [] },
    ];
    const labels = new Map([["h1", "procedure"], ["h2", "procedure"], ["p1", "output"]]);
    const links = [{ id: "l1", sourceBlockId: "p1", targetBlockId: "t2", type: "derived_from", layer: "prov", createdBy: "human" }];
    const doc = generate(blocks, {}, labels, links);
    const flow = provDocToFlowGraph(doc);
    expect(flow.steps.map((s) => s.name)).toEqual(["秤量", "焼成"]);
    expect(flow.entities.some((e) => e.id.startsWith("calcvalue_"))).toBe(false);
    // 計算が作った値 → 表 の派生は出さないが、利用者が表へ引いた派生は残る
    expect(flow.edges.some((e) => e.source.startsWith("calcvalue_"))).toBe(false);
    expect(flow.edges.some((e) => e.kind === "derived" && e.target.endsWith("p1"))).toBe(true);
  });

  it("印刷の図に使う withoutCalculations: 計算だけのノートは空になり、利用者の線が残るものは残す", () => {
    const only = generate([
      measured,
      calc("c1", 'k = col("測定", "α") * 2'),
      chart("ch1", { series: [{ sourceBlockId: "c1", xColumn: "", yColumn: "k" }] }),
    ], { t1: "測定" });
    expect(only["@graph"].length).toBeGreaterThan(0);
    expect(withoutCalculations(only)["@graph"]).toEqual([]);

    const targets = JSON.stringify({ w: { tableBlockId: "t2", column: "質量" } });
    const mixed = generate(
      [
        heading("h1", "秤量"),
        calc("c1", "w = 5 * 2", { targets }),
        table("t2", [["試料", "質量"], ["A", ""]]),
        { id: "p1", type: "paragraph", props: {}, content: [{ type: "text", text: "焼いた試料", styles: {} }], children: [] },
      ],
      {},
      new Map([["h1", "procedure"], ["p1", "output"]]),
      [{ id: "l1", sourceBlockId: "p1", targetBlockId: "t2", type: "derived_from", layer: "prov", createdBy: "human" }],
    );
    const printed = withoutCalculations(mixed);
    const ids = printed["@graph"].map((n: any) => n["@id"]);
    expect(ids.some((id: string) => id.startsWith("calc"))).toBe(false);
    // 利用者が表へ引いた派生の先（block_t2）は残り、計算への線だけが外れる
    expect(ids).toContain("block_t2");
    expect(extractRelations(printed).some((r) => r.to.startsWith("calc") || r.from.startsWith("calc"))).toBe(false);
    // 計算の無いノートはそのまま返す
    const plain = generate([measured]);
    expect(withoutCalculations(plain)).toBe(plain);
  });

  describe("手順の来歴とのつながり（同じ表を指すときだけつながる）", () => {
    const relsOf = (doc: any) =>
      extractRelations(doc).map((r: any) => `${r.from} ${r["@type"]} ${r.to}`);
    const ztCalc = () =>
      calc("c1", ['T = col("測定", "温度")', "ZT = T * 2"].join("\n"), {
        targets: JSON.stringify({ ZT: { tableBlockId: "t1", column: "ZT" } }),
      });

    it("手順の出力にした表（2 行以上）: 計算は行の Entity を使い、書き戻しも行に付く", () => {
      const doc = generate(
        [heading("h1", "測る"), measured, ztCalc()],
        { t1: "測定" },
        new Map([["h1", "procedure"], ["t1", "output"]]),
      );
      const rels = relsOf(doc);
      expect(rels).toContain("result_t1_A prov:wasGeneratedBy activity_h1");
      expect(rels).toContain("calc_c1 prov:used result_t1_A");
      expect(rels).toContain("calc_c1 prov:used result_t1_B");
      expect(rels).toContain("calctable_t1 prov:wasDerivedFrom calcvalue_c1_ZT");
      // 書き戻したあとの版は、手順が作った行（元の表）を改めたもの
      expect(rels).toContain("calctable_t1 prov:wasDerivedFrom result_t1_B");
      // 合成の block_t1 には落ちない（落ちると手順と別の島になる）
      expect(byId(doc, "block_t1")).toBeUndefined();
    });

    it("手順の出力にした表（1 行）: その 1 つの Entity につながる", () => {
      const doc = generate(
        [heading("h1", "測る"), table("t1", [["試料", "温度"], ["A", "300"]]), ztCalc()],
        { t1: "測定" },
        new Map([["h1", "procedure"], ["t1", "output"]]),
      );
      const rels = relsOf(doc);
      expect(rels).toContain("calc_c1 prov:used result_t1_A");
      expect(rels).toContain("result_t1_A prov:wasGeneratedBy activity_h1");
    });

    it("ラベルの無い表: 合成の表の Entity につながり、手順とはつながらない", () => {
      const doc = generate([heading("h1", "測る"), measured, ztCalc()], { t1: "測定" }, new Map([["h1", "procedure"]]));
      const rels = relsOf(doc);
      expect(rels).toContain("calc_c1 prov:used block_t1");
      expect(rels.some((r) => r.startsWith("block_t1 prov:wasGeneratedBy"))).toBe(false);
    });

    it("つながっても、ステップの図には計算も値も出ない", () => {
      const doc = generate(
        [heading("h1", "測る"), measured, ztCalc()],
        { t1: "測定" },
        new Map([["h1", "procedure"], ["t1", "output"]]),
      );
      const flow = provDocToFlowGraph(doc);
      expect(flow.steps.map((s) => s.name)).toEqual(["測る"]);
      expect(flow.entities.some((e) => e.id.startsWith("calc"))).toBe(false);
      expect(flow.edges.some((e) => e.source.startsWith("calc") || e.target.startsWith("calc"))).toBe(false);
    });
  });
});
