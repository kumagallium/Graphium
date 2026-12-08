// ブラウザ実行ツールの代理（bridge）
// 検索索引はブラウザの IndexedDB にあるため、道具の実体はクライアントで動く。
// サーバーには「tool_request をストリームに書き出して結果を待つ」代理ツールだけを置く。
// runAgentLoop の 3 経路はどれも tool.execute を呼ぶので、ループ側は変更不要。

import { tool, jsonSchema } from "ai";

/** クライアントが実行できる道具の固定定義（名前で opt-in。未知の名前は無視） */
export const CLIENT_TOOL_DEFS: Record<string, { description: string; inputSchema: Record<string, unknown> }> = {
  search_my_knowledge: {
    description:
      "Search the user's own Graphium (topics, insights, note bodies, and materials) by keyword and meaning. " +
      "Use it when the context already provided is not enough, to re-query with a rephrased or different angle. " +
      "Each result item is numbered like [#N]; cite them in your answer in the same [#N] form.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", minLength: 1, maxLength: 200, description: "Search query" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  read_my_page: {
    description:
      "Read the full text of a page (note, topic, etc.) that appeared in search results or the provided context. " +
      "Use it when a snippet lacks the conditions, numbers, or steps you need.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string", minLength: 1, description: "A `#N` number from the results, or the exact page title" },
      },
      required: ["ref"],
      additionalProperties: false,
    },
  },
  // ── 段 2: 来歴グラフを辿る道具（ユーザーが付けた PROV ラベルと来歴リンク） ──
  find_notes_using: {
    description:
      "Find the user's notes that use a given material, tool, condition, or output, by the labels the user put on them " +
      "(e.g. a reagent, an instrument, an atmosphere like 'Ar', a temperature). Matches label text, partial matches allowed. " +
      "Use it for questions like 'which experiments used X' or 'other runs with the same tool'. Results are numbered [#N].",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", minLength: 1, maxLength: 200, description: "Material / tool / condition / output name" },
        label: {
          type: "string",
          enum: ["material", "tool", "attribute", "output"],
          description: "Optional: restrict to one kind (attribute = condition/parameter)",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  get_note_steps: {
    description:
      "Get the steps of a note in order, each with the materials, tools, conditions, and outputs labeled in it, plus the step text. " +
      "Use it to read a procedure precisely, or to compare conditions between notes.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string", minLength: 1, description: "A `#N` number from the results, or the exact note title" },
      },
      required: ["ref"],
      additionalProperties: false,
    },
  },
  trace_lineage: {
    description:
      "Trace a note's lineage: upstream = what it was built from (source notes, samples, source files), " +
      "downstream = notes, insights, and topics built from it. Use it for 'where did this result come from' or 'what depends on this'. " +
      "Notes that are only linked with an @ mention in the body are listed separately as connections: they have no direction " +
      "(a later note often @-mentions an earlier one), so decide which came first or built on which from the notes' text and dates, not from the link.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string", minLength: 1, description: "A `#N` number from the results, or the exact note title" },
        direction: { type: "string", enum: ["upstream", "downstream", "both"], description: "Default both" },
        depth: { type: "integer", minimum: 1, maximum: 3, description: "How many hops (default 2)" },
      },
      required: ["ref"],
      additionalProperties: false,
    },
  },
  list_entities: {
    description:
      "List the materials, tools, conditions, and outputs the user has labeled across notes, most shared first. " +
      "Use it when you do not know which label text to pass to find_notes_using.",
    inputSchema: {
      type: "object",
      properties: {
        label: { type: "string", enum: ["material", "tool", "attribute", "output"], description: "Optional kind filter" },
        minNotes: { type: "integer", minimum: 1, description: "Only labels appearing in at least this many notes" },
      },
      additionalProperties: false,
    },
  },
  // ── 書き換え: その場では書き換えず、修正案として出す（利用者が回答の下のカードで反映する） ──
  read_for_edit: {
    description:
      "Read one of the user's own notes or skills for editing. Returns its blocks in order, each with a handle like [b3], " +
      "its type, and its text. Blocks marked read-only cannot be rewritten or deleted (add a block after them instead). " +
      "Call this before propose_edit, and again if you need fresh handles.",
    inputSchema: {
      type: "object",
      properties: {
        target: {
          type: "string",
          minLength: 1,
          maxLength: 300,
          description:
            "\"this note\" for the note the chat is attached to, a note's exact title, or \"skill: <exact skill title>\" for a skill",
        },
      },
      required: ["target"],
      additionalProperties: false,
    },
  },
  propose_edit: {
    description:
      "Suggest edits to a note or skill you read with read_for_edit. This does NOT change anything: the user sees each change " +
      "as a before/after card under your answer and applies or skips it. Keep each change to the blocks that need it; " +
      "do not rewrite blocks that stay the same.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", minLength: 1, maxLength: 300, description: "Same target string you passed to read_for_edit" },
        reason: { type: "string", maxLength: 300, description: "One or two sentences on why, in the user's language" },
        changes: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: {
            type: "object",
            properties: {
              op: { type: "string", enum: ["replace", "insert_after", "delete"] },
              block: { type: "string", description: "Block handle from read_for_edit, e.g. b3" },
              text: {
                type: "string",
                description:
                  "New Markdown for replace / insert_after (headings ##, lists -, 1., quotes >, **bold**, `code`; one block per line)",
              },
            },
            required: ["op", "block"],
            additionalProperties: false,
          },
        },
      },
      required: ["target", "changes"],
      additionalProperties: false,
    },
  },
  propose_chart_style: {
    description:
      "Suggest a new look for a chart block you read with read_for_edit. Use this tool, not propose_edit, for any change to a chart. " +
      "This does NOT change anything: the user sees what would change as a card under your answer and applies or skips it. " +
      "Common requests: reverse an axis (high to low) → config.xAxisDetail.inverse or config.yAxisDetail.inverse = true; " +
      "log scale → ...AxisDetail.log = true; axis range → xMin/xMax/yMin/yMax as strings; same scale on both axes → config.equalAspect = true; " +
      "connect points in table row order (loops, back-and-forth) → seriesStyle.connect = \"data\"; step line → seriesStyle.step = true; " +
      "fill under the line → seriesStyle.area = true; stacked bars → config.chartType = \"bar\" and seriesStyle.stacked = true; " +
      "a second Y axis on the right for one series → perSeries with that series' item { axis: \"right\" } (perSeries item i is series i+1; use {} for series left as they are), name it with config.yRightAxisName; " +
      "a line over bars → perSeries item { type: \"line\" } for that series; " +
      "positions with heights (a peak list, events) as thin vertical lines → that series' perSeries item { type: \"bar\", barWidth: \"line\" }; split into panels stacked vertically (or side by side) → config.panels.rows / cols (series go into the panels in order), join panels to share the axis → config.panels.joinVertical / joinHorizontal; error bars → series [{ index, errorColumn }]; " +
      "a straight-line fit with its equation and R² (calibration line, trend line) → seriesStyle.fit = \"linear\" (or that series' perSeries item); " +
      "a threshold, limit or event line → config.marks [{ kind: \"y-line\" or \"x-line\", value, label }]; a shaded range → config.marks [{ kind: \"y-band\" or \"x-band\", value, to, label }] " +
      "(values are axis values as strings; marks replace the chart's current marks, so keep the ones the user did not ask to remove; [] removes all); " +
      "a box plot (spread of values, median and quartiles, one box per series) → config.chartType = \"box\"; one box per value of another column (per condition, per sample) → series [{ index, groupColumn }] (an empty groupColumn removes it; X is not used by box plots); " +
      "use another column for X or Y → series [{ index, xColumn or yColumn }]. Never tell the user to reorder or edit the table to get these. " +
      "Express the look as a chart figure type: `config` can set chartType " +
      "(line, bar, scatter, histogram, box), xAxisName, yAxisName, yRightAxisName, xAxisKind, xMin/xMax/yMin/yMax/yRightMin/yRightMax (strings), " +
      "aspect, showLegend, legendPosition, legendOrient, showFrame, equalAspect, xAxisDetail/yAxisDetail/yRightAxisDetail " +
      "(show, showLine, showTicks, showLabels, tickInside, showGrid, inverse, log, labelRotate) stack, panels (rows, cols, joinVertical, joinHorizontal, showPanelLabels, labelPosition) and marks " +
      "(up to 20 items of kind, value, to, label, axis: \"right\", panelIndex); `seriesStyle` can set " +
      "lineType, lineWidth, showSymbol, symbol, symbolSize, barWidth, type, connect, step, area, stacked, fit for every series; " +
      "`perSeries` is an array in series order with the same items plus axis (left or right) for one series each, applied over seriesStyle. " +
      "Send only the items to change, using the same shape and values as the chart's current style shown by read_for_edit. " +
      "To choose different columns, pass `series` with 1-based series numbers and column names from the table that series already reads " +
      "(xColumn, yColumn, errorColumn, groupColumn; an empty errorColumn or groupColumn removes it). You cannot add or remove series, change which table a series reads, " +
      "or draw kinds of figures this format has no item for (for example heatmaps, or coloring points by a value). " +
      "If the user asks for something that cannot be expressed this way, do not propose anything: tell them briefly that Graphium " +
      "cannot draw it yet, without suggesting workarounds unless they ask. " +
      "In your reply, describe the change in the user's words; do not mention block handles, tool names or setting keys.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", minLength: 1, maxLength: 300, description: "Same target string you passed to read_for_edit" },
        block: { type: "string", description: "Handle of the chart block from read_for_edit, e.g. b4" },
        reason: { type: "string", maxLength: 300, description: "One or two sentences on why, in the user's language" },
        figureType: {
          type: "object",
          description: "Chart figure type JSON: { config: {...}, seriesStyle: {...}, perSeries: [...] }. id, name and version are optional.",
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            version: { type: "string" },
            config: { type: "object" },
            seriesStyle: { type: "object" },
            perSeries: { type: "array", maxItems: 8, items: { type: "object" } },
          },
        },
        series: {
          type: "array",
          maxItems: 12,
          items: {
            type: "object",
            properties: {
              index: { type: "integer", minimum: 1, description: "Series number as shown by read_for_edit (1-based)" },
              xColumn: { type: "string" },
              yColumn: { type: "string" },
              errorColumn: { type: "string", description: "Empty string removes the error column" },
              groupColumn: { type: "string", description: "Box plots only: one box per value of this column. Empty string removes it" },
            },
            required: ["index"],
            additionalProperties: false,
          },
        },
      },
      required: ["target", "block", "figureType"],
      additionalProperties: false,
    },
  },
  propose_new_chart: {
    description:
      "Suggest adding a new chart that draws tables of a note you read with read_for_edit. Use it when the user asks for a chart or " +
      "figure and the note has the table but no chart for it. This does NOT add anything: the user sees the chart's data and look as " +
      "a card under your answer and adds or skips it. " +
      "`series` lists what to plot: each item has `table` (the handle of a table block from read_for_edit, the ones marked " +
      "\"to draw a chart from it\"), `xColumn` and `yColumn` (column names of that table, exactly as shown), and optionally `errorColumn`. " +
      "Series may read different tables (for example a measured curve from one table and reference positions from another). " +
      "`figureType` sets the look, in the same shape as propose_chart_style: { config, seriesStyle, perSeries } " +
      "(perSeries item i is for series i+1). Examples: one series above another (\"in the row below\", \"upper and lower\", " +
      "comparing a measured curve with reference positions) → config.panels { rows: 2, cols: 1, joinVertical: true }, and the series go " +
      "into the panels in order; a table that lists positions with heights (a peak list, reference positions, events) is not a curve: " +
      "draw it as thin vertical lines with that series' perSeries item { type: \"bar\", barWidth: \"line\" }, never as a connected line; " +
      "a second Y axis → perSeries item { axis: \"right\" }; a fitted straight line → seriesStyle.fit = \"linear\"; " +
      "a box plot → config.chartType = \"box\" (yColumn holds the values; add groupColumn for one box per condition, xColumn is not used but still required); " +
      "threshold lines and shaded ranges → config.marks, as in propose_chart_style. " +
      "When series have very different Y scales (counts in the thousands and relative values up to 100), never draw them on one Y axis: " +
      "use panels, or put one on the right axis. " +
      "The chart is placed right after the first series' table unless `after` names another block. " +
      "You cannot set series names, colors or a caption, and cannot plot data that is not in a table of the note. " +
      "To change a chart that already exists, use propose_chart_style instead. " +
      "In your reply, describe the chart in the user's words; do not mention block handles, tool names or setting keys.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", minLength: 1, maxLength: 300, description: "Same target string you passed to read_for_edit" },
        series: {
          type: "array",
          minItems: 1,
          maxItems: 8,
          items: {
            type: "object",
            properties: {
              table: { type: "string", description: "Handle of a table block from read_for_edit, e.g. b3" },
              xColumn: { type: "string" },
              yColumn: { type: "string" },
              errorColumn: { type: "string" },
              groupColumn: { type: "string", description: "Box plots only: one box per value of this column" },
            },
            required: ["table", "xColumn", "yColumn"],
            additionalProperties: false,
          },
        },
        figureType: {
          type: "object",
          description: "Optional look: { config: {...}, seriesStyle: {...}, perSeries: [...] }, as in propose_chart_style.",
          properties: {
            config: { type: "object" },
            seriesStyle: { type: "object" },
            perSeries: { type: "array", maxItems: 8, items: { type: "object" } },
          },
        },
        after: { type: "string", description: "Optional handle of the block to place the chart after" },
        reason: { type: "string", maxLength: 300, description: "One or two sentences on why, in the user's language" },
      },
      required: ["target", "series"],
      additionalProperties: false,
    },
  },
};

/** 書き換えの道具（検索の節とは別の節で使い方を書く） */
const EDIT_TOOLS = ["read_for_edit", "propose_edit", "propose_chart_style", "propose_new_chart"];

/** 既知の道具名だけを残す（重複も除く） */
export function normalizeClientTools(names: unknown): string[] {
  if (!Array.isArray(names)) return [];
  const out: string[] = [];
  for (const n of names) {
    if (typeof n === "string" && n in CLIENT_TOOL_DEFS && !out.includes(n)) out.push(n);
  }
  return out;
}

/** system prompt に足す道具の使い方の節 */
export function clientToolsPrompt(names: string[]): string {
  const sections: string[] = [];
  if (names.some((n) => !EDIT_TOOLS.includes(n))) sections.push(searchToolsPrompt(names));
  if (names.includes("read_for_edit") && names.includes("propose_edit")) {
    const parts = [EDIT_TOOLS_PROMPT];
    if (names.includes("propose_chart_style")) parts.push(CHART_STYLE_PROMPT);
    if (names.includes("propose_new_chart")) parts.push(NEW_CHART_PROMPT);
    sections.push(parts.join("\n"));
    sections.push(CUSTOM_BLOCK_HTML_PROMPT);
  }
  return sections.join("\n\n");
}

/** 書き換えの道具の使い方の節 */
export const EDIT_TOOLS_PROMPT = [
  "## Editing the user's notes and skills",
  "You cannot change the user's notes or skills directly. When the user asks you to fix, rewrite, add to, or tidy a note or skill, " +
    "suggest the edit with the tools: read_for_edit, then propose_edit.",
  "- Do not say you cannot edit. Do not tell the user to edit it by hand when the tools can suggest the change.",
  "- \"This note\" means the note the chat is attached to. For a skill, pass \"skill: <title>\".",
  "- Change only the blocks that need it, and keep the user's wording elsewhere.",
  "- After proposing, say briefly in your answer what you suggested and why. Say that the user can apply it from the card below; " +
    "never say the change has been made.",
  "- Only use these tools when the user asks for a change. Do not suggest edits on your own while answering a question.",
].join("\n");

/** チャートの見た目の提案の使い方（propose_chart_style があるときだけ書き換えの節に足す） */
export const CHART_STYLE_PROMPT =
  "- To change how a chart looks (axes, ranges, direction, scale, line style, markers, legend, error column), read the note, " +
  "then call propose_chart_style on the chart block. Do not try to rewrite a chart block with propose_edit.\n" +
  "- If a requested chart cannot be made with the items propose_chart_style lists (for example heatmaps, or coloring or sizing " +
  "points by a value), say in one or two sentences that Graphium cannot draw it yet, and stop there. Do not suggest workarounds or " +
  "alternatives unless the user asks for them; if they do, use only the items propose_chart_style lists.\n" +
  "- When you reply about a chart change, say it in the user's words (\"error bars from signal_sd\", \"x axis from high to low\"). " +
  "Do not show block handles, tool names, setting keys or JSON.";

/** 新しいチャートの提案の使い方（propose_new_chart があるときだけ書き換えの節に足す） */
export const NEW_CHART_PROMPT =
  "- To draw a chart when the note has a table but no chart for it yet, read the note, then call propose_new_chart with the table's " +
  "handle and its column names. Do not say you cannot add a chart, and do not ask the user to insert one first. " +
  "A chart can only read tables that are in the note; if the note has no table, say so briefly.\n" +
  "- When the user asks for a usual figure of some kind of data, pick the columns and the look yourself from the column names " +
  "and propose it; do not ask them to choose settings first.";

/**
 * カスタムブロック（自作の HTML）の書き方。ノートの書き換えの道具があるチャットに足す。
 * 利用者は回答の ```html を「実行して見る」で確かめ、「カスタムブロックとしてノートに残す」で残す
 * （名前の書き置きがある HTML だけがカスタムブロックになる。src/blocks/mcp-app/html-keep.ts）
 */
export const CUSTOM_BLOCK_HTML_PROMPT = [
  "## Custom blocks (small tools inside a note)",
  "When the user asks for a small calculator, converter or input form to keep in a note, answer with ONE self-contained " +
    "```html code block. The user runs it, then keeps it as a custom block. Do not use this for ordinary charts or diagrams.",
  "- No external files, CDNs, fonts or network requests (they are blocked). Inline all CSS and JS. Keep it under 500 KB.",
  "- Put this in <head>: <script type=\"application/json\" id=\"graphium-block\">{\"name\":\"<short name>\",\"description\":\"<one line>\"}</script>",
  "- It must work on its own. To save results to the note, talk to the host with JSON-RPC 2.0 over postMessage:",
  "  1) send {jsonrpc:'2.0', id:1, method:'ui/initialize', params:{protocolVersion:'2026-01-26', appInfo:{name, version:'1'}, " +
    "appCapabilities:{availableDisplayModes:['inline']}}} to window.parent with targetOrigin '*'; when its reply (same id) arrives, " +
    "send the notification {jsonrpc:'2.0', method:'ui/notifications/initialized', params:{}}.",
  "  2) on 'ui/notifications/tool-input', fill the form from params.arguments (the input kept last time).",
  "  3) after each successful calculation, send a request 'ui/update-model-context' with params {content:[{type:'text', " +
    "text:<one-line summary>}], structuredContent:{input:<object of the form values>, result:<array of flat row objects, or one flat object>}}.",
  "  4) answer 'ui/resource-teardown' and 'ping' requests with an empty result; report height with 'ui/notifications/size-changed' {height}.",
  "- The host injects default styles (Graphium's colors and fonts) for body, headings, label, text inputs, select, textarea, buttons and small. " +
    "Write layout CSS only. Do NOT set the color, font or background of the page, text, inputs or buttons, and do not wrap everything in a card or border: the block already has a frame. " +
    "For a warning or error text use var(--gb-warn) or var(--gb-danger). Colors inside charts or figures (SVG, canvas) are up to you.",
  "- Available helpers: .gb-row (a 3-column row: label, input, unit), .gb-result (a box for the result), .gb-note (a small note), button.gb-primary (the main button). " +
    "When you need a color, use var(--gb-fg), var(--gb-muted), var(--gb-border), var(--gb-surface), var(--gb-accent), var(--gb-warn) or var(--gb-danger).",
  "- Put a <table> inside .gb-result, or give it class=\"gb-table\"; other tables get no default look. Do not repeat the block's name as a heading (the name is shown above the frame).",
  "- Only accept messages whose event.source is window.parent. Tell the user in one sentence to try it and keep it if it is right. Do not say which button to press: the app shows it as a draft in the block they asked from, or under the code.",
  "- To change an existing custom block (its HTML is usually attached to the message): the HTML is a saved file, not text in the note, " +
    "so do NOT use read_for_edit or propose_edit for it. Answer with the full revised HTML in ONE ```html code block, keep the same " +
    "\"name\" in graphium-block and change only what was asked. Tell the user to try the revised version and keep it if it is right (do not say which button to press).",
].join("\n");

function searchToolsPrompt(names: string[]): string {
  const has = (n: string) => names.includes(n);
  const structural = ["find_notes_using", "get_note_steps", "trace_lineage", "list_entities"].filter(has);
  const lines = [
    "## Searching the user's Graphium",
    "You have tools that search and read the user's own Graphium (`search_my_knowledge`, `read_my_page`).",
  ];
  if (structural.length > 0) {
    lines.push(
      `You also have tools that walk the structure the user recorded (${structural.map((n) => `\`${n}\``).join(", ")}): ` +
        "steps, the materials / tools / conditions / outputs labeled in them, and the links between notes.",
      "- Prefer the structural tools for questions about procedures, conditions, which runs used something, or where a result came from. " +
        "Prefer the text search for ideas, wording, or anything that is not labeled.",
      "- A typical chain: find_notes_using (or search_my_knowledge) → get_note_steps on the hits → compare; trace_lineage when the question is about origin or dependents.",
      "- When the user asks you to write or plan a procedure, first look at how they recorded similar work (find_notes_using / get_note_steps), " +
        "reuse their step, material and tool names for the same things, and say where your proposal differs from what they did before.",
    );
  }
  lines.push(
    "- First consider whether the context already provided is enough to answer.",
    "- Use the tools when it is not enough, when a rephrased query is needed, or for multi-step questions.",
    `- Call them only as much as needed (about ${structural.length > 0 ? 5 : 3} calls per question at most).`,
    "- Cite results from the tools with [#N] just like the provided context.",
  );
  return lines.join("\n");
}

/** 段 1 の 2 道具だけのときの節（従来の文言。テストと後方互換のため残す） */
export const CLIENT_TOOLS_PROMPT = clientToolsPrompt(["search_my_knowledge", "read_my_page"]);

/** tool_result の output の上限（サーバー側の保険） */
export const MAX_TOOL_OUTPUT_CHARS = 20_000;
/** ブラウザからの結果待ちの上限 */
export const TOOL_TIMEOUT_MS = 30_000;

export const TIMEOUT_RESULT = "Error: the tool did not respond in time.";

type Pending = { resolve: (value: string) => void; timer: ReturnType<typeof setTimeout> };

// run_id -> call_id -> pending
const pendingByRun = new Map<string, Map<string, Pending>>();

export type ToolRequestEvent = {
  type: "tool_request";
  run_id: string;
  call_id: string;
  name: string;
  input: unknown;
};

/**
 * tool-result の到着を待っている呼び出しを解決する。
 * 待っている呼び出しが無ければ false（呼び出し側が 404 を返す）。
 */
export function resolveToolResult(
  runId: string,
  callId: string,
  result: { output?: string; error?: string },
): boolean {
  const calls = pendingByRun.get(runId);
  const pending = calls?.get(callId);
  if (!calls || !pending) return false;
  clearTimeout(pending.timer);
  calls.delete(callId);
  if (calls.size === 0) pendingByRun.delete(runId);
  if (typeof result.error === "string" && result.error) {
    pending.resolve(`Error: ${result.error}`);
  } else {
    pending.resolve(String(result.output ?? "").slice(0, MAX_TOOL_OUTPUT_CHARS));
  }
  return true;
}

/** テスト用: 待ち合わせ中の run 数 */
export function pendingRunCountForTest(): number {
  return pendingByRun.size;
}

export type ClientToolBridge = {
  /** runAgentLoop の tools に混ぜる代理ツール */
  tools: Record<string, unknown>;
  /** 待ちを全部捨てて Map から消す（run 終了時・切断時） */
  dispose: () => void;
};

export function createClientToolBridge(params: {
  runId: string;
  names: string[];
  /** tool_request を NDJSON に書き出す */
  emit: (event: ToolRequestEvent) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}): ClientToolBridge {
  const { runId, names, emit, signal, timeoutMs = TOOL_TIMEOUT_MS } = params;
  let disposed = false;

  const dispose = () => {
    disposed = true;
    const calls = pendingByRun.get(runId);
    if (calls) {
      for (const p of calls.values()) {
        clearTimeout(p.timer);
        p.resolve("Error: the run was cancelled.");
      }
      pendingByRun.delete(runId);
    }
  };
  // クライアント切断: 待ちを捨てる（ループ自体は abortSignal で止まる）
  if (signal) {
    if (signal.aborted) dispose();
    else signal.addEventListener("abort", dispose, { once: true });
  }

  const tools: Record<string, unknown> = {};
  for (const name of names) {
    const def = CLIENT_TOOL_DEFS[name];
    if (!def) continue;
    tools[name] = tool({
      description: def.description,
      inputSchema: jsonSchema(def.inputSchema as never),
      execute: async (input: unknown) => {
        if (disposed) return "Error: the run was cancelled.";
        const callId = crypto.randomUUID();
        return new Promise<string>((resolve) => {
          const timer = setTimeout(() => {
            const calls = pendingByRun.get(runId);
            calls?.delete(callId);
            if (calls && calls.size === 0) pendingByRun.delete(runId);
            resolve(TIMEOUT_RESULT);
          }, timeoutMs);
          let calls = pendingByRun.get(runId);
          if (!calls) {
            calls = new Map();
            pendingByRun.set(runId, calls);
          }
          calls.set(callId, { resolve, timer });
          emit({ type: "tool_request", run_id: runId, call_id: callId, name, input });
        });
      },
    } as never);
  }

  return { tools, dispose };
}
