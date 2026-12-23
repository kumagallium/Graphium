import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelConfig } from "../config/models";
import { capInputBudget, clearModelCapacityCache, getModelCapacity, inputBudgetForContext, learnContextFromError } from "./model-capacity";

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

  it("既知のクラウドのホストには問い合わせない", async () => {
    for (const apiBase of [
      "https://api.openai.com/v1",
      "https://api.anthropic.com/v1",
      "https://generativelanguage.googleapis.com/v1beta/openai",
      "https://openrouter.ai/api/v1",
      "https://api.groq.com/openai/v1",
      "https://api.mistral.ai/v1",
      "https://api.together.xyz/v1",
      "https://api.deepseek.com/v1",
      "https://api.x.ai/v1",
      "https://my-res.openai.azure.com/openai/v1",
      "https://api.ai.sakura.ad.jp/v1",
      "https://api.fireworks.ai/inference/v1",
      "https://api.cohere.com/v2",
      "https://user:pw@api.openai.com/v1", // user@host 形式でもホストは api.openai.com
    ]) {
      const f = vi.fn();
      expect(await getModelCapacity(cfg({ apiBase, provider: "openai" }), f as unknown as typeof fetch), apiBase).toEqual({});
      expect(f, apiBase).not.toHaveBeenCalled();
    }
  });

  it("クラウド以外（自前ドメイン・*.ts.net・LAN・localhost など）は問い合わせる。宛先はその apiBase の origin だけ", async () => {
    for (const [apiBase, origin] of [
      ["http://localhost:8080/v1", "http://localhost:8080"],
      ["http://192.168.1.5:8080/v1", "http://192.168.1.5:8080"],
      ["https://box.tail1234.ts.net/v1", "https://box.tail1234.ts.net"],
      ["https://llm.example.org/v1", "https://llm.example.org"],
      ["https://api.openai.com.evil.com/v1", "https://api.openai.com.evil.com"],
      ["https://user:pw@llm.example.org:8443/v1", "https://llm.example.org:8443"],
    ]) {
      clearModelCapacityCache();
      const f = vi.fn(async () => json({ default_generation_settings: { n_ctx: 32768 }, total_slots: 1 }));
      expect(await getModelCapacity(cfg({ apiBase }), f as unknown as typeof fetch), apiBase).toEqual({ contextTokens: 32768, parallel: 1 });
      const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
      expect(url, apiBase).toBe(`${origin}/props`);
      expect(init.redirect).toBe("error");
    }
  });

  it("失敗の文から学んだ値は、問い合わせないクラウドのホストでも使う", async () => {
    const c = cfg({ apiBase: "https://api.openai.com/v1", provider: "openai" });
    const f = vi.fn();
    expect(await getModelCapacity(c, f as unknown as typeof fetch)).toEqual({});
    learnContextFromError(c, new Error("request (40000 tokens) exceeds the available context size (32768 tokens)"));
    expect(await getModelCapacity(c, f as unknown as typeof fetch)).toEqual({ contextTokens: 32768 });
    expect(f).not.toHaveBeenCalled();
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

describe("inputBudgetForContext・capInputBudget", () => {
  it("枠が分からなければ無制限・既定のまま", () => {
    expect(inputBudgetForContext(undefined)).toBe(Number.POSITIVE_INFINITY);
    expect(capInputBudget(72_000, undefined)).toBe(72_000);
  });
  it("枠ごとの予算（4,096・8,192・32,768・131,072）。余白より小さい枠でも 0 未満にならない", () => {
    expect(capInputBudget(72_000, 4096)).toBe(0);
    expect(inputBudgetForContext(1000)).toBe(0);
    expect(capInputBudget(72_000, 8192)).toBe(Math.floor((8192 - 4096) * 0.7 * 0.9)); // 2,580
    expect(capInputBudget(72_000, 32768)).toBe(18_063);
    expect(capInputBudget(72_000, 131_072)).toBe(72_000);
  });
});
