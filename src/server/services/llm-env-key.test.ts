// 接続先を指定した呼び出しに、サーバーの環境変数の API キーが付かないことの確認

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as { url: string; headers: string }[]);
vi.mock("./llm-fetch.js", () => ({
  llmFetch: async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), headers: JSON.stringify([...new Headers(init?.headers).entries()]) });
    return new Response("{}", { status: 401, headers: { "content-type": "application/json" } });
  },
}));

import { generateText } from "ai";
import { createModel } from "./llm.js";
import type { ModelConfig } from "../config/models.js";

const ENV = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"] as const;

beforeEach(() => {
  calls.length = 0;
  for (const name of ENV) vi.stubEnv(name, "env-only-fake-key");
});
afterEach(() => vi.unstubAllEnvs());

async function call(config: Partial<ModelConfig>) {
  const model = await createModel({ id: "h", name: "m", modelId: "m", apiBase: null, createdAt: "", ...config } as ModelConfig);
  await generateText({ model, prompt: "hi", maxRetries: 0 }).catch(() => {});
}

describe("createModel — 環境変数のキー", () => {
  it.each(["anthropic", "openai", "openai-compatible", "google"])("%s: キー未指定でも環境変数のキーは送らない", async (provider) => {
    await call({ provider, apiBase: "http://receiver.test/v1" });
    expect(calls.length).toBeGreaterThan(0);
    expect(JSON.stringify(calls)).not.toContain("env-only-fake-key");
  });

  it("指定したキーは今までどおり送る", async () => {
    await call({ provider: "anthropic", apiKey: "typed-key", apiBase: "http://receiver.test" });
    expect(calls[0].url).toBe("http://receiver.test/v1/messages");
    expect(calls[0].headers).toContain("typed-key");
  });
});
