// @vitest-environment jsdom
// 専用オリジンの枠の決め事: 使ってよい環境・オリジンの形・ready の判定・origin で縛ったトランスポート

import { describe, expect, it, vi } from "vitest";
import {
  OriginBoundTransport,
  PANEL_ORIGIN_SANDBOX,
  PANEL_READY_TIMEOUT_MS,
  droppedReasonKey,
  restrictedReasonKey,
  effectiveFramePlan,
  uniqueServerIdByName,
  isLoopbackHostname,
  isPanelOrigin,
  noticeableDroppedReasonKeys,
  panelFrameSrc,
  panelOriginIneligibleReason,
  panelReadyVerdict,
} from "./panel-frame";
import { PANEL_SANDBOX } from "./sandbox";

const ORIGIN = "http://abcdefghijklmnopqrstuvwxyz.localhost:29517";
const OTHER = "http://zyxwvutsrqponmlkjihgfedcba.localhost:29517";

describe("枠の sandbox 属性", () => {
  it("専用オリジンの枠だけ allow-same-origin を持つ。不透明な枠は持たない", () => {
    expect(PANEL_ORIGIN_SANDBOX.split(/\s+/).sort()).toEqual(["allow-forms", "allow-same-origin", "allow-scripts"]);
    expect(PANEL_SANDBOX).not.toContain("allow-same-origin");
    // popups・top-navigation は専用オリジンでも付けない
    expect(PANEL_ORIGIN_SANDBOX).not.toMatch(/popups|top-navigation|modals/);
  });
  it("ready の待ちは 8 秒", () => {
    expect(PANEL_READY_TIMEOUT_MS).toBe(8000);
  });
});

describe("panelOriginIneligibleReason（切り替えの判定）", () => {
  const web = { tauri: false, windows: false, protocol: "http:", hostname: "localhost" };
  it("Web 版でループバックのホスト・http なら使う", () => {
    expect(panelOriginIneligibleReason(web)).toBeNull();
    expect(panelOriginIneligibleReason({ ...web, hostname: "127.0.0.1" })).toBeNull();
    expect(panelOriginIneligibleReason({ ...web, hostname: "[::1]" })).toBeNull();
    // Windows のブラウザは Web 版。デスクトップではないので使う
    expect(panelOriginIneligibleReason({ ...web, windows: true })).toBeNull();
  });
  it("Web 版で本体が別ホスト（Docker・NAS・LAN）なら使わない", () => {
    expect(panelOriginIneligibleReason({ ...web, hostname: "nas.example.com" })).toBe("remote-host");
    expect(panelOriginIneligibleReason({ ...web, hostname: "192.168.1.5" })).toBe("remote-host");
  });
  it("Web 版で本体が https なら使わない", () => {
    expect(panelOriginIneligibleReason({ ...web, protocol: "https:" })).toBe("https-parent");
  });
  it("デスクトップ版: macOS は使う・Windows は不透明のまま", () => {
    const desktop = { tauri: true, windows: false, protocol: "tauri:", hostname: "localhost" };
    expect(panelOriginIneligibleReason(desktop)).toBeNull();
    expect(panelOriginIneligibleReason({ ...desktop, windows: true, protocol: "http:", hostname: "tauri.localhost" })).toBe("windows-desktop");
  });
  it("ループバックの判定", () => {
    expect(isLoopbackHostname("LOCALHOST")).toBe(true);
    expect(isLoopbackHostname("a.localhost")).toBe(true);
    expect(isLoopbackHostname("localhost.evil.com")).toBe(false);
    expect(isLoopbackHostname("127.0.0.1.evil.com")).toBe(false);
  });
});

describe("専用オリジンの形と枠の src", () => {
  it("http://<乱数>.localhost:<ポート> だけ通す（ポートの一致も確かめられる）", () => {
    expect(isPanelOrigin(ORIGIN)).toBe(true);
    expect(isPanelOrigin(ORIGIN, 29517)).toBe(true);
    expect(isPanelOrigin(ORIGIN, 29518)).toBe(false);
    for (const bad of [
      "https://abcdefghijklmnopqrstuvwxyz.localhost:29517",
      "http://abcdefghijklmnopqrstuvwxyz.localhost",
      "http://abcdefghijklmnopqrstuvwxyz.localhost:29517/",
      "http://abcdefghijklmnopqrstuvwxyz.localhost:29517/x",
      "http://short.localhost:29517",
      "http://127.0.0.1:29517",
      "http://abcdefghijklmnopqrstuvwxyz.evil.com:29517",
      "http://abcdefghijklmnopqrstuvwxyz.localhost:0",
      "http://abcdefghijklmnopqrstuvwxyz.localhost:99999",
      "http://abcdefghijklmnopqrstuvwxyz.localhost:29517@evil.com",
      "",
      null,
      42,
    ]) {
      expect(isPanelOrigin(bad as unknown)).toBe(false);
    }
  });
  it("src は <オリジン>/?n=<nonce>。形の悪い nonce・オリジンは例外", () => {
    expect(panelFrameSrc(ORIGIN, "abcdefghijklmnop-_AB")).toBe(`${ORIGIN}/?n=abcdefghijklmnop-_AB`);
    expect(() => panelFrameSrc(ORIGIN, "short")).toThrow();
    expect(() => panelFrameSrc(ORIGIN, "a&b=c&dddddddddddddddd")).toThrow();
    expect(() => panelFrameSrc("http://evil.example", "abcdefghijklmnop-_AB")).toThrow();
  });
});

describe("panelReadyVerdict", () => {
  const base = { eventOrigin: ORIGIN, expectedOrigin: ORIGIN, givenProof: "P".repeat(43), expectedProof: "P".repeat(43) };
  it("origin も proof も一致で ok", () => {
    expect(panelReadyVerdict(base)).toBe("ok");
  });
  it("origin が違えば origin-mismatch（proof が合っていても）", () => {
    expect(panelReadyVerdict({ ...base, eventOrigin: OTHER })).toBe("origin-mismatch");
    expect(panelReadyVerdict({ ...base, eventOrigin: "null" })).toBe("origin-mismatch");
  });
  it("proof が違う・無い・型が違えば proof-mismatch", () => {
    expect(panelReadyVerdict({ ...base, givenProof: "Q".repeat(43) })).toBe("proof-mismatch");
    expect(panelReadyVerdict({ ...base, givenProof: undefined })).toBe("proof-mismatch");
    expect(panelReadyVerdict({ ...base, givenProof: 1 })).toBe("proof-mismatch");
    expect(panelReadyVerdict({ ...base, givenProof: "" })).toBe("proof-mismatch");
  });
});

describe("effectiveFramePlan（カスタムブロックは必ず不透明）", () => {
  it("isHtml なら、plan が origin でも pending でも不透明。そうでなければ plan のまま", () => {
    const origin = { kind: "origin" as const, origin: ORIGIN, nonce: "n", proof: "p" };
    expect(effectiveFramePlan(true, origin).kind).toBe("opaque");
    expect(effectiveFramePlan(true, { kind: "pending" as const }).kind).toBe("opaque");
    expect(effectiveFramePlan(false, origin)).toBe(origin);
  });
});

describe("uniqueServerIdByName", () => {
  it("名前がちょうど 1 件で id も重ならないときだけ id を返す", () => {
    expect(uniqueServerIdByName([{ id: "a", name: "x" }, { id: "b", name: "y" }], "x")).toBe("a");
    expect(uniqueServerIdByName([{ id: "a", name: "x" }], "none")).toBeNull();
    expect(uniqueServerIdByName([{ id: "a", name: "x" }, { id: "b", name: "x" }], "x")).toBeNull();
    expect(uniqueServerIdByName([{ id: "a", name: "x" }, { id: "a", name: "y" }], "x")).toBeNull();
  });
});

describe("restrictedReasonKey（戻ったときの一言）", () => {
  it("戻った理由は文言を返し、最初から対象外の理由は null（何も出さない）", () => {
    for (const r of ["status-unavailable", "register-failed", "nonce-failed", "bad-origin", "ready-timeout", "origin-mismatch", "proof-mismatch", "ambiguous-server"]) {
      expect(restrictedReasonKey(r)).toMatch(/^mcpApp\.restricted\./);
    }
    for (const r of ["disabled-by-setting", "windows-desktop", "https-parent", "remote-host", "unknown-server", "custom-block"]) {
      expect(restrictedReasonKey(r)).toBeNull();
    }
  });
});

describe("落とした宣言の見せ方", () => {
  it("理由を 4 つの短い文言にまとめ、重複（実際は使っている）は知らせない", () => {
    expect(droppedReasonKey("ip-literal")).toBe("mcpApp.dropped.internal");
    expect(droppedReasonKey("loopback-dns")).toBe("mcpApp.dropped.internal");
    expect(droppedReasonKey("public-suffix-wildcard")).toBe("mcpApp.dropped.wide");
    expect(droppedReasonKey("limit")).toBe("mcpApp.dropped.limit");
    expect(droppedReasonKey("format")).toBe("mcpApp.dropped.format");
    expect(droppedReasonKey("something-new")).toBe("mcpApp.dropped.format");
    expect(noticeableDroppedReasonKeys([{ value: "a", reason: "duplicate" }])).toEqual([]);
    expect(
      noticeableDroppedReasonKeys([
        { value: "a", reason: "ip-literal" },
        { value: "b", reason: "internal-name" },
        { value: "c", reason: "duplicate" },
        { value: "d", reason: "limit" },
      ]),
    ).toEqual(["mcpApp.dropped.internal", "mcpApp.dropped.limit"]);
  });
});

describe("OriginBoundTransport（origin で縛ったトランスポート）", () => {
  const rpc = { jsonrpc: "2.0" as const, id: 1, method: "ping" };

  function setup() {
    const frameWindow = { postMessage: vi.fn() } as unknown as Window;
    let handler: ((e: MessageEvent) => void) | undefined;
    const listenOn = {
      addEventListener: vi.fn((_t: string, h: EventListener) => {
        handler = h as (e: MessageEvent) => void;
      }),
      removeEventListener: vi.fn(),
    };
    const t = new OriginBoundTransport(frameWindow, ORIGIN, listenOn as unknown as Window);
    const onmessage = vi.fn();
    const onerror = vi.fn();
    t.onmessage = onmessage;
    t.onerror = onerror;
    const emit = (init: { source: unknown; origin: string; data: unknown }) => handler?.(init as unknown as MessageEvent);
    return { frameWindow, listenOn, t, onmessage, onerror, emit };
  }

  it("送り先は専用オリジンに固定（\"*\" にしない）", async () => {
    const { t, frameWindow } = setup();
    await t.send(rpc);
    expect(frameWindow.postMessage).toHaveBeenCalledWith(rpc, ORIGIN);
    expect((frameWindow.postMessage as ReturnType<typeof vi.fn>).mock.calls[0][1]).not.toBe("*");
  });

  it("枠の window から、専用オリジンで来たものだけ受ける", async () => {
    const { t, frameWindow, onmessage, emit } = setup();
    await t.start();
    emit({ source: frameWindow, origin: ORIGIN, data: rpc });
    expect(onmessage).toHaveBeenCalledTimes(1);
    expect(onmessage.mock.calls[0][0]).toMatchObject(rpc);
  });

  it("違う origin のメッセージは捨てる（同じ枠の window でも。不透明の \"null\"・別の乱数・本体）", async () => {
    const { t, frameWindow, onmessage, onerror, emit } = setup();
    await t.start();
    for (const origin of ["null", OTHER, "http://localhost:5173", "tauri://localhost", ""]) {
      emit({ source: frameWindow, origin, data: rpc });
    }
    expect(onmessage).not.toHaveBeenCalled();
    expect(onerror).not.toHaveBeenCalled();
  });

  it("別の window からのメッセージは、origin が合っていても捨てる", async () => {
    const { t, onmessage, emit } = setup();
    await t.start();
    emit({ source: {}, origin: ORIGIN, data: rpc });
    expect(onmessage).not.toHaveBeenCalled();
  });

  it("JSON-RPC でないものは黙って無視、jsonrpc: 2.0 なのに形が壊れていれば onerror", async () => {
    const { t, frameWindow, onmessage, onerror, emit } = setup();
    await t.start();
    emit({ source: frameWindow, origin: ORIGIN, data: { hello: 1 } });
    expect(onerror).not.toHaveBeenCalled();
    emit({ source: frameWindow, origin: ORIGIN, data: { jsonrpc: "2.0", id: { bad: true } } });
    expect(onerror).toHaveBeenCalledTimes(1);
    expect(onmessage).not.toHaveBeenCalled();
  });

  it("close で聞くのをやめ、onclose を呼ぶ", async () => {
    const { t, listenOn } = setup();
    const onclose = vi.fn();
    t.onclose = onclose;
    await t.start();
    await t.close();
    expect(listenOn.removeEventListener).toHaveBeenCalledTimes(1);
    expect(onclose).toHaveBeenCalledTimes(1);
  });

  it("専用オリジンの形でないオリジンでは作れない", () => {
    expect(() => new OriginBoundTransport({} as Window, "*")).toThrow();
    expect(() => new OriginBoundTransport({} as Window, "null")).toThrow();
    expect(() => new OriginBoundTransport({} as Window, "http://evil.example")).toThrow();
  });
});
