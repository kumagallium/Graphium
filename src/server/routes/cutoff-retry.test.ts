// 上限で切れた返事を、各窓口がどう扱うか
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/header-model.js", () => ({
  resolveModelConfig: vi.fn(() => ({ provider: "openai-compatible", modelId: "some-model", apiBase: "https://api.example.com/v1", vision: true })),
}));
vi.mock("../services/model-capacity.js", async (orig) => ({
  ...(await orig<object>()),
  getModelCapacity: vi.fn(async () => ({})),
}));
vi.mock("../services/llm.js", () => ({ createModel: vi.fn(async () => ({})) }));
vi.mock("../services/agent-loop.js", () => ({ runAgentLoop: vi.fn() }));
vi.mock("../services/chat-mcp-servers.js", () => ({
  buildChatMcpServers: vi.fn(async () => ({ servers: [{ name: "viz" }] })),
}));
vi.mock("../services/mcp.js", async (orig) => ({
  ...(await orig<object>()),
  listMcpToolDefinitions: vi.fn(async () => [
    {
      name: "draw",
      inputSchema: { type: "object", properties: { title: { type: "string" } } },
      _meta: { ui: { resourceUri: "ui://viz/draw" } },
    },
  ]),
}));

import { runAgentLoop } from "../services/agent-loop.js";
import mcpApps from "./mcp-apps.js";
import mcpSearchTerms from "./mcp-search-terms.js";
import meeting from "./meeting.js";
import memoConnections from "./memo-connections.js";
import paperNotes from "./paper-notes.js";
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
    expect((await res.json()).code).toBe("AI_OUTPUT_TRUNCATED");
  });

  it("手順の抽出: やり直しても切れたら、形の失敗でなく途切れたと伝える", async () => {
    run.mockResolvedValue(cut);
    const res = await post(prov, "/ingest-pdf", { text: "a".repeat(60), language: "ja" });
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("AI_OUTPUT_TRUNCATED");
  });

  it("手順の抽出: 切れずに読めない返事は、形の失敗のまま", async () => {
    run.mockResolvedValue({ message: "読めない返事", model: "m", finishReason: "stop" } as never);
    const res = await post(prov, "/ingest-pdf", { text: "a".repeat(60), language: "ja" });
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("PROV_STRUCTURE_FAILED");
  });
});

const usage = { input_tokens: 10, output_tokens: 2, total_tokens: 12 };
const cutWithUsage = { message: "", model: "m", finishReason: "length", tokenUsage: usage } as never;
const reply = (message: string) => ({ message, model: "m", finishReason: "stop", tokenUsage: usage }) as never;

const image = { data: "iVBORw0KGgo=", mediaType: "image/png" };
const utterances = [{ id: "a", track: null, startMs: 0, text: "x" }];
const schema = { knowledgeSchema: "x", language: "ja" };

type App = { request: typeof wiki.request };
// 窓口ごとの要求と、読める返事。usage: 応答に使用量を載せる窓口
const routes: Array<{ name: string; app: App; path: string; body: unknown; ok: string; expected: object; usage?: boolean }> = [
  {
    name: "トピックの題の統合", app: wiki, path: "/consolidate-topics",
    body: { ...schema, proposedTitles: ["a"], existingTopics: [] },
    ok: '{"mapping":{"a":"b"}}', expected: { mapping: { a: "b" } }, usage: true,
  },
  {
    name: "トピックの種類分け", app: wiki, path: "/type-topics",
    body: { topics: [{ id: "t1", title: "密度" }] },
    ok: '{"types":{}}', expected: { types: {} }, usage: true,
  },
  {
    name: "トピックの振り分け", app: wiki, path: "/route-topics",
    body: { ...schema, source: { id: "s1", title: "資料", text: "本文" }, existingTopics: [] },
    ok: '{"update":[],"create":["密度"]}', expected: { create: ["密度"] }, usage: true,
  },
  {
    name: "トピックの統合", app: wiki, path: "/merge-topics",
    body: { ...schema, title: "密度", bodies: ["前", "後"] },
    ok: '{"body":"まとめた本文"}', expected: { body: "まとめた本文" }, usage: true,
  },
  {
    name: "食い違いの併記", app: wiki, path: "/reconcile",
    body: {
      title: "密度", format: "body", currentBody: "本文", language: "ja",
      conflicts: [{ otherTitle: "別のページ", relation: "other", summary: "値が違う" }],
    },
    ok: '{"body":"併記した本文"}', expected: { body: "併記した本文" }, usage: true,
  },
  {
    name: "見取り図", app: wiki, path: "/survey-source",
    body: { title: "資料", text: "本文" },
    ok: '{"survey":"全体の要約"}', expected: { survey: "全体の要約" }, usage: true,
  },
  {
    name: "回答の書き直し", app: wiki, path: "/rewrite-answer",
    body: { question: "q", answer: "a", language: "ja" },
    ok: '{"title":"題","body":"本文"}', expected: { title: "題", body: "本文" }, usage: true,
  },
  {
    name: "メモどうしの関連", app: memoConnections, path: "/pick",
    body: { language: "ja", items: [{ id: "a", text: "x", candidates: [{ id: "b", text: "y" }] }] },
    ok: '{"picks":[{"own":"a","candidate":"b","reason":"似ている"}]}',
    expected: { picks: [{ own: "a", candidate: "b", reason: "似ている" }] }, usage: true,
  },
  {
    name: "つなぎ先の検索の言葉", app: mcpSearchTerms, path: "/registry/terms",
    body: { query: "図を書くもの" },
    ok: "chart", expected: { terms: ["chart"] }, usage: true,
  },
  {
    name: "道具の引数の記入", app: mcpApps, path: "/fill-args",
    body: { server: "viz", tool: "draw", request: "題は密度" },
    ok: '{"title":"密度"}', expected: { args: { title: "密度" } },
  },
  {
    name: "紙の読み取り", app: paperNotes, path: "/read",
    body: { language: "ja", steps: [{ n: 1, title: "計量" }], image },
    ok: '{"entries":[]}', expected: { entries: [] }, usage: true,
  },
  {
    name: "手書きの書き起こし", app: paperNotes, path: "/transcribe",
    body: { language: "ja", image },
    ok: "書き起こし", expected: { markdown: "書き起こし" }, usage: true,
  },
  {
    name: "手書きの行の位置", app: paperNotes, path: "/locate",
    body: { image: { ...image, width: 1000, height: 1000 }, lines: ["一行目"] },
    ok: '{"lines":[[1,100,200,500,250]]}', expected: { model: "m" }, usage: true,
  },
  {
    name: "ステップへの振り分け", app: meeting, path: "/route-steps",
    body: { language: "ja", utterances, steps: [{ n: 1, title: "計量" }] },
    ok: '{"entries":[]}', expected: { currentStep: 1 }, usage: true,
  },
  {
    name: "声の振り分け", app: meeting, path: "/voice-turn",
    body: { language: "ja", utterance: "計量した" },
    ok: '{"type":"existing"}', expected: { result: { type: "existing" } }, usage: true,
  },
];

describe.each(routes)("上限で切れた返事: $name", ({ app, path, body, ok, expected, usage: hasUsage }) => {
  it("考える量を抑えてやり直し、返った答えを使う", async () => {
    run.mockResolvedValueOnce(cutWithUsage).mockResolvedValueOnce(reply(ok));
    const res = await post(app, path, body);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject(expected);
    expect(efforts()).toEqual([undefined, "low"]);
    // 1 回目の使用量も足す
    if (hasUsage) expect(json.tokenUsage).toMatchObject({ input_tokens: 20, output_tokens: 4, total_tokens: 24 });
  });

  it("やり直しても切れたら AI_OUTPUT_TRUNCATED", async () => {
    run.mockResolvedValue(cut);
    const res = await post(app, path, body);
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("AI_OUTPUT_TRUNCATED");
    expect(efforts()).toEqual([undefined, "low"]);
  });
});

describe("上限で切れた返事: 断らずに続ける窓口", () => {
  const lintBody = {
    language: "ja",
    wikis: [{ id: "t1", title: "密度", kind: "topic", derivedFromNotes: [], relatedClaims: [], bodyPreview: "", modifiedAt: "2026-10-01T00:00:00Z" }],
  };

  it("用語集: 考える量を抑えてやり直し、返った用語を使う", async () => {
    run.mockResolvedValueOnce(cutWithUsage).mockResolvedValueOnce(reply('[{"term":"a","translation":"あ"}]'));
    const res = await post(translate, "/glossary", { text: "text", language: "ja" });
    const json = await res.json();
    expect(json.glossary).toEqual([{ term: "a", translation: "あ" }]);
    expect(json.tokenUsage.total_tokens).toBe(24);
    expect(efforts()).toEqual([undefined, "low"]);
  });

  it("用語集: やり直しても切れたら、空で続ける", async () => {
    run.mockResolvedValue(cut);
    const res = await post(translate, "/glossary", { text: "text", language: "ja" });
    expect(res.status).toBe(200);
    expect((await res.json()).glossary).toEqual([]);
    expect(efforts()).toEqual([undefined, "low"]);
  });

  it("点検: 考える量を抑えてやり直し、返った指摘を使う", async () => {
    const found = { issues: [{ type: "stale", severity: "info", title: "古い", description: "d", affectedWikiIds: ["t1"] }] };
    run.mockResolvedValueOnce(cutWithUsage).mockResolvedValueOnce(reply(JSON.stringify(found)));
    const json = await (await post(wiki, "/lint", lintBody)).json();
    expect(json.issues.map((i: { title: string }) => i.title)).toContain("古い");
    expect(json.lintError).toBeUndefined();
    expect(json.tokenUsage.total_tokens).toBe(24);
    expect(efforts()).toEqual([undefined, "low"]);
  });

  it("点検: やり直しても切れたら、指摘なしにせず失敗を伝える（入力の超過とは言わない）", async () => {
    run.mockResolvedValue(cut);
    const res = await post(wiki, "/lint", lintBody);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.lintError).toContain("cut off");
    expect(json.lintErrorKind).toBeUndefined();
    expect(efforts()).toEqual([undefined, "low"]);
  });

  it("点検の穴の確かめ: 切れたら 1 回だけやり直し、それでも切れたら穴を残す", async () => {
    const gap = { issues: [{ type: "gap", severity: "info", title: "穴", description: "d", affectedWikiIds: ["t1"] }] };
    run.mockResolvedValueOnce(reply(JSON.stringify(gap))).mockResolvedValue(cut);
    const json = await (await post(wiki, "/lint", lintBody)).json();
    expect(json.issues.map((i: { title: string }) => i.title)).toContain("穴");
    expect(json.lintError).toBeUndefined();
    expect(efforts()).toEqual([undefined, undefined, "low"]);
  });
});

describe("上限で切れた返事: 計画の根拠の確認", () => {
  const body = { sources: [], answer: "答え", plan: "あ".repeat(40), language: "ja" };

  it("考える量を抑えてやり直し、返った確認を使う", async () => {
    run.mockResolvedValueOnce(cut).mockResolvedValueOnce({ message: JSON.stringify({ items: [] }), model: "m", finishReason: "stop" } as never);
    expect((await post(prov, "/plan-check", body)).status).toBe(200);
    expect(efforts()).toEqual([undefined, "low"]);
  });

  it("やり直しても切れたら、指摘なしにせず失敗を返す", async () => {
    run.mockResolvedValue(cut);
    const res = await post(prov, "/plan-check", body);
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("AI_OUTPUT_TRUNCATED");
  });
});

describe("上限で切れた返事: 打ち切りの時間があるもの", () => {
  it("道具の引数の記入: やり直しの途中で時間切れになったら、もとの理由を伝える", async () => {
    vi.useFakeTimers();
    try {
      run.mockResolvedValueOnce(cut).mockImplementationOnce(
        ({ abortSignal }) => new Promise((_, reject) => abortSignal!.addEventListener("abort", () => reject(new Error("aborted")))),
      );
      const pending = post(mcpApps, "/fill-args", { server: "viz", tool: "draw", request: "題は密度" });
      await vi.advanceTimersByTimeAsync(180_000);
      const res = await pending;
      expect(res.status).toBe(502);
      expect((await res.json()).code).toBe("AI_OUTPUT_TRUNCATED");
    } finally {
      vi.useRealTimers();
    }
  });
});
