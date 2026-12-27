import { describe, it, expect } from "vitest";
import { generateProvDocument, extractRelations, parseStructuredTable, parseParameterTable, parseParameterTableRows } from "./generator";
import { t } from "../../i18n";

// ── ヘルパー: ProvJsonLd から関係をフラットに取得 ──
function getRelations(doc: ReturnType<typeof generateProvDocument>) {
  return extractRelations(doc);
}

function getWarnings(doc: ReturnType<typeof generateProvDocument>) {
  return doc["graphium:warnings"] ?? [];
}

// ──────────────────────────────────
// シナリオ 1: カレー実験（基本形）
// ──────────────────────────────────

const curryBlocks = [
  {
    id: "h2-cut",
    type: "heading",
    props: { level: 2 },
    content: [{ type: "text", text: "1. 具材を切る" }],
    children: [],
  },
  {
    id: "used-vegs",
    type: "paragraph",
    content: [{ type: "text", text: "にんじん、じゃがいも" }],
    children: [],
  },
  {
    id: "h2-fry",
    type: "heading",
    props: { level: 2 },
    content: [{ type: "text", text: "2. 炒める" }],
    children: [],
  },
  {
    id: "cond-fire",
    type: "paragraph",
    content: [{ type: "text", text: "中火 5分" }],
    children: [],
  },
  {
    id: "h2-simmer",
    type: "heading",
    props: { level: 2 },
    content: [{ type: "text", text: "3. 煮込む" }],
    children: [],
  },
  {
    id: "result-curry",
    type: "paragraph",
    content: [{ type: "text", text: "カレー完成" }],
    children: [],
  },
];

const curryLabels = new Map([
  ["h2-cut", "procedure"],
  ["used-vegs", "material"],
  ["h2-fry", "procedure"],
  ["cond-fire", "attribute"],
  ["h2-simmer", "procedure"],
  ["result-curry", "output"],
]);

const curryLinks = [
  { id: "link-1", sourceBlockId: "h2-fry", targetBlockId: "h2-cut", type: "informed_by" as const, layer: "prov" as const, createdBy: "human" as const },
  { id: "link-2", sourceBlockId: "h2-simmer", targetBlockId: "h2-fry", type: "informed_by" as const, layer: "prov" as const, createdBy: "human" as const },
];

describe("カレー実験シナリオ（基本形）", () => {
  it("3つのActivityが生成される", () => {
    const doc = generateProvDocument({ blocks: curryBlocks, labels: curryLabels, links: curryLinks });
    const activities = doc["@graph"].filter((n) => n["@type"] === "prov:Activity");
    expect(activities).toHaveLength(3);
    // 見出しの連番プレフィックスは activity 名から除かれる（deriveActivityName）
    expect(activities.map((a) => a["rdfs:label"])).toEqual([
      "具材を切る",
      "炒める",
      "煮込む",
    ]);
  });

  it("[使用したもの] が Entity として生成される", () => {
    const doc = generateProvDocument({ blocks: curryBlocks, labels: curryLabels, links: curryLinks });
    const entities = doc["@graph"].filter((n) => n["@type"] === "prov:Entity");
    expect(entities.some((e) => e["rdfs:label"] === "にんじん、じゃがいも")).toBe(true);
  });

  it("[属性] が親ノード（Activity）の graphium:attributes に埋め込まれる", () => {
    const doc = generateProvDocument({ blocks: curryBlocks, labels: curryLabels, links: curryLinks });
    // param_ ノードは生成されない
    const params = doc["@graph"].filter((n) => n["@id"].startsWith("param_"));
    expect(params).toHaveLength(0);
    // 「炒める」Activity に属性が埋め込まれている
    const fryAct = doc["@graph"].find((n) => n["@id"] === "activity_h2-fry");
    expect(fryAct?.["graphium:attributes"]).toBeDefined();
    expect(fryAct!["graphium:attributes"]).toHaveLength(1);
    expect(fryAct!["graphium:attributes"]![0]["rdfs:label"]).toBe("中火 5分");
  });

  it("[結果] が Entity として生成される", () => {
    const doc = generateProvDocument({ blocks: curryBlocks, labels: curryLabels, links: curryLinks });
    const entities = doc["@graph"].filter((n) => n["@type"] === "prov:Entity");
    expect(entities.some((e) => e["rdfs:label"] === "カレー完成")).toBe(true);
  });

  it("前手順リンクが結果Entity経由の used として生成される", () => {
    const doc = generateProvDocument({ blocks: curryBlocks, labels: curryLabels, links: curryLinks });
    const relations = getRelations(doc);
    const usedRels = relations.filter((r) => r["@type"] === "prov:used");
    // [使用したもの] の used 1つ + 前手順リンク由来の used 2つ
    expect(usedRels.length).toBeGreaterThanOrEqual(3);
  });

  it("警告が出ない", () => {
    const doc = generateProvDocument({ blocks: curryBlocks, labels: curryLabels, links: curryLinks });
    expect(getWarnings(doc)).toHaveLength(0);
  });

  it("@context に rdfs と xsd が含まれる", () => {
    const doc = generateProvDocument({ blocks: curryBlocks, labels: curryLabels, links: curryLinks });
    expect(doc["@context"].rdfs).toBe("http://www.w3.org/2000/01/rdf-schema#");
    expect(doc["@context"].xsd).toBe("http://www.w3.org/2001/XMLSchema#");
  });

  it("ノードに rdfs:label と graphium:blockId が含まれる", () => {
    const doc = generateProvDocument({ blocks: curryBlocks, labels: curryLabels, links: curryLinks });
    for (const node of doc["@graph"]) {
      expect(node["rdfs:label"]).toBeDefined();
      expect(node["graphium:blockId"]).toBeDefined();
    }
  });

  it("関係がノードに埋め込まれている（トップレベルの relations がない）", () => {
    const doc = generateProvDocument({ blocks: curryBlocks, labels: curryLabels, links: curryLinks });
    expect((doc as any).relations).toBeUndefined();
    const actCut = doc["@graph"].find((n) => n["@id"] === "activity_h2-cut");
    expect(actCut?.["prov:used"]).toBeDefined();
    // 属性は graphium:attributes として埋め込み（hasAttribute リレーションなし）
    const relations = getRelations(doc);
    const attrRels = relations.filter((r) => r["@type"] === "graphium:hasAttribute");
    expect(attrRels).toHaveLength(0);
  });
});

// ──────────────────────────────────
// シナリオ 1.5: スコープ境界テスト
// ──────────────────────────────────

const scopeBlocks = [
  {
    id: "h2-cut",
    type: "heading",
    props: { level: 2 },
    content: [{ type: "text", text: "1. 具材を切る" }],
    children: [],
  },
  {
    id: "used-carrot",
    type: "paragraph",
    content: [{ type: "text", text: "にんじん" }],
    children: [],
  },
  {
    id: "h2-note",
    type: "heading",
    props: { level: 2 },
    content: [{ type: "text", text: "補足事項" }],
    children: [],
  },
  {
    id: "used-memo",
    type: "paragraph",
    content: [{ type: "text", text: "メモ" }],
    children: [],
  },
  {
    id: "h2-fry",
    type: "heading",
    props: { level: 2 },
    content: [{ type: "text", text: "2. 炒める" }],
    children: [],
  },
  {
    id: "cond-fire",
    type: "paragraph",
    content: [{ type: "text", text: "中火" }],
    children: [],
  },
];

const scopeLabels = new Map([
  ["h2-cut", "procedure"],
  ["used-carrot", "material"],
  ["used-memo", "material"],
  ["h2-fry", "procedure"],
  ["cond-fire", "attribute"],
]);

describe("スコープ境界テスト", () => {
  it("ラベルなしH2がスコープを切る — [使用したもの] が前のActivityに紐づかない", () => {
    const doc = generateProvDocument({ blocks: scopeBlocks, labels: scopeLabels, links: [] });
    const relations = getRelations(doc);

    const carrotUsed = relations.filter(
      (r) => r["@type"] === "prov:used" && r.to === "entity_used-carrot"
    );
    expect(carrotUsed).toHaveLength(1);
    expect(carrotUsed[0].from).toBe("activity_h2-cut");

    const memoUsed = relations.filter(
      (r) => r["@type"] === "prov:used" && r.to === "entity_used-memo"
    );
    expect(memoUsed).toHaveLength(0);
  });

  it("[属性] は新しいH2 [手順] のスコープに埋め込まれる", () => {
    const doc = generateProvDocument({ blocks: scopeBlocks, labels: scopeLabels, links: [] });
    // 「炒める」Activity に属性が埋め込まれている
    const fryAct = doc["@graph"].find((n) => n["@id"] === "activity_h2-fry");
    expect(fryAct?.["graphium:attributes"]).toBeDefined();
    expect(fryAct!["graphium:attributes"]!.some((a: any) => a["rdfs:label"] === "中火")).toBe(true);
  });

  it("H1がスコープをリセットする", () => {
    const blocksWithH1 = [
      {
        id: "h2-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "ステップ" }],
        children: [],
      },
      {
        id: "used-item",
        type: "paragraph",
        content: [{ type: "text", text: "アイテム" }],
        children: [],
      },
      {
        id: "h1-section",
        type: "heading",
        props: { level: 1 },
        content: [{ type: "text", text: "新セクション" }],
        children: [],
      },
      {
        id: "used-orphan",
        type: "paragraph",
        content: [{ type: "text", text: "孤立アイテム" }],
        children: [],
      },
    ];
    const labelsWithH1 = new Map([
      ["h2-step", "procedure"],
      ["used-item", "material"],
      ["used-orphan", "material"],
    ]);

    const doc = generateProvDocument({ blocks: blocksWithH1, labels: labelsWithH1, links: [] });
    const relations = getRelations(doc);

    const orphanUsed = relations.filter(
      (r) => r["@type"] === "prov:used" && r.to === "entity_used-orphan"
    );
    expect(orphanUsed).toHaveLength(0);
  });

  it("ラベルなしH3は親H2スコープを維持する", () => {
    const blocksWithH3 = [
      {
        id: "h2-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "ステップ" }],
        children: [],
      },
      {
        id: "h3-detail",
        type: "heading",
        props: { level: 3 },
        content: [{ type: "text", text: "詳細" }],
        children: [],
      },
      {
        id: "used-detail-item",
        type: "paragraph",
        content: [{ type: "text", text: "詳細アイテム" }],
        children: [],
      },
    ];
    const labelsWithH3 = new Map([
      ["h2-step", "procedure"],
      ["used-detail-item", "material"],
    ]);

    const doc = generateProvDocument({ blocks: blocksWithH3, labels: labelsWithH3, links: [] });
    const relations = getRelations(doc);

    const detailUsed = relations.filter(
      (r) => r["@type"] === "prov:used" && r.to === "entity_used-detail-item"
    );
    expect(detailUsed).toHaveLength(1);
    expect(detailUsed[0].from).toBe("activity_h2-step");
  });
});

// ──────────────────────────────────
// シナリオ 3: 見出しレベル階層スコープ
// ──────────────────────────────────

const hierarchyBlocks = [
  {
    id: "h2-a",
    type: "heading",
    props: { level: 2 },
    content: [{ type: "text", text: "Step A" }],
    children: [],
  },
  {
    id: "used-mat1",
    type: "paragraph",
    content: [{ type: "text", text: "Material 1" }],
    children: [],
  },
  {
    id: "h3-a1",
    type: "heading",
    props: { level: 3 },
    content: [{ type: "text", text: "Sub-step A.1" }],
    children: [],
  },
  {
    id: "used-mat2",
    type: "paragraph",
    content: [{ type: "text", text: "Material 2" }],
    children: [],
  },
  {
    id: "result-a1",
    type: "paragraph",
    content: [{ type: "text", text: "Result A.1" }],
    children: [],
  },
  {
    id: "h3-a2",
    type: "heading",
    props: { level: 3 },
    content: [{ type: "text", text: "Sub-step A.2" }],
    children: [],
  },
  {
    id: "param-a2",
    type: "paragraph",
    content: [{ type: "text", text: "Param A.2" }],
    children: [],
  },
  {
    id: "result-a2",
    type: "paragraph",
    content: [{ type: "text", text: "Result A.2" }],
    children: [],
  },
  {
    id: "h2-b",
    type: "heading",
    props: { level: 2 },
    content: [{ type: "text", text: "Step B" }],
    children: [],
  },
  {
    id: "used-mat3",
    type: "paragraph",
    content: [{ type: "text", text: "Material 3" }],
    children: [],
  },
];

const hierarchyLabels = new Map([
  ["h2-a", "procedure"],
  ["used-mat1", "material"],
  ["h3-a1", "procedure"],
  ["used-mat2", "material"],
  ["result-a1", "output"],
  ["h3-a2", "procedure"],
  ["param-a2", "attribute"],
  ["result-a2", "output"],
  ["h2-b", "procedure"],
  ["used-mat3", "material"],
]);

describe("見出しレベル階層スコープ", () => {
  it("H2とH3の両方がActivityを生成する", () => {
    const doc = generateProvDocument({ blocks: hierarchyBlocks, labels: hierarchyLabels, links: [] });
    const activities = doc["@graph"].filter((n) => n["@type"] === "prov:Activity");
    expect(activities).toHaveLength(4);
    expect(activities.map((a) => a["rdfs:label"])).toEqual([
      "Step A",
      "Sub-step A.1",
      "Sub-step A.2",
      "Step B",
    ]);
  });

  it("H2直下の [使用したもの] は H2 Activity にスコープされる", () => {
    const doc = generateProvDocument({ blocks: hierarchyBlocks, labels: hierarchyLabels, links: [] });
    const relations = getRelations(doc);
    const mat1Used = relations.filter(
      (r) => r["@type"] === "prov:used" && r.to === "entity_used-mat1"
    );
    expect(mat1Used).toHaveLength(1);
    expect(mat1Used[0].from).toBe("activity_h2-a");
  });

  it("H3直下の [使用したもの] は H3 サブActivity にスコープされる", () => {
    const doc = generateProvDocument({ blocks: hierarchyBlocks, labels: hierarchyLabels, links: [] });
    const relations = getRelations(doc);
    const mat2Used = relations.filter(
      (r) => r["@type"] === "prov:used" && r.to === "entity_used-mat2"
    );
    expect(mat2Used).toHaveLength(1);
    expect(mat2Used[0].from).toBe("activity_h3-a1");
  });

  it("[結果] は対応するH3サブActivityにスコープされる", () => {
    const doc = generateProvDocument({ blocks: hierarchyBlocks, labels: hierarchyLabels, links: [] });
    const relations = getRelations(doc);
    const resultA1 = relations.filter(
      (r) => r["@type"] === "prov:wasGeneratedBy" && r.from === "result_result-a1"
    );
    expect(resultA1).toHaveLength(1);
    expect(resultA1[0].to).toBe("activity_h3-a1");

    const resultA2 = relations.filter(
      (r) => r["@type"] === "prov:wasGeneratedBy" && r.from === "result_result-a2"
    );
    expect(resultA2).toHaveLength(1);
    expect(resultA2[0].to).toBe("activity_h3-a2");
  });

  it("[属性] は H3 サブActivity の graphium:attributes に埋め込まれる", () => {
    const doc = generateProvDocument({ blocks: hierarchyBlocks, labels: hierarchyLabels, links: [] });
    const a2Act = doc["@graph"].find((n) => n["@id"] === "activity_h3-a2");
    expect(a2Act?.["graphium:attributes"]).toBeDefined();
    expect(a2Act!["graphium:attributes"]!.some((a: any) => a["rdfs:label"] === "Param A.2")).toBe(true);
  });

  it("次のH2で全スコープがリセットされる", () => {
    const doc = generateProvDocument({ blocks: hierarchyBlocks, labels: hierarchyLabels, links: [] });
    const relations = getRelations(doc);
    const mat3Used = relations.filter(
      (r) => r["@type"] === "prov:used" && r.to === "entity_used-mat3"
    );
    expect(mat3Used).toHaveLength(1);
    expect(mat3Used[0].from).toBe("activity_h2-b");
  });

  it("ラベルなしH3がサブActivityスコープを閉じて親H2に戻る", () => {
    const blocksWithUnlabeledH3 = [
      {
        id: "h2-parent",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "親ステップ" }],
        children: [],
      },
      {
        id: "h3-sub",
        type: "heading",
        props: { level: 3 },
        content: [{ type: "text", text: "サブステップ" }],
        children: [],
      },
      {
        id: "used-in-sub",
        type: "paragraph",
        content: [{ type: "text", text: "サブの材料" }],
        children: [],
      },
      {
        id: "h3-note",
        type: "heading",
        props: { level: 3 },
        content: [{ type: "text", text: "補足" }],
        children: [],
      },
      {
        id: "used-after-note",
        type: "paragraph",
        content: [{ type: "text", text: "補足後の材料" }],
        children: [],
      },
    ];
    const labelsWithUnlabeledH3 = new Map([
      ["h2-parent", "procedure"],
      ["h3-sub", "procedure"],
      ["used-in-sub", "material"],
      ["used-after-note", "material"],
    ]);

    const doc = generateProvDocument({ blocks: blocksWithUnlabeledH3, labels: labelsWithUnlabeledH3, links: [] });
    const relations = getRelations(doc);

    const subUsed = relations.filter(
      (r) => r["@type"] === "prov:used" && r.to === "entity_used-in-sub"
    );
    expect(subUsed).toHaveLength(1);
    expect(subUsed[0].from).toBe("activity_h3-sub");

    const afterNoteUsed = relations.filter(
      (r) => r["@type"] === "prov:used" && r.to === "entity_used-after-note"
    );
    expect(afterNoteUsed).toHaveLength(1);
    expect(afterNoteUsed[0].from).toBe("activity_h2-parent");
  });
});


// ──────────────────────────────────
// Phase 3: テーブル構造化属性
// ──────────────────────────────────

describe("Phase 3: テーブル構造化属性", () => {
  it("[使用したもの] テーブルの行が個別 Entity に展開される", () => {
    const blocks = [
      {
        id: "h2-mix",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "混合する" }],
        children: [],
      },
      {
        id: "mat-table",
        type: "table",
        content: {
          type: "tableContent",
          rows: [
            { cells: [[{ type: "text", text: "名前" }], [{ type: "text", text: "量" }], [{ type: "text", text: "純度" }]] },
            { cells: [[{ type: "text", text: "Cu粉末" }], [{ type: "text", text: "1g" }], [{ type: "text", text: "99.9%" }]] },
            { cells: [[{ type: "text", text: "Zn粉末" }], [{ type: "text", text: "0.5g" }], [{ type: "text", text: "99.5%" }]] },
          ],
        },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-mix", "procedure"],
      ["mat-table", "material"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    // 2行 → 2つの Entity
    const cuEntity = doc["@graph"].find((n) => n["@id"] === "entity_mat-table_Cu粉末");
    expect(cuEntity).toBeDefined();
    expect(cuEntity!["rdfs:label"]).toBe("Cu粉末");
    expect(cuEntity!["graphium:量"]).toBe("1g");
    expect(cuEntity!["graphium:純度"]).toBe("99.9%");

    const znEntity = doc["@graph"].find((n) => n["@id"] === "entity_mat-table_Zn粉末");
    expect(znEntity).toBeDefined();
    expect(znEntity!["graphium:量"]).toBe("0.5g");

    // used 関係（Activity → Entity）
    const relations = getRelations(doc);
    const usedCu = relations.filter((r) => r.to === "entity_mat-table_Cu粉末" && r["@type"] === "prov:used");
    expect(usedCu).toHaveLength(1);
    expect(usedCu[0].from).toBe("activity_h2-mix");
  });

  it("同名行が衝突せず別 Entity になる（@id 衝突回避 / M6）", () => {
    const blocks = [
      {
        id: "h2-mix",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "混合する" }],
        children: [],
      },
      {
        id: "dup-table",
        type: "table",
        content: {
          type: "tableContent",
          rows: [
            { cells: [[{ type: "text", text: "名前" }], [{ type: "text", text: "量" }]] },
            { cells: [[{ type: "text", text: "Cu" }], [{ type: "text", text: "1g" }]] },
            { cells: [[{ type: "text", text: "Cu" }], [{ type: "text", text: "2g" }]] },
          ],
        },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-mix", "procedure"],
      ["dup-table", "material"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    // 同名 2 行 → 衝突せず 2 つの別 Entity（初出は従来形式、2 件目は連番）
    const first = doc["@graph"].find((n) => n["@id"] === "entity_dup-table_Cu");
    const second = doc["@graph"].find((n) => n["@id"] === "entity_dup-table_Cu_2");
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    // それぞれの params が独立して保持される（上書きで消えない）
    expect(first!["graphium:量"]).toBe("1g");
    expect(second!["graphium:量"]).toBe("2g");
    // used 関係も 2 本（行ごとに別 Entity）
    const relations = getRelations(doc);
    const usedCu = relations.filter(
      (r) => (r.to === "entity_dup-table_Cu" || r.to === "entity_dup-table_Cu_2") && r["@type"] === "prov:used",
    );
    expect(usedCu).toHaveLength(2);
  });

  it("[結果] テーブルの行が個別 Entity に展開される", () => {
    const blocks = [
      {
        id: "h2-eval",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "評価する" }],
        children: [],
      },
      {
        id: "res-table",
        type: "table",
        content: {
          type: "tableContent",
          rows: [
            { cells: [[{ type: "text", text: "項目" }], [{ type: "text", text: "値" }]] },
            { cells: [[{ type: "text", text: "密度", styles: { tableRowIdentity: "row_density" } }], [{ type: "text", text: "8.96 g/cm³" }]] },
            { cells: [[{ type: "text", text: "硬度" }], [{ type: "text", text: "HV 120" }]] },
          ],
        },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-eval", "procedure"],
      ["res-table", "output"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    const densityEntity = doc["@graph"].find((n) => n["@id"] === "result_res-table_密度");
    expect(densityEntity).toBeDefined();
    expect(densityEntity!["rdfs:label"]).toBe("密度");
    expect(densityEntity!["graphium:値"]).toBe("8.96 g/cm³");
    expect(densityEntity!["graphium:tableRowId"]).toBe("row_density");

    // wasGeneratedBy 関係
    const relations = getRelations(doc);
    const genRels = relations.filter((r) => r.from === "result_res-table_密度" && r["@type"] === "prov:wasGeneratedBy");
    expect(genRels).toHaveLength(1);
    expect(genRels[0].to).toBe("activity_h2-eval");
  });

  it("段落ブロックの [使用したもの] は従来通り1つの Entity になる", () => {
    const blocks = [
      {
        id: "h2-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "手順" }],
        children: [],
      },
      {
        id: "used-para",
        type: "paragraph",
        content: [{ type: "text", text: "Cu粉末 1g" }],
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-step", "procedure"],
      ["used-para", "material"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });
    const entity = doc["@graph"].find((n) => n["@id"] === "entity_used-para");
    expect(entity).toBeDefined();
    expect(entity!["rdfs:label"]).toBe("Cu粉末 1g");
  });

  it("[材料] テーブルの直後に置いた無関係な画像は Entity 化しない（メディア文脈リーク防止）", () => {
    // 構造テーブルの material ラベルは自己完結（行が Entity）であり、
    // 後続のメディアブロックへ entity 文脈を流してはいけない。
    const blocks = [
      {
        id: "h2-mix",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "混合する" }],
        children: [],
      },
      {
        id: "mat-table",
        type: "table",
        content: {
          type: "tableContent",
          rows: [
            { cells: [[{ type: "text", text: "名前" }], [{ type: "text", text: "量" }]] },
            { cells: [[{ type: "text", text: "Cu粉末" }], [{ type: "text", text: "1g" }]] },
          ],
        },
        children: [],
      },
      {
        id: "img-micro",
        type: "image",
        props: { url: "https://example.com/microstructure.png", name: "microstructure.png" },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-mix", "procedure"],
      ["mat-table", "material"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    // テーブル行は Entity 化される
    expect(doc["@graph"].find((n) => n["@id"] === "entity_mat-table_Cu粉末")).toBeDefined();
    // 直後の画像は Entity 化されない（material 文脈がリークしない）
    expect(doc["@graph"].find((n) => n["@id"] === "entity_media_img-micro")).toBeUndefined();
    expect(doc["@graph"].find((n) => n["@id"] === "result_media_img-micro")).toBeUndefined();
  });

  it("[パラメータ] テーブルが手順（Activity）の params に展開される", () => {
    const blocks = [
      {
        id: "h2-sinter",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "焼成する" }],
        children: [],
      },
      {
        id: "param-table",
        type: "table",
        content: {
          type: "tableContent",
          rows: [
            { cells: [[{ type: "text", text: "温度" }], [{ type: "text", text: "時間" }], [{ type: "text", text: "圧力" }]] },
            { cells: [[{ type: "text", text: "800℃" }], [{ type: "text", text: "2h" }], [{ type: "text", text: "1atm" }]] },
          ],
        },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-sinter", "procedure"],
      ["param-table", "attribute"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    // 手順の Activity ノードに params が key=value で埋め込まれる
    const act = doc["@graph"].find((n) => n["@id"] === "activity_h2-sinter");
    expect(act).toBeDefined();
    expect(act!["graphium:温度"]).toBe("800℃");
    expect(act!["graphium:時間"]).toBe("2h");
    expect(act!["graphium:圧力"]).toBe("1atm");

    // パラメータテーブル自体は独立ノードにならない（id だけのノードを作らない）
    expect(doc["@graph"].find((n) => n["@id"] === "entity_param-table")).toBeUndefined();
    expect(doc["@graph"].some((n) => n["@id"]?.includes("param-table") && n["@type"] === "prov:Entity")).toBe(false);
  });
});

// ──────────────────────────────────
// feat/step-stage-rows: 段階（stage）行の投影
// ──────────────────────────────────

describe("段階（stage）: [パラメータ] 表の行 ≥2 から子 Activity を生成", () => {
  const cell = (text: string, styles: Record<string, string | boolean> = {}) => [
    { type: "text", text, styles },
  ];

  /** ヘッダー行 + データ行群からなる [パラメータ] テーブルブロックを作る。
   *  rowIdentities[i] を指定した行だけ先頭セルに tableRowIdentity を付ける。 */
  const paramTable = (
    id: string,
    headers: string[],
    rows: string[][],
    rowIdentities: (string | undefined)[] = [],
  ) => ({
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: headers.map((h) => cell(h)) },
        ...rows.map((r, i) => ({
          cells: r.map((v, j) => (j === 0 && rowIdentities[i] ? cell(v, { tableRowIdentity: rowIdentities[i]! }) : cell(v))),
        })),
      ],
    },
    children: [],
  });

  const heading = (id: string, text: string) => ({
    id,
    type: "heading",
    props: { level: 2 },
    content: [{ type: "text", text }],
    children: [],
  });

  describe("有効行 1（従来どおり。子は作らない）", () => {
    it("親 Activity に params がマージされ、子・wasInformedBy・partOf が一切出ない", () => {
      const doc = generateProvDocument({
        blocks: [
          heading("h2-sinter", "焼成する"),
          paramTable("param-1row", ["温度", "時間"], [["800℃", "2h"]]),
        ],
        labels: new Map([
          ["h2-sinter", "procedure"],
          ["param-1row", "attribute"],
        ]),
        links: [],
      });

      const act = doc["@graph"].find((n) => n["@id"] === "activity_h2-sinter");
      expect(act!["graphium:温度"]).toBe("800℃");
      expect(act!["graphium:時間"]).toBe("2h");

      // 子 Activity は作られない
      expect(doc["@graph"].some((n) => n["@id"].startsWith("activity_param-1row"))).toBe(false);
      expect(doc["@graph"].some((n) => n["graphium:activityKind"] === "stage")).toBe(false);

      // wasInformedBy / partOf も一切出ない
      const relations = getRelations(doc);
      expect(relations.some((r) => r["@type"] === "prov:wasInformedBy")).toBe(false);
      expect(relations.some((r) => r["@type"] === "graphium:partOf")).toBe(false);
    });

    it("2 行目が全セル空の表は 1 行扱い（子を作らない）", () => {
      const doc = generateProvDocument({
        blocks: [
          heading("h2-sinter", "焼成する"),
          paramTable("param-blank2nd", ["温度", "時間"], [["800℃", "2h"], ["", ""]]),
        ],
        labels: new Map([
          ["h2-sinter", "procedure"],
          ["param-blank2nd", "attribute"],
        ]),
        links: [],
      });

      const act = doc["@graph"].find((n) => n["@id"] === "activity_h2-sinter");
      expect(act!["graphium:温度"]).toBe("800℃");
      expect(doc["@graph"].some((n) => n["graphium:activityKind"] === "stage")).toBe(false);
    });

    it("1 行目が全セル空・2 行目に値がある表は、旧 parseParameterTable と同じく何もマージしない（後方互換）", () => {
      // parseParameterTableRows は空セル行を読み飛ばして走査するため「有効行 1」と
      // 判定されるが、旧 parseParameterTable は物理的な rows[1]（1 行目）しか見ず
      // 全セル空なら null を返す。既存ノートの PROV 出力を変えないよう、この
      // ケースでは 2 行目の値も一切マージされないことを固定する。
      const doc = generateProvDocument({
        blocks: [
          heading("h2-sinter", "焼成する"),
          paramTable("param-blank1st", ["温度", "時間"], [["", ""], ["800℃", "2h"]]),
        ],
        labels: new Map([
          ["h2-sinter", "procedure"],
          ["param-blank1st", "attribute"],
        ]),
        links: [],
      });

      const act = doc["@graph"].find((n) => n["@id"] === "activity_h2-sinter");
      expect(act!["graphium:温度"]).toBeUndefined();
      expect(act!["graphium:時間"]).toBeUndefined();
      expect(doc["@graph"].some((n) => n["graphium:activityKind"] === "stage")).toBe(false);
    });
  });

  describe("有効行 ≥2（段階化する）", () => {
    it("親 Activity の params にはマージされず、行数分の子 Activity が生成される", () => {
      const doc = generateProvDocument({
        blocks: [
          heading("h2-sinter", "焼成する"),
          paramTable("param-3row", ["温度", "時間"], [
            ["600℃", "1h"],
            ["800℃", "2h"],
            ["1000℃", "3h"],
          ]),
        ],
        labels: new Map([
          ["h2-sinter", "procedure"],
          ["param-3row", "attribute"],
        ]),
        links: [],
      });

      const act = doc["@graph"].find((n) => n["@id"] === "activity_h2-sinter") as any;
      // 親には一切マージされない
      expect(act["graphium:温度"]).toBeUndefined();
      expect(act["graphium:時間"]).toBeUndefined();

      const children = doc["@graph"].filter((n) => n["graphium:activityKind"] === "stage");
      expect(children).toHaveLength(3);

      // label は「<親名> 段階 N」（連番フォールバック @id）
      const parentLabel = act["rdfs:label"];
      const c1 = doc["@graph"].find((n) => n["@id"] === "activity_param-3row_1") as any;
      const c2 = doc["@graph"].find((n) => n["@id"] === "activity_param-3row_2") as any;
      const c3 = doc["@graph"].find((n) => n["@id"] === "activity_param-3row_3") as any;
      expect(c1).toBeDefined();
      expect(c2).toBeDefined();
      expect(c3).toBeDefined();
      expect(c1["rdfs:label"]).toBe(t("prov.stageLabel", { parent: parentLabel, n: "1" }));
      expect(c2["rdfs:label"]).toBe(t("prov.stageLabel", { parent: parentLabel, n: "2" }));
      expect(c3["rdfs:label"]).toBe(t("prov.stageLabel", { parent: parentLabel, n: "3" }));

      // params は行ごと
      expect(c1["graphium:温度"]).toBe("600℃");
      expect(c1["graphium:時間"]).toBe("1h");
      expect(c2["graphium:温度"]).toBe("800℃");
      expect(c3["graphium:温度"]).toBe("1000℃");

      // stageIndex（表示専用の連番）
      expect(c1["graphium:stageIndex"]).toBe(1);
      expect(c2["graphium:stageIndex"]).toBe(2);
      expect(c3["graphium:stageIndex"]).toBe(3);

      // partOf: 子 → 親（@graph の JSON-LD ノード上に実際に出ている）
      expect(c1["graphium:partOf"]).toEqual([{ "@id": "activity_h2-sinter" }]);
      expect(c2["graphium:partOf"]).toEqual([{ "@id": "activity_h2-sinter" }]);
      expect(c3["graphium:partOf"]).toEqual([{ "@id": "activity_h2-sinter" }]);

      // wasInformedBy: 後 → 先の鎖（1 段目は無し）
      expect(c1["prov:wasInformedBy"]).toBeUndefined();
      expect(c2["prov:wasInformedBy"]).toEqual([{ "@id": "activity_param-3row_1" }]);
      expect(c3["prov:wasInformedBy"]).toEqual([{ "@id": "activity_param-3row_2" }]);

      // extractRelations で両方取れる
      const relations = getRelations(doc);
      expect(relations).toContainEqual({ "@type": "graphium:partOf", from: "activity_param-3row_1", to: "activity_h2-sinter" });
      expect(relations).toContainEqual({ "@type": "graphium:partOf", from: "activity_param-3row_2", to: "activity_h2-sinter" });
      expect(relations).toContainEqual({ "@type": "graphium:partOf", from: "activity_param-3row_3", to: "activity_h2-sinter" });
      expect(relations).toContainEqual({ "@type": "prov:wasInformedBy", from: "activity_param-3row_2", to: "activity_param-3row_1" });
      expect(relations).toContainEqual({ "@type": "prov:wasInformedBy", from: "activity_param-3row_3", to: "activity_param-3row_2" });
    });

    it("子 @id は tableRowIdentity 由来（付いている行）を優先し、無い行は連番フォールバックにする", () => {
      const doc = generateProvDocument({
        blocks: [
          heading("h2-sinter", "焼成する"),
          paramTable(
            "param-mixed",
            ["温度", "時間"],
            [["600℃", "1h"], ["800℃", "2h"]],
            ["row_stage_a"], // 1 行目だけ rowIdentity 付き
          ),
        ],
        labels: new Map([
          ["h2-sinter", "procedure"],
          ["param-mixed", "attribute"],
        ]),
        links: [],
      });

      // rowIdentity 付きの行は identity 由来の @id
      const byIdentity = doc["@graph"].find((n) => n["@id"] === "activity_param-mixed_row_stage_a") as any;
      expect(byIdentity).toBeDefined();
      expect(byIdentity["graphium:tableRowId"]).toBe("row_stage_a");
      expect(byIdentity["graphium:stageIndex"]).toBe(1);

      // rowIdentity の無い行は連番フォールバック（n=2）
      const byFallback = doc["@graph"].find((n) => n["@id"] === "activity_param-mixed_2") as any;
      expect(byFallback).toBeDefined();
      expect(byFallback["graphium:stageIndex"]).toBe(2);
    });

    it("全セル空の行はスキップされ、有効行だけが段階になる", () => {
      const doc = generateProvDocument({
        blocks: [
          heading("h2-sinter", "焼成する"),
          paramTable("param-with-blank", ["温度", "時間"], [
            ["600℃", "1h"],
            ["", ""],
            ["800℃", "2h"],
          ]),
        ],
        labels: new Map([
          ["h2-sinter", "procedure"],
          ["param-with-blank", "attribute"],
        ]),
        links: [],
      });

      const children = doc["@graph"].filter((n) => n["graphium:activityKind"] === "stage");
      expect(children).toHaveLength(2);
      expect(children.map((c: any) => c["graphium:stageIndex"])).toEqual([1, 2]);
      expect((children[1] as any)["graphium:温度"]).toBe("800℃");
    });

    it("Entity 親（material ブロックの子の attribute 表）は複数行でも従来どおり 1 行目だけマージする", () => {
      const doc = generateProvDocument({
        blocks: [
          heading("h2-mix", "混合する"),
          {
            id: "mat-para",
            type: "paragraph",
            content: [{ type: "text", text: "Cu粉末" }],
            children: [
              paramTable("attr-under-material", ["粒径", "純度"], [
                ["10um", "99.9%"],
                ["20um", "99.5%"],
              ]),
            ],
          },
        ],
        labels: new Map([
          ["h2-mix", "procedure"],
          ["mat-para", "material"],
          ["attr-under-material", "attribute"],
        ]),
        links: [],
      });

      const entity = doc["@graph"].find((n) => n["@id"] === "entity_mat-para") as any;
      expect(entity).toBeDefined();
      // 1 行目のみマージ（段階化しない）
      expect(entity["graphium:粒径"]).toBe("10um");
      expect(entity["graphium:純度"]).toBe("99.9%");
      // 子 Activity は作られない
      expect(doc["@graph"].some((n) => n["graphium:activityKind"] === "stage")).toBe(false);
    });

    it("1 つの Activity に attribute 表が 2 つ（1 行の表と 3 行の表）— 表ごとに独立して規則を適用する", () => {
      const doc = generateProvDocument({
        blocks: [
          heading("h2-multi", "複数の表を持つ手順"),
          paramTable("param-single", ["圧力"], [["1atm"]]),
          paramTable("param-triple", ["温度"], [["600℃"], ["800℃"], ["1000℃"]]),
        ],
        labels: new Map([
          ["h2-multi", "procedure"],
          ["param-single", "attribute"],
          ["param-triple", "attribute"],
        ]),
        links: [],
      });

      const act = doc["@graph"].find((n) => n["@id"] === "activity_h2-multi") as any;
      // 1 行の表は従来どおり親にマージ
      expect(act["graphium:圧力"]).toBe("1atm");
      // 3 行の表は段階化し、親にはマージされない
      expect(act["graphium:温度"]).toBeUndefined();

      const children = doc["@graph"].filter((n) => n["graphium:activityKind"] === "stage");
      expect(children).toHaveLength(3);
      expect(children.every((c: any) => c["@id"].startsWith("activity_param-triple_"))).toBe(true);
    });
  });
});

describe("parseParameterTableRows", () => {
  it("rows[1..] を全行構造化し、rowIdentity を転写する", () => {
    const block = {
      type: "table",
      content: {
        type: "tableContent",
        rows: [
          { cells: [[{ type: "text", text: "温度" }], [{ type: "text", text: "時間" }]] },
          { cells: [[{ type: "text", text: "600℃", styles: { tableRowIdentity: "row_a" } }], [{ type: "text", text: "1h" }]] },
          { cells: [[{ type: "text", text: "800℃" }], [{ type: "text", text: "2h" }]] },
        ],
      },
    };
    expect(parseParameterTableRows(block)).toEqual([
      { params: { 温度: "600℃", 時間: "1h" }, rowIdentity: "row_a" },
      { params: { 温度: "800℃", 時間: "2h" } },
    ]);
  });

  it("全セル空の行はスキップし、有効行が 0 なら null", () => {
    const block = {
      type: "table",
      content: {
        type: "tableContent",
        rows: [
          { cells: [[{ type: "text", text: "温度" }]] },
          { cells: [[{ type: "text", text: "" }]] },
        ],
      },
    };
    expect(parseParameterTableRows(block)).toBeNull();
  });

  it("テーブル以外・行不足は null", () => {
    expect(parseParameterTableRows({ type: "paragraph" })).toBeNull();
    expect(parseParameterTableRows({ type: "table", content: { rows: [{ cells: [[{ type: "text", text: "温度" }]] }] } })).toBeNull();
  });
});

describe("parseParameterTable", () => {
  it("ヘッダー=key、先頭データ行=value で Record 化する", () => {
    const block = {
      type: "table",
      content: {
        type: "tableContent",
        rows: [
          { cells: [[{ type: "text", text: "温度" }], [{ type: "text", text: "時間" }]] },
          { cells: [[{ type: "text", text: "800℃" }], [{ type: "text", text: "2h" }]] },
        ],
      },
    };
    expect(parseParameterTable(block)).toEqual({ 温度: "800℃", 時間: "2h" });
  });

  it("テーブル以外・行不足・空セルは null / 除外する", () => {
    expect(parseParameterTable({ type: "paragraph" })).toBeNull();
    expect(parseParameterTable({ type: "table", content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text: "温度" }]] }] } })).toBeNull();
    // key はあるが value が空 → 除外され、結果が空なら null
    expect(parseParameterTable({
      type: "table",
      content: { type: "tableContent", rows: [
        { cells: [[{ type: "text", text: "温度" }]] },
        { cells: [[{ type: "text", text: "" }]] },
      ] },
    })).toBeNull();
  });
});

// ──────────────────────────────────
// Phase 3: parseStructuredTable 単体テスト
// ──────────────────────────────────

describe("parseStructuredTable", () => {
  it("テーブルをヘッダー=key、セル=value で構造化する", () => {
    const block = {
      type: "table",
      content: {
        rows: [
          { cells: [[{ type: "text", text: "名前" }], [{ type: "text", text: "量" }]] },
          { cells: [[{ type: "text", text: "Cu" }], [{ type: "text", text: "1g" }]] },
          { cells: [[{ type: "text", text: "Zn" }], [{ type: "text", text: "0.5g" }]] },
        ],
      },
    };

    const result = parseStructuredTable(block);
    expect(result).not.toBeNull();
    expect(result!.rows).toHaveLength(2);
    expect(result!.rows[0]).toEqual({ name: "Cu", attrs: { "量": "1g" } });
    expect(result!.rows[1]).toEqual({ name: "Zn", attrs: { "量": "0.5g" } });
  });

  it("テーブル以外のブロックは null を返す", () => {
    expect(parseStructuredTable({ type: "paragraph" })).toBeNull();
  });

  it("ヘッダーだけのテーブルは null を返す", () => {
    const block = {
      type: "table",
      content: {
        rows: [
          { cells: [[{ type: "text", text: "名前" }]] },
        ],
      },
    };
    expect(parseStructuredTable(block)).toBeNull();
  });

  it("先頭セルの tableRowIdentity を構造化行へ転写する", () => {
    const block = {
      type: "table",
      content: {
        rows: [
          { cells: [[{ type: "text", text: "名前" }]] },
          {
            cells: [{
              type: "tableCell",
              content: [{ type: "text", text: "Cu", styles: { tableRowIdentity: "row_cu" } }],
            }],
          },
        ],
      },
    };
    expect(parseStructuredTable(block)?.rows).toEqual([
      { name: "Cu", attrs: {}, rowIdentity: "row_cu" },
    ]);
  });
});

// ──────────────────────────────────
// Phase 3: extractRelations ユーティリティ
// ──────────────────────────────────

describe("extractRelations", () => {
  it("埋め込み関係をフラットなリストに展開する", () => {
    const doc = generateProvDocument({
      blocks: curryBlocks,
      labels: curryLabels,
      links: curryLinks,
    });
    const relations = extractRelations(doc);
    expect(relations.length).toBeGreaterThan(0);

    // used, wasGeneratedBy が含まれる（hasAttribute は廃止 — 属性は埋め込み）
    const types = new Set(relations.map((r) => r["@type"]));
    expect(types.has("prov:used")).toBe(true);
    expect(types.has("prov:wasGeneratedBy")).toBe(true);
    expect(types.has("graphium:hasAttribute")).toBe(false);
  });
});

// ──────────────────────────────────
// 孤立リンクのクリーンアップ
// ──────────────────────────────────

describe("孤立リンク（G-ORPHAN-LINK）", () => {
  it("削除済みブロックへの informed_by リンクは合成Entity を生成しない", () => {
    // h2-cut → h2-fry のリンクがあるが、h2-cut は削除済み（blocks に含まれない）
    const blocksWithoutCut = curryBlocks.filter((b) => b.id !== "h2-cut" && b.id !== "used-vegs");
    const labelsWithoutCut = new Map([
      ["h2-fry", "procedure"],
      ["cond-fire", "attribute"],
      ["h2-simmer", "procedure"],
      ["result-curry", "output"],
    ]);
    const linksWithOrphan = [
      { id: "link-1", sourceBlockId: "h2-fry", targetBlockId: "h2-cut", type: "informed_by" as const, layer: "prov" as const, createdBy: "human" as const },
      { id: "link-2", sourceBlockId: "h2-simmer", targetBlockId: "h2-fry", type: "informed_by" as const, layer: "prov" as const, createdBy: "human" as const },
    ];

    const doc = generateProvDocument({ blocks: blocksWithoutCut, labels: labelsWithoutCut, links: linksWithOrphan });

    // 削除済みブロック（h2-cut）の合成 Entity が生成されていないこと
    const orphanSynthetic = doc["@graph"].filter((n) => n["@id"] === "result_synthetic_h2-cut");
    expect(orphanSynthetic).toHaveLength(0);

    // 削除済みブロック参照のノードが存在しないこと
    const orphanNodes = doc["@graph"].filter((n) => n["graphium:blockId"] === "h2-cut");
    expect(orphanNodes).toHaveLength(0);

    // 有効なリンク（h2-simmer → h2-fry）の合成 Entity は正常に生成されること
    const validSynthetic = doc["@graph"].filter((n) => n["@id"] === "result_synthetic_h2-fry");
    expect(validSynthetic).toHaveLength(1);
  });

  it("削除済みブロックへのリンクに broken-link 警告が出る", () => {
    const blocksWithoutCut = curryBlocks.filter((b) => b.id !== "h2-cut" && b.id !== "used-vegs");
    const labelsWithoutCut = new Map([
      ["h2-fry", "procedure"],
      ["cond-fire", "attribute"],
      ["h2-simmer", "procedure"],
      ["result-curry", "output"],
    ]);
    const linksWithOrphan = [
      { id: "link-1", sourceBlockId: "h2-fry", targetBlockId: "h2-cut", type: "informed_by" as const, layer: "prov" as const, createdBy: "human" as const },
    ];

    const doc = generateProvDocument({ blocks: blocksWithoutCut, labels: labelsWithoutCut, links: linksWithOrphan });
    const warnings = getWarnings(doc);

    expect(warnings.some((w: any) => w.type === "broken-link")).toBe(true);
  });

  it("外部ノートの target block はローカルに無くても broken-link にしない", () => {
    const externalLink = {
      id: "external-link",
      sourceBlockId: "h2-fry",
      targetBlockId: "source-step",
      targetNoteId: "source-note",
      targetEntityId: "output-1",
      type: "informed_by" as const,
      layer: "prov" as const,
      createdBy: "human" as const,
    };
    const doc = generateProvDocument({
      blocks: curryBlocks,
      labels: curryLabels,
      links: [externalLink],
    });

    expect(getWarnings(doc).some((w: any) => w.type === "broken-link")).toBe(false);
    expect(
      getRelations(doc).some(
        (relation) =>
          relation.from === "activity_h2-fry" &&
          relation.to === "activity_source-step",
      ),
    ).toBe(false);
  });

  it("ソースブロックが削除済みのリンクもスキップされる", () => {
    // h2-fry が削除されたが、h2-fry → h2-cut のリンクが残っている場合
    const blocksWithoutFry = curryBlocks.filter((b) => b.id !== "h2-fry" && b.id !== "cond-fire");
    const labelsWithoutFry = new Map([
      ["h2-cut", "procedure"],
      ["used-vegs", "material"],
      ["h2-simmer", "procedure"],
      ["result-curry", "output"],
    ]);
    const linksWithOrphanSource = [
      { id: "link-1", sourceBlockId: "h2-fry", targetBlockId: "h2-cut", type: "informed_by" as const, layer: "prov" as const, createdBy: "human" as const },
    ];

    const doc = generateProvDocument({ blocks: blocksWithoutFry, labels: labelsWithoutFry, links: linksWithOrphanSource });

    // 削除済みソースブロックの Activity が生成されていないこと
    const orphanActivity = doc["@graph"].filter((n) => n["@id"] === "activity_h2-fry");
    expect(orphanActivity).toHaveLength(0);

    // 警告が出ること
    const warnings = getWarnings(doc);
    expect(warnings.some((w: any) => w.type === "broken-link")).toBe(true);
  });

  it("有効なリンクは引き続き正常に処理される", () => {
    // 正常なカレーシナリオ — 孤立リンクなし
    const doc = generateProvDocument({ blocks: curryBlocks, labels: curryLabels, links: curryLinks });

    expect(getWarnings(doc)).toHaveLength(0);

    const relations = getRelations(doc);
    const usedRels = relations.filter((r) => r["@type"] === "prov:used");
    expect(usedRels.length).toBeGreaterThanOrEqual(3);
  });
});

// ──────────────────────────────────
// メディアブロックの PROV Entity 化
// ──────────────────────────────────

describe("メディアブロック → PROV Entity", () => {
  it("[材料] セクション内の画像が Entity (prov:used) になる", () => {
    const blocks = [
      {
        id: "h2-mix",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "混合する" }],
        children: [],
      },
      {
        id: "mat-para",
        type: "paragraph",
        content: [{ type: "text", text: "Cu粉末" }],
        children: [],
      },
      {
        id: "img-cu",
        type: "image",
        props: { url: "https://lh3.googleusercontent.com/d/abc123=s0", name: "Cu_sample.png" },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-mix", "procedure"],
      ["mat-para", "material"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    // メディア Entity が生成されている
    const mediaEntity = doc["@graph"].find((n) => n["@id"] === "entity_media_img-cu");
    expect(mediaEntity).toBeDefined();
    expect(mediaEntity!["rdfs:label"]).toBe("Cu_sample.png");
    expect(mediaEntity!["graphium:mediaType"]).toBe("image");
    expect(mediaEntity!["graphium:mediaUrl"]).toBe("https://lh3.googleusercontent.com/d/abc123=s0");
    expect(mediaEntity!["graphium:entityType"]).toBe("material");

    // prov:used 関係
    const relations = getRelations(doc);
    const mediaUsed = relations.filter((r) => r.to === "entity_media_img-cu" && r["@type"] === "prov:used");
    expect(mediaUsed).toHaveLength(1);
    expect(mediaUsed[0].from).toBe("activity_h2-mix");
  });

  it("[結果] セクション内の画像が Entity (prov:wasGeneratedBy) になる", () => {
    const blocks = [
      {
        id: "h2-eval",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "評価する" }],
        children: [],
      },
      {
        id: "res-para",
        type: "paragraph",
        content: [{ type: "text", text: "XRD結果" }],
        children: [],
      },
      {
        id: "img-xrd",
        type: "image",
        props: { url: "https://lh3.googleusercontent.com/d/xrd456=s0", name: "XRD_result.png" },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-eval", "procedure"],
      ["res-para", "output"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    const mediaEntity = doc["@graph"].find((n) => n["@id"] === "result_media_img-xrd");
    expect(mediaEntity).toBeDefined();
    expect(mediaEntity!["rdfs:label"]).toBe("XRD_result.png");
    expect(mediaEntity!["graphium:mediaType"]).toBe("image");

    const relations = getRelations(doc);
    const genRels = relations.filter((r) => r.from === "result_media_img-xrd" && r["@type"] === "prov:wasGeneratedBy");
    expect(genRels).toHaveLength(1);
    expect(genRels[0].to).toBe("activity_h2-eval");
  });

  it("[ツール] セクション内の画像が Entity (prov:used, entityType=tool) になる", () => {
    const blocks = [
      {
        id: "h2-sinter",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "焼成する" }],
        children: [],
      },
      {
        id: "tool-para",
        type: "paragraph",
        content: [{ type: "text", text: "電気炉" }],
        children: [],
      },
      {
        id: "img-furnace",
        type: "image",
        props: { url: "https://example.com/furnace.jpg", name: "furnace.jpg" },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-sinter", "procedure"],
      ["tool-para", "tool"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    const mediaEntity = doc["@graph"].find((n) => n["@id"] === "entity_media_img-furnace");
    expect(mediaEntity).toBeDefined();
    expect(mediaEntity!["graphium:entityType"]).toBe("tool");
  });

  it("ラベルなしセクションのメディアは Entity 化しない", () => {
    const blocks = [
      {
        id: "h2-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "ステップ" }],
        children: [],
      },
      {
        id: "para-text",
        type: "paragraph",
        content: [{ type: "text", text: "メモ" }],
        children: [],
      },
      {
        id: "img-memo",
        type: "image",
        props: { url: "https://example.com/memo.png", name: "memo.png" },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-step", "procedure"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    const mediaEntity = doc["@graph"].find((n) => n["@id"].includes("media"));
    expect(mediaEntity).toBeUndefined();
  });

  it("同一 URL のメディアが複数箇所で使われたら 1 Entity にまとめる", () => {
    const sharedUrl = "https://lh3.googleusercontent.com/d/shared123=s0";
    const blocks = [
      {
        id: "h2-step1",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "ステップ1" }],
        children: [],
      },
      {
        id: "mat1",
        type: "paragraph",
        content: [{ type: "text", text: "材料A" }],
        children: [],
      },
      {
        id: "img-1",
        type: "image",
        props: { url: sharedUrl, name: "shared.png" },
        children: [],
      },
      {
        id: "h2-step2",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "ステップ2" }],
        children: [],
      },
      {
        id: "mat2",
        type: "paragraph",
        content: [{ type: "text", text: "材料B" }],
        children: [],
      },
      {
        id: "img-2",
        type: "image",
        props: { url: sharedUrl, name: "shared.png" },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-step1", "procedure"],
      ["mat1", "material"],
      ["h2-step2", "procedure"],
      ["mat2", "material"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    // 同一 URL → Entity は 1 つだけ
    const mediaEntities = doc["@graph"].filter((n) => n["@id"].includes("media"));
    expect(mediaEntities).toHaveLength(1);
    expect(mediaEntities[0]["rdfs:label"]).toBe("shared.png");

    // 2つの Activity から prov:used される
    const relations = getRelations(doc);
    const usedRels = relations.filter(
      (r) => r.to === mediaEntities[0]["@id"] && r["@type"] === "prov:used"
    );
    expect(usedRels).toHaveLength(2);
    expect(usedRels.map((r) => r.from).sort()).toEqual(["activity_h2-step1", "activity_h2-step2"]);
  });

  it("見出しでラベルコンテキストがリセットされる", () => {
    const blocks = [
      {
        id: "h2-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "ステップ" }],
        children: [],
      },
      {
        id: "mat",
        type: "paragraph",
        content: [{ type: "text", text: "材料" }],
        children: [],
      },
      {
        id: "h3-note",
        type: "heading",
        props: { level: 3 },
        content: [{ type: "text", text: "補足" }],
        children: [],
      },
      {
        id: "img-after-heading",
        type: "image",
        props: { url: "https://example.com/note.png", name: "note.png" },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-step", "procedure"],
      ["mat", "material"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    // ラベルなし見出し後のメディアは Entity 化されない
    const mediaEntity = doc["@graph"].find((n) => n["@id"].includes("media"));
    expect(mediaEntity).toBeUndefined();
  });

  it("動画・音声・PDF もメディア Entity として扱われる", () => {
    const blocks = [
      {
        id: "h2-observe",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "観察する" }],
        children: [],
      },
      {
        id: "res-label",
        type: "paragraph",
        content: [{ type: "text", text: "観察結果" }],
        children: [],
      },
      {
        id: "vid-result",
        type: "video",
        props: { url: "https://example.com/reaction.mp4", name: "reaction.mp4" },
        children: [],
      },
      {
        id: "pdf-report",
        type: "pdf",
        props: { url: "https://example.com/report.pdf", name: "report.pdf" },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-observe", "procedure"],
      ["res-label", "output"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    const vidEntity = doc["@graph"].find((n) => n["@id"] === "result_media_vid-result");
    expect(vidEntity).toBeDefined();
    expect(vidEntity!["graphium:mediaType"]).toBe("video");

    const pdfEntity = doc["@graph"].find((n) => n["@id"] === "result_media_pdf-report");
    expect(pdfEntity).toBeDefined();
    expect(pdfEntity!["graphium:mediaType"]).toBe("pdf");
  });

  it("props.name がない場合は URL からラベルを取得する", () => {
    const blocks = [
      {
        id: "h2-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "ステップ" }],
        children: [],
      },
      {
        id: "mat",
        type: "paragraph",
        content: [{ type: "text", text: "材料" }],
        children: [],
      },
      {
        id: "img-noname",
        type: "image",
        props: { url: "https://lh3.googleusercontent.com/d/fileId123=s0" },
        children: [],
      },
    ];
    const labels = new Map([
      ["h2-step", "procedure"],
      ["mat", "material"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    const mediaEntity = doc["@graph"].find((n) => n["@id"] === "entity_media_img-noname");
    expect(mediaEntity).toBeDefined();
    // URL からファイル名部分を取得
    expect(mediaEntity!["rdfs:label"]).toBeTruthy();
    expect(mediaEntity!["rdfs:label"].length).toBeGreaterThan(0);
  });
});

// ──────────────────────────────────
// 子ブロックの暗黙的属性化
// ──────────────────────────────────

describe("子ブロック（インデント）→ 親 Entity の属性", () => {
  it("[結果] の子画像が属性（mediaUrl 付き）として埋め込まれる", () => {
    const imgUrl = "https://lh3.googleusercontent.com/d/xrd789=s0";
    const blocks = [
      {
        id: "h2-eval",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "評価する" }],
        children: [],
      },
      {
        id: "res-para",
        type: "paragraph",
        content: [{ type: "text", text: "XRD結果" }],
        children: [
          {
            id: "child-img",
            type: "image",
            props: { url: imgUrl, name: "XRD_pattern.png" },
            children: [],
          },
        ],
      },
    ];
    const labels = new Map([
      ["h2-eval", "procedure"],
      ["res-para", "output"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    const resultEntity = doc["@graph"].find((n) => n["@id"] === "result_res-para");
    expect(resultEntity).toBeDefined();
    expect(resultEntity!["graphium:attributes"]).toBeDefined();

    const mediaAttr = resultEntity!["graphium:attributes"]!.find(
      (a: any) => a["rdfs:label"] === "XRD_pattern.png"
    );
    expect(mediaAttr).toBeDefined();
    expect(mediaAttr!["graphium:mediaUrl"]).toBe(imgUrl);

    // 子ブロックとして処理されたメディアは独立 Entity にならない
    const mediaEntity = doc["@graph"].find((n) => n["@id"].includes("media"));
    expect(mediaEntity).toBeUndefined();
  });

  it("[材料] の子画像が属性として埋め込まれる", () => {
    const blocks = [
      {
        id: "h2-mix",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "混合する" }],
        children: [],
      },
      {
        id: "mat-para",
        type: "paragraph",
        content: [{ type: "text", text: "Cu粉末" }],
        children: [
          {
            id: "child-photo",
            type: "image",
            props: { url: "https://example.com/cu.jpg", name: "Cu_photo.jpg" },
            children: [],
          },
        ],
      },
    ];
    const labels = new Map([
      ["h2-mix", "procedure"],
      ["mat-para", "material"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    const entity = doc["@graph"].find((n) => n["@id"] === "entity_mat-para");
    expect(entity).toBeDefined();
    expect(entity!["graphium:attributes"]).toHaveLength(1);
    expect(entity!["graphium:attributes"]![0]["rdfs:label"]).toBe("Cu_photo.jpg");
    expect(entity!["graphium:attributes"]![0]["graphium:mediaUrl"]).toBe("https://example.com/cu.jpg");
  });

  it("ラベル付きの子ブロックは暗黙的属性化されない（二重処理防止）", () => {
    const blocks = [
      {
        id: "h2-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "ステップ" }],
        children: [],
      },
      {
        id: "res-para",
        type: "paragraph",
        content: [{ type: "text", text: "結果" }],
        children: [
          {
            id: "child-labeled",
            type: "paragraph",
            content: [{ type: "text", text: "温度 800°C" }],
            children: [],
          },
        ],
      },
    ];
    const labels = new Map([
      ["h2-step", "procedure"],
      ["res-para", "output"],
      ["child-labeled", "attribute"],
    ]);

    const doc = generateProvDocument({ blocks, labels, links: [] });

    const resultEntity = doc["@graph"].find((n) => n["@id"] === "result_res-para");
    expect(resultEntity).toBeDefined();

    // [属性] ラベル経由の属性のみ（暗黙的属性は追加されない）
    const attrs = resultEntity!["graphium:attributes"] ?? [];
    const tempAttrs = attrs.filter((a: any) => a["rdfs:label"] === "温度 800°C");
    expect(tempAttrs).toHaveLength(1);
  });
});

// ──────────────────────────────────────────────
// Phase D-1: インラインハイライトから PROV Entity / Attribute 生成
// ──────────────────────────────────────────────
describe("インラインハイライト → PROV Entity / Attribute (Phase D-1)", () => {
  const styled = (text: string, styles: Record<string, string | boolean> = {}) => ({
    type: "text",
    text,
    styles,
  });

  it("inlineMaterial 1 つ → Entity (prov:Entity, subtype=material) + prov:used", () => {
    const blocks = [
      {
        id: "h-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step1" }],
        children: [],
      },
      {
        id: "p-body",
        type: "paragraph",
        content: [
          styled("NaCl", { inlineMaterial: "ent_nacl" }),
          styled(" を 5g 投入", {}),
        ],
        children: [],
      },
    ];
    const labels = new Map([["h-step", "procedure"]]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const ent = doc["@graph"].find((n) => n["@id"] === "inline_material_ent_nacl");
    expect(ent).toBeDefined();
    expect(ent!["@type"]).toBe("prov:Entity");
    expect(ent!["rdfs:label"]).toBe("NaCl");
    expect(ent!["graphium:entityType"]).toBe("material");

    const acts = doc["@graph"].find((n) => n["@id"] === "activity_h-step");
    const used = (acts as any)["prov:used"] ?? [];
    expect(used.some((u: any) => u["@id"] === "inline_material_ent_nacl")).toBe(true);
  });

  it("inlineOutput → prov:wasGeneratedBy", () => {
    const blocks = [
      {
        id: "h-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step1" }],
        children: [],
      },
      {
        id: "p-out",
        type: "paragraph",
        content: [
          styled("透明溶液", { inlineOutput: "ent_sol" }),
          styled(" が得られた"),
        ],
        children: [],
      },
    ];
    const labels = new Map([["h-step", "procedure"]]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const ent = doc["@graph"].find((n) => n["@id"] === "inline_output_ent_sol");
    expect(ent).toBeDefined();
    expect(ent!["prov:wasGeneratedBy"]?.[0]?.["@id"]).toBe("activity_h-step");
  });

  it("inlineAttribute は隣接 Entity の attribute として埋め込まれる", () => {
    const blocks = [
      {
        id: "h-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step1" }],
        children: [],
      },
      {
        id: "p-body",
        type: "paragraph",
        content: [
          styled("NaCl", { inlineMaterial: "ent_nacl" }),
          styled(" "),
          styled("5g", { inlineAttribute: "ent_5g" }),
          styled(" を投入"),
        ],
        children: [],
      },
    ];
    const labels = new Map([["h-step", "procedure"]]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const nacl = doc["@graph"].find((n) => n["@id"] === "inline_material_ent_nacl");
    expect(nacl).toBeDefined();
    const attrs = nacl!["graphium:attributes"] ?? [];
    expect(attrs.some((a: any) => a["rdfs:label"] === "5g")).toBe(true);

    // attribute は独立 Entity ノードを作らない
    expect(doc["@graph"].find((n) => n["@id"] === "inline_attribute_ent_5g")).toBeUndefined();
  });

  it("inlineAttribute が同ブロックに Entity を持たない時は Activity の attribute になる", () => {
    const blocks = [
      {
        id: "h-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step1" }],
        children: [],
      },
      {
        id: "p-body",
        type: "paragraph",
        content: [
          styled("80°C", { inlineAttribute: "ent_temp" }),
          styled(" の条件で実施"),
        ],
        children: [],
      },
    ];
    const labels = new Map([["h-step", "procedure"]]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const act = doc["@graph"].find((n) => n["@id"] === "activity_h-step");
    expect(act).toBeDefined();
    const attrs = act!["graphium:attributes"] ?? [];
    expect(attrs.some((a: any) => a["rdfs:label"] === "80°C")).toBe(true);
  });

  it("同 entityId の複数 text inline は 1 Entity に集約され、テキストが連結される", () => {
    const blocks = [
      {
        id: "h-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step1" }],
        children: [],
      },
      {
        id: "p-body",
        type: "paragraph",
        content: [
          styled("Na", { inlineMaterial: "ent_nacl" }),
          styled("Cl", { inlineMaterial: "ent_nacl" }),
          styled(" を投入"),
        ],
        children: [],
      },
    ];
    const labels = new Map([["h-step", "procedure"]]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const ent = doc["@graph"].find((n) => n["@id"] === "inline_material_ent_nacl");
    expect(ent).toBeDefined();
    expect(ent!["rdfs:label"]).toBe("NaCl");
  });

  it("Activity スコープ外（procedure 見出し前）のインラインは Activity edge を持たない", () => {
    const blocks = [
      {
        id: "p-orphan",
        type: "paragraph",
        content: [styled("孤立 NaCl", { inlineMaterial: "ent_orph" })],
        children: [],
      },
      {
        id: "h-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step1" }],
        children: [],
      },
    ];
    const labels = new Map([["h-step", "procedure"]]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const ent = doc["@graph"].find((n) => n["@id"] === "inline_material_ent_orph");
    expect(ent).toBeDefined();
    // Activity 側の prov:used に含まれない
    const act = doc["@graph"].find((n) => n["@id"] === "activity_h-step") as any;
    const used = act?.["prov:used"] ?? [];
    expect(used.some((u: any) => u["@id"] === "inline_material_ent_orph")).toBe(false);
  });
});

// ──────────────────────────────────────────────
// Phase D-2: Plan / Result phase scoping
// ──────────────────────────────────────────────
describe("Plan / Result phase スコーピング (Phase D-2)", () => {
  const styled = (text: string, styles: Record<string, string | boolean> = {}) => ({
    type: "text",
    text,
    styles,
  });

  it("#plan 配下のインライン Entity は graphium:phase=plan で識別される（型は prov:Entity のまま）", () => {
    const blocks = [
      { id: "h-step", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step1" }], children: [] },
      { id: "h-plan", type: "heading", props: { level: 3 }, content: [{ type: "text", text: "計画" }], children: [] },
      { id: "p-plan", type: "paragraph", content: [styled("NaCl", { inlineMaterial: "ent_nacl" }), styled(" 5g 予定")], children: [] },
    ];
    const labels = new Map([
      ["h-step", "procedure"],
      ["h-plan", "plan"],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const planEnt = doc["@graph"].find((n) => n["@id"] === "inline_material_ent_nacl_plan");
    expect(planEnt).toBeDefined();
    // PROV-DM 厳密性: 個別の予定物質を prov:Plan 型にしない（Plan は計画書全体を指す概念）
    expect(planEnt!["@type"]).toBe("prov:Entity");
    expect(planEnt!["graphium:phase"]).toBe("plan");
  });

  it("#result 配下のインライン Entity は execution（既存挙動）+ graphium:phase=result", () => {
    const blocks = [
      { id: "h-step", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step1" }], children: [] },
      { id: "h-result", type: "heading", props: { level: 3 }, content: [{ type: "text", text: "結果" }], children: [] },
      { id: "p-res", type: "paragraph", content: [styled("NaCl", { inlineMaterial: "ent_nacl" }), styled(" 5.02g 実測")], children: [] },
    ];
    const labels = new Map([
      ["h-step", "procedure"],
      ["h-result", "result"],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const execEnt = doc["@graph"].find((n) => n["@id"] === "inline_material_ent_nacl");
    expect(execEnt).toBeDefined();
    expect(execEnt!["@type"]).toBe("prov:Entity");
    expect(execEnt!["graphium:phase"]).toBe("result");
  });

  it("phase 未指定（procedure 直下）は graphium:phase=execution のデフォルト", () => {
    const blocks = [
      { id: "h-step", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step1" }], children: [] },
      { id: "p-body", type: "paragraph", content: [styled("NaCl", { inlineMaterial: "ent_nacl" })], children: [] },
    ];
    const labels = new Map([["h-step", "procedure"]]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const ent = doc["@graph"].find((n) => n["@id"] === "inline_material_ent_nacl");
    expect(ent!["graphium:phase"]).toBe("execution");
  });

  it("同 entityId が plan/result 両方にある時、execution → plan に prov:wasDerivedFrom エッジ", () => {
    const blocks = [
      { id: "h-step", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step1" }], children: [] },
      { id: "h-plan", type: "heading", props: { level: 3 }, content: [{ type: "text", text: "計画" }], children: [] },
      { id: "p-plan", type: "paragraph", content: [styled("NaCl", { inlineMaterial: "ent_nacl" })], children: [] },
      { id: "h-result", type: "heading", props: { level: 3 }, content: [{ type: "text", text: "結果" }], children: [] },
      { id: "p-res", type: "paragraph", content: [styled("NaCl", { inlineMaterial: "ent_nacl" })], children: [] },
    ];
    const labels = new Map([
      ["h-step", "procedure"],
      ["h-plan", "plan"],
      ["h-result", "result"],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const planEnt = doc["@graph"].find((n) => n["@id"] === "inline_material_ent_nacl_plan");
    const execEnt = doc["@graph"].find((n) => n["@id"] === "inline_material_ent_nacl");
    expect(planEnt).toBeDefined();
    expect(execEnt).toBeDefined();

    // execution Entity に wasDerivedFrom が含まれ、plan Entity を指している
    const derivations = (execEnt as any)["prov:wasDerivedFrom"] ?? [];
    expect(derivations.some((s: any) => s["@id"] === "inline_material_ent_nacl_plan")).toBe(true);
  });

  it("plan / result 見出しは Activity を生まず、procedure の Activity スコープを保つ", () => {
    const blocks = [
      { id: "h-step", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step1" }], children: [] },
      { id: "h-plan", type: "heading", props: { level: 3 }, content: [{ type: "text", text: "計画" }], children: [] },
      { id: "p-plan", type: "paragraph", content: [styled("NaCl", { inlineMaterial: "ent_nacl" })], children: [] },
    ];
    const labels = new Map([
      ["h-step", "procedure"],
      ["h-plan", "plan"],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    // Activity は h-step だけ
    const activities = doc["@graph"].filter((n) => n["@type"] === "prov:Activity");
    expect(activities).toHaveLength(1);
    expect(activities[0]["@id"]).toBe("activity_h-step");

    // h-plan に対する Activity は作られない
    expect(doc["@graph"].find((n) => n["@id"] === "activity_h-plan")).toBeUndefined();

    // 計画 Entity は activity_h-step の prov:used に含まれる
    const stepAct = doc["@graph"].find((n) => n["@id"] === "activity_h-step");
    const used = (stepAct as any)["prov:used"] ?? [];
    expect(used.some((u: any) => u["@id"] === "inline_material_ent_nacl_plan")).toBe(true);
  });
});

// ──────────────────────────────────────────────
// Phase D-3-β: メディアブロックのインラインラベル
// ──────────────────────────────────────────────
describe("メディアブロックの url・name が読めない値でも、来歴の生成を止めない", () => {
  // 来歴の生成は、保存のたびにタイマーで走る。ここで投げると、そのノートの来歴のグラフが黙って作られない
  const step = { id: "h-step", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step1" }], children: [] };
  const labels = new Map([["h-step", "procedure"]]);

  it("復号できない % を含む url（名前なし）は、そのままの文字を名前にする", () => {
    const blocks = [step, { id: "img-1", type: "image", props: { url: "https://example.com/50%off.png" }, content: undefined, children: [] }];
    const mediaInlineLabels = new Map([["img-1", { label: "output" as const, entityId: "ent_img" }]]);
    const doc = generateProvDocument({ blocks, labels, links: [], mediaInlineLabels });
    const ent = doc["@graph"].find((n) => n["@id"] === "inline_output_ent_img");
    expect(ent!["rdfs:label"]).toBe("50%off.png");
    expect((ent as any)["graphium:mediaUrl"]).toBe("https://example.com/50%off.png");
  });

  it("ラベルの付いた段落の下の画像でも同じ", () => {
    const blocks = [
      step,
      {
        id: "p-mat",
        type: "paragraph",
        props: {},
        content: [{ type: "text", text: "試料" }],
        children: [{ id: "img-2", type: "image", props: { url: "https://example.com/a%E0%A4%A" }, content: undefined, children: [] }],
      },
    ];
    const withMaterial = new Map([...labels, ["p-mat", "material"]]);
    expect(() => generateProvDocument({ blocks, labels: withMaterial, links: [] })).not.toThrow();
  });

  it.each([{ url: 5 }, { url: null }, { url: "https://example.com/a.png", name: 5 }, { url: "https://example.com/a.png", name: true }, { name: { a: 1 } }])(
    "文字列でない url・name（%j）でも投げない",
    (props) => {
      const blocks = [step, { id: "img-3", type: "image", props, content: undefined, children: [] }];
      const mediaInlineLabels = new Map([["img-3", { label: "output" as const, entityId: "ent_img3" }]]);
      expect(() => generateProvDocument({ blocks, labels, links: [], mediaInlineLabels })).not.toThrow();
      expect(() => generateProvDocument({ blocks, labels, links: [] })).not.toThrow();
    },
  );
});

describe("メディアブロック × インラインラベル (Phase D-3-β)", () => {
  it("image ブロックに mediaInlineLabels で output ラベルを付与 → prov:wasGeneratedBy + mediaUrl/mediaType", () => {
    const blocks = [
      {
        id: "h-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step1" }],
        children: [],
      },
      {
        id: "img-1",
        type: "image",
        props: { url: "https://example.com/run.png", name: "run.png" },
        content: undefined,
        children: [],
      },
    ];
    const labels = new Map([["h-step", "procedure"]]);
    const mediaInlineLabels = new Map([
      ["img-1", { label: "output" as const, entityId: "ent_run_png" }],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [], mediaInlineLabels });

    const ent = doc["@graph"].find((n) => n["@id"] === "inline_output_ent_run_png");
    expect(ent).toBeDefined();
    expect(ent!["@type"]).toBe("prov:Entity");
    expect(ent!["rdfs:label"]).toBe("run.png");
    expect((ent as any)["graphium:mediaUrl"]).toBe("https://example.com/run.png");
    expect((ent as any)["graphium:mediaType"]).toBe("image");
    // output Entity は LABEL_TO_ENTITY_SUBTYPE 対象外（material / tool のみ subtype を持つ）
    expect(ent!["prov:wasGeneratedBy"]?.[0]?.["@id"]).toBe("activity_h-step");
  });

  it("video ブロックに material ラベル → prov:used、attribute ラベルなしメディアは祖先 attribute から除外", () => {
    const blocks = [
      {
        id: "h-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step1" }],
        children: [],
      },
      {
        id: "vid-1",
        type: "video",
        props: { url: "https://example.com/sample.mp4", name: "sample.mp4" },
        content: undefined,
        children: [],
      },
    ];
    const labels = new Map([["h-step", "procedure"]]);
    const mediaInlineLabels = new Map([
      ["vid-1", { label: "material" as const, entityId: "ent_vid" }],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [], mediaInlineLabels });

    // material → prov:used
    const stepAct = doc["@graph"].find((n) => n["@id"] === "activity_h-step");
    const used = (stepAct as any)["prov:used"] ?? [];
    expect(used.some((u: any) => u["@id"] === "inline_material_ent_vid")).toBe(true);

    // 祖先の attribute としても重複登録されていない
    const acts = doc["@graph"].filter((n) => n["@type"] === "prov:Activity");
    for (const a of acts) {
      const attrs = (a as any)["graphium:attributes"] ?? [];
      expect(attrs.find((x: any) => x["graphium:blockId"] === "vid-1")).toBeUndefined();
    }
  });

  it("pdf に attribute ラベル → 親 Activity の attribute に attach", () => {
    const blocks = [
      {
        id: "h-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step1" }],
        children: [],
      },
      {
        id: "pdf-1",
        type: "pdf",
        props: { url: "https://example.com/manual.pdf", name: "manual.pdf" },
        content: undefined,
        children: [],
      },
    ];
    const labels = new Map([["h-step", "procedure"]]);
    const mediaInlineLabels = new Map([
      ["pdf-1", { label: "attribute" as const, entityId: "ent_man" }],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [], mediaInlineLabels });

    const stepAct = doc["@graph"].find((n) => n["@id"] === "activity_h-step");
    const attrs = (stepAct as any)["graphium:attributes"] ?? [];
    const pdfAttr = attrs.find((a: any) => a["rdfs:label"] === "manual.pdf");
    expect(pdfAttr).toBeDefined();
    // メディア attribute はサムネ描画のため mediaUrl / mediaType を保持する
    expect(pdfAttr["graphium:mediaUrl"]).toBe("https://example.com/manual.pdf");
    expect(pdfAttr["graphium:mediaType"]).toBe("pdf");
  });

  it("image に attribute（パラメータ）ラベル → attribute が mediaUrl/mediaType を保持しサムネ表示できる", () => {
    const blocks = [
      {
        id: "h-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step1" }],
        children: [],
      },
      {
        id: "img-attr",
        type: "image",
        props: { url: "https://example.com/spec.png", name: "spec.png" },
        content: undefined,
        children: [],
      },
    ];
    const labels = new Map([["h-step", "procedure"]]);
    const mediaInlineLabels = new Map([
      ["img-attr", { label: "attribute" as const, entityId: "ent_spec" }],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [], mediaInlineLabels });

    const stepAct = doc["@graph"].find((n) => n["@id"] === "activity_h-step");
    const attrs = (stepAct as any)["graphium:attributes"] ?? [];
    const imgAttr = attrs.find((a: any) => a["graphium:blockId"] === "img-attr");
    expect(imgAttr).toBeDefined();
    expect(imgAttr["rdfs:label"]).toBe("spec.png");
    // ここが回帰ポイント: mediaUrl/mediaType が無いと view がファイル名表示にフォールバックする
    expect(imgAttr["graphium:mediaUrl"]).toBe("https://example.com/spec.png");
    expect(imgAttr["graphium:mediaType"]).toBe("image");
  });

  it("mediaInlineLabels が無い場合は従来の [材料] パラグラフ配下の画像 → entity_media_<id> が機能する（後方互換）", () => {
    const blocks = [
      {
        id: "h-step",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step1" }],
        children: [],
      },
      {
        id: "mat-para",
        type: "paragraph",
        content: [{ type: "text", text: "Cu粉末" }],
        children: [],
      },
      {
        id: "img-1",
        type: "image",
        props: { url: "https://example.com/x.png", name: "x.png" },
        children: [],
      },
    ];
    const labels = new Map([
      ["h-step", "procedure"],
      ["mat-para", "material"],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [] });
    expect(doc["@graph"].find((n) => n["@id"] === "entity_media_img-1")).toBeDefined();
  });
});

// ──────────────────────────────────
// Phase F: Parameter 親 Entity 明示指定（attribute binding）
// ──────────────────────────────────
describe("Parameter 親 Entity 明示指定（Phase F）", () => {
  // Step 1 と Step 2 を持つ doc。Step 2 の Parameter が Step 1 の Material を指す
  const blocks = [
    {
      id: "h-step1",
      type: "heading",
      props: { level: 2 },
      content: [{ type: "text", text: "Step 1" }],
      children: [],
    },
    {
      id: "p-step1",
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "NaCl",
          styles: { inlineMaterial: "ent_mat_nacl" },
        },
      ],
      children: [],
    },
    {
      id: "h-step2",
      type: "heading",
      props: { level: 2 },
      content: [{ type: "text", text: "Step 2" }],
      children: [],
    },
    {
      id: "p-step2",
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "5g",
          styles: { inlineAttribute: "ent_attr_x@ent_mat_nacl" },
        },
      ],
      children: [],
    },
  ];
  const labels = new Map([
    ["h-step1", "procedure"],
    ["h-step2", "procedure"],
  ]);

  it("クロスブロック parent override が解決され、attribute が指定 Entity に attach される", () => {
    const doc = generateProvDocument({ blocks, labels, links: [] });
    const naclNode = doc["@graph"].find((n) => n["@id"].includes("ent_mat_nacl"));
    expect(naclNode).toBeDefined();
    const attrs = (naclNode as any)?.["graphium:attributes"] ?? [];
    expect(attrs.length).toBe(1);
    expect(attrs[0]["rdfs:label"]).toBe("5g");
  });

  it("activity マーカーで親 Activity に直結される（同ブロックに Entity があっても）", () => {
    const blocksLocal = [
      {
        id: "h",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step" }],
        children: [],
      },
      {
        id: "p",
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "NaCl",
            styles: { inlineMaterial: "ent_mat_nacl" },
          },
          { type: "text", text: " " },
          {
            type: "text",
            text: "5g",
            styles: { inlineAttribute: "ent_attr_x@activity" },
          },
        ],
        children: [],
      },
    ];
    const labelsLocal = new Map([["h", "procedure"]]);
    const doc = generateProvDocument({ blocks: blocksLocal, labels: labelsLocal, links: [] });
    // Activity ノードの attributes に attach されているはず
    const actNode = doc["@graph"].find((n) => n["@type"] === "prov:Activity");
    expect(actNode).toBeDefined();
    const attrs = (actNode as any)?.["graphium:attributes"] ?? [];
    expect(attrs.find((a: any) => a["rdfs:label"] === "5g")).toBeDefined();
    // Material ノードには attach されていない
    const matNode = doc["@graph"].find((n) => n["@id"].includes("ent_mat_nacl"));
    const matAttrs = (matNode as any)?.["graphium:attributes"] ?? [];
    expect(matAttrs.find((a: any) => a["rdfs:label"] === "5g")).toBeUndefined();
  });

  it("@parent 無し（旧形式）は最寄り推論で動作する（後方互換）", () => {
    const blocksLocal = [
      {
        id: "h",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Step" }],
        children: [],
      },
      {
        id: "p",
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "NaCl",
            styles: { inlineMaterial: "ent_mat_nacl" },
          },
          { type: "text", text: " " },
          {
            type: "text",
            text: "5g",
            styles: { inlineAttribute: "ent_attr_x" },
          },
        ],
        children: [],
      },
    ];
    const labelsLocal = new Map([["h", "procedure"]]);
    const doc = generateProvDocument({ blocks: blocksLocal, labels: labelsLocal, links: [] });
    const matNode = doc["@graph"].find((n) => n["@id"].includes("ent_mat_nacl"));
    const matAttrs = (matNode as any)?.["graphium:attributes"] ?? [];
    expect(matAttrs.find((a: any) => a["rdfs:label"] === "5g")).toBeDefined();
  });
});

// ──────────────────────────────────
// シナリオ: 階層的に書かれた parameter (ネストされた子ブロック)
// 例:
//   ## Ingredients [step]
//     - Bread flour [material]
//       - Amount: 300g [attribute]
//   parameter は親ブロック (Bread flour Entity) に紐づくべき
// ──────────────────────────────────
describe("階層的 parameter の親解決", () => {
  it("ネストされた attribute は親ブロックの material Entity に紐づく", () => {
    const blocks = [
      {
        id: "h-ingredients",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Ingredients" }],
        children: [
          {
            id: "b-flour",
            type: "bulletListItem",
            content: [{ type: "text", text: "Bread flour" }],
            children: [
              {
                id: "b-flour-amount",
                type: "bulletListItem",
                content: [{ type: "text", text: "Amount: 300g" }],
                children: [],
              },
            ],
          },
          {
            id: "b-water",
            type: "bulletListItem",
            content: [{ type: "text", text: "Water" }],
            children: [
              {
                id: "b-water-amount",
                type: "bulletListItem",
                content: [{ type: "text", text: "Amount: 200g" }],
                children: [],
              },
            ],
          },
        ],
      },
    ];
    const labels = new Map([
      ["h-ingredients", "procedure"],
      ["b-flour", "material"],
      ["b-flour-amount", "attribute"],
      ["b-water", "material"],
      ["b-water-amount", "attribute"],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const flourEnt = doc["@graph"].find((n) => n["@id"] === "entity_b-flour");
    const waterEnt = doc["@graph"].find((n) => n["@id"] === "entity_b-water");
    const ingredientsAct = doc["@graph"].find((n) => n["@id"] === "activity_h-ingredients");

    // parameter は対応する Entity に attach される
    expect(flourEnt?.["graphium:attributes"]?.some((a: any) => a["rdfs:label"] === "Amount: 300g")).toBe(true);
    expect(waterEnt?.["graphium:attributes"]?.some((a: any) => a["rdfs:label"] === "Amount: 200g")).toBe(true);

    // Activity 側には parameter が漏れない
    const actAttrs = (ingredientsAct as any)?.["graphium:attributes"] ?? [];
    expect(actAttrs.some((a: any) => a["rdfs:label"]?.startsWith("Amount"))).toBe(false);
  });

  it("インラインスタイル（inlineMaterial/inlineAttribute）でも親ブロックを遡って解決する", () => {
    // 実ノートの構造:
    //   paragraph "Bread flour" (inlineMaterial)
    //     └ paragraph "Amount: 300g" (inlineAttribute)
    // ブロックレベル label は付かず、style 経由でインライン entity が付与される。
    const blocks = [
      {
        id: "h-ingredients",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Ingredients" }],
        children: [],
      },
      {
        id: "p-flour",
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "Bread flour",
            styles: { inlineMaterial: "ent_material_flour" },
          },
        ],
        children: [
          {
            id: "p-flour-amount",
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Amount: 300g",
                styles: { inlineAttribute: "ent_attribute_amount300" },
              },
            ],
            children: [],
          },
        ],
      },
    ];
    const labels = new Map([["h-ingredients", "procedure"]]);
    const doc = generateProvDocument({ blocks, labels, links: [] });

    const flourEnt = doc["@graph"].find(
      (n) => n["@id"] === "inline_material_ent_material_flour",
    );
    expect(flourEnt).toBeDefined();
    expect(
      flourEnt?.["graphium:attributes"]?.some(
        (a: any) => a["rdfs:label"] === "Amount: 300g",
      ),
    ).toBe(true);

    // Activity に parameter が漏れていないこと
    const ingredientsAct = doc["@graph"].find(
      (n) => n["@id"] === "activity_h-ingredients",
    );
    const actAttrs = (ingredientsAct as any)?.["graphium:attributes"] ?? [];
    expect(actAttrs.some((a: any) => a["rdfs:label"]?.startsWith("Amount"))).toBe(false);
  });

  it("同ブロック内 Entity がある場合は従来どおり距離ベース解決（インラインハイライト維持）", () => {
    // 「中火 5分」(attribute) は同ブロックの「フライパン」(tool) に紐づくべき
    const blocks = [
      {
        id: "h-fry",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "炒める" }],
        children: [],
      },
      {
        id: "p-mixed",
        type: "paragraph",
        content: [{ type: "text", text: "フライパンで中火 5分" }],
        children: [],
      },
    ];
    const labels = new Map([
      ["h-fry", "procedure"],
      // ブロックレベル label ではなくインラインで擬似的にテストするのは難しいので
      // ここでは block-level の attribute が同ブロック scope の Activity に落ちることだけ確認
      ["p-mixed", "attribute"],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [] });
    // 親ブロック (h-fry) は procedure なので、findParentLabeledNodeId は null を返し、
    // 従来どおり scope の Activity にフォールバックする
    const fryAct = doc["@graph"].find((n) => n["@id"] === "activity_h-fry");
    expect(fryAct?.["graphium:attributes"]?.some((a: any) => a["rdfs:label"] === "フライパンで中火 5分")).toBe(true);
  });
});

// ──────────────────────────────────
// informed_by + inline output の entity 統合（v5+, "の結果" placeholder 抑制）
// ──────────────────────────────────

describe("informed_by + inline_output（synthetic placeholder の抑制）", () => {
  const styled = (text: string, styles: Record<string, string | boolean> = {}) => ({
    type: "text",
    text,
    styles,
  });

  const buildTwoStepDoc = (params: {
    prevOutputText?: string;
    currMaterialText?: string;
    currMaterialStyle?: "inlineMaterial" | "inlineTool";
  }) => {
    const blocks: any[] = [
      { id: "h-prev", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step A" }], children: [] },
    ];
    if (params.prevOutputText !== undefined) {
      blocks.push({
        id: "p-prev",
        type: "paragraph",
        content: [styled(params.prevOutputText, { inlineOutput: "ent_prev_out" })],
        children: [],
      });
    }
    blocks.push({ id: "h-curr", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step B" }], children: [] });
    if (params.currMaterialText !== undefined) {
      blocks.push({
        id: "p-curr",
        type: "paragraph",
        content: [
          styled(params.currMaterialText, {
            [params.currMaterialStyle ?? "inlineMaterial"]: "ent_curr_mat",
          }),
        ],
        children: [],
      });
    }
    const labels = new Map([
      ["h-prev", "procedure"],
      ["h-curr", "procedure"],
    ]);
    const links = [
      {
        id: "link-1",
        sourceBlockId: "h-curr",
        targetBlockId: "h-prev",
        type: "informed_by" as const,
        layer: "prov" as const,
        createdBy: "human" as const,
      },
    ];
    return generateProvDocument({ blocks, labels, links });
  };

  it("prev に inline_output があれば synthetic 'の結果' は作らず inline_output を proxy にする", () => {
    const doc = buildTwoStepDoc({
      prevOutputText: "annealed sample",
      currMaterialText: undefined, // current 側に material 無し → unification 不成立 → proxy 経路
    });
    const synthetic = doc["@graph"].filter((n) => n["@id"].startsWith("result_synthetic_"));
    expect(synthetic).toHaveLength(0);
    // inline_output が proxy として使われている
    const currAct = doc["@graph"].find((n) => n["@id"] === "activity_h-curr") as any;
    const usedIds = (currAct?.["prov:used"] ?? []).map((u: any) => u["@id"]);
    expect(usedIds).toContain("inline_output_ent_prev_out");
  });

  it("prev の inline_output と current の inline_material が同 label なら 1 Entity に merge する", () => {
    const doc = buildTwoStepDoc({
      prevOutputText: "annealed sample",
      currMaterialText: "annealed sample",
    });
    const entities = doc["@graph"].filter((n) => n["@type"] === "prov:Entity");
    // "annealed sample" を表す Entity は inline_output_ent_prev_out 1 個のみ
    const merged = entities.filter((e) => e["rdfs:label"] === "annealed sample");
    expect(merged).toHaveLength(1);
    expect(merged[0]["@id"]).toBe("inline_output_ent_prev_out");
    // synthetic placeholder も作られない
    const synthetic = doc["@graph"].filter((n) => n["@id"].startsWith("result_synthetic_"));
    expect(synthetic).toHaveLength(0);
    // current の inline_material は graph 上から消えている
    const orphan = doc["@graph"].filter((n) => n["@id"] === "inline_material_ent_curr_mat");
    expect(orphan).toHaveLength(0);
    // merged entity が両方向に edge を持つ
    const mergedEnt = merged[0] as any;
    const usedBy = doc["@graph"]
      .filter((n) => n["@type"] === "prov:Activity")
      .filter((act: any) =>
        (act["prov:used"] ?? []).some((u: any) => u["@id"] === merged[0]["@id"]),
      );
    expect(usedBy.map((a) => a["@id"])).toContain("activity_h-curr");
    expect(mergedEnt["prov:wasGeneratedBy"]?.[0]?.["@id"]).toBe("activity_h-prev");
  });

  it("inline_output / inline_material どちらも無ければ従来通り synthetic placeholder を作る", () => {
    const doc = buildTwoStepDoc({});
    const synthetic = doc["@graph"].filter((n) => n["@id"] === "result_synthetic_h-prev");
    expect(synthetic).toHaveLength(1);
  });

  it("inline_tool も derivedFrom 経由で inline_output と merge する（label が一致すれば）", () => {
    const doc = buildTwoStepDoc({
      prevOutputText: "calibrated furnace",
      currMaterialText: "calibrated furnace",
      currMaterialStyle: "inlineTool",
    });
    const merged = doc["@graph"].filter(
      (n) => n["@type"] === "prov:Entity" && n["rdfs:label"] === "calibrated furnace",
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]["@id"]).toBe("inline_output_ent_prev_out");
  });

  // ── 出力が複数あるとき: どれを使ったかは特定できない ──
  // 「先頭の出力を勝手に proxy にする」旧挙動は、分岐（出力ごとに別の後続）
  // で誤った受け渡しを描くため撤去した。特定は unification（同名入力）で行う。

  const buildMultiOutputDoc = (withCurrMaterial: boolean) => {
    const blocks: any[] = [
      { id: "h-prev", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step A" }], children: [] },
      {
        id: "p-prev",
        type: "paragraph",
        content: [
          styled("batch A", { inlineOutput: "ent_out_a" }),
          styled(" and ", {}),
          styled("batch B", { inlineOutput: "ent_out_b" }),
        ],
        children: [],
      },
      { id: "h-curr", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step B" }], children: [] },
    ];
    if (withCurrMaterial) {
      blocks.push({
        id: "p-curr",
        type: "paragraph",
        content: [styled("batch A", { inlineMaterial: "ent_curr_mat" })],
        children: [],
      });
    }
    const labels = new Map([
      ["h-prev", "procedure"],
      ["h-curr", "procedure"],
    ]);
    const links = [
      {
        id: "link-1",
        sourceBlockId: "h-curr",
        targetBlockId: "h-prev",
        type: "informed_by" as const,
        layer: "prov" as const,
        createdBy: "human" as const,
      },
    ];
    return generateProvDocument({ blocks, labels, links });
  };

  it("prev の出力が複数で一致が無ければ、勝手に選ばず synthetic 'の結果' に落とす", () => {
    const doc = buildMultiOutputDoc(false);
    const currAct = doc["@graph"].find((n) => n["@id"] === "activity_h-curr") as any;
    const usedIds = (currAct?.["prov:used"] ?? []).map((u: any) => u["@id"]);
    expect(usedIds).not.toContain("inline_output_ent_out_a");
    expect(usedIds).not.toContain("inline_output_ent_out_b");
    expect(usedIds).toContain("result_synthetic_h-prev");
  });

  it("output テーブルの行も unification の対象になる（同名の inline 入力と merge）", () => {
    const blocks: any[] = [
      { id: "h-prev", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step A" }], children: [] },
      {
        id: "tbl-out",
        type: "table",
        content: {
          type: "tableContent",
          rows: [
            { cells: [[{ type: "text", text: "名前", styles: {} }], [{ type: "text", text: "質量", styles: {} }]] },
            { cells: [[{ type: "text", text: "batch A", styles: {} }], [{ type: "text", text: "5g", styles: {} }]] },
            { cells: [[{ type: "text", text: "batch B", styles: {} }], [{ type: "text", text: "5g", styles: {} }]] },
          ],
        },
        children: [],
      },
      { id: "h-curr", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step B" }], children: [] },
      {
        id: "p-curr",
        type: "paragraph",
        content: [styled("batch A", { inlineMaterial: "ent_curr_mat" })],
        children: [],
      },
    ];
    const labels = new Map([
      ["h-prev", "procedure"],
      ["tbl-out", "output"],
      ["h-curr", "procedure"],
    ]);
    const links = [
      {
        id: "link-1",
        sourceBlockId: "h-curr",
        targetBlockId: "h-prev",
        type: "informed_by" as const,
        layer: "prov" as const,
        createdBy: "human" as const,
      },
    ];
    const doc = generateProvDocument({ blocks, labels, links });
    // batch A はテーブル行 Entity（result_）1 つに merge され、inline 側は消える
    const batchA = doc["@graph"].filter(
      (n) => n["@type"] === "prov:Entity" && n["rdfs:label"] === "batch A",
    );
    expect(batchA).toHaveLength(1);
    expect(batchA[0]["@id"]).toBe("result_tbl-out_batch A");
    // 行の属性（質量列）はテーブル行側に保持される
    expect((batchA[0] as any)["graphium:質量"]).toBe("5g");
    // synthetic は作られない
    expect(doc["@graph"].filter((n) => n["@id"].startsWith("result_synthetic_"))).toHaveLength(0);
    // curr は batch A（テーブル行）を used、batch B は繋がらない
    const currAct = doc["@graph"].find((n) => n["@id"] === "activity_h-curr") as any;
    const usedIds = (currAct?.["prov:used"] ?? []).map((u: any) => u["@id"]);
    expect(usedIds).toContain("result_tbl-out_batch A");
    expect(usedIds).not.toContain("result_tbl-out_batch B");
  });

  // 手順グラフから足した入力は表の行（entity_*）として書かれる。span だけを対象に
  // していた頃は、同名でも出力と入力が 2 ノードに割れたまま残った
  const buildTableInputDoc = (inputRows: string[][], outputRows: string[][] = [["batch A", "5g"]]) => {
    const row = (cells: string[]) => ({ cells: cells.map((c) => [{ type: "text", text: c, styles: {} }]) });
    const blocks: any[] = [
      { id: "h-prev", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step A" }], children: [] },
      {
        id: "tbl-out",
        type: "table",
        content: { type: "tableContent", rows: [row(["名前", "質量"]), ...outputRows.map(row)] },
        children: [],
      },
      { id: "h-curr", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step B" }], children: [] },
      {
        id: "tbl-in",
        type: "table",
        content: { type: "tableContent", rows: [row(["名前", "質量", "純度"]), ...inputRows.map(row)] },
        children: [],
      },
    ];
    const labels = new Map([
      ["h-prev", "procedure"],
      ["tbl-out", "output"],
      ["h-curr", "procedure"],
      ["tbl-in", "material"],
    ]);
    const links = [
      {
        id: "link-1",
        sourceBlockId: "h-curr",
        targetBlockId: "h-prev",
        type: "informed_by" as const,
        layer: "prov" as const,
        createdBy: "human" as const,
      },
    ];
    return generateProvDocument({ blocks, labels, links });
  };

  it("表の行として書いた入力も、同名の出力と unification される", () => {
    const doc = buildTableInputDoc([["Batch  A", "", "99%"], ["溶媒", "", ""]]);
    // 大文字小文字・空白の揺れは同名として扱う（span の unification と同じ規則）
    const batchA = doc["@graph"].filter(
      (n) => n["@type"] === "prov:Entity" && (n["rdfs:label"] ?? "").toLowerCase().replace(/\s+/g, " ") === "batch a",
    );
    expect(batchA).toHaveLength(1);
    expect(batchA[0]["@id"]).toBe("result_tbl-out_batch A");
    expect(doc["@graph"].filter((n) => n["@id"].startsWith("result_synthetic_"))).toHaveLength(0);
    const currAct = doc["@graph"].find((n) => n["@id"] === "activity_h-curr") as any;
    const usedIds = (currAct?.["prov:used"] ?? []).map((u: any) => u["@id"]);
    expect(usedIds).toContain("result_tbl-out_batch A");
    // 同じ表のほかの行は入力のまま残る
    expect(usedIds).toContain("entity_tbl-in_溶媒");
    // 出力の側に無い属性は、入力の行から引き継ぐ（消さない）。出力の側の値はそのまま
    expect((batchA[0] as any)["graphium:質量"]).toBe("5g");
    expect((batchA[0] as any)["graphium:純度"]).toBe("99%");
  });

  it("属性の値が食い違うときはまとめない（作った 5g と使った 2g を 1 つに潰さない）", () => {
    const doc = buildTableInputDoc([["batch A", "2g", ""]]);
    const batchA = doc["@graph"].filter((n) => n["@type"] === "prov:Entity" && n["rdfs:label"] === "batch A");
    expect(batchA.map((n) => n["@id"]).sort()).toEqual(["entity_tbl-in_batch A", "result_tbl-out_batch A"]);
    expect((batchA.find((n) => n["@id"].startsWith("entity_")) as any)["graphium:質量"]).toBe("2g");
  });

  it("同じ表に同名で 2 行書いた入力はまとめない（2 行は意図）", () => {
    const doc = buildTableInputDoc([["batch A", "", ""], ["batch A", "", ""]]);
    const ids = doc["@graph"]
      .filter((n) => n["@type"] === "prov:Entity" && n["rdfs:label"] === "batch A")
      .map((n) => n["@id"])
      .sort();
    expect(ids).toEqual(["entity_tbl-in_batch A", "entity_tbl-in_batch A_2", "result_tbl-out_batch A"]);
    const currAct = doc["@graph"].find((n) => n["@id"] === "activity_h-curr") as any;
    const usedIds = (currAct?.["prov:used"] ?? []).map((u: any) => u["@id"]);
    expect(new Set(usedIds).size).toBe(usedIds.length);
  });

  it("まとまった行の表を端点にするリンクは、まとめ先の Entity に解決される", () => {
    const row = (cells: string[]) => ({ cells: cells.map((c) => [{ type: "text", text: c, styles: {} }]) });
    const build = (inputRows: string[][]) => {
      const blocks: any[] = [
        { id: "h-prev", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step A" }], children: [] },
        { id: "tbl-out", type: "table", content: { type: "tableContent", rows: [row(["名前"]), row(["batch A"])] }, children: [] },
        { id: "h-curr", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step B" }], children: [] },
        { id: "tbl-in", type: "table", content: { type: "tableContent", rows: [row(["名前"]), ...inputRows.map(row)] }, children: [] },
        { id: "p-x", type: "paragraph", content: [{ type: "text", text: "測定結果", styles: {} }], children: [] },
      ];
      const labels = new Map([
        ["h-prev", "procedure"],
        ["tbl-out", "output"],
        ["h-curr", "procedure"],
        ["tbl-in", "material"],
        ["p-x", "output"],
      ]);
      const base = { layer: "prov" as const, createdBy: "human" as const };
      const links = [
        { id: "l1", sourceBlockId: "h-curr", targetBlockId: "h-prev", type: "informed_by" as const, ...base },
        { id: "l2", sourceBlockId: "p-x", targetBlockId: "tbl-in", type: "derived_from" as const, ...base },
      ];
      return generateProvDocument({ blocks, labels, links });
    };
    const derivedTargets = (doc: ReturnType<typeof build>) =>
      doc["@graph"].flatMap((n: any) => (n["prov:wasDerivedFrom"] ?? []).map((d: any) => d["@id"]));
    // 1 行だけの表: 中身のない合成ノードではなく、まとまった先の実体を指す
    expect(derivedTargets(build([["batch A"]]))).toEqual(["result_tbl-out_batch A"]);
    // 2 行の表: 1 行がまとまっても「表全体」のまま。残った行へすり替わらない
    const two = derivedTargets(build([["batch A"], ["溶媒"]]));
    expect(two).not.toContain("entity_tbl-in_溶媒");
    expect(two).toEqual(["block_tbl-in"]);
  });

  it("informed_by が無ければ、表の行の入力は同名でも別のまま", () => {
    const row = (cells: string[]) => ({ cells: cells.map((c) => [{ type: "text", text: c, styles: {} }]) });
    const blocks: any[] = [
      { id: "h-prev", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step A" }], children: [] },
      { id: "tbl-out", type: "table", content: { type: "tableContent", rows: [row(["名前"]), row(["batch A"])] }, children: [] },
      { id: "h-curr", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step B" }], children: [] },
      { id: "tbl-in", type: "table", content: { type: "tableContent", rows: [row(["名前"]), row(["batch A"])] }, children: [] },
    ];
    const labels = new Map([
      ["h-prev", "procedure"],
      ["tbl-out", "output"],
      ["h-curr", "procedure"],
      ["tbl-in", "material"],
    ]);
    const doc = generateProvDocument({ blocks, labels, links: [] });
    const batchA = doc["@graph"].filter((n) => n["@type"] === "prov:Entity" && n["rdfs:label"] === "batch A");
    expect(batchA).toHaveLength(2);
  });

  it("prev の出力が複数でも、同名の入力があれば unification でその出力だけが正確に繋がる", () => {
    const doc = buildMultiOutputDoc(true);
    // batch A は 1 Entity に merge され、synthetic は作られない
    const merged = doc["@graph"].filter(
      (n) => n["@type"] === "prov:Entity" && n["rdfs:label"] === "batch A",
    );
    expect(merged).toHaveLength(1);
    expect(doc["@graph"].filter((n) => n["@id"].startsWith("result_synthetic_"))).toHaveLength(0);
    const currAct = doc["@graph"].find((n) => n["@id"] === "activity_h-curr") as any;
    const usedIds = (currAct?.["prov:used"] ?? []).map((u: any) => u["@id"]);
    expect(usedIds).toContain("inline_output_ent_out_a");
    expect(usedIds).not.toContain("inline_output_ent_out_b");
  });
});

// ──────────────────────────────────
// 画像ブロックと PROV グラフ
//
// 画像 OCR の来歴（画像 Entity → OCR Activity → 抽出テキスト）はかつて
// 自動で手順グラフに投影していたが、ユーザーが記述した手順と無関係な
// ノイズになるため撤去した。OCR テキストは page.mediaOcr サイドストアに
// 残り、検索・素材メタデータでは使われ続ける。
// ここでは「画像ブロックだけでは PROV グラフに何も現れない」ことを
// 回帰防止として固定する。
// ──────────────────────────────────

describe("画像ブロックと PROV グラフ", () => {
  const imageBlock = () => ({
    id: "img-1",
    type: "image",
    props: { url: "blob:https://example/abc", name: "receipt.png" },
    content: undefined,
    children: [],
  });

  it("ラベルの無い画像ブロックは PROV グラフに現れない", () => {
    const doc = generateProvDocument({ blocks: [imageBlock()], labels: new Map(), links: [] });
    expect(doc["@graph"]).toHaveLength(0);
  });

  it("インラインラベル済みの画像もラベル由来 Entity のみで、OCR 由来ノードは生成されない", () => {
    const doc = generateProvDocument({
      blocks: [imageBlock()],
      labels: new Map(),
      links: [],
      mediaInlineLabels: new Map([["img-1", { label: "material" as const, entityId: "ent_material_x" }]]),
    });
    const g = doc["@graph"];
    expect(g.some((n) => n["@id"] === "inline_material_ent_material_x")).toBe(true);
    expect(
      g.some(
        (n) =>
          n["@id"].startsWith("image_") ||
          n["@id"].startsWith("activity_ocr_") ||
          n["@id"].startsWith("result_ocr_"),
      ),
    ).toBe(false);
  });
});

// ── 同名の材料・道具の統合 ──

describe("同名の材料・道具は 1 Entity に統合される", () => {
  const styled = (text: string, styles: Record<string, string | boolean> = {}) => ({
    type: "text",
    text,
    styles,
  });

  const twoStepsWith = (styleKey: "inlineTool" | "inlineMaterial" | "inlineOutput", label: string) =>
    generateProvDocument({
      blocks: [
        { id: "h-a", type: "heading", props: { level: 2 }, content: [styled("Step A")], children: [] },
        { id: "p-a", type: "paragraph", content: [styled(label, { [styleKey]: "ent_x1" })], children: [] },
        { id: "h-b", type: "heading", props: { level: 2 }, content: [styled("Step B")], children: [] },
        { id: "p-b", type: "paragraph", content: [styled(label, { [styleKey]: "ent_x2" })], children: [] },
      ],
      labels: new Map([
        ["h-a", "procedure"],
        ["h-b", "procedure"],
      ]),
      links: [],
    });

  it("別の手順に同名ツールを書いても 1 ノードになり、両方から used が張られる", () => {
    const doc = twoStepsWith("inlineTool", "乳鉢");
    const tools = doc["@graph"].filter((n: any) => n["graphium:entityType"] === "tool");
    expect(tools).toHaveLength(1);
    const usedOf = (actId: string) =>
      ((doc["@graph"].find((n) => n["@id"] === actId) as any)?.["prov:used"] ?? []).map(
        (u: any) => u["@id"],
      );
    expect(usedOf("activity_h-a")).toContain(tools[0]["@id"]);
    expect(usedOf("activity_h-b")).toContain(tools[0]["@id"]);
  });

  it("材料も同様に統合される", () => {
    const doc = twoStepsWith("inlineMaterial", "Ni粉末");
    const materials = doc["@graph"].filter((n: any) => n["graphium:entityType"] === "material");
    expect(materials).toHaveLength(1);
  });

  it("output は同名でも統合しない（別の生成物でありうる）", () => {
    const doc = twoStepsWith("inlineOutput", "粉");
    const outputs = doc["@graph"].filter((n) => n["@id"].startsWith("inline_output_"));
    expect(outputs).toHaveLength(2);
  });
});

// ── 本文の印を残したまま表へ移したときの統合 ──

describe("同じ手順の中では、本文の印と表の行が 1 Entity になる", () => {
  const styled = (text: string, styles: Record<string, string | boolean> = {}) => ({
    type: "text",
    text,
    styles,
  });
  const tableBlock = (id: string, rows: string[][]) => ({
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: rows.map((cells) => ({ cells: cells.map((c) => [styled(c)]) })),
    },
    children: [],
  });

  /** 同じ手順に「本文の印」と「同名の表の行」が並んでいる状態 */
  const docWith = (styleKey: "inlineOutput" | "inlineMaterial", label: "output" | "material") =>
    generateProvDocument({
      blocks: [
        { id: "h-a", type: "heading", props: { level: 2 }, content: [styled("Step A")], children: [] },
        tableBlock("tbl-1", [["名前"], ["バッチA"]]),
        { id: "p-a", type: "paragraph", content: [styled("結果は "), styled("バッチA", { [styleKey]: "e1" }), styled(" だった")], children: [] },
      ],
      labels: new Map([
        ["h-a", "procedure"],
        ["tbl-1", label],
      ]),
      links: [],
    });

  it("output: 表の行が残り、本文の印はそこへ統合される", () => {
    const doc = docWith("inlineOutput", "output");
    const batchA = doc["@graph"].filter((n) => n["rdfs:label"] === "バッチA");
    expect(batchA).toHaveLength(1);
    expect(batchA[0]["@id"].startsWith("inline_")).toBe(false); // 表の行が canonical
  });

  it("material も同じく 1 つになる", () => {
    const doc = docWith("inlineMaterial", "material");
    expect(doc["@graph"].filter((n) => n["rdfs:label"] === "バッチA")).toHaveLength(1);
  });

  it("別の手順の同名 output は統合しない（別の生成物でありうる）", () => {
    const doc = generateProvDocument({
      blocks: [
        { id: "h-a", type: "heading", props: { level: 2 }, content: [styled("Step A")], children: [] },
        { id: "p-a", type: "paragraph", content: [styled("粉", { inlineOutput: "o1" })], children: [] },
        { id: "h-b", type: "heading", props: { level: 2 }, content: [styled("Step B")], children: [] },
        { id: "p-b", type: "paragraph", content: [styled("粉", { inlineOutput: "o2" })], children: [] },
      ],
      labels: new Map([
        ["h-a", "procedure"],
        ["h-b", "procedure"],
      ]),
      links: [],
    });
    expect(doc["@graph"].filter((n) => n["rdfs:label"] === "粉")).toHaveLength(2);
  });
});

describe("名前がまだ空の表はノードを作らない", () => {
  const cellsOf = (texts: string[]) => ({
    cells: texts.map((t) => [{ type: "text", text: t, styles: {} }]),
  });
  const emptyTable = (id: string) => ({
    id,
    type: "table",
    content: { type: "tableContent", rows: [cellsOf(["名前"]), cellsOf([""])] },
    children: [],
  });

  const build = (label: "material" | "tool" | "output") =>
    generateProvDocument({
      blocks: [
        { id: "h-a", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step A" }], children: [] },
        emptyTable("tbl-1"),
      ],
      labels: new Map([
        ["h-a", "procedure"],
        ["tbl-1", label],
      ]),
      links: [],
    });

  it("入力の表を作った直後（空行だけ）は Entity が立たない", () => {
    const doc = build("material");
    expect(doc["@graph"].filter((n) => n["@type"] === "prov:Entity")).toHaveLength(0);
  });

  it("出力の表でも同じ", () => {
    const doc = build("output");
    expect(doc["@graph"].filter((n) => n["@type"] === "prov:Entity")).toHaveLength(0);
  });

  it("行に名前を入れれば、その行が Entity になる", () => {
    const doc = generateProvDocument({
      blocks: [
        { id: "h-a", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step A" }], children: [] },
        {
          id: "tbl-1",
          type: "table",
          content: { type: "tableContent", rows: [cellsOf(["名前"]), cellsOf(["Ni粉末"])] },
          children: [],
        },
      ],
      labels: new Map([
        ["h-a", "procedure"],
        ["tbl-1", "material"],
      ]),
      links: [],
    });
    const entities = doc["@graph"].filter((n) => n["@type"] === "prov:Entity");
    expect(entities).toHaveLength(1);
    expect(entities[0]["rdfs:label"]).toBe("Ni粉末");
  });
});

// ──────────────────────────────────
// ブロック間リンク 4 種の PROV 射影（derived_from / reproduction_of / used / generated）
//
// informed_by 以外は収集はされるが未消費だった（エッジ負債）。
// resolveEntityForBlock / resolveActivityForBlock で端点を必ず Entity/Activity に
// 解決し、Activity 解決不能時は wasDerivedFrom + 警告にフォールバックする。
// ──────────────────────────────────

describe("ブロック間リンク4種のPROV射影", () => {
  // plain-c: どの見出しスコープにも属さない、ラベルの無いただの段落
  //          （used/generated の Activity 解決フォールバックの検証に使う）
  const linkProjBlocks: any[] = [
    { id: "plain-c", type: "paragraph", content: [{ type: "text", text: "ただの説明文です" }], children: [] },
    { id: "h-a", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "手順A" }], children: [] },
    { id: "ent-a", type: "paragraph", content: [{ type: "text", text: "材料A" }], children: [] },
    { id: "h-b", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "手順B" }], children: [] },
    { id: "ent-b", type: "paragraph", content: [{ type: "text", text: "材料B" }], children: [] },
    {
      id: "step-1",
      type: "step",
      content: [{ type: "text", text: "ステップ1: 混ぜる" }],
      children: [
        { id: "step1-out", type: "paragraph", content: [{ type: "text", text: "混合物" }], children: [] },
      ],
    },
  ];
  const linkProjLabels = new Map([
    ["h-a", "procedure"],
    ["ent-a", "material"],
    ["h-b", "procedure"],
    ["ent-b", "material"],
    ["step1-out", "output"],
  ]);

  const buildLinkProjDoc = (links: any[]) =>
    generateProvDocument({ blocks: linkProjBlocks, labels: linkProjLabels, links });

  it("derived_from: Entity → Entity の基本射影", () => {
    const doc = buildLinkProjDoc([
      { id: "link-1", sourceBlockId: "ent-b", targetBlockId: "ent-a", type: "derived_from", layer: "prov", createdBy: "human" },
    ]);
    const relations = getRelations(doc);
    expect(relations).toContainEqual({ "@type": "prov:wasDerivedFrom", from: "entity_ent-b", to: "entity_ent-a" });
    // linkType は derived_from では付与しない（@type だけで由来が一意なため）
    const entB = doc["@graph"].find((n) => n["@id"] === "entity_ent-b") as any;
    expect(entB["prov:wasDerivedFrom"][0]).toEqual({ "@id": "entity_ent-a" });
    expect(getWarnings(doc)).toHaveLength(0);
  });

  it("reproduction_of: wasDerivedFrom に射影され、linkType が保持される", () => {
    const doc = buildLinkProjDoc([
      { id: "link-1", sourceBlockId: "ent-b", targetBlockId: "ent-a", type: "reproduction_of", layer: "prov", createdBy: "human" },
    ]);
    const entB = doc["@graph"].find((n) => n["@id"] === "entity_ent-b") as any;
    expect(entB["prov:wasDerivedFrom"]).toEqual([{ "@id": "entity_ent-a", "graphium:linkType": "reproduction_of" }]);
  });

  it("used: Activity → Entity の基本射影", () => {
    const doc = buildLinkProjDoc([
      { id: "link-1", sourceBlockId: "h-b", targetBlockId: "ent-a", type: "used", layer: "prov", createdBy: "human" },
    ]);
    const actB = doc["@graph"].find((n) => n["@id"] === "activity_h-b") as any;
    const usedIds = (actB?.["prov:used"] ?? []).map((u: any) => u["@id"]);
    expect(usedIds).toContain("entity_ent-a");
    expect(getWarnings(doc)).toHaveLength(0);
  });

  it("generated: Entity ← Activity の基本射影（wasGeneratedBy）", () => {
    const doc = buildLinkProjDoc([
      { id: "link-1", sourceBlockId: "h-b", targetBlockId: "ent-a", type: "generated", layer: "prov", createdBy: "human" },
    ]);
    const entA = doc["@graph"].find((n) => n["@id"] === "entity_ent-a") as any;
    const genIds = (entA?.["prov:wasGeneratedBy"] ?? []).map((g: any) => g["@id"]);
    expect(genIds).toContain("activity_h-b");
    expect(getWarnings(doc)).toHaveLength(0);
  });

  it("used: Activity に解決できない source は wasDerivedFrom にフォールバックし警告が出る", () => {
    const doc = buildLinkProjDoc([
      { id: "link-1", sourceBlockId: "plain-c", targetBlockId: "ent-a", type: "used", layer: "prov", createdBy: "human" },
    ]);
    const relations = getRelations(doc);
    expect(relations).toContainEqual({
      "@type": "prov:wasDerivedFrom",
      from: "block_plain-c",
      to: "entity_ent-a",
      linkType: "used",
    });
    const warnings = getWarnings(doc);
    expect(warnings.some((w: any) => w.type === "activity-unresolved")).toBe(true);
    // 合成された block_<id> Entity は本文先頭を label にする
    const blockEnt = doc["@graph"].find((n) => n["@id"] === "block_plain-c") as any;
    expect(blockEnt?.["rdfs:label"]).toBe("ただの説明文です");
  });

  it("generated: Activity に解決できない source は wasDerivedFrom(target→source) にフォールバックし警告が出る", () => {
    const doc = buildLinkProjDoc([
      { id: "link-1", sourceBlockId: "plain-c", targetBlockId: "ent-a", type: "generated", layer: "prov", createdBy: "human" },
    ]);
    const relations = getRelations(doc);
    expect(relations).toContainEqual({
      "@type": "prov:wasDerivedFrom",
      from: "entity_ent-a",
      to: "block_plain-c",
      linkType: "generated",
    });
    expect(getWarnings(doc).some((w: any) => w.type === "activity-unresolved")).toBe(true);
  });

  it("step ブロックを端点とする derived_from は output-proxy 経由で解決される", () => {
    const doc = buildLinkProjDoc([
      { id: "link-1", sourceBlockId: "step-1", targetBlockId: "ent-a", type: "derived_from", layer: "prov", createdBy: "human" },
    ]);
    const relations = getRelations(doc);
    expect(relations).toContainEqual({ "@type": "prov:wasDerivedFrom", from: "result_step1-out", to: "entity_ent-a" });
  });

  it("targetNoteId 付き（cross-note）はこのページには射影せず、警告も出ない", () => {
    const doc = buildLinkProjDoc([
      {
        id: "link-1",
        sourceBlockId: "ent-b",
        targetBlockId: "external-block",
        targetNoteId: "other-note",
        type: "derived_from",
        layer: "prov",
        createdBy: "human",
      },
    ]);
    expect(getWarnings(doc)).toHaveLength(0);
    expect(getRelations(doc).some((r) => r["@type"] === "prov:wasDerivedFrom")).toBe(false);
  });

  it("targetPageId が現ページ外を指す（cross-page / auto-link）は射影せず、警告も出ない", () => {
    const doc = buildLinkProjDoc([
      {
        id: "link-1",
        sourceBlockId: "ent-b",
        targetBlockId: "other-page-block",
        targetPageId: "other-page-id",
        type: "derived_from",
        layer: "prov",
        createdBy: "human",
      },
    ]);
    expect(getWarnings(doc)).toHaveLength(0);
    expect(getRelations(doc).some((r) => r["@type"] === "prov:wasDerivedFrom")).toBe(false);
  });

  it("同じ (@type, from, to) の重複射影は 1 本にまとめる", () => {
    const doc = buildLinkProjDoc([
      { id: "link-1", sourceBlockId: "ent-b", targetBlockId: "ent-a", type: "derived_from", layer: "prov", createdBy: "human" },
      { id: "link-2", sourceBlockId: "ent-b", targetBlockId: "ent-a", type: "derived_from", layer: "prov", createdBy: "human" },
    ]);
    const matches = getRelations(doc).filter(
      (r) => r["@type"] === "prov:wasDerivedFrom" && r.from === "entity_ent-b" && r.to === "entity_ent-a",
    );
    expect(matches).toHaveLength(1);
  });

  it("同名材料の統合（reroute）後も derived_from の射影先が canonical ノードに向く", () => {
    // mat-a1 / mat-a2 は別の手順スコープにある同名（"溶媒"）の material。
    // 「同名の材料・道具は 1 つの Entity に統合する」パスで mat-a2 は mat-a1 に吸収される。
    const blocks: any[] = [
      { id: "h-x", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "手順X" }], children: [] },
      { id: "mat-a1", type: "paragraph", content: [{ type: "text", text: "溶媒" }], children: [] },
      { id: "h-y", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "手順Y" }], children: [] },
      { id: "mat-a2", type: "paragraph", content: [{ type: "text", text: "溶媒" }], children: [] },
      { id: "ent-src", type: "paragraph", content: [{ type: "text", text: "元試料" }], children: [] },
    ];
    const labels = new Map([
      ["h-x", "procedure"],
      ["mat-a1", "material"],
      ["h-y", "procedure"],
      ["mat-a2", "material"],
      ["ent-src", "material"],
    ]);
    const links = [
      { id: "link-1", sourceBlockId: "ent-src", targetBlockId: "mat-a2", type: "derived_from" as const, layer: "prov" as const, createdBy: "human" as const },
    ];
    const doc = generateProvDocument({ blocks, labels, links });

    // mat-a2 の Entity ノードは統合で消えている
    expect(doc["@graph"].some((n) => n["@id"] === "entity_mat-a2")).toBe(false);
    // 射影された derived_from は canonical（entity_mat-a1）に向く
    expect(getRelations(doc)).toContainEqual({
      "@type": "prov:wasDerivedFrom",
      from: "entity_ent-src",
      to: "entity_mat-a1",
    });
  });

  it("同名材料同士に derived_from を張っても、統合後に self-loop relation を残さない（修正A）", () => {
    // mat-a1 / mat-a2 は別の手順スコープにある同名（"溶媒"）の material。
    // その間に derived_from を張ると、統合（mat-a2 → mat-a1）の後は
    // from も to も entity_mat-a1 になり得る。self-loop は除去されるべき。
    const blocks: any[] = [
      { id: "h-x", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "手順X" }], children: [] },
      { id: "mat-a1", type: "paragraph", content: [{ type: "text", text: "溶媒" }], children: [] },
      { id: "h-y", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "手順Y" }], children: [] },
      { id: "mat-a2", type: "paragraph", content: [{ type: "text", text: "溶媒" }], children: [] },
    ];
    const labels = new Map([
      ["h-x", "procedure"],
      ["mat-a1", "material"],
      ["h-y", "procedure"],
      ["mat-a2", "material"],
    ]);
    const links = [
      { id: "link-1", sourceBlockId: "mat-a2", targetBlockId: "mat-a1", type: "derived_from" as const, layer: "prov" as const, createdBy: "human" as const },
    ];
    const doc = generateProvDocument({ blocks, labels, links });

    // 統合自体は壊れていない（同名 material が 1 Entity になる）
    const materials = doc["@graph"].filter((n: any) => n["graphium:entityType"] === "material");
    expect(materials).toHaveLength(1);

    // self-loop（from === to）の relation は 1 つも無い
    expect(getRelations(doc).some((r) => r.from === r.to)).toBe(false);
  });
});

// ──────────────────────────────────
// PROV 全投影: キャプション / 手順の自由記述 / 他ノート参照
// ──────────────────────────────────

describe("メディアのキャプション（rdfs:comment）", () => {
  const h = (id: string, text: string) => ({ id, type: "heading", props: { level: 2 }, content: [{ type: "text", text }], children: [] });
  const img = (id: string, caption: string, name = `${id}.png`, children: any[] = []) => ({
    id,
    type: "image",
    props: { url: `media-server://${id}`, name, caption },
    children,
  });
  const find = (doc: any, id: string) => doc["@graph"].find((n: any) => n["@id"] === id);

  it("ラベル付きのメディア（material）→ Entity に rdfs:comment", () => {
    const doc = generateProvDocument({
      blocks: [h("h1", "手順"), img("m1", "  試料の外観  ")],
      labels: new Map([["h1", "procedure"], ["m1", "material"]]),
      links: [],
    });
    expect(find(doc, "entity_m1")["rdfs:comment"]).toBe("試料の外観");
  });

  it("output ラベルのメディアも Entity に rdfs:comment", () => {
    const doc = generateProvDocument({
      blocks: [h("h1", "手順"), img("o1", "結果の写真")],
      labels: new Map([["h1", "procedure"], ["o1", "output"]]),
      links: [],
    });
    expect(find(doc, "result_o1")["rdfs:comment"]).toBe("結果の写真");
  });

  it("キャプションが空・空白だけなら rdfs:comment は出ない", () => {
    const doc = generateProvDocument({
      blocks: [h("h1", "手順"), img("m1", ""), img("m2", "   ")],
      labels: new Map([["h1", "procedure"], ["m1", "material"], ["m2", "material"]]),
      links: [],
    });
    expect("rdfs:comment" in find(doc, "entity_m1")).toBe(false);
    expect("rdfs:comment" in find(doc, "entity_m2")).toBe(false);
  });

  it("祖先 Entity の attributes に畳まれたメディア → 要素に rdfs:comment", () => {
    const doc = generateProvDocument({
      blocks: [
        h("h1", "手順"),
        { id: "p1", type: "paragraph", content: [{ type: "text", text: "試料" }], children: [img("c1", "断面写真")] },
      ],
      labels: new Map([["h1", "procedure"], ["p1", "material"]]),
      links: [],
    });
    const attrs = find(doc, "entity_p1")["graphium:attributes"];
    expect(attrs).toHaveLength(1);
    expect(attrs[0]["rdfs:comment"]).toBe("断面写真");
  });

  it("attribute ラベルのメディア → attributes 要素に rdfs:comment", () => {
    const doc = generateProvDocument({
      blocks: [h("h1", "手順"), img("a1", "条件の写真")],
      labels: new Map([["h1", "procedure"], ["a1", "attribute"]]),
      links: [],
    });
    const attrs = find(doc, "activity_h1")["graphium:attributes"];
    expect(attrs[0]["rdfs:comment"]).toBe("条件の写真");
  });

  it("セクション内メディア（[材料] 段落の直後の画像）→ Entity に rdfs:comment", () => {
    const doc = generateProvDocument({
      blocks: [
        h("h1", "手順"),
        { id: "p1", type: "paragraph", content: [{ type: "text", text: "材料です" }], children: [] },
        img("s1", "並んだ画像"),
      ],
      labels: new Map([["h1", "procedure"], ["p1", "material"]]),
      links: [],
    });
    expect(find(doc, "entity_media_s1")["rdfs:comment"]).toBe("並んだ画像");
  });

  it("mediaInlineLabels 経路のメディア → Entity に rdfs:comment", () => {
    const doc = generateProvDocument({
      blocks: [h("h1", "手順"), img("i1", "ラベル付き画像")],
      labels: new Map([["h1", "procedure"]]),
      links: [],
      mediaInlineLabels: new Map([["i1", { label: "output" as const, entityId: "e1" }]]),
    });
    expect(find(doc, "inline_output_e1")["rdfs:comment"]).toBe("ラベル付き画像");
  });

  it("同名統合では同じ画像（同 URL）に限り、canonical に無く dup にあるキャプションを引き継ぐ", () => {
    const doc = generateProvDocument({
      blocks: [
        h("h1", "手順1"),
        img("m1", "", "試料.png"),
        h("h2", "手順2"),
        { ...img("m2", "二枚目のキャプション", "試料.png"), props: { url: "media-server://m1", name: "試料.png", caption: "二枚目のキャプション" } },
      ],
      labels: new Map([["h1", "procedure"], ["m1", "material"], ["h2", "procedure"], ["m2", "material"]]),
      links: [],
    });
    // m2 は m1 に統合され、m1 側に二枚目のキャプションが引き継がれる
    expect(find(doc, "entity_m2")).toBeUndefined();
    expect(find(doc, "entity_m1")["rdfs:comment"]).toBe("二枚目のキャプション");
  });

  it("メディアでないブロックには rdfs:comment が付かない（Entity）", () => {
    const doc = generateProvDocument({
      blocks: [h("h1", "手順"), { id: "p1", type: "paragraph", content: [{ type: "text", text: "水" }], children: [] }],
      labels: new Map([["h1", "procedure"], ["p1", "material"]]),
      links: [],
    });
    expect("rdfs:comment" in find(doc, "entity_p1")).toBe(false);
  });
});

describe("手順の自由記述（Activity の rdfs:comment）", () => {
  const h = (id: string, text: string, level = 2) => ({ id, type: "heading", props: { level }, content: [{ type: "text", text }], children: [] });
  const p = (id: string, text: string, children: any[] = []) => ({
    id,
    type: "paragraph",
    content: [{ type: "text", text }],
    children,
  });
  const step = (id: string, title: string, children: any[] = []) => ({ id, type: "step", content: [{ type: "text", text: title }], children });
  const find = (doc: any, id: string) => doc["@graph"].find((n: any) => n["@id"] === id);

  it("ラベル無しの段落・箇条書き・コードが本文順に改行連結で入る", () => {
    const doc = generateProvDocument({
      blocks: [
        h("h1", "手順"),
        p("a", "よく混ぜる"),
        { id: "b", type: "bulletListItem", content: [{ type: "text", text: "室温で" }], children: [] },
        { id: "c", type: "codeBlock", content: [{ type: "text", text: "print(1)" }], children: [] },
      ],
      labels: new Map([["h1", "procedure"]]),
      links: [],
    });
    expect(find(doc, "activity_h1")["rdfs:comment"]).toBe("よく混ぜる\n室温で\nprint(1)");
  });

  it("Activity 自身の見出しはコメントに入らない", () => {
    const doc = generateProvDocument({
      blocks: [h("h1", "手順の名前"), p("a", "本文")],
      labels: new Map([["h1", "procedure"]]),
      links: [],
    });
    expect(find(doc, "activity_h1")["rdfs:comment"]).toBe("本文");
  });

  it("自由記述が無ければ rdfs:comment は出ない", () => {
    const doc = generateProvDocument({
      blocks: [h("h1", "手順"), p("a", "")],
      labels: new Map([["h1", "procedure"]]),
      links: [],
    });
    expect("rdfs:comment" in find(doc, "activity_h1")).toBe(false);
  });

  it("ラベル付きブロック（material / attribute など）と Entity 化されたブロックは入らない", () => {
    const doc = generateProvDocument({
      blocks: [h("h1", "手順"), p("m", "水"), p("t", "温度 25"), p("x", "メモ")],
      labels: new Map([["h1", "procedure"], ["m", "material"], ["t", "attribute"]]),
      links: [],
    });
    expect(find(doc, "activity_h1")["rdfs:comment"]).toBe("メモ");
  });

  it("free.* ラベル付きは [ラベル] を前置して入る", () => {
    const doc = generateProvDocument({
      blocks: [h("h1", "手順"), p("f", "仮説は…")],
      labels: new Map([["h1", "procedure"], ["f", "free.purpose"]]),
      links: [],
    });
    expect(find(doc, "activity_h1")["rdfs:comment"]).toBe("[free.purpose] 仮説は…");
  });

  it("インラインラベルを含む段落は Entity 化されていても本文として入る", () => {
    const doc = generateProvDocument({
      blocks: [
        h("h1", "手順"),
        {
          id: "p1",
          type: "paragraph",
          content: [
            { type: "text", text: "ここで ", styles: {} },
            { type: "text", text: "NaCl", styles: { inlineMaterial: "ent_nacl" } },
            { type: "text", text: " を加える", styles: {} },
          ],
          children: [],
        },
      ],
      labels: new Map([["h1", "procedure"]]),
      links: [],
    });
    expect(find(doc, "inline_material_ent_nacl")).toBeDefined();
    expect(find(doc, "activity_h1")["rdfs:comment"]).toBe("ここで NaCl を加える");
  });

  it("チェック項目は [x] / [ ] 付きで入る", () => {
    const doc = generateProvDocument({
      blocks: [
        h("h1", "手順"),
        { id: "c1", type: "checkListItem", props: { checked: true }, content: [{ type: "text", text: "計量" }], children: [] },
        { id: "c2", type: "checkListItem", props: { checked: false }, content: [{ type: "text", text: "撹拌" }], children: [] },
      ],
      labels: new Map([["h1", "procedure"]]),
      links: [],
    });
    expect(find(doc, "activity_h1")["rdfs:comment"]).toBe("[x] 計量\n[ ] 撹拌");
  });

  it("ラベル無しのメディアは [image: 名前] キャプション で入る", () => {
    const doc = generateProvDocument({
      blocks: [
        h("h1", "手順"),
        { id: "im", type: "image", props: { url: "media-server://im", name: "photo.png", caption: "全景" }, children: [] },
      ],
      labels: new Map([["h1", "procedure"]]),
      links: [],
    });
    expect(find(doc, "activity_h1")["rdfs:comment"]).toBe("[image: photo.png] 全景");
  });

  it("祖先 Entity に畳まれたメディアは入らない", () => {
    const doc = generateProvDocument({
      blocks: [
        h("h1", "手順"),
        p("m", "試料", [{ id: "im", type: "image", props: { url: "media-server://im", name: "a.png" }, children: [] }]),
      ],
      labels: new Map([["h1", "procedure"], ["m", "material"]]),
      links: [],
    });
    expect("rdfs:comment" in find(doc, "activity_h1")).toBe(false);
  });

  it("ラベル無しの表は行ごとに | 区切りで入る", () => {
    const doc = generateProvDocument({
      blocks: [
        h("h1", "手順"),
        {
          id: "tb",
          type: "table",
          content: {
            type: "tableContent",
            rows: [
              { cells: [[{ type: "text", text: "A", styles: {} }], [{ type: "text", text: "B", styles: {} }]] },
              { cells: [[{ type: "text", text: "1", styles: {} }], [{ type: "text", text: "2", styles: {} }]] },
            ],
          },
          children: [],
        },
      ],
      labels: new Map([["h1", "procedure"]]),
      links: [],
    });
    expect(find(doc, "activity_h1")["rdfs:comment"]).toBe("A | B\n1 | 2");
  });

  it("入れ子 step: 内側のブロックは内側の Activity にだけ入り、外側には入らない", () => {
    const doc = generateProvDocument({
      blocks: [
        step("outer", "外側", [
          p("o1", "外側の記述"),
          step("inner", "内側", [p("i1", "内側の記述")]),
          p("o2", "外側の続き"),
        ]),
      ],
      labels: new Map(),
      links: [],
    });
    expect(find(doc, "activity_outer")["rdfs:comment"]).toBe("外側の記述\n外側の続き");
    expect(find(doc, "activity_inner")["rdfs:comment"]).toBe("内側の記述");
  });

  it("includeFreeText: false なら rdfs:comment を一切付けない", () => {
    const doc = generateProvDocument({
      blocks: [h("h1", "手順"), p("a", "よく混ぜる")],
      labels: new Map([["h1", "procedure"]]),
      links: [],
      includeFreeText: false,
    });
    expect("rdfs:comment" in find(doc, "activity_h1")).toBe(false);
  });

  it("段階（stage）子 Activity には付かない", () => {
    const doc = generateProvDocument({
      blocks: [
        h("h1", "手順"),
        {
          id: "pt",
          type: "table",
          content: {
            type: "tableContent",
            rows: [
              { cells: [[{ type: "text", text: "温度", styles: {} }], [{ type: "text", text: "時間", styles: {} }]] },
              { cells: [[{ type: "text", text: "100", styles: {} }], [{ type: "text", text: "5", styles: {} }]] },
              { cells: [[{ type: "text", text: "200", styles: {} }], [{ type: "text", text: "10", styles: {} }]] },
            ],
          },
          children: [],
        },
        p("a", "補足"),
      ],
      labels: new Map([["h1", "procedure"], ["pt", "attribute"]]),
      links: [],
    });
    const stages = doc["@graph"].filter((n: any) => n["graphium:activityKind"] === "stage");
    expect(stages).toHaveLength(2);
    for (const s of stages) expect("rdfs:comment" in s).toBe(false);
    expect(find(doc, "activity_h1")["rdfs:comment"]).toBe("補足");
  });
});

describe("他ノート参照（graphium:crossNoteLinks）", () => {
  const blocks = [
    { id: "s1", type: "step", content: [{ type: "text", text: "前処理" }], children: [] },
    { id: "s2", type: "step", content: [{ type: "text", text: "測定" }], children: [] },
  ];
  const cross = (over: Record<string, unknown> = {}) => ({
    id: "link-x",
    sourceBlockId: "s2",
    targetBlockId: "up-step",
    type: "informed_by" as const,
    layer: "prov" as const,
    createdBy: "human" as const,
    targetNoteId: "note-up",
    targetEntityId: "ent-up",
    ...over,
  });

  it("0 件なら top-level キーは出ない", () => {
    const doc = generateProvDocument({ blocks, labels: new Map(), links: [] });
    expect(doc["graphium:crossNoteLinks"]).toBeUndefined();
  });

  it("targetNoteId 付き informed_by が top-level に並び、@graph のノード数は変わらない", () => {
    const without = generateProvDocument({ blocks, labels: new Map(), links: [] });
    const doc = generateProvDocument({
      blocks,
      labels: new Map(),
      links: [cross({ targetEntityStable: false, targetEntityIndex: 1, targetEntityCount: 3, targetEntityLabel: "試料A", targetNoteTitle: "上流", targetStepTitle: "合成" })],
    });
    expect(doc["@graph"]).toHaveLength(without["@graph"].length);
    expect(doc["graphium:crossNoteLinks"]).toEqual([
      {
        linkId: "link-x",
        type: "informed_by",
        sourceBlockId: "s2",
        activityId: "activity_s2",
        targetNoteId: "note-up",
        targetBlockId: "up-step",
        targetEntityId: "ent-up",
        targetEntityStable: false,
        targetEntityIndex: 1,
        targetEntityCount: 3,
        targetEntityLabel: "試料A",
        targetNoteTitle: "上流",
        targetStepTitle: "合成",
      },
    ]);
  });

  it("sourceEntityId が inline span に厳密一致すれば localEntityId になる（部分一致は拾わない）", () => {
    const withInline = [
      { id: "s1", type: "step", content: [{ type: "text", text: "測定" }], children: [
        { id: "p1", type: "paragraph", content: [{ type: "text", text: "粉末", styles: { inlineMaterial: "foo_bar" } }], children: [] },
      ] },
    ];
    const hit = generateProvDocument({
      blocks: withInline,
      labels: new Map(),
      links: [cross({ sourceBlockId: "s1", sourceEntityId: "foo_bar" })],
    });
    expect(hit["graphium:crossNoteLinks"]![0].localEntityId).toBe("inline_material_foo_bar");

    const miss = generateProvDocument({
      blocks: withInline,
      labels: new Map(),
      links: [cross({ sourceBlockId: "s1", sourceEntityId: "bar" })],
    });
    expect(miss["graphium:crossNoteLinks"]![0].localEntityId).toBeUndefined();
  });

  it("ノート横断でない informed_by や targetEntityId の無いリンクは載らない", () => {
    const doc = generateProvDocument({
      blocks,
      labels: new Map(),
      links: [
        { id: "l1", sourceBlockId: "s2", targetBlockId: "s1", type: "informed_by" as const, layer: "prov" as const, createdBy: "human" as const },
        cross({ targetEntityId: undefined }),
      ],
    });
    expect(doc["graphium:crossNoteLinks"]).toBeUndefined();
  });
});

// ──────────────────────────────────
// レビュー指摘の回帰: crossNoteLinks の受け側解決 / 同名統合の caption / 自由記述の除外
// ──────────────────────────────────

describe("crossNoteLinks の受け側解決（見出し Activity 配下・表の行・同名統合後）", () => {
  const crossLink = (over: Record<string, unknown> = {}) => ({
    id: "link-x",
    sourceBlockId: "p1",
    targetBlockId: "up-step",
    type: "informed_by" as const,
    layer: "prov" as const,
    createdBy: "human" as const,
    targetNoteId: "note-up",
    targetEntityId: "ent-up",
    ...over,
  });
  const h = (id: string, text: string) => ({
    id, type: "heading", props: { level: 2 }, content: [{ type: "text", text }], children: [],
  });
  const txt = (text: string, styles: Record<string, string | boolean> = {}) => ({ type: "text", text, styles });
  const matTable = (id: string, rows: { name: string; ident?: string }[]) => ({
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [[txt("名前")], [txt("量")]] },
        ...rows.map((r) => ({
          cells: [[txt(r.name, r.ident ? { tableRowIdentity: r.ident } : {})], [txt("1g")]],
        })),
      ],
    },
    children: [],
  });

  it("見出し Activity 配下の段落を sourceBlockId にすると activityId は activity_<見出し> になる", () => {
    const blocks = [
      h("h1", "混合"),
      { id: "p1", type: "paragraph", content: [txt("粉末を混ぜる")], children: [] },
    ];
    const doc = generateProvDocument({ blocks, labels: new Map([["h1", "procedure"]]), links: [crossLink()] });
    const ref = doc["graphium:crossNoteLinks"]![0];
    expect(ref.activityId).toBe("activity_h1");
    // activity_p1 は存在しない（blockToActivityId の経路でしか取れない）
    expect(doc["@graph"].some((n) => n["@id"] === "activity_p1")).toBe(false);
    expect(doc["@graph"].some((n) => n["@id"] === ref.activityId)).toBe(true);
  });

  it("見出し Activity 配下の表を sourceBlockId にしても activityId は activity_<見出し> になる", () => {
    const blocks = [h("h1", "混合"), matTable("mt", [{ name: "試料A", ident: "row_a" }])];
    const doc = generateProvDocument({
      blocks,
      labels: new Map([["h1", "procedure"], ["mt", "material"]]),
      links: [crossLink({ sourceBlockId: "mt" })],
    });
    expect(doc["graphium:crossNoteLinks"]![0].activityId).toBe("activity_h1");
  });

  it("構造化表の rowIdentity を sourceEntityId にすると localEntityId は entity_<tableId>_… になる", () => {
    const blocks = [h("h1", "混合"), matTable("mt", [{ name: "試料A", ident: "row_a" }, { name: "試料B" }])];
    const doc = generateProvDocument({
      blocks,
      labels: new Map([["h1", "procedure"], ["mt", "material"]]),
      links: [crossLink({ sourceBlockId: "mt", sourceEntityId: "row_a" })],
    });
    const ref = doc["graphium:crossNoteLinks"]![0];
    expect(ref.localEntityId).toMatch(/^entity_mt_/);
    const ids = new Set(doc["@graph"].map((n) => n["@id"]));
    expect(ids.has(ref.localEntityId!)).toBe(true);
  });

  it("同名統合で dup が落ちた後も localEntityId は @graph に実在する @id を指す", () => {
    const blocks: any[] = [
      h("h-prev", "Step A"),
      matTable("tbl-out", [{ name: "batch A", ident: "row_batch_a" }]),
      h("h-curr", "Step B"),
      { id: "p-curr", type: "paragraph", content: [txt("batch A", { inlineMaterial: "ent_curr_mat" })], children: [] },
    ];
    const labels = new Map([["h-prev", "procedure"], ["tbl-out", "output"], ["h-curr", "procedure"]]);
    const links = [
      { id: "l1", sourceBlockId: "h-curr", targetBlockId: "h-prev", type: "informed_by" as const, layer: "prov" as const, createdBy: "human" as const },
      crossLink({ id: "l2", sourceBlockId: "p-curr", sourceEntityId: "row_batch_a" }),
    ];
    const doc = generateProvDocument({ blocks, labels, links });
    const ref = doc["graphium:crossNoteLinks"]!.find((r) => r.linkId === "l2")!;
    expect(ref.localEntityId).toBeDefined();
    const ids = new Set(doc["@graph"].map((n) => n["@id"]));
    expect(ids.has(ref.localEntityId!)).toBe(true);
    // 統合された inline 側は落ちている
    expect(ids.has("inline_material_ent_curr_mat")).toBe(false);
  });
});

describe("同名統合の caption 引き継ぎ", () => {
  const img = (id: string, url: string, caption?: string) => ({
    id, type: "image", props: { url, name: "image.png", ...(caption ? { caption } : {}) }, content: undefined, children: [],
  });
  const h = { id: "h1", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "撮影" }], children: [] };

  it("別 URL の画像 2 枚（後ろだけ caption 付き）では、先の画像に後ろの caption を付けない", () => {
    const doc = generateProvDocument({
      blocks: [h, img("i1", "/a.png"), img("i2", "/b.png", "後ろの画像")],
      labels: new Map([["h1", "procedure"], ["i1", "output"], ["i2", "output"]]),
      links: [],
    });
    for (const n of doc["@graph"] as any[]) {
      if (n["graphium:mediaUrl"] === "/a.png") expect(n["rdfs:comment"]).toBeUndefined();
    }
  });
});

describe("Activity 自由記述の除外は「実際に出たもの」だけ", () => {
  const h = { id: "h1", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "手順" }], children: [] };

  it("有効行 0 の材料表（ラベル付きでも何も出ない）は本文として残す", () => {
    const emptyTable = {
      id: "mt",
      type: "table",
      content: { type: "tableContent", rows: [
        { cells: [[{ type: "text", text: "名前", styles: {} }], [{ type: "text", text: "量", styles: {} }]] },
        { cells: [[{ type: "text", text: "", styles: {} }], [{ type: "text", text: "3g", styles: {} }]] },
      ] },
      children: [],
    };
    const doc = generateProvDocument({
      blocks: [h, emptyTable],
      labels: new Map([["h1", "procedure"], ["mt", "material"]]),
      links: [],
    });
    const act = doc["@graph"].find((n) => n["@id"] === "activity_h1") as any;
    expect(act["rdfs:comment"]).toContain("3g");
  });

  it("親ノードの無いラベル配下メディアは本文（caption）側から消えない", () => {
    const img = { id: "i1", type: "image", props: { url: "/a.png", name: "a.png", caption: "孤立した図" }, children: [] };
    const doc = generateProvDocument({ blocks: [h, img], labels: new Map([["h1", "procedure"]]), links: [] });
    const text = JSON.stringify(doc["@graph"]);
    expect(text).toContain("孤立した図");
  });
});

describe("構造に使う名前と同じ列名", () => {
  const h = { id: "h1", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "手順" }], children: [] };
  const table = (id: string, rows: string[][]) => ({
    id,
    type: "table",
    content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((text) => [{ type: "text", text, styles: {} }]) })) },
    children: [],
  });

  it("相を書く phase 列は、構造の値を上書きせず属性として残る", () => {
    const doc = generateProvDocument({
      blocks: [h, table("m", [["名前", "phase", "purity"], ["Al2O3", "γ", "4N"]]), table("c", [["phase"], ["α"]])],
      labels: new Map([["h1", "procedure"], ["m", "material"], ["c", "attribute"]]),
      links: [],
    });
    const entity = doc["@graph"].find((n) => n["rdfs:label"] === "Al2O3") as any;
    const activity = doc["@graph"].find((n) => n["@id"] === "activity_h1") as any;
    expect(entity["graphium:phase"]).not.toBe("γ");
    expect(entity["graphium:purity"]).toBe("4N");
    expect(entity["graphium:attributes"].map((a: any) => a["rdfs:label"])).toEqual(["phase: γ"]);
    expect(activity["graphium:attributes"].map((a: any) => a["rdfs:label"])).toEqual(["phase: α"]);
  });
});

describe("大きなノート・壊れた入れ子でも終わる", () => {
  const text = (value: string, styles = {}) => ({ type: "text", text: value, styles });
  const block = (id: string, type: string, content: unknown, children: unknown[] = [], props = {}) => ({ id, type, props, content, children });
  const step = (id: string, children: unknown[] = []) => block(id, "step", [text(id)], children);
  const link = (i: number, sourceBlockId: string, targetBlockId: string, type: "informed_by" | "derived_from") =>
    ({ id: `l${i}`, sourceBlockId, targetBlockId, type, layer: "prov", createdBy: "human" }) as const;

  it("手順・リンク・本文の印が何千あっても、すぐに作り終える", () => {
    const n = 6_000;
    const steps = Array.from({ length: n }, (_, i) =>
      step(`s${i}`, [
        block(`p${i}`, "paragraph", [text(`液 ${i - 1}`, { inlineMaterial: `m${i}` }), text(`液 ${i}`, { inlineOutput: `o${i}` })]),
      ]),
    );
    const notes = Array.from({ length: n }, (_, i) => block(`n${i}`, "paragraph", [text(`記録 ${i}`)]));
    const links = Array.from({ length: n - 1 }, (_, i) => [
      link(i, `s${i + 1}`, `s${i}`, "informed_by"),
      link(n + i, `n${i + 1}`, `n${i}`, "derived_from"),
    ]).flat();
    const t = performance.now();
    const relations = getRelations(generateProvDocument({ blocks: [...steps, ...notes], labels: new Map(), links }));
    expect(performance.now() - t).toBeLessThan(5_000);
    // 前の手順の出力と同じ名前の材料は、その出力にまとまる
    expect(relations.filter((r) => r["@type"] === "prov:used" && r.to.startsWith("inline_output_"))).toHaveLength(n - 1);
    expect(relations.filter((r) => r["@type"] === "prov:wasDerivedFrom")).toHaveLength(n - 1);
  });

  it("1 つの表をたくさんの計算が読むとき、行ごとの線は 20 万本まで。その先の計算は表を 1 つのものとして読む", () => {
    const rows = [["名前", "量"], ...Array.from({ length: 2_000 }, (_, i) => [`試料 ${i}`, `${i}`])];
    const table = block("t", "table", { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => [text(c)]) })) });
    const calcs = Array.from({ length: 101 }, (_, i) => block(`c${i}`, "calc", undefined, [], { source: `v${i} = col("表", "量")` }));
    const t = performance.now();
    const relations = getRelations(
      generateProvDocument({
        blocks: [step("s", [table, ...calcs])],
        labels: new Map([["t", "material"]]),
        links: [],
        getTableCaption: (id) => (id === "t" ? "表" : ""),
      }),
    );
    expect(performance.now() - t).toBeLessThan(5_000);
    const usedBy = (id: string) => relations.filter((r) => r["@type"] === "prov:used" && r.from === id).map((r) => r.to);
    expect(usedBy("calc_c99")).toHaveLength(2_000);
    expect(usedBy("calc_c100")).toEqual(["block_t"]);
  });

  it("自分と同じ id のブロックが中に入っていても、親を探し続けない", () => {
    const inner = block("a", "paragraph", [text("5 分", { inlineAttribute: "attr" })]);
    const doc = generateProvDocument({ blocks: [step("s", [block("a", "paragraph", [], [inner])])], labels: new Map(), links: [] });
    const activity = doc["@graph"].find((n) => n["@id"] === "activity_s") as any;
    expect(activity["graphium:attributes"].map((a: any) => a["rdfs:label"])).toEqual(["5 分"]);
  });
});
