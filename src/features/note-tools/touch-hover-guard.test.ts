// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { installTouchHoverGuard, isTouchHover } from "./touch-hover-guard";

describe("isTouchHover", () => {
  it("タッチの直後の本物の知らせだけを止める", () => {
    expect(isTouchHover({ isTrusted: true, timeStamp: 1100 }, 1000)).toBe(true);
    expect(isTouchHover({ isTrusted: true, timeStamp: 2000 }, 1000)).toBe(false);
    expect(isTouchHover({ isTrusted: true, timeStamp: 1100 }, 0)).toBe(false);
    expect(isTouchHover({ isTrusted: false, timeStamp: 1100 }, 1000)).toBe(false);
  });
});

describe("installTouchHoverGuard", () => {
  it("タッチが無ければ、マウスの動きはそのまま届く（スクリプトが作った知らせも届く）", () => {
    const off = installTouchHoverGuard();
    const seen = vi.fn();
    document.body.addEventListener("mousemove", seen);
    document.body.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(seen).toHaveBeenCalledTimes(1);
    document.body.removeEventListener("mousemove", seen);
    off();
  });
});
