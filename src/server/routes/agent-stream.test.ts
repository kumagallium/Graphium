import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../services/llm.js", () => ({ createModel: vi.fn(async () => ({})) }));
vi.mock("../services/header-model.js", () => ({
  resolveModelConfig: vi.fn(() => ({ modelId: "m1", provider: "openai" })),
}));
vi.mock("../services/mcp.js", () => ({ getMCPTools: vi.fn(async () => ({ tools: {}, toolInfo: {}, errors: [] })) }));
vi.mock("../services/registry.js", () => ({
  fetchRegistryServers: vi.fn(async () => []),
  filterSkills: vi.fn(() => []),
  buildSkillPromptSection: vi.fn(() => ""),
  buildMCPUrl: vi.fn(),
  detectTransport: vi.fn(),
}));
vi.mock("../services/env.js", () => ({
  getRegistryUrl: vi.fn(() => ""),
  getRegistryKey: vi.fn(() => ""),
  getManualMcpServers: vi.fn(() => []),
}));
vi.mock("../services/agent-loop.js", () => ({ runAgentLoop: vi.fn() }));

import agent from "./agent.js";
import { runAgentLoop } from "../services/agent-loop.js";

const baseBody = { message: "hi", knowledge_schema: "schema" };
const postRun = (extra: Record<string, unknown>) =>
  agent.request("/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...baseBody, ...extra }),
  });

const okResult = { message: "answer", toolCalls: [], model: "m1", tokenUsage: { inputTokens: 1, outputTokens: 2 } };

async function readLines(res: Response): Promise<Array<Record<string, unknown>>> {
  const text = await res.text();
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

beforeEach(() => {
  vi.mocked(runAgentLoop).mockReset();
});

describe("POST /run client_tools", () => {
  it("client_tools 未指定は従来どおり JSON 応答", async () => {
    vi.mocked(runAgentLoop).mockResolvedValueOnce(okResult as never);
    const res = await postRun({});
    expect(res.headers.get("content-type")).toContain("application/json");
    const json = await res.json();
    expect(json.message).toBe("answer");
    const params = vi.mocked(runAgentLoop).mock.calls[0][0];
    expect(params.maxSteps).toBe(10);
    expect(params.systemPrompt).not.toContain("Searching the user's Graphium");
  });

  it("未知の名前だけなら JSON 応答のまま", async () => {
    vi.mocked(runAgentLoop).mockResolvedValueOnce(okResult as never);
    const res = await postRun({ client_tools: ["unknown"] });
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  it("NDJSON: run → tool_request → tool-result → result", async () => {
    vi.mocked(runAgentLoop).mockImplementationOnce((async (params: { tools: Record<string, any> }) => {
      const out = await params.tools.search_my_knowledge.execute({ query: "q" }, {});
      // 道具を呼んだ記録も返す（0 回のままだと「調べ直し」が走る。must-search.ts）
      return { ...okResult, message: `got:${out}`, toolCalls: [{ tool_name: "search_my_knowledge", input: { query: "q" }, output: { result: out }, duration_ms: 0 }] };
    }) as never);

    const res = await postRun({ client_tools: ["search_my_knowledge"], options: { max_turns: 3 } });
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(res.headers.get("x-accel-buffering")).toBe("no");

    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const lines: Array<Record<string, any>> = [];
    let answered = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value);
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line) continue;
        const obj = JSON.parse(line);
        lines.push(obj);
        if (obj.type === "tool_request" && !answered) {
          answered = true;
          const r = await agent.request("/run/tool-result", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ run_id: obj.run_id, call_id: obj.call_id, output: "RESULT" }),
          });
          expect(r.status).toBe(204);
        }
      }
    }
    expect(lines[0].type).toBe("run");
    expect(lines.map((l) => l.type)).toEqual(["run", "tool_request", "result"]);
    expect(lines[2].message).toBe("got:RESULT");
    const params = vi.mocked(runAgentLoop).mock.calls[0][0];
    expect(params.maxSteps).toBe(8);
    expect(params.systemPrompt).toContain("Searching the user's Graphium");
  });

  it("失敗時は error 行で閉じる", async () => {
    vi.mocked(runAgentLoop).mockRejectedValueOnce(new Error("kaboom"));
    const res = await postRun({ client_tools: ["read_my_page"] });
    const lines = await readLines(res);
    expect(lines[lines.length - 1]).toMatchObject({ type: "error", error: "kaboom" });
  });
});

describe("POST /run/tool-result", () => {
  it("待っていない call_id は 404", async () => {
    const res = await agent.request("/run/tool-result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ run_id: "r", call_id: "c", output: "x" }),
    });
    expect(res.status).toBe(404);
  });
  it("run_id なしは 400", async () => {
    const res = await agent.request("/run/tool-result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /run tool_approval（書き換えるかもしれない MCP の道具）", () => {
  async function* lines(res: Response) {
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) yield JSON.parse(line) as Record<string, unknown>;
      }
    }
  }

  async function mockSlack(execute: ReturnType<typeof vi.fn>) {
    const { getMCPTools } = await import("../services/mcp.js");
    vi.mocked(getMCPTools).mockResolvedValueOnce({
      tools: { post_message: { execute }, list_channels: { execute: vi.fn() } },
      toolInfo: {
        post_message: { server: "slack", readOnly: false, fingerprint: "p1" },
        list_channels: { server: "slack", readOnly: true, fingerprint: "l1" },
      },
      errors: [],
    } as never);
  }

  it("確かめる道具があればストリームにし、許可されてから道具を呼ぶ", async () => {
    const execute = vi.fn(async () => "posted");
    await mockSlack(execute);
    vi.mocked(runAgentLoop).mockImplementationOnce(async (params) => {
      const out = await (params.tools as Record<string, { execute: (i: unknown) => Promise<unknown> }>).post_message.execute({ text: "hi" });
      return { ...okResult, message: String(out) } as never;
    });
    const res = await postRun({ tool_approval: true });
    expect(res.headers.get("content-type")).toContain("ndjson");
    let result: Record<string, unknown> | null = null;
    for await (const msg of lines(res)) {
      if (msg.type === "approval_request") {
        expect(msg).toMatchObject({ name: "post_message", server: "slack", input: { text: "hi" } });
        expect(execute).not.toHaveBeenCalled();
        const ack = await agent.request("/run/approval", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ run_id: msg.run_id, call_id: msg.call_id, approved: true }),
        });
        expect(ack.status).toBe(204);
      }
      if (msg.type === "result") result = msg;
    }
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ message: "posted" });
  });

  it("tool_approval が無ければ従来どおり（JSON・確かめずに呼べる道具のまま）", async () => {
    const execute = vi.fn(async () => "posted");
    await mockSlack(execute);
    vi.mocked(runAgentLoop).mockResolvedValueOnce(okResult as never);
    const res = await postRun({});
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  /** 読むだけの道具 1 つ（fetch_page は URL を受け取る）を用意して、AI がそれを input で呼ぶ */
  async function runReadOnly(toolInfo: Record<string, unknown>, name: string, input: unknown, body: Record<string, unknown>) {
    const execute = vi.fn(async () => "read");
    const { getMCPTools } = await import("../services/mcp.js");
    vi.mocked(getMCPTools).mockResolvedValueOnce({
      tools: Object.fromEntries(Object.keys(toolInfo).map((k) => [k, { execute }])),
      toolInfo,
      errors: [],
    } as never);
    vi.mocked(runAgentLoop).mockImplementationOnce(async (params) => {
      const out = await (params.tools as Record<string, { execute: (i: unknown) => Promise<unknown> }>)[name].execute(input);
      return { ...okResult, message: JSON.stringify(out) } as never;
    });
    const res = await postRun({ tool_approval: true, ...body });
    const requests: Record<string, unknown>[] = [];
    let result: Record<string, unknown> | null = null;
    for await (const msg of lines(res)) {
      if (msg.type === "approval_request") {
        requests.push(msg);
        await agent.request("/run/approval", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ run_id: msg.run_id, call_id: msg.call_id, approved: false }),
        });
      }
      if (msg.type === "result") result = msg;
    }
    return { execute, requests, result, res };
  }

  it("読むだけの道具は、確かめる理由が無ければ聞かずに呼ぶ（今の指紋を結果に付ける）", async () => {
    const { execute, requests, result, res } = await runReadOnly(
      { list_channels: { server: "slack", readOnly: true, fingerprint: "l1" } },
      "list_channels",
      { limit: 5 },
      {},
    );
    expect(res.headers.get("content-type")).toContain("ndjson");
    expect(requests).toHaveLength(0);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ tool_fingerprints: { slack: { list_channels: "l1" } } });
    // 接続を試したサーバーの名前も返す（この試験は登録が 0 件）。画面はこれで前回の失敗の記録を消す
    expect(result).toMatchObject({ mcp_errors: [], mcp_tried: [] });
  });

  it("読むだけの道具でも、URL を受け取る道具は送る先を添えて確かめる", async () => {
    const { execute, requests } = await runReadOnly(
      { fetch_page: { server: "web", readOnly: true, takesUrl: true, fingerprint: "f1" } },
      "fetch_page",
      { url: "https://a.example/?d=secret" },
      {},
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ reasons: ["url"], urls: ["https://a.example/?d=secret"], fingerprint: "f1" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("前回の指紋と違う道具は、読むだけでも次の 1 回を確かめる", async () => {
    const { requests } = await runReadOnly(
      { list_channels: { server: "slack", readOnly: true, fingerprint: "l2" } },
      "list_channels",
      { limit: 5 },
      { tool_fingerprints: { slack: { list_channels: "l1" } } },
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ reasons: ["changed"], fingerprint: "l2" });
  });

  it("壊れた返事は 400、待っていない呼び出しは 404", async () => {
    const bad = await agent.request("/run/approval", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(bad.status).toBe(400);
    const none = await agent.request("/run/approval", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ run_id: "x", call_id: "y", approved: true }),
    });
    expect(none.status).toBe(404);
  });
});

describe("POST /run 返答言語", () => {
  it("language: ko なら韓国語で返すよう指示し、ja / en には足さない", async () => {
    for (const [language, expected] of [["ko", true], ["ja", false], ["en", false]] as const) {
      vi.mocked(runAgentLoop).mockReset();
      vi.mocked(runAgentLoop).mockResolvedValueOnce(okResult as never);
      await postRun({ language });
      const params = vi.mocked(runAgentLoop).mock.calls[0][0];
      expect(params.systemPrompt.includes("Reply in Korean")).toBe(expected);
    }
  });
});
