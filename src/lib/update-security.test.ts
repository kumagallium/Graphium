import { describe, expect, it, afterEach, vi } from "vitest";
import {
  compareVersions,
  currentUpdaterTarget,
  isSecurityUpdate,
  parseSecurityEntries,
  securityUpdatesManualUrl,
} from "./update-security";

describe("parseSecurityEntries", () => {
  it("配列でなければ []", () => {
    for (const v of [null, undefined, "x", 1, { fixedIn: "1.0.0" }]) {
      expect(parseSecurityEntries(v)).toEqual([]);
    }
  });

  it("正常な項目を採る（platforms の有無どちらも）", () => {
    expect(
      parseSecurityEntries([
        { fixedIn: "0.1.0" },
        { fixedIn: "0.2.0", platforms: ["windows-x86_64"] },
      ]),
    ).toEqual([{ fixedIn: "0.1.0" }, { fixedIn: "0.2.0", platforms: ["windows-x86_64"] }]);
  });

  it("壊れた fixedIn は捨てる", () => {
    expect(
      parseSecurityEntries([
        null,
        "str",
        { fixedIn: "1.2" },
        { fixedIn: "1.2.3; rm" },
        { fixedIn: 123 },
        { fixedIn: "v1.2.3" },
        {},
      ]),
    ).toEqual([]);
  });

  it("platforms が文字列・未知だけの項目は捨てる（全プラットフォーム扱いにしない）", () => {
    expect(parseSecurityEntries([{ fixedIn: "1.0.0", platforms: "windows-x86_64" }])).toEqual([]);
    expect(parseSecurityEntries([{ fixedIn: "1.0.0", platforms: ["linux-x86_64"] }])).toEqual([]);
    expect(parseSecurityEntries([{ fixedIn: "1.0.0", platforms: [] }])).toEqual([]);
  });

  it("未知のプラットフォームは落とし、既知のものは残す", () => {
    expect(
      parseSecurityEntries([{ fixedIn: "1.0.0", platforms: ["linux-x86_64", 1, "darwin-aarch64"] }]),
    ).toEqual([{ fixedIn: "1.0.0", platforms: ["darwin-aarch64"] }]);
  });

  it("先頭 200 件までしか見ない", () => {
    const raw = Array.from({ length: 201 }, () => ({ fixedIn: "1.0.0" }));
    expect(parseSecurityEntries(raw)).toHaveLength(200);
  });
});

describe("currentUpdaterTarget", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("userAgent から配布ターゲットを返す", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
    expect(currentUpdaterTarget()).toBe("windows-x86_64");
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" });
    expect(currentUpdaterTarget()).toBe("darwin-aarch64");
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (X11; Linux x86_64)" });
    expect(currentUpdaterTarget()).toBeNull();
  });

  it("navigator が無ければ null", () => {
    vi.stubGlobal("navigator", undefined);
    expect(currentUpdaterTarget()).toBeNull();
  });
});

describe("isSecurityUpdate", () => {
  const all = [{ fixedIn: "0.5.0" }];
  const win = [{ fixedIn: "0.5.0", platforms: ["windows-x86_64"] }];

  it("修正が現在の版より新しく勧める版以下なら true", () => {
    expect(isSecurityUpdate(all, "0.4.0", "0.6.0", "darwin-aarch64")).toBe(true);
    expect(isSecurityUpdate(all, "0.4.0", "0.5.0", null)).toBe(true);
  });

  it("現在の版 == fixedIn なら false（適用済み）", () => {
    expect(isSecurityUpdate(all, "0.5.0", "0.6.0", null)).toBe(false);
    expect(isSecurityUpdate(all, "0.5.1", "0.6.0", null)).toBe(false);
  });

  it("fixedIn が勧める版より新しければ false", () => {
    expect(isSecurityUpdate(all, "0.3.0", "0.4.0", null)).toBe(false);
  });

  it("platforms があるときは target が含まれるときだけ true", () => {
    expect(isSecurityUpdate(win, "0.4.0", "0.6.0", "windows-x86_64")).toBe(true);
    expect(isSecurityUpdate(win, "0.4.0", "0.6.0", "darwin-aarch64")).toBe(false);
    expect(isSecurityUpdate(win, "0.4.0", "0.6.0", null)).toBe(false);
  });

  it("項目が無ければ false", () => {
    expect(isSecurityUpdate([], "0.4.0", "0.6.0", null)).toBe(false);
  });

  it("現在の版が解釈できないときは false（compareVersions が 0 を返すため）", () => {
    expect(compareVersions("dev", "0.5.0")).toBe(0);
    expect(isSecurityUpdate(all, "dev", "0.6.0", null)).toBe(false);
    expect(isSecurityUpdate(all, "", "0.6.0", null)).toBe(false);
  });

  it("版の後ろに文字が付いているときは判定しない", () => {
    expect(isSecurityUpdate(all, "0.4.0", "0.6.0 see https://evil.example", null)).toBe(false);
    expect(isSecurityUpdate(all, "0.4.0", "0.6.0-rc.1", null)).toBe(false);
    expect(isSecurityUpdate(all, "0.4.0-dev", "0.6.0", null)).toBe(false);
  });
});

describe("securityUpdatesManualUrl", () => {
  it("日本語だけ ja/ を挟む", () => {
    expect(securityUpdatesManualUrl("ja")).toBe(
      "https://kumagallium.github.io/Graphium/manual/ja/security#security-updates",
    );
    expect(securityUpdatesManualUrl("en")).toBe(
      "https://kumagallium.github.io/Graphium/manual/security#security-updates",
    );
    expect(securityUpdatesManualUrl("ko")).toBe(
      "https://kumagallium.github.io/Graphium/manual/security#security-updates",
    );
  });
});
