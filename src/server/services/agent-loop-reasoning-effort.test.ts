import { beforeEach, describe, expect, it, vi } from "vitest";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { isReasoningEffortRejectedError, resetReasoningEffortRejectedForTest, resetTemperatureRejectedModelsForTest, runAgentLoop } from "./agent-loop.js";

const CONFIG = { id: "m1", name: "glm", provider: "openai-compatible", modelId: "glm-5.3-flash", apiKey: "k", apiBase: "https://api.example.com/v1" } as never;

/** 実際の送信本文を記録する。rejects なら reasoning_effort を 400 で拒む */
function setup(rejects: boolean, rejectsTemperature = false) {
  const bodies: Array<Record<string, unknown>> = [];
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    bodies.push(body);
    if (rejects && body.reasoning_effort !== undefined) {
      return new Response(JSON.stringify({ error: { message: "Unknown parameter: reasoning_effort" } }), { status: 400, headers: { "content-type": "application/json" } });
    }
    if (rejectsTemperature && body.temperature !== undefined) {
      return new Response(JSON.stringify({ error: { message: "temperature is not supported" } }), { status: 400, headers: { "content-type": "application/json" } });
    }
    return new Response(
      JSON.stringify({ id: "x", created: 1, model: "m", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  });
  // name に点や空白を含む登録名でも指定が落ちないこと
  const provider = createOpenAICompatible({ name: "preview/GLM-5.3 Flash", baseURL: "https://api.example.com/v1", apiKey: "k", fetch: fetch as never });
  const run = (reasoningEffort?: string) =>
    runAgentLoop({ model: provider("glm-5.3-flash"), modelId: "glm-5.3-flash", systemPrompt: "s", messages: [{ role: "user", content: "hi" }], maxSteps: 1, modelConfig: CONFIG, temperature: 0, ...(reasoningEffort ? { reasoningEffort } : {}) });
  return { bodies, run };
}

describe("考える量の指定", () => {
  beforeEach(() => {
    resetReasoningEffortRejectedForTest();
    resetTemperatureRejectedModelsForTest();
  });

  it("渡したときだけ reasoning_effort を送る", async () => {
    const { bodies, run } = setup(false);
    await run("low");
    await run();
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(["low", undefined]);
    expect(bodies[0].temperature).toBe(0);
  });

  it("拒まれたら指定なしでやり直し、次からは最初から送らない", async () => {
    const { bodies, run } = setup(true);
    expect((await run("low")).message).toBe("ok");
    expect((await run("low")).message).toBe("ok");
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(["low", undefined, undefined]);
    expect(bodies[1].temperature).toBe(0);
  });

  it("考える量と温度の両方を拒む接続先でも、1 回目から通る", async () => {
    const { bodies, run } = setup(true, true);
    expect((await run("low")).message).toBe("ok");
    expect(bodies.map((b) => [b.reasoning_effort, b.temperature])).toEqual([["low", 0], [undefined, 0], [undefined, undefined]]);
  });

  it("関係のないエラーを拒否と取り違えない", () => {
    expect(isReasoningEffortRejectedError(new Error("rate limit"))).toBe(false);
    expect(isReasoningEffortRejectedError({ statusCode: 500, message: "reasoning_effort crashed" })).toBe(false);
    expect(isReasoningEffortRejectedError({ statusCode: 400, message: "Bad Request", responseBody: "reasoning_effort: none is not allowed" })).toBe(true);
  });
});
