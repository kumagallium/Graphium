// World-model grounding API route (Phase 2 / PR 2B + 2C, Phase 5: web-grounding).
// POST /api/world-grounding/check
//
// 入力: claimText / language / model（任意）
// 出力: { result: WorldGroundingResult | null, model, tokenUsage, grounded } または { result: null, error }
//
// 失敗時は HTTP 4xx ではなく { result: null, error } で degrade。
// 呼び出し側 facade は result.verdict が null なら cache に書かない（鉄則）。
//
// PR 2C: body の `domain` を廃止。LLM が `tags` を生成して result に含める。
//
// web-grounding（Phase 5 前倒し）:
//   接続済み MCP の検索ツールを判定前に 1 回実行し、その証拠に基づいて判定させる。
//   検索ツールが無い / 結果が空なら従来の parametric 判定にフォールバックする。
//   - grounded=true: 出力 URL は「検索が返した URL」のみ（provenance 保証）。実在検証はスキップ。
//   - grounded=false: 従来どおり whitelist + 実在検証（記憶由来 URL の幻覚対策）。

import { Hono } from "hono";
import { createModel } from "../services/llm.js";
import { resolveModelConfig } from "../services/header-model.js";
import { runAgentLoop, type AgentRunResult } from "../services/agent-loop.js";
import {
  buildWorldGroundingSystemPrompt,
  buildWorldGroundingUserMessage,
  buildWebGroundedSystemPrompt,
  buildWebGroundedUserMessage,
  parseWorldGroundingOutput,
} from "../services/world-grounding.js";
import { discoverAllMcpTools } from "../services/mcp-discovery.js";
import {
  findSearchTool,
  isTrustedGroundingTool,
  runGroundingSearch,
  normalizeUrlForMatch,
} from "../services/grounding-search.js";
import { runBuiltinGroundingSearch } from "../services/grounding-providers.js";
import { describeErrorForLog } from "../services/log-redact.js";

/** 検索道具の発見（接続 + tools/list）にかけてよい時間。超えたら Web 検索なしで照合を続ける */
export const DISCOVERY_TIMEOUT_MS = 12_000;
let discoveryTimeoutMs = DISCOVERY_TIMEOUT_MS;
/** テスト用: 発見の上限を差し替える（引数なしで既定に戻す） */
export function setDiscoveryTimeoutForTest(ms: number = DISCOVERY_TIMEOUT_MS): void {
  discoveryTimeoutMs = ms;
}

/** promise を ms で打ち切る（打ち切られた側の処理は裏で続くが、結果は捨てる） */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(label)), ms);
  });
  // 打ち切ったあとに元の promise が失敗しても、未処理の拒否にしない
  promise.catch(() => {});
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

type TokenUsage = AgentRunResult["tokenUsage"];

/** 2 回呼んだときの使用量を 1 つにまとめる（欄の数が増えても落とさない） */
function addTokenUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  const sum: Record<string, unknown> = { ...a };
  for (const [key, value] of Object.entries(b ?? {})) {
    if (typeof value !== "number") continue;
    const prev = sum[key];
    sum[key] = (typeof prev === "number" ? prev : 0) + value;
  }
  return sum as TokenUsage;
}

const app = new Hono();

app.post("/check", async (c) => {
  const body = await c.req.json<{
    claimText: string;
    language?: string;
    model?: string;
  }>();

  if (!body.claimText || typeof body.claimText !== "string") {
    return c.json({ result: null, error: "claimText is required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    // モデル未登録 → degrade。エラーにはしない（PR 2A 方針 §7）。code だけ添える。
    return c.json({ result: null, error: "no model registered", code: "NO_MODEL_REGISTERED" });
  }

  // ── web-grounding: 判定前に証拠を集める ──
  // 証拠が全く集まらなければ parametric 判定にフォールバックする（= 既存ユーザーの体験は変わらない）。
  const evidenceBlocks: string[] = [];
  const collectedUrls: string[] = [];

  // (1) キーレス既定ソース（Wikipedia + OpenAlex）。キー不要・常時。箱から出してすぐ動く。
  try {
    const builtin = await runBuiltinGroundingSearch(
      body.claimText,
      body.language || "en",
    );
    if (builtin.evidenceText && builtin.urls.length > 0) {
      evidenceBlocks.push(builtin.evidenceText);
      collectedUrls.push(...builtin.urls);
      console.info(
        `[world-grounding] builtin evidence (wikipedia + openalex): ${builtin.urls.length} urls`,
      );
    }
  } catch (err) {
    console.warn(
      "[world-grounding] builtin providers failed:",
      err instanceof Error ? err.message : err,
    );
  }

  // (2) 接続済み MCP 検索ツール（あれば）。広い一般 web を上乗せする。
  try {
    // 道具の発見（接続と tools/list）には全体の上限を置く。接続は 10 秒で切れるが tools/list には
    // 時間切れが無く、検索サーバーが握手だけ返して黙ると照合が終わらなくなる。切れたら Web 検索なしで続ける
    const { tools, toolInfo, skipServers, freeTools, operatorServers } = await withTimeout(
      discoverAllMcpTools(c),
      discoveryTimeoutMs,
      "search discovery timeout",
    );
    // 確認なしで動かしてよいと分かっている検索だけを使う（名前が検索らしいだけの道具は使わない）
    const searchTool = findSearchTool(tools, (name) => isTrustedGroundingTool(name, toolInfo, skipServers, freeTools, operatorServers));
    if (searchTool) {
      const search = await runGroundingSearch(searchTool, body.claimText);
      if (search.evidenceText && search.urls.length > 0) {
        evidenceBlocks.push(`[Web search: ${searchTool.name}]\n${search.evidenceText}`);
        collectedUrls.push(...search.urls);
        console.info(
          `[world-grounding] web evidence via "${searchTool.name}": ${search.urls.length} urls`,
        );
      }
    }
  } catch (err) {
    console.warn(
      "[world-grounding] search discovery failed (degrading):",
      err instanceof Error ? err.message : err,
    );
  }

  const allowedUrls = new Set(
    collectedUrls
      .map((u) => normalizeUrlForMatch(u))
      .filter((x): x is string => !!x),
  );
  const evidenceText = evidenceBlocks.join("\n\n");
  const grounded = !!(evidenceText && allowedUrls.size > 0);
  try {
    const model = await createModel(modelConfig);
    /** 1 回だけ判定させる。withEvidence=false は検索結果を渡さず、モデルの知識だけで答えさせる */
    const judge = async (withEvidence: boolean) => {
      const llmResult = await runAgentLoop({
        model,
        modelId: modelConfig.modelId,
        systemPrompt: withEvidence
          ? buildWebGroundedSystemPrompt(body.language || "en")
          : buildWorldGroundingSystemPrompt(body.language || "en"),
        messages: [
          {
            role: "user" as const,
            content: withEvidence
              ? buildWebGroundedUserMessage({ claimText: body.claimText, evidenceText })
              : buildWorldGroundingUserMessage({ claimText: body.claimText }),
          },
        ],
        maxSteps: 1,
        feature: "world-grounding",
        modelConfig,
        abortSignal: c.req.raw.signal,
      });
      // 検索結果あり: URL は数秒前に検索が返した実在 URL（provenance で保証）。
      // 検索結果なし: URL は一切付けない（記憶由来 URL は捏造リスクが高い）。ref テキストのみ。
      const result = parseWorldGroundingOutput(
        llmResult.message,
        withEvidence ? { mode: "evidence", allowedUrls } : { mode: "none" },
      );
      return { result, model: llmResult.model, tokenUsage: llmResult.tokenUsage };
    };

    const first = await judge(grounded);

    // 検索結果が主張に触れていなかったとき（verdict null）だけ、検索結果なしで聞き直す。
    // 検索は主張文をそのまま検索語にするので、話題の違う論文だけが返ることがある。それを渡すと、
    // 教科書にある主張まで「判定できない」になる（2026-12-17 の測定: 40 件中 19 件）。
    // 検索が 0 件だったときは元から検索結果なしで判定しているので、それと扱いを揃える。
    // 返事が JSON として読めなかったとき（result null）は聞き直さない。
    if (grounded && first.result && first.result.verdict === null) {
      try {
        const second = await judge(false);
        // 「弱い」は採らない。知識だけの「弱い」は「文献を知らない」と同じ意味で、まだ知られていない
        // 主張の「一致なし」という手がかりを消してしまう（同じ測定で 12 件中 7 件が「弱い」に変わった）
        if (second.result?.verdict && second.result.verdict !== "weak") {
          return c.json({
            result: second.result,
            model: second.model,
            tokenUsage: addTokenUsage(first.tokenUsage, second.tokenUsage),
            // 判定は検索結果に基づかない。クライアントは「AI の知識で判定」と示す
            grounded: false,
            // 検索はできたが話題が違った。検索の当たりが変われば確かめられるので、残さず次も検索させる
            rechecked: true,
          });
        }
        first.tokenUsage = addTokenUsage(first.tokenUsage, second.tokenUsage);
      } catch (err) {
        // 聞き直しの失敗で、1 回目の「一致なし」まで失わない
        console.warn(
          "[world-grounding] recheck without evidence failed:",
          err instanceof Error ? err.message : err,
        );
      }
    }

    return c.json({ ...first, grounded });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    console.error("[world-grounding] check error:", describeErrorForLog(err));
    // LLM 呼び出し失敗 → degrade（既存 dedup の fail-open と同じ精神）
    return c.json({ result: null, error: message, grounded });
  }
});

export default app;
