import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelConfig } from "../config/models";
import { clearModelCapacityCache, getModelCapacity, learnContextFromError } from "./model-capacity";

const cfg = (over: Partial<ModelConfig> = {}): ModelConfig => ({
  id: "m1",
  name: "local",
  provider: "openai-compatible",
  modelId: "gpt-oss",
  apiKey: "secret",
  apiBase: "http://lab.local:8080/v1",
  createdAt: "2026-12-22T00:00:00Z",
  ...over,
});

const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

beforeEach(() => clearModelCapacityCache());

describe("getModelCapacity", () => {
  it("llama.cpp の /props から 1 枠の文脈長と枠数を読む（鍵つき・リダイレクトを追わない）", async () => {
    const f = vi.fn(async () => json({ default_generation_settings: { n_ctx: 32768 }, total_slots: 2 }));
    const cap = await getModelCapacity(cfg(), f as unknown as typeof fetch);
    expect(cap).toEqual({ contextTokens: 32768, parallel: 2 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://lab.local:8080/props");
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret");
    expect(init.signal).toBeDefined();
  });

  it("正の整数でない値は読まない", async () => {
    const f = vi.fn(async () => json({ default_generation_settings: { n_ctx: 0 }, total_slots: "2" }));
    expect(await getModelCapacity(cfg(), f as unknown as typeof fetch)).toEqual({});
  });

  it("非 200・JSON でない・通信失敗は空", async () => {
    expect(await getModelCapacity(cfg(), (async () => json({}, 404)) as unknown as typeof fetch)).toEqual({});
    clearModelCapacityCache();
    const bad = (async () => ({ ok: true, status: 200, json: async () => { throw new Error("x"); } }) as unknown as Response);
    expect(await getModelCapacity(cfg(), bad as unknown as typeof fetch)).toEqual({});
    clearModelCapacityCache();
    expect(await getModelCapacity(cfg(), (async () => { throw new Error("down"); }) as unknown as typeof fetch)).toEqual({});
  });

  it("/props が取れなければ LM Studio の読み込み中の文脈長を試す", async () => {
    const f = vi.fn(async (url: string) =>
      String(url).endsWith("/props")
        ? json({}, 404)
        : json({ data: [{ id: "gpt-oss", state: "loaded", loaded_context_length: 16000 }] }),
    );
    expect(await getModelCapacity(cfg(), f as unknown as typeof fetch)).toEqual({ contextTokens: 16000 });
  });

  it("apiBase の無い・OpenAI 互換でないプロバイダは調べない", async () => {
    const f = vi.fn();
    expect(await getModelCapacity(cfg({ provider: "anthropic" }), f as unknown as typeof fetch)).toEqual({});
    expect(await getModelCapacity(cfg({ apiBase: null }), f as unknown as typeof fetch)).toEqual({});
    expect(f).not.toHaveBeenCalled();
  });

  it("結果（空も）を覚え、2 回目は問い合わせない", async () => {
    const f = vi.fn(async () => json({}, 500));
    await getModelCapacity(cfg(), f as unknown as typeof fetch);
    const calls = f.mock.calls.length;
    await getModelCapacity(cfg(), f as unknown as typeof fetch);
    expect(f.mock.calls.length).toBe(calls);
  });
});

describe("learnContextFromError", () => {
  it("request ... exceeds の文から送った量と枠を読み、枠を覚え直す（同時数は保つ）", async () => {
    const f = vi.fn(async () => json({ total_slots: 2 }));
    await getModelCapacity(cfg(), f as unknown as typeof fetch);
    const err = Object.assign(new Error("Bad Request"), {
      responseBody: '{"error":{"message":"request (41234 tokens) exceeds the available context size (32768 tokens), try increasing it"}}',
    });
    expect(learnContextFromError(cfg(), err)).toEqual({ promptTokens: 41234, contextTokens: 32768 });
    expect(await getModelCapacity(cfg(), f as unknown as typeof fetch)).toEqual({ contextTokens: 32768, parallel: 2 });
  });

  it("input ... is larger の文も読む。読めなければ null", () => {
    expect(learnContextFromError(cfg(), new Error("input (9000 tokens) is larger than the max context size (8192 tokens)"))).toEqual({
      promptTokens: 9000,
      contextTokens: 8192,
    });
    expect(learnContextFromError(cfg(), new Error("something else"))).toBeNull();
  });
});
