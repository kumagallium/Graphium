import { describe, expect, it } from "vitest";
import { askWithCutOffRetry, cutOffRetryEffort, reducedThinkingRetryEffort, shortThinkingEffort } from "./short-thinking.js";

const m = (modelId: string, apiBase: string | null = "https://api.example.com/v1", provider = "openai-compatible") =>
  ({ provider, modelId, apiBase }) as never;

describe("shortThinkingEffort", () => {
  it("確かめたモデルにだけ、効いた指定を返す", () => {
    expect(shortThinkingEffort(m("preview/DeepSeek-V4.1-Flash-1017"))).toBe("none");
    expect(shortThinkingEffort(m("preview/GLM-5.3-Flash"))).toBe("low");
    expect(shortThinkingEffort(m("glm-5.3-flash", "https://api.example.com/v1", "openai"))).toBe("low");
  });
  it("確かめていないモデルには送らない（同じ系列でも広げない）", () => {
    for (const id of ["deepseek-r1", "glm-5.3", "gpt-oss-120b", "preview/Kimi-K2.7-Code", "gemma-4-31B-it"]) {
      expect(shortThinkingEffort(m(id))).toBeUndefined();
    }
  });
  it("手元のサーバーと、ほかのプロバイダーには送らない", () => {
    expect(shortThinkingEffort(m("glm-5.3-flash", "http://localhost:1234/v1"))).toBeUndefined();
    expect(shortThinkingEffort(m("glm-5.3-flash", "http://192.168.1.5:1234/v1"))).toBeUndefined();
    expect(shortThinkingEffort(m("glm-5.3-flash", null))).toBeUndefined();
    expect(shortThinkingEffort(m("glm-5.3-flash", "https://api.example.com/v1", "anthropic"))).toBeUndefined();
    expect(shortThinkingEffort(undefined)).toBeUndefined();
  });
});

describe("cutOffRetryEffort", () => {
  it("考えずに答えさせても形の合う答えが返ると確かめたモデルにだけ、やり直しの指定を返す", () => {
    expect(cutOffRetryEffort(m("preview/Qwen3.6-35B-A3B"))).toBe("none");
    for (const id of ["preview/Kimi-K2.7-Code", "preview/GLM-5.3-Flash", "gemma-4-31B-it", "preview/Qwen3-VL-30B-A3B-Instruct"]) {
      expect(cutOffRetryEffort(m(id))).toBeUndefined();
    }
  });
  it("手元のサーバーと、ほかのプロバイダーではやり直さない", () => {
    expect(cutOffRetryEffort(m("qwen3.6-35b-a3b", "http://localhost:1234/v1"))).toBeUndefined();
    expect(cutOffRetryEffort(m("qwen3.6-35b-a3b", null))).toBeUndefined();
    expect(cutOffRetryEffort(m("qwen3.6-35b-a3b", "https://api.example.com/v1", "anthropic"))).toBeUndefined();
    expect(cutOffRetryEffort(undefined)).toBeUndefined();
  });
});

describe("reducedThinkingRetryEffort（上限で切れたときのやり直し）", () => {
  const cloud = (modelId: string) => ({ provider: "openai-compatible" as const, modelId, apiBase: "https://api.example.com/v1" });

  it("確かめてあるモデルは考えない指定、ほかのクラウドのモデルは少なめに考える指定", () => {
    expect(reducedThinkingRetryEffort(cloud("preview/Qwen3.6-35B-A3B"), undefined)).toBe("none");
    expect(reducedThinkingRetryEffort(cloud("gpt-oss-120b"), undefined)).toBe("low");
  });

  it("1 回目と同じ指定になるなら、やり直さない", () => {
    expect(reducedThinkingRetryEffort(cloud("preview/GLM-5.3-Flash"), "low")).toBeUndefined();
    expect(reducedThinkingRetryEffort(cloud("preview/DeepSeek-V4.1-Flash-1017"), "none")).toBe("low");
  });

  it("手元のモデルと Anthropic には送らない", () => {
    expect(reducedThinkingRetryEffort({ provider: "openai-compatible", modelId: "qwen3.6", apiBase: "http://localhost:11434/v1" }, undefined)).toBeUndefined();
    expect(reducedThinkingRetryEffort({ provider: "anthropic", modelId: "claude-opus-5-6", apiBase: "https://api.anthropic.com" }, undefined)).toBeUndefined();
    expect(reducedThinkingRetryEffort(null, undefined)).toBeUndefined();
  });
});

describe("askWithCutOffRetry", () => {
  const cloud = { provider: "openai-compatible" as const, modelId: "some-model", apiBase: "https://api.example.com/v1" };

  it("切れなければ 1 回で返す", async () => {
    const seen: unknown[] = [];
    const r = await askWithCutOffRetry(cloud, undefined, async (e) => { seen.push(e); return { finishReason: "stop" }; });
    expect(seen).toEqual([undefined]);
    expect(r).toMatchObject({ retried: false, effort: undefined });
  });

  it("切れたら考える量を抑えて 1 回だけやり直し、使った指定を返す", async () => {
    const seen: unknown[] = [];
    const r = await askWithCutOffRetry(cloud, undefined, async (e) => { seen.push(e); return { finishReason: "length" }; });
    expect(seen).toEqual([undefined, "low"]);
    expect(r).toMatchObject({ retried: true, effort: "low", result: { finishReason: "length" } });
  });

  it("続く呼び出しに前の指定を渡すと、同じ指定ではやり直さない", async () => {
    const seen: unknown[] = [];
    await askWithCutOffRetry(cloud, "low", async (e) => { seen.push(e); return { finishReason: "length" }; });
    expect(seen).toEqual(["low"]);
  });
});
