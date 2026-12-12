import { describe, expect, it } from "vitest";
import {
  iframeAllowFor,
  clampPanelHeight,
  createHtmlSendGate,
  formatPanelHeight,
  heightAfterReportWait,
  judgeReportedHeight,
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

describe("judgeReportedHeight（枠に従って縮み続ける画面の反響）", () => {
  it("今の枠より小さく差が 8px 以内の申告だけが反響", () => {
    expect(judgeReportedHeight(240, 238)).toEqual({ kind: "echo", height: 238 });
    expect(judgeReportedHeight(240, 232)).toEqual({ kind: "echo", height: 232 });
    expect(judgeReportedHeight(240, 231).kind).toBe("follow");
  });
  it("同じ値・大きい値は従う（作り直した枠で同じ高さを申告する画面を飛ばさない）", () => {
    expect(judgeReportedHeight(300, 300)).toEqual({ kind: "follow", height: 300 });
    expect(judgeReportedHeight(240, 244)).toEqual({ kind: "follow", height: 244 });
    // 例外: 初期の高さ（240）のままの枠が 240 を申告するのは、枠いっぱいに描く画面の反響
    expect(judgeReportedHeight(240, 240)).toEqual({ kind: "echo", height: 240 });
    expect(judgeReportedHeight(240, 600)).toEqual({ kind: "follow", height: 600 });
    expect(judgeReportedHeight(600, 300)).toEqual({ kind: "follow", height: 300 });
    expect(judgeReportedHeight(240, 50000)).toEqual({ kind: "follow", height: 2400 });
  });
  it("反響を無視すれば、枠いっぱいの画面（枠 − 2px を申告）でも枠は縮まない", () => {
    let h = 240;
    for (let i = 0; i < 100; i++) {
      const j = judgeReportedHeight(h, h - 2);
      if (j.kind === "follow") h = j.height;
    }
    expect(h).toBe(240);
  });
});

describe("heightAfterReportWait（申告の時間切れ）", () => {
  it("従った申告があれば何もしない", () => {
    expect(heightAfterReportWait({ followed: true, echoes: 3, lastEcho: 100, width: 700 })).toBeNull();
  });
  it("申告が 1 回も無い・反響が 2 回以上なら幅の 4:3", () => {
    expect(heightAfterReportWait({ followed: false, echoes: 0, lastEcho: 0, width: 700 })).toBe(480);
    expect(heightAfterReportWait({ followed: false, echoes: 2, lastEcho: 238, width: 520 })).toBe(390);
  });
  it("反響が 1 回で止まり、初期の枠（240）から離れた値ならその値を採る", () => {
    expect(heightAfterReportWait({ followed: false, echoes: 1, lastEcho: 592, width: 700 })).toBe(592);
    expect(heightAfterReportWait({ followed: false, echoes: 1, lastEcho: 300, width: 700 })).toBe(300);
  });
  it("反響が 1 回でも、初期の枠の ±8px 以内なら採らず 4:3（枠いっぱいに描く画面）", () => {
    expect(heightAfterReportWait({ followed: false, echoes: 1, lastEcho: 238, width: 700 })).toBe(480);
    expect(heightAfterReportWait({ followed: false, echoes: 1, lastEcho: 232, width: 700 })).toBe(480);
    expect(heightAfterReportWait({ followed: false, echoes: 1, lastEcho: 231, width: 700 })).toBe(231);
  });
});
