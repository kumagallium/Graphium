// latest.json の security 配列を作るスクリプト（.github/scripts/updater-security.mjs）のテスト
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error 型宣言の無い素の .mjs
import { buildSecurityField } from "../../.github/scripts/updater-security.mjs";

const build = (obj: unknown, v: string): unknown[] =>
  buildSecurityField(typeof obj === "string" ? obj : JSON.stringify(obj), v);

describe("buildSecurityField", () => {
  it("正常: fixedIn と platforms だけを出す", () => {
    const r = build(
      { entries: [{ fixedIn: "0.1.0" }, { fixedIn: "0.2.0", platforms: ["windows-x86_64"] }] },
      "0.5.0",
    );
    expect(r).toEqual([{ fixedIn: "0.1.0" }, { fixedIn: "0.2.0", platforms: ["windows-x86_64"] }]);
  });

  it("note は出力に含まれない", () => {
    const r = build({ entries: [{ fixedIn: "0.1.0", note: "secret-note" }] }, "0.5.0");
    expect(JSON.stringify(r)).not.toContain("note");
  });

  it("リリースの版より新しい fixedIn は落ちる（同じ版は残る）", () => {
    const r = build({ entries: [{ fixedIn: "0.5.0" }, { fixedIn: "0.5.1" }] }, "0.5.0");
    expect(r).toEqual([{ fixedIn: "0.5.0" }]);
  });

  it("壊れた JSON は []", () => {
    expect(build("{not json", "1.0.0")).toEqual([]);
  });

  it("entries が無い・配列でないときは []", () => {
    expect(build({}, "1.0.0")).toEqual([]);
    expect(build({ entries: "x" }, "1.0.0")).toEqual([]);
  });

  it("未知のプラットフォームは落とし、残らなければ項目ごと捨てる", () => {
    const r = build(
      {
        entries: [
          { fixedIn: "0.1.0", platforms: ["linux-x86_64", "darwin-aarch64"] },
          { fixedIn: "0.1.1", platforms: ["linux-x86_64"] },
          { fixedIn: "0.1.2", platforms: "windows-x86_64" },
        ],
      },
      "1.0.0",
    );
    expect(r).toEqual([{ fixedIn: "0.1.0", platforms: ["darwin-aarch64"] }]);
  });

  it("不正な fixedIn・リリースの版は落ちる", () => {
    expect(build({ entries: [{ fixedIn: "1.2" }, { fixedIn: "1.2.3; rm" }, { fixedIn: 1 }] }, "9.9.9")).toEqual([]);
    expect(build({ entries: [{ fixedIn: "0.1.0" }] }, "bad")).toEqual([]);
  });
});

describe("実物の src-tauri/updater-security.json", () => {
  const text = readFileSync(resolve(__dirname, "../../src-tauri/updater-security.json"), "utf8");
  const entries = JSON.parse(text).entries as { fixedIn: string; platforms?: string[] }[];

  it("全項目が検査を通る", () => {
    expect(buildSecurityField(text, "999.0.0")).toHaveLength(entries.length);
  });

  it("fixedIn と platforms の組が重複しない", () => {
    const keys = entries.map((e) => `${e.fixedIn}|${[...(e.platforms ?? [])].sort().join(",")}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
