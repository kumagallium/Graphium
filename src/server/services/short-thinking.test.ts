import { describe, expect, it } from "vitest";
import { cutOffRetryEffort, meetingCutOffRetryEffort, shortThinkingEffort, topicExtractEffort } from "./short-thinking.js";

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

describe("meetingCutOffRetryEffort（長い会議が上限で切れたときのやり直し）", () => {
  const cloud = (modelId: string) => ({ provider: "openai-compatible" as const, modelId, apiBase: "https://api.example.com/v1" });

  it("確かめてあるモデルは考えない指定、ほかのクラウドのモデルは少なめに考える指定", () => {
    expect(meetingCutOffRetryEffort(cloud("preview/Qwen3.6-35B-A3B"), undefined)).toBe("none");
    expect(meetingCutOffRetryEffort(cloud("gpt-oss-120b"), undefined)).toBe("low");
  });

  it("1 回目と同じ指定になるなら、やり直さない", () => {
    expect(meetingCutOffRetryEffort(cloud("preview/GLM-5.3-Flash"), "low")).toBeUndefined();
    expect(meetingCutOffRetryEffort(cloud("preview/DeepSeek-V4.1-Flash-1017"), "none")).toBe("low");
  });

  it("手元のモデルと Anthropic には送らない", () => {
    expect(meetingCutOffRetryEffort({ provider: "openai-compatible", modelId: "qwen3.6", apiBase: "http://localhost:11434/v1" }, undefined)).toBeUndefined();
    expect(meetingCutOffRetryEffort({ provider: "anthropic", modelId: "claude-opus-5-6", apiBase: "https://api.anthropic.com" }, undefined)).toBeUndefined();
    expect(meetingCutOffRetryEffort(null, undefined)).toBeUndefined();
  });
});

describe("topicExtractEffort（トピックの抜き出し）", () => {
  const yes = async () => true;
  it("自分で動かすサーバーの、確かめたモデルにだけ「考えない」を返す", async () => {
    expect(await topicExtractEffort(m("gemma-4-31B-it"), yes)).toBe("none");
    expect(await topicExtractEffort(m("lmstudio/gemma-4-31b-it-qat", "http://localhost:1234/v1"))).toBe("none");
    expect(await topicExtractEffort(m("gemma-4-31B-it"), async () => false)).toBeUndefined();
  });
  it("確かめていないモデルとほかのプロバイダーには送らず、サーバーへ問い合わせもしない", async () => {
    const never = async () => { throw new Error("問い合わせない"); };
    for (const id of ["gemma-4-12b", "gpt-oss-20b", "qwen3.6-35b-a3b"]) expect(await topicExtractEffort(m(id), never)).toBeUndefined();
    expect(await topicExtractEffort(m("gemma-4-31B-it", null), never)).toBeUndefined();
    expect(await topicExtractEffort(m("gemma-4-31B-it", "https://api.example.com/v1", "anthropic"), never)).toBeUndefined();
  });
});
