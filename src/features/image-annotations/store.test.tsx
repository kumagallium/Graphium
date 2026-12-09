// @vitest-environment jsdom
// imageAnnotationStore（画像の注釈のサイドストア）のテスト。
//
// 対象の不変条件:
// - 設定・取得・外す（空配列も外す扱い）。スナップショットは保存用の素の Record
// - 復元は各値を消毒する（壊れた要素・座標の範囲外）。オブジェクト以外はクリア
// - 値が変わらない操作では参照を変えない
// - 保存前の掃除は本文に残っている image ブロックのものだけ（入れ子も辿る）

import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  ImageAnnotationProvider,
  pruneImageAnnotations,
  useImageAnnotationStore,
  useImageAnnotationStoreOptional,
} from "./store";
import type { ImageAnnotation } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const wrapper = ({ children }: { children: ReactNode }) => (
  <ImageAnnotationProvider>{children}</ImageAnnotationProvider>
);
const rect = (id: string): ImageAnnotation => ({ id, color: "vermillion", kind: "rect", x: 0.1, y: 0.1, w: 0.2, h: 0.2 });

describe("ImageAnnotationProvider", () => {
  it("設定・取得・空配列で削除・スナップショット", () => {
    const { result } = renderHook(() => useImageAnnotationStore(), { wrapper });
    act(() => result.current.setAnnotations("b1", [rect("a")]));
    act(() => result.current.setAnnotations("b2", [rect("b")]));
    expect(result.current.getAnnotations("b1")).toEqual([rect("a")]);
    expect(result.current.getSnapshot()).toEqual({ b1: [rect("a")], b2: [rect("b")] });
    act(() => result.current.setAnnotations("b1", []));
    expect(result.current.getAnnotations("b1")).toBeUndefined();
    act(() => result.current.setAnnotations("b2", null));
    expect(result.current.getSnapshot()).toEqual({});
  });

  it("無い id を外しても参照を変えない", () => {
    const { result } = renderHook(() => useImageAnnotationStore(), { wrapper });
    const before = result.current.annotations;
    act(() => result.current.setAnnotations("nope", []));
    expect(result.current.annotations).toBe(before);
  });

  it("復元は各値を消毒し、壊れた値・オブジェクト以外は捨てる", () => {
    const { result } = renderHook(() => useImageAnnotationStore(), { wrapper });
    act(() =>
      result.current.restoreSnapshot({
        ok: [{ id: "x", kind: "rect", color: "nope", x: -1, y: 0.5, w: 0.2, h: 0.2 }, { kind: "bogus" }, 3],
        broken: "文字列",
        empty: [],
      }),
    );
    const snap = result.current.getSnapshot();
    expect(Object.keys(snap)).toEqual(["ok"]);
    expect(snap.ok).toHaveLength(1);
    expect(snap.ok[0]).toMatchObject({ kind: "rect", color: "vermillion", x: 0 });
    act(() => result.current.restoreSnapshot("壊れた"));
    expect(result.current.getSnapshot()).toEqual({});
    act(() => result.current.restoreSnapshot([rect("a")]));
    expect(result.current.getSnapshot()).toEqual({});
    act(() => result.current.restoreSnapshot(undefined));
    expect(result.current.annotations.size).toBe(0);
  });

  it("復元はノート全体で 2000 個まで、__proto__ キーは読まない", () => {
    const { result } = renderHook(() => useImageAnnotationStore(), { wrapper });
    const snapshot: Record<string, unknown> = JSON.parse('{"__proto__": [{"kind":"arrow","x1":0,"y1":0,"x2":1,"y2":1}]}');
    for (let i = 0; i < 15; i++) {
      snapshot[`b${i}`] = Array.from({ length: 200 }, () => ({ kind: "arrow", x1: 0, y1: 0, x2: 1, y2: 1 }));
    }
    act(() => result.current.restoreSnapshot(snapshot));
    let total = 0;
    for (const items of result.current.annotations.values()) total += items.length;
    expect(total).toBe(2000);
    expect(result.current.annotations.has("__proto__")).toBe(false);
  });
  it("編集中のブロック ID を持つ", () => {
    const { result } = renderHook(() => useImageAnnotationStore(), { wrapper });
    expect(result.current.editingBlockId).toBeNull();
    act(() => result.current.setEditingBlockId("b1"));
    expect(result.current.editingBlockId).toBe("b1");
    act(() => result.current.setEditingBlockId(null));
    expect(result.current.editingBlockId).toBeNull();
  });

  it("Provider が無いとき Optional は null、必須版は throw", () => {
    const opt = renderHook(() => useImageAnnotationStoreOptional());
    expect(opt.result.current).toBeNull();
    expect(() => renderHook(() => useImageAnnotationStore())).toThrow();
  });
});

describe("pruneImageAnnotations", () => {
  const snapshot = { img1: [rect("a")], img2: [rect("b")], para: [rect("c")], nested: [rect("d")] };
  const blocks = [
    { id: "img1", type: "image", children: [] },
    { id: "para", type: "paragraph", children: [{ id: "nested", type: "image", children: [] }] },
  ];

  it("本文に残る image ブロックのものだけを残す（入れ子も辿る）", () => {
    expect(Object.keys(pruneImageAnnotations(snapshot, blocks) ?? {}).sort()).toEqual(["img1", "nested"]);
  });

  it("残るものが無ければ undefined", () => {
    expect(pruneImageAnnotations(snapshot, [])).toBeUndefined();
    expect(pruneImageAnnotations({}, blocks)).toBeUndefined();
  });
});
