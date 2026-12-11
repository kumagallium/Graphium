import { describe, it, expect, vi, afterEach } from "vitest";
import {
  CLIENT_TOOL_DEFS,
  createClientToolBridge,
  resolveToolResult,
  normalizeClientTools,
  clientToolsPrompt,
  pendingRunCountForTest,
  MAX_TOOL_OUTPUT_CHARS,
  TIMEOUT_RESULT,
  type ToolRequestEvent,
} from "./client-tool-bridge.js";

type Exec = { execute: (input: unknown, opts: unknown) => Promise<string> };

function setup(opts?: { signal?: AbortSignal; timeoutMs?: number }) {
  const events: ToolRequestEvent[] = [];
  const bridge = createClientToolBridge({
    runId: "run-1",
    names: ["search_my_knowledge"],
    emit: (e) => events.push(e),
    ...opts,
  });
  const exec = (bridge.tools.search_my_knowledge as Exec).execute;
  return { events, bridge, exec };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("normalizeClientTools", () => {
  it("未知の名前・重複・非配列を落とす", () => {
    expect(normalizeClientTools(["search_my_knowledge", "x", "search_my_knowledge", "read_my_page"])).toEqual([
      "search_my_knowledge",
      "read_my_page",
    ]);
    expect(normalizeClientTools(undefined)).toEqual([]);
  });
});

describe("client-tool-bridge", () => {
  it("tool_request を書き出し、結果で解決する", async () => {
    const { events, exec, bridge } = setup();
    const p = exec({ query: "q" }, {});
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "tool_request", run_id: "run-1", name: "search_my_knowledge", input: { query: "q" } });
    expect(resolveToolResult("run-1", events[0].call_id, { output: "hit" })).toBe(true);
    await expect(p).resolves.toBe("hit");
    expect(pendingRunCountForTest()).toBe(0);
    bridge.dispose();
  });

  it("error は Error: 付きの結果になる", async () => {
    const { events, exec } = setup();
    const p = exec({ query: "q" }, {});
    resolveToolResult("run-1", events[0].call_id, { error: "boom" });
    await expect(p).resolves.toBe("Error: boom");
  });

  it("output は 20,000 字で切る", async () => {
    const { events, exec } = setup();
    const p = exec({ query: "q" }, {});
    resolveToolResult("run-1", events[0].call_id, { output: "a".repeat(MAX_TOOL_OUTPUT_CHARS + 5) });
    expect((await p).length).toBe(MAX_TOOL_OUTPUT_CHARS);
  });

  it("未知の call_id / run_id は false（404 相当）", async () => {
    const { events, exec } = setup();
    const p = exec({ query: "q" }, {});
    expect(resolveToolResult("run-1", "nope", { output: "x" })).toBe(false);
    expect(resolveToolResult("other", events[0].call_id, { output: "x" })).toBe(false);
    resolveToolResult("run-1", events[0].call_id, { output: "ok" });
    await p;
    // 解決済みの再送も false
    expect(resolveToolResult("run-1", events[0].call_id, { output: "x" })).toBe(false);
  });

  it("タイムアウトするとエラー文字列を返し、後から来た結果は 404 相当", async () => {
    vi.useFakeTimers();
    const { events, exec } = setup({ timeoutMs: 30_000 });
    const p = exec({ query: "q" }, {});
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(p).resolves.toBe(TIMEOUT_RESULT);
    expect(resolveToolResult("run-1", events[0].call_id, { output: "late" })).toBe(false);
    expect(pendingRunCountForTest()).toBe(0);
  });

  it("abort で待ちを全部捨てる", async () => {
    const ac = new AbortController();
    const { events, exec } = setup({ signal: ac.signal });
    const p1 = exec({ query: "a" }, {});
    const p2 = exec({ query: "b" }, {});
    ac.abort();
    await expect(p1).resolves.toMatch(/^Error:/);
    await expect(p2).resolves.toMatch(/^Error:/);
    expect(pendingRunCountForTest()).toBe(0);
    expect(resolveToolResult("run-1", events[0].call_id, { output: "x" })).toBe(false);
    // abort 後の新規呼び出しは request を出さない
    await expect(exec({ query: "c" }, {})).resolves.toMatch(/^Error:/);
    expect(events).toHaveLength(2);
  });

  it("dispose で Map から消える", async () => {
    const { exec, bridge } = setup();
    const p = exec({ query: "q" }, {});
    bridge.dispose();
    await p;
    expect(pendingRunCountForTest()).toBe(0);
  });
});

describe("clientToolsPrompt（段 2 の来歴の道具）", () => {
  it("段 1 の 2 道具だけなら従来の文言（呼び出し 3 回まで）", async () => {
    const { clientToolsPrompt, CLIENT_TOOLS_PROMPT } = await import("./client-tool-bridge");
    const p = clientToolsPrompt(["search_my_knowledge", "read_my_page"]);
    expect(p).toBe(CLIENT_TOOLS_PROMPT);
    expect(p).not.toContain("find_notes_using");
    expect(p).toContain("about 3 calls");
  });

  it("来歴の道具があれば使い分けと典型の流れを足し、呼び出しは 5 回まで", async () => {
    const { clientToolsPrompt, normalizeClientTools } = await import("./client-tool-bridge");
    const names = normalizeClientTools([
      "search_my_knowledge",
      "read_my_page",
      "find_notes_using",
      "get_note_steps",
      "trace_lineage",
      "list_entities",
    ]);
    expect(names).toHaveLength(6);
    const p = clientToolsPrompt(names);
    expect(p).toContain("`find_notes_using`, `get_note_steps`, `trace_lineage`, `list_entities`");
    expect(p).toContain("find_notes_using (or search_my_knowledge) → get_note_steps");
    expect(p).toContain("about 5 calls");
  });
});

describe("書き換えの道具", () => {
  it("書き換えの道具だけなら、書き換えの節だけを足す（検索の節は出さない）", () => {
    expect(normalizeClientTools(["read_for_edit", "propose_edit"])).toEqual(["read_for_edit", "propose_edit"]);
    const prompt = clientToolsPrompt(["read_for_edit", "propose_edit"]);
    expect(prompt).toContain("## Editing the user's notes and skills");
    expect(prompt).not.toContain("search_my_knowledge");
  });

  it("チャートの見た目の道具は許可され、書き換えの節に使い方が足される（検索の節は出さない）", () => {
    const names = ["read_for_edit", "propose_edit", "propose_chart_style"];
    expect(normalizeClientTools(names)).toEqual(names);
    const prompt = clientToolsPrompt(names);
    expect(prompt).toContain("propose_chart_style");
    expect(prompt).not.toContain("search_my_knowledge");
    // 表せない注文は短く断り、勝手な代案を出さない（実モデルで、無い機能の代案を出したため）
    expect(CLIENT_TOOL_DEFS.propose_chart_style.description).toMatch(/cannot draw it yet/);
    expect(prompt).toMatch(/Do not suggest workarounds/);
    // 返答に内部の名前を出さない
    expect(prompt).toMatch(/Do not show block handles/);
    expect(clientToolsPrompt(["read_for_edit", "propose_edit"])).not.toContain("propose_chart_style");
  });

  it("新しいチャートの道具は許可され、使い方が足される（チャートを足せないとは言わせない）", () => {
    const names = ["read_for_edit", "propose_edit", "propose_chart_style", "propose_new_chart"];
    expect(normalizeClientTools(names)).toEqual(names);
    const prompt = clientToolsPrompt(names);
    expect(prompt).toMatch(/Do not say you cannot add a chart/);
    expect(prompt).not.toContain("search_my_knowledge");
    expect(CLIENT_TOOL_DEFS.propose_new_chart.inputSchema.required).toEqual(["target", "series"]);
    // 注釈（データ座標）も頼める。形・色・例・表の値を読んでから座標を決めることが説明にある
    for (const name of ["propose_chart_style", "propose_new_chart"]) {
      const def = CLIENT_TOOL_DEFS[name];
      expect((def.inputSchema.properties as Record<string, unknown>).annotations).toBeTruthy();
      expect(def.description).toMatch(/annotations/);
      expect(def.description).toMatch(/vermillion/);
      expect(def.description).toMatch(/\{ cat:/);
      expect(def.description).toMatch(/Read the table's values first/);
      expect(def.description).toMatch(/peak/);
    }
    expect(clientToolsPrompt(names.slice(0, 3))).not.toContain("propose_new_chart");
  });

  it("計算の道具は許可され、表の計算は HTML ではなく計算ブロックへ向ける", () => {
    const names = ["read_for_edit", "propose_edit", "propose_calc"];
    expect(normalizeClientTools(names)).toEqual(names);
    const prompt = clientToolsPrompt(names);
    expect(prompt).toMatch(/call propose_calc/);
    expect(prompt).toMatch(/prefer it over an HTML calculator/);
    // カスタムブロック（HTML）の節も、表の計算には使わないと書く
    expect(prompt).toMatch(/do not use it for calculations from the note's tables/);
    expect(CLIENT_TOOL_DEFS.propose_calc.inputSchema.required).toEqual(["target", "source"]);
    expect(CLIENT_TOOL_DEFS.propose_calc.description).toMatch(/polyfit/);
    expect(clientToolsPrompt(["read_for_edit", "propose_edit"])).not.toContain("call propose_calc");
  });

  it("検索の道具と一緒なら両方の節を足す", () => {
    const prompt = clientToolsPrompt(["search_my_knowledge", "read_my_page", "read_for_edit", "propose_edit"]);
    expect(prompt).toContain("## Searching the user's Graphium");
    expect(prompt).toContain("## Editing the user's notes and skills");
  });
});
