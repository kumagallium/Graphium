// 土台の口: Node.js の実装とメモリの実装が同じ約束を守ること、
// モデルの設定（config/models）が Node.js 無しの実装の上でも同じように動くこと。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryHost } from "./memory.js";
import { host as nodeHost } from "./node.js";
import type { Host } from "./types.js";

let dir: string;
let previousRoot: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "graphium-host-test-"));
  previousRoot = nodeHost.privateFiles.getRoot();
});
afterEach(() => {
  nodeHost.privateFiles.setRoot(previousRoot);
  rmSync(dir, { recursive: true, force: true });
  vi.resetModules();
  vi.doUnmock("./index.js");
});

/** どちらの実装でも成り立つ約束 */
function contract(name: string, make: () => Host) {
  describe(`${name}: 置き場の約束`, () => {
    it("無いものは null・書いたものは読める・上書きできる", () => {
      const h = make();
      expect(h.privateFiles.readText("a.json")).toBeNull();
      h.privateFiles.writeText("a.json", "1");
      expect(h.privateFiles.readText("a.json")).toBe("1");
      h.privateFiles.writeText("a.json", "2");
      expect(h.privateFiles.readText("a.json")).toBe("2");
      expect(h.privateFiles.readText("b.json")).toBeNull();
    });
    it("置き場を替えると別の中身になり、戻すと元の中身が見える", () => {
      const h = make();
      const first = h.privateFiles.getRoot();
      h.privateFiles.writeText("a.json", "first");
      h.privateFiles.setRoot(`${first}-other`);
      expect(h.privateFiles.readText("a.json")).toBeNull();
      h.privateFiles.writeText("a.json", "other");
      h.privateFiles.setRoot(first);
      expect(h.privateFiles.readText("a.json")).toBe("first");
    });
    it("表記は置き場と名前を含む", () => {
      const h = make();
      expect(h.privateFiles.describe("a.json")).toContain("a.json");
      expect(h.privateFiles.describe("a.json")).toContain(h.privateFiles.getRoot());
    });
  });
}

contract("node", () => {
  nodeHost.privateFiles.setRoot(join(dir, "nested", "data"));
  return nodeHost;
});
contract("memory", () => createMemoryHost());

describe("node: ファイルの扱い", () => {
  it("置き場が無ければ作り、本人だけが読める権限で書く。既存のファイルも締め直す", () => {
    const root = join(dir, "fresh");
    nodeHost.privateFiles.setRoot(root);
    expect(existsSync(root)).toBe(false);
    nodeHost.privateFiles.writeText("models.json", "[]");
    expect(readFileSync(join(root, "models.json"), "utf-8")).toBe("[]");
    if (process.platform !== "win32") {
      expect(statSync(root).mode & 0o777).toBe(0o700);
      expect(statSync(join(root, "models.json")).mode & 0o777).toBe(0o600);
      writeFileSync(join(root, "loose.json"), "x", { mode: 0o644 });
      nodeHost.privateFiles.writeText("loose.json", "y");
      expect(statSync(join(root, "loose.json")).mode & 0o777).toBe(0o600);
    }
  });
  it("あるのに読めないときは投げる（無いときだけ null）", () => {
    nodeHost.privateFiles.setRoot(dir);
    // ディレクトリをファイルとして読む = ENOENT 以外の失敗
    expect(() => nodeHost.privateFiles.readText(".")).toThrow();
  });
  it("秘密の置き場は、環境変数で有効にした macOS だけ", () => {
    const before = process.env.GRAPHIUM_USE_KEYCHAIN;
    try {
      delete process.env.GRAPHIUM_USE_KEYCHAIN;
      expect(nodeHost.secrets.isEnabled()).toBe(false);
      process.env.GRAPHIUM_USE_KEYCHAIN = "1";
      expect(nodeHost.secrets.isEnabled()).toBe(process.platform === "darwin");
    } finally {
      if (before === undefined) delete process.env.GRAPHIUM_USE_KEYCHAIN;
      else process.env.GRAPHIUM_USE_KEYCHAIN = before;
    }
  });
});

describe("memory: 秘密の置き場", () => {
  it("既定は無効。有効にすると読み書き・削除ができ、実体ごとに分かれる", () => {
    expect(createMemoryHost().secrets.isEnabled()).toBe(false);
    const a = createMemoryHost({ secretsEnabled: true });
    const b = createMemoryHost({ secretsEnabled: true });
    expect(a.secrets.isEnabled()).toBe(true);
    expect(a.secrets.get("m1")).toBeNull();
    a.secrets.set("m1", "k");
    expect(a.secrets.get("m1")).toBe("k");
    expect(b.secrets.get("m1")).toBeNull();
    a.secrets.delete("m1");
    a.secrets.delete("m1");
    expect(a.secrets.get("m1")).toBeNull();
  });
});

describe("config/models を Node.js 無しの土台で動かす", () => {
  async function loadModels(h: Host) {
    vi.resetModules();
    vi.doMock("./index.js", () => ({ host: h }));
    return import("../config/models.js");
  }
  const input = { name: "M", provider: "openai", modelId: "gpt", apiKey: "sk-1", apiBase: null };

  it("秘密の置き場が無効: 鍵は設定ファイルの側に入る。足す・直す・消す", async () => {
    const h = createMemoryHost();
    const models = await loadModels(h);
    expect(models.listModels()).toEqual([]);
    const added = models.addModel(input);
    expect(JSON.parse(h.privateFiles.readText("models.json")!)[0].apiKey).toBe("sk-1");
    expect(models.getModel(added.id)?.apiKey).toBe("sk-1");
    // 空の鍵は「変えない」
    expect(models.updateModel(added.id, { name: "N", apiKey: "" })?.apiKey).toBe("sk-1");
    expect(models.getDefaultModel()?.name).toBe("N");
    expect(models.removeModel(added.id)).toBe(true);
    expect(models.removeModel(added.id)).toBe(false);
    expect(models.listModels()).toEqual([]);
  });

  it("秘密の置き場が有効: 鍵は設定ファイルに書かず、秘密の置き場に入る。消すと秘密も消える", async () => {
    const h = createMemoryHost({ secretsEnabled: true });
    const models = await loadModels(h);
    const added = models.addModel(input);
    expect(h.privateFiles.readText("models.json")).not.toContain("sk-1");
    expect(h.secrets.get(added.id)).toBe("sk-1");
    expect(models.getModel(added.id)?.apiKey).toBe("sk-1");
    expect(models.updateModel(added.id, { apiKey: "sk-2" })?.apiKey).toBe("sk-2");
    expect(h.secrets.get(added.id)).toBe("sk-2");
    models.removeModel(added.id);
    expect(h.secrets.get(added.id)).toBeNull();
  });

  it("秘密の置き場が有効: 設定ファイルに残っていた平文の鍵を 1 度だけ移し、ファイルから消す", async () => {
    const h = createMemoryHost({ secretsEnabled: true });
    h.privateFiles.writeText("models.json", JSON.stringify([{ id: "old", ...input, createdAt: "2026-01-01T00:00:00.000Z" }]));
    const models = await loadModels(h);
    expect(models.listModels()[0].apiKey).toBe("sk-1");
    expect(h.secrets.get("old")).toBe("sk-1");
    expect(h.privateFiles.readText("models.json")).not.toContain("sk-1");
  });

  it("壊れた設定ファイルは、理由を残して空として扱う（無いときは黙って空）", async () => {
    const h = createMemoryHost();
    const models = await loadModels(h);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(models.listModels()).toEqual([]);
      expect(warn).not.toHaveBeenCalled();
      h.privateFiles.writeText("models.json", "{broken");
      expect(models.listModels()).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain("memory:/models.json");
    } finally {
      warn.mockRestore();
    }
  });

  it("置き場を替えると、getDataDir がそれを返す", async () => {
    const h = createMemoryHost();
    const models = await loadModels(h);
    models.setDataDir("/somewhere");
    expect(models.getDataDir()).toBe("/somewhere");
  });
});
