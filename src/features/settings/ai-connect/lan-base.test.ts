import { describe, expect, it } from "vitest";
import { lanBaseFromInput } from "./lan-base";

describe("lanBaseFromInput", () => {
  it("番地だけなら、既定のポートと /v1 を足す", () => {
    expect(lanBaseFromInput("192.168.1.10", 11434)).toEqual({ ok: true, base: "http://192.168.1.10:11434/v1" });
    expect(lanBaseFromInput(" mac.local ", 1234)).toEqual({ ok: true, base: "http://mac.local:1234/v1" });
  });
  it("ポート・道筋・スキームが書いてあればそれを使う", () => {
    expect(lanBaseFromInput("192.168.1.10:8080", 11434)).toEqual({ ok: true, base: "http://192.168.1.10:8080/v1" });
    expect(lanBaseFromInput("http://10.0.0.5:1234/v1/", 11434)).toEqual({ ok: true, base: "http://10.0.0.5:1234/v1" });
    expect(lanBaseFromInput("https://ai.lab.example:8443/api/v1", 11434)).toEqual({ ok: true, base: "https://ai.lab.example:8443/api/v1" });
  });
  it("この端末を指す番地は断る", () => {
    for (const s of ["localhost", "127.0.0.1", "http://localhost:11434/v1", "[::1]", "0.0.0.0"]) {
      expect(lanBaseFromInput(s, 11434)).toEqual({ ok: false, reason: "thisDevice" });
    }
  });
  it("空・壊れた入力・鍵入りは断る", () => {
    expect(lanBaseFromInput("  ", 11434)).toEqual({ ok: false, reason: "empty" });
    expect(lanBaseFromInput("ftp://x", 11434)).toEqual({ ok: false, reason: "invalid" });
    expect(lanBaseFromInput("http://u:p@10.0.0.5", 11434)).toEqual({ ok: false, reason: "invalid" });
    expect(lanBaseFromInput("10.0.0.5/v1?key=x", 11434)).toEqual({ ok: false, reason: "invalid" });
  });
});
