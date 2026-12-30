import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../services/llm.js", () => ({ createModel: vi.fn(async () => ({})) }));
vi.mock("../services/header-model.js", () => ({
  resolveModelConfig: vi.fn(() => ({ provider: "anthropic", modelId: "m1" })),
}));
vi.mock("../services/agent-loop.js", () => ({
  runAgentLoop: vi.fn(async () => ({
    message: JSON.stringify({
      entries: [{ text: "27.5 g", step: 2, kind: "add", replaces: null, unsure: ["27.5"], box: [0.1, 0.2, 0.3, 0.04] }],
    }),
    model: "m1",
    tokenUsage: { inputTokens: 1, outputTokens: 2 },
  })),
}));

import { createApp } from "../app.js";
import { resolveModelConfig } from "../services/header-model.js";
import { runAgentLoop } from "../services/agent-loop.js";

const app = createApp({ mode: "node" });
const steps = [{ n: 1, title: "計量" }, { n: 2, title: "混ぜる" }];
const okImage = { data: "iVBORw0KGgo=", mediaType: "image/png" };

const post = (body: unknown, headers: Record<string, string> = {}) =>
  app.request("http://localhost/api/paper-notes/read", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /api/paper-notes/read", () => {
  beforeEach(() => {
    vi.mocked(runAgentLoop).mockClear();
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "anthropic", modelId: "m1" } as never);
  });

  it("読み取り結果を返し、画像を user メッセージのパートで渡す", async () => {
    const res = await post({ language: "ja", steps, image: okImage });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.entries).toEqual([
      { id: "p1", text: "27.5 g", step: 2, kind: "add", replaces: null, unsure: ["27.5"], box: [0.1, 0.2, 0.3, 0.04], after: null, cell: null, edge: null, diagram: false, operation: null },
    ]);
    expect(json.model).toBe("m1");
    const call = vi.mocked(runAgentLoop).mock.calls[0][0];
    expect(call.feature).toBe("paperNotes.read");
    expect(call.maxSteps).toBe(1);
    const content = call.messages[0].content as Array<{ type: string }>;
    expect(content.map((p) => p.type)).toEqual(["text", "image"]);
  });

  it("ステップが 200 個を超えるノートでも断らない", async () => {
    const many = Array.from({ length: 201 }, (_, i) => ({ n: i + 1, title: `工程 ${i + 1}` }));
    const res = await post({ language: "ja", steps: many, image: okImage });
    expect(res.status).toBe(200);
    expect(vi.mocked(runAgentLoop).mock.calls[0][0].systemPrompt).toContain("201. 工程 201");
  });

  it("outline を受けたら、プロンプトに並びを入れて after を返す", async () => {
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({ entries: [{ text: "27.5 g", step: 1, kind: "add", after: 2, box: null }] }),
      model: "m1",
    } as never);
    const outline = [
      { kind: "stepStart", step: 1, text: "計量" },
      { kind: "block", step: 1, text: "小麦粉" },
      { kind: "stepEnd", step: 1 },
      { kind: "stepStart", step: 2, text: "混ぜる" },
      { kind: "stepEnd", step: 2 },
    ];
    const res = await post({ language: "ja", steps, outline, image: okImage });
    expect(res.status).toBe(200);
    expect((await res.json()).entries[0]).toMatchObject({ step: 1, after: 2 });
    const call = vi.mocked(runAgentLoop).mock.calls[0][0];
    expect(call.systemPrompt).toContain("[2]   小麦粉");
  });

  it("outline 不正は 400（読み取りは始めない）", async () => {
    // ステップの数が steps と合わない・配列でない・空
    expect((await post({ language: "ja", steps, outline: [{ kind: "block", step: null, text: "a" }], image: okImage })).status).toBe(400);
    expect((await post({ language: "ja", steps, outline: "x", image: okImage })).status).toBe(400);
    expect((await post({ language: "ja", steps, outline: [], image: okImage })).status).toBe(400);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("不正な JSON は 400", async () => {
    expect((await post("{not json")).status).toBe(400);
  });

  it("language 不正は 400", async () => {
    expect((await post({ language: "fr", steps, image: okImage })).status).toBe(400);
  });

  it("steps 不正は 400", async () => {
    expect((await post({ language: "ja", steps: [{ n: 2, title: "x" }], image: okImage })).status).toBe(400);
    expect((await post({ language: "ja", steps: "x", image: okImage })).status).toBe(400);
    expect((await post({ language: "ja", image: okImage })).status).toBe(400);
  });

  it("ステップの無いノート（steps が空）も読む。指示文は step を常に null にさせる", async () => {
    const outline = [{ kind: "block", step: null, text: "生地をこねる" }];
    const res = await post({ language: "ja", steps: [], outline, image: okImage });
    expect(res.status).toBe(200);
    const call = vi.mocked(runAgentLoop).mock.calls[0][0];
    expect(call.systemPrompt).toContain('(this note has no steps; "step" is always null)');
    expect(call.systemPrompt).toContain("生地をこねる");
  });

  it("image が URL・data: 接頭辞・形式違いなら 400（取りに行かない）", async () => {
    for (const data of ["https://example.com/a.png", "data:image/png;base64,iVBORw0KGgo="]) {
      expect((await post({ language: "ja", steps, image: { data, mediaType: "image/png" } })).status).toBe(400);
    }
    expect((await post({ language: "ja", steps, image: { data: "iVBOR", mediaType: "image/gif" } })).status).toBe(400);
    expect((await post({ language: "ja", steps, image: "iVBOR" })).status).toBe(400);
    expect((await post({ language: "ja", steps })).status).toBe(400);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("大きすぎる画像は 413", async () => {
    const res = await post({ language: "ja", steps, image: { data: "A".repeat(8 * 1024 * 1024 + 1), mediaType: "image/jpeg" } });
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("INPUT_TOO_LARGE");
  });

  it("モデルが無ければ 400", async () => {
    vi.mocked(resolveModelConfig).mockReturnValue(null as never);
    expect((await post({ language: "ja", steps, image: okImage })).status).toBe(400);
  });

  it("画像を読めないモデルは MODEL_NO_VISION", async () => {
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "openai", modelId: "gpt-oss-120b", apiBase: "http://x/v1" } as never);
    const res = await post({ language: "ja", steps, image: okImage });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("MODEL_NO_VISION");
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("名前で読めないと推し量るモデルでも、利用者が画像を読めると決めていれば読む", async () => {
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "openai-compatible", modelId: "my-private-model", apiBase: "http://x/v1", vision: true } as never);
    const res = await post({ language: "ja", steps, image: okImage });
    expect(res.status).toBe(200);
    expect(runAgentLoop).toHaveBeenCalledTimes(1);
  });

  it("名前で読めると推し量るモデルでも、読めないと決めていれば MODEL_NO_VISION", async () => {
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "anthropic", modelId: "claude-sonnet-5-5", vision: false } as never);
    const res = await post({ language: "ja", steps, image: okImage });
    expect((await res.json()).code).toBe("MODEL_NO_VISION");
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("出力が切れていたら 502・読めない出力も 502", async () => {
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "{", finishReason: "length", model: "m1" } as never);
    expect((await post({ language: "ja", steps, image: okImage })).status).toBe(502);
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "読めません", model: "m1" } as never);
    expect((await post({ language: "ja", steps, image: okImage })).status).toBe(502);
  });

  it("他のサイトの Origin からの POST は書き込みの守りで 403", async () => {
    const res = await post({ language: "ja", steps, image: okImage }, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });
});

describe("POST /api/paper-notes/read の flow", () => {
  beforeEach(() => {
    vi.mocked(runAgentLoop).mockClear();
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "anthropic", modelId: "m1" } as never);
  });

  it("flow が不正なら 400", async () => {
    for (const flow of [{ edges: [{ from: 1, to: 3 }] }, { edges: [{ from: 1, to: 1 }] }, "x", null]) {
      const res = await post({ language: "ja", steps, flow, image: okImage });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("flow is invalid.");
    }
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("flow を渡すと、プロンプトに矢印が入り、edge を返す", async () => {
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({ entries: [{ text: "10 分置く", step: 2, kind: "add", edge: [1, 2], box: null }] }),
      model: "m1",
    } as never);
    const res = await post({ language: "ja", steps, flow: { edges: [{ from: 1, to: 2 }] }, image: okImage });
    expect(res.status).toBe(200);
    expect((await res.json()).entries[0]).toMatchObject({ step: 2, edge: [1, 2] });
    expect(vi.mocked(runAgentLoop).mock.calls[0][0].systemPrompt).toContain("1 -> 2");
  });

  it("edges: [] は「図あり・矢印なし」。プロンプトに図の指示と diagram が入り、flow なしとは別になる", async () => {
    await post({ language: "ja", steps, image: okImage });
    const base = vi.mocked(runAgentLoop).mock.calls[0][0].systemPrompt;
    await post({ language: "ja", steps, flow: { edges: [] }, image: okImage });
    const p = vi.mocked(runAgentLoop).mock.calls[1][0].systemPrompt;
    expect(p).not.toBe(base);
    expect(p).toContain("(no step-to-step arrows)");
    expect(p).toContain('"diagram"');
  });
});

describe("POST /api/paper-notes/read（工程の図 flow.boxes）", () => {
  const boxes = [{ n: 1, title: "混合" }, { n: 2, title: "焼成" }];
  beforeEach(() => vi.mocked(runAgentLoop).mockClear());

  it("steps が空でも、flow.boxes が 1 個以上あれば受ける。operation を返す", async () => {
    vi.mocked(runAgentLoop).mockResolvedValueOnce({
      message: JSON.stringify({ entries: [{ text: "30 分", step: null, kind: "add", operation: 2, box: null }] }),
      model: "m1",
    } as never);
    const res = await post({ language: "ja", steps: [], flow: { edges: [{ from: 1, to: 2 }], boxes }, image: okImage });
    expect(res.status).toBe(200);
    expect((await res.json()).entries[0]).toMatchObject({ step: null, operation: 2, diagram: true });
    const p = vi.mocked(runAgentLoop).mock.calls[0][0].systemPrompt;
    expect(p).toContain("1. 混合");
    expect(p).toContain("1 -> 2");
  });

  it("steps が空でも、boxes が不正なら 400", async () => {
    expect((await post({ language: "ja", steps: [], flow: { edges: [], boxes: [{ n: 2, title: "x" }] }, image: okImage })).status).toBe(400);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("矢印の番号は boxes の数で確かめる", async () => {
    expect((await post({ language: "ja", steps, flow: { edges: [{ from: 1, to: 3 }], boxes }, image: okImage })).status).toBe(400);
    expect((await post({ language: "ja", steps, flow: { edges: [{ from: 1, to: 2 }], boxes }, image: okImage })).status).toBe(200);
  });
});

describe("POST /api/paper-notes/transcribe", () => {
  const postT = (body: unknown, headers: Record<string, string> = {}) =>
    app.request("http://localhost/api/paper-notes/transcribe", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  beforeEach(() => {
    vi.mocked(runAgentLoop).mockReset();
    vi.mocked(runAgentLoop).mockResolvedValue({
      message: "```markdown\n## 題\n- a [?]\n```",
      model: "m1",
      tokenUsage: { inputTokens: 1, outputTokens: 2 },
    } as never);
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "anthropic", modelId: "m1" } as never);
  });

  it("書き起こしを返し、画像を user メッセージのパートで渡す", async () => {
    const res = await postT({ language: "ja", image: okImage });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.markdown).toBe("## 題\n- a [?]");
    expect(json.model).toBe("m1");
    const call = vi.mocked(runAgentLoop).mock.calls[0][0];
    expect(call.feature).toBe("paperNotes.transcribe");
    expect(call.maxSteps).toBe(1);
    expect(call.temperature).toBe(0);
    expect(call.systemPrompt).toContain("Markdown only");
    expect((call.messages[0].content as Array<{ type: string }>).map((p) => p.type)).toEqual(["text", "image"]);
  });

  it("不正な JSON・language・画像は 400（読み取りは始めない）", async () => {
    expect((await postT("{not json")).status).toBe(400);
    expect((await postT({ language: "fr", image: okImage })).status).toBe(400);
    expect((await postT({ language: "ja" })).status).toBe(400);
    expect((await postT({ language: "ja", image: { data: "https://example.com/a.png", mediaType: "image/png" } })).status).toBe(400);
    expect((await postT({ language: "ja", image: { data: "iVBOR", mediaType: "image/gif" } })).status).toBe(400);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("大きすぎる画像は 413", async () => {
    const res = await postT({ language: "ja", image: { data: "A".repeat(8 * 1024 * 1024 + 1), mediaType: "image/jpeg" } });
    expect(res.status).toBe(413);
  });

  it("モデルが無ければ 400・画像を読めないモデルは MODEL_NO_VISION", async () => {
    vi.mocked(resolveModelConfig).mockReturnValue(null as never);
    expect((await postT({ language: "ja", image: okImage })).status).toBe(400);
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "openai", modelId: "gpt-oss-120b", apiBase: "http://x/v1" } as never);
    const res = await postT({ language: "ja", image: okImage });
    expect((await res.json()).code).toBe("MODEL_NO_VISION");
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("出力が切れていたら 502・空の出力も 502", async () => {
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "## 題", finishReason: "length", model: "m1" } as never);
    expect((await postT({ language: "ja", image: okImage })).status).toBe(502);
    vi.mocked(runAgentLoop).mockResolvedValueOnce({ message: "  ", model: "m1" } as never);
    expect((await postT({ language: "ja", image: okImage })).status).toBe(502);
  });

  it("他のサイトの Origin からの POST は書き込みの守りで 403", async () => {
    const res = await postT({ language: "ja", image: okImage }, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });
});

describe("POST /api/paper-notes/locate", () => {
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.request("http://localhost/api/paper-notes/locate", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const image = { ...okImage, width: 1500, height: 2000 };
  const lines = ["## 題", "", "| a | b |", "|---|---|", "塩 [?] g"];
  const reply = (message: string, extra = {}) => vi.mocked(runAgentLoop).mockResolvedValue({ message, model: "m1", ...extra } as never);
  beforeEach(() => {
    vi.mocked(runAgentLoop).mockReset();
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "anthropic", modelId: "claude-opus-5-5" } as never);
  });

  it("Claude には画素で聞き、渡された行と同じ並びで返す（空行と表の区切りは聞かない）", async () => {
    reply('```json\n{"lines":[[1,150,200,750,300],[3,150,1000,300,1100]]}\n```');
    const res = await post({ image, lines });
    expect(res.status).toBe(200);
    const boxes = (await res.json()).lineBoxes;
    expect(boxes).toHaveLength(5);
    expect(boxes[0]).toEqual([0.1, 0.1, 0.4, expect.closeTo(0.05)]);
    expect(boxes.slice(1, 4)).toEqual([null, null, null]);
    expect(boxes[4][1]).toBeCloseTo(0.5);
    const call = vi.mocked(runAgentLoop).mock.calls[0][0];
    expect(call.systemPrompt).toContain("1500 pixels wide");
    expect((call.messages[0].content as Array<{ text?: string }>)[0].text).toBe("1: ## 題\n2: | a | b |\n3: 塩 [?] g");
  });

  it("ほかのモデルには 1000 分率で聞く（接続が Anthropic 互換でもモデル ID で決める）。範囲の外の答えは捨てる", async () => {
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "anthropic", modelId: "preview/gemma-4-31B-it" } as never);
    reply('{"lines":[[1,100,200,500,250],[2,100,1500,500,1600],[9,1,1,2,2],[3,"x",1,2,3]]}');
    const boxes = (await (await post({ image, lines })).json()).lineBoxes;
    expect(boxes[0]).toEqual([0.1, 0.2, 0.4, expect.closeTo(0.05)]);
    expect(boxes.slice(1)).toEqual([null, null, null, null]);
    expect(vi.mocked(runAgentLoop).mock.calls[0][0].systemPrompt).toContain("integers from 0 to 1000");
  });

  it("行・寸法が不正なら 400、聞く行が無ければ AI を呼ばない", async () => {
    expect((await post({ image, lines: [] })).status).toBe(400);
    expect((await post({ image, lines: [1] })).status).toBe(400);
    expect((await post({ image, lines: Array(301).fill("a") })).status).toBe(400);
    expect((await post({ image: okImage, lines })).status).toBe(400);
    expect((await post({ image: { ...image, width: 1e9 }, lines })).status).toBe(400);
    expect((await (await post({ image, lines: ["", "```"] })).json()).lineBoxes).toEqual([null, null]);
    expect(runAgentLoop).not.toHaveBeenCalled();
  });

  it("既存のモデルへの聞き方は変えない（番号と 4 つの数の並びで聞く）", async () => {
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "openai-compatible", modelId: "preview/gemma-4-31B-it" } as never);
    reply('{"lines":[]}');
    await post({ image, lines });
    const prompt = vi.mocked(runAgentLoop).mock.calls[0][0].systemPrompt;
    expect(prompt).toContain("give the box around the handwriting of that line only: [number, left, top, right, bottom]. The last four values are integers from 0 to 1000");
    expect(prompt).toContain('- Output JSON only: {"lines":[[1,120,340,560,372]]}');
    expect(prompt).not.toContain("bbox_2d");
  });

  it("Qwen の VL 系には bbox_2d の形で聞き、その形の答えを読む", async () => {
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "openai-compatible", modelId: "preview/Qwen3-VL-30B-A3B-Instruct" } as never);
    reply('```json\n{"lines": [{"line": 1, "bbox_2d": [100, 200, 500, 250]}, {"line": 3, "bbox_2d": [100, 500, 300, 550]}]}\n```');
    const boxes = (await (await post({ image, lines })).json()).lineBoxes;
    expect(boxes[0]).toEqual([0.1, 0.2, 0.4, expect.closeTo(0.05)]);
    expect(boxes[4]).toEqual([0.1, 0.5, expect.closeTo(0.2), expect.closeTo(0.05)]);
    const prompt = vi.mocked(runAgentLoop).mock.calls[0][0].systemPrompt;
    expect(prompt).toContain('{"line": number, "bbox_2d": [left, top, right, bottom]}');
    expect(prompt).toContain("integers from 0 to 1000");
  });

  it("JSON として崩れた返事からは、形の合う行だけを拾う（1 行の崩れでほかの行を捨てない）", async () => {
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "openai-compatible", modelId: "preview/Qwen3-VL-30B-A3B-Instruct" } as never);
    // 括弧が 1 つ多い行と、引用符の紛れた行（実際に返った形）
    reply('{"lines":[{"line":1,"bbox_2d":[100,200,500,250]},{"line":2,"bbox_2d":[[100,300,500,350]},{"line":3,"bbox_2d":":100,500,300,550]}]}');
    let boxes = (await (await post({ image, lines })).json()).lineBoxes;
    expect(boxes[0]).toEqual([0.1, 0.2, 0.4, expect.closeTo(0.05)]);
    expect(boxes[2]).toEqual([0.1, 0.3, 0.4, expect.closeTo(0.05)]);
    expect(boxes[4]).toEqual([0.1, 0.5, expect.closeTo(0.2), expect.closeTo(0.05)]);
    // 並びの形でも、途中で終わった返事でも同じ
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "openai-compatible", modelId: "preview/gemma-4-31B-it" } as never);
    reply('{"lines":[[1,100,200,500,250],[2,100,300,500,350],[3,100,5');
    boxes = (await (await post({ image, lines })).json()).lineBoxes;
    expect(boxes[0]).toEqual([0.1, 0.2, 0.4, expect.closeTo(0.05)]);
    expect(boxes[2]).toEqual([0.1, 0.3, 0.4, expect.closeTo(0.05)]);
    expect(boxes[4]).toBeNull();
    // 並びだけの返事（{"lines": …} の外側が無い）
    reply('[{"line":1,"bbox_2d":[100,200,500,250]}]');
    expect((await (await post({ image, lines })).json()).lineBoxes[0]).toEqual([0.1, 0.2, 0.4, expect.closeTo(0.05)]);
    // 上が先の box_2d と、番号を label の頭に書く形（実際に返った形）
    reply('[{"box_2d":[200,100,250,500],"label":"1: Weigh flour"},{"box_2d":[500,100,550,300],"label":"3: Knead"}]');
    boxes = (await (await post({ image, lines })).json()).lineBoxes;
    expect(boxes[0]).toEqual([0.1, 0.2, 0.4, expect.closeTo(0.05)]);
    expect(boxes[4]).toEqual([0.1, 0.5, expect.closeTo(0.2), expect.closeTo(0.05)]);
  });

  it("1000 分率で頼んだのに写真の画素で答えたページは、画素として読む（下半分の行を捨てない）", async () => {
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "openai-compatible", modelId: "preview/GLM-5.3-Flash" } as never);
    // 写真は 1500×2000。2 行目と 3 行目は 1000 を超える
    reply('{"lines":[[1,150,300,750,400],[2,150,1100,1200,1200],[3,150,1500,600,1600]]}');
    let boxes = (await (await post({ image, lines })).json()).lineBoxes;
    expect(boxes[0]).toEqual([0.1, 0.15, expect.closeTo(0.4), expect.closeTo(0.05)]);
    expect(boxes[2]).toEqual([0.1, 0.55, expect.closeTo(0.7), expect.closeTo(0.05)]);
    expect(boxes[4]).toEqual([0.1, 0.75, expect.closeTo(0.3), expect.closeTo(0.05)]);
    // 1000 を超える行が 1 つだけなら、その行を捨てるだけ（ほかの行の単位は変えない）
    reply('{"lines":[[1,100,200,500,250],[2,100,300,1100,350]]}');
    boxes = (await (await post({ image, lines })).json()).lineBoxes;
    expect(boxes[0]).toEqual([0.1, 0.2, 0.4, expect.closeTo(0.05)]);
    expect(boxes[2]).toBeNull();
    // 写真の画素にも収まらない行があるなら、画素とは読まない
    reply('{"lines":[[1,100,200,500,250],[2,100,300,1100,350],[3,100,2500,600,2600]]}');
    boxes = (await (await post({ image, lines })).json()).lineBoxes;
    expect(boxes[0]).toEqual([0.1, 0.2, 0.4, expect.closeTo(0.05)]);
    expect(boxes[2]).toBeNull();
    expect(boxes[4]).toBeNull();
  });

  it("外側の無い 1 行だけの返事も読み、数だけの並びは読めない返事として扱う", async () => {
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "openai-compatible", modelId: "preview/Qwen3-VL-30B-A3B-Instruct" } as never);
    reply('{"line":1,"bbox_2d":[100,200,500,250]}');
    expect((await (await post({ image, lines })).json()).lineBoxes[0]).toEqual([0.1, 0.2, 0.4, expect.closeTo(0.05)]);
    reply("see note [1]");
    expect((await post({ image, lines })).status).toBe(502);
  });

  it("考えるだけで切れたら、考える量を抑えてもう一度聞く（確かめてあるモデルは考えない）", async () => {
    const cut = { message: "", model: "m1", finishReason: "length" } as never;
    const ok = { message: '{"lines":[[1,100,200,500,250]]}', model: "m1", finishReason: "stop" } as never;
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "openai-compatible", modelId: "preview/Qwen3.6-35B-A3B", apiBase: "https://api.example.com/v1" } as never);
    vi.mocked(runAgentLoop).mockResolvedValueOnce(cut).mockResolvedValueOnce(ok);
    const res = await post({ image, lines });
    expect(res.status).toBe(200);
    expect((await res.json()).lineBoxes[0]).toEqual([0.1, 0.2, 0.4, expect.closeTo(0.05)]);
    const calls = vi.mocked(runAgentLoop).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][0].reasoningEffort).toBeUndefined();
    expect(calls[1][0].reasoningEffort).toBe("none");
    // 2 回目も切れたら 502。手元のサーバーは、やり直さずに 502
    vi.mocked(runAgentLoop).mockReset();
    vi.mocked(runAgentLoop).mockResolvedValue(cut);
    expect((await post({ image, lines })).status).toBe(502);
    expect(runAgentLoop).toHaveBeenCalledTimes(2);
    vi.mocked(runAgentLoop).mockClear();
    vi.mocked(resolveModelConfig).mockReturnValue({ provider: "openai-compatible", modelId: "qwen/qwen3.6-35b-a3b", apiBase: "http://localhost:1234/v1" } as never);
    expect((await post({ image, lines })).status).toBe(502);
    expect(runAgentLoop).toHaveBeenCalledTimes(1);
  });

  it("読めない返事・切れた返事は 502、他のサイトからは 403", async () => {
    reply("見つかりません");
    expect((await post({ image, lines })).status).toBe(502);
    reply('{"lines":[]}', { finishReason: "length" });
    expect((await post({ image, lines })).status).toBe(502);
    expect((await post({ image, lines }, { Origin: "https://evil.example" })).status).toBe(403);
  });
});
