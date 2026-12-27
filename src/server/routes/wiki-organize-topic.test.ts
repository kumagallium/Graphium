// POST /api/wiki/organize-topic の route テスト。AI の呼び出し（runAgentLoop）は差し替える

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const runAgentLoop = vi.fn();
vi.mock("../services/agent-loop.js", async (orig) => ({ ...(await orig<object>()), runAgentLoop: (...a: unknown[]) => runAgentLoop(...a) }));
vi.mock("../services/header-model.js", async (orig) => ({
  ...(await orig<object>()),
  resolveModelConfig: () => ({ name: "test", provider: "openai-compatible", modelId: "gpt-oss-120b", apiKey: "test-key", apiBase: "http://127.0.0.1:1/v1" }),
}));
vi.mock("../services/llm.js", async (orig) => ({ ...(await orig<object>()), createModel: async () => ({}) }));

const { createApp } = await import("../app.js");
const { setDataDir, setServerMode } = await import("../config/models.js");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "graphium-organize-topic-test-"));
  setDataDir(dir);
  setServerMode("node");
  runAgentLoop.mockReset();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const valid = {
  step: "small",
  language: "ja",
  title: "ページ",
  sentences: ["甲である。[[source:note-1|甲の一節]]", "乙である。", "丙である。"],
  knowledgeSchema: "schema",
};

async function post(body: unknown, headers: Record<string, string> = {}) {
  const app = createApp({ mode: "node" });
  return app.request("http://localhost/api/wiki/organize-topic", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const reply = (value: unknown) => ({
  message: `Here it is: ${JSON.stringify(value)}`,
  toolCalls: [],
  tokenUsage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
  model: "gpt-oss-120b",
});

describe("POST /api/wiki/organize-topic", () => {
  it.each([
    ["列挙外の step", { step: "rewrite" }],
    ["題が空", { title: " " }],
    ["題が長すぎる", { title: "a".repeat(201) }],
    ["文が無い", { sentences: [] }],
    ["文が多すぎる", { sentences: Array.from({ length: 121 }, () => "a") }],
    ["文が長すぎる", { sentences: ["a".repeat(4001)] }],
    ["見出しが多すぎる", { headings: Array.from({ length: 41 }, () => "h") }],
    ["見出しが長すぎる", { headings: ["a".repeat(121)] }],
    ["assign に見出しが無い", { step: "assign" }],
    ["Knowledge Schema が無い", { knowledgeSchema: "" }],
  ])("%s は 400", async (_name, patch) => {
    expect((await post({ ...valid, ...patch })).status).toBe(400);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("他のサイトからの呼び出しは 403", async () => {
    expect((await post(valid, { Origin: "https://evil.example" })).status).toBe(403);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it.each([
    [
      "small",
      { sections: [{ heading: "## [[概要]]\n", ids: [3, 3, 9, 1] }, { heading: "次", ids: [1, 2] }, { heading: " ", ids: [2] }], duplicates: [[1, 2, 2], [2, 3, 0], [3], [1, "2"], [1, 2]], extra: "x" },
      { sections: [{ heading: "概要", ids: [3, 1] }, { heading: "次", ids: [2] }], duplicates: [[1, 2]] },
    ],
    ["outline", { headings: ["a".repeat(100), "# 次", ""] }, { headings: ["a".repeat(80), "次"] }],
    ["assign", { assign: { "1": 2, "2": "H1", "3": 9 } }, { assign: [2, 1, 0] }],
    ["order", { order: [2, 2, 7, 1], duplicates: [] }, { ids: [2, 1], duplicates: [] }],
    ["keep", { keep: [0, 2, 4] }, { keep: [2] }],
    ["dependent", { dependent: [] }, { dependent: [] }],
  ])("%s の応答を正規化して返す", async (step, llm, expected) => {
    runAgentLoop.mockResolvedValue(reply(llm));
    const res = await post({ ...valid, step, headings: ["甲", "乙"] });
    expect(res.status).toBe(200);
    const { tokenUsage, model, ...rest } = (await res.json()) as any;
    expect(rest).toEqual(expected);
    expect(model).toBe("gpt-oss-120b");
    expect(tokenUsage.total_tokens).toBe(12);
    const call = runAgentLoop.mock.calls[0][0];
    expect(call).toMatchObject({ feature: "wiki.organize-topic", maxSteps: 1 });
    expect(call.messages[0].content).toContain("1: 甲である。\n");
    expect(call.messages[0].content).not.toContain("[[source:");
  });

  it("上限で切れた応答は読めても受け取らず、考えない指定で聞き直す", async () => {
    const readable = { sections: [{ heading: "概要", ids: [1, 2, 3] }], duplicates: [] };
    runAgentLoop.mockResolvedValue({ ...reply(readable), finishReason: "length" });
    expect((await post(valid)).status).toBe(500);
    expect(runAgentLoop.mock.calls.map((c) => c[0].reasoningEffort)).toEqual([undefined, "none"]);
    runAgentLoop.mockReset();
    runAgentLoop.mockResolvedValueOnce({ ...reply(readable), finishReason: "length" }).mockResolvedValueOnce(reply(readable));
    expect((await post(valid)).status).toBe(200);
  });

  it("考えない指定のときだけ出力を短く切り、答えが無いまま切れたら上限を外して聞き直す", async () => {
    const readable = { sections: [{ heading: "概要", ids: [1, 2, 3] }], duplicates: [] };
    const caps = () => runAgentLoop.mock.calls.map((c) => c[0].maxOutputTokens);
    runAgentLoop.mockResolvedValueOnce({ ...reply(readable), finishReason: "length" })
      .mockResolvedValueOnce({ message: "", finishReason: "length" })
      .mockResolvedValueOnce(reply(readable));
    expect((await post(valid)).status).toBe(200);
    expect(caps()).toEqual([undefined, 4096, undefined]);
    // 番号を出し続けて切れたときは、聞き直さない
    runAgentLoop.mockReset();
    runAgentLoop.mockResolvedValue({ ...reply(readable), finishReason: "length" });
    expect((await post(valid)).status).toBe(500);
    expect(caps()).toEqual([undefined, 4096]);
  });

  it("形が合わなければ 1 回やり直し、だめなら失敗", async () => {
    runAgentLoop.mockResolvedValue(reply({ nothing: true }));
    expect((await post(valid)).status).toBe(500);
    expect(runAgentLoop).toHaveBeenCalledTimes(2);
  });
});
