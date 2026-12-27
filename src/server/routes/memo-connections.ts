// 関連メモの選び直し API。
// POST /api/memo-connections/pick — 本人のメモと相手の候補を渡すと、AI が「話題は遠いが関係の形が同じ」組だけを選び、
//   似ている点を 1 文で返す。結果は提案で、候補として並べるだけ（残すかは本人が決める）。

import { Hono } from "hono";
import { createModel } from "../services/llm.js";
import { resolveModelConfig } from "../services/header-model.js";
import { runAgentLoop } from "../services/agent-loop.js";
import {
  buildMemoConnectionsSystemPrompt,
  parseMemoConnectionsOutput,
  sanitizeMemoPickItems,
} from "../services/memo-connections.js";
import { noModelRegisteredBody, errorBody, outputTruncatedBody } from "../../lib/ai-error-codes.js";
import { GENERATION_LANGUAGES, isGenerationLanguage } from "../../lib/language.js";
import { describeErrorForLog } from "../services/log-redact.js";
import { askWithCutOffRetryAddingUsage } from "../services/short-thinking.js";

const app = new Hono();

app.post("/pick", async (c) => {
  const body = await c.req.json<{ model?: string; language?: string; items?: unknown }>().catch(() => null);
  if (!body || typeof body !== "object") return c.json({ error: "Invalid JSON body." }, 400);

  if (!isGenerationLanguage(body.language)) {
    return c.json({ error: `language must be one of: ${GENERATION_LANGUAGES.join(", ")}.` }, 400);
  }
  const language = body.language;
  const items = sanitizeMemoPickItems(body.items);
  if (!items) return c.json({ error: "items is invalid." }, 400);

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) return c.json(noModelRegisteredBody(), 400);

  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt: buildMemoConnectionsSystemPrompt(language, items),
      messages: [{ role: "user" as const, content: "Pick the connections." }],
      maxSteps: 1,
      feature: "memoConnections.pick",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
      temperature: 0,
    }));
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    const picks = parseMemoConnectionsOutput(result.message ?? "", items);
    if (!picks) return c.json({ error: "The AI's reply could not be read." }, 502);
    return c.json({ picks, model: result.model, tokenUsage: result.tokenUsage });
  } catch (err) {
    console.error("memo-connections pick error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

export default app;
