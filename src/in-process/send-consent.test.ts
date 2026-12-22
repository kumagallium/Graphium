// iPad 版で外へ送る前の説明（App Store 5.1.2(i)）を固定する。
import { afterEach, describe, expect, it } from "vitest";
import { __setConfirmResponderForTest } from "../ui/confirm-dialog";
import { __resetSendConsentForTest, confirmSendConsent, sendConsentMessage, sendTargetHost } from "./send-consent";

afterEach(() => {
  __setConfirmResponderForTest(null);
  __resetSendConsentForTest();
});

describe("送り先の見せ方", () => {
  it("送り先を書かない既定の会社は、その会社のホストを見せる", () => {
    expect(sendTargetHost({ kind: "anthropic", base: "" })).toBe("api.anthropic.com");
    expect(sendTargetHost({ kind: "openai", base: " " })).toBe("api.openai.com");
  });

  it("書いた送り先はホストとポートを見せる", () => {
    expect(sendTargetHost({ kind: "openai-compatible", base: "http://192.168.1.5:11434/v1" })).toBe("192.168.1.5:11434");
  });

  it("本文に送り先が入る（$& などを値として扱う）", () => {
    expect(sendConsentMessage({ kind: "mcp", base: "https://mcp.example.com/sse" })).toContain("mcp.example.com");
    expect(sendConsentMessage({ kind: "openai-compatible", base: "not a url $&" })).toContain("not a url $&");
  });

  it("AI と MCP で本文を分ける", () => {
    expect(sendConsentMessage({ kind: "mcp", base: "https://a.example" })).not.toBe(
      sendConsentMessage({ kind: "openai", base: "https://a.example" }),
    );
  });
});

describe("同意", () => {
  it("断られたら false", async () => {
    __setConfirmResponderForTest(() => false);
    expect(await confirmSendConsent({ kind: "anthropic", base: "" })).toBe(false);
  });

  it("ポリシーへのリンクを添える", async () => {
    let href = "";
    __setConfirmResponderForTest((_m, o) => {
      href = o.link?.href ?? "";
      return true;
    });
    await confirmSendConsent({ kind: "anthropic", base: "" });
    expect(href).toMatch(/docs\/PRIVACY(_ja)?\.md$/);
  });

  it("同じ起動で同じ送り先に同意したら、もう聞かない。別の送り先は聞く", async () => {
    let asked = 0;
    __setConfirmResponderForTest(() => {
      asked++;
      return true;
    });
    await confirmSendConsent({ kind: "mcp", base: "https://mcp.example.com/a" });
    await confirmSendConsent({ kind: "mcp", base: "https://mcp.example.com/b" });
    expect(asked).toBe(1);
    await confirmSendConsent({ kind: "mcp", base: "https://other.example.com" });
    expect(asked).toBe(2);
  });

  it("断ったものは覚えない（次も聞く）", async () => {
    let asked = 0;
    __setConfirmResponderForTest(() => {
      asked++;
      return false;
    });
    await confirmSendConsent({ kind: "google", base: "" });
    await confirmSendConsent({ kind: "google", base: "" });
    expect(asked).toBe(2);
  });
});
