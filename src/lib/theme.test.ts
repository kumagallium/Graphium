// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTheme, isDarkTheme } from "./theme";

afterEach(() => {
  applyTheme("");
  vi.unstubAllGlobals();
});

function stubOs(initial: boolean) {
  let fn: (() => void) | null = null;
  const mq = {
    matches: initial,
    addEventListener: (_: string, f: () => void) => { fn = f; },
    removeEventListener: () => { fn = null; },
  };
  vi.stubGlobal("matchMedia", () => mq);
  return { change(v: boolean) { mq.matches = v; fn?.(); }, following: () => fn !== null };
}

describe("applyTheme", () => {
  it("既定は、OS が暗くても明るいまま", () => {
    stubOs(true);
    applyTheme("");
    expect(isDarkTheme()).toBe(false);
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it("dark は data-theme と .dark の両方を付け、戻すと両方外す", () => {
    applyTheme("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(isDarkTheme()).toBe(true);
    applyTheme("");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(isDarkTheme()).toBe(false);
  });

  it("system は OS の切り替えに追従し、ほかを選ぶと追従をやめる", () => {
    const os = stubOs(false);
    applyTheme("system");
    expect(isDarkTheme()).toBe(false);
    os.change(true);
    expect(isDarkTheme()).toBe(true);
    applyTheme("");
    expect(os.following()).toBe(false);
    expect(isDarkTheme()).toBe(false);
  });
});
