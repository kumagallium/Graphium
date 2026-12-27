// PROV API ルート
// POST /api/prov/ingest-url — URL から PROV ラベル付きブロック構造を生成
// POST /api/prov/ingest-pdf — PDF 抽出済みテキストから PROV ラベル付きブロック構造を生成
// POST /api/prov/align-labels — 抽出結果の新しい名前を書庫の名前へ寄せる（同じ概念の名寄せ）
// POST /api/prov/plan-from-answer — チャットの回答から計画（振る条件・行・共通手順）を作る
// POST /api/prov/plan-check — 計画の要素ごとに、参考ノート・回答のどちらに根拠があるかを照合する
//
// 処理の流れ:
//   1. (URL の場合) URL を fetch してテキスト抽出（url-fetcher 共通処理）
//      (PDF の場合) クライアント側で pdfjs により抽出したテキストを受け取る
//   2. PROV ingester プロンプトで LLM に投げる
//   3. 構造化 JSON を返す（フロント側で BlockNote ブロックに組み立て）

import { Hono } from "hono";
import { createModel } from "../services/llm.js";
import { resolveModelConfig } from "../services/header-model.js";
import { runAgentLoop, type AgentRunResult } from "../services/agent-loop.js";
import {
  buildProvIngesterSystemPrompt,
  type ProvVocabulary,
  buildProvIngesterUserMessage,
  parseProvIngesterOutput,
  hasHeadingLanguageMismatch,
  findMergedParallelSteps,
  provLanguageRetryNudge,
  PROV_PARALLEL_SPLIT_RETRY_NUDGE,
  looksLikeReplicatedChains,
  PROV_REPLICATED_CHAIN_RETRY_NUDGE,
  type ProvIngesterOutput,
} from "../services/prov-ingester.js";
import { fetchPageAsText, type FetchPageError } from "../services/url-fetcher.js";
import {
  LABEL_ALIGNER_SYSTEM_PROMPT,
  buildLabelAlignerUserMessage,
  hasAlignWork,
  parseLabelAlignerOutput,
  type AlignRequest,
} from "../services/label-aligner.js";
import {
  buildExperimentPlannerSystemPrompt,
  buildExperimentPlannerUserMessage,
  parseExperimentPlanDraft,
  type ExperimentPlanDraft,
} from "../services/experiment-planner.js";
import {
  buildPlanCheckerSystemPrompt,
  buildPlanCheckerUserMessage,
  parsePlanCheckOutput,
  type PlanCheckInput,
} from "../services/plan-checker.js";
import {
  noModelRegisteredBody,
  outputTruncatedBody,
  provStructureFailedBody,
  errorBody,
} from "../../lib/ai-error-codes.js";
import type { ModelConfig } from "../config/models.js";
import { appendSkillSection } from "../services/skill-section.js";
import { describeErrorForLog } from "../services/log-redact.js";
import { askWithCutOffRetry, askWithCutOffRetryAddingUsage, type ShortThinkingEffort } from "../services/short-thinking.js";

const app = new Hono();

// LLM 生成 + パースをまとめて実行し、必要なら 1 回だけ生成し直す。追加呼び出しは
// 最大 1 回（計 2 回）に抑える。リトライ条件は 2 系統:
//   (a) blocks が空 — 出力 JSON が jsonrepair でも直らない、または LLM が手順を
//       全 drop したケース。サンプリング起因なので同一プロンプトで引き直す
//       （gpt-oss-120b × 4 ページ論文 PDF の実測で初回失敗はおよそ 1/4）。
//   (b) 見出しが出力言語と不一致 — gpt-oss 系が stepId に引きずられて H2 見出し
//       だけ英語で書くケース（同実測で約 6 割）。同一プロンプトの引き直しでは
//       また英語になりやすいため、前回出力を assistant として見せて書き直させる
//       （実測 3/3 で日本語化）。書き直しが壊れたら 1 回目の結果を維持する。
//   (c) 並列条件が 1 手順に畳まれている — 0h/1h/3h の 3 回のミリングを 1 ステップに
//       まとめ、パラメータ表に time: 1 h と time: 3 h を並べるケース。どの生成物が
//       どの条件から出たかがグラフから消えるので、(b) と同じ方式で分割させる。
//       (b) と (c) が同時に立つときは (b) を優先する（追加呼び出しは常に最大 1 回）。
//   (d) 同じ手順の並びを、組成などのシリーズの数だけ丸ごと複製している（looksLikeReplicatedChains）。
//       条件が同じ組成シリーズは 1 本の鎖に畳ませる。優先度は (b) (c) の次。
async function generateProvBlocksWithRetry(opts: {
  modelConfig: ModelConfig;
  systemPrompt: string;
  userMessage: string;
  language: string;
  feature: "prov.from-url" | "prov.from-pdf" | "prov.plan";
  /** クライアントが接続を切ったら LLM 呼び出しも止める（再試行も含めて） */
  abortSignal?: AbortSignal;
}): Promise<{ parsed: ProvIngesterOutput; result: AgentRunResult }> {
  const model = await createModel(opts.modelConfig);
  const baseMessages = [{ role: "user" as const, content: opts.userMessage }];
  // 考えるだけで出力の上限を使い切ったら、考える量を抑えてやり直す。一度切れたら、続く呼び出しも抑えたままにする
  let effort: ShortThinkingEffort | undefined;
  const run = async (messages: { role: "user" | "assistant"; content: string }[]) => {
    const asked = await askWithCutOffRetry(opts.modelConfig, effort, (reasoningEffort) =>
      runAgentLoop({
        model,
        modelId: opts.modelConfig.modelId,
        systemPrompt: opts.systemPrompt,
        messages,
        maxSteps: 1,
        feature: opts.feature,
        modelConfig: opts.modelConfig,
        ...(reasoningEffort ? { reasoningEffort } : {}),
        ...(opts.abortSignal ? { abortSignal: opts.abortSignal } : {}),
      }),
    );
    effort = asked.effort;
    return asked.result;
  };

  let result = await run(baseMessages);
  let parsed = parseProvIngesterOutput(result.message);
  if (parsed.blocks.length === 0) {
    console.warn(`[${opts.feature}] PROV blocks が空 (JSON 破損 or 全 drop)、1 回だけ再生成する`);
    result = await run(baseMessages);
    parsed = parseProvIngesterOutput(result.message);
  } else {
    // 書き直し系は 1 回だけ。言語不一致を優先する（読めない見出しの方が痛い）
    const nudge = hasHeadingLanguageMismatch(opts.language, parsed.blocks)
      ? { reason: "見出しが出力言語と不一致", message: provLanguageRetryNudge(opts.language) }
      : findMergedParallelSteps(parsed.blocks).length > 0
        ? { reason: "並列条件が 1 手順に畳まれている", message: PROV_PARALLEL_SPLIT_RETRY_NUDGE }
        : looksLikeReplicatedChains(parsed.blocks)
          ? { reason: "同じ手順の並びをサンプルの数だけ複製している", message: PROV_REPLICATED_CHAIN_RETRY_NUDGE }
          : null;
    if (nudge) {
      console.warn(`[${opts.feature}] ${nudge.reason}、前回出力を見せて 1 回だけ書き直させる`);
      const retryResult = await run([
        ...baseMessages,
        { role: "assistant" as const, content: result.message },
        { role: "user" as const, content: nudge.message },
      ]);
      const reparsed = parseProvIngesterOutput(retryResult.message);
      if (reparsed.blocks.length > 0) {
        result = retryResult;
        parsed = reparsed;
      }
    }
  }
  return { parsed, result };
}

/** 返事から計画やブロックを読み取れなかったときの返し方。返事が上限で切れていたなら、形の失敗でなくそう伝える（直し方が違う） */
function unreadableBody(result: AgentRunResult) {
  return result.finishReason === "length" ? outputTruncatedBody() : provStructureFailedBody();
}

// URL から PROV 構造化ブロックを生成
app.post("/ingest-url", async (c) => {
  const body = await c.req.json<{
    url: string;
    language?: string;
    model?: string;
    vocabulary?: ProvVocabulary;
    /** 利用者のスキル（手順の抽出に足す） */
    skills?: unknown;
  }>();

  if (!body.url) {
    return c.json({ error: "url is required" }, 400);
  }

  // モデル解決: ヘッダー → body.model → デフォルト
  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  // URL fetch
  let page;
  try {
    page = await fetchPageAsText(body.url);
  } catch (err) {
    const e = err as FetchPageError;
    if (typeof e?.status === "number" && typeof e?.message === "string") {
      return c.json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, e.status as 400 | 403 | 500);
    }
    return c.json(errorBody(err), 500);
  }

  if (!page.text || page.text.length < 50) {
    return c.json(
      { error: "Could not extract enough text from the page." },
      400,
    );
  }

  const language = body.language || "en";

  // LLM 呼び出し（open-set 単一 prompt）
  const systemPrompt = appendSkillSection(buildProvIngesterSystemPrompt(language, body.vocabulary), body.skills, "procedure");
  const userMessage = buildProvIngesterUserMessage({
    url: page.url,
    title: page.title || body.url,
    description: page.description,
    text: page.text,
  });

  try {
    const { parsed, result } = await generateProvBlocksWithRetry({
      modelConfig,
      systemPrompt,
      userMessage,
      language,
      feature: "prov.from-url",
      abortSignal: c.req.raw.signal,
    });

    if (parsed.blocks.length === 0) {
      return c.json(unreadableBody(result), 502);
    }

    return c.json({
      title: parsed.title || page.title || body.url,
      blocks: parsed.blocks,
      sourceUrl: page.url,
      sourceTitle: page.title,
      sourceFetchedAt: page.fetchedAt,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("PROV ingest-url error:", describeErrorForLog(err));
    // runAgentLoop 由来の CodedError（認証エラー等）は code を JSON に通す
    return c.json(errorBody(err), 500);
  }
});

// PDF 抽出済みテキストから PROV 構造化ブロックを生成
// PDF パースはクライアント側（pdfjs）で行い、ここでは LLM 呼び出しのみ担当する。
app.post("/ingest-pdf", async (c) => {
  const body = await c.req.json<{
    text: string;
    title?: string;
    language?: string;
    model?: string;
    vocabulary?: ProvVocabulary;
    /** 利用者のスキル（手順の抽出に足す） */
    skills?: unknown;
  }>();

  if (!body.text || body.text.trim().length < 50) {
    return c.json(
      { error: "Could not extract enough text from the PDF." },
      400,
    );
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  // 抽出テキスト冒頭に出力言語ヒントを再掲する。長文中で system 末尾の指示が
  // 軽視されるケースに備えた近接リマインダ（wiki ingester の PDF 経路と同方針）。
  const language = body.language || "en";
  const languageHint =
    language === "ja"
      ? "[出力言語: 日本語で書いてください。タイトルも本文もすべて日本語にしてください]"
      : language === "ko"
        ? "[출력 언어: 한국어로 써 주세요. 제목과 본문을 모두 한국어로 써 주세요]"
        : `[Output language: ${language}]`;
  const titleForPrompt = body.title?.trim() || "(untitled PDF)";

  const userMessage = buildProvIngesterUserMessage({
    url: `pdf://${titleForPrompt}`,
    title: titleForPrompt,
    description: undefined,
    text: `${languageHint}\n\n${body.text}`,
  });
  const systemPrompt = appendSkillSection(buildProvIngesterSystemPrompt(language, body.vocabulary), body.skills, "procedure");

  try {
    const { parsed, result } = await generateProvBlocksWithRetry({
      modelConfig,
      systemPrompt,
      userMessage,
      language,
      feature: "prov.from-pdf",
      abortSignal: c.req.raw.signal,
    });

    if (parsed.blocks.length === 0) {
      return c.json(unreadableBody(result), 502);
    }

    return c.json({
      title: parsed.title || titleForPrompt,
      blocks: parsed.blocks,
      sourceTitle: titleForPrompt,
      sourceFetchedAt: new Date().toISOString(),
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("PROV ingest-pdf error:", describeErrorForLog(err));
    // runAgentLoop 由来の CodedError（認証エラー等）は code を JSON に通す
    return c.json(errorBody(err), 500);
  }
});

// 手順抽出の結果の名寄せ（段 2: 同じ概念）。段 1 の表記ゆれはクライアントで済ませてあり、
// ここに来るのはそれで寄らなかった新しい名前と、書庫の名前の一覧だけ。
// 失敗しても取り込みは止めない（クライアントは段 1 の結果だけで保存する）ので、
// 判断できないときは空の表を返す。
app.post("/align-labels", async (c) => {
  const body = await c.req.json<AlignRequest & { model?: string }>();
  const req: AlignRequest = { labels: body.labels ?? {}, candidates: body.candidates ?? {} };
  if (!hasAlignWork(req)) return c.json({ mapping: {} });

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) return c.json(noModelRegisteredBody(), 400);

  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt: LABEL_ALIGNER_SYSTEM_PROMPT,
      messages: [{ role: "user", content: buildLabelAlignerUserMessage(req) }],
      maxSteps: 1,
      feature: "prov.align-labels",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
    }));
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    return c.json({
      mapping: parseLabelAlignerOutput(result.message, req),
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("PROV align-labels error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// チャットの回答（次の実験の提案）から計画を作る。
//   1. 計画の JSON（振る条件・行・共通手順の文章）を作らせる（壊れたら 1 回だけ引き直す）
//   2. 共通手順の文章を論文と同じ手順抽出に通して、ラベル付きのブロックにする
// 計画ノートと工程ノートの組み立て・名寄せ・保存はクライアントが行う。
app.post("/plan-from-answer", async (c) => {
  const body = await c.req.json<{
    question?: string;
    answer?: string;
    language?: string;
    model?: string;
    vocabulary?: ProvVocabulary;
    /** 利用者のスキル（手順の抽出に足す） */
    skills?: unknown;
  }>();
  const answer = body.answer?.trim() ?? "";
  if (answer.length < 20) return c.json({ error: "The answer is too short to make a plan from." }, 400);
  const language = body.language || "en";

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) return c.json(noModelRegisteredBody(), 400);

  try {
    const model = await createModel(modelConfig);
    let planEffort: ShortThinkingEffort | undefined;
    const planOnce = async () => {
      const asked = await askWithCutOffRetry(modelConfig, planEffort, (reasoningEffort) =>
        runAgentLoop({
          model,
          modelId: modelConfig.modelId,
          systemPrompt: buildExperimentPlannerSystemPrompt(language),
          messages: [{ role: "user", content: buildExperimentPlannerUserMessage({ question: body.question ?? "", answer }) }],
          maxSteps: 1,
          feature: "prov.plan",
          modelConfig,
          ...(reasoningEffort ? { reasoningEffort } : {}),
          abortSignal: c.req.raw.signal,
        }),
      );
      planEffort = asked.effort;
      return asked.result;
    };
    let planResult = await planOnce();
    let plan: ExperimentPlanDraft | null = parseExperimentPlanDraft(planResult.message);
    if (!plan) {
      console.warn("[prov.plan] 計画の JSON が使えない、1 回だけ引き直す");
      planResult = await planOnce();
      plan = parseExperimentPlanDraft(planResult.message);
    }
    if (!plan) return c.json(unreadableBody(planResult), 502);

    const { parsed, result } = await generateProvBlocksWithRetry({
      modelConfig,
      systemPrompt: appendSkillSection(buildProvIngesterSystemPrompt(language, body.vocabulary), body.skills, "procedure"),
      userMessage: buildProvIngesterUserMessage({
        url: `plan://${plan.title}`,
        title: plan.title,
        description: undefined,
        text: plan.procedure,
      }),
      language,
      feature: "prov.plan",
      abortSignal: c.req.raw.signal,
    });
    if (parsed.blocks.length === 0) return c.json(unreadableBody(result), 502);

    const usage = (u?: { input_tokens: number; output_tokens: number; total_tokens: number }) =>
      u ?? { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
    const a = usage(planResult.tokenUsage);
    const b = usage(result.tokenUsage);
    return c.json({
      plan,
      blocks: parsed.blocks,
      model: result.model,
      tokenUsage: {
        input_tokens: a.input_tokens + b.input_tokens,
        output_tokens: a.output_tokens + b.output_tokens,
        total_tokens: a.total_tokens + b.total_tokens,
      },
    });
  } catch (err) {
    console.error("PROV plan-from-answer error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// 計画の根拠の照合（plan-checker.ts）。計画ノートを作ったあとにクライアントが呼ぶ。
// 失敗しても計画ノートは残るので、エラーはそのまま返してクライアントが握りつぶす。
app.post("/plan-check", async (c) => {
  const body = await c.req.json<PlanCheckInput & { language?: string; model?: string }>();
  const input: PlanCheckInput = {
    sources: Array.isArray(body.sources) ? body.sources.filter((s) => s && typeof s.text === "string" && typeof s.title === "string") : [],
    answer: typeof body.answer === "string" ? body.answer : "",
    plan: typeof body.plan === "string" ? body.plan : "",
  };
  if (input.plan.trim().length < 20) return c.json({ error: "The plan is empty." }, 400);
  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) return c.json(noModelRegisteredBody(), 400);
  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt: buildPlanCheckerSystemPrompt(body.language || "en"),
      messages: [{ role: "user", content: buildPlanCheckerUserMessage(input) }],
      maxSteps: 1,
      feature: "prov.plan",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
    }));
    // 切れた返事を「問題なし」と見せない
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    return c.json({ items: parsePlanCheckOutput(result.message, input), tokenUsage: result.tokenUsage, model: result.model });
  } catch (err) {
    console.error("PROV plan-check error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

export default app;
