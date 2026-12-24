import { describe, expect, it } from "vitest";
import { cutOffRetryEffort, shortThinkingEffort } from "./short-thinking.js";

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
