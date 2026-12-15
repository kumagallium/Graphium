// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  forgetGlobalLayout,
  structureSignature,
  recallGlobalLayout,
  rememberGlobalLayout,
  resetGlobalLayoutMemoryForTest,
} from "./global-graph-layout-memory";

beforeEach(() => {
  localStorage.clear();
  resetGlobalLayoutMemoryForTest();
});

describe("全体グラフの自動配置の記憶", () => {
  it("同じ条件で覚えた座標を返し、条件が違えば返さない", () => {
    rememberGlobalLayout("islands|crystal", { a: { x: 1.234, y: -5.678 } });
    expect(recallGlobalLayout("islands|crystal")?.positions).toEqual({ a: { x: 1.2, y: -5.7 } });
    expect(recallGlobalLayout("plain|note")).toBeNull();
  });

  it("アプリを開き直しても（メモリの写しを捨てても）端末から読める", () => {
    rememberGlobalLayout("s", { a: { x: 10, y: 20 } });
    resetGlobalLayoutMemoryForTest();
    expect(recallGlobalLayout("s")?.positions).toEqual({ a: { x: 10, y: 20 } });
  });

  it("同じ条件は置き換え、条件は新しい順に 3 つまで覚える", () => {
    rememberGlobalLayout("s1", { a: { x: 1, y: 1 } });
    rememberGlobalLayout("s2", { a: { x: 2, y: 2 } });
    rememberGlobalLayout("s3", { a: { x: 3, y: 3 } });
    rememberGlobalLayout("s1", { a: { x: 9, y: 9 } });
    rememberGlobalLayout("s4", { a: { x: 4, y: 4 } });
    resetGlobalLayoutMemoryForTest();
    expect(recallGlobalLayout("s1")?.positions).toEqual({ a: { x: 9, y: 9 } });
    expect(recallGlobalLayout("s4")?.positions).toEqual({ a: { x: 4, y: 4 } });
    expect(recallGlobalLayout("s3")?.positions).toEqual({ a: { x: 3, y: 3 } });
    expect(recallGlobalLayout("s2")).toBeNull();
  });

  it("島の下に並べたノードも一緒に覚える（無ければ null）", () => {
    rememberGlobalLayout("a", { x: { x: 1, y: 1 } }, new Set(["x"]));
    rememberGlobalLayout("b", { x: { x: 1, y: 1 } });
    resetGlobalLayoutMemoryForTest();
    expect(recallGlobalLayout("a")?.looseIds).toEqual(["x"]);
    expect(recallGlobalLayout("b")?.looseIds).toBeNull();
  });

  it("並べたときの形の印も覚える。形が違えば印も違う", () => {
    const a = structureSignature("n1,n2|n1>n2");
    expect(a).toBe(structureSignature("n1,n2|n1>n2"));
    expect(a).not.toBe(structureSignature("n1,n2|n2>n1"));
    rememberGlobalLayout("s", { n1: { x: 1, y: 1 } }, null, a);
    resetGlobalLayoutMemoryForTest();
    expect(recallGlobalLayout("s")?.structure).toBe(a);
  });

  it("数でない座標は覚えない。空なら何もしない", () => {
    rememberGlobalLayout("s", { a: { x: Number.NaN, y: 1 } });
    expect(recallGlobalLayout("s")).toBeNull();
  });

  it("並びをリセットしたら忘れる", () => {
    rememberGlobalLayout("s", { a: { x: 1, y: 1 } });
    forgetGlobalLayout();
    resetGlobalLayoutMemoryForTest();
    expect(recallGlobalLayout("s")).toBeNull();
  });

  it("壊れた保存や古い版は捨てる", () => {
    localStorage.setItem("graphium-global-graph-autolayout", "{not json");
    expect(recallGlobalLayout("s")).toBeNull();
    resetGlobalLayoutMemoryForTest();
    localStorage.setItem(
      "graphium-global-graph-autolayout",
      JSON.stringify({ version: 0, entries: [{ sig: "s", positions: { a: { x: 1, y: 1 } }, updatedAt: 0 }] }),
    );
    expect(recallGlobalLayout("s")).toBeNull();
  });
});
