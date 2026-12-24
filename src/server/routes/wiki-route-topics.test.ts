// POST /api/wiki/route-topics が、モデルの入力の枠に合わせて既存トピックの一覧を絞ること
// AI の呼び出し（runAgentLoop）とモデルの容量の問い合わせを差し替えて見る。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const runAgentLoop = vi.fn();
const getModelCapacity = vi.fn();
vi.mock("../services/agent-loop.js", async (orig) => ({ ...(await orig<object>()), runAgentLoop: (...a: unknown[]) => runAgentLoop(...a) }));
vi.mock("../services/model-capacity.js", async (orig) => ({ ...(await orig<object>()), getModelCapacity: (...a: unknown[]) => getModelCapacity(...a) }));
vi.mock("../services/header-model.js", async (orig) => ({
  ...(await orig<object>()),
  resolveModelConfig: () => ({ name: "test", provider: "openai-compatible", modelId: "route-test-model", apiKey: "k", apiBase: "http://127.0.0.1:1/v1" }),
}));
vi.mock("../services/llm.js", async (orig) => ({ ...(await orig<object>()), createModel: async () => ({}) }));

const { createApp } = await import("../app.js");
const { setDataDir, setServerMode } = await import("../config/models.js");
const { clearModelCapacityCache } = await import("../services/model-capacity.js");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "graphium-route-topics-test-"));
  setDataDir(dir);
  setServerMode("node");
  runAgentLoop.mockReset();
  getModelCapacity.mockReset();
  clearModelCapacityCache();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const answer = {
  message: JSON.stringify({ update: [], create: [] }),
  toolCalls: [],
  tokenUsage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
  model: "route-test-model",
};

const topics = Array.from({ length: 400 }, (_, i) => ({ id: `t${i}`, title: `トピック番号${i}の話題について`, oneLiner: `説明文その${i}の内容` }));

async function route() {
  const res = await createApp().request("/api/wiki/route-topics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      language: "ja",
      source: { id: "s1", title: "資料", text: "本文です" },
      existingTopics: topics,
      knowledgeSchema: "schema",
    }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

/** 呼び出しで送られたユーザーメッセージの既存トピックの行数 */
function sentLines(callIndex: number): number {
  const msg = runAgentLoop.mock.calls[callIndex][0].messages[0].content as string;
  return (msg.match(/\(id: t\d+\)/g) ?? []).length;
}

describe("POST /api/wiki/route-topics", () => {
  it("容量が分からなければ全件を送る（omittedTopics は 0）", async () => {
    getModelCapacity.mockResolvedValue({});
    runAgentLoop.mockResolvedValue(answer);
    const { status, body } = await route();
    expect(status).toBe(200);
    expect(sentLines(0)).toBe(400);
    expect(body.omittedTopics).toBe(0);
    expect(body.parallel).toBeUndefined();
  });

  it("文脈長が小さければ一覧を絞って omittedTopics を返す", async () => {
    getModelCapacity.mockResolvedValue({ contextTokens: 12000, parallel: 2 });
    runAgentLoop.mockResolvedValue(answer);
    const { body } = await route();
    const sent = sentLines(0);
    expect(sent).toBeLessThan(400);
    expect(body.omittedTopics).toBe(400 - sent);
  });

  it("1 回目が文脈超過で断られたら、一覧を縮めてやり直して成功する", async () => {
    getModelCapacity.mockResolvedValue({});
    runAgentLoop
      .mockRejectedValueOnce(
        Object.assign(new Error("Bad Request"), {
          responseBody: '{"error":{"message":"request (60000 tokens) exceeds the available context size (16384 tokens), try increasing it"}}',
        }),
      )
      .mockResolvedValueOnce(answer);
    const { status, body } = await route();
    expect(status).toBe(200);
    expect(runAgentLoop).toHaveBeenCalledTimes(2);
    expect(sentLines(1)).toBeLessThan(sentLines(0));
    expect(body.omittedTopics).toBe(400 - sentLines(1));
  });

  it("手元のモデル向けの案内に包まれた失敗でも、cause の文から枠を読んでやり直す", async () => {
    getModelCapacity.mockResolvedValue({});
    // agent-loop は手元のモデルの文脈超過を LOCAL_MODEL_CAPACITY の案内に包み、元の失敗を cause に残す
    const wrapped = Object.assign(new Error("The local model ran out of room for this request. Raise the context length."), {
      code: "LOCAL_MODEL_CAPACITY",
      cause: Object.assign(new Error("Bad Request"), {
        responseBody: '{"error":{"message":"request (60000 tokens) exceeds the available context size (16384 tokens), try increasing it"}}',
      }),
    });
    runAgentLoop.mockRejectedValueOnce(wrapped).mockResolvedValueOnce(answer);
    const { status, body } = await route();
    expect(status).toBe(200);
    expect(runAgentLoop).toHaveBeenCalledTimes(2);
    expect(sentLines(1)).toBeLessThan(sentLines(0));
    expect(body.omittedTopics).toBe(400 - sentLines(1));
  });

  it("文脈超過でない失敗はやり直さない", async () => {
    getModelCapacity.mockResolvedValue({});
    runAgentLoop.mockRejectedValue(new Error("boom"));
    const { status } = await route();
    expect(status).toBe(500);
    expect(runAgentLoop).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/wiki/model-capacity", () => {
  const post = (body: unknown) =>
    createApp().request("/api/wiki/model-capacity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("getModelCapacity の結果に、自分で動かしているサーバーの印を足して返す", async () => {
    getModelCapacity.mockResolvedValue({ contextTokens: 32768, parallel: 2 });
    const res = await post({ model: "test" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ contextTokens: 32768, parallel: 2, selfHosted: true });
  });

  it("調べられなければ、手元のサーバーの印だけ", async () => {
    getModelCapacity.mockResolvedValue({});
    expect(await (await post({})).json()).toEqual({ selfHosted: true });
  });

  it("/route-topics の応答に parallel は含めない", async () => {
    getModelCapacity.mockResolvedValue({ contextTokens: 32768, parallel: 2 });
    runAgentLoop.mockResolvedValue(answer);
    const { body } = await route();
    expect(body.parallel).toBeUndefined();
  });
});
