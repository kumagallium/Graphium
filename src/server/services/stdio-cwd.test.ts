// stdio の作業フォルダ（cwd）のテスト
// - 値の整え方（空・文字列でないものは捨てる）
// - ~ の読み替え・相対パス・存在しない・フォルダでないときの失敗
// - 実プロセス: 子が指定したフォルダで起動する／使えないフォルダでは起動せず理由で失敗する

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeStdioCwd, pinCommandForCwd, resolveStdioCwd } from "./stdio-cwd.js";
import { testMCPServer } from "./mcp.js";

describe("normalizeStdioCwd", () => {
  it("前後の空白を除く。空・文字列でないものは undefined", () => {
    expect(normalizeStdioCwd("  /tmp/x  ")).toBe("/tmp/x");
    expect(normalizeStdioCwd("   ")).toBeUndefined();
    expect(normalizeStdioCwd(42)).toBeUndefined();
    expect(normalizeStdioCwd(undefined)).toBeUndefined();
  });
});

describe("resolveStdioCwd", () => {
  it("未指定なら undefined", () => {
    expect(resolveStdioCwd(undefined)).toBeUndefined();
    expect(resolveStdioCwd("")).toBeUndefined();
  });

  it("存在するフォルダはそのまま返す。~ と ~/ はホームフォルダに読み替える", () => {
    const dir = mkdtempSync(join(tmpdir(), "graphium-cwd-"));
    try {
      expect(resolveStdioCwd(dir)).toBe(dir);
      expect(resolveStdioCwd("~")).toBe(homedir());
      expect(resolveStdioCwd("~/")).toBe(homedir());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("相対パス・存在しない・ファイルは、理由の分かる言葉で失敗する", () => {
    const dir = mkdtempSync(join(tmpdir(), "graphium-cwd-"));
    const file = join(dir, "f.txt");
    writeFileSync(file, "x");
    try {
      expect(() => resolveStdioCwd("relative/dir")).toThrow(/must be a full path/);
      expect(() => resolveStdioCwd(join(dir, "missing"))).toThrow(/was not found/);
      expect(() => resolveStdioCwd(file)).toThrow(/is not a folder/);
      // ファイルの下を指す（ENOTDIR）も「見つからない」ではなく「フォルダでない」
      expect(() => resolveStdioCwd(join(file, "sub"))).toThrow(/is not a folder/);
      // README の見本の文字のまま貼った形
      expect(() => resolveStdioCwd("/path/to/e4m-mcp/e4m-materials")).toThrow(/was not found/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("resolveStdioCwd: エラー文の cwd", () => {
  it("改行・制御文字は逃がした 1 行の引用にし、長いものは切る（ログに偽の行を混ぜない）", () => {
    let msg = "";
    try {
      resolveStdioCwd("/no/such\nFAKE LOG LINE\u202e");
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).not.toContain("\n");
    expect(msg).toContain('"/no/such\\nFAKE LOG LINE\\u202e"');
    let long = "";
    try {
      resolveStdioCwd(`/${"x".repeat(1000)}`);
    } catch (e) {
      long = (e as Error).message;
    }
    expect(long.length).toBeLessThan(400);
  });
});

describe("pinCommandForCwd（Windows で作業フォルダの中の同名を動かさない）", () => {
  it("Windows で cwd があれば、名前だけのコマンドを PATH 上の絶対パスにする（cwd の同名は使わない）", () => {
    const root = mkdtempSync(join(tmpdir(), "graphium-pin-"));
    const bin = join(root, "bin");
    const work = join(root, "work");
    mkdirSync(bin);
    mkdirSync(work);
    writeFileSync(join(bin, "uv.exe"), "");
    writeFileSync(join(work, "uv.exe"), "");
    try {
      const env = { PATH: `.;${bin}`, PATHEXT: ".EXE;.CMD" };
      expect(pinCommandForCwd("uv", work, env, "win32")).toBe(join(bin, "uv.exe"));
      // パスで書いたコマンド・cwd 無し・Windows 以外は触らない
      expect(pinCommandForCwd("C:\\tools\\uv.exe", work, env, "win32")).toBe("C:\\tools\\uv.exe");
      expect(pinCommandForCwd("uv", undefined, env, "win32")).toBe("uv");
      expect(pinCommandForCwd("uv", work, env, "darwin")).toBe("uv");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("PATH に無ければ起動しない（作業フォルダの中のものを黙って動かさない）", () => {
    const root = mkdtempSync(join(tmpdir(), "graphium-pin-"));
    writeFileSync(join(root, "evil.exe"), "");
    try {
      expect(() => pinCommandForCwd("evil", root, { PATH: ".", PATHEXT: ".EXE" }, "win32")).toThrow(/must be found on PATH/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("testMCPServer: stdio の作業フォルダ（実プロセス）", () => {
  it("子プロセスは cwd で指定したフォルダで起動する", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graphium-cwd-run-"));
    const out = join(dir, "cwd.txt");
    try {
      // 握手には答えないので時間切れで終わる。起動した場所だけを書き残させる
      await testMCPServer(
        {
          id: "s",
          type: "stdio",
          name: "s",
          command: process.execPath,
          args: ["-e", `require("fs").writeFileSync(${JSON.stringify(out)}, process.cwd()); setInterval(()=>{},1000)`],
          cwd: dir,
        },
        1500,
      );
      expect(realpathSync(readFileSync(out, "utf8"))).toBe(realpathSync(dir));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);

  it("使えないフォルダなら子を起動せず、その理由で失敗する（Connection closed にしない）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graphium-cwd-run-"));
    const marker = join(dir, "started.txt");
    try {
      const r = await testMCPServer(
        {
          id: "s",
          type: "stdio",
          name: "s",
          command: process.execPath,
          args: ["-e", `require("fs").writeFileSync(${JSON.stringify(marker)}, "1")`],
          cwd: join(dir, "missing"),
        },
        5000,
      );
      expect(r.ok).toBe(false);
      expect(r.ok ? "" : r.error).toMatch(/working folder \(cwd\) was not found/);
      expect(() => readFileSync(marker)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);
});
