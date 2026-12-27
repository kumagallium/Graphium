import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { MediaIndexEntry } from "../features/asset-browser/media-index";
import { materialOcrText } from "./page-text";

let root = "";
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "page-text-")); mkdirSync(join(root, "appdata")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const book = (over = {}) => ({ fileId: "b1", booklet: { pages: 300 }, ocrText: "[p. 1]\n一", ocrTextBy: "m", ...over }) as unknown as MediaIndexEntry;

it("別ファイルにあるページも読む", () => {
  writeFileSync(join(root, "appdata", "page-text-b1.json"), JSON.stringify({ version: 1, pages: { 300: { text: "三百" } } }));
  expect(materialOcrText(book(), root)).toBe("[p. 1]\n一\n\n[p. 300]\n三百");
});
it("無い・壊れている・知らない版なら、索引の写しを使う", () => {
  expect(materialOcrText(book(), root)).toBe("[p. 1]\n一");
  for (const body of ["{", '{"version":2}']) {
    writeFileSync(join(root, "appdata", "page-text-b1.json"), body);
    expect(materialOcrText(book(), root)).toBe("[p. 1]\n一");
  }
});
it("vault の外を指す id では開かない・綴じていない素材は索引だけ", () => {
  expect(materialOcrText(book({ fileId: "../../x" }), root)).toBe("[p. 1]\n一");
  expect(materialOcrText(book({ booklet: undefined, ocrText: "写真" }), root)).toBe("写真");
});
