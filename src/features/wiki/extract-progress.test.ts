import { describe, expect, it } from "vitest";
import { createExtractProgressStore, extractProgressFingerprint, extractProgressKey, parseExtractProgress, type ExtractProgress } from "./extract-progress";
import { isValidAppDataKey } from "../../lib/storage/app-data-key";

const progress = (over: Partial<ExtractProgress> = {}): ExtractProgress => ({
  fingerprint: "f", text: "本文", windows: 2, done: [0], migrated: [],
  topics: [{ id: "t", lines: ["行。"], saved: 1, base: "b" }], pending: [], ...over,
});

function make() {
  const files = new Map<string, unknown>();
  const broken = new Set<string>();
  const store = createExtractProgressStore({
    readAppData: async (k) => files.get(k) ?? null,
    readAppDataStrict: async (k) => { if (broken.has(k)) throw new Error("busy"); return files.get(k) ?? null; },
    writeAppData: async (k, v) => void files.set(k, JSON.parse(JSON.stringify(v))),
    listAppDataKeys: async (prefix) => [...files.keys()].filter((k) => k.startsWith(prefix)),
    deleteAppData: async (k) => void files.delete(k),
  })!;
  return { store, files, broken };
}

describe("extract-progress", () => {
  it("資料ごとのファイルに書いて読める。null で消える", async () => {
    const { store, files } = make();
    const url = `url:https://example.com/${"長い".repeat(200)}?a=1`;
    await store.save("a", null);
    await store.save("a", progress());
    await store.save(url, progress({ done: [2] }));
    expect([...files.keys()].every(isValidAppDataKey)).toBe(true);
    expect(await store.load("a")).toEqual(progress());
    expect(await store.unfinishedIds()).toEqual(new Set(["a", url]));
    await store.save("a", null);
    expect(await store.load("a")).toBeNull();
    expect(await store.unfinishedIds()).toEqual(new Set([url]));
  });

  it("1 つが読めなくても、ほかの資料の控えは残る。読めないことは例外で分かる", async () => {
    const { store, broken } = make();
    await store.save("a", progress());
    await store.save("b", progress());
    broken.add(extractProgressKey("a"));
    await expect(store.load("a")).rejects.toThrow();
    expect(await store.unfinishedIds()).toEqual(new Set(["b"]));
    await store.save("c", progress());
    broken.clear();
    expect(await store.unfinishedIds()).toEqual(new Set(["a", "b", "c"]));
  });

  it("一覧・削除ができない保管庫では控えない", () => {
    expect(createExtractProgressStore({ readAppData: async () => null, writeAppData: async () => {} })).toBeUndefined();
  });

  it("別の資料の控え・形の違う控えは使わない", async () => {
    const { store, files } = make();
    files.set(extractProgressKey("a"), { version: 1, sourceId: "other", progress: progress() });
    expect(await store.load("a")).toBeNull();
    const t = progress().topics[0];
    for (const bad of [
      { topics: [{ ...t, lines: ["行\n## 偽の見出し"] }] },
      { topics: [{ ...t, saved: 2 }] },
      { pending: [{ title: "x", lines: ["a\rb"] }] },
      { done: ["0"] },
      { text: 1 },
    ]) expect(parseExtractProgress({ version: 1, sourceId: "a", progress: { ...progress(), ...bad } })).toBeNull();
    for (const raw of [null, "x", [], { version: 2, sourceId: "a", progress: progress() }, { version: 1, sourceId: "a" }]) expect(parseExtractProgress(raw)).toBeNull();
  });

  it("指紋は前後の空白を見ない", () => {
    expect(extractProgressFingerprint(" 本文\n")).toBe(extractProgressFingerprint("本文"));
    expect(extractProgressFingerprint("本文")).not.toBe(extractProgressFingerprint("本分"));
  });
});
