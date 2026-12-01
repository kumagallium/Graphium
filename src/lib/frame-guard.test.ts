// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isFramedDesktopApp } from "./frame-guard";

describe("frame-guard", () => {
  const self = {};
  it("デスクトップ版が枠の中にあるときだけ止める", () => {
    expect(isFramedDesktopApp({ top: {}, self }, true)).toBe(true);
    expect(isFramedDesktopApp({ top: self, self }, true)).toBe(false);
    expect(isFramedDesktopApp({ top: {}, self }, false)).toBe(false);
  });
  it("main.tsx の最初の import である", () => {
    const main = readFileSync(resolve(__dirname, "../main.tsx"), "utf8");
    expect(main.match(/^import .*$/m)?.[0]).toBe('import "./lib/frame-guard";');
  });
});
