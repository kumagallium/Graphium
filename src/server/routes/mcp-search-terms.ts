// POST /api/mcp/registry/terms — 説明の言葉（「図を書くもの」など）を、公式 MCP Registry の
// 名前に出やすい英語の語に言い換える。検索そのものは画面が GET /api/mcp/registry で語ごとに行う。
//
// AI を使うのはここだけで、渡すのは利用者の言葉だけ（services/mcp-search-terms.ts の守りを参照）。
// 他のサイトからの呼び出しは app.ts の書き込みの守り（isAllowedWriteOrigin）が断る
// （断らないと、利用者の AI のクレジットを他人が使えてしまう）。

import { Hono } from "hono";
import { createModel } from "../services/llm.js";
import { resolveModelConfig } from "../services/header-model.js";
import { runAgentLoop } from "../services/agent-loop.js";
import {
  MCP_TERMS_QUERY_MAX,
  buildMcpSearchTermsSystemPrompt,
  buildMcpSearchTermsUserMessage,
  parseMcpSearchTerms,
} from "../services/mcp-search-terms.js";
import { errorBody, noModelRegisteredBody, outputTruncatedBody } from "../../lib/ai-error-codes.js";
import { describeErrorForLog } from "../services/log-redact.js";
import { askWithCutOffRetryAddingUsage } from "../services/short-thinking.js";

const app = new Hono();

app.post("/registry/terms", async (c) => {
  let body: { query?: unknown; model?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  const query = typeof body.query === "string" ? body.query.trim().slice(0, MCP_TERMS_QUERY_MAX) : "";
  if (!query) return c.json({ error: "query is required" }, 400);

  const modelConfig = resolveModelConfig(c, { modelName: typeof body.model === "string" ? body.model : undefined });
  if (!modelConfig) return c.json(noModelRegisteredBody(), 400);

  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt: buildMcpSearchTermsSystemPrompt(),
      messages: [{ role: "user" as const, content: buildMcpSearchTermsUserMessage(query) }],
      maxSteps: 1,
      feature: "mcp.registryTerms",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
      temperature: 0, // 同じ言葉なら同じ語が出るように
      // 出力の上限は付けない。考えてから答えるモデルは思考も上限に数えられ、1000 では 24 問中 21 問で
      // 語を 1 つも書けないまま終わった（2026-12-26 測定）。語の数は parseMcpSearchTerms が絞る
    }));
    // 考えるだけで接続先の上限を使い切ったら、「合う語が無い」と見分けられるように断る
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    return c.json({ terms: parseMcpSearchTerms(result.message ?? ""), tokenUsage: result.tokenUsage, model: result.model });
  } catch (err) {
    console.error("mcp registry terms error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

export default app;
