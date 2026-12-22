import { describe, expect, it } from "vitest";
import { argsWithVersion, isNewerRelease, parsePinnedPackage } from "./mcp-package-pin";

describe("parsePinnedPackage", () => {
  it("uvx 名前==版 を読む（パス付き・.exe も）", () => {
    expect(parsePinnedPackage("uvx", ["huitu-mcp==0.1.0"])).toEqual({ registry: "pypi", name: "huitu-mcp", version: "0.1.0", argIndex: 0 });
    expect(parsePinnedPackage("C:\\Users\\me\\uv\\uvx.exe", ["a==1.2", "--flag"])?.version).toBe("1.2");
    expect(parsePinnedPackage("/opt/uv/bin/uvx", ["a==1.2"])?.name).toBe("a");
  });

  it("npx [-y] 名前@版 を読む（@scope 付きも）", () => {
    expect(parsePinnedPackage("npx", ["-y", "@scope/pkg@1.0.0", "x"])).toEqual({ registry: "npm", name: "@scope/pkg", version: "1.0.0", argIndex: 1 });
    expect(parsePinnedPackage("npx", ["pkg@2.3.4"])?.argIndex).toBe(0);
  });

  it("固定していない・オプションが先・別のコマンドは読まない", () => {
    expect(parsePinnedPackage("uvx", ["huitu-mcp"])).toBeNull();
    expect(parsePinnedPackage("uvx", ["--from", "x", "a==1"])).toBeNull();
    expect(parsePinnedPackage("uvx", ["a>=1.0"])).toBeNull();
    expect(parsePinnedPackage("npx", ["-y", "@scope/pkg"])).toBeNull();
    expect(parsePinnedPackage("npx", ["-y", "pkg@latest"])).toBeNull();
    expect(parsePinnedPackage("node", ["a==1"])).toBeNull();
    expect(parsePinnedPackage("uvx", [])).toBeNull();
  });
});

describe("isNewerRelease", () => {
  it("数字の版だけを比べる", () => {
    expect(isNewerRelease("0.1.0", "0.2.1")).toBe(true);
    expect(isNewerRelease("0.9.0", "0.10.0")).toBe(true);
    expect(isNewerRelease("1.0", "1.0.0")).toBe(false);
    expect(isNewerRelease("1.2.0", "1.1.9")).toBe(false);
  });
  it("試験版・読めない版は勧めない", () => {
    expect(isNewerRelease("1.0.0", "2.0.0rc1")).toBe(false);
    expect(isNewerRelease("1.0.0", "2.0.0-beta.1")).toBe(false);
    expect(isNewerRelease("1.0.0b1", "1.0.0")).toBe(false);
  });
});

describe("argsWithVersion", () => {
  it("版だけを差し替え、ほかの引数は残す", () => {
    const pin = parsePinnedPackage("npx", ["-y", "@s/p@1.0.0", "--port", "3"])!;
    expect(argsWithVersion(["-y", "@s/p@1.0.0", "--port", "3"], pin, "1.1.0")).toEqual(["-y", "@s/p@1.1.0", "--port", "3"]);
    const py = parsePinnedPackage("uvx", ["huitu-mcp==0.1.0"])!;
    expect(argsWithVersion(["huitu-mcp==0.1.0"], py, "0.2.1")).toEqual(["huitu-mcp==0.2.1"]);
    expect(argsWithVersion(["huitu-mcp==0.1.0"], py, "; rm -rf")).toBeNull();
  });
});
