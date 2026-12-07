// 作った物を同じ名前の材料に落としたときの判定
import { describe, expect, it } from "vitest";
import { judgeEntityMerge, mergeLabelKey } from "./entity-merge";
import type { FlowEntity, FlowGraphData, FlowStep } from "./activity-graph-adapter";

const step = (id: string, extra: Partial<FlowStep> = {}): FlowStep => ({ id, name: id, params: [], ...extra });
const entity = (id: string, label: string, kind: FlowEntity["kind"], extra: Partial<FlowEntity> = {}): FlowEntity => ({
  id,
  label,
  kind,
  attrs: [],
  ...extra,
});

// 切る → 千切りにした生姜（出力） / 千切りにした生姜（材料） → 炒める
const base = (): FlowGraphData => ({
  steps: [step("cut"), step("boil"), step("fry")],
  entities: [
    entity("out-ginger", "千切りにした生姜", "output"),
    entity("out-pork", "切った豚バラ肉", "output"),
    entity("in-ginger", "千切りにした生姜", "material"),
    entity("in-water", "水", "material"),
  ],
  edges: [
    { id: "g1", kind: "generates", source: "cut", target: "out-ginger" },
    { id: "g2", kind: "generates", source: "cut", target: "out-pork" },
    { id: "u1", kind: "used", source: "in-ginger", target: "fry" },
    { id: "u2", kind: "used", source: "in-water", target: "boil" },
  ],
});

describe("judgeEntityMerge", () => {
  it("同じ名前の材料に落としたら、使う手順 → 作った手順の組を返す", () => {
    expect(judgeEntityMerge(base(), "out-ginger", "in-ginger")).toEqual({
      ok: true,
      producer: "cut",
      consumers: ["fry"],
    });
  });

  it("空白・大文字小文字の揺れは同じ名前として扱う（generator と同じ規則）", () => {
    expect(mergeLabelKey("  Batch   A ")).toBe("batch a");
    const g = base();
    g.entities[2].label = " 千切りにした生姜 ";
    expect(judgeEntityMerge(g, "out-ginger", "in-ginger").ok).toBe(true);
  });

  it("名前が違えばまとめない（勝手に名前を書き換えない）", () => {
    expect(judgeEntityMerge(base(), "out-pork", "in-ginger")).toEqual({ ok: false, reason: "name-mismatch" });
  });

  it("同じ材料を複数の手順が使っていれば、すべてに張る", () => {
    const g = base();
    g.edges.push({ id: "u3", kind: "used", source: "in-ginger", target: "boil" });
    const r = judgeEntityMerge(g, "out-ginger", "in-ginger");
    expect(r.ok && r.consumers.sort()).toEqual(["boil", "fry"]);
  });

  it("作った手順自身が使っている材料は相手にしない", () => {
    const g = base();
    g.edges = g.edges.map((e) => (e.id === "u1" ? { ...e, target: "cut" } : e));
    expect(judgeEntityMerge(g, "out-ginger", "in-ginger")).toEqual({ ok: false, reason: "not-mergeable" });
  });

  it("誰も作っていない材料どうし・出力どうしはまとめない", () => {
    const g = base();
    g.entities.push(entity("out-ginger-2", "千切りにした生姜", "output"));
    g.edges.push({ id: "g3", kind: "generates", source: "boil", target: "out-ginger-2" });
    expect(judgeEntityMerge(g, "in-water", "in-ginger")).toEqual({ ok: false, reason: "not-mergeable" });
    expect(judgeEntityMerge(g, "out-ginger", "out-ginger-2")).toEqual({ ok: false, reason: "not-mergeable" });
  });

  it("別ノート由来の物・読み取り専用の手順は相手にしない", () => {
    const origin = { noteId: "n2", noteTitle: "別のノート" } as any;
    const g1 = base();
    g1.entities[2].externalOrigin = origin;
    expect(judgeEntityMerge(g1, "out-ginger", "in-ginger")).toEqual({ ok: false, reason: "not-mergeable" });
    const g2 = base();
    g2.steps[2].externalOrigin = origin;
    expect(judgeEntityMerge(g2, "out-ginger", "in-ginger")).toEqual({ ok: false, reason: "not-mergeable" });
  });

  it("同じ項目の値が食い違うときは断る（generator がまとめないので、線だけ残さない）", () => {
    const g = base();
    g.entities[0].attrs = [{ label: "質量: 5g" }];
    g.entities[2].attrs = [{ label: "質量: 2g" }, { label: "純度: 99%" }];
    expect(judgeEntityMerge(g, "out-ginger", "in-ginger")).toEqual({ ok: false, reason: "attr-conflict" });
    g.entities[2].attrs = [{ label: "質量: 5g" }, { label: "純度: 99%" }];
    expect(judgeEntityMerge(g, "out-ginger", "in-ginger").ok).toBe(true);
  });

  it("同じ表に同じ名前で 2 行ある入力は相手にしない", () => {
    const g = base();
    g.entities[2].tableRef = { blockId: "t-in", rowName: "千切りにした生姜" };
    g.entities.push(
      entity("in-ginger-2", "千切りにした生姜", "material", { tableRef: { blockId: "t-in", rowName: "千切りにした生姜" } }),
    );
    expect(judgeEntityMerge(g, "out-ginger", "in-ginger")).toEqual({ ok: false, reason: "not-mergeable" });
  });

  it("手順が端点のときは対象外", () => {
    expect(judgeEntityMerge(base(), "cut", "in-ginger")).toEqual({ ok: false, reason: "not-entities" });
    expect(judgeEntityMerge(base(), "out-ginger", "fry")).toEqual({ ok: false, reason: "not-entities" });
  });
});
