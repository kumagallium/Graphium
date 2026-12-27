// @vitest-environment jsdom
// McpAppPanel の枠の切り替え: 専用オリジン ↔ 不透明な枠（使えない・8 秒・proof 不一致・origin 不一致で自動で戻る）

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";

const connected: unknown[] = [];
vi.mock("@modelcontextprotocol/ext-apps/app-bridge", () => ({
  AppBridge: class {
    connect = async (t: unknown) => {
      connected.push(t);
    };
    close = async () => {};
    sendToolInput = async () => {};
    sendToolResult = async () => {};
    teardownResource = async () => {};
    sendHostContextChange = async () => {};
  },
  PostMessageTransport: class OpaqueTransport {},
}));

const resource = { html: "<p>panel</p>", tools: [], csp: { connectDomains: ["https://api.example.com"] } };
vi.mock("../ai-assistant/api", () => ({
  callMcpAppTool: vi.fn(),
  confirmToolWithDialog: vi.fn(),
  fetchMcpAppResource: vi.fn(async () => resource),
  McpAppApiError: class extends Error {},
}));
const settings = vi.hoisted(() => ({
  servers: [{ id: "srv-id-1", name: "chem", enabled: true }] as Array<{ id: string; name: string; enabled: boolean }>,
  panelOrigin: true,
}));
vi.mock("../settings/store", () => ({ getEnabledMcpServers: () => settings.servers, isPanelOriginEnabled: () => settings.panelOrigin }));
vi.mock("../../lib/external-link", () => ({ openExternalUrl: vi.fn() }));
const platform = { tauri: false };
// デスクトップ版の 3001 の相手の確認（backend-proof.ts）。null は「確かめられない」
const backendAuth = vi.hoisted(() => ({ token: "tok-test" as string | null }));
vi.mock("../../lib/api-auth-fetch", async (orig) => ({
  ...(await orig<typeof import("../../lib/api-auth-fetch")>()),
  getVerifiedTauriApiToken: async () => backendAuth.token,
}));
vi.mock("../../lib/platform", async (orig) => ({
  ...(await orig<typeof import("../../lib/platform")>()),
  isTauri: () => platform.tauri,
}));
// デスクトップ版の sidecar の状態を外から動かす（既定は ready）
const sidecar = vi.hoisted(() => ({ status: "ready", listeners: new Set<(s: { status: string }) => void>() }));
vi.mock("../../lib/sidecar", () => ({
  getSidecarState: () => ({ status: sidecar.status }),
  subscribeSidecarState: (l: (s: { status: string }) => void) => {
    sidecar.listeners.add(l);
    return () => sidecar.listeners.delete(l);
  },
}));
function setSidecar(next: string) {
  sidecar.status = next;
  act(() => sidecar.listeners.forEach((l) => l({ status: next })));
}
// 8 秒は待てないので短くする（値そのものは panel-frame.test.ts が確かめる）
vi.mock("./panel-frame", async (orig) => ({ ...(await orig<typeof import("./panel-frame")>()), PANEL_READY_TIMEOUT_MS: 80, PANEL_CLEAR_TIMEOUT_MS: 30 }));

import { LocaleProvider } from "../../i18n";
import { McpAppPanel } from "./McpAppPanel";
import { OriginBoundTransport } from "./panel-frame";
import { PANEL_SANDBOX, SANDBOX_HTML_TYPE, SANDBOX_READY_TYPE } from "./sandbox";
import { clearPanelStorage } from "./panel-origin-client";

const PANEL = { server: "chem", tool: "gen", resourceUri: "ui://chem/index.html", input: {} };
const PORT = 29518;
const PROOF = "p".repeat(43);

type Server = { available: boolean; labels: string[]; dropped: Array<{ value: string; reason: string }>; calls: string[]; hook?: (name: string) => void };
let server: Server;
const originOf = (label: string) => `http://${label}.localhost:${PORT}`;

function installFetch() {
  let regCount = 0;
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const name = u.split("/panel-origin/")[1];
    server.calls.push(name);
    server.hook?.(name);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
    if (name === "status") return json({ available: server.available, port: server.available ? PORT : null, state: server.available ? "ready" : "unavailable" });
    const label = server.labels[Math.min(regCount, server.labels.length - 1)];
    if (name === "register") {
      regCount += 1;
      const l = server.labels[Math.min(regCount - 1, server.labels.length - 1)];
      return json({ available: true, hostname: `${l}.localhost`, origin: originOf(l), port: PORT, declaration: {}, droppedDomains: server.dropped });
    }
    if (name === "nonce") {
      const l = server.labels[Math.min(regCount - 1, server.labels.length - 1)];
      return json({ available: true, nonce: `nonce-${regCount}-abcdefghijklmnop`, proof: PROOF, hostname: `${l}.localhost`, origin: originOf(l) });
    }
    if (name === "rotate") {
      regCount += 1;
      void label;
      return json({ rotated: true });
    }
    void init;
    return json({ error: "x" }, 404);
  }) as unknown as typeof fetch;
}

function mount() {
  const r = render(
    <LocaleProvider>
      <McpAppPanel panel={PANEL} />
    </LocaleProvider>,
  );
  const iframe = () => r.container.querySelector("iframe") as HTMLIFrameElement | null;
  return { ...r, iframe };
}

/** 枠の window からの ready を流す */
function sendReady(iframe: HTMLIFrameElement, init: { origin: string; proof?: unknown; source?: Window | null }) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: SANDBOX_READY_TYPE, token: "tok", ...(init.proof === undefined ? {} : { proof: init.proof }) },
        origin: init.origin,
        source: init.source === undefined ? iframe.contentWindow : init.source,
      }),
    );
  });
}

beforeEach(() => {
  connected.length = 0;
  platform.tauri = false;
  sidecar.status = "ready";
  sidecar.listeners.clear();
  settings.servers = [{ id: "srv-id-1", name: "chem", enabled: true }];
  settings.panelOrigin = true;
  server = { available: true, labels: ["abcdefghijklmnopqrstuvwxyz", "bcdefghijklmnopqrstuvwxyza"], dropped: [], calls: [] };
  installFetch();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
});

describe("専用オリジンの枠", () => {
  it("使えるとき: src が <乱数>.localhost・sandbox に allow-same-origin・橋は origin で縛ったトランスポート", async () => {
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    const f = p.iframe()!;
    expect(f.getAttribute("src")).toBe(`${originOf("abcdefghijklmnopqrstuvwxyz")}/?n=nonce-1-abcdefghijklmnop`);
    expect(f.getAttribute("sandbox")!.split(/\s+/).sort()).toEqual(["allow-forms", "allow-same-origin", "allow-scripts"]);
    expect(f.dataset.panelMode).toBe("origin");
    expect(f.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(f.getAttribute("allow")).toBe("clipboard-write");
    // ready が ok になるまで、橋はつながない（偽の枠が ui/initialize・tools/call などを送っても受ける先が無い）
    await new Promise((r) => setTimeout(r, 30));
    expect(connected.length).toBe(0);
    sendReady(f, { origin: originOf("abcdefghijklmnopqrstuvwxyz"), proof: PROOF });
    expect(connected.length).toBe(1);
    expect(connected[0]).toBeInstanceOf(OriginBoundTransport);
    // 登録は status → register → nonce の順。サーバー id（名前ではない）と宣言で登録する
    expect(server.calls).toEqual(["status", "register", "nonce"]);
    const reg = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.find((c) => String(c[0]).endsWith("/register"))!;
    expect(JSON.parse(reg[1].body)).toEqual({
      serverId: "srv-id-1",
      declaration: { connectDomains: ["https://api.example.com"] },
      parentOrigin: location.origin,
    });
  });

  it("枠を出す前（確かめている間）は枠を出さない", async () => {
    const p = mount();
    // 最初の描画では、不透明な枠を一瞬も出さない
    expect(p.iframe()).toBeNull();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    expect(p.iframe()!.dataset.panelMode).toBe("origin");
  });

  it("ready が期待どおり（origin・proof 一致）なら、HTML を専用オリジンに宛てて 1 回だけ渡す", async () => {
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    const f = p.iframe()!;
    const post = vi.spyOn(f.contentWindow!, "postMessage");
    expect(connected.length).toBe(0);
    sendReady(f, { origin: originOf("abcdefghijklmnopqrstuvwxyz"), proof: PROOF });
    expect(connected.length).toBe(1);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toMatchObject({ type: SANDBOX_HTML_TYPE });
    expect(post.mock.calls[0][1]).toBe(originOf("abcdefghijklmnopqrstuvwxyz"));
    // 成功したので、時間切れで不透明な枠に戻らない
    await new Promise((r) => setTimeout(r, 160));
    expect(p.iframe()!.dataset.panelMode).toBe("origin");
  });

  it("origin が違う ready では HTML を渡さず、不透明な枠に戻す", async () => {
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    const first = p.iframe()!;
    const post = vi.spyOn(first.contentWindow!, "postMessage");
    sendReady(first, { origin: originOf("bcdefghijklmnopqrstuvwxyza"), proof: PROOF });
    expect(post).not.toHaveBeenCalled();
    // ok でない ready では、専用オリジンの橋をつながない
    expect(connected.some((t) => t instanceof OriginBoundTransport)).toBe(false);
    await waitFor(() => expect(p.iframe()!.dataset.panelMode).toBe("opaque"));
    expect(p.iframe()!.getAttribute("sandbox")).toBe(PANEL_SANDBOX);
    expect(p.iframe()!.getAttribute("src")).toContain("/mcp-app-sandbox");
    expect(String((console.warn as ReturnType<typeof vi.fn>).mock.calls[(console.warn as ReturnType<typeof vi.fn>).mock.calls.length - 1]?.[0])).toContain("origin-mismatch");
  });

  it("origin が不透明（\"null\"）の ready でも戻す", async () => {
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    sendReady(p.iframe()!, { origin: "null", proof: PROOF });
    await waitFor(() => expect(p.iframe()!.dataset.panelMode).toBe("opaque"));
  });

  it("proof が違う・無い ready では HTML を渡さず戻す", async () => {
    for (const proof of ["x".repeat(43), undefined]) {
      cleanup();
      server.calls = [];
      const p = mount();
      await waitFor(() => expect(p.iframe()).toBeTruthy());
      const f = p.iframe()!;
      const post = vi.spyOn(f.contentWindow!, "postMessage");
      // 枠の src の本物のオリジンから送る（proof だけが違う）
      sendReady(f, { origin: new URL(f.getAttribute("src")!).origin, proof });
      expect(post).not.toHaveBeenCalled();
      await waitFor(() => expect(p.iframe()!.dataset.panelMode).toBe("opaque"));
      expect(String((console.warn as ReturnType<typeof vi.fn>).mock.calls[(console.warn as ReturnType<typeof vi.fn>).mock.calls.length - 1]?.[0])).toContain("proof-mismatch");
    }
  });

  it("枠以外の window からの ready は無視する（HTML も渡さず、戻しもしない）", async () => {
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    const f = p.iframe()!;
    const post = vi.spyOn(f.contentWindow!, "postMessage");
    sendReady(f, { origin: originOf("abcdefghijklmnopqrstuvwxyz"), proof: PROOF, source: window });
    expect(post).not.toHaveBeenCalled();
    expect(p.iframe()!.dataset.panelMode).toBe("origin");
  });

  it("ready が時間内に来なければ、不透明な枠に戻す（理由をコンソールに 1 行）。戻したら作り直しでも専用オリジンを試し直さない", async () => {
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    await waitFor(() => expect(p.iframe()!.dataset.panelMode).toBe("opaque"), { timeout: 2000 });
    expect(p.iframe()!.getAttribute("sandbox")).toBe(PANEL_SANDBOX);
    expect(String((console.warn as ReturnType<typeof vi.fn>).mock.calls[(console.warn as ReturnType<typeof vi.fn>).mock.calls.length - 1]?.[0])).toContain("ready-timeout");
    // 不透明な枠の橋は専用オリジン用ではない
    // 専用オリジンの橋は一度もつながっていない。つながったのは不透明な枠の橋だけ
    await waitFor(() => expect(connected.length).toBe(1));
    expect(connected[0]).not.toBeInstanceOf(OriginBoundTransport);
    // 戻したあとは、ネットワークへ出て決め直さない
    expect(server.calls).toEqual(["status", "register", "nonce"]);
  });

  it("不透明に戻ったあとの ready には、今までどおり \"*\" で HTML を渡す", async () => {
    const p = mount();
    await waitFor(() => expect(p.iframe()!.dataset.panelMode).toBe("opaque"), { timeout: 2000 });
    const f = p.iframe()!;
    const post = vi.spyOn(f.contentWindow!, "postMessage");
    sendReady(f, { origin: "null" });
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: SANDBOX_HTML_TYPE }), "*");
  });
});

describe("専用オリジンを使わない（最初から不透明な枠）", () => {
  it("画面用サーバーが使えない", async () => {
    server.available = false;
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    expect(p.iframe()!.dataset.panelMode).toBe("opaque");
    expect(p.iframe()!.getAttribute("sandbox")).toBe(PANEL_SANDBOX);
    expect(server.calls).toEqual(["status"]);
    await waitFor(() => expect(connected.length).toBe(1));
    expect(connected[0]).not.toBeInstanceOf(OriginBoundTransport);
  });

  it("API が返したオリジンの形が想定外", async () => {
    server.labels = ["abc"];
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    expect(p.iframe()!.dataset.panelMode).toBe("opaque");
  });

  it("Windows のデスクトップ版は、画面用 API にも触れず不透明な枠のまま", async () => {
    platform.tauri = true;
    Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    expect(p.iframe()!.dataset.panelMode).toBe("opaque");
    expect(p.iframe()!.getAttribute("sandbox")).toBe(PANEL_SANDBOX);
    expect(server.calls).toEqual([]);
  });

  it("macOS のデスクトップ版は専用オリジンを使う", async () => {
    platform.tauri = true;
    Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    expect(p.iframe()!.dataset.panelMode).toBe("origin");
  });

  it("同じ名前のサーバーが複数ある・同じ id が複数ある場合は不透明（ラベルと保存領域を共有させない）", async () => {
    for (const list of [
      [{ id: "a", name: "chem", enabled: true }, { id: "b", name: "chem", enabled: true }],
      [{ id: "same", name: "chem", enabled: true }, { id: "same", name: "other", enabled: true }],
    ]) {
      cleanup();
      server.calls = [];
      settings.servers = list;
      const p = mount();
      await waitFor(() => expect(p.iframe()).toBeTruthy());
      expect(p.iframe()!.dataset.panelMode).toBe("opaque");
      expect(server.calls).toEqual([]);
    }
  });

  it("専用オリジンの画面に、あとから htmlSource が付いても、枠は必ず不透明になる（橋も専用オリジンのものにならない）", async () => {
    const r = render(
      <LocaleProvider>
        <McpAppPanel panel={PANEL} />
      </LocaleProvider>,
    );
    await waitFor(() => expect(r.container.querySelector("iframe")).toBeTruthy());
    expect((r.container.querySelector("iframe") as HTMLIFrameElement).dataset.panelMode).toBe("origin");
    r.rerender(
      <LocaleProvider>
        <McpAppPanel panel={PANEL} htmlSource={{ html: "<p>x</p>" }} />
      </LocaleProvider>,
    );
    await waitFor(() => expect((r.container.querySelector("iframe") as HTMLIFrameElement).dataset.panelMode).toBe("opaque"));
    const f = r.container.querySelector("iframe") as HTMLIFrameElement;
    expect(f.getAttribute("sandbox")).toBe(PANEL_SANDBOX);
    expect(f.getAttribute("src")).toContain("/mcp-app-sandbox");
    await new Promise((res) => setTimeout(res, 30));
    expect(connected.some((t) => t instanceof OriginBoundTransport)).toBe(false);
  });

  it("設定に無いサーバー（id が分からない）は不透明", async () => {
    cleanup();
    const r = render(
      <LocaleProvider>
        <McpAppPanel panel={{ ...PANEL, server: "unknown" }} />
      </LocaleProvider>,
    );
    await waitFor(() => expect(r.container.querySelector("iframe")).toBeTruthy());
    expect((r.container.querySelector("iframe") as HTMLIFrameElement).dataset.panelMode).toBe("opaque");
    expect(server.calls).toEqual([]);
  });

  it("自作の HTML（カスタムブロック）は、画面用 API に触れず不透明な枠のまま", async () => {
    const r = render(
      <LocaleProvider>
        <McpAppPanel panel={{ ...PANEL, server: "" }} htmlSource={{ html: "<p>x</p>" }} />
      </LocaleProvider>,
    );
    await waitFor(() => expect(r.container.querySelector("iframe")).toBeTruthy());
    const f = r.container.querySelector("iframe") as HTMLIFrameElement;
    expect(f.dataset.panelMode).toBe("opaque");
    expect(f.getAttribute("sandbox")).toBe(PANEL_SANDBOX);
    expect(server.calls).toEqual([]);
  });
});

describe("設定オフ・戻ったときの一言", () => {
  const note = (p: { container: HTMLElement }) => p.container.querySelector("[data-test=panelRestrictedNote]");

  it("設定で「画面を専用の場所で開く」をオフにしていたら、窓口（status）にも触れず不透明な枠。一言は出さない", async () => {
    settings.panelOrigin = false;
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    expect(p.iframe()!.dataset.panelMode).toBe("opaque");
    expect(server.calls).toEqual([]);
    expect(note(p)).toBeNull();
  });

  it("窓口が使えず戻ったら一言（理由つき）。最初から対象外（Windows・カスタムブロック）では出さない", async () => {
    server.available = false;
    const p = mount();
    await waitFor(() => expect(note(p)).toBeTruthy());
    expect(note(p)!.textContent).toContain("This panel is open with limits");
    expect(note(p)!.textContent).toContain("the panel service could not be opened");
    cleanup();
    platform.tauri = true;
    Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });
    const w = mount();
    await waitFor(() => expect(w.iframe()).toBeTruthy());
    expect(note(w)).toBeNull();
    cleanup();
    platform.tauri = false;
    const r = render(
      <LocaleProvider>
        <McpAppPanel panel={{ ...PANEL, server: "" }} htmlSource={{ html: "<p>x</p>" }} />
      </LocaleProvider>,
    );
    await waitFor(() => expect(r.container.querySelector("iframe")).toBeTruthy());
    expect(r.container.querySelector("[data-test=panelRestrictedNote]")).toBeNull();
  });

  it("時間切れ・origin 不一致・proof 不一致・同名サーバーで戻ったときも一言", async () => {
    // 時間切れ
    let p = mount();
    await waitFor(() => expect(note(p)).toBeTruthy(), { timeout: 2000 });
    expect(note(p)!.textContent).toContain("no reply");
    cleanup();
    // origin 不一致
    p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    sendReady(p.iframe()!, { origin: "null", proof: PROOF });
    await waitFor(() => expect(note(p)).toBeTruthy());
    expect(note(p)!.textContent).toContain("the check did not match");
    cleanup();
    // 同名サーバー
    settings.servers = [{ id: "a", name: "chem", enabled: true }, { id: "b", name: "chem", enabled: true }];
    p = mount();
    await waitFor(() => expect(note(p)).toBeTruthy());
    expect(note(p)!.textContent).toContain("several servers share this name");
  });
});

describe("デスクトップ版の起動直後（sidecar の待ち）と専用オリジンの枠", () => {
  it("sidecar が starting の間は register も nonce も取りに行かず、枠も出さない。ready で 1 回だけ登録し、専用オリジンの枠が新しい nonce で出る", async () => {
    platform.tauri = true;
    sidecar.status = "starting";
    const p = mount();
    await new Promise((r) => setTimeout(r, 40));
    expect(server.calls).toEqual([]);
    expect(p.iframe()).toBeNull();
    expect(p.container.textContent).toContain("Waiting for the backend to start");
    setSidecar("ready");
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    expect(server.calls).toEqual(["status", "register", "nonce"]);
    expect(p.iframe()!.dataset.panelMode).toBe("origin");
    expect(p.iframe()!.getAttribute("src")).toBe(`${originOf("abcdefghijklmnopqrstuvwxyz")}/?n=nonce-1-abcdefghijklmnop`);
  });

  it("ready の通知で、ready の来ない専用オリジンの枠を作り直すときは、新しい nonce を取り直す（古い nonce の枠は出さない）", async () => {
    platform.tauri = true;
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    const first = p.iframe()!.getAttribute("src");
    expect(first).toContain("nonce-1-");
    // 枠から ready が来ないまま、sidecar が一度落ちて ready に戻る
    setSidecar("failed");
    const srcs: string[] = [];
    const watch = new MutationObserver(() => {
      const f = p.iframe();
      if (f) srcs.push(f.getAttribute("src")!);
    });
    watch.observe(p.container, { childList: true, subtree: true, attributes: true });
    setSidecar("ready");
    await waitFor(() => expect(p.iframe()?.getAttribute("src")).toContain("nonce-2-"));
    watch.disconnect();
    expect(server.calls.filter((c) => c === "nonce").length).toBe(2);
    // 途中で、使い済みの nonce-1 の枠が出直していない
    expect(srcs.some((x) => x.includes("nonce-1-"))).toBe(false);
    expect(p.iframe()!.dataset.panelMode).toBe("origin");
  });

  it("ready が通った枠は、sidecar の ready の通知で作り直さない（専用オリジンの ready の判定と食い違わない）", async () => {
    platform.tauri = true;
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    const f = p.iframe()!;
    sendReady(f, { origin: originOf("abcdefghijklmnopqrstuvwxyz"), proof: PROOF });
    setSidecar("failed");
    setSidecar("ready");
    await new Promise((r) => setTimeout(r, 40));
    expect(p.iframe()).toBe(f);
    expect(server.calls.filter((c) => c === "nonce").length).toBe(1);
  });

  it("origin が合わない ready は「ready が届いた」にならない。不透明に戻したあとの枠は、不透明の ready で数える", async () => {
    platform.tauri = true;
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    sendReady(p.iframe()!, { origin: "null", proof: PROOF });
    await waitFor(() => expect(p.iframe()!.dataset.panelMode).toBe("opaque"));
    const f = p.iframe()!;
    sendReady(f, { origin: "null" });
    setSidecar("failed");
    setSidecar("ready");
    await new Promise((r) => setTimeout(r, 40));
    expect(p.iframe()).toBe(f);
  });
});

describe("落とした宣言・保存領域を消したとき", () => {
  it("落とした宣言があれば、枠の下に 1 行の注意を出す（重複だけなら出さない）", async () => {
    server.dropped = [
      { value: "https://10.0.0.1", reason: "ip-literal" },
      { value: "https://*.co.uk", reason: "public-suffix-wildcard" },
    ];
    const p = mount();
    await waitFor(() => expect(p.container.querySelector("[data-test=panelDroppedNote]")).toBeTruthy());
    const note = p.container.querySelector("[data-test=panelDroppedNote]")!.textContent!;
    // jsdom の言語は英語
    expect(note).toContain("Some declared addresses aren't used");
    expect(note).toContain("internal address");
    expect(note).toContain("too broad");
  });

  it("落とした宣言が無ければ注意は出ない", async () => {
    server.dropped = [{ value: "https://a.example.com", reason: "duplicate" }];
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    expect(p.container.querySelector("[data-test=panelDroppedNote]")).toBeNull();
  });

  it("画面の保存領域を消すと、開いている画面は新しい乱数のホストで作り直される", async () => {
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    const before = p.iframe()!.getAttribute("src");
    expect(before).toContain("abcdefghijklmnopqrstuvwxyz.localhost");
    let result: string | undefined;
    result = await clearPanelStorage("srv-id-1");
    // 掃除ページは jsdom では動かないので「画面からは見えなくした」側（掃除ページ自体は panel-origin-client.test.ts）
    expect(result).toBe("hidden");
    await waitFor(() => expect(p.iframe()?.getAttribute("src")).toContain("bcdefghijklmnopqrstuvwxyza.localhost"));
    expect(p.iframe()!.getAttribute("src")).not.toBe(before);
    expect(p.iframe()!.dataset.panelMode).toBe("origin");
  });

  it("消すときは、nonce の取得・rotate より先に、開いている画面の枠を外す（掃除ページが空にできるように）。済んだら新しい乱数で作り直す", async () => {
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    const frameAt: Record<string, boolean> = {};
    server.hook = (name) => {
      if (name === "nonce" || name === "rotate") frameAt[name] = p.iframe() !== null;
    };
    await clearPanelStorage("srv-id-1");
    expect(frameAt).toEqual({ nonce: false, rotate: false });
    await waitFor(() => expect(p.iframe()?.dataset.panelMode).toBe("origin"));
    expect(p.iframe()!.getAttribute("src")).toContain("bcdefghijklmnopqrstuvwxyza.localhost");
  });

  it("別のサーバーの保存領域を消しても、この画面は作り直さない", async () => {
    const p = mount();
    await waitFor(() => expect(p.iframe()).toBeTruthy());
    const before = p.iframe()!.getAttribute("src");
    // ready を届けておく。届かないと 80ms（PANEL_READY_TIMEOUT_MS）で不透明な枠に戻り、下の待ちと競う
    sendReady(p.iframe()!, { origin: originOf("abcdefghijklmnopqrstuvwxyz"), proof: PROOF });
    await waitFor(() => expect(connected.length).toBe(1));
    await clearPanelStorage("other-server");
    await new Promise((r) => setTimeout(r, 30));
    expect(p.iframe()!.getAttribute("src")).toBe(before);
  });
});
