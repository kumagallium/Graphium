import { describe, expect, it } from "vitest";
import { iframeAllowFor, clampPanelHeight, createHtmlSendGate, PANEL_INITIAL_HEIGHT, PANEL_SANDBOX, sandboxSrc } from "./sandbox";

describe("mcp-apps sandbox", () => {
  it("HTML を渡すのは 1 枠につき 1 回だけ（2 回目の ready は遷移の印）", () => {
    const gate = createHtmlSendGate();
    expect(gate.sent).toBe(false);
    expect(gate.next()).toBe("send");
    expect(gate.sent).toBe(true);
    expect(gate.next()).toBe("navigated");
    expect(gate.next()).toBe("navigated");
    expect(createHtmlSendGate().next()).toBe("send");
  });

  it("sandbox 属性は allow-scripts だけ（allow-same-origin を含まない）", () => {
    expect(PANEL_SANDBOX).toBe("allow-scripts");
    expect(PANEL_SANDBOX).not.toContain("allow-same-origin");
  });

  it("高さを 120〜2400px に収める", () => {
    expect(clampPanelHeight(10)).toBe(120);
    // chempane の 3D 表示が求める高さは切らない
    expect(clampPanelHeight(986)).toBe(986);
    expect(clampPanelHeight(5000)).toBe(2400);
    expect(clampPanelHeight(333.4)).toBe(333);
    expect(clampPanelHeight(Number.NaN)).toBe(PANEL_INITIAL_HEIGHT);
    expect(clampPanelHeight("300")).toBe(PANEL_INITIAL_HEIGHT);
  });

  it("csp の許可先をクエリに載せる（Web 版は同じオリジン）", () => {
    expect(sandboxSrc()).toBe("/mcp-app-sandbox");
    const url = new URL(
      sandboxSrc({ connectDomains: ["https://a.example.com", "https://b.example.com"], resourceDomains: ["https://cdn.example.com"] }),
      "http://localhost",
    );
    expect(url.pathname).toBe("/mcp-app-sandbox");
    expect(url.searchParams.get("connect")).toBe("https://a.example.com,https://b.example.com");
    expect(url.searchParams.get("resource")).toBe("https://cdn.example.com");
  });

  it("allow 属性は clipboardWrite を宣言したときだけ clipboard-write", () => {
    expect(iframeAllowFor({ clipboardWrite: {} })).toBe("clipboard-write");
    expect(iframeAllowFor({ camera: {}, microphone: {}, geolocation: {} })).toBeUndefined();
    expect(iframeAllowFor({ camera: {}, clipboardWrite: {} })).toBe("clipboard-write");
    expect(iframeAllowFor(undefined)).toBeUndefined();
    expect(iframeAllowFor({})).toBeUndefined();
    expect(iframeAllowFor([])).toBeUndefined();
    for (const v of [false, true, 0, 1, "yes", "", null, []]) {
      expect(iframeAllowFor({ clipboardWrite: v })).toBeUndefined();
    }
  });
});
