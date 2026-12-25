// サーバーに載せる道具の一覧。index.ts とテストが同じ並びを使う
//（テストは登録された道具を列挙して、外した相手が答えに出ないことを道具ごとに確かめる）。

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerAppTools } from "./app-tools";
import { registerChartOfferTools } from "./chart-offer";
import { registerClaimTools } from "./claim-tools";
import { registerInsightTools } from "./insight-tools";
import { registerMaterialOfferTool } from "./material-offer";
import { registerMediaTools } from "./media-tools";
import { registerNoteRevisionOfferTool } from "./note-revision-offer";
import { registerProcedureTools } from "./procedure-tools";
import { registerReadTools } from "./read-tools";
import { registerTools, type ToolContext } from "./tools";
import { stripInternalChars, unplant } from "./trashed-links";
import { registerTopicTools } from "./topic-tools";
import { registerSourceDateTool } from "./upkeep/source-date";
import { registerUpkeepTools } from "./upkeep/tools";

// JSON の文字列で受ける引数（控えの形は戻す段が要るので、読んだあとに各道具が落とす）と、ファイルの場所
const JSON_ARGS = new Set(["output", "nameMapping"]);
const RAW_ARGS = new Set(["path"]);

/** 受け取った引数の文から、内部の印の文字と控えの形を落とす */
function cleanArgs(value: unknown, key = ""): unknown {
  if (typeof value === "string") {
    if (RAW_ARGS.has(key)) return value;
    return JSON_ARGS.has(key) ? stripInternalChars(value) : unplant(value);
  }
  if (Array.isArray(value)) return value.map((v) => cleanArgs(v, key));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cleanArgs(v, k)]));
}

/** 道具の登録を通る所で 1 回だけ掃除する（あとから足す道具にも効く） */
function withCleanInput(server: McpServer): McpServer {
  return new Proxy(server, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (typeof value !== "function") return value;
      if (prop !== "registerTool") return value.bind(target);
      return (name: string, config: { inputSchema?: unknown }, handler: (...a: unknown[]) => unknown) =>
        value.call(
          target,
          name,
          config,
          // 引数の無い道具は handler(extra) で呼ばれるので触らない
          config?.inputSchema === undefined
            ? handler
            : (args: unknown, ...rest: unknown[]) => handler(cleanArgs(args), ...rest),
        );
    },
  });
}

export function registerAllTools(target: McpServer, ctx: ToolContext = {}): void {
  const server = withCleanInput(target);
  registerTools(server, ctx);
  registerReadTools(server, ctx);
  registerUpkeepTools(server, ctx);
  registerSourceDateTool(server, ctx);
  registerClaimTools(server, ctx);
  registerInsightTools(server, ctx);
  registerProcedureTools(server, ctx);
  registerTopicTools(server, ctx);
  registerMediaTools(server);
  registerMaterialOfferTool(server, ctx);
  registerNoteRevisionOfferTool(server, ctx);
  // 会話の中に画面を描く道具（MCP Apps）。対応していないクライアントには文字の結果だけが届く
  registerAppTools(server, ctx);
  // ノートの表からチャートの案を出し、画面で調整して Graphium の受け取り待ちへ送る（ノートは書き換えない）
  registerChartOfferTools(server, ctx);
}
