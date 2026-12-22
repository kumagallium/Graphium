import { describe, expect, it } from "vitest";
import { ocrTargetOfUploaded, selectDiscoveredOcrTargets } from "./upload-ocr-target";

const image = (fileId: string, ocrText?: string) => ({
  fileId,
  type: "image" as const,
  url: `local-media://${fileId}`,
  name: `${fileId}.png`,
  ...(ocrText !== undefined ? { ocrText } : {}),
});

describe("ocrTargetOfUploaded", () => {
  it("新しく登録した画像は対象", () => {
    expect(ocrTargetOfUploaded(image("a"), false)).toEqual({ fileId: "a", url: "local-media://a", name: "a.png" });
  });

  it("新しく登録した画像は、文字が既にあっても対象（取り込みと同じ基準）", () => {
    expect(ocrTargetOfUploaded(image("a", "読めた"), false)).not.toBeNull();
  });

  it("登録済みだった画像は、文字がまだ無いときだけ対象", () => {
    expect(ocrTargetOfUploaded(image("a"), true)).not.toBeNull();
    expect(ocrTargetOfUploaded(image("a", "読めた"), true)).toBeNull();
  });

  it("画像以外・エントリが無いものは対象外", () => {
    expect(ocrTargetOfUploaded({ ...image("v"), type: "video" }, false)).toBeNull();
    expect(ocrTargetOfUploaded(undefined, false)).toBeNull();
  });
});

describe("selectDiscoveredOcrTargets", () => {
  it("読み済み・画像以外・重複を除いて並べる", () => {
    const targets = selectDiscoveredOcrTargets([
      image("a"),
      image("b", "読めた"),
      { ...image("c"), type: "pdf" },
      image("a"),
      image("d"),
    ]);
    expect(targets.map((t) => t.fileId)).toEqual(["a", "d"]);
  });
});
