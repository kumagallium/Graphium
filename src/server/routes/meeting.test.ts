import { describe, it, expect, vi } from "vitest";

vi.mock("../services/llm.js", () => ({ createModel: vi.fn(async () => ({})) }));
vi.mock("../services/header-model.js", () => ({
  resolveModelConfig: vi.fn(() => ({ modelId: "m1" })),
}));
vi.mock("../services/agent-loop.js", () => ({
  runAgentLoop: vi.fn(async () => ({
    message: JSON.stringify({ decisions: [{ text: "A", sources: ["u1", "bad"] }], todos: [], issues: [] }),
    model: "m1",
    tokenUsage: { inputTokens: 1, outputTokens: 2 },
  })),
}));

import meeting from "./meeting.js";

const post = (body: unknown) =>
  meeting.request("/summarize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("POST /summarize", () => {
  it("要約を返し未知 id を落とす", async () => {
    const res = await post({
      language: "ja",
      utterances: [{ id: "uuid-1", track: "mic", startMs: 0, text: "決めた" }],
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.decisions).toEqual([{ text: "A", sources: ["uuid-1"] }]);
    expect(json.model).toBe("m1");
  });
  it("上限超は 413", async () => {
    const res = await post({
      language: "en",
      utterances: [{ id: "u1", track: null, startMs: 0, text: "a".repeat(60_001) }],
    });
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("INPUT_TOO_LARGE");
  });
  it("ko の要約も受け付け、指示は韓国語で書かせる", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockClear();
    const res = await post({
      language: "ko",
      utterances: [{ id: "uuid-1", track: "mic", startMs: 0, text: "정했습니다" }],
    });
    expect(res.status).toBe(200);
    expect(vi.mocked(runAgentLoop).mock.calls[0][0].systemPrompt).toContain("Write all text in Korean");
  });
  it("language 不正は 400", async () => {
    const res = await post({ language: "fr", utterances: [] });
    expect(res.status).toBe(400);
  });
});

describe("POST /cleanup", () => {
  const postCleanup = (body: unknown) =>
    meeting.request("/cleanup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("段落を返す（読めない出力は 502）", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({
        topic: "t",
        fixes: [{ heard: "聖書", meant: "清書" }],
        paragraphs: [{ text: "決めました。", sources: ["u1", "bad"] }],
      }),
      model: "m1",
      tokenUsage: { inputTokens: 1, outputTokens: 2 },
    } as never);
    const res = await postCleanup({
      language: "ja",
      vocabulary: "Graphium",
      utterances: [{ id: "uuid-1", track: "mic", startMs: 0, text: "えー決めました" }],
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.paragraphs).toEqual([{ text: "決めました。", sources: ["uuid-1"] }]);
    expect(json.fixes).toEqual([{ heard: "聖書", meant: "清書" }]);
    expect(json.model).toBe("m1");

    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "no json", model: "m1" } as never);
    const bad = await postCleanup({
      language: "ja",
      utterances: [{ id: "a", track: null, startMs: 0, text: "x" }],
    });
    expect(bad.status).toBe(502);
  });
  it("ko の清書も受け付け、話者の名前を韓国語で示す（清書は訳さないので出力言語は指定しない）", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockClear();
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({ topic: "t", fixes: [], paragraphs: [{ text: "정했습니다.", sources: ["u1"] }] }),
      model: "m1",
    } as never);
    const res = await postCleanup({
      language: "ko",
      utterances: [{ id: "uuid-1", track: "mic", startMs: 0, text: "어 정했습니다" }],
    });
    expect(res.status).toBe(200);
    const systemPrompt = vi.mocked(runAgentLoop).mock.calls[0][0].systemPrompt as string;
    expect(systemPrompt).toContain('speaker is "상대방"');
    expect(systemPrompt).not.toContain('speaker is "others"');
  });
  it("上限超は 413", async () => {
    const res = await postCleanup({
      language: "en",
      utterances: [{ id: "u1", track: null, startMs: 0, text: "a".repeat(12_001) }],
    });
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("INPUT_TOO_LARGE");
  });
  it("発言 301 件は 413、language 不正は 400", async () => {
    const many = Array.from({ length: 301 }, (_, i) => ({ id: `x${i}`, track: null, startMs: 0, text: "a" }));
    expect((await postCleanup({ language: "ja", utterances: many })).status).toBe(413);
    expect((await postCleanup({ language: "fr", utterances: [] })).status).toBe(400);
  });
});

describe("名前などを伏せる（mask）", () => {
  const req = (path: string, body: unknown) =>
    meeting.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const utterances = [{ id: "uuid-1", track: "mic", startMs: 0, text: "田中です" }];

  it("清書: 指示に伏せる節を足し、返った文も機械で伏せて masked を返す", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockClear();
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({
        topic: "t",
        fixes: [{ heard: "たなか", meant: "田中" }],
        paragraphs: [{ text: "田中です。taro@example.com", sources: ["u1"] }],
      }),
      model: "m1",
    } as never);
    const json = await (await req("/cleanup", { language: "ja", utterances, mask: true, maskTerms: "田中" })).json();
    expect(json.paragraphs[0].text).toBe("［伏せ字］です。［連絡先］");
    expect(json.masked).toBe(true);
    // 直した語には生の名前が入りうるので返さない
    expect(json.fixes).toEqual([]);
    expect(vi.mocked(runAgentLoop).mock.calls[0][0].systemPrompt).toContain("Hide sensitive details");
  });

  it("要約: 本文・担当・期限を伏せる。mask でなければ触らない", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    const reply = {
      message: JSON.stringify({
        decisions: [{ text: "田中が決めた", sources: ["u1"] }],
        todos: [{ text: "田中に連絡", owner: "田中", due: "金曜", sources: ["u1"] }],
        issues: [],
      }),
      model: "m1",
    };
    vi.mocked(runAgentLoop).mockResolvedValueOnce(reply as never);
    const masked = await (await req("/summarize", { language: "ja", utterances, mask: true, maskTerms: "田中" })).json();
    expect(masked.decisions[0].text).toBe("［伏せ字］が決めた");
    expect(masked.todos[0]).toMatchObject({ text: "［伏せ字］に連絡", owner: "［伏せ字］", due: "金曜" });
    expect(masked.masked).toBe(true);

    vi.mocked(runAgentLoop).mockResolvedValueOnce(reply as never);
    const plain = await (await req("/summarize", { language: "ja", utterances, maskTerms: "田中" })).json();
    expect(plain.todos[0].owner).toBe("田中");
    expect(plain.masked).toBe(false);
  });

  it("要約: 概要・話題（題・要点）も伏せる", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({
        overview: "田中との打ち合わせ",
        topics: [{ title: "田中の件", points: [{ text: "田中が説明した", sources: ["u1"] }] }],
        decisions: [],
        todos: [],
        issues: [],
      }),
      model: "m1",
    } as never);
    const masked = await (await req("/summarize", { language: "ja", utterances, mask: true, maskTerms: "田中" })).json();
    expect(masked.overview).toBe("［伏せ字］との打ち合わせ");
    expect(masked.topics).toEqual([{ title: "［伏せ字］の件", points: [{ text: "［伏せ字］が説明した", sources: ["uuid-1"] }] }]);
  });
});

describe("POST /context", () => {
  it("ローカルでないモデルは問い合わせず null", async () => {
    const res = await meeting.request("/context", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "x" }),
    });
    expect(await res.json()).toEqual({ loadedContext: null });
  });
});

describe("出力が上限で切れた", () => {
  it("finishReason が length なら、読めても途中までなので AI_OUTPUT_TRUNCATED（清書・要約とも）", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    const body = { language: "ja", utterances: [{ id: "a", track: null, startMs: 0, text: "x" }] };
    const req = (path: string) =>
      meeting.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "", model: "m1", finishReason: "length" } as never);
    const cut = await req("/cleanup");
    expect(cut.status).toBe(502);
    expect((await cut.json()).code).toBe("AI_OUTPUT_TRUNCATED");

    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "{\"decisions\":[", model: "m1", finishReason: "length" } as never);
    expect((await (await req("/summarize")).json()).code).toBe("AI_OUTPUT_TRUNCATED");

    // 止まった理由が上限でなければ、これまでどおり「読み取れなかった」
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "no json", model: "m1", finishReason: "stop" } as never);
    expect((await (await req("/cleanup")).json()).code).toBeUndefined();
  });
});

describe("上限で切れたら、考える量を抑えてやり直す", () => {
  const body = { language: "ja", utterances: [{ id: "a", track: null, startMs: 0, text: "x" }] };
  const req = (path: string) =>
    meeting.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const useCloud = async () => {
    const { resolveModelConfig } = await import("../services/header-model.js");
    vi.mocked(resolveModelConfig).mockReturnValue({
      provider: "openai-compatible",
      modelId: "gpt-oss-120b",
      apiBase: "https://api.example.com/v1",
    } as never);
    return () => vi.mocked(resolveModelConfig).mockReturnValue({ modelId: "m1" } as never);
  };

  it("要約: 1 回目が切れたら reasoningEffort を付けてもう一度聞き、返った要約を使う", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    const restore = await useCloud();
    try {
      vi.mocked(runAgentLoop).mockClear();
      vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "", model: "m1", finishReason: "length" } as never);
      vi.mocked(runAgentLoop).mockResolvedValueOnce({
        message: JSON.stringify({ topics: [], decisions: [{ text: "決めた", sources: ["a"] }], todos: [], issues: [] }),
        model: "m1",
        finishReason: "stop",
      } as never);
      const res = await req("/summarize");
      expect(res.status).toBe(200);
      const calls = vi.mocked(runAgentLoop).mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[0][0].reasoningEffort).toBeUndefined();
      expect(calls[1][0].reasoningEffort).toBe("low");
    } finally {
      restore();
    }
  });

  it("やり直しても切れた・読めなかったら AI_OUTPUT_TRUNCATED（清書）", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    const restore = await useCloud();
    try {
      vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "", model: "m1", finishReason: "length" } as never);
      vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "", model: "m1", finishReason: "length" } as never);
      expect((await (await req("/cleanup")).json()).code).toBe("AI_OUTPUT_TRUNCATED");

      vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "", model: "m1", finishReason: "length" } as never);
      vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "考えた過程が混ざった文", model: "m1", finishReason: "stop" } as never);
      expect((await (await req("/cleanup")).json()).code).toBe("AI_OUTPUT_TRUNCATED");
    } finally {
      restore();
    }
  });

  it("やり直しの指定が無いモデル（手元・Anthropic など）は 1 回で返す", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockClear();
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "", model: "m1", finishReason: "length" } as never);
    expect((await (await req("/summarize")).json()).code).toBe("AI_OUTPUT_TRUNCATED");
    expect(vi.mocked(runAgentLoop).mock.calls).toHaveLength(1);
  });
});

describe("清書の出力上限とやり直し", () => {
  it("cleanupOutputCap: 入力の 3 倍に、考えるモデル向け（roomy）か詰めた（tight）余白を足す", async () => {
    const { cleanupOutputCap } = await import("./meeting.js");
    expect(cleanupOutputCap(3000, "tight")).toBe(10024);
    expect(cleanupOutputCap(3000, "roomy")).toBe(21288);
  });
  it("やり直しは温度 0.3、考えた量を reasoningTokens で返す（ローカルでないモデルには上限を付けない）", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockClear();
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({ topic: "t", fixes: [], paragraphs: [{ text: "x", sources: ["u1"] }] }),
      model: "m1",
      tokenUsage: { input_tokens: 1, output_tokens: 2, total_tokens: 3, reasoning_tokens: 0 },
      finishReason: "stop",
    } as never);
    const res = await meeting.request("/cleanup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: "ja", retry: true, outputBudget: "tight", utterances: [{ id: "a", track: null, startMs: 0, text: "x" }] }),
    });
    const json = await res.json();
    expect(json.reasoningTokens).toBe(0);
    const call = vi.mocked(runAgentLoop).mock.calls[0][0];
    expect(call.temperature).toBe(0.3);
    expect(call.maxOutputTokens).toBeUndefined();
  });
});

describe("POST /summarize-merge", () => {
  const req = (body: unknown) =>
    meeting.request("/summarize-merge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const summary = {
    decisions: [
      { text: "田中が A に決めた", sources: ["uuid-1"] },
      { text: "A で進める", sources: ["uuid-9"] },
    ],
    todos: [],
    issues: [{ text: "費用", sources: ["uuid-5"] }],
  };

  it("まとめた項目に元の根拠を足し合わせ、引かれなかった項目も返す。mask なら機械でも伏せる", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockClear();
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({ decisions: [{ text: "田中が A で進めると決めた", from: ["d1", "d2"] }], todos: [], issues: [] }),
      model: "m1",
    } as never);
    const res = await req({ language: "ja", summary, mask: true, maskTerms: "田中" });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.decisions).toEqual([{ text: "［伏せ字］が A で進めると決めた", sources: ["uuid-1", "uuid-9"] }]);
    expect(json.issues).toEqual([{ text: "費用", sources: ["uuid-5"] }]);
    expect(json.masked).toBe(true);
    // AI には根拠の発言 id を渡さない
    const content = vi.mocked(runAgentLoop).mock.calls[0][0].messages[0].content as string;
    expect(content).not.toContain("uuid-");
  });

  it("overviews があれば AI に渡して overview を返す（mask なら伏せる）。無いのに AI が書いた overview は返さない", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockClear();
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({ overview: "田中の全体の話", decisions: [], todos: [], issues: [] }),
      model: "m1",
    } as never);
    const withOv = await (await req({ language: "ja", summary: { ...summary, overviews: ["田中の前半", "後半"] }, mask: true, maskTerms: "田中" })).json();
    expect(withOv.overview).toBe("［伏せ字］の全体の話");
    const content = vi.mocked(runAgentLoop).mock.calls[0][0].messages[0].content as string;
    expect(content).toContain("## overviews");
    expect(content).not.toContain("田中");

    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({ overview: "勝手に書いた概要", decisions: [], todos: [], issues: [] }),
      model: "m1",
    } as never);
    const noOv = await (await req({ language: "ja", summary })).json();
    expect(noOv).not.toHaveProperty("overview");
  });

  it("形の合わない入力は 400、上限超は 413", async () => {
    expect((await req({ language: "ja", summary: { decisions: [{ text: "a", sources: [] }], todos: [], issues: [] } })).status).toBe(400);
    expect((await req({ language: "ja", summary: { decisions: [] } })).status).toBe(400);
    expect((await req({ language: "fr", summary })).status).toBe(400);
    const big = { decisions: Array.from({ length: 601 }, () => ({ text: "a", sources: ["s"] })), todos: [], issues: [] };
    const res = await req({ language: "ja", summary: big });
    expect(res.status).toBe(413);
  });

  it("読めない出力は 502", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "nope", model: "m1" } as never);
    expect((await req({ language: "ja", summary })).status).toBe(502);
  });
});

describe("POST /summarize-merge（伏せる）", () => {
  it("mask のときは AI に送る前にも伏せる", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockClear();
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: JSON.stringify({ decisions: [], todos: [], issues: [] }), model: "m1" } as never);
    await meeting.request("/summarize-merge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        language: "ja",
        mask: true,
        maskTerms: "田中",
        summary: { decisions: [{ text: "田中が決めた", sources: ["x"] }], todos: [{ text: "連絡", owner: "田中", sources: ["y"] }], issues: [] },
      }),
    });
    const content = vi.mocked(runAgentLoop).mock.calls[0][0].messages[0].content as string;
    expect(content).not.toContain("田中");
  });
});

describe("POST /route-steps", () => {
  const postRoute = (body: unknown) =>
    meeting.request("/route-steps", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const steps = [{ n: 1, title: "混合" }, { n: 2, title: "焼成" }];
  const utterances = [{ id: "uuid-1", track: "mic", startMs: 0, text: "焼成のところに色が変わった" }];

  it("振り分けを返し、元の id に戻す", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({ entries: [{ id: "u1", kind: "memo", step: 2, memo: "色が変わった" }], currentStep: 2 }),
      model: "m1",
    } as never);
    const res = await postRoute({ language: "ja", utterances, steps, startStep: 1 });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.entries).toEqual([{ id: "uuid-1", kind: "memo", step: 2, memo: "色が変わった" }]);
    expect(json.currentStep).toBe(2);
    expect(json.model).toBe("m1");
  });
  it("ステップが 200 個を超えるノートでも、最後のステップへ振り分けられる", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({ entries: [{ id: "u1", kind: "memo", step: 201, memo: "色が変わった" }], currentStep: 201 }),
      model: "m1",
    } as never);
    const many = Array.from({ length: 201 }, (_, i) => ({ n: i + 1, title: `工程 ${i + 1}` }));
    const res = await postRoute({ language: "ja", utterances, steps: many, startStep: 201 });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.entries[0].step).toBe(201);
    expect(json.currentStep).toBe(201);
    const prompt = vi.mocked(runAgentLoop).mock.lastCall?.[0].systemPrompt;
    expect(prompt).toContain("201. 工程 201");
    expect(prompt).toContain("The work starts at step 201.");
  });
  it("読めない出力は 502・steps 不正は 400・大きすぎは 413", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "no json", model: "m1" } as never);
    expect((await postRoute({ language: "ja", utterances, steps })).status).toBe(502);
    expect((await postRoute({ language: "ja", utterances, steps: [{ n: 2, title: "x" }] })).status).toBe(400);
    const big = [{ id: "u1", track: null, startMs: 0, text: "あ".repeat(13_000) }];
    const res = await postRoute({ language: "ja", utterances: big, steps });
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("INPUT_TOO_LARGE");
  });
});

describe("POST /voice-turn", () => {
  const postTurn = (body: unknown) =>
    meeting.request("/voice-turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("edit の targets を渡した recent の id に戻して返す", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({ type: "edit", action: "bullets", targets: ["r1", "r2"] }),
      model: "m1",
    } as never);
    const res = await postTurn({
      language: "ja",
      utterance: "今の2行を箇条書きにして",
      recent: [{ id: "p-1", text: "混ぜた" }, { id: "p-2", text: "焼いた" }],
      steps: ["混合", "焼成"],
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result).toEqual({ type: "edit", action: "bullets", targets: ["p-1", "p-2"] });
    expect(json.model).toBe("m1");
  });
  it("ステップが 200 個を超えるノートでも断らない", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: '{"type":"text","text":"色が変わった"}', model: "m1" } as never);
    const many = Array.from({ length: 201 }, (_, i) => `工程 ${i + 1}`);
    const res = await postTurn({ language: "ja", utterance: "色が変わった", steps: many });
    expect(res.status).toBe(200);
    expect(vi.mocked(runAgentLoop).mock.lastCall?.[0].systemPrompt).toContain("201. 工程 201");
  });
  it("書き取りは recent なしでも通る", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: '{"type":"text","text":"室温は26度"}', model: "m1" } as never);
    const res = await postTurn({ language: "ja", utterance: "室温は26度" });
    expect(res.status).toBe(200);
    expect((await res.json()).result).toEqual({ type: "text", text: "室温は26度" });
  });
  it("不正な入力は 400・大きすぎは 413・読めない出力は 502", async () => {
    const { runAgentLoop } = await import("../services/agent-loop.js");
    expect((await postTurn({ language: "xx", utterance: "あ" })).status).toBe(400);
    expect((await postTurn({ language: "ja", utterance: "  " })).status).toBe(400);
    expect((await postTurn({ language: "ja", utterance: "あ", recent: [{ id: "", text: "a" }] })).status).toBe(400);
    expect((await postTurn({ language: "ja", utterance: "あ", steps: [1] })).status).toBe(400);
    const big = await postTurn({ language: "ja", utterance: "あ".repeat(1001) });
    expect(big.status).toBe(413);
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "no json", model: "m1" } as never);
    expect((await postTurn({ language: "ja", utterance: "あ" })).status).toBe(502);
  });
});

describe("考える量の指定", () => {
  it("清書と要約では確かめたモデルに送り、まとめ直しには送らない", async () => {
    const { resolveModelConfig } = await import("../services/header-model.js");
    const { runAgentLoop } = await import("../services/agent-loop.js");
    vi.mocked(resolveModelConfig).mockReturnValue({
      modelId: "glm-5.3-flash",
      provider: "openai-compatible",
      apiBase: "https://api.example.com/v1",
    } as never);
    vi.mocked(runAgentLoop).mockClear();
    const send = (path: string, body: unknown) =>
      meeting.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const utterances = [{ id: "s1", track: "mic", startMs: 0, text: "決めた" }];
    const item = { text: "A", sources: ["s1"] };
    await send("/cleanup", { language: "ja", utterances });
    await send("/summarize", { language: "ja", utterances });
    await send("/summarize-merge", { language: "ja", summary: { decisions: [item, item], todos: [], issues: [] } });
    expect(vi.mocked(runAgentLoop).mock.calls.map((c) => c[0].reasoningEffort)).toEqual(["low", "low", undefined]);
    vi.mocked(resolveModelConfig).mockReturnValue({ modelId: "m1" } as never);
  });
});
