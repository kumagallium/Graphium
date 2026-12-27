// 拡張機能は、相手が合言葉を知っていると確かめられたときだけ、合言葉とクリップを送る

import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach, vi } from "vitest";

const TOKEN = "t".repeat(43);
const CLIP = { url: "https://example.com/a", title: "題", text: "選んだ文", kind: "selection" };

type Sent = { url: string; headers: Record<string, string>; body?: string };
type Server = "genuine" | "no-proof" | "wrong-proof" | "other-token" | "down";

/** 127.0.0.1 の相手と chrome を差し替えて background.js を読み込み、onStartup を発火する */
async function start(server: Server) {
  const store: Record<string, unknown> = { pairingCode: `3001.${TOKEN}`, clipQueue: [CLIP] };
  const sent: Sent[] = [];
  let onStartup = () => {};
  const listener = { addListener: () => {} };
  vi.stubGlobal("chrome", {
    i18n: { getMessage: (k: string) => k },
    contextMenus: { onClicked: listener },
    commands: { onCommand: listener },
    action: { onClicked: listener, setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
    runtime: {
      id: "x",
      onInstalled: listener,
      onMessage: listener,
      onStartup: { addListener: (f: () => void) => (onStartup = f) },
      openOptionsPage() {},
    },
    storage: {
      local: {
        get: async (k: string) => ({ [k]: store[k] }),
        set: async (v: Record<string, unknown>) => void Object.assign(store, v),
      },
    },
  });
  vi.stubGlobal("fetch", async (url: string, init: { headers?: Record<string, string>; body?: string } = {}) => {
    sent.push({ url, headers: init.headers ?? {}, body: init.body });
    if (server === "down") throw new TypeError("connection refused");
    if (url.includes("/api/clip/proof")) {
      const nonce = new URL(url).searchParams.get("nonce")!;
      if (server === "no-proof") return new Response("not found", { status: 404 });
      if (server === "wrong-proof") return Response.json({ proof: "0".repeat(64) });
      const key = server === "genuine" ? TOKEN : "u".repeat(43);
      return Response.json({ proof: createHmac("sha256", key).update(`graphium-clip-proof:${nonce}`).digest("hex") });
    }
    return new Response("{}", { status: 201 });
  });
  vi.resetModules();
  // @ts-expect-error 素の JS（型宣言なし）
  const background = await import("./background.js");
  onStartup();
  // 起動時の送信と同じ直列の列に並ぶので、これが返れば終わっている
  const result = (await background.flushQueue()) as { sent: number; status: string };
  return { sent, result, queue: store.clipQueue as unknown[] };
}

afterEach(() => vi.unstubAllGlobals());

describe("確かめられなかったときの案内", () => {
  it.each([
    ["ja", "Graphium を起動してから"],
    ["en", "Start Graphium, then"],
  ])("%s はつなぎ直す前に Graphium の起動を促す", (lang, phrase) => {
    const messages = JSON.parse(readFileSync(new URL(`./_locales/${lang}/messages.json`, import.meta.url), "utf8"));
    expect(messages.titleUnverified.message).toContain(phrase);
    expect(messages.optUnverified.message).toContain(phrase);
  });
});

describe("送る前の相手の確認", () => {
  it("証明が合う相手には、合言葉と中身を送ってキューを空にする", async () => {
    const { sent, queue } = await start("genuine");
    const posts = sent.filter((s) => s.body !== undefined);
    expect(posts).toHaveLength(1);
    expect(posts[0].headers["X-Graphium-Clip-Token"]).toBe(TOKEN);
    expect(JSON.parse(posts[0].body!)).toEqual(CLIP);
    expect(queue).toHaveLength(0);
    // 確認の要求には合言葉も中身も載せない
    expect(sent[0].url).toContain("/api/clip/proof?nonce=");
    expect(sent[0].headers).toEqual({});
  });

  it.each([
    ["no-proof", "outdated"],
    ["wrong-proof", "mismatch"],
    ["other-token", "mismatch"],
    ["down", "unreachable"],
  ] as const)("%s の相手には何も渡さず、キューに残す", async (server, status) => {
    const { sent, result, queue } = await start(server);
    expect(result).toEqual({ sent: 0, status });
    expect(queue).toEqual([CLIP]);
    expect(sent.length).toBeGreaterThan(0);
    for (const s of sent) {
      expect(s.url).toContain("/api/clip/proof?nonce=");
      expect(JSON.stringify(s)).not.toContain(TOKEN);
      expect(JSON.stringify(s)).not.toContain(CLIP.text);
    }
  });
});
