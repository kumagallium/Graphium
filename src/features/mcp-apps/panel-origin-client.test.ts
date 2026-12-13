// @vitest-environment jsdom
// 画面の保存領域を消す: 掃除ページ（見えない枠）→ 完了を受けてから乱数を回す。時間切れ・失敗は乱数を回すだけ

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const platform = { tauri: false };
vi.mock("../../lib/platform", async (orig) => ({ ...(await orig<typeof import("../../lib/platform")>()), isTauri: () => platform.tauri }));
const enabled = vi.hoisted(() => ({ on: true }));
vi.mock("../settings/store", () => ({ getEnabledMcpServers: () => [{ id: "srv", name: "chem", enabled: true }], isPanelOriginEnabled: () => enabled.on }));

import { preparePanelOrigin, cleanupRemovedPanelStorage, clearPanelStorage, prunePanelOrigins, registerPanelClearHandler, runClearFrame } from "./panel-origin-client";
import { PANEL_CLEAR_DONE_TYPE } from "./panel-frame";

const ORIGIN = "http://abcdefghijklmnopqrstuvwxyz.localhost:29517";
const NONCE = "nonce-abcdefghijklmnop";
const PROOF = "p".repeat(43);

function lastFrame(): HTMLIFrameElement | null {
  const all = document.querySelectorAll("iframe");
  return (all[all.length - 1] as HTMLIFrameElement) ?? null;
}
function done(frame: HTMLIFrameElement, init: { origin?: string; proof?: unknown; ok?: boolean; source?: Window | null }) {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { type: PANEL_CLEAR_DONE_TYPE, ok: init.ok ?? true, proof: init.proof ?? PROOF },
      origin: init.origin ?? ORIGIN,
      source: init.source === undefined ? frame.contentWindow : init.source,
    }),
  );
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("runClearFrame", () => {
  it("見えない枠（sandbox は専用オリジン用の最小）で /clear?n= を開き、origin・proof・ok が合う完了だけ true", async () => {
    const p = runClearFrame(ORIGIN, NONCE, PROOF, 1000);
    const f = lastFrame()!;
    expect(f.getAttribute("src")).toBe(`${ORIGIN}/clear?n=${NONCE}`);
    expect(f.getAttribute("sandbox")!.split(" ").sort()).toEqual(["allow-same-origin", "allow-scripts"]);
    expect(f.style.visibility).toBe("hidden");
    done(f, {});
    expect(await p).toBe(true);
    // 終わったら枠を外す
    expect(document.querySelectorAll("iframe").length).toBe(0);
  });

  it("proof 違い・origin 違い・別の window・ok でない完了では true にならない（時間切れで false）", async () => {
    for (const bad of [{ proof: "x".repeat(43) }, { origin: "http://zyxwvutsrqponmlkjihgfedcba.localhost:29517" }, { origin: "null" }, { ok: false }, { source: window }]) {
      const p = runClearFrame(ORIGIN, NONCE, PROOF, 40);
      done(lastFrame()!, bad);
      expect(await p).toBe(false);
    }
  });

  it("形の悪いオリジン・nonce は枠を作らず false", async () => {
    expect(await runClearFrame("http://evil.example", NONCE, PROOF, 40)).toBe(false);
    expect(await runClearFrame(ORIGIN, "bad nonce", PROOF, 40)).toBe(false);
    expect(document.querySelectorAll("iframe").length).toBe(0);
  });
});

describe("clearPanelStorage", () => {
  let calls: string[];
  let rotated: boolean;
  let nonceOk: boolean;
  beforeEach(() => {
    platform.tauri = false;
    calls = [];
    rotated = true;
    nonceOk = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const name = String(url).split("/panel-origin/")[1];
        calls.push(name);
        const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
        if (name === "nonce") return nonceOk ? json({ available: true, nonce: NONCE, proof: PROOF, hostname: "x", origin: ORIGIN }) : json({ error: "Not registered" }, 404);
        if (name === "rotate") return json({ rotated });
        return json({}, 404);
      }),
    );
  });

  it("掃除の完了を受けてから乱数を回す（順序）。成功は cleared", async () => {
    const p = clearPanelStorage("srv");
    await vi.waitFor(() => expect(lastFrame()).toBeTruthy());
    // 完了を知らせる前に、まだ rotate は呼ばれていない
    expect(calls).toEqual(["nonce"]);
    done(lastFrame()!, {});
    expect(await p).toBe("cleared");
    expect(calls).toEqual(["nonce", "rotate"]);
  });

  it("掃除が完了しなかったら（時間切れ・一部失敗）、乱数を回すだけ（hidden）", async () => {
    const p = clearPanelStorage("srv");
    await vi.waitFor(() => expect(lastFrame()).toBeTruthy());
    // 完了が来ないまま 8 秒…は待てないので、枠を ok でない完了で閉じる
    done(lastFrame()!, { ok: false });
    expect(await p).toBe("hidden");
    expect(calls).toEqual(["nonce", "rotate"]);
  }, 15000);

  it("未登録（nonce が 404）なら枠を作らず rotate だけ。回すものが無ければ none", async () => {
    nonceOk = false;
    rotated = false;
    expect(await clearPanelStorage("srv")).toBe("none");
    expect(calls).toEqual(["nonce", "rotate"]);
    expect(document.querySelectorAll("iframe").length).toBe(0);
  });

  it("専用オリジンを使わない環境（Windows のデスクトップ）は掃除ページを開かず rotate だけ", async () => {
    platform.tauri = true;
    Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });
    expect(await clearPanelStorage("srv")).toBe("hidden");
    expect(calls).toEqual(["rotate"]);
    Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
  });

  it("順序: 画面を畳む → 掃除ページ → 完了を受けて rotate → 畳んだ画面を作り直す", async () => {
    const events: string[] = [];
    const off = registerPanelClearHandler({
      suspend: (id) => {
        events.push(`suspend:${id}`);
        return Promise.resolve();
      },
      resume: (id) => events.push(`resume:${id}`),
    });
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => {
      const name = String(url).split("/panel-origin/")[1];
      events.push(name);
      if (name === "nonce") return new Response(JSON.stringify({ available: true, nonce: NONCE, proof: PROOF, origin: ORIGIN }));
      return new Response(JSON.stringify({ rotated: true }));
    });
    const p = clearPanelStorage("srv");
    await vi.waitFor(() => expect(lastFrame()).toBeTruthy());
    events.push("frame");
    done(lastFrame()!, {});
    expect(await p).toBe("cleared");
    off();
    expect(events).toEqual(["suspend:srv", "nonce", "frame", "rotate", "resume:srv"]);
  });

  it("rotate が失敗しても、畳んだ画面は作り直す（resume は必ず呼ぶ）", async () => {
    nonceOk = false;
    const resume = vi.fn();
    const off = registerPanelClearHandler({ suspend: () => Promise.resolve(), resume });
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async () => new Response("x", { status: 500 }));
    expect(await clearPanelStorage("srv")).toBe("failed");
    off();
    expect(resume).toHaveBeenCalledWith("srv");
  });

  it("専用オリジンを使わない環境は、画面を畳まない・掃除ページも開かない", async () => {
    platform.tauri = true;
    Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });
    const suspend = vi.fn();
    const off = registerPanelClearHandler({ suspend, resume: vi.fn() });
    await clearPanelStorage("srv");
    off();
    expect(suspend).not.toHaveBeenCalled();
    expect(calls).toEqual(["rotate"]);
    Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
  });

  it("サーバーを消すとき: 画面を畳む → 掃除ページ → prune（残る id）→ 作り直し。Windows は prune だけ", async () => {
    const events: string[] = [];
    const off = registerPanelClearHandler({
      suspend: (id) => {
        events.push(`suspend:${id}`);
        return Promise.resolve();
      },
      resume: (id) => events.push(`resume:${id}`),
    });
    const bodies: unknown[] = [];
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string, init: { body: string }) => {
      const name = String(url).split("/panel-origin/")[1];
      events.push(name);
      bodies.push(JSON.parse(init.body));
      if (name === "nonce") return new Response(JSON.stringify({ available: true, nonce: NONCE, proof: PROOF, origin: ORIGIN }));
      return new Response("{}");
    });
    const p = cleanupRemovedPanelStorage(["gone"], ["keep"]);
    await vi.waitFor(() => expect(lastFrame()).toBeTruthy());
    events.push("frame");
    done(lastFrame()!, {});
    await p;
    expect(events).toEqual(["suspend:gone", "nonce", "frame", "prune", "resume:gone"]);
    expect(bodies[bodies.length - 1]).toEqual({ serverIds: ["keep"] });
    // 最後の 1 台なら all: true
    events.length = 0;
    platform.tauri = true;
    Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });
    await cleanupRemovedPanelStorage(["gone"], []);
    off();
    expect(events).toEqual(["prune"]);
    expect(bodies[bodies.length - 1]).toEqual({ serverIds: [], all: true });
    Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
  });

  it("rotate が失敗したら failed", async () => {
    nonceOk = false;
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async () => new Response("x", { status: 500 }));
    expect(await clearPanelStorage("srv")).toBe("failed");
  });
});

describe("prunePanelOrigins", () => {
  it("残る id の一覧で頼む。空（最後の 1 台）のときだけ all: true", async () => {
    const f = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", f);
    await prunePanelOrigins(["a", "b"]);
    await prunePanelOrigins([]);
    const bodies = f.mock.calls.map((c) => JSON.parse((c as unknown as [string, { body: string }])[1].body));
    expect(bodies).toEqual([{ serverIds: ["a", "b"] }, { serverIds: [], all: true }]);
  });
});

describe("preparePanelOrigin: 設定オフ", () => {
  it("オフなら窓口（status）に触れず、disabled-by-setting で返す", async () => {
    enabled.on = false;
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const r = await preparePanelOrigin({ serverName: "chem", declaration: undefined });
    enabled.on = true;
    expect(r).toEqual({ ok: false, reason: "disabled-by-setting" });
    expect(f).not.toHaveBeenCalled();
  });
});
