import { describe, expect, it } from "vitest";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";
import { buildEmbeddingPairs, memoConnectionBasis, memoSourceKeys, selectMemoTargets, sharesMemoSource, spreadPick, type MemoTarget } from "./generate";

const long = (s: string) => `${s} それなりに長い本文がここに続きます。`;
function memo(id: string, over: Partial<CaptureEntry> = {}): CaptureEntry {
  return { id, text: long(id), createdAt: "2026-01-01T00:00:00.000Z", ...over };
}
function index(captures: CaptureEntry[]): CaptureIndex {
  return { version: 1, updatedAt: "2026-01-01T00:00:00.000Z", captures };
}
function target(id: string, sourceKeys: string[] = []): MemoTarget {
  return { id, body: id, createdAt: "", sourceKeys, stamp: "s" };
}

describe("selectMemoTargets", () => {
  it("15 字未満・ゴミ箱・アーカイブを除く（出典行は本文に入れない）", () => {
    const idx = index([
      memo("a"),
      memo("short", { text: "短い" }),
      memo("trash", { deletedAt: "2026-02-01T00:00:00.000Z" }),
      memo("arch", { archivedAt: "2026-02-01T00:00:00.000Z" }),
      memo("src", { text: "短い本文\n\n— どこかのノート" }),
    ]);
    expect(selectMemoTargets(idx).map((m) => m.id)).toEqual(["a"]);
  });

  it("同じ本文は先に作られた方 1 件・新しい順", () => {
    const idx = index([
      memo("new", { text: long("同じ"), createdAt: "2026-03-01T00:00:00.000Z" }),
      memo("old", { text: long("同じ"), createdAt: "2026-01-01T00:00:00.000Z" }),
      memo("mid", { createdAt: "2026-02-01T00:00:00.000Z" }),
    ]);
    expect(selectMemoTargets(idx).map((m) => m.id)).toEqual(["mid", "old"]);
  });

  it("最大 400 件", () => {
    const caps = Array.from({ length: 450 }, (_, i) =>
      memo(`m${i}`, { createdAt: new Date(2026, 0, 1, 0, 0, i).toISOString() }),
    );
    expect(selectMemoTargets(index(caps))).toHaveLength(400);
  });
});

describe("出典のキー", () => {
  it("素材・ノートのキーを返し、重なる組を見分ける", () => {
    const k = memoSourceKeys({ sourceAsset: { fileId: "f1", type: "pdf" } as never, sourceNote: { fileId: "n1" } });
    expect(k).toEqual(["asset:f1", "note:n1"]);
    expect(memoSourceKeys({})).toEqual([]);
    expect(sharesMemoSource(target("a", ["note:n1"]), target("b", ["note:n1", "x"]))).toBe(true);
    expect(sharesMemoSource(target("a", ["note:n1"]), target("b", ["asset:n1"]))).toBe(false);
    expect(sharesMemoSource(target("a"), target("b"))).toBe(false);
  });
});

describe("buildEmbeddingPairs", () => {
  const memos = [target("a"), target("b"), target("c"), target("d")];
  const vectors = [
    [1, 0],
    [0.9, 0.1],
    [0, 1],
    [0.5, 0.5],
  ];
  it("近い順に並べ、自分自身は含めない", () => {
    const pairs = buildEmbeddingPairs(memos, vectors, 2);
    const forA = pairs.filter((p) => p.own === "a").map((p) => p.candidate);
    expect(forA).toEqual(["b", "d"]);
  });
  it("出典が重なる相手は除く", () => {
    const ms = [target("a", ["note:1"]), target("b", ["note:1"]), target("c")];
    const pairs = buildEmbeddingPairs(ms, [[1, 0], [1, 0], [0, 1]], 5);
    expect(pairs.filter((p) => p.own === "a").map((p) => p.candidate)).toEqual(["c"]);
  });
  it("既定は 1 メモにつき 5 件まで", () => {
    const ms = Array.from({ length: 10 }, (_, i) => target(`m${i}`));
    const vs = ms.map((_, i) => [1, i]);
    expect(buildEmbeddingPairs(ms, vs).filter((p) => p.own === "m0")).toHaveLength(5);
  });
  it("散らすと、近い 3 件（near）と残りの幅から拾った 2 件（spread）", () => {
    // m0 から見た近さ: m1 > m2 > … > m11（角度が開いていく）
    const ms = Array.from({ length: 12 }, (_, i) => target(`m${i}`));
    const vs = ms.map((_, i) => [Math.cos(i * 0.1), Math.sin(i * 0.1)]);
    const forM0 = buildEmbeddingPairs(ms, vs, 5, { spread: true }).filter((p) => p.own === "m0");
    expect(forM0.map((p) => p.candidate)).toEqual(["m1", "m2", "m3", "m6", "m10"]);
    expect(forM0.map((p) => p.origin)).toEqual(["near", "near", "near", "spread", "spread"]);
  });
  it("相手が少なければ全部 near", () => {
    const pairs = buildEmbeddingPairs(memos, vectors, 5, { spread: true }).filter((p) => p.own === "a");
    expect(pairs.map((p) => p.origin)).toEqual(["near", "near", "near"]);
  });
  it("ownIds を渡すと、そのメモだけを own にする（相手は全メモから）", () => {
    const pairs = buildEmbeddingPairs(memos, vectors, 5, { ownIds: new Set(["c"]) });
    expect(new Set(pairs.map((p) => p.own))).toEqual(new Set(["c"]));
    expect(pairs).toHaveLength(3);
  });
});

describe("memoConnectionBasis", () => {
  it("並びに依らず安定し、編集で変わる", () => {
    const a = { ...target("a"), stamp: "t1" };
    const b = { ...target("b"), stamp: "t2" };
    expect(memoConnectionBasis([a, b])).toBe(memoConnectionBasis([b, a]));
    expect(memoConnectionBasis([a, b])).not.toBe(memoConnectionBasis([a, { ...b, stamp: "t3" }]));
  });
});

describe("spreadPick", () => {
  it("前半は近い順、後半は残りの幅から等間隔に取る", () => {
    const ranked = Array.from({ length: 20 }, (_, i) => i);
    expect(spreadPick(ranked, 8)).toEqual([0, 1, 2, 3, 6, 10, 14, 18]);
  });
  it("数が足りなければ全部", () => {
    expect(spreadPick([1, 2, 3], 8)).toEqual([1, 2, 3]);
  });
});
