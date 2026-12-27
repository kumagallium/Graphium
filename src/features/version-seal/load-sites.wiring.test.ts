// 版を画面に出す・版から作る経路が、固定時の文書を優先する読み方を使っていることを固定する
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SITES = [
  "../index-table/side-peek.tsx",
  "../viewer-window/load-viewer-doc.ts",
  "../../hooks/use-file-manager.ts",
];

describe("版の読み込み口", () => {
  it.each(SITES)("%s は loadSnapshotPreferringSeal を使う", (path) => {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    expect(source).toContain("loadSnapshotPreferringSeal(");
    expect(source).not.toMatch(/\bloadSnapshot\(/);
  });
});
