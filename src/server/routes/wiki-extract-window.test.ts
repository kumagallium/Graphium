// POST /api/wiki/extract-window の route テスト。AI の呼び出し（runAgentLoop）は差し替える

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
  dir = mkdtempSync(join(tmpdir(), "graphium-extract-window-test-"));
  setDataDir(dir);
  setServerMode("node");
  runAgentLoop.mockReset();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const valid = {
  language: "ja",
  source: {
    id: "note-1",
    title: "資料",
    text: "一つ目の文はここに十分な長さで書いてある。二つ目の文もここに十分な長さで書いてある。",
  },
  topics: [{ title: "主題", main: true }],
  knowledgeSchema: "schema",
};

async function post(body: unknown, headers: Record<string, string> = {}) {
  const app = createApp({ mode: "node" });
  return app.request("http://localhost/api/wiki/extract-window", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const reply = (message: string) => ({
  message,
  toolCalls: [],
  tokenUsage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
  model: "gpt-oss-120b",
});

describe("POST /api/wiki/extract-window", () => {
  it.each([
    ["資料が無い", { source: undefined }],
    ["本文が空", { source: { ...valid.source, text: "  " } }],
    ["トピックが無い", { topics: [] }],
    ["トピックが多すぎる", { topics: Array.from({ length: 201 }, (_, i) => ({ title: `t${i}` })) }],
    ["題が空", { topics: [{ title: "  " }] }],
    ["題が長すぎる", { topics: [{ title: "a".repeat(201) }] }],
    ["Knowledge Schema が無い", { knowledgeSchema: "" }],
    ["本文が長すぎる", { source: { ...valid.source, text: "a".repeat(20001) } }],
    ["資料の題が長すぎる", { source: { ...valid.source, title: "a".repeat(2001) } }],
    ["資料の id が長すぎる", { source: { ...valid.source, id: "a".repeat(2001) } }],
    ["区間の番号が逆", { section: { index: 3, total: 2 } }],
    ["区間の番号が 0", { section: { index: 0, total: 2 } }],
    ["区間の番号が大きすぎる", { section: { index: 1, total: 10001 } }],
  ])("%s は 400", async (_name, patch) => {
    expect((await post({ ...valid, ...patch })).status).toBe(400);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("他のサイトからの呼び出しは 403", async () => {
    const res = await post(valid, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("番号から引用を組み立てて返す", async () => {
    runAgentLoop.mockResolvedValue(reply("1 | 1 | 一つ目の事実の文。\n1 | 2 | 二つ目の事実の文。\n0 | 1 | 三つ目の事実の文。"));
    const res = await post(valid);
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.sentenceCount).toBe(2);
    expect(json.facts).toHaveLength(3);
    expect(json.facts[1]).toEqual({ topics: [1], quotes: ["二つ目の文もここに十分な長さで書いてある。"], text: "二つ目の事実の文。" });
    expect(json.model).toBe("gpt-oss-120b");
    expect(runAgentLoop.mock.calls[0][0]).toMatchObject({ feature: "wiki.extract-window", maxSteps: 1 });
    expect(runAgentLoop.mock.calls[0][0].messages[0].content).toContain("1: 主題 (MAIN)");
  });

  it("良い行が 3 行未満なら 1 回だけやり直す", async () => {
    runAgentLoop.mockResolvedValueOnce(reply("こわれた応答"));
    runAgentLoop.mockResolvedValueOnce(reply("1 | 1 | 一つ目の事実の文。\n1 | 2 | 二つ目の事実の文。\n1 | 1 | 三つ目の事実の文。"));
    const res = await post(valid);
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).tokenUsage.total_tokens).toBe(24);
    expect(runAgentLoop).toHaveBeenCalledTimes(2);
  });

  it("やり直しても 3 行未満なら失敗", async () => {
    runAgentLoop.mockResolvedValue(reply("1 | 1 | 一つ目の事実の文。"));
    expect((await post(valid)).status).toBe(500);
    expect(runAgentLoop).toHaveBeenCalledTimes(2);
  });

  it("文が少ない区間は文の数だけの行で受け取る", async () => {
    runAgentLoop.mockResolvedValue(reply("1 | 1 | 一つ目の事実の文。"));
    const res = await post({ ...valid, source: { ...valid.source, text: "文はこれ一つだけである。" } });
    expect(res.status).toBe(200);
    expect(runAgentLoop).toHaveBeenCalledTimes(1);
  });

  it("文が無い区間は AI を呼ばずに空で返す", async () => {
    const res = await post({ ...valid, source: { ...valid.source, text: "== 見出し ==" } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).facts).toEqual([]);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("区間の番号を user 部に入れる", async () => {
    runAgentLoop.mockResolvedValue(reply("1 | 1 | 一つ目の事実の文。\n1 | 2 | 二つ目の事実の文。"));
    await post({ ...valid, section: { index: 2, total: 3 } });
    expect(runAgentLoop.mock.calls[0][0].messages[0].content).toContain("Section 2 of 3 (source sentences):");
  });
});
