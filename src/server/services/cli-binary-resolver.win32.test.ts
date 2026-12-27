// Windows での CLI 自動検出: シェル経由の検索と Unix の決め打ちの場所を使わないことを固定する
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";

const spawned: string[] = [];
vi.mock("node:child_process", () => {
  const record = (bin: string) => {
    spawned.push(bin);
  };
  return {
    execFileSync: vi.fn((bin: string) => {
      record(bin);
      return "";
    }),
    execFile: vi.fn((bin: string, _args: string[], _opts: unknown, cb: (e: null, r: object) => void) => {
      record(bin);
      cb(null, { stdout: "", stderr: "" });
    }),
  };
});

const { detectCliBinaryAsync, isFullyQualifiedDir, resetCopilotCliCache, resolveCopilotBinary, resolveGhBinaryPath } =
  await import("./cli-binary-resolver.js");

let work: string;
const savedEnv = { ...process.env };
const savedPlatform = process.platform;

function file(path: string): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "");
  chmodSync(path, 0o755);
  return path;
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "resolver-win-"));
  spawned.length = 0;
  Object.defineProperty(process, "platform", { value: "win32" });
  for (const key of Object.keys(process.env)) {
    if (["PATH", "APPDATA", "SHELL", "GRAPHIUM_COPILOT_CLI_PATH"].includes(key.toUpperCase())) delete process.env[key];
  }
  resetCopilotCliCache();
});

afterEach(() => {
  Object.defineProperty(process, "platform", { value: savedPlatform });
  process.env = { ...savedEnv };
  rmSync(work, { recursive: true, force: true });
  resetCopilotCliCache();
});

describe("Windows の自動検出", () => {
  it("シェルも which も起動せず、Unix の候補も nvm も見ない", async () => {
    const candidate = file(join(work, "unix-candidate", "copilot"));
    process.env.PATH = join(work, "empty");
    expect(await detectCliBinaryAsync("copilot", [candidate])).toBeUndefined();
    expect(resolveGhBinaryPath()).toBeUndefined();
    expect(spawned).toEqual([]);
  });

  it("PATH の絶対パスの項目と %APPDATA%\\npm から探す", async () => {
    const onPath = file(join(work, "bin", "gh.exe"));
    process.env.Path = `relative;;${join(work, "bin")}`;
    expect(await detectCliBinaryAsync("gh", [])).toBe(onPath);

    const npm = file(join(work, "appdata", "npm", "copilot.cmd"));
    process.env.APPDATA = join(work, "appdata");
    expect(resolveCopilotBinary()).toEqual({ path: npm, source: "detected" });
    expect(spawned).not.toContain("/bin/zsh");
    expect(spawned).not.toContain("which");
  });

  it("相対・空・ドライブ指定の無い項目は使わない", () => {
    for (const bad of ["", ".", "bin", "C:bin", "\\bin", "/usr/local/bin"]) {
      expect(isFullyQualifiedDir(bad, win32), bad).toBe(false);
    }
    for (const good of ["C:\\tools", "d:/tools", "\\\\server\\share"]) {
      expect(isFullyQualifiedDir(good, win32), good).toBe(true);
    }
  });
});
