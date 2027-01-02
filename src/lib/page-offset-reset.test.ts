import { describe, expect, it } from "vitest";
import { shouldResetOffset, type PageOffset } from "./page-offset-reset";

// iPad Pro 11・横向きの実測（キーボードを閉じて小さな帯が残ったとき）
const strip: PageOffset = { offset: 26, layoutHeight: 872, visibleHeight: 800, contentHeight: 872, zoomed: false, caretBottom: 330 };

describe("画面のずれを戻してよいか", () => {
  it("キーボードを閉じたあとに残ったずれは戻す", () => {
    expect(shouldResetOffset(strip)).toBe(true);
    expect(shouldResetOffset({ ...strip, visibleHeight: 872, caretBottom: null })).toBe(true);
  });
  it("キーボードが出ている間・拡大中・ずれが無いときは触らない", () => {
    expect(shouldResetOffset({ ...strip, visibleHeight: 400 })).toBe(false);
    expect(shouldResetOffset({ ...strip, zoomed: true })).toBe(false);
    expect(shouldResetOffset({ ...strip, offset: 0 })).toBe(false);
  });
  it("ページそのものがスクロールする画面では触らない", () => {
    expect(shouldResetOffset({ ...strip, contentHeight: 3000 })).toBe(false);
  });
  it("戻すと書いている行が帯の裏に入るなら触らない", () => {
    expect(shouldResetOffset({ ...strip, caretBottom: 790 })).toBe(false);
  });
});
