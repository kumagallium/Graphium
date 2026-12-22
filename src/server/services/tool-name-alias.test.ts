// 点入りの MCP 道具名がつながっているだけでチャットが全部失敗した件（2026-12-15）の回帰。
// モデルには受け付けられる名前だけが渡り、実行と記録は本当の名前の道具で行われること。

import { describe, it, expect, beforeEach } from "vitest";
import { jsonSchema, tool } from "ai";
import { aliasToolNames, restoreToolNames } from "./tool-name-alias.js";
import { runAgentLoop } from "./agent-loop.js";
import { resetNativeToolsVerdicts } from "./native-tools-support.js";

const SAFE = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;

describe("aliasToolNames", () => {
  it("どれも受け付けられる名前なら、何も替えず同じものを返す", () => {
    const tools = { search_notes: 1, "get-note": 2 };
    const r = aliasToolNames(tools);
    expect(r.tools).toBe(tools);
    expect(r.realNames.size).toBe(0);
  });

  it("点・空白・日本語・長すぎる名前に、受け付けられる別名を付ける", () => {
    const long = "a".repeat(80);
    const r = aliasToolNames({ "studio.open": 1, "my tool": 2, "検索": 3, [long]: 4, ok: 5 });
    for (const name of Object.keys(r.tools)) expect(name).toMatch(SAFE);
    expect(r.tools.studio_open).toBe(1);
    expect(r.tools.my_tool).toBe(2);
    expect(r.tools.ok).toBe(5);
    expect(r.realNames.get("studio_open")).toBe("studio.open");
    expect(r.realNames.get("a".repeat(64))).toBe(long);
    // 替えていない名前は対応表に入らない
    expect(r.realNames.has("ok")).toBe(false);
    // 道具は 1 つも落ちない
    expect(Object.keys(r.tools)).toHaveLength(5);
  });

  it("別名がほかの道具と重なるときは番号で分け、元からある名前は動かさない", () => {
    const r = aliasToolNames({ "studio.open": "dot", studio_open: "real", "studio open": "space" });
    expect(r.tools.studio_open).toBe("real");
    expect(r.tools.studio_open_2).toBe("dot");
    expect(r.tools.studio_open_3).toBe("space");
    expect(r.realNames.get("studio_open_2")).toBe("studio.open");
    expect(r.realNames.get("studio_open_3")).toBe("studio open");
  });

  it("後ろに並ぶ受け付けられる名前の場所も、別名に取られない", () => {
    const r = aliasToolNames({ "a.b": "dot", a_b: "real" });
    expect(r.tools.a_b).toBe("real");
    expect(r.tools.a_b_2).toBe("dot");
  });

  it("番号を付けても 64 文字に収まる", () => {
    const base = "b".repeat(64);
    const r = aliasToolNames({ [base]: 1, [`${"b".repeat(63)}.`]: 2, [`${"b".repeat(63)}!`]: 3 });
    for (const name of Object.keys(r.tools)) expect(name).toMatch(SAFE);
    expect(Object.keys(r.tools)).toHaveLength(3);
  });

  it("内蔵の道具名と重なる別名は付けない（内蔵の記録が MCP の名前に化けない）", () => {
    const r = aliasToolNames({ "web.search": "mcp" }, ["web_search"]);
    expect(Object.keys(r.tools)).toEqual(["web_search_2"]);
    expect(r.realNames.get("web_search_2")).toBe("web.search");
    expect(r.realNames.has("web_search")).toBe(false);
  });

  it("数字や - で始まる名前は、先頭に _ を足す", () => {
    const r = aliasToolNames({ "3d-view": 1, "-x": 2, ok: 3 });
    expect(Object.keys(r.tools).sort()).toEqual(["_-x", "_3d-view", "ok"]);
    for (const name of Object.keys(r.tools)) expect(name).toMatch(SAFE);
    expect(r.realNames.get("_3d-view")).toBe("3d-view");
  });

  it("日本語だけの名前が複数あっても、見分けのつく別名になる", () => {
    const r = aliasToolNames({ "検索": "a", "取得": "b" });
    expect(Object.keys(r.tools)).toEqual(["tool", "tool_2"]);
    expect(r.realNames.get("tool")).toBe("検索");
    expect(r.realNames.get("tool_2")).toBe("取得");
  });

  it("64 文字ちょうどは替えず、65 文字は 64 文字に切る", () => {
    const ok = "c".repeat(64);
    const over = "d".repeat(65);
    const r = aliasToolNames({ [ok]: 1, [over]: 2 });
    expect(r.tools[ok]).toBe(1);
    expect(r.realNames.get("d".repeat(64))).toBe(over);
  });

  it("__proto__ や constructor という名前でも壊れない", () => {
    const tools: Record<string, unknown> = Object.create(null);
    tools["__proto__"] = "p";
    tools["constructor"] = "c";
    tools["x.y"] = "d";
    const r = aliasToolNames(tools);
    expect(Object.keys(r.tools).sort()).toEqual(["__proto__", "constructor", "x_y"]);
    expect(r.tools["__proto__"]).toBe("p");
  });
});

describe("restoreToolNames", () => {
  it("別名の記録だけを本当の名前に戻す", () => {
    const realNames = new Map([["studio_open", "studio.open"]]);
    const records = [
      { tool_name: "studio_open", input: { a: 1 } },
      { tool_name: "search", input: {} },
    ];
    expect(restoreToolNames(records, realNames)).toEqual([
      { tool_name: "studio.open", input: { a: 1 } },
      { tool_name: "search", input: {} },
    ]);
  });
});

describe("runAgentLoop: 点入りの名前の道具", () => {
  beforeEach(() => resetNativeToolsVerdicts());

  it("モデルには受け付けられる名前で渡り、本当の道具が実行され、記録は本当の名前で返る", async () => {
    const executed: unknown[] = [];
    const tools = {
      "studio.open": tool({
        description: "open the studio",
        inputSchema: jsonSchema({ type: "object", properties: { id: { type: "string" } } }),
        execute: async (input) => {
          executed.push(input);
          return { opened: true };
        },
      }),
    };
    const seenNames: string[][] = [];
    let n = 0;
    const usage = {
      inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 1, text: 1, reasoning: undefined },
    };
    const model = {
      specificationVersion: "v3",
      provider: "test",
      modelId: "m",
      supportedUrls: {},
      doGenerate: async (options: { tools?: Array<{ name: string }> }) => {
        seenNames.push((options.tools ?? []).map((t) => t.name));
        n += 1;
        if (n === 1) {
          return {
            content: [{ type: "tool-call" as const, toolCallId: "c1", toolName: "studio_open", input: JSON.stringify({ id: "s1" }) }],
            finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
            usage,
            warnings: [],
          };
        }
        return { content: [{ type: "text" as const, text: "done" }], finishReason: { unified: "stop" as const, raw: "stop" }, usage, warnings: [] };
      },
      doStream: async () => {
        throw new Error("not used");
      },
    };
    const r = await runAgentLoop({
      model: model as never,
      modelId: "m",
      systemPrompt: "s",
      messages: [{ role: "user", content: "q" }],
      tools,
      modelConfig: { id: "m1", name: "c", provider: "anthropic", modelId: "m", apiKey: "k", apiBase: null } as never,
    });
    expect(seenNames[0]).toEqual(["studio_open"]);
    expect(executed).toEqual([{ id: "s1" }]);
    expect(r.message).toBe("done");
    expect(r.toolCalls.map((t) => t.tool_name)).toEqual(["studio.open"]);
    expect(r.toolCalls[0].output).toEqual({ opened: true });
    // 渡した道具の並びは書き換えない
    expect(Object.keys(tools)).toEqual(["studio.open"]);
  });
});
