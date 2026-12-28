// @vitest-environment jsdom
// runAgent の NDJSON 読み取り（clientTools 指定時）のテスト。fetch をモックする

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../skill/skill-service", () => ({ loadKnowledgeSchemaPrompt: vi.fn().mockResolvedValue("schema") }));

import { runAgent } from "./api";
import { mcpConnectionFailures } from "./mcp-connection-failures";

const enc = new TextEncoder();
/** チャンクを分割して流す NDJSON ストリーム応答（行の途中で切れる場合も再現できる） */
function ndjson(chunks: string[]): Response {
  return new Response(new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  }), { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
}

const RESULT = { session_id: "s", message: "done", tool_calls: [], provenance_id: null, token_usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }, model: null };
const req = { message: "q" };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("runAgent（clientTools）", () => {
  it("tool_request を実行して tool-result を POST し、result を返す", async () => {
    const lines = [
      JSON.stringify({ type: "run", run_id: "r1" }) + "\n",
      JSON.stringify({ type: "tool_request", run_id: "r1", call_id: "c1", name: "search_my_knowledge", input: { query: "q" } }).slice(0, 30),
      JSON.stringify({ type: "tool_request", run_id: "r1", call_id: "c1", name: "search_my_knowledge", input: { query: "q" } }).slice(30) + "\n",
      JSON.stringify({ type: "ping" }) + "\n",
      JSON.stringify({ type: "result", ...RESULT }) + "\n",
    ];
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/agent/run/tool-result") ? new Response(null, { status: 204 }) : ndjson(lines));
    const execute = vi.fn().mockResolvedValue("OUT");
    const res = await runAgent(req, undefined, { clientTools: { names: ["search_my_knowledge"], execute } });
    expect(res).toEqual(RESULT);
    expect(execute).toHaveBeenCalledWith("search_my_knowledge", { query: "q" });
    const runCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/agent/run"))!;
    expect(JSON.parse(runCall[1].body).client_tools).toEqual(["search_my_knowledge"]);
    await vi.waitFor(() => {
      const post = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/agent/run/tool-result"));
      expect(post).toBeTruthy();
      expect(JSON.parse(post![1].body)).toEqual({ run_id: "r1", call_id: "c1", output: "OUT" });
    });
  });

  it("execute が投げたら error として返す", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/agent/run/tool-result")
        ? new Response(null, { status: 204 })
        : ndjson([
            JSON.stringify({ type: "tool_request", run_id: "r1", call_id: "c1", name: "x", input: {} }) + "\n",
            JSON.stringify({ type: "result", ...RESULT }) + "\n",
          ]));
    const execute = vi.fn().mockRejectedValue(new Error("bad"));
    await runAgent(req, undefined, { clientTools: { names: ["x"], execute } });
    await vi.waitFor(() => {
      const post = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/agent/run/tool-result"));
      expect(JSON.parse(post![1].body)).toMatchObject({ call_id: "c1", error: "bad" });
    });
  });

  it("error 行は code 付き Error を投げる", async () => {
    fetchMock.mockResolvedValue(ndjson([JSON.stringify({ type: "error", error: "no model", code: "NO_MODEL_REGISTERED" }) + "\n"]));
    await expect(runAgent(req, undefined, { clientTools: { names: ["x"], execute: vi.fn() } }))
      .rejects.toMatchObject({ message: "no model", code: "NO_MODEL_REGISTERED" });
  });

  it("result 無しで終わったらエラー", async () => {
    fetchMock.mockResolvedValue(ndjson([JSON.stringify({ type: "run", run_id: "r1" }) + "\n"]));
    await expect(runAgent(req, undefined, { clientTools: { names: ["x"], execute: vi.fn() } }))
      .rejects.toThrow(/without a result/);
  });

  it("オプション未指定なら従来どおり JSON を返し client_tools を付けない", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(RESULT), { status: 200 }));
    expect(await runAgent(req)).toEqual(RESULT);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty("client_tools");
  });
});

describe("runAgent（実行前の確認）", () => {
  const approvalLine = JSON.stringify({
    type: "approval_request",
    run_id: "r1",
    call_id: "a1",
    name: "post_message",
    title: "Post a message",
    server: "slack",
    input: { text: "hi" },
  }) + "\n";

  it("いつも tool_approval を送り、JSON で返れば従来どおり読む", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(RESULT), { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(runAgent(req)).resolves.toEqual(RESULT);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ tool_approval: true });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).client_tools).toBeUndefined();
  });

  it("approval_request を confirmTool に渡し、返事を approval に POST する（clientTools 無しでも読む）", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/agent/run/approval")
        ? new Response(null, { status: 204 })
        : ndjson([approvalLine, JSON.stringify({ type: "result", ...RESULT }) + "\n"]));
    const confirmTool = vi.fn().mockResolvedValue(true);
    await expect(runAgent(req, undefined, { confirmTool })).resolves.toEqual(RESULT);
    expect(confirmTool).toHaveBeenCalledWith(
      { server: "slack", name: "post_message", title: "Post a message", input: { text: "hi" } },
      undefined,
    );
    await vi.waitFor(() => {
      const post = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/agent/run/approval"));
      expect(JSON.parse(post![1].body)).toEqual({ run_id: "r1", call_id: "a1", approved: true });
    });
  });

  it("confirmTool が投げたら、やめた（approved: false）と返す", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/agent/run/approval")
        ? new Response(null, { status: 204 })
        : ndjson([approvalLine, JSON.stringify({ type: "result", ...RESULT }) + "\n"]));
    await runAgent(req, undefined, { confirmTool: vi.fn().mockRejectedValue(new Error("x")) });
    await vi.waitFor(() => {
      const post = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/agent/run/approval"));
      expect(JSON.parse(post![1].body)).toMatchObject({ approved: false });
    });
  });

  it("確かめる理由・送る先・指紋を confirmTool に渡す（知らない理由は捨てる）", async () => {
    const line = JSON.stringify({
      type: "approval_request",
      run_id: "r1",
      call_id: "a2",
      name: "fetch_page",
      server: "web",
      input: { url: "https://a.example/" },
      reasons: ["url", "bogus"],
      urls: ["https://a.example/", 3],
      fingerprint: "f1",
    }) + "\n";
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/agent/run/approval")
        ? new Response(null, { status: 204 })
        : ndjson([line, JSON.stringify({ type: "result", ...RESULT }) + "\n"]));
    const confirmTool = vi.fn().mockResolvedValue(false);
    await runAgent(req, undefined, { confirmTool });
    expect(confirmTool).toHaveBeenCalledWith(
      { server: "web", name: "fetch_page", input: { url: "https://a.example/" }, reasons: ["url"], urls: ["https://a.example/"], fingerprint: "f1" },
      undefined,
    );
  });
});

describe("runAgent（道具の指紋）", () => {
  beforeEach(() => localStorage.clear());

  it("前回の指紋を送り、結果の指紋と比べて変わった道具を tool_changes に付ける（初回は知らせない）", async () => {
    const reply = (fp: string) =>
      new Response(JSON.stringify({ ...RESULT, tool_fingerprints: { web: { fetch_page: fp } } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    fetchMock.mockResolvedValueOnce(reply("f1"));
    const first = await runAgent(req);
    expect(first.tool_changes).toBeUndefined();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).tool_fingerprints).toEqual({});

    fetchMock.mockResolvedValueOnce(reply("f2"));
    const second = await runAgent(req);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).tool_fingerprints).toEqual({ web: { fetch_page: "f1" } });
    expect(second.tool_changes).toEqual([{ server: "web", tool: "fetch_page", kind: "changed" }]);
  });
});

describe("runAgent（つながらなかった MCP サーバー）", () => {
  beforeEach(() => localStorage.clear());

  it("回答の本文には書かず、端末に覚える。次につながったら消す", async () => {
    const reply = (errors: { name: string; target: string; message: string }[]) =>
      new Response(JSON.stringify({ ...RESULT, mcp_tried: ["web", "chem"], mcp_errors: errors }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    fetchMock.mockResolvedValueOnce(reply([{ name: "chem", target: "http://localhost:1/mcp", message: "ECONNREFUSED" }]));
    const first = await runAgent(req);
    expect(first.message).toBe(RESULT.message);
    expect(Object.keys(mcpConnectionFailures())).toEqual(["chem"]);
    expect(mcpConnectionFailures().chem.message).toBe("ECONNREFUSED");

    fetchMock.mockResolvedValueOnce(reply([]));
    await runAgent(req);
    expect(mcpConnectionFailures()).toEqual({});
  });
});

describe("runAgent のモデル（じっくり調べてから答えるはチャットのモデル）", () => {
  const save = (v: Record<string, unknown>) =>
    localStorage.setItem("graphium-settings", JSON.stringify({ modelTiersV1: true, modelByFeatureV1: true, ...v }));
  afterEach(() => localStorage.clear());
  const sentModel = () => {
    const runCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/agent/run"))!;
    return JSON.parse(runCall[1].body).options?.model;
  };
  const ok = () => new Response(JSON.stringify(RESULT), { status: 200, headers: { "Content-Type": "application/json" } });

  it("道具を渡す（じっくり調べる）ときは、チャットのモデルで頼む", async () => {
    save({ model: "small", chatModel: "strong", preciseModel: "other" });
    fetchMock.mockImplementation(async () => ok());
    await runAgent({ message: "q", options: { model: "small" } }, undefined, { clientTools: { names: ["search_my_knowledge"], execute: vi.fn() } });
    expect(sentModel()).toBe("strong");
  });

  it("チャットのモデルが空欄なら、じっくり調べるときも基本のモデル（翻訳・手順・計画のモデルには回さない）", async () => {
    save({ model: "small", preciseModel: "other" });
    fetchMock.mockImplementation(async () => ok());
    await runAgent({ message: "q", options: { model: "small" } }, undefined, { clientTools: { names: ["search_my_knowledge"], execute: vi.fn() } });
    expect(sentModel()).toBe("small");
  });

  it("ふつうのチャットは呼び出し元のモデル（デフォルト）のまま", async () => {
    save({ model: "small", preciseModel: "strong" });
    fetchMock.mockImplementation(async () => ok());
    await runAgent({ message: "q", options: { model: "small" } });
    expect(sentModel()).toBe("small");
  });
});
