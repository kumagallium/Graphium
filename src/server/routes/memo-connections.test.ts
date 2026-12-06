import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../services/llm.js", () => ({ createModel: vi.fn(async () => ({})) }));
vi.mock("../services/header-model.js", () => ({
  resolveModelConfig: vi.fn(() => ({ provider: "anthropic", modelId: "m1" })),
}));
vi.mock("../services/agent-loop.js", () => ({
  runAgentLoop: vi.fn(async () => ({
    message: JSON.stringify({ picks: [{ own: "a", candidate: "b", reason: "どちらも下ごしらえが効く" }] }),
    model: "m1",
    tokenUsage: { inputTokens: 1, outputTokens: 2 },
  })),
}));

import { createApp } from "../app.js";
import { resolveModelConfig } from "../services/header-model.js";
import { runAgentLoop } from "../services/agent-loop.js";

const app = createApp({ mode: "node" });
const items = [{ id: "a", text: "朝の散歩", candidates: [{ id: "b", text: "実験の準備" }] }];

const post = (body: unknown) =>
  app.request("http://localhost/api/memo-connections/pick", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /api/memo-connections/pick", () => {
  beforeEach(() => {
    vi.mocked(runAgentLoop).mockClear();
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "anthropic", modelId: "m1" } as never);
  });

  it("選んだ組を返す", async () => {
    const res = await post({ language: "ja", items });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.picks).toEqual([{ own: "a", candidate: "b", reason: "どちらも下ごしらえが効く" }]);
    expect(vi.mocked(runAgentLoop).mock.calls[0][0].feature).toBe("memoConnections.pick");
  });

  it("不正な入力は 400（AI は呼ばない）", async () => {
    expect((await post("{")).status).toBe(400);
    expect((await post({ language: "xx", items })).status).toBe(400);
    expect((await post({ language: "ja" })).status).toBe(400);
    expect((await post({ language: "ja", items: [] })).status).toBe(400);
    expect((await post({ language: "ja", items: [{ id: "a", text: "x", candidates: [] }] })).status).toBe(400);
    expect((await post({ language: "ja", items: [{ id: "a", text: "x".repeat(801), candidates: [{ id: "b", text: "y" }] }] })).status).toBe(400);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("モデル未登録は 400", async () => {
    vi.mocked(resolveModelConfig).mockReturnValueOnce(null as never);
    expect((await post({ language: "ja", items })).status).toBe(400);
  });
});
