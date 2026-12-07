// Graphium 専用 uv の置き場所計算と、起動直前の読み替えのテスト。

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findManagedUvx, isManagedUvPath, remapManagedUvCommand } from "./uv-location.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "graphium-uvloc-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(version: string, names = ["uv", "uvx"]) {
  const dir = join(root, version);
  mkdirSync(dir, { recursive: true });
  for (const n of names) {
    writeFileSync(join(dir, n), "#!/bin/sh\n");
    chmodSync(join(dir, n), 0o755);
  }
  return dir;
}
const o = (extra: Record<string, unknown> = {}) => ({ root, platform: "linux" as NodeJS.Platform, version: "0.13.13", ...extra });

describe("findManagedUvx", () => {
  it("いまの固定版を優先する", () => {
    put("0.12.0");
    const dir = put("0.13.13");
    expect(findManagedUvx(o())).toBe(join(dir, "uvx"));
  });
  it("固定版が無ければ入っている別の版（新しい順）", () => {
    put("0.9.1");
    const dir = put("0.12.0");
    expect(findManagedUvx(o())).toBe(join(dir, "uvx"));
  });
  it("何も無ければ null", () => {
    expect(findManagedUvx(o())).toBeNull();
    expect(findManagedUvx(o({ root: join(root, "nothing") }))).toBeNull();
  });
});

describe("isManagedUvPath", () => {
  it("ルート配下だけ true", () => {
    expect(isManagedUvPath(join(root, "0.12.0", "uvx"), root)).toBe(true);
    expect(isManagedUvPath(join(root, "..", "elsewhere", "uvx"), root)).toBe(false);
    expect(isManagedUvPath(root + "-x/uvx", root)).toBe(false);
  });
});

describe("remapManagedUvCommand（起動直前の読み替え）", () => {
  it("古い版の uvx は、いま入っている版の uvx へ", () => {
    const dir = put("0.13.13");
    expect(remapManagedUvCommand(join(root, "0.12.0", "uvx"), o())).toBe(join(dir, "uvx"));
  });
  it("実行ファイル名（uv / uvx）を保つ", () => {
    const dir = put("0.13.13");
    expect(remapManagedUvCommand(join(root, "0.12.0", "uv"), o())).toBe(join(dir, "uv"));
  });
  it("読み替え先が無ければ元のまま", () => {
    const cmd = join(root, "0.12.0", "uvx");
    expect(remapManagedUvCommand(cmd, o())).toBe(cmd);
  });
  it("専用の置き場所の外の command には触れない", () => {
    put("0.13.13");
    expect(remapManagedUvCommand("uvx", o())).toBe("uvx");
    expect(remapManagedUvCommand("/usr/local/bin/uvx", o())).toBe("/usr/local/bin/uvx");
    expect(remapManagedUvCommand("/usr/bin/npx", o())).toBe("/usr/bin/npx");
  });
  it("専用の置き場所でも uv / uvx 以外の名前には触れない", () => {
    put("0.13.13");
    const cmd = join(root, "0.12.0", "other");
    expect(remapManagedUvCommand(cmd, o())).toBe(cmd);
  });
});
