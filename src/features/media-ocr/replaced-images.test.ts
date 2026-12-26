import { describe, expect, it, vi } from "vitest";

const provider = vi.hoisted(() => ({ ready: true }));
vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: () => {
    if (!provider.ready) throw new Error("not initialized");
    // 同じ素材を 2 つの形で指せる（server-fs は、前の保存先の形の url も素材の id に読む）
    return { extractFileId: (url: string) => url.match(/^(?:media-server:\/\/|https:\/\/old\.example\/d\/)([^=]+)/)?.[1] ?? null };
  },
}));

import type { MediaOcrEntry } from "../../lib/document-types";
import { isSameImage, swapReading, withoutOutdatedReadings, withSwappedReadings, type RemovedReadings } from "./replaced-images";

const image = (id: string, url: string, children: unknown[] = []) => ({ id, type: "image", props: { url }, children });
const reading = (extractedAt = "2026-02-01T00:00:00Z"): MediaOcrEntry => ({ text: "読んだ文字", confidence: 90, lang: "jpn", extractedAt });

describe("isSameImage", () => {
  it("同じ素材なら、url の形が違っても同じ画像", () => {
    expect(isSameImage("media-server://a", "https://old.example/d/a=s0")).toBe(true);
    expect(isSameImage("media-server://a", "media-server://b")).toBe(false);
    expect(isSameImage("https://example.com/a.png", "https://example.com/a.png")).toBe(true);
    expect(isSameImage("https://example.com/a.png", "media-server://a")).toBe(false);
  });

  it("保存先の準備ができていなければ、url をそのまま比べる", () => {
    provider.ready = false;
    try {
      expect(isSameImage("media-server://a", "media-server://a")).toBe(true);
      expect(isSameImage("media-server://a", "media-server://b")).toBe(false);
    } finally {
      provider.ready = true;
    }
  });
});

describe("withSwappedReadings（本文が変わる間に差し替えた画像）", () => {
  const before = [image("a", "media-server://1"), { id: "box", type: "step", children: [image("b", "media-server://2")] }];
  const none = (): RemovedReadings => new Map();

  it("差し替えたブロックの分だけを落とす（入れ子の中も見る）", () => {
    const readings = { a: reading(), b: reading() };
    const after = [image("a", "media-server://1"), { id: "box", type: "step", children: [image("b", "media-server://3")] }];
    expect(withSwappedReadings(readings, before, after, none())).toEqual({ a: readings.a });
  });

  it("差し替えていなければ、同じ参照を返す（消した・移した・新しく入れた画像と、url の形だけが変わった画像）", () => {
    const readings = { a: reading(), b: reading(), gone: reading() };
    const after = [image("b", "media-server://2"), image("a", "https://old.example/d/1=s0"), image("gone", "media-server://9")];
    expect(withSwappedReadings(readings, before, after, none())).toBe(readings);
    expect(withSwappedReadings(readings, before, [], none())).toBe(readings);
    // 文字を読んでいない画像の差し替え
    const others = { gone: reading() };
    expect(withSwappedReadings(others, before, [image("a", "media-server://9")], none())).toBe(others);
  });

  it("全部落ちたら undefined。欄が無いノートはそのまま", () => {
    expect(withSwappedReadings({ a: reading() }, before, [image("a", "media-server://9")], none())).toBeUndefined();
    expect(withSwappedReadings(undefined, before, before, none())).toBeUndefined();
  });

  it("前の画像に戻ったら、消した文字を戻す（やり直せば、また入れ替わる）", () => {
    const removed = none();
    const [first, second] = [[image("a", "media-server://1")], [image("a", "media-server://9")]];
    const [a, b] = [reading(), { ...reading(), text: "あとの画像の文字" }];
    // 保存を待つ間に、同じ差し替えを何度見ても変わらない
    expect(withSwappedReadings({ a }, first, second, removed)).toBeUndefined();
    expect(withSwappedReadings({ a }, first, second, removed)).toBeUndefined();
    expect(withSwappedReadings(undefined, second, [image("a", "https://old.example/d/1=s0")], removed)).toEqual({ a });
    expect(withSwappedReadings({ a: b }, second, first, removed)).toEqual({ a });
    expect(withSwappedReadings({ a }, first, second, removed)).toEqual({ a: b });
  });

  it("控えは、ブロックと画像ごと。文字の無いまま差し替えたら、前の控えも捨てる", () => {
    const removed = none();
    expect(swapReading(removed, "a", "media-server://1", "media-server://2", reading())).toBeUndefined();
    expect(swapReading(removed, "b", "media-server://2", "media-server://1", undefined)).toBeUndefined();
    expect(swapReading(removed, "a", "media-server://1", "media-server://2", undefined)).toBeUndefined();
    expect(swapReading(removed, "a", "media-server://2", "media-server://1", undefined)).toBeUndefined();
  });
});

describe("withoutOutdatedReadings（いまの画像の文字ではない分）", () => {
  const media = [
    { fileId: "early", url: "media-server://early", uploadedAt: "2026-01-01T00:00:00Z" },
    { fileId: "late", url: "media-server://late", uploadedAt: "2026-03-01T00:00:00Z" },
    { fileId: "undated", url: "media-server://undated", uploadedAt: "" },
  ] as any;
  const drop = (url: string, entry = reading()) => withoutOutdatedReadings({ a: entry }, [image("a", url)], media) === undefined;

  it("素材の id でも url でも、入った日時を引く", () => {
    expect(drop("media-server://late")).toBe(true);
    expect(drop("https://old.example/d/late=s0")).toBe(true);
    expect(drop("media-server://early")).toBe(false);
  });

  it("外部の画像に付いた分は落とす（素材の id を引ける url は、手元の画像）", () => {
    expect(drop("https://example.com/a.png")).toBe(true);
    expect(drop("https://old.example/d/early=s0")).toBe(false);
  });

  it("日時が分からないものは残す（素材が無い・日時が読めない・画像のブロックが無い）", () => {
    expect(drop("media-server://unknown")).toBe(false);
    expect(drop("media-server://undated")).toBe(false);
    expect(drop("media-server://late", reading("いつか"))).toBe(false);
    const readings = { gone: reading() };
    expect(withoutOutdatedReadings(readings, [], media)).toBe(readings);
  });

  it("形の崩れた値でも投げない", () => {
    expect(() => withoutOutdatedReadings({ a: null } as any, [image("a", "media-server://late")], media)).not.toThrow();
    expect(() => withoutOutdatedReadings("x" as any, null, media)).not.toThrow();
  });
});
