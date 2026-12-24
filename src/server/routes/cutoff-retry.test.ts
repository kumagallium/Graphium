// 上限で切れた返事を、手順の抽出・トピックページ・翻訳の窓口がどう扱うか
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/header-model.js", () => ({
  resolveModelConfig: vi.fn(() => ({ provider: "openai-compatible", modelId: "some-model", apiBase: "https://api.example.com/v1" })),
}));
vi.mock("../services/llm.js", () => ({ createModel: vi.fn(async () => ({})) }));
vi.mock("../services/agent-loop.js", () => ({ runAgentLoop: vi.fn() }));

import { runAgentLoop } from "../services/agent-loop.js";
import prov from "./prov.js";
import translate from "./translate.js";
import wiki from "./wiki.js";

const run = vi.mocked(runAgentLoop);
const cut = { message: "", model: "m", finishReason: "length" } as never;
const post = (app: { request: typeof wiki.request }, path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const efforts = () => run.mock.calls.map((c) => c[0].reasoningEffort);

beforeEach(() => run.mockReset());

describe("上限で切れた返事", () => {
  it("トピックページ: やり直しても切れたら、途中までの本文を返さない", async () => {
    run.mockResolvedValue({ message: JSON.stringify({ body: "途中までの本文" }), model: "m", finishReason: "length" } as never);
    const res = await post(wiki, "/revise-topic", {
      title: "密度", currentBody: "", knowledgeSchema: "x", language: "ja", source: { id: "s1", title: "資料", text: "本文" },
    });
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("AI_OUTPUT_TRUNCATED");
    expect(efforts()).toEqual([undefined, "low"]);
  });

  it("翻訳: 考える量を抑えてやり直し、返った訳を使う", async () => {
    run.mockResolvedValueOnce(cut).mockResolvedValueOnce({ message: "訳文", model: "m", finishReason: "stop" } as never);
    const res = await post(translate, "/", { text: "text", language: "ja" });
    expect(res.status).toBe(200);
    expect((await res.json()).markdown).toBe("訳文");
    expect(efforts()).toEqual([undefined, "low"]);
  });

  it("実験計画: 一度切れたら、引き直しも抑えたままにする", async () => {
    run.mockResolvedValue(cut);
    const res = await post(prov, "/plan-from-answer", { question: "q", answer: "あ".repeat(40), language: "ja" });
    expect(res.status).toBe(502);
    expect(efforts()).toEqual([undefined, "low", "low"]);
  });
});
