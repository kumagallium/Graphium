// @vitest-environment jsdom
// MCP の道具の指紋の記録（端末ごと）のテスト

import { beforeEach, describe, expect, it } from "vitest";
import { acceptToolFingerprint, knownToolFingerprint, knownToolFingerprints, recordToolFingerprints } from "./tool-fingerprints";

beforeEach(() => localStorage.clear());

describe("recordToolFingerprints", () => {
  it("初めて見るサーバーは知らせずに、今の中身を確かめ済みにする（今の利用者に一斉に出ない）", () => {
    expect(recordToolFingerprints({ web: { fetch: "a", search: "b" } })).toEqual([]);
    expect(knownToolFingerprints()).toEqual({ web: { fetch: "a", search: "b" } });
  });

  it("変わった・増えた道具を 1 回だけ知らせ、確かめ済みは許すまで進めない", () => {
    recordToolFingerprints({ web: { fetch: "a", search: "b" } });
    expect(recordToolFingerprints({ web: { fetch: "a2", search: "b", crawl: "c" } })).toEqual([
      { server: "web", tool: "fetch", kind: "changed" },
      { server: "web", tool: "crawl", kind: "added" },
    ]);
    // 同じ変化は 2 回知らせない
    expect(recordToolFingerprints({ web: { fetch: "a2", search: "b", crawl: "c" } })).toEqual([]);
    // 確かめ済みは古いまま（サーバーは次の 1 回を確かめる）。増えた道具は載せない
    expect(knownToolFingerprints()).toEqual({ web: { fetch: "a", search: "b" } });
    expect(knownToolFingerprint("web", "crawl")).toBeNull();
    expect(knownToolFingerprint("other", "x")).toBeUndefined();
  });

  it("許したら確かめ済みが進み、次からは確かめない", () => {
    recordToolFingerprints({ web: { fetch: "a" } });
    recordToolFingerprints({ web: { fetch: "a2" } });
    acceptToolFingerprint("web", "fetch", "a2");
    expect(knownToolFingerprints()).toEqual({ web: { fetch: "a2" } });
    expect(recordToolFingerprints({ web: { fetch: "a2" } })).toEqual([]);
  });

  it("さらに変わったら、もう一度知らせる", () => {
    recordToolFingerprints({ web: { fetch: "a" } });
    recordToolFingerprints({ web: { fetch: "a2" } });
    expect(recordToolFingerprints({ web: { fetch: "a3" } })).toEqual([{ server: "web", tool: "fetch", kind: "changed" }]);
  });

  it("一覧から消えた道具は消さない（外して戻したときに「増えた」と出ない）", () => {
    recordToolFingerprints({ web: { fetch: "a", search: "b" } });
    recordToolFingerprints({ web: { search: "b" } });
    expect(recordToolFingerprints({ web: { fetch: "a", search: "b" } })).toEqual([]);
  });

  it("記録の無いサーバーには、許しても 1 件だけの記録を作らない", () => {
    acceptToolFingerprint("web", "fetch", "a");
    expect(knownToolFingerprints()).toEqual({});
    expect(recordToolFingerprints({ web: { fetch: "a", search: "b" } })).toEqual([]);
  });

  it("壊れた記録・形の違う入力は無視する", () => {
    localStorage.setItem("graphium-mcp-tool-fingerprints", "{not json");
    expect(knownToolFingerprints()).toEqual({});
    expect(recordToolFingerprints(null)).toEqual([]);
    expect(recordToolFingerprints({ web: "x" })).toEqual([]);
  });
});

describe("外から来る名前", () => {
  it("サーバー名・道具名が __proto__ でも、原型を汚さない", () => {
    recordToolFingerprints({ __proto__: { evilTool: "z" } } as unknown as Record<string, unknown>);
    recordToolFingerprints(JSON.parse('{"__proto__":{"evilTool":"z"},"constructor":{"x":"y"}}'));
    recordToolFingerprints(JSON.parse('{"__proto__":{"evilTool":"z2","__proto__":"q"}}'));
    expect(({} as Record<string, unknown>).evilTool).toBeUndefined();
    expect((Object as unknown as Record<string, unknown>).x).toBeUndefined();
  });
  it("記録の無い道具は比べない（パネル専用の道具はチャットの一覧に入らないため）", () => {
    recordToolFingerprints({ web: { fetch: "a" } });
    expect(knownToolFingerprint("web", "panel_only")).toBeUndefined();
  });
});
