// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchInProcess, isApiTarget, isInProcessApiTarget, withApiAuth } from "./api-auth-fetch";
import { canShowAppPanels, sandboxSrc } from "../features/mcp-apps/sandbox";
import { pythonSandboxSrc } from "../features/python-block/python";
import { getInProcessBackend, setInProcessBackend } from "./in-process-backend";
import { apiBase, backendOrigin } from "./platform";

describe("同じプロセスのバックエンド", () => {
  const base = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("network"));
  beforeEach(() => base.mockClear());
  afterEach(() => {
    setInProcessBackend(null);
    localStorage.clear();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("登録が無ければ、これまでどおり回線に出す", async () => {
    expect(getInProcessBackend()).toBeNull();
    const f = withApiAuth(base as unknown as typeof fetch);
    expect(await (await f("/api/health")).text()).toBe("network");
    expect(base).toHaveBeenCalledTimes(1);
  });

  it("登録があれば、API への要求は回線に出さず直接呼ぶ（メソッド・ヘッダー・本文が届く）", async () => {
    const seen: Request[] = [];
    setInProcessBackend(async (req) => {
      seen.push(req.clone());
      return new Response(JSON.stringify({ echo: await req.text() }), { status: 201, headers: { "content-type": "application/json" } });
    });
    const f = withApiAuth(base as unknown as typeof fetch);
    const res = await f(`${apiBase()}/agent/run`, { method: "POST", headers: { "X-Test": "1" }, body: "hello" });
    expect(base).not.toHaveBeenCalled();
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ echo: "hello" });
    expect(seen[0].method).toBe("POST");
    expect(seen[0].headers.get("x-test")).toBe("1");
    // 相対 URL は画面のオリジンで絶対 URL になる
    expect(seen[0].url).toBe(`${location.origin}/api/agent/run`);
  });

  it("URL・Request でも届く", async () => {
    const urls: string[] = [];
    setInProcessBackend((req) => {
      urls.push(new URL(req.url).pathname);
      return new Response("ok");
    });
    const f = withApiAuth(base as unknown as typeof fetch);
    await f(new URL("/api/models", location.origin));
    await f(new Request(new URL("/api/health", location.origin)));
    expect(urls).toEqual(["/api/models", "/api/health"]);
    expect(base).not.toHaveBeenCalled();
  });

  it("API 以外（ほかのオリジン・/api 以外の道）は素通しで、バックエンドには渡さない", async () => {
    const backend = vi.fn(() => new Response("in-process"));
    setInProcessBackend(backend);
    const f = withApiAuth(base as unknown as typeof fetch);
    await f("https://example.com/api/x");
    await f("/not-api/x");
    await f("//example.com/api/x");
    expect(backend).not.toHaveBeenCalled();
    expect(base).toHaveBeenCalledTimes(3);
  });

  it("合言葉は付けない（待ち受けが無いので要らない）", async () => {
    localStorage.setItem("graphium_server_token", "secret-token");
    let token: string | null = "unset";
    setInProcessBackend((req) => {
      token = req.headers.get("x-graphium-token");
      return new Response("ok");
    });
    await withApiAuth(base as unknown as typeof fetch)("/api/x");
    expect(token).toBeNull();
  });

  it("デスクトップ版の判定が真でも、登録があればそちらが先（sidecar の確認も合言葉も通らない）", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    expect(backendOrigin()).toBe("http://127.0.0.1:3001");
    setInProcessBackend(() => new Response("in-process"));
    expect(backendOrigin()).toBe("");
    expect(apiBase()).toBe("/api");
    expect(isApiTarget("/api/x")).toBe(true);
    expect(isApiTarget("http://127.0.0.1:3001/api/x")).toBe(false);
    const res = await withApiAuth(base as unknown as typeof fetch)(`${apiBase()}/health`);
    expect(await res.text()).toBe("in-process");
    expect(base).not.toHaveBeenCalled();
  });

  it("取り消し: 呼ぶ前に取り消し済みなら呼ばない・待っている間の取り消しで打ち切る・合図はバックエンドにも届く", async () => {
    const backend = vi.fn(() => new Response("ok"));
    const done = new AbortController();
    done.abort();
    await expect(dispatchInProcess(backend, "/api/x", { signal: done.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(backend).not.toHaveBeenCalled();

    const ac = new AbortController();
    let inner: AbortSignal | null = null;
    const pending = dispatchInProcess(
      (req) => {
        inner = req.signal;
        return new Promise<Response>(() => {});
      },
      "/api/x",
      { signal: ac.signal },
    );
    await vi.waitFor(() => expect(inner).not.toBeNull());
    ac.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect((inner as AbortSignal | null)?.aborted).toBe(true);
  });

  it("登録が無いデスクトップ版の宛先は、これまでと同じ（sidecar）", () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    expect(apiBase()).toBe("http://127.0.0.1:3001/api");
    expect(sandboxSrc()).toBe("http://127.0.0.1:3001/mcp-app-sandbox");
    expect(sandboxSrc({ connectDomains: ["https://a.example.com"] })).toBe(
      "http://127.0.0.1:3001/mcp-app-sandbox?connect=https%3A%2F%2Fa.example.com",
    );
    expect(pythonSandboxSrc()).toBe("http://127.0.0.1:3001/python-sandbox");
  });

  it("同じプロセスで動くときは、隔離ページの枠を出さない（アプリ自身のオリジンに解決される URL を作らない）", () => {
    expect(canShowAppPanels()).toBe(true);
    setInProcessBackend(async () => new Response("in-process"));
    expect(canShowAppPanels()).toBe(false);
    expect(sandboxSrc()).toBe("about:blank");
    expect(sandboxSrc({ connectDomains: ["https://a.example.com"], resourceDomains: ["https://r.example.com"] })).toBe("about:blank");
    expect(pythonSandboxSrc()).toBe("about:blank");
  });

  it("画面のオリジンが tauri://localhost でも、/api/ は渡す先になる（isApiTarget は外す）", () => {
    const o = "tauri://localhost";
    expect(isInProcessApiTarget("/api/x", o)).toBe(true);
    expect(isInProcessApiTarget("tauri://localhost/api/x", o)).toBe(true);
    expect(isInProcessApiTarget("/apix/x", o)).toBe(false);
    expect(isInProcessApiTarget("//example.com/api/x", o)).toBe(false);
    expect(isInProcessApiTarget("https://localhost/api/x", o)).toBe(false);
    expect(isInProcessApiTarget("tauri://other/api/x", o)).toBe(false);
    expect(isInProcessApiTarget("http://127.0.0.1:3001/api/x", o)).toBe(false);
    // http のオリジンではポートまで比べる
    expect(isInProcessApiTarget("http://tauri.localhost/api/x", "http://tauri.localhost")).toBe(true);
    expect(isInProcessApiTarget("http://tauri.localhost:8080/api/x", "http://tauri.localhost")).toBe(false);
  });

  it("応答を返したあとの取り消しで、本文の読み取りが落ち、バックエンドの流れも止まる", async () => {
    const ac = new AbortController();
    let cancelled = false;
    const res = await dispatchInProcess(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(new TextEncoder().encode('{"type":"run"}\n'));
            },
            cancel() {
              cancelled = true;
            },
          }),
          { status: 200, headers: { "content-type": "application/x-ndjson" } },
        ),
      "/api/agent/run",
      { method: "POST", signal: ac.signal },
    );
    expect(res.headers.get("content-type")).toBe("application/x-ndjson");
    const reader = res.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    const next = reader.read();
    ac.abort();
    await expect(next).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(cancelled).toBe(true));
  });

  it("バックエンドが非同期に失敗しても TypeError・Request と init を一緒に渡せる", async () => {
    await expect(dispatchInProcess(async () => Promise.reject(new Error("late")), "/api/x")).rejects.toBeInstanceOf(TypeError);
    let seen: Request | null = null;
    await dispatchInProcess(
      (req) => {
        seen = req;
        return new Response(null, { status: 204 });
      },
      new Request(new URL("/api/x", location.origin), { method: "POST", body: "a" }),
      { headers: { "X-More": "1" } },
    );
    expect((seen as Request | null)?.method).toBe("POST");
    expect((seen as Request | null)?.headers.get("x-more")).toBe("1");
  });

  it("バックエンドが投げたら、つながらないときと同じ TypeError にする", async () => {
    const boom = new Error("boom");
    const p = dispatchInProcess(() => {
      throw boom;
    }, "/api/x");
    await expect(p).rejects.toBeInstanceOf(TypeError);
    await expect(p).rejects.toMatchObject({ cause: boom });
  });

  it("流れてくる応答（NDJSON）をそのまま読める", async () => {
    setInProcessBackend(() => {
      const enc = new TextEncoder();
      const lines = ['{"type":"run"}\n', '{"type":"result"}\n'];
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(c) {
            const next = lines.shift();
            if (next) c.enqueue(enc.encode(next));
            else c.close();
          },
        }),
      );
    });
    const res = await withApiAuth(base as unknown as typeof fetch)("/api/agent/run", { method: "POST" });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
    }
    expect(text.trim().split("\n")).toHaveLength(2);
  });
});

describe("バックエンドの宛先は platform.ts だけが知っている", () => {
  it("src（server を除く）に sidecar の宛先の直書きが無い", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join, relative } = await import("node:path");
    const root = join(process.cwd(), "src");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const rel = relative(root, full);
        if (statSync(full).isDirectory()) {
          if (rel === "server") continue;
          walk(full);
          continue;
        }
        if (!/\.tsx?$/.test(name) || /\.(test|stories)\.tsx?$/.test(name)) continue;
        if (rel === join("lib", "platform.ts")) continue;
        // コメントの中の説明は対象にしない: 文字列の頭（引用符の直後）に宛先があるものだけ拾う
        if (/["'`]https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):3001/.test(readFileSync(full, "utf8"))) hits.push(rel);
      }
    };
    walk(root);
    expect(hits).toEqual([]);
  });
});
