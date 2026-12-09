// 画像の注釈の層の位置計算（純関数）のテスト。
import { describe, it, expect } from "vitest";
import {
  ANNOTATION_TOOLBAR_ROOM,
  annotationBoxPosition,
  annotationToolbarPlacement,
} from "./ImageAnnotationBlockLayer";

describe("annotationBoxPosition", () => {
  it("画像の矩形を外枠のローカル座標に直す（スクロール込み）", () => {
    const pos = annotationBoxPosition(
      { top: 300, left: 150, width: 400, height: 200 },
      { top: 100, left: 50 },
      { top: 80, left: 0 },
    );
    expect(pos).toEqual({ top: 280, left: 100, width: 400, height: 200 });
  });

  it("スクロールが 0 なら引き算だけ", () => {
    const pos = annotationBoxPosition(
      { top: 10, left: 20, width: 5, height: 6 },
      { top: 10, left: 20 },
      { top: 0, left: 0 },
    );
    expect(pos).toEqual({ top: 0, left: 0, width: 5, height: 6 });
  });
});

describe("annotationToolbarPlacement", () => {
  it("上に余白があれば画像の上、足りなければ画像の中", () => {
    expect(annotationToolbarPlacement(ANNOTATION_TOOLBAR_ROOM)).toBe("above");
    expect(annotationToolbarPlacement(500)).toBe("above");
    expect(annotationToolbarPlacement(ANNOTATION_TOOLBAR_ROOM - 1)).toBe("inside");
    expect(annotationToolbarPlacement(0)).toBe("inside");
  });
});
