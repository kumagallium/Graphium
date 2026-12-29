import { describe, it, expect } from "vitest";
import {
  provDocToStepGraph,
  provDocToFlowGraph,
  computeStepDistinguishers,
  splitAttrLabel,
} from "./activity-graph-adapter";
import type { ProvJsonLd } from "../prov-generator/generator";

// 関係は node に埋め込まれる（prov:used は消費 activity 側 / prov:wasGeneratedBy は output entity 側）
function makeDoc(graph: any[]): ProvJsonLd {
  return { "@graph": graph } as unknown as ProvJsonLd;
}

describe("provDocToStepGraph", () => {
  it("output 経由の手順依存を A → B に畳む（output ノードは作らない）", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "切る", "graphium:blockId": "blkA" },
      {
        "@id": "activity_B",
        "@type": "prov:Activity",
        "rdfs:label": "炒める",
        "graphium:blockId": "blkB",
        "prov:used": [{ "@id": "out_A" }],
      },
      {
        "@id": "out_A",
        "@type": "prov:Entity",
        "rdfs:label": "切ったもの",
        "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
      },
    ]);

    const { activities, steps } = provDocToStepGraph(doc);
    expect(activities).toHaveLength(2);
    expect(activities[0]).toMatchObject({ id: "blkA", name: "切る" });
    expect(activities[1]).toMatchObject({ id: "blkB", name: "炒める" });
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ from: "blkA", to: "blkB" });
    // 他手順の output はエッジで表現され、B の inputs チップには載せない
    expect(activities[1].inputs).toEqual([]);
    // A の明示 output はカードに載る
    expect(activities[0].outputs).toEqual([{ label: "切ったもの", kind: "output" }]);
  });

  it("生成されていない入力 entity（材料/ツール）は手順依存にせず inputs に載せる", () => {
    const doc = makeDoc([
      {
        "@id": "activity_A",
        "@type": "prov:Activity",
        "rdfs:label": "炒める",
        "graphium:blockId": "blkA",
        "prov:used": [{ "@id": "mat_onion" }, { "@id": "tool_pan" }],
      },
      { "@id": "mat_onion", "@type": "prov:Entity", "rdfs:label": "玉ねぎ" },
      { "@id": "tool_pan", "@type": "prov:Entity", "rdfs:label": "フライパン", "graphium:entityType": "tool" },
    ]);

    const { activities, steps } = provDocToStepGraph(doc);
    expect(activities).toHaveLength(1);
    expect(steps).toHaveLength(0);
    expect(activities[0].inputs).toEqual([
      { label: "玉ねぎ", kind: "material" },
      { label: "フライパン", kind: "tool" },
    ]);
  });

  it("informed_by desugar の合成プレースホルダは inputs にも outputs にも載せない", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "A", "graphium:blockId": "blkA" },
      {
        "@id": "activity_B",
        "@type": "prov:Activity",
        "rdfs:label": "B",
        "graphium:blockId": "blkB",
        "prov:used": [{ "@id": "result_synthetic_blkA" }],
      },
      {
        "@id": "result_synthetic_blkA",
        "@type": "prov:Entity",
        "rdfs:label": "A の結果",
        "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
      },
    ]);

    const { activities, steps } = provDocToStepGraph(doc);
    // 手順エッジには畳む
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ from: "blkA", to: "blkB" });
    // カードには出さない
    expect(activities[0].outputs).toEqual([]);
    expect(activities[1].inputs).toEqual([]);
  });

  it("Activity 直属の graphium:* とattributes をパラメータ行として抽出する", () => {
    const doc = makeDoc([
      {
        "@id": "activity_A",
        "@type": "prov:Activity",
        "rdfs:label": "焼成",
        "graphium:blockId": "blkA",
        "graphium:temperature": "900C",
        "graphium:phase": "result", // 予約キーは除外
        "graphium:attributes": [
          { "rdfs:label": "2h", "graphium:entityId": "ent_attribute_time" },
          { "rdfs:label": "Ar 雰囲気" }, // entityId 無し（テーブル由来など）は表示のみ
        ],
      },
    ]);

    const { activities } = provDocToStepGraph(doc);
    expect(activities[0].params).toEqual([
      { label: "temperature: 900C" },
      { label: "2h", entityId: "ent_attribute_time" },
      { label: "Ar 雰囲気" },
    ]);
  });

  it("インライン span 由来の Entity は entityId を復元し、それ以外は undefined", () => {
    const doc = makeDoc([
      {
        "@id": "activity_A",
        "@type": "prov:Activity",
        "rdfs:label": "混合",
        "graphium:blockId": "blkA",
        "prov:used": [{ "@id": "inline_material_ent_material_cu" }, { "@id": "row_table_1" }],
      },
      { "@id": "inline_material_ent_material_cu", "@type": "prov:Entity", "rdfs:label": "Cu粉末" },
      { "@id": "row_table_1", "@type": "prov:Entity", "rdfs:label": "表の行" },
      {
        "@id": "inline_output_ent_output_mix",
        "@type": "prov:Entity",
        "rdfs:label": "混合粉",
        "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
      },
    ]);

    const { activities } = provDocToStepGraph(doc);
    expect(activities[0].inputs).toEqual([
      { label: "Cu粉末", kind: "material", entityId: "ent_material_cu" },
      { label: "表の行", kind: "material" },
    ]);
    expect(activities[0].outputs).toEqual([
      { label: "混合粉", kind: "output", entityId: "ent_output_mix" },
    ]);
  });

  it("1 つの output が複数手順に使われると手順依存が fan-out する", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "切る", "graphium:blockId": "blkA" },
      {
        "@id": "activity_B",
        "@type": "prov:Activity",
        "rdfs:label": "炒める",
        "graphium:blockId": "blkB",
        "prov:used": [{ "@id": "out_A" }],
      },
      {
        "@id": "activity_C",
        "@type": "prov:Activity",
        "rdfs:label": "煮込む",
        "graphium:blockId": "blkC",
        "prov:used": [{ "@id": "out_A" }],
      },
      {
        "@id": "out_A",
        "@type": "prov:Entity",
        "rdfs:label": "切ったもの",
        "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
      },
    ]);

    const { steps } = provDocToStepGraph(doc);
    expect(steps.map((s) => `${s.from}->${s.to}`).sort()).toEqual(["blkA->blkB", "blkA->blkC"]);
  });

  it("同じ A→B が複数 output 経由でも 1 本に重複排除する", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "A", "graphium:blockId": "blkA" },
      {
        "@id": "activity_B",
        "@type": "prov:Activity",
        "rdfs:label": "B",
        "graphium:blockId": "blkB",
        "prov:used": [{ "@id": "o1" }, { "@id": "o2" }],
      },
      { "@id": "o1", "@type": "prov:Entity", "rdfs:label": "o1", "prov:wasGeneratedBy": [{ "@id": "activity_A" }] },
      { "@id": "o2", "@type": "prov:Entity", "rdfs:label": "o2", "prov:wasGeneratedBy": [{ "@id": "activity_A" }] },
    ]);

    const { steps } = provDocToStepGraph(doc);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ from: "blkA", to: "blkB" });
  });

  it("null / 空ドキュメントは空を返す", () => {
    expect(provDocToStepGraph(null)).toEqual({ activities: [], steps: [] });
    expect(provDocToStepGraph(makeDoc([]))).toEqual({ activities: [], steps: [] });
  });
});

describe("provDocToFlowGraph（F 案: Entity 独立ノード）", () => {
  it("出力ごとに独立ノードになり、分岐が used/generates エッジで区別される", () => {
    const doc = makeDoc([
      { "@id": "activity_mix", "@type": "prov:Activity", "rdfs:label": "混合・分割", "graphium:blockId": "blk-mix" },
      {
        "@id": "activity_fire",
        "@type": "prov:Activity",
        "rdfs:label": "焼成",
        "graphium:blockId": "blk-fire",
        "prov:used": [{ "@id": "inline_material_ent_a2" }],
      },
      {
        "@id": "inline_output_ent_a",
        "@type": "prov:Entity",
        "rdfs:label": "バッチA",
        "prov:wasGeneratedBy": [{ "@id": "activity_mix" }],
      },
      {
        "@id": "inline_output_ent_b",
        "@type": "prov:Entity",
        "rdfs:label": "バッチB",
        "prov:wasGeneratedBy": [{ "@id": "activity_mix" }],
      },
      { "@id": "inline_material_ent_a2", "@type": "prov:Entity", "rdfs:label": "バッチA（別Entity）" },
    ]);

    const { steps, entities, edges } = provDocToFlowGraph(doc);
    expect(steps.map((s) => s.id).sort()).toEqual(["blk-fire", "blk-mix"]);
    // 出力 2 つ + 材料 1 つがそれぞれノード
    expect(entities.map((e) => `${e.kind}:${e.label}`).sort()).toEqual([
      "material:バッチA（別Entity）",
      "output:バッチA",
      "output:バッチB",
    ]);
    expect(edges.map((e) => `${e.kind}:${e.source}->${e.target}`).sort()).toEqual([
      "gen:blk-mix->inline_output_ent_a".replace("gen:", "generates:"),
      "generates:blk-mix->inline_output_ent_b",
      "used:inline_material_ent_a2->blk-fire",
    ].sort());
  });

  it("synthetic はノードにせず orderOnly エッジ（step→step）に畳む", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "乾燥", "graphium:blockId": "blkA" },
      {
        "@id": "activity_B",
        "@type": "prov:Activity",
        "rdfs:label": "計量",
        "graphium:blockId": "blkB",
        "prov:used": [{ "@id": "result_synthetic_blkA" }],
      },
      {
        "@id": "result_synthetic_blkA",
        "@type": "prov:Entity",
        "rdfs:label": "乾燥 の結果",
        "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
      },
    ]);

    const { entities, edges } = provDocToFlowGraph(doc);
    expect(entities).toHaveLength(0);
    expect(edges).toEqual([
      { id: "order-blkA->blkB", kind: "orderOnly", source: "blkA", target: "blkB" },
    ]);
  });

  it("Entity の属性（graphium:* 列と従属 attribute）を attrs に載せる", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "混合", "graphium:blockId": "blkA", "prov:used": [{ "@id": "entity_tbl_Cu" }, { "@id": "inline_material_ent_zn" }] },
      {
        "@id": "entity_tbl_Cu",
        "@type": "prov:Entity",
        "rdfs:label": "Cu粉末",
        "graphium:purity": "99.9%",
        "graphium:mass": "7g",
      },
      {
        "@id": "inline_material_ent_zn",
        "@type": "prov:Entity",
        "rdfs:label": "Zn粉末",
        "graphium:attributes": [{ "rdfs:label": "純度: 99%", "graphium:entityId": "ent_attr_p" }],
      },
    ]);

    const { entities } = provDocToFlowGraph(doc);
    const cu = entities.find((e) => e.label === "Cu粉末")!;
    expect(cu.attrs).toEqual([{ label: "purity: 99.9%" }, { label: "mass: 7g" }]);
    expect(cu.entityId).toBeUndefined(); // テーブル行由来は本文 span 編集不可
    const zn = entities.find((e) => e.label === "Zn粉末")!;
    expect(zn.entityId).toBe("ent_zn");
    expect(zn.attrs).toEqual([{ label: "純度: 99%", entityId: "ent_attr_p" }]);
  });

  it("同一 Entity が生成され使われる場合は 1 ノードで両エッジを持つ（unification 済み）", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "A", "graphium:blockId": "blkA" },
      {
        "@id": "activity_B",
        "@type": "prov:Activity",
        "rdfs:label": "B",
        "graphium:blockId": "blkB",
        "prov:used": [{ "@id": "inline_output_ent_x" }],
      },
      {
        "@id": "inline_output_ent_x",
        "@type": "prov:Entity",
        "rdfs:label": "中間体",
        "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
      },
    ]);

    const { entities, edges } = provDocToFlowGraph(doc);
    expect(entities).toHaveLength(1);
    expect(entities[0].kind).toBe("output");
    expect(edges.map((e) => `${e.kind}:${e.source}->${e.target}`).sort()).toEqual([
      "generates:blkA->inline_output_ent_x",
      "used:inline_output_ent_x->blkB",
    ]);
  });

  it("null は空を返す", () => {
    expect(provDocToFlowGraph(null)).toEqual({ steps: [], entities: [], edges: [] });
  });
});

describe("provDocToFlowGraph — prov:wasDerivedFrom（derived エッジ、#754）", () => {
  it("wasDerivedFrom を derived エッジに変換する（source=派生元 / target=派生した側）", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "A", "graphium:blockId": "blkA" },
      {
        "@id": "inline_output_ent_origin",
        "@type": "prov:Entity",
        "rdfs:label": "元試料",
        "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
      },
      {
        "@id": "inline_output_ent_derived",
        "@type": "prov:Entity",
        "rdfs:label": "派生試料",
        // from=派生した側（derived）, to=派生元（origin）
        "prov:wasDerivedFrom": [{ "@id": "inline_output_ent_origin" }],
      },
    ]);

    const { edges } = provDocToFlowGraph(doc);
    expect(edges).toContainEqual({
      id: "derived-inline_output_ent_origin->inline_output_ent_derived",
      kind: "derived",
      source: "inline_output_ent_origin",
      target: "inline_output_ent_derived",
    });
  });

  it("graphium:linkType 付きの wasDerivedFrom は FlowEdge.linkType に伝播する（reproduction_of 等の色分け用）", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "A", "graphium:blockId": "blkA" },
      {
        "@id": "inline_output_ent_origin",
        "@type": "prov:Entity",
        "rdfs:label": "先行研究",
        "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
      },
      {
        "@id": "inline_output_ent_repro",
        "@type": "prov:Entity",
        "rdfs:label": "再現実験",
        "prov:wasDerivedFrom": [{ "@id": "inline_output_ent_origin", "graphium:linkType": "reproduction_of" }],
      },
    ]);

    const { edges } = provDocToFlowGraph(doc);
    const edge = edges.find((e) => e.kind === "derived");
    expect(edge?.linkType).toBe("reproduction_of");
  });

  it("graphium:linkType 無しの wasDerivedFrom は FlowEdge.linkType が undefined のまま（derived_from 由来）", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "A", "graphium:blockId": "blkA" },
      {
        "@id": "inline_output_ent_origin",
        "@type": "prov:Entity",
        "rdfs:label": "元試料",
        "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
      },
      {
        "@id": "inline_output_ent_derived",
        "@type": "prov:Entity",
        "rdfs:label": "派生試料",
        "prov:wasDerivedFrom": [{ "@id": "inline_output_ent_origin" }],
      },
    ]);

    const { edges } = provDocToFlowGraph(doc);
    const edge = edges.find((e) => e.kind === "derived");
    expect(edge?.linkType).toBeUndefined();
  });

  it("端点 Entity が used/generates に登場しない場合は block kind で合成ノードを追加する", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "A", "graphium:blockId": "blkA" },
      { "@id": "activity_B", "@type": "prov:Activity", "rdfs:label": "B", "graphium:blockId": "blkB" },
      // ラベル無し段落から合成された Entity（generator.ts の ensureBlockEntity 相当）
      { "@id": "block_blkA", "@type": "prov:Entity", "rdfs:label": "ある操作をした" },
      {
        "@id": "block_blkB",
        "@type": "prov:Entity",
        "rdfs:label": "別の操作をした",
        "prov:wasDerivedFrom": [{ "@id": "block_blkA" }],
      },
    ]);

    const { entities, edges } = provDocToFlowGraph(doc);
    expect(entities.map((e) => `${e.kind}:${e.label}`).sort()).toEqual([
      "block:ある操作をした",
      "block:別の操作をした",
    ]);
    expect(edges).toContainEqual({
      id: "derived-block_blkA->block_blkB",
      kind: "derived",
      source: "block_blkA",
      target: "block_blkB",
    });
  });

  it("synthetic（result_synthetic_*）が端点になる場合はノードもエッジも作らない", () => {
    const doc = makeDoc([
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "A", "graphium:blockId": "blkA" },
      {
        "@id": "result_synthetic_blkA",
        "@type": "prov:Entity",
        "rdfs:label": "A の結果",
        "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
        "prov:wasDerivedFrom": [{ "@id": "block_other" }],
      },
      { "@id": "block_other", "@type": "prov:Entity", "rdfs:label": "他の何か" },
    ]);

    const { entities, edges } = provDocToFlowGraph(doc);
    expect(entities.some((e) => e.id === "result_synthetic_blkA")).toBe(false);
    expect(edges.some((e) => e.kind === "derived")).toBe(false);
  });

  it("既存の used/generates エッジ・ノード数は wasDerivedFrom の有無に影響されない", () => {
    const baseGraph = [
      { "@id": "activity_A", "@type": "prov:Activity", "rdfs:label": "A", "graphium:blockId": "blkA" },
      {
        "@id": "activity_B",
        "@type": "prov:Activity",
        "rdfs:label": "B",
        "graphium:blockId": "blkB",
        "prov:used": [{ "@id": "inline_output_ent_x" }],
      },
      {
        "@id": "inline_output_ent_x",
        "@type": "prov:Entity",
        "rdfs:label": "中間体",
        "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
      },
    ];
    const without = provDocToFlowGraph(makeDoc(baseGraph));
    const withDerived = provDocToFlowGraph(
      makeDoc([
        ...baseGraph,
        { "@id": "block_extra", "@type": "prov:Entity", "rdfs:label": "追加ノート" },
        {
          "@id": "inline_output_ent_x",
          "@type": "prov:Entity",
          "rdfs:label": "中間体",
          "prov:wasGeneratedBy": [{ "@id": "activity_A" }],
          "prov:wasDerivedFrom": [{ "@id": "block_extra" }],
        },
      ]),
    );
    const usedGenEdges = (g: typeof without) => g.edges.filter((e) => e.kind !== "derived");
    expect(usedGenEdges(withDerived)).toEqual(usedGenEdges(without));
    expect(withDerived.entities.filter((e) => e.kind !== "block")).toEqual(without.entities);
  });
});

describe("テーブル行の tableRef", () => {
  const doc = (nodes: any[]) => ({ "@context": {}, "@graph": nodes }) as any;

  it("output ラベルの表の行（result_<blockId>_<行名>）も編集可能な行として扱う", () => {
    const g = provDocToFlowGraph(
      doc([
        { "@id": "activity_s1", "@type": "prov:Activity", "rdfs:label": "焼成", "graphium:blockId": "s1" },
        {
          "@id": "result_tbl-1_バッチA",
          "@type": "prov:Entity",
          "rdfs:label": "バッチA",
          "graphium:blockId": "tbl-1",
          "prov:wasGeneratedBy": [{ "@id": "activity_s1" }],
        },
      ]),
    );
    const row = g.entities.find((e) => e.label === "バッチA");
    expect(row?.tableRef).toEqual({ blockId: "tbl-1", rowName: "バッチA" });
  });

  it("PROV の tableRowId を FlowEntity へ転写する", () => {
    const g = provDocToFlowGraph(
      doc([
        { "@id": "activity_s1", "@type": "prov:Activity", "rdfs:label": "焼成", "graphium:blockId": "s1" },
        {
          "@id": "result_tbl-1_バッチA",
          "@type": "prov:Entity",
          "rdfs:label": "バッチA",
          "graphium:blockId": "tbl-1",
          "graphium:tableRowId": "row_batch_a",
          "prov:wasGeneratedBy": [{ "@id": "activity_s1" }],
        },
      ]),
    );
    expect(g.entities[0]).toMatchObject({
      rowIdentity: "row_batch_a",
      tableRef: { blockId: "tbl-1", rowName: "バッチA" },
    });
  });

  it("output ラベルの段落（result_<blockId>）は表の行ではないので tableRef を持たない", () => {
    const g = provDocToFlowGraph(
      doc([
        { "@id": "activity_s1", "@type": "prov:Activity", "rdfs:label": "焼成", "graphium:blockId": "s1" },
        {
          "@id": "result_p1",
          "@type": "prov:Entity",
          "rdfs:label": "焼結体",
          "graphium:blockId": "p1",
          "prov:wasGeneratedBy": [{ "@id": "activity_s1" }],
        },
      ]),
    );
    expect(g.entities.find((e) => e.label === "焼結体")?.tableRef).toBeUndefined();
  });

  it("「〜の結果」placeholder は tableRef を持たない", () => {
    const g = provDocToFlowGraph(
      doc([
        { "@id": "activity_s1", "@type": "prov:Activity", "rdfs:label": "焼成", "graphium:blockId": "s1" },
        {
          "@id": "result_synthetic_s1",
          "@type": "prov:Entity",
          "rdfs:label": "焼成 の結果",
          "graphium:blockId": "s1",
          "prov:wasGeneratedBy": [{ "@id": "activity_s1" }],
        },
      ]),
    );
    expect(g.entities.find((e) => e.label.includes("の結果"))?.tableRef).toBeUndefined();
  });
});

describe("computeStepDistinguishers — 同名ステップの見分け", () => {
  const step = (id: string, name: string, params: string[]) => ({
    id,
    name,
    params: params.map((label) => ({ label })),
  });

  it("値が割れているパラメータだけを返す（全員同じ値は返さない）", () => {
    const d = computeStepDistinguishers([
      step("a", "ボールミリング", ["rpm: 300", "time: 1 h"]),
      step("b", "ボールミリング", ["rpm: 300", "time: 3 h"]),
    ]);
    expect(d.get("a")).toEqual(["time: 1 h"]);
    expect(d.get("b")).toEqual(["time: 3 h"]);
  });

  it("同名の兄弟がいなければ何も返さない", () => {
    const d = computeStepDistinguishers([
      step("a", "粉砕", ["time: 1 h"]),
      step("b", "焼結", ["time: 3 h"]),
    ]);
    expect(d.size).toBe(0);
  });

  it("片方にしか無いパラメータも区別に使う", () => {
    const d = computeStepDistinguishers([
      step("a", "焼成", ["atmosphere: Ar"]),
      step("b", "焼成", []),
    ]);
    expect(d.get("a")).toEqual(["atmosphere: Ar"]);
    expect(d.get("b")).toBeUndefined();
  });

  it("表記揺れ（823 K と 823K）は同じ値として扱う", () => {
    const d = computeStepDistinguishers([
      step("a", "熱圧成形", ["temperature: 823 K"]),
      step("b", "熱圧成形", ["temperature: 823K"]),
    ]);
    expect(d.size).toBe(0);
  });

  it("割れているキーが多くても上限で切る", () => {
    const d = computeStepDistinguishers([
      step("a", "処理", ["k1: 1", "k2: 2", "k3: 3"]),
      step("b", "処理", ["k1: 9", "k2: 8", "k3: 7"]),
    ]);
    expect(d.get("a")).toEqual(["k1: 1", "k2: 2"]);
  });

  it("キーを持たないパラメータは区別に使わない", () => {
    const d = computeStepDistinguishers([
      step("a", "粉砕", ["粗く"]),
      step("b", "粉砕", ["細かく"]),
    ]);
    expect(d.size).toBe(0);
  });

  it("段階（stage）付きパラメータは段階ごとに比較し、後の段階の違いも見分けに使う", () => {
    const stageStep = (id: string, name: string, temps: number[]) => ({
      id,
      name,
      params: temps.map((v, i) => ({ label: `temperature: ${v}`, stage: i + 1 })),
    });
    // 段階 1 は両者とも同じ値。段階 2 だけ違う — stage を無視すると
    // key の 2 回目以降の出現が map に上書きされず消え、この違いを見分けられない。
    const d = computeStepDistinguishers([
      stageStep("a", "撹拌", [100, 200]),
      stageStep("b", "撹拌", [100, 150]),
    ]);
    expect(d.get("a")).toEqual(["temperature: 200"]);
    expect(d.get("b")).toEqual(["temperature: 150"]);
  });
});

describe("段階（stage）行 — provDocToStepGraph", () => {
  it("段階子は独立した activities にならず、段階順に親 1 件へ畳まれる", () => {
    const doc = makeDoc([
      { "@id": "activity_parent", "@type": "prov:Activity", "rdfs:label": "撹拌", "graphium:blockId": "blkParent" },
      {
        "@id": "activity_tbl_1",
        "@type": "prov:Activity",
        "rdfs:label": "撹拌 段階 1",
        "graphium:blockId": "tbl",
        "graphium:activityKind": "stage",
        "graphium:stageIndex": 1,
        "graphium:partOf": [{ "@id": "activity_parent" }],
        "graphium:temperature": "100C",
      },
      {
        "@id": "activity_tbl_2",
        "@type": "prov:Activity",
        "rdfs:label": "撹拌 段階 2",
        "graphium:blockId": "tbl",
        "graphium:activityKind": "stage",
        "graphium:stageIndex": 2,
        "graphium:partOf": [{ "@id": "activity_parent" }],
        "prov:wasInformedBy": [{ "@id": "activity_tbl_1" }],
        "graphium:temperature": "200C",
      },
    ]);
    const { activities } = provDocToStepGraph(doc);
    expect(activities).toHaveLength(1);
    expect(activities[0].id).toBe("blkParent");
    expect(activities[0].params).toEqual([
      { label: "temperature: 100C", stage: 1 },
      { label: "temperature: 200C", stage: 2 },
    ]);
  });
});

describe("段階（stage）行 — provDocToFlowGraph", () => {
  const stageDoc = () =>
    makeDoc([
      { "@id": "activity_parent", "@type": "prov:Activity", "rdfs:label": "撹拌", "graphium:blockId": "blkParent" },
      {
        "@id": "activity_tbl_1",
        "@type": "prov:Activity",
        "rdfs:label": "撹拌 段階 1",
        "graphium:blockId": "tbl",
        "graphium:activityKind": "stage",
        "graphium:stageIndex": 1,
        "graphium:partOf": [{ "@id": "activity_parent" }],
        "graphium:temperature": "100C",
      },
      {
        "@id": "activity_tbl_2",
        "@type": "prov:Activity",
        "rdfs:label": "撹拌 段階 2",
        "graphium:blockId": "tbl",
        "graphium:activityKind": "stage",
        "graphium:stageIndex": 2,
        "graphium:partOf": [{ "@id": "activity_parent" }],
        "prov:wasInformedBy": [{ "@id": "activity_tbl_1" }],
        "graphium:temperature": "200C",
      },
    ]);

  it("段階子は独立カードにならず、同じ blockId の step が 2 件以上出ない", () => {
    const { steps } = provDocToFlowGraph(stageDoc());
    expect(steps).toHaveLength(1);
    expect(steps[0].id).toBe("blkParent");
  });

  it("edges に段階子の @id が一切現れない（partOf・段階間 wasInformedBy を出さない）", () => {
    const { edges } = provDocToFlowGraph(stageDoc());
    const childIds = ["activity_tbl_1", "activity_tbl_2"];
    for (const e of edges) {
      expect(childIds).not.toContain(e.source);
      expect(childIds).not.toContain(e.target);
    }
  });

  it("親の params は段階順に並び、段階番号が付き、stageCount が立つ", () => {
    const { steps } = provDocToFlowGraph(stageDoc());
    expect(steps[0].stageCount).toBe(2);
    expect(steps[0].params).toEqual([
      { label: "temperature: 100C", stage: 1 },
      { label: "temperature: 200C", stage: 2 },
    ]);
  });

  it("段階を持たない通常の Activity は stage・stageCount を一切持たない", () => {
    const doc = makeDoc([
      {
        "@id": "activity_A",
        "@type": "prov:Activity",
        "rdfs:label": "計量",
        "graphium:blockId": "blkA",
        "graphium:mass": "5g",
      },
    ]);
    const { steps } = provDocToFlowGraph(doc);
    expect(steps).toEqual([{ id: "blkA", name: "計量", params: [{ label: "mass: 5g" }] }]);
  });

  it("入れ子 step（partOf はあるが activityKind 無し）は段階扱いされず、従来どおり独立カード", () => {
    const doc = makeDoc([
      { "@id": "activity_outer", "@type": "prov:Activity", "rdfs:label": "外側", "graphium:blockId": "blkOuter" },
      {
        "@id": "activity_inner",
        "@type": "prov:Activity",
        "rdfs:label": "内側",
        "graphium:blockId": "blkInner",
        "graphium:partOf": [{ "@id": "activity_outer" }],
      },
    ]);
    const { steps } = provDocToFlowGraph(doc);
    expect(steps.map((s) => s.id).sort()).toEqual(["blkInner", "blkOuter"]);
    expect(steps.every((s) => s.stageCount === undefined)).toBe(true);
  });

  it("1 つの Activity に複数行の [パラメータ] 表が 2 つあるとき、表を跨いで段階が混ざらない（表ごとにまとまって連結される）", () => {
    // 表 A（温度、3 段階）と 表 B（時間、2 段階）が独立に子を生成するケース。
    // stageIndex だけで並べ替えると温度1・時間1・温度2・時間2… と表を跨いで混ざる。
    const doc = makeDoc([
      { "@id": "activity_parent", "@type": "prov:Activity", "rdfs:label": "撹拌", "graphium:blockId": "blkParent" },
      {
        "@id": "activity_tblA_1",
        "@type": "prov:Activity",
        "rdfs:label": "撹拌 段階 1",
        "graphium:blockId": "tblA",
        "graphium:activityKind": "stage",
        "graphium:stageIndex": 1,
        "graphium:partOf": [{ "@id": "activity_parent" }],
        "graphium:温度": "100C",
      },
      {
        "@id": "activity_tblA_2",
        "@type": "prov:Activity",
        "rdfs:label": "撹拌 段階 2",
        "graphium:blockId": "tblA",
        "graphium:activityKind": "stage",
        "graphium:stageIndex": 2,
        "graphium:partOf": [{ "@id": "activity_parent" }],
        "graphium:温度": "200C",
      },
      {
        "@id": "activity_tblA_3",
        "@type": "prov:Activity",
        "rdfs:label": "撹拌 段階 3",
        "graphium:blockId": "tblA",
        "graphium:activityKind": "stage",
        "graphium:stageIndex": 3,
        "graphium:partOf": [{ "@id": "activity_parent" }],
        "graphium:温度": "300C",
      },
      {
        "@id": "activity_tblB_1",
        "@type": "prov:Activity",
        "rdfs:label": "撹拌 段階 1",
        "graphium:blockId": "tblB",
        "graphium:activityKind": "stage",
        "graphium:stageIndex": 1,
        "graphium:partOf": [{ "@id": "activity_parent" }],
        "graphium:時間": "1h",
      },
      {
        "@id": "activity_tblB_2",
        "@type": "prov:Activity",
        "rdfs:label": "撹拌 段階 2",
        "graphium:blockId": "tblB",
        "graphium:activityKind": "stage",
        "graphium:stageIndex": 2,
        "graphium:partOf": [{ "@id": "activity_parent" }],
        "graphium:時間": "2h",
      },
    ]);
    const { steps } = provDocToFlowGraph(doc);
    expect(steps).toHaveLength(1);
    // 表 A の段階群がまとまり、続けて表 B の段階群がまとまる（表を跨いで交互にならない）
    expect(steps[0].params).toEqual([
      { label: "温度: 100C", stage: 1 },
      { label: "温度: 200C", stage: 2 },
      { label: "温度: 300C", stage: 3 },
      { label: "時間: 1h", stage: 1 },
      { label: "時間: 2h", stage: 2 },
    ]);
    expect(steps[0].stageCount).toBe(5);
  });
});

describe("splitAttrLabel は比や時刻を割らない", () => {
  it.each([
    "Mg : Si : Sn = 2.00 : 0.98 : 0.02",
    "混合比 1:3",
    "比1：3",
    "10:30",
    "Ca : Co = 3 : 4",
    "Ca:Co=3:4",
    "Ca：Co＝3：4",
    "Mg : Si : Sn = 2 : 1 : 0",
    "Bi : Te = 2.00 : 3.05 (原子比)",
  ])("%s は全体が値", (label) => {
    expect(splitAttrLabel(label)).toEqual({ key: null, value: label });
  });

  it.each([
    ["開始: 10:30", "開始", "10:30"],
    ["温度: 900 ℃", "温度", "900 ℃"],
    ["雰囲気：Ar", "雰囲気", "Ar"],
    ["混合比: 1:3", "混合比", "1:3"],
    ["D50: 3 µm", "D50", "3 µm"],
    ["組成: x = 0.1", "組成", "x = 0.1"],
    ["雰囲気: Ar", "雰囲気", "Ar"],
    ["温度: 900 °C", "温度", "900 °C"],
  ])("%s は項目名と値に割る", (label, key, value) => {
    expect(splitAttrLabel(label)).toEqual({ key, value });
  });
});

describe("splitAttrLabel は「名前: A/B = 3:4」の項目名を残す", () => {
  it.each([
    ["雰囲気: Ar/H2 = 95:5", "雰囲気", "Ar/H2 = 95:5"],
    ["雰囲気：Ar/H2 = 95:5", "雰囲気", "Ar/H2 = 95:5"],
    ["溶媒: water/EtOH = 1:1", "溶媒", "water/EtOH = 1:1"],
    ["仕込み比: Ca/Co = 3:4", "仕込み比", "Ca/Co = 3:4"],
    ["混合比: x = 1:2", "混合比", "x = 1:2"],
    ["開始: t = 10:30", "開始", "t = 10:30"],
    ["倍率: M = 1:10000", "倍率", "M = 1:10000"],
    ["Ca : Co = 3 : 4", null, "Ca : Co = 3 : 4"],
    ["Ca:Co=3:4", null, "Ca:Co=3:4"],
    ["Ca：Co＝3：4", null, "Ca：Co＝3：4"],
    ["Li : Ni : Mn = 1 : 0.5 : 1.5", null, "Li : Ni : Mn = 1 : 0.5 : 1.5"],
    ["比 A:B = 1:2", null, "比 A:B = 1:2"],
  ])("%s → 項目名 %s", (label, key, value) => {
    expect(splitAttrLabel(label)).toEqual({ key, value });
  });
});
