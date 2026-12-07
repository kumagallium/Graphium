// 来歴の「図」: 段ごとの図の組み立てテスト（パン作りの世界観）
import { describe, expect, it } from "vitest";
import { buildLevelFlow, buildProcedureFlow, planHasOperation, toggleInlineKey, withPlanSteps, type LevelFlow } from "./lineage-flow-builder";
import { buildPlanFlowGraph, collectOperationRows } from "./plan-flow";
import { planFlowScope, procedureFlowScope, provFlowScope } from "./graph-layout";
import type { LineageStackModel, StackNode } from "./lineage-stack-model";
import type { GraphiumDocument } from "../../lib/document-types";
import type { GraphiumIndex } from "../navigation/index-file";
import type { ProcessIndex, ProcessIndexEntry } from "./process-index";

const cell = (text: string) => [{ type: "text", text, styles: {} }];

function table(id: string, rows: string[][]) {
  return { id, type: "table", content: { type: "tableContent", rows: rows.map((cells) => ({ cells: cells.map(cell) })) } };
}

function doc(title: string, extra: Partial<GraphiumDocument> = {}, blocks: unknown[] = []): GraphiumDocument {
  return {
    version: 2,
    title,
    pages: [{ id: "p1", title: "Main", blocks, labels: {}, provLinks: [], knowledgeLinks: [], tableMeta: {} }],
    createdAt: "2026-09-01T00:00:00.000Z",
    modifiedAt: "2026-09-01T00:00:00.000Z",
    ...extra,
  } as unknown as GraphiumDocument;
}

function planDoc(): GraphiumDocument {
  const d = doc("春のカンパーニュ試作", {}, [
    table("t1", [
      ["工程", "入力元"],
      ["生地", ""],
      ["焼成", "生地"],
    ]),
  ]);
  (d.pages[0] as unknown as { tableMeta: unknown }).tableMeta = {
    t1: {
      noteLinks: { 生地: "dough", 焼成: "bake" },
      columns: { 工程: ["note-link"], 入力元: ["planned-input"] },
      edgeLabels: { 焼成: { 生地: "生地" } },
    },
  };
  return d;
}

const index: GraphiumIndex = {
  version: 32,
  updatedAt: "2026-09-01T00:00:00.000Z",
  notes: ["plan", "dough", "bake", "tasting"].map((noteId) => ({
    noteId,
    noteContexts: noteId === "plan" ? ["計画"] : undefined,
    title: noteId,
    modifiedAt: "2026-09-01T00:00:00.000Z",
    createdAt: "2026-09-01T00:00:00.000Z",
    headings: [],
    labels: [],
    outgoingLinks: [],
  })),
} as unknown as GraphiumIndex;

const node = (id: string, patch: Partial<StackNode> = {}): StackNode => ({
  id,
  title: id,
  kind: "text",
  groups: [],
  links: [],
  ...patch,
});

function stack(nodes: StackNode[]): LineageStackModel {
  return { nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), rootId: nodes[0].id, initialPath: [nodes[0].id] };
}

const labels = {
  derivedBand: "派生したノート",
  wholeNote: "ノート全体",
  bandMore: (label: string, count: number) => `${label}（他 ${count} 件）`,
};

function procEntry(noteId: string, stepIds: string[]): ProcessIndexEntry {
  return {
    noteId,
    title: noteId,
    sourceModifiedAt: "2026-09-01T00:00:00.000Z",
    projectedAt: "2026-09-01T00:00:00.000Z",
    graph: {
      steps: stepIds.map((id) => ({ id, name: `手順 ${id}`, params: [] })),
      entities: [],
      edges: [],
    },
    summary: {},
  } as unknown as ProcessIndexEntry;
}

const pIndex = (entries: ProcessIndexEntry[]): ProcessIndex => ({ version: 1, updatedAt: "", processes: entries });

const base = (s: LineageStackModel) => ({
  nodeId: "",
  stack: s,
  docs: new Map<string, GraphiumDocument>(),
  index: null as GraphiumIndex | null,
  processIndex: null as ProcessIndex | null,
  labels,
});

describe("buildLevelFlow", () => {
  it("計画ノートは工程グラフと同じ steps / edges（線の名前・予定の線）で、配置は planFlowScope", () => {
    const d = planDoc();
    const s = stack([
      node("plan", { kind: "plan", groups: [{ key: "notes", label: "ノート", children: ["dough", "bake", "tasting"] }] }),
      node("dough"),
      node("bake"),
      node("tasting"),
    ]);
    const res = buildLevelFlow({ nodeId: "plan", stack: s, docs: new Map([["plan", d]]), index, processIndex: null, labels });
    expect(res.kind).toBe("plan");
    if (res.kind !== "plan") return;
    const expected = buildPlanFlowGraph({ rows: collectOperationRows(d, index), index, processIndex: null }).graph;
    expect(res.graph.edges).toEqual(expected.edges);
    expect(res.graph.edges.some((e) => e.kind === "planned" && e.userLabel === "生地")).toBe(true);
    // 工程は「ノートを開く」（action: open）が付く以外、工程グラフと同じ
    expect(res.graph.steps.slice(0, expected.steps.length)).toEqual(
      expected.steps.map((st) => ({ ...st, noteRef: st.noteRef && { ...st.noteRef, action: "open", ...(res.graph.steps.find((x) => x.id === st.id)?.noteRef?.readOnly ? { readOnly: true } : {}) } })),
    );
    expect(res.layoutScope).toBe(planFlowScope("plan"));
    // 表の行に無い派生ノートは「派生したノート」の帯に入る（線は無し）
    const extra = res.graph.steps.slice(expected.steps.length);
    expect(extra.map((x) => x.id)).toEqual(["note:tasting"]);
    expect(extra[0].group).toEqual({ id: "lineage-derived", label: "派生したノート", index: 999 });
    expect(res.graph.edges.length).toBe(expected.edges.length);
  });

  it("手順のあるノートは手順の図で、派生元の手順から出る子には derived 辺、他は箱の帯", () => {
    const s = stack([
      node("dough", {
        kind: "proc",
        groups: [
          { key: "h1", label: "一次発酵", children: ["rerun"] },
          { key: "notes", label: "ノート", children: ["memo"] },
        ],
      }),
      node("rerun", { title: "生地 A（再現）" }),
      node("memo", { title: "試食メモ" }),
    ]);
    const docs = new Map([
      ["dough", doc("生地 A")],
      ["rerun", doc("生地 A（再現）", { derivedFromBlockId: "s-ferment" })],
      ["memo", doc("試食メモ")],
    ]);
    const res = buildLevelFlow({
      nodeId: "dough",
      stack: s,
      docs,
      index: null,
      processIndex: pIndex([procEntry("dough", ["s-knead", "s-ferment"])]),
      labels,
    });
    expect(res.kind).toBe("note");
    if (res.kind !== "note") return;
    expect(res.layoutScope).toBe(provFlowScope("dough"));
    expect(res.graph.edges).toContainEqual(
      expect.objectContaining({ kind: "derived", source: "s-ferment", target: "note:rerun" }),
    );
    const memo = res.graph.steps.find((x) => x.id === "note:memo");
    expect(memo?.group).toEqual({ id: "lineage-box:notes", label: "ノート", index: 101 });
    expect(res.graph.steps.find((x) => x.id === "note:rerun")?.group).toBeUndefined();
  });

  it("子だけのノートは箱ごとの帯で、同じ段の受け渡しは used の辺", () => {
    const s = stack([
      node("root1", {
        groups: [
          { key: "h1", label: "生地", children: ["a", "b"] },
          { key: "h2", label: "焼成", children: ["c"] },
        ],
        links: [{ from: "a", to: "c" }],
      }),
      node("a"),
      node("b"),
      node("c"),
    ]);
    const res = buildLevelFlow({
      nodeId: "root1",
      stack: s,
      docs: new Map([["root1", doc("春の仕込み")]]),
      index: null,
      processIndex: null,
      labels,
    });
    expect(res.kind).toBe("children");
    if (res.kind !== "children") return;
    expect(res.layoutScope).toBe(provFlowScope("root1"));
    expect(res.graph.steps.map((x) => [x.id, x.group?.id, x.group?.index])).toEqual([
      ["note:a", "lineage-box:h1", 100],
      ["note:b", "lineage-box:h1", 100],
      ["note:c", "lineage-box:h2", 101],
    ]);
    expect(res.graph.edges).toEqual([
      { id: "lineage-used:a->c", kind: "used", source: "note:a", target: "note:c" },
    ]);
  });

  it("知識の段も子を帯に並べた図になり、配置は保存しない（layoutScope が null）", () => {
    const s = stack([
      node("k", { kind: "knowledge", groups: [{ key: "notes", label: "ノート", children: ["z"] }] }),
      node("z"),
    ]);
    const res = buildLevelFlow({ ...base(s), nodeId: "k" });
    expect(res.kind).toBe("children");
    if (res.kind !== "children") return;
    expect(res.layoutScope).toBeNull();
    expect(res.graph.steps.map((x) => x.id)).toEqual(["note:z"]);
  });

  it("子が無い段は none", () => {
    const s = stack([node("empty"), node("k", { kind: "knowledge" })]);
    expect(buildLevelFlow({ ...base(s), nodeId: "empty" }).kind).toBe("none");
    expect(buildLevelFlow({ ...base(s), nodeId: "k" }).kind).toBe("none");
  });

  it("計画ノートでなければ、表の行があっても計画の図にしない", () => {
    const d = planDoc();
    const s = stack([node("dough", { groups: [{ key: "notes", label: "ノート", children: ["bake"] }] }), node("bake")]);
    const res = buildLevelFlow({ ...base(s), nodeId: "dough", docs: new Map([["dough", d]]), index });
    expect(res.kind).toBe("children");
  });

  it("未作成の行・開けないノートの行は読み取り専用の noteRef になる", () => {
    const d = planDoc();
    const s = stack([node("plan", { kind: "plan" }), node("dough")]);
    const res = buildLevelFlow({ ...base(s), nodeId: "plan", docs: new Map([["plan", d]]), index });
    expect(res.kind).toBe("plan");
    if (res.kind !== "plan") return;
    // dough は stack にある（開ける）、bake は stack にも docs にも無い（読み取り専用）
    const byName = (n: string) => res.graph.steps.find((x) => x.name === n)?.noteRef;
    expect(byName("生地")?.readOnly).toBeUndefined();
    expect(byName("焼成")?.readOnly).toBe(true);
  });

  it("上限で省いた子（hidden）も並べ、60 件を超えたら帯のラベルに他 N 件を出す", () => {
    const ids = Array.from({ length: 70 }, (_, i) => `c${i}`);
    const s = stack([
      node("root1", {
        groups: [
          {
            key: "h1",
            label: "生地",
            children: ids.slice(0, 20),
            more: 50,
            hidden: ids.slice(20).map((id) => ({ id, title: id, kind: "text" as const })),
          },
        ],
      }),
      ...ids.slice(0, 20).map((id) => node(id)),
    ]);
    const res = buildLevelFlow({ ...base(s), nodeId: "root1" });
    expect(res.kind).toBe("children");
    if (res.kind !== "children") return;
    expect(res.graph.steps).toHaveLength(60);
    expect(res.graph.steps[0].group?.label).toBe("生地（他 10 件）");
    expect(res.graph.steps.some((x) => x.id === "note:c30")).toBe(true);
  });
});

describe("buildProcedureFlow（手順の全体）", () => {
  // 計画: 生地 → 焼成（実際に受け渡す）→ 試食（受け渡しは未記録。入力元に焼成）
  function procPlan(): GraphiumDocument {
    const d = doc("春のカンパーニュ試作", {}, [
      table("t1", [
        ["工程", "入力元"],
        ["生地", ""],
        ["焼成", "生地"],
        ["試食", "焼成、生地"],
      ]),
    ]);
    (d.pages[0] as unknown as { tableMeta: unknown }).tableMeta = {
      t1: {
        noteLinks: { 生地: "dough", 焼成: "bake", 試食: "tasting" },
        columns: { 工程: ["note-link"], 入力元: ["planned-input"] },
        edgeLabels: { 試食: { 焼成: "パン" } },
      },
    };
    return d;
  }

  const doughEntry = (): ProcessIndexEntry =>
    ({
      ...procEntry("dough", []),
      graph: {
        steps: [
          { id: "d1", name: "計量", params: [] },
          { id: "d2", name: "こねる", params: [] },
          { id: "ext", name: "外部", params: [], externalOrigin: { noteId: "x", noteTitle: "x", stepId: "x", stepTitle: "x", outputLabel: "x", broken: false } },
        ],
        entities: [
          { id: "m1", label: "強力粉", kind: "material", attrs: [] },
          { id: "o1", label: "生地", kind: "output", attrs: [], entityId: "ent-dough", rowIdentity: "row-dough" },
        ],
        edges: [
          { id: "u1", kind: "used", source: "m1", target: "d1" },
          { id: "n1", kind: "orderOnly", source: "d1", target: "d2" },
          { id: "g1", kind: "generates", source: "d2", target: "o1" },
          { id: "x1", kind: "external", source: "ext", target: "d1" },
        ],
      },
    }) as unknown as ProcessIndexEntry;

  const bakeEntry = (): ProcessIndexEntry =>
    ({
      ...procEntry("bake", []),
      graph: {
        steps: [
          { id: "b1", name: "成形", params: [] },
          { id: "b2", name: "焼く", params: [] },
        ],
        entities: [
          { id: "m2", label: "生地", kind: "material", attrs: [], rowIdentity: "row-recv" },
          { id: "o2", label: "パン", kind: "output", attrs: [], rowIdentity: "row-bread" },
        ],
        edges: [
          { id: "u2", kind: "used", source: "m2", target: "b1" },
          { id: "n2", kind: "orderOnly", source: "b1", target: "b2" },
          { id: "g2", kind: "generates", source: "b2", target: "o2" },
        ],
      },
      crossNoteLinks: [
        {
          type: "informed_by",
          sourceBlockId: "b1",
          sourceEntityId: "row-recv",
          targetNoteId: "dough",
          targetBlockId: "d2",
          targetEntityId: "row-dough",
          targetEntityStable: true,
        },
      ],
    }) as unknown as ProcessIndexEntry;

  const procStack = () =>
    stack([
      node("plan", { kind: "plan", groups: [{ key: "n", label: "ノート", children: ["dough", "bake", "tasting"] }] }),
      node("dough", { kind: "proc", groups: [{ key: "d", label: "派生", children: ["rye"] }] }),
      node("bake", { kind: "proc" }),
      node("tasting", { kind: "text" }),
      node("rye", { title: "ライ麦の生地" }),
    ]);

  function build(over: Partial<Parameters<typeof buildProcedureFlow>[0]> = {}) {
    const docs = new Map<string, GraphiumDocument>([
      ["plan", procPlan()],
      ["rye", doc("ライ麦の生地", { derivedFromBlockId: "d2" })],
    ]);
    return buildProcedureFlow({
      planId: "plan",
      docs,
      index,
      processIndex: pIndex([doughEntry(), bakeEntry()]),
      stack: procStack(),
      focusOperationId: "bake",
      currentId: null,
      labels: { derivedBand: "派生したノート", noSteps: "手順はまだありません", here: "現在地" },
      ...over,
    });
  }

  it("工程ごとの帯に、接頭辞付き id の手順・材料・出力が入る（entity にも group。外部由来の step は除く）", () => {
    const f = build();
    expect(f.layoutScope).toBe(procedureFlowScope("plan"));
    expect(f.operationIds).toEqual(["dough", "bake", "tasting"]);
    const ids = f.graph.steps.map((s) => s.id);
    expect(ids).toContain("dough::d1");
    expect(ids).toContain("bake::b2");
    expect(ids).not.toContain("dough::ext");
    expect(f.graph.steps.find((s) => s.id === "dough::d1")?.group).toMatchObject({ id: "dough", label: "生地", index: 0 });
    expect(f.graph.steps.find((s) => s.id === "bake::b1")?.group).toMatchObject({ id: "bake", index: 1 });
    const ent = f.graph.entities.find((e) => e.id === "dough::o1");
    expect(ent?.group?.id).toBe("dough");
    // 辺も同じ接頭辞。外部由来の辺は落ちる
    expect(f.graph.edges.find((e) => e.id === "dough::n1")).toMatchObject({ source: "dough::d1", target: "dough::d2" });
    expect(f.graph.edges.some((e) => e.id === "dough::x1")).toBe(false);
  });

  it("工程をまたぐ実際の受け渡しは、出力から受け取り先の材料への used の辺", () => {
    const f = build();
    const e = f.graph.edges.find((x) => x.id === "procedure-used:dough::o1->bake::m2");
    expect(e).toMatchObject({ kind: "used", source: "dough::o1", target: "bake::m2" });
  });

  it("予定の線は受け渡しの無い組だけ（線の名前付き）。受け渡しのある 生地→焼成 には出さない", () => {
    const f = build();
    const planned = f.graph.edges.filter((e) => e.kind === "planned");
    // 焼成→試食 と 生地→試食（どちらも受け渡しなし）。生地→焼成 は無い
    expect(planned.map((e) => e.id).sort()).toEqual(["procedure-planned:bake->tasting", "procedure-planned:dough->tasting"]);
    const bt = planned.find((e) => e.id === "procedure-planned:bake->tasting")!;
    expect(bt.userLabel).toBe("パン");
    // 焼成の最後の手順 → 試食の noteRef（手順の無い工程）
    expect(bt.source).toBe("bake::b2");
    expect(bt.target).toBe("tasting::note:tasting");
    expect(planned.find((e) => e.id === "procedure-planned:dough->tasting")?.userLabel).toBeUndefined();
  });

  it("手順の無い工程は、工程ノート自身の noteRef が 1 つ", () => {
    const f = build();
    const t = f.graph.steps.filter((s) => s.group?.id === "tasting");
    expect(t).toHaveLength(1);
    expect(t[0].noteRef?.noteId).toBe("tasting");
    expect(t[0].params[0].label).toBe("手順はまだありません");
  });

  it("工程の帯に openRef（ノートを開く）が付き、手順の無い工程の noteRef も open", () => {
    const f = build();
    const grp = f.graph.steps.find((s) => s.group?.id === "bake")?.group;
    expect(grp?.openRef).toMatchObject({ noteId: "bake", action: "open" });
    expect(f.graph.steps.find((s) => s.group?.id === "tasting")?.noteRef?.action).toBe("open");
  });

  it("派生ノートは手順から派生した derived の辺で帯に入り、via に親の工程を持つ", () => {
    const f = build();
    const rye = f.graph.steps.find((s) => s.noteRef?.noteId === "rye");
    expect(rye?.noteRef?.via).toBe("dough");
    expect(rye?.group?.id).toBe("dough");
    expect(f.graph.edges.find((e) => e.kind === "derived")).toMatchObject({ source: "dough::d2", target: rye?.id });
  });

  it("focus の工程の帯は focus、現在地の工程の帯は here（label にも現在地）", () => {
    const f = build();
    expect(f.graph.steps.find((s) => s.group?.id === "bake")?.group?.highlight).toBe("focus");
    expect(f.graph.steps.find((s) => s.group?.id === "dough")?.group?.highlight).toBeUndefined();
    const g = build({ currentId: "bake" });
    const grp = g.graph.steps.find((s) => s.group?.id === "bake")?.group;
    expect(grp?.highlight).toBe("here");
    expect(grp?.label).toBe("焼成 · 現在地");
  });

  it("planHasOperation: 計画の段の工程だけ true（派生ノートの帯は false）", () => {
    const d = procPlan();
    const s = procStack();
    const flow = buildLevelFlow({ ...base(s), nodeId: "plan", docs: new Map([["plan", d]]), index, processIndex: null });
    expect(planHasOperation(flow, "bake")).toBe(true);
    expect(planHasOperation(flow, "unknown")).toBe(false);
    expect(planHasOperation({ kind: "none" }, "bake")).toBe(false);
  });

  it("計画の段が steps を持つ。工程ノートが無ければ null、計画でなければそのまま", () => {
    const s = procStack();
    const input = {
      docs: new Map([["plan", procPlan()]]),
      index,
      processIndex: pIndex([doughEntry(), bakeEntry()]),
      stack: s,
      focusOperationId: null,
      currentId: null,
      labels: { derivedBand: "派生したノート", noSteps: "手順はまだありません", here: "現在地" },
    };
    const plan = buildLevelFlow({ ...base(s), nodeId: "plan", docs: input.docs, index, processIndex: input.processIndex });
    expect(plan.kind === "plan" && plan.steps).toBeNull();
    const withSteps = withPlanSteps(plan, input, "plan");
    expect(withSteps.kind === "plan" && withSteps.steps?.layoutScope).toBe(procedureFlowScope("plan"));
    expect(withSteps.kind === "plan" && withSteps.steps?.operationIds).toEqual(["dough", "bake", "tasting"]);
    // 工程ノート（noteId のある行）が無い計画
    const emptyPlan = doc("空の計画", {}, [table("t1", [["工程"], ["生地"]])]);
    const none = withPlanSteps(plan, { ...input, docs: new Map([["plan", emptyPlan]]) }, "plan");
    expect(none.kind === "plan" && none.steps).toBeNull();
    const note: LevelFlow = { kind: "none" };
    expect(withPlanSteps(note, input, "plan")).toBe(note);
  });

  it("工程グラフ（手順を表示オフ）の工程にも印: 現在地は here、下に開いている工程は focus", () => {
    const s = procStack();
    const input = {
      docs: new Map([["plan", procPlan()]]),
      index,
      processIndex: pIndex([doughEntry(), bakeEntry()]),
      stack: s,
      focusOperationId: "dough",
      currentId: "bake",
      labels: { derivedBand: "派生したノート", noSteps: "手順はまだありません", here: "現在地" },
    };
    const plan = buildLevelFlow({ ...base(s), nodeId: "plan", docs: input.docs, index, processIndex: input.processIndex });
    const res = withPlanSteps(plan, input, "plan");
    if (res.kind !== "plan") throw new Error("plan");
    const ref = (id: string) => res.graph.steps.find((x) => x.noteRef?.noteId === id)?.noteRef;
    expect(ref("dough")?.highlight).toBe("focus");
    expect(ref("bake")?.highlight).toBe("here");
    expect(ref("tasting")?.highlight).toBeUndefined();
    // 印が無ければ工程グラフはそのまま（参照も変えない）
    const none = withPlanSteps(plan, { ...input, focusOperationId: null, currentId: null }, "plan");
    expect(none.kind === "plan" && none.graph).toBe(plan.kind === "plan" && plan.graph);
  });
});

describe("buildProcedureFlow: 行が計画（入れ子）のとき", () => {
  // 計画: 生地 → 焼き比べ（子の計画: 低温 → 高温 → 未作成の条件）→ 試食
  function topPlan(): GraphiumDocument {
    const d = doc("焼き温度の比較", {}, [
      table("t1", [
        ["工程", "入力元"],
        ["生地", ""],
        ["焼き比べ", "生地"],
        ["試食", "焼き比べ"],
      ]),
    ]);
    (d.pages[0] as unknown as { tableMeta: unknown }).tableMeta = {
      t1: {
        noteLinks: { 生地: "dough", 焼き比べ: "series", 試食: "taste" },
        columns: { 工程: ["note-link"], 入力元: ["planned-input"] },
      },
    };
    return d;
  }

  function seriesPlan(): GraphiumDocument {
    const d = doc("焼き比べ", {}, [
      table("t2", [
        ["条件", "入力元"],
        ["低温", ""],
        ["高温", "低温"],
        ["未作成の条件", "高温"],
      ]),
    ]);
    (d.pages[0] as unknown as { tableMeta: unknown }).tableMeta = {
      t2: {
        noteLinks: { 低温: "low", 高温: "high" },
        columns: { 条件: ["note-link"], 入力元: ["planned-input"] },
      },
    };
    return d;
  }

  const nestedIndex: GraphiumIndex = {
    version: 32,
    updatedAt: "2026-09-01T00:00:00.000Z",
    notes: ["plan", "dough", "series", "low", "high", "taste"].map((noteId) => ({
      noteId,
      noteContexts: noteId === "plan" || noteId === "series" ? ["計画"] : undefined,
      title: noteId,
      modifiedAt: "2026-09-01T00:00:00.000Z",
      createdAt: "2026-09-01T00:00:00.000Z",
      headings: [],
      labels: [],
      outgoingLinks: [],
    })),
  } as unknown as GraphiumIndex;

  const entry = (
    noteId: string,
    stepId: string,
    out: { id: string; row: string } | null,
    recv?: { id: string; row: string; from: { noteId: string; stepId: string; row: string } },
  ): ProcessIndexEntry =>
    ({
      ...procEntry(noteId, []),
      graph: {
        steps: [{ id: stepId, name: `手順 ${stepId}`, params: [] }],
        entities: [
          ...(recv ? [{ id: recv.id, label: "受け取り", kind: "material", attrs: [], rowIdentity: recv.row }] : []),
          ...(out ? [{ id: out.id, label: `${noteId} の出力`, kind: "output", attrs: [], rowIdentity: out.row }] : []),
        ],
        edges: [
          ...(recv ? [{ id: `u-${noteId}`, kind: "used", source: recv.id, target: stepId }] : []),
          ...(out ? [{ id: `g-${noteId}`, kind: "generates", source: stepId, target: out.id }] : []),
        ],
      },
      ...(recv
        ? {
            crossNoteLinks: [
              {
                type: "informed_by",
                sourceBlockId: stepId,
                sourceEntityId: recv.row,
                targetNoteId: recv.from.noteId,
                targetBlockId: recv.from.stepId,
                targetEntityId: recv.from.row,
                targetEntityStable: true,
              },
            ],
          }
        : {}),
    }) as unknown as ProcessIndexEntry;

  const dough = () => entry("dough", "d1", { id: "o1", row: "row-dough" });
  /** 低温: 生地を受け取る（linked のとき） */
  const low = (linked: boolean) =>
    entry("low", "l1", { id: "lo1", row: "row-low" }, linked ? { id: "lm", row: "row-lrecv", from: { noteId: "dough", stepId: "d1", row: "row-dough" } } : undefined);
  /** 試食: 低温のパンを受け取る（linked のとき） */
  const taste = (linked: boolean) =>
    entry("taste", "t1", null, linked ? { id: "tm", row: "row-trecv", from: { noteId: "low", stepId: "l1", row: "row-low" } } : undefined);

  /** 高温: 低温のパンを受け取る（linked のとき。子の計画の中の受け渡し） */
  const high = (linked: boolean) =>
    entry("high", "h1", null, linked ? { id: "hm", row: "row-hrecv", from: { noteId: "low", stepId: "l1", row: "row-low" } } : undefined);

  const nestedStack = () =>
    stack([
      node("plan", { kind: "plan", groups: [{ key: "n", label: "ノート", children: ["dough", "series", "taste"] }] }),
      node("dough", { kind: "proc" }),
      node("series", { kind: "plan", groups: [{ key: "n", label: "ノート", children: ["low", "high"] }] }),
      node("low", { kind: "proc" }),
      node("high"),
      node("taste", { kind: "proc" }),
    ]);

  function build(linked: boolean, docsOver?: Map<string, GraphiumDocument>, opened?: string[]) {
    return buildProcedureFlow({
      planId: "plan",
      docs: docsOver ?? new Map<string, GraphiumDocument>([["plan", topPlan()], ["series", seriesPlan()]]),
      index: nestedIndex,
      processIndex: pIndex([dough(), low(linked), ...(linked ? [high(true)] : []), taste(linked)]),
      stack: nestedStack(),
      focusOperationId: null,
      currentId: null,
      ...(opened ? { opened: new Set(opened) } : {}),
      labels: { derivedBand: "派生したノート", noSteps: "手順はまだありません", here: "現在地" },
    });
  }

  it("「手順はまだありません」ではなく、帯の中に子の計画の工程の札と予定の線を描く", () => {
    const f = build(false);
    const inBand = f.graph.steps.filter((s) => s.group?.id === "series");
    expect(inBand.map((s) => s.name)).toEqual(["低温", "高温", "未作成の条件"]);
    expect(inBand.some((s) => s.params.some((p) => p.label === "手順はまだありません"))).toBe(false);
    // 帯は親の行の帯（子の表の帯ではない）
    expect(inBand[0].group).toMatchObject({ id: "series", label: "焼き比べ", index: 1 });
    // 子の計画の予定の線（低温 → 高温）も帯の中に入る
    const planned = f.graph.edges.find((e) => e.kind === "planned" && e.source === "series::note:low");
    expect(planned).toMatchObject({ target: "series::note:high" });
    expect(planned?.pair).toBeUndefined();
  });

  it("札はその場で開く口になる: 開ける工程は inline の鍵を持ち、開けない工程はノートを開く", () => {
    const f = build(false);
    const ref = (name: string) => f.graph.steps.find((s) => s.group?.id === "series" && s.name === name)?.noteRef;
    // 手順のある工程ノートは、図の中で開く（下の段へは伸ばさない）
    expect(ref("低温")).toMatchObject({ noteId: "low", action: "expand", inline: "series>low" });
    expect(ref("低温")?.via).toBeUndefined();
    // 手順も子も無い工程ノートは「ノートを開く」
    expect(ref("高温")).toMatchObject({ noteId: "high", action: "open" });
    expect(ref("高温")?.inline).toBeUndefined();
    expect(ref("高温")?.readOnly).toBeUndefined();
    expect(ref("未作成の条件")).toMatchObject({ noteId: null, readOnly: true });
    // 子の工程は、派生ノートとしてもう一度は並べない
    expect(f.graph.steps.filter((s) => s.noteRef?.noteId === "low")).toHaveLength(1);
  });

  it("葉の帯から入れ子の帯への実際の受け渡しは、受け取るノートを含む工程の札へつなぎ、予定の線は出さない", () => {
    const f = build(true);
    expect(f.graph.edges.find((e) => e.id === "procedure-used:dough::o1->series::note:low")).toMatchObject({
      kind: "used",
      source: "dough::o1",
      target: "series::note:low",
    });
    expect(f.graph.edges.some((e) => e.id === "procedure-planned:dough->series")).toBe(false);
  });

  it("入れ子の帯から葉の帯への実際の受け渡しは、工程の札にぶら下げた出力から出る", () => {
    const f = build(true);
    const out = f.graph.entities.find((e) => e.id === "series::note:low#lo1");
    expect(out).toMatchObject({ kind: "output", label: "low の出力" });
    expect(out?.group?.id).toBe("series");
    expect(f.graph.edges.find((e) => e.kind === "generates" && e.target === "series::note:low#lo1")?.source).toBe("series::note:low");
    expect(f.graph.edges.find((e) => e.id === "procedure-used:series::note:low#lo1->taste::tm")).toMatchObject({ kind: "used" });
    expect(f.graph.edges.some((e) => e.id === "procedure-planned:series->taste")).toBe(false);
    // 同じ出力は、子の計画の中の受け渡し（低温 → 高温）が既に出している。2 つ目は作らない
    expect(f.graph.edges.find((e) => e.kind === "used" && e.source === "series::note:low#lo1" && e.target === "series::note:high")).toBeTruthy();
    expect(f.graph.entities.filter((e) => e.id === "series::note:low#lo1")).toHaveLength(1);
    expect(f.graph.edges.filter((e) => e.kind === "generates" && e.target === "series::note:low#lo1")).toHaveLength(1);
  });

  it("ゴミ箱の計画の行は中を辿らず、ノート自身の札 1 つのまま", () => {
    const trashed = {
      ...nestedIndex,
      notes: nestedIndex.notes.map((n) => (n.noteId === "series" ? { ...n, deletedAt: "2026-09-02T00:00:00.000Z" } : n)),
    } as GraphiumIndex;
    const f = buildProcedureFlow({
      planId: "plan",
      docs: new Map<string, GraphiumDocument>([["plan", topPlan()], ["series", seriesPlan()]]),
      index: trashed,
      processIndex: pIndex([dough(), low(false), taste(false)]),
      stack: nestedStack(),
      focusOperationId: null,
      currentId: null,
      labels: { derivedBand: "派生したノート", noSteps: "手順はまだありません", here: "現在地" },
    });
    expect(f.graph.steps.some((s) => s.id === "series::note:low" && !s.noteRef?.via)).toBe(false);
    expect(f.graph.steps.filter((s) => s.id === "series::note:series")).toHaveLength(1);
  });

  it("受け渡しが無ければ、帯どうしの予定の線は子の最初／最後の工程の札につなぐ", () => {
    const f = build(false);
    expect(f.graph.edges.find((e) => e.id === "procedure-planned:dough->series")).toMatchObject({
      source: "dough::d1",
      target: "series::note:low",
    });
    // 最後の工程は、予定の線の終点になっている「未作成の条件」
    const last = f.graph.steps.find((s) => s.group?.id === "series" && s.name === "未作成の条件")!;
    expect(f.graph.edges.find((e) => e.id === "procedure-planned:series->taste")).toMatchObject({
      source: last.id,
      target: "taste::t1",
    });
  });

  it("開いた工程は、親の帯の中の帯になり、手順と受け渡しが中へつながる", () => {
    const f = build(true, undefined, ["series>low"]);
    // 札は消え、帯の中の帯になる
    expect(f.graph.steps.some((s) => s.id === "series::note:low")).toBe(false);
    const st = f.graph.steps.find((s) => s.id === "series>low::l1");
    expect(st?.group).toMatchObject({ id: "series>low", label: "低温", depth: 1, index: 1 });
    expect(st?.group?.parent?.id).toBe("series");
    expect(st?.group?.collapseRef).toMatchObject({ noteId: "low", inline: "series>low" });
    expect(st?.group?.openRef).toMatchObject({ noteId: "low", action: "open" });
    // 生地の出力 → 低温の受け取る材料（札ではなく帯の中）
    expect(f.graph.edges.find((e) => e.id === "procedure-used:dough::o1->series>low::lm")).toMatchObject({ kind: "used" });
    // 低温の出力 → 試食（上の層）・高温（閉じた札）
    expect(f.graph.edges.find((e) => e.id === "procedure-used:series>low::lo1->taste::tm")).toBeTruthy();
    expect(f.graph.edges.find((e) => e.id === "procedure-used:series>low::lo1->series::note:high")).toBeTruthy();
    // 札にぶら下げていた出力は、もう出さない
    expect(f.graph.entities.some((e) => e.id === "series::note:low#lo1")).toBe(false);
  });

  it("開いた工程どうしにも予定の線を引き、帯どうしの予定の線は開いた工程の手順につなぐ", () => {
    const f = build(false, undefined, ["series>low"]);
    expect(f.graph.edges.find((e) => e.id === "procedure-planned:dough->series")).toMatchObject({
      source: "dough::d1",
      target: "series>low::l1",
    });
    expect(f.graph.edges.find((e) => e.id === "procedure-planned:series>low->series>high")).toMatchObject({
      source: "series>low::l1",
      target: "series::note:high",
    });
  });

  it("受け渡しの記録があっても線を引けない（材料も手順も見つからない）組は、予定の線を残す", () => {
    // 低温の受け取りの記録が、もう無い材料・手順を指している
    const stale = {
      ...low(true),
      crossNoteLinks: [{ ...(low(true).crossNoteLinks ?? [])[0], sourceEntityId: "gone", sourceBlockId: "gone" }],
    } as ProcessIndexEntry;
    const f = buildProcedureFlow({
      planId: "plan",
      docs: new Map<string, GraphiumDocument>([["plan", topPlan()], ["series", seriesPlan()]]),
      index: nestedIndex,
      processIndex: pIndex([dough(), stale, taste(false)]),
      stack: nestedStack(),
      focusOperationId: null,
      currentId: null,
      opened: new Set(["series>low"]),
      labels: { derivedBand: "派生したノート", noSteps: "手順はまだありません", here: "現在地" },
    });
    expect(f.graph.edges.some((e) => e.kind === "used" && e.source === "dough::o1")).toBe(false);
    expect(f.graph.edges.find((e) => e.id === "procedure-planned:dough->series")).toBeTruthy();
  });

  it("手で並べた配置は、開いた工程の組ごとに別の保存先にする（何も開いていなければ今までどおり）", () => {
    expect(build(false).layoutScope).toBe("procedure:plan");
    // 開けない鍵は数えない
    expect(build(false, undefined, ["series>high"]).layoutScope).toBe("procedure:plan");
    expect(build(false, undefined, ["series>low"]).layoutScope).toBe("procedure:plan|open:series>low");
  });

  it("畳むと、その中で開いていた工程もまとめて畳む", () => {
    const opened = toggleInlineKey(new Set(["series>sub", "series>sub>deep", "series>low", "series>subx"]), "series>sub");
    expect([...opened].sort()).toEqual(["series>low", "series>subx"]);
    expect([...toggleInlineKey(opened, "series>sub")].sort()).toEqual(["series>low", "series>sub", "series>subx"]);
  });

  it("開けない工程・親が閉じている工程の鍵は無視する", () => {
    const closed = build(false);
    const ids = (f: ReturnType<typeof build>) => f.graph.steps.map((s) => s.id).sort();
    // 高温は手順も子も無い（開けない）、未作成の行も開けない
    expect(ids(build(false, undefined, ["series>high", "series>row:t2:3"]))).toEqual(ids(closed));
  });

  it("3 層目も同じ形で開ける。祖先の計画へ戻る行は開けない札のまま", () => {
    // 焼き比べ（series）の中に「細分」（sub: 計画）。sub の中に「深い」（deep: 手順あり）と、焼き比べへ戻る行
    const series2 = doc("焼き比べ", {}, [table("t2", [["条件"], ["低温"], ["細分"]])]);
    (series2.pages[0] as unknown as { tableMeta: unknown }).tableMeta = {
      t2: { noteLinks: { 低温: "low", 細分: "sub" }, columns: { 条件: ["note-link"] } },
    };
    const sub = doc("細分", {}, [table("t3", [["条件"], ["深い"], ["戻り"]])]);
    (sub.pages[0] as unknown as { tableMeta: unknown }).tableMeta = {
      t3: { noteLinks: { 深い: "deep", 戻り: "series" }, columns: { 条件: ["note-link"] } },
    };
    const idx = {
      ...nestedIndex,
      notes: [
        ...nestedIndex.notes,
        ...["sub", "deep"].map((noteId) => ({ ...nestedIndex.notes[0], noteId, title: noteId, noteContexts: noteId === "sub" ? ["計画"] : undefined })),
      ],
    } as GraphiumIndex;
    const run = (opened: string[]) =>
      buildProcedureFlow({
        planId: "plan",
        docs: new Map<string, GraphiumDocument>([["plan", topPlan()], ["series", series2], ["sub", sub]]),
        index: idx,
        processIndex: pIndex([dough(), low(false), taste(false), entry("deep", "x1", null)]),
        stack: nestedStack(),
        focusOperationId: null,
        currentId: null,
        opened: new Set(opened),
        labels: { derivedBand: "派生したノート", noSteps: "手順はまだありません", here: "現在地" },
      });
    // 閉じていれば、細分は札
    expect(run([]).graph.steps.find((s) => s.id === "series::note:sub")?.noteRef).toMatchObject({ inline: "series>sub" });
    const f = run(["series>sub", "series>sub>deep"]);
    const deep = f.graph.steps.find((s) => s.id === "series>sub>deep::x1");
    expect(deep?.group).toMatchObject({ id: "series>sub>deep", depth: 2 });
    expect(deep?.group?.parent?.id).toBe("series>sub");
    expect(deep?.group?.parent?.parent?.id).toBe("series");
    // 祖先（焼き比べ）へ戻る行は、開けない札
    const back = f.graph.steps.find((s) => s.id === "series>sub::note:series")?.noteRef;
    expect(back).toMatchObject({ noteId: "series", action: "open" });
    expect(back?.inline).toBeUndefined();
  });

  it("子の計画の本文を読めていなければ、今までどおりノート自身の札 1 つ", () => {
    const f = build(false, new Map<string, GraphiumDocument>([["plan", topPlan()]]));
    const inBand = f.graph.steps.filter((s) => s.group?.id === "series" && !s.noteRef?.via);
    expect(inBand).toHaveLength(1);
    expect(inBand[0].noteRef).toMatchObject({ noteId: "series", action: "open" });
  });
});

describe("noteRef の action（系譜のボタン）", () => {
  it("計画の工程は open。工程の派生ノートは工程グラフ（手順を表示オフ）には足さない", () => {
    const d = planDoc();
    const s = stack([
      node("plan", { kind: "plan", groups: [{ key: "n", label: "ノート", children: ["dough", "bake"] }] }),
      node("dough", { kind: "proc", groups: [{ key: "d", label: "派生", children: ["rye", "leaf"] }] }),
      node("bake", { kind: "proc" }),
      node("rye", { title: "ライ麦の生地", groups: [{ key: "x", label: "派生", children: ["leaf2"] }] }),
      node("leaf", { title: "葉のノート" }),
      node("leaf2"),
    ]);
    const res = buildLevelFlow({ ...base(s), nodeId: "plan", docs: new Map([["plan", d]]), index });
    if (res.kind !== "plan") throw new Error("plan");
    const ref = (id: string) => res.graph.steps.find((x) => x.noteRef?.noteId === id)?.noteRef;
    expect(ref("dough")?.action).toBe("open");
    expect(ref("bake")?.action).toBe("open");
    // 工程グラフと配置を共有するので、工程の派生ノートは増やさない（手順を表示オンの帯の中に出る）
    expect(ref("rye")).toBeUndefined();
    expect(ref("leaf")).toBeUndefined();
    expect(res.graph.edges.some((e) => e.kind === "derived")).toBe(false);
  });

  it("手順のあるノートの派生・子の帯: 子のあるノートは expand、葉は open、stack に無い（hidden）は expand", () => {
    const s = stack([
      node("dough", {
        kind: "proc",
        groups: [
          {
            key: "h1",
            label: "一次発酵",
            children: ["rerun", "leaf"],
            more: 1,
            hidden: [{ id: "hid", title: "省いた", kind: "text" as const }],
          },
        ],
      }),
      node("rerun", { groups: [{ key: "x", label: "派生", children: ["z"] }] }),
      node("leaf"),
      node("z"),
    ]);
    const res = buildLevelFlow({
      ...base(s),
      nodeId: "dough",
      docs: new Map(),
      processIndex: pIndex([procEntry("dough", ["s1"])]),
    });
    const act = (id: string) => (res.kind === "note" ? res.graph.steps.find((x) => x.noteRef?.noteId === id)?.noteRef?.action : undefined);
    expect(act("rerun")).toBe("expand");
    expect(act("leaf")).toBe("open");
    expect(act("hid")).toBe("expand");
  });

  it("手順の索引に手順がある・計画フォルダのノートは、子が無くても expand", () => {
    const s = stack([
      node("root1", { groups: [{ key: "g", label: "子", children: ["dough", "plan", "plain"] }] }),
      node("dough"),
      node("plan"),
      node("plain"),
    ]);
    const res = buildLevelFlow({ ...base(s), nodeId: "root1", index, processIndex: pIndex([procEntry("dough", ["s1"])]) });
    const act = (id: string) => (res.kind === "children" ? res.graph.steps.find((x) => x.noteRef?.noteId === id)?.noteRef?.action : undefined);
    expect(act("dough")).toBe("expand");
    expect(act("plan")).toBe("expand");
    expect(act("plain")).toBe("open");
  });
});
