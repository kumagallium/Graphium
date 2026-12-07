// npx / uvx の探し方と、stdio 起動時の PATH の補いのテスト。
// 実環境に依存しないよう、一時フォルダを home に見立てて偽の実行ファイルを置く。

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { augmentPath, buildStdioEnv, commonBinDirs, findRuntimes } from "./mcp-runtimes.js";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "graphium-runtimes-"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function putExe(dir: string, name: string) {
  mkdirSync(dir, { recursive: true });
  const p = join(dir, name);
  writeFileSync(p, "#!/bin/sh\n");
  chmodSync(p, 0o755);
  return p;
}

const opts = (extra: Record<string, string | undefined> = {}) => ({
  home: undefined as string | undefined,
  platform: "linux" as NodeJS.Platform,
  systemDirs: [] as string[],
  env: { PATH: "" , ...extra } as NodeJS.ProcessEnv,
});

describe("findRuntimes", () => {
  it("PATH に無くても ~/.local/bin の uvx を見つける", () => {
    const uvx = putExe(join(home, ".local", "bin"), "uvx");
    const r = findRuntimes({ ...opts(), home });
    expect(r.uvx).toBe(uvx);
    expect(r.npx).toBeNull();
  });

  it("PATH にあればそれを返す", () => {
    const npx = putExe(join(home, "somewhere"), "npx");
    const r = findRuntimes({ ...opts({ PATH: join(home, "somewhere") }), home });
    expect(r.npx).toBe(npx);
  });

  it("nvm の現在の版（NVM_BIN）の npx を見つける", () => {
    const bin = join(home, ".nvm", "versions", "node", "v22.14.0", "bin");
    const npx = putExe(bin, "npx");
    expect(findRuntimes({ ...opts({ NVM_BIN: bin }), home }).npx).toBe(npx);
  });

  it("nvm の alias/default が指す版の npx を見つける", () => {
    const bin = join(home, ".nvm", "versions", "node", "v22.14.0", "bin");
    const npx = putExe(bin, "npx");
    mkdirSync(join(home, ".nvm", "alias"), { recursive: true });
    writeFileSync(join(home, ".nvm", "alias", "default"), "22\n");
    expect(findRuntimes({ ...opts(), home }).npx).toBe(npx);
  });

  it("実行権限の無いファイルは見つけない", () => {
    const dir = join(home, ".local", "bin");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "uvx"), "x");
    chmodSync(join(dir, "uvx"), 0o644);
    expect(findRuntimes({ ...opts(), home }).uvx).toBeNull();
  });

  it("Windows は npx.cmd・uvx.exe を %USERPROFILE%\\.local\\bin と %APPDATA%\\npm から探す", () => {
    const uvx = putExe(join(home, ".local", "bin"), "uvx.exe");
    const npx = putExe(join(home, "AppData", "npm"), "npx.cmd");
    const r = findRuntimes({
      home,
      platform: "win32",
      env: { USERPROFILE: home, APPDATA: join(home, "AppData"), PATH: "" } as NodeJS.ProcessEnv,
    });
    expect(r).toEqual({ npx, uvx });
  });
});

describe("commonBinDirs", () => {
  it("存在するものだけを返す", () => {
    mkdirSync(join(home, ".cargo", "bin"), { recursive: true });
    const dirs = commonBinDirs({ ...opts(), home });
    expect(dirs).toContain(join(home, ".cargo", "bin"));
    expect(dirs).not.toContain(join(home, ".volta", "bin"));
  });
});

describe("augmentPath / buildStdioEnv", () => {
  it("もとの PATH の後ろに足し、重複は足さない", () => {
    const local = join(home, ".local", "bin");
    putExe(local, "uvx");
    const out = augmentPath(`/usr/bin:${local}`, { ...opts(), home }).split(":");
    expect(out.slice(0, 2)).toEqual(["/usr/bin", local]);
    expect(out.filter((d) => d === local)).toHaveLength(1);
  });

  it("見つけた npx の dir を足す（中で node を探せるように）", () => {
    const dir = join(home, "custom");
    putExe(dir, "npx");
    const out = augmentPath("/usr/bin", { ...opts({ PATH: dir }), home }).split(":");
    expect(out).toContain(dir);
  });

  it("利用者が env で PATH を指定していればそのまま使う", () => {
    putExe(join(home, ".local", "bin"), "uvx");
    const env = buildStdioEnv({ PATH: "/usr/bin" }, { PATH: "/mine" }, { ...opts(), home });
    expect(env.PATH).toBe("/mine");
  });

  it("PATH 指定が無ければ補った PATH、ほかの env はそのまま", () => {
    const local = join(home, ".local", "bin");
    putExe(local, "uvx");
    const env = buildStdioEnv({ PATH: "/usr/bin", HOME: "/h" }, { KEY: "v" }, { ...opts(), home });
    expect(env.PATH).toBe(`/usr/bin:${local}`);
    expect(env.KEY).toBe("v");
    expect(env.HOME).toBe("/h");
  });
});

describe("findRuntimes: Graphium 専用の uv", () => {
  function putManaged(root: string, version: string) {
    return putExe(join(root, version), "uvx");
  }

  it("PATH やよくある置き場所に uvx が無いときだけ、専用のものを返す", () => {
    const managedUvRoot = join(home, "managed");
    const managed = putManaged(managedUvRoot, "0.13.13");
    expect(findRuntimes({ ...opts(), home, managedUvRoot }).uvx).toBe(managed);
  });

  it("利用者が自分で入れた uv が常に優先", () => {
    const managedUvRoot = join(home, "managed");
    putManaged(managedUvRoot, "0.13.13");
    const own = putExe(join(home, ".local", "bin"), "uvx");
    expect(findRuntimes({ ...opts(), home, managedUvRoot }).uvx).toBe(own);
  });

  it("いまの固定版が無ければ入っている別の版を返す", () => {
    const managedUvRoot = join(home, "managed");
    const old = putManaged(managedUvRoot, "0.12.0");
    expect(findRuntimes({ ...opts(), home, managedUvRoot }).uvx).toBe(old);
  });

  it("augmentPath に専用の dir が入る", () => {
    const managedUvRoot = join(home, "managed");
    putManaged(managedUvRoot, "0.13.13");
    const out = augmentPath("/usr/bin", { ...opts(), home, managedUvRoot });
    expect(out.split(":")).toContain(join(managedUvRoot, "0.13.13"));
  });

  it("home を差し替えただけなら専用の置き場所は見に行かない（実環境に依存しない）", () => {
    expect(findRuntimes({ ...opts(), home }).uvx).toBeNull();
  });
});
