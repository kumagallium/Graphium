import { describe, expect, it } from "vitest";
import { isCaptureOnlyHome } from "./capture-only-home";

describe("isCaptureOnlyHome", () => {
  it("スマホの Web 版でノートを開いていなければ、記録だけの画面にする", () => {
    expect(isCaptureOnlyHome({ isDesktop: false, hasActiveFile: false, inProcessCore: false })).toBe(true);
  });

  it("スマホの Web 版でも、ノートを開いていれば普通の画面", () => {
    expect(isCaptureOnlyHome({ isDesktop: false, hasActiveFile: true, inProcessCore: false })).toBe(false);
  });

  it("幅が広ければ、記録だけの画面にしない", () => {
    expect(isCaptureOnlyHome({ isDesktop: true, hasActiveFile: false, inProcessCore: false })).toBe(false);
    expect(isCaptureOnlyHome({ isDesktop: true, hasActiveFile: false, inProcessCore: true })).toBe(false);
  });

  it("iPad・iPhone のアプリは、幅が狭くても記録だけの画面にしない", () => {
    expect(isCaptureOnlyHome({ isDesktop: false, hasActiveFile: false, inProcessCore: true })).toBe(false);
    expect(isCaptureOnlyHome({ isDesktop: false, hasActiveFile: true, inProcessCore: true })).toBe(false);
  });
});
