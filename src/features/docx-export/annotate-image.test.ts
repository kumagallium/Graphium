// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import {
  MAX_COMPOSITE_SIDE,
  annotationSvgText,
  annotationsForBlock,
  composeAnnotatedImage,
  planCompositeSize,
} from "./annotate-image";
import type { DocxImage } from "./blocks-to-docx";

const TEXT = { id: "t1", kind: "text", color: "vermillion", x: 0.1, y: 0.1, text: "注釈 A", size: "m" };

describe("planCompositeSize（合成する canvas の大きさ）", () => {
  it("上限以内ならそのまま", () => {
    expect(planCompositeSize(800, 600)).toEqual({ width: 800, height: 600 });
  });
  it("長辺が上限を超えるときは縦横比を保って縮める", () => {
    const r = planCompositeSize(4800, 2400)!;
    expect(r.width).toBe(MAX_COMPOSITE_SIDE);
    expect(r.height).toBe(MAX_COMPOSITE_SIDE / 2);
  });
  it("0・負・非数は null", () => {
    expect(planCompositeSize(0, 100)).toBeNull();
    expect(planCompositeSize(100, -1)).toBeNull();
    expect(planCompositeSize(Number.NaN, 100)).toBeNull();
  });
});

describe("annotationsForBlock（消毒つきの取り出し）", () => {
  it("そのブロックの注釈だけを消毒して返す", () => {
    const items = annotationsForBlock({ b1: [TEXT, { kind: "x" }], b2: [TEXT] }, "b1");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "text", text: "注釈 A" });
  });
  it("無い・壊れている・継承プロパティは空", () => {
    expect(annotationsForBlock({}, "b1")).toEqual([]);
    expect(annotationsForBlock({ b1: "壊れ" }, "b1")).toEqual([]);
    expect(annotationsForBlock({}, "constructor")).toEqual([]);
    expect(annotationsForBlock({ b1: [TEXT] }, "")).toEqual([]);
    expect(annotationsForBlock(undefined, "b1")).toEqual([]);
  });
});

describe("annotationSvgText（画像にする SVG の文字列）", () => {
  it("名前空間・大きさ・書体を持ち、注釈の文字はエスケープされる", () => {
    const xml = annotationSvgText(
      [{ id: "t", kind: "text", color: "black", x: 0.1, y: 0.1, text: '<script>alert("x")</script>', size: "m" }],
      640,
      480,
    );
    expect(xml).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(xml).toContain('viewBox="0 0 640 480"');
    expect(xml).toContain("Hiragino Sans");
    expect(xml).not.toContain("<script");
    expect(xml).toContain("&lt;script&gt;");
    // DOM に戻しても要素は 1 つも増えない（取得先になる要素は無い）
    const back = new DOMParser().parseFromString(xml, "image/svg+xml");
    expect(back.querySelector("script, image, foreignObject, use")).toBeNull();
  });
});

describe("composeAnnotatedImage の失敗は null（元の画像に戻る）", () => {
  const base: DocxImage = { data: new Uint8Array([1, 2, 3]), type: "png", width: 100, height: 50 };
  it("注釈が空・大きさが不正なら null", async () => {
    expect(await composeAnnotatedImage(base, [])).toBeNull();
    expect(await composeAnnotatedImage({ ...base, width: 0 }, annotationsForBlock({ b: [TEXT] }, "b"))).toBeNull();
  });
  it("画像の読み込みが失敗したら null", async () => {
    const Original = globalThis.Image;
    // 読み込みに失敗する Image（src を置くと onerror が呼ばれる）
    class FailingImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    globalThis.Image = FailingImage as unknown as typeof Image;
    try {
      expect(await composeAnnotatedImage(base, annotationsForBlock({ b: [TEXT] }, "b"))).toBeNull();
    } finally {
      globalThis.Image = Original;
    }
  });
});

describe("巨大な寸法を名乗る画像は合成しない", () => {
  it("isSafeToDecode: 長辺 2 万 px・1 億画素を超えるものと、寸法不明は false", async () => {
    const { isSafeToDecode } = await import("./annotate-image");
    expect(isSafeToDecode(4000, 3000)).toBe(true);
    expect(isSafeToDecode(20_000, 5000)).toBe(true);
    expect(isSafeToDecode(20_001, 10)).toBe(false);
    expect(isSafeToDecode(10_000, 10_001)).toBe(false);
    expect(isSafeToDecode(0, 100)).toBe(false);
    expect(isSafeToDecode(Number.NaN, 100)).toBe(false);
  });

  it("デコード（Image の生成）の前に断る", async () => {
    const Original = globalThis.Image;
    let created = 0;
    class CountingImage {
      constructor() {
        created += 1;
      }
    }
    globalThis.Image = CountingImage as unknown as typeof Image;
    try {
      const huge: DocxImage = { data: new Uint8Array([1]), type: "png", width: 60_000, height: 10 };
      expect(await composeAnnotatedImage(huge, annotationsForBlock({ b: [TEXT] }, "b"))).toBeNull();
      expect(created).toBe(0);
    } finally {
      globalThis.Image = Original;
    }
  });
});

describe("制御文字を含む注釈でも SVG は整形式", () => {
  it("annotationsForBlock が制御文字を落とし、XML として読み戻せる", () => {
    const items = annotationsForBlock({ b: [{ ...TEXT, text: "A\u0000B\u0001\uD800C" }] }, "b");
    const xml = annotationSvgText(items, 100, 100);
    const back = new DOMParser().parseFromString(xml, "image/svg+xml");
    expect(back.querySelector("parsererror")).toBeNull();
    expect(back.querySelector("tspan")!.textContent).toBe("ABC");
  });
});
