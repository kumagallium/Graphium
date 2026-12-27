// POST /api/wiki/extract-window の route テスト。AI の呼び出し（runAgentLoop）は差し替える

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const runAgentLoop = vi.fn();
const LOCAL = "http://127.0.0.1:1/v1";
const CLOUD = "https://api.example.com/v1";
let apiBase = LOCAL;
const isSelfHosted = vi.fn(async () => apiBase === LOCAL);
vi.mock("../services/model-capacity.js", async (orig) => ({ ...(await orig<object>()), isSelfHostedModel: () => isSelfHosted() }));
vi.mock("../services/agent-loop.js", async (orig) => ({ ...(await orig<object>()), runAgentLoop: (...a: unknown[]) => runAgentLoop(...a) }));
vi.mock("../services/header-model.js", async (orig) => ({
  ...(await orig<object>()),
  resolveModelConfig: () => ({ name: "test", provider: "openai-compatible", modelId: "gpt-oss-120b", apiKey: "test-key", apiBase }),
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
  apiBase = LOCAL;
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
    ["leadingPartial が真偽値でない", { source: { ...valid.source, leadingPartial: "true" } }],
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
    // やり直しのときだけ、同じ頼みの後ろに書き方の念押しが付く
    const [first, second] = runAgentLoop.mock.calls.map((c) => c[0].messages[0].content as string);
    expect(first).not.toContain("could not be read");
    expect(second.startsWith(first)).toBe(true);
    expect(second).toContain("a sentence number never goes there");
  });

  it("やり直しても 3 行未満のとき、形の合う行が多ければ受け取り、崩れた行が多ければ失敗", async () => {
    // 資料は 4 文（最小の行数 3 に届かない）
    const source = { ...valid.source, text: `${valid.source.text}三つ目の文もここに十分な長さで書いてある。四つ目の文もここに十分な長さで書いてある。` };
    runAgentLoop.mockResolvedValue(reply("1 | 1 | 一つ目の事実の文。"));
    const few = await post({ ...valid, source });
    expect(few.status).toBe(200);
    expect(((await few.json()) as any).facts).toHaveLength(1);
    expect(runAgentLoop).toHaveBeenCalledTimes(2);
    runAgentLoop.mockResolvedValue(reply("1 | 1 | 一つ目の事実の文。\nこわれた行\nこわれた行"));
    expect((await post({ ...valid, source })).status).toBe(500);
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

  it("leadingPartial なら先頭の切れ端に番号を振らず、続く短い文は番号を持つ", async () => {
    runAgentLoop.mockResolvedValue(reply("1 | 1 | 一つ目の事実の文。"));
    const res = await post({ ...valid, source: { ...valid.source, text: "た切れ端。短い文だ。", leadingPartial: true } });
    const json = (await res.json()) as any;
    expect(runAgentLoop.mock.calls[0][0].messages[0].content).toContain("(…) た切れ端。\n1: 短い文だ。");
    expect(json.facts[0].quotes).toEqual(["短い文だ。"]);
  });

  describe("読み飛ばした文の読ませ直し", () => {
    const texts = Array.from({ length: 14 }, (_, i) => `これは資料の ${i + 1} 番目の文で、十分な長さがある。`);
    const long = { ...valid, source: { ...valid.source, text: `== 前半 ==\n${texts.slice(0, 7).join("")}\n== 後半 ==\n${texts.slice(7).join("")}` } };
    const first = "1 | 1 | 一つ目の事実の文。\n1 | 2 | 二つ目の事実の文。\n1 | 3 | 三つ目の事実の文。";

    it("元の番号のまま見せて読み、重複を除いて足す", async () => {
      runAgentLoop.mockResolvedValueOnce(reply(first));
      runAgentLoop.mockResolvedValueOnce(reply("1 | 12 | 十二番目の事実の文。\n1 | 4 | 一つ目の事実の文。\nこわれた行"));
      const json = (await (await post(long)).json()) as any;
      const sent = runAgentLoop.mock.calls[1][0].messages[0].content as string;
      expect(sent).toContain("were not used in a first pass");
      expect(sent).toContain(`## 前半\n4: ${texts[3]}`);
      expect(sent).toContain(`14: ${texts[13]}`);
      expect(sent).not.toContain(`3: ${texts[2]}`);
      expect(json.facts).toHaveLength(4);
      expect(json.facts[3].quotes).toEqual([texts[11]]);
      expect(json.badLines).toBe(1);
      expect(json.followUp).toEqual({ runs: 1, sentences: 11, facts: 1 });
      expect(json.tokenUsage.total_tokens).toBe(24);
    });

    it("見せていない番号を指す行は採らない", async () => {
      runAgentLoop.mockResolvedValueOnce(reply(first));
      runAgentLoop.mockResolvedValueOnce(reply("1 | 2 | 使用済みの文を指す行。\n1 | 3-4 | 一部が使用済みの行。\n1 | 12 | 十二番目の事実の文。"));
      const json = (await (await post(long)).json()) as any;
      expect(json.facts.map((f: any) => f.text).slice(3)).toEqual(["十二番目の事実の文。"]);
      expect(json.badLines).toBe(2);
    });

    it.each([
      ["自分で動かすサーバーは 9 分", LOCAL, 9 * 60_000],
      ["クラウドは 2 分", CLOUD, 120_000],
    ])("1 回目が遅いときは読ませ直さない（%s）", async (_name, base, startBy) => {
      apiBase = base;
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        runAgentLoop.mockImplementationOnce(async () => {
          vi.setSystemTime(Date.now() + startBy + 1);
          return reply(first);
        });
        const json = (await (await post(long)).json()) as any;
        expect(runAgentLoop).toHaveBeenCalledTimes(1);
        expect(json.facts).toHaveLength(3);
        expect(json.followUp).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("追加の呼び出しが失敗しても 1 回目を返す", async () => {
      runAgentLoop.mockResolvedValueOnce(reply(first));
      runAgentLoop.mockRejectedValueOnce(new Error("boom"));
      const res = await post(long);
      expect(res.status).toBe(200);
      const json = (await res.json()) as any;
      expect(json.facts).toHaveLength(3);
      expect(json.followUp).toEqual({ runs: 1, sentences: 11, facts: 0 });
    });
  });

  describe("出力の上限で切れた応答", () => {
    const text = Array.from({ length: 14 }, (_, i) => `${i + 1}番目の文はここに十分な長さで書いてある。`).join("");
    const long = { ...valid, source: { ...valid.source, text } };
    const all = Array.from({ length: 14 }, (_, i) => `1 | ${i + 1} | ${i + 1} 番目の事実を書いた文。`).join("\n");
    const cut = (message: string) => ({ ...reply(message), finishReason: "length" });
    const efforts = () => runAgentLoop.mock.calls.map((c) => c[0].reasoningEffort);

    it("行が読めても受け取らず、考えない指定で聞き直す", async () => {
      runAgentLoop.mockResolvedValueOnce(cut(all.split("\n").slice(0, 4).join("\n")));
      runAgentLoop.mockResolvedValueOnce(reply(all));
      const json = (await (await post(long)).json()) as any;
      expect(json.facts).toHaveLength(14);
      expect(json.tokenUsage.total_tokens).toBe(24);
      expect(efforts()).toEqual([undefined, "none"]);
    });

    it("聞き直しても切れたら失敗として返す", async () => {
      runAgentLoop.mockResolvedValue(cut(all));
      const res = await post(long);
      expect(res.status).toBe(500);
      expect(((await res.json()) as any).code).toBe("TOPIC_OUTPUT_UNPARSEABLE");
      expect(efforts()).toEqual([undefined, "none"]);
    });

    it("クラウドでは少なめに考える指定で聞き直し、また切れたら失敗として返す", async () => {
      apiBase = CLOUD;
      runAgentLoop.mockResolvedValue(cut(all));
      expect((await post(long)).status).toBe(500);
      expect(efforts()).toEqual([undefined, "low"]);
    });

    it("一度切れたら読ませ直しも考えない指定で送り、読ませ直しが切れたら最後の行を除いて足す", async () => {
      runAgentLoop.mockResolvedValueOnce(cut(""));
      runAgentLoop.mockResolvedValueOnce(reply(all.split("\n").slice(0, 3).join("\n")));
      runAgentLoop.mockResolvedValueOnce(cut("1 | 4 | 四番目の事実を書いた文。\n1 | 5 | 五番目の事実を書いた途中の"));
      const json = (await (await post(long)).json()) as any;
      expect(json.facts).toHaveLength(4);
      expect(json.facts[3].text).toBe("四番目の事実を書いた文。");
      expect(efforts()).toEqual([undefined, "none", "none"]);
    });
  });

  it("区間の番号を user 部に入れる", async () => {
    runAgentLoop.mockResolvedValue(reply("1 | 1 | 一つ目の事実の文。\n1 | 2 | 二つ目の事実の文。"));
    await post({ ...valid, section: { index: 2, total: 3 } });
    expect(runAgentLoop.mock.calls[0][0].messages[0].content).toContain("Section 2 of 3 (source sentences):");
  });
});
