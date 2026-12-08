// 書き出しの選択の読み書き（output = 保存の形）

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tauri = false;
vi.mock("../../lib/platform", () => ({ isTauri: () => tauri }));

import { DEFAULT_EXPORT_OPTIONS, loadExportOptions, saveExportOptions } from "./options";

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  tauri = false;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("export options: output", () => {
  it("既定は zip", () => {
    expect(DEFAULT_EXPORT_OPTIONS.output).toBe("zip");
    expect(loadExportOptions().output).toBe("zip");
  });

  it("古い保存値（output が無い）は zip", () => {
    tauri = true;
    store.set("graphium-export-bundle-options", JSON.stringify({ markdown: false, prov: true, knowledge: true, materials: true }));
    expect(loadExportOptions()).toMatchObject({ markdown: false, materials: true, output: "zip" });
  });

  it("デスクトップ版では folder を覚える", () => {
    tauri = true;
    saveExportOptions({ ...DEFAULT_EXPORT_OPTIONS, output: "folder" });
    expect(loadExportOptions().output).toBe("folder");
  });

  it("デスクトップ版でない環境では、保存値が folder でも zip", () => {
    tauri = true;
    saveExportOptions({ ...DEFAULT_EXPORT_OPTIONS, output: "folder" });
    tauri = false;
    expect(loadExportOptions().output).toBe("zip");
  });
});
