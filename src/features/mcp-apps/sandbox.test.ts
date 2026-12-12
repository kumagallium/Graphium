import { describe, expect, it } from "vitest";
import {
  iframeAllowFor,
  clampPanelHeight,
  createHtmlSendGate,
  formatPanelHeight,
  acceptReportedHeight,
  heightFromDrag,
  heightFromKey,
  parsePanelHeight,
  PANEL_INITIAL_HEIGHT,
  PANEL_SANDBOX,
  sandboxSrc,
  unreportedPanelHeight,
} from "./sandbox";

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

describe("パネルの高さ（取っ手・申告なし）", () => {
  it("申告しない画面は幅の 4:3、240〜480px", () => {
    expect(unreportedPanelHeight(320)).toBe(240);
    expect(unreportedPanelHeight(200)).toBe(240);
    expect(unreportedPanelHeight(520)).toBe(390);
    expect(unreportedPanelHeight(900)).toBe(480);
    expect(unreportedPanelHeight(0)).toBe(480);
    expect(unreportedPanelHeight(undefined)).toBe(480);
  });
  it("残した高さの読み出し: 空・壊れた値・下限未満は画面に任せる", () => {
    expect(parsePanelHeight("")).toBeNull();
    expect(parsePanelHeight(undefined)).toBeNull();
    expect(parsePanelHeight("abc")).toBeNull();
    expect(parsePanelHeight("-300")).toBeNull();
    expect(parsePanelHeight("50")).toBeNull();
    expect(parsePanelHeight("520")).toBe(520);
    expect(parsePanelHeight("99999")).toBe(2400);
  });
  it("残す文字列は 120〜2400 に収め、null は空", () => {
    expect(formatPanelHeight(null)).toBe("");
    expect(formatPanelHeight(520.4)).toBe("520");
    expect(formatPanelHeight(5000)).toBe("2400");
    expect(parsePanelHeight(formatPanelHeight(333))).toBe(333);
  });
  it("ドラッグは開始時の高さからの差を範囲に収める", () => {
    expect(heightFromDrag(300, 100)).toBe(400);
    expect(heightFromDrag(300, -500)).toBe(120);
    expect(heightFromDrag(300, 9999)).toBe(2400);
  });
  it("キー: 下で高く・上で低く（Shift で大きく）・Home で自動、ほかは無視", () => {
    expect(heightFromKey(300, "ArrowDown", false)).toBe(324);
    expect(heightFromKey(300, "ArrowUp", false)).toBe(276);
    expect(heightFromKey(300, "ArrowDown", true)).toBe(396);
    expect(heightFromKey(130, "ArrowUp", true)).toBe(120);
    expect(heightFromKey(300, "Home", false)).toBeNull();
    expect(heightFromKey(300, "a", false)).toBeUndefined();
  });
});

describe("acceptReportedHeight（枠に従って縮み続ける画面の反響を無視）", () => {
  it("今の高さの ±8px 以内の申告は無視する（2px ずつ縮む画面が 120px になるのを防ぐ）", () => {
    expect(acceptReportedHeight(240, 238)).toBeNull();
    expect(acceptReportedHeight(240, 232)).toBeNull();
    expect(acceptReportedHeight(240, 248)).toBeNull();
    // 枠いっぱいの画面は「枠の高さ − 2」を申告し続ける。枠は動かない
    let h = 240;
    for (let i = 0; i < 100; i++) h = acceptReportedHeight(h, h - 2) ?? h;
    expect(h).toBe(240);
  });
  it("それ以外は 120〜2400px に収めて従う", () => {
    expect(acceptReportedHeight(240, 600)).toBe(600);
    expect(acceptReportedHeight(600, 300)).toBe(300);
    expect(acceptReportedHeight(240, 50000)).toBe(2400);
  });
});
