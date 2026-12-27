// Wiki API ルート
// POST /api/wiki/ingest — ノートから Wiki ドキュメントを生成
// POST /api/wiki/embed — テキストの embedding を生成

import { Hono } from "hono";
import { createModel } from "../services/llm.js";
import { describeErrorForLog } from "../services/log-redact.js";
import { resolveModelConfig } from "../services/header-model.js";
import { runAgentLoop } from "../services/agent-loop.js";
import {
  parseIngesterOutput,
  type ExistingWikiInfo,
} from "../services/wiki-ingester.js";
import {
  buildFrameBackfillSystemPrompt,
  buildFrameBackfillUserMessage,
  parseFrameBackfillOutput,
  truncateSources,
  type FrameBackfillClaim,
  type FrameBackfillSource,
} from "../services/frame-backfill.js";
import {
  buildLinterSystemPrompt,
  buildGapCoverageSystemPrompt,
  buildGapCoverageUserMessage,
  parseGapCoverage,
  buildLinterWindowMessages,
  lintBudgetForContext,
  mergeWindowIssues,
  mergeWindowQuestions,
  parseLinterOutput,
  detectLocalIssues,
  type WikiSnapshot,
  type LintReport,
  type LintIssue,
  type LintQuestion,
} from "../services/wiki-linter.js";
import { isContextOverflowError } from "../services/local-model.js";
import type { AgentRunResult } from "../services/agent-loop.js";
import { getLintProgress, isLintProgressId, setLintProgress } from "../services/lint-progress.js";

type TokenUsage = AgentRunResult["tokenUsage"];
import {
  parseReliftOutput,
  buildReliftSystemPrompt,
  buildTransferJudgeSystemPrompt,
  parseTransferJudgeOutput,
  buildFoldJudgeSystemPrompt,
  parseFoldJudgeOutput,
  buildAtomDuplicateJudgeSystemPrompt,
  buildAtomDuplicateJudgeUserMessage,
  parseAtomDuplicateJudgeOutput,
  type AtomDuplicateJudgePair,
  buildReinforceJudgeSystemPrompt,
  type ExistingAtomRef,
} from "../services/wiki-atomizer.js";
import {
  applyFoldVerdicts,
  applyReinforceVerdicts,
  applyReliftRewrites,
  applyTransferVerdicts,
  buildAtomizePrompt,
  buildFoldJudgeMessage,
  buildReinforceJudgeMessage,
  buildReliftMessage,
  buildTransferJudgeMessage,
  parseAtomizeOutput,
  parseAtomizeReinforcements,
  planFoldJudge,
  planReinforceJudge,
  planReliftAll,
  planReliftResidual,
  planTransferJudge,
  type ReliftTarget,
} from "../services/wiki-atom-pipeline.js";
import {
  parseRewriterOutput,
  type RewriteSection,
} from "../services/wiki-rewriter.js";
import {
  buildClaimTopicLinkerSystemPrompt,
  buildClaimTopicLinkerUserMessage,
  parseClaimTopicLinkerOutput,
  CLAIM_LINK_MAX_CLAIMS,
  CLAIM_LINK_MAX_TOPICS,
  type ClaimLinkClaimRef,
  type ClaimLinkTopicRef,
} from "../services/wiki-claim-topic-linker.js";
import {
  buildTopicConsolidatorSystemPrompt,
  buildTopicConsolidatorUserMessage,
  parseTopicConsolidatorOutput,
  type TopicConsolidatorExistingRef,
  buildTopicRouterSystemPrompt,
  buildTopicRouterUserMessage,
  parseTopicRouterOutput,
  buildTopicTyperSystemPrompt,
  buildTopicTyperUserMessage,
  parseTopicTyperOutput,
  TOPIC_TYPER_BATCH_SIZE,
  type TopicRouterSource,
  type TopicRouterExistingRef,
  buildSourceTopicReviserSystemPrompt,
  buildSourceTopicReviserUserMessage,
  parseSourceTopicReviserOutput,
  buildTopicMergerSystemPrompt,
  buildTopicMergerUserMessage,
  parseTopicMergerOutput,
  buildSourceSurveySystemPrompt,
  buildSourceSurveyUserMessage,
  parseSourceSurveyOutput,
  buildSourceSummarySystemPrompt,
  buildSourceSummaryUserMessage,
  parseSourceSummaryOutput,
  buildAnswerRewriterSystemPrompt,
  buildAnswerRewriterUserMessage,
  parseAnswerRewriterOutput,
  type AnswerRewriteMessage,
  type AnswerRewriteSourceRef,
} from "../services/wiki-topic-writer.js";
import {
  buildReconcilerSystemPrompt,
  buildReconcilerUserMessage,
  parseReconcilerOutput,
} from "../services/wiki-reconciler.js";
import type { ReconcileInput } from "../../features/wiki/reconcile-types.js";
import { generateEmbeddings } from "../services/embedding.js";
import { fetchPageAsText, type FetchPageError } from "../services/url-fetcher.js";
import type { ClaimSnapshot } from "../services/wiki-types.js";
import { noModelRegisteredBody, errorBody, outputTruncatedBody, topicOutputUnparseableBody, aiErrorCodeOf, CodedError } from "../../lib/ai-error-codes.js";
import { isBlankText } from "../../lib/blank-text.js";
import {
  buildSourceCheckSystemPrompt,
  buildSourceCheckUserMessage,
  parseSourceCheckOutput,
  applyQuoteVerification,
  type SourceCheckClaimInput,
  type SourceCheckSourceInput,
} from "../services/source-check.js";
import { buildKnowledgeSchemaPromptSection } from "../../features/skill/skill-service.js";
import { appendSkillSection } from "../services/skill-section.js";
import { estimateTokens } from "../../lib/context-estimate.js";
import { capInputBudget, getModelCapacity, isSelfHostedModel, learnContextFromError } from "../services/model-capacity.js";
import { askTopicWithCutOffRetry, topicExtractEffort, type ShortThinkingEffort } from "../services/short-thinking.js";
import {
  ROUTER_BUDGET_SAFETY,
  ROUTER_OUTPUT_MARGIN_TOKENS,
  routerListBudget,
  selectTopicsForRouter,
  topicListTokens,
} from "../services/topic-router-index.js";
import { INGEST_INPUT_BUDGET_TOKENS } from "../services/ingest-existing-index.js";
import { buildIngestPrompt, buildRewritePrompt } from "../services/wiki-prompts.js";
import {
  buildWindowExtractorSystemPrompt,
  buildWindowExtractorUserMessage,
  findUnusedRuns,
  FOLLOW_UP_NOTE,
  FORMAT_RETRY_NOTE,
  parseWindowExtractorOutput,
  type ExtractTopicRef,
} from "../services/wiki-window-extractor.js";
import { renderNumberedSection, splitSourceSentences } from "../../lib/source-sentences.js";
import {
  buildOrganizeSystemPrompt,
  buildOrganizeUserMessage,
  isOrganizeStep,
  parseOrganizeOutput,
} from "../services/wiki-topic-organizer.js";
import { askWithCutOffRetry, askWithCutOffRetryAddingUsage } from "../services/short-thinking.js";

const app = new Hono();

// extract-window の入力の上限と、やり直しなしで受け取る最小の行数
const EXTRACT_MAX_TOPICS = 200;
const EXTRACT_MAX_TITLE_LENGTH = 200;
const EXTRACT_MIN_FACTS = 3;
/**
 * ここまでにこれより長くかかったら読ませ直さない（startBy）。読ませ直し自体の期限が timeout。
 * 合わせて呼び出し元の待ち時間（既定 10 分、自分で動かすサーバーは 15 分）に収める
 */
const EXTRACT_FOLLOW_UP_LIMITS = { startBy: 120_000, timeout: 120_000 };
const EXTRACT_FOLLOW_UP_LIMITS_SELF_HOSTED = { startBy: 9 * 60_000, timeout: 5 * 60_000 };
// 窓は 4,000 字なので十分な上限
/**
 * 整理の返答（番号と見出しだけ）に、考えない指定のとき許す長さ。ふだんは 1 回 100〜1,000 トークンで終わるが、
 * 小さいモデルは同じ番号を出し続けて、サーバーの上限（測定では 16,384・約 4 分）まで止まらないことがある
 */
const ORGANIZE_NO_THINKING_MAX_OUTPUT_TOKENS = 4096;
const EXTRACT_MAX_TEXT_LENGTH = 20000;
const EXTRACT_MAX_META_LENGTH = 2000;
// organize-topic の入力の上限
const ORGANIZE_MAX_SENTENCES = 120;
const ORGANIZE_MAX_HEADINGS = 40;

function requiredTrimmedString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

// ノートから Wiki を生成
app.post("/ingest", async (c) => {
  const body = await c.req.json<{
    noteId: string;
    noteContent: string;
    noteTitle: string;
    existingWikiTitles: ExistingWikiInfo[];
    language: string;
    /**
     * 提案 v4 Phase 2.2: ノートから抽出した PROV 構造サマリ（任意）。
     * クライアントが summarizeNoteProv() で生成して送る。手順条件付きの
     * 知識抽出（procedureContext）を促すためにプロンプトへ注入する。
     */
    provSummary?: unknown;
    model?: string;
    skills?: { title: string; prompt: string }[];
    knowledgeSchema?: string;
  }>();

  // 空白・不可視文字だけの noteContent も、空文字と同じ「必須項目が無い」応答にする。
  if (typeof body.noteContent !== "string" || isBlankText(body.noteContent)) {
    return c.json({ error: "noteContent is required" }, 400);
  }
  const knowledgeSchema = requiredTrimmedString(body.knowledgeSchema);
  if (!knowledgeSchema) {
    return c.json({ error: "knowledgeSchema is required" }, 400);
  }

  // モデル解決: ヘッダー → body.model → デフォルト
  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  // 入力の予算は 72,000 と、モデルの枠から出した予算の小さいほう（枠が分からなければ 72,000）
  const ingestCapacity = await getModelCapacity(modelConfig);

  // プロンプトの組み立ては MCP の課題配布と共有する（wiki-prompts.ts）
  const { systemPrompt, userMessage, existingIndex } = buildIngestPrompt({
    noteId: body.noteId,
    noteTitle: body.noteTitle,
    noteContent: body.noteContent,
    existingWikiTitles: body.existingWikiTitles || [],
    language: body.language,
    provSummary: body.provSummary,
    skills: body.skills,
    knowledgeSchema,
    inputBudgetTokens: capInputBudget(INGEST_INPUT_BUDGET_TOKENS, ingestCapacity.contextTokens),
  });

  try {
    const model = await createModel(modelConfig);
    const result = await runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.ingest",
      modelConfig,
      abortSignal: c.req.raw.signal,
    });

    const wikis = parseIngesterOutput(result.message, [body.noteContent], existingIndex);
    // 原文で確認できず捨てた frame の件数（知見ごとの合算）
    const droppedFrames = wikis.reduce((n, w) => n + (w.droppedFrames ?? 0), 0);

    return c.json({
      wikis,
      droppedFrames,
      // 予算に収まらず一覧に載せなかった既存の知見の数（統合の判断から外れた数）
      omittedExistingClaims: existingIndex.omitted,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki ingest error:", describeErrorForLog(err));
    // runAgentLoop 由来の CodedError（認証エラー等）は code を JSON に通す
    return c.json(errorBody(err), 500);
  }
});

// 既存の知見に判断・規則・観察の frame を補完する（本文は触らない）
app.post("/frames", async (c) => {
  const body = await c.req.json<{
    sources: FrameBackfillSource[];
    claims: FrameBackfillClaim[];
    model?: string;
    language?: string;
  }>();

  if (!Array.isArray(body.sources) || body.sources.length === 0) {
    return c.json({ error: "sources is required" }, 400);
  }
  if (!Array.isArray(body.claims) || body.claims.length === 0) {
    return c.json({ error: "claims is required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  const { sources, truncatedSources } = truncateSources(body.sources);
  const claims = body.claims.map((cl) => ({
    ...cl,
    siblingTitles: Array.isArray(cl.siblingTitles) ? cl.siblingTitles : [],
  }));

  try {
    const model = await createModel(modelConfig);
    const result = await runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt: buildFrameBackfillSystemPrompt(),
      messages: [{ role: "user" as const, content: buildFrameBackfillUserMessage(sources, claims) }],
      maxSteps: 1,
      feature: "wiki.frames",
      modelConfig,
      abortSignal: c.req.raw.signal,
    });

    const { frames, droppedFrames } = parseFrameBackfillOutput(
      result.message,
      claims,
      sources.map((s) => s.content),
    );
    return c.json({
      frames,
      droppedFrames,
      truncatedSources,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki frames error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// テキストの embedding を生成
app.post("/embed", async (c) => {
  const body = await c.req.json<{
    texts: { documentId: string; sectionId: string; text: string }[];
    model?: string;
    embedding_model?: string;
  }>();

  if (!body.texts || body.texts.length === 0) {
    return c.json({ error: "texts is required" }, 400);
  }

  // Embedding 用モデルを解決: ヘッダー → embedding_model → model → デフォルト
  const modelConfig = resolveModelConfig(c, { modelName: body.embedding_model || body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  try {
    const textValues = body.texts.map((t) => t.text);
    const result = await generateEmbeddings(textValues, modelConfig);

    const embeddings = body.texts.map((t, i) => ({
      documentId: t.documentId,
      sectionId: t.sectionId,
      vector: result.vectors[i],
    }));

    return c.json({
      embeddings,
      modelVersion: result.modelVersion,
    });
  } catch (err) {
    console.error("Wiki embed error:", describeErrorForLog(err));
    // generateEmbeddings 由来の CodedError（EMBEDDING_MODEL_UNSUPPORTED 等）は code を JSON に通す
    return c.json(errorBody(err), 500);
  }
});

// Wiki の整合性チェック（Lint）
// 点検の進み具合（窓を何枚送り終えたか）。POST /lint に progressId を添えた要求が走っている間だけ意味を持つ
app.get("/lint/progress/:id", (c) => {
  const id = c.req.param("id");
  const progress = isLintProgressId(id) ? getLintProgress(id) : undefined;
  if (!progress) return c.json({ error: "unknown progress id" }, 404);
  return c.json(progress);
});

app.post("/lint", async (c) => {
  const body = await c.req.json<{
    wikis: WikiSnapshot[];
    language: string;
    model?: string;
    /** true: ローカル検出のみ（LLM 不使用）。デフォルト false */
    localOnly?: boolean;
    /** フル点検のときだけクライアントが同送する直近ログ（棚卸し D2。questions の優先づけ用） */
    recentLog?: string;
    /** 進み具合を GET /lint/progress/:id で見るための ID（クライアントが作る。省略可） */
    progressId?: string;
  }>().catch(() => null);

  if (!body || !Array.isArray(body.wikis) || body.wikis.length === 0 || body.wikis.some((w) => !w || typeof w !== "object")) {
    return c.json({ error: "wikis is required" }, 400);
  }

  // id・題・更新日時は文字列として扱うので、文字列でないものは空にそろえる
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  body.wikis = body.wikis.map((w) => ({ ...w, id: text(w.id), title: text(w.title), modifiedAt: text(w.modifiedAt) }));

  // ローカル検出（LLM 不要）
  const localIssues = detectLocalIssues(body.wikis);

  if (body.localOnly) {
    const report: LintReport = {
      issues: localIssues,
      summary: buildSummary(localIssues),
      analyzedAt: new Date().toISOString(),
    };
    return c.json(report);
  }

  // LLM による深い分析
  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    // モデルなしの場合、ローカル結果のみ返す
    const report: LintReport = {
      issues: localIssues,
      summary: buildSummary(localIssues),
      analyzedAt: new Date().toISOString(),
    };
    return c.json(report);
  }

  const systemPrompt = buildLinterSystemPrompt(body.language || "en");
  // 1 窓の予算は 72,000 と、モデルの枠から出した予算の小さいほう（枠が分からなければ 72,000）
  const lintBudget = lintBudgetForContext((await getModelCapacity(modelConfig)).contextTokens);
  // ナレッジが大きいと 1 回では送れないので、窓に分けて順に送る（LINT_INPUT_BUDGET_TOKENS ごと）。
  // 見出しの番号（#N）は全体で通しなので、どの窓の応答も同じ numberToId で引き直せる
  const { messages: windowMessages, numberToId } = buildLinterWindowMessages(body.wikis, body.recentLog, {
    budgetTokens: lintBudget,
    reservedTokens: estimateTokens(systemPrompt),
  });

  // summary（要約）は buildLinterWindowMessages が LLM に渡していない（コンテキスト長対策）ので、
  // LLM が知りようのない id を questions に返す余地を作らないよう、要約を除いた集合にする。
  const targetWikis = body.wikis.filter((w) => w.kind !== "summary");
  const validWikiIds = new Set(targetWikis.map((w) => w.id));
  // id 欄にタイトルが紛れ込んだとき id に引き直すための対応表（タイトル→id）。
  // プロンプトの「タイトルは原文のまま」指示を LLM が id 欄にまで誤適用する対策。
  const titleToId = new Map(targetWikis.map((w) => [w.title, w.id]));

  const issuesPerWindow: LintIssue[][] = [];
  const questionsPerWindow: LintQuestion[][] = [];
  const usages: TokenUsage[] = [];
  let usedModel: string | null = null;
  let lastError: unknown = null;
  let failed = 0;
  // 窓を 1 枚送り終えるごとに進み具合を更新する（失敗した窓も「済んだ」と数える。残りの見通しのため）
  const progressId = isLintProgressId(body.progressId) ? body.progressId : undefined;
  let windowsDone = 0;
  const reportProgress = () => {
    if (progressId) setLintProgress(progressId, { done: windowsDone, total: windowMessages.length });
  };
  reportProgress();
  let model: Awaited<ReturnType<typeof createModel>> | undefined;
  try {
    model = await createModel(modelConfig);
    for (const userMessage of windowMessages) {
      try {
        const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
          model: model!,
          modelId: modelConfig.modelId,
          systemPrompt,
          messages: [{ role: "user" as const, content: userMessage }],
          maxSteps: 1,
          feature: "wiki.lint",
          modelConfig,
          ...(reasoningEffort ? { reasoningEffort } : {}),
          abortSignal: c.req.raw.signal,
        }));
        usages.push(result.tokenUsage);
        usedModel = result.model;
        // 切れた返事を「指摘なし」と数えない
        if (result.finishReason === "length") {
          throw new CodedError(outputTruncatedBody().error, "AI_OUTPUT_TRUNCATED");
        }
        const parsed = parseLinterOutput(result.message, validWikiIds, titleToId, numberToId);
        issuesPerWindow.push(parsed.issues);
        questionsPerWindow.push(parsed.questions);
      } catch (err) {
        // 利用者が止めたときは残りの窓を送らない
        if (c.req.raw.signal.aborted) throw err;
        console.error("Wiki lint error (window):", describeErrorForLog(err));
        failed++;
        lastError = err;
      }
      windowsDone++;
      reportProgress();
    }
  } catch (err) {
    lastError = err;
    failed = windowMessages.length;
  }

  const lintParts = windowMessages.length > 1 ? { total: windowMessages.length, failed } : undefined;
  const lintErrorFields = (err: unknown) => ({
    lintError: errorBody(err).error,
    // 出力切れの文面は「context length」を含むので、入力の超過と取り違えない
    ...(aiErrorCodeOf(err) !== "AI_OUTPUT_TRUNCATED" && isContextOverflowError(err) ? { lintErrorKind: "context" as const } : {}),
  });

  if (failed === windowMessages.length) {
    // LLM 失敗時はローカル結果のみ返す（degrade）。lintError に英語メッセージを添える。
    const report: LintReport = {
      issues: localIssues,
      summary: buildSummary(localIssues),
      analyzedAt: new Date().toISOString(),
      ...(lintParts ? { lintParts } : {}),
      ...lintErrorFields(lastError),
    };
    return c.json(report);
  }

  // ローカル検出 + 窓ごとの LLM 分析をマージ（重複排除）
  const allIssues = mergeIssues(localIssues, mergeWindowIssues(issuesPerWindow));
  const questions = mergeWindowQuestions(questionsPerWindow);

  // gap（専用ページが無い話題）が窓の外のトピックですでに扱われていないか、全トピックの題だけで 1 回確かめる。
  // 失敗・予算超過・解決できない答えは穴をそのまま残す（lintError は付けない）
  const coveredGaps: NonNullable<LintReport["coveredGaps"]> = [];
  const gapIssues = allIssues.filter((i) => i.type === "gap");
  const topicTitles = body.wikis.filter((w) => w.kind === "topic").map(({ id, title }) => ({ id, title }));
  if (model && gapIssues.length > 0 && topicTitles.length > 0) {
    const coverageSystem = buildGapCoverageSystemPrompt(body.language || "en");
    const coverageUser = buildGapCoverageUserMessage(gapIssues, topicTitles);
    if (estimateTokens(coverageSystem) + estimateTokens(coverageUser) <= lintBudget) {
      try {
        const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
          model: model!,
          modelId: modelConfig.modelId,
          systemPrompt: coverageSystem,
          messages: [{ role: "user" as const, content: coverageUser }],
          maxSteps: 1,
          feature: "wiki.lint",
          modelConfig,
          ...(reasoningEffort ? { reasoningEffort } : {}),
          abortSignal: c.req.raw.signal,
        }));
        usages.push(result.tokenUsage);
        // 穴は残るだけなので、知らせずに記録する
        if (result.finishReason === "length") console.warn("Wiki lint gap coverage: the reply was cut off");
        const titleById = new Map(topicTitles.map((t) => [t.id, t.title]));
        const drop = new Set<LintIssue>();
        for (const { gapIndex, topicId } of parseGapCoverage(result.message, gapIssues, topicTitles)) {
          drop.add(gapIssues[gapIndex]);
          coveredGaps.push({
            title: gapIssues[gapIndex].title,
            coveredByTopicId: topicId,
            coveredByTitle: titleById.get(topicId) ?? "",
          });
        }
        for (let i = allIssues.length - 1; i >= 0; i--) {
          if (drop.has(allIssues[i])) allIssues.splice(i, 1);
        }
      } catch (err) {
        // 利用者が止めたときは記録しない（応答は捨てられる）
        if (!c.req.raw.signal.aborted) console.error("Wiki lint error (gap coverage):", describeErrorForLog(err));
      }
    }
  }

  const report: LintReport = {
    issues: allIssues,
    summary: buildSummary(allIssues),
    analyzedAt: new Date().toISOString(),
    // フル点検（AI 呼び出しが成功した経路）のときだけ questions を持たせる。
    // クイック点検（localOnly）はこの分岐に来ないので、AI 呼び出しを増やさない設計を保つ。
    ...(questions.length > 0 ? { questions } : {}),
    ...(coveredGaps.length > 0 ? { coveredGaps } : {}),
    ...(lintParts ? { lintParts } : {}),
    // 一部の窓だけ失敗したとき: できた分の結果は返し、失敗したことも伝える
    ...(failed > 0 ? lintErrorFields(lastError) : {}),
  };

  return c.json({
    ...report,
    tokenUsage: sumTokenUsage(usages),
    model: usedModel,
  });
});

/** 窓ごとの使用量を足す（フィールドが無い窓は 0 として数える） */
function sumTokenUsage(usages: TokenUsage[]): TokenUsage {
  const sum: Record<string, number> = {};
  for (const u of usages) {
    for (const [k, v] of Object.entries(u ?? {})) {
      if (typeof v === "number") sum[k] = (sum[k] ?? 0) + v;
    }
  }
  return sum as TokenUsage;
}

function buildSummary(issues: { type: string }[]) {
  return {
    total: issues.length,
    contradictions: issues.filter((i) => i.type === "contradiction").length,
    orphans: issues.filter((i) => i.type === "orphan").length,
    gaps: issues.filter((i) => i.type === "gap").length,
    stale: issues.filter((i) => i.type === "stale").length,
    redundant: issues.filter((i) => i.type === "redundant").length,
    missingSource: issues.filter((i) => i.type === "missing-source").length,
  };
}

function mergeIssues(
  localIssues: LintIssue[],
  llmIssues: LintIssue[],
): LintIssue[] {
  const merged = [...localIssues];
  for (const llmIssue of llmIssues) {
    // ローカル検出と重複するタイプ+対象 Wiki の組み合わせはスキップ
    const isDuplicate = localIssues.some(
      (li) =>
        li.type === llmIssue.type &&
        li.affectedWikiIds.some((id) => llmIssue.affectedWikiIds.includes(id)),
    );
    if (!isDuplicate) merged.push(llmIssue);
  }
  return merged;
}

// Wiki ページの再構成（既存 + 新情報を統合してページ全体を書き直す）
app.post("/rewrite", async (c) => {
  const body = await c.req.json<{
    existingSections: RewriteSection[];
    newSections: RewriteSection[];
    editedSectionHeadings: string[];
    language: string;
    model?: string;
    skills?: { title: string; prompt: string }[];
    knowledgeSchema?: string;
  }>();

  if (!body.existingSections || !body.newSections) {
    return c.json({ error: "existingSections and newSections are required" }, 400);
  }
  const knowledgeSchema = requiredTrimmedString(body.knowledgeSchema);
  if (!knowledgeSchema) {
    return c.json({ error: "knowledgeSchema is required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  const { systemPrompt, userMessage } = buildRewritePrompt({
    existingSections: body.existingSections,
    newSections: body.newSections,
    editedSectionHeadings: body.editedSectionHeadings || [],
    language: body.language,
    skills: body.skills,
    knowledgeSchema,
  });

  try {
    const model = await createModel(modelConfig);
    const result = await runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.rewrite",
      modelConfig,
      abortSignal: c.req.raw.signal,
    });

    const rewritten = parseRewriterOutput(result.message);

    return c.json({
      sections: rewritten.sections,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki rewrite error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// 話題（topic）名の統合（名寄せの後段）。
//   資料ごとの振り分け（Topic Router）は資料 1 本ずつしか見ないため全体を見渡せず、
//   表記ゆれ・助詞の有無・語順違い・粒度違いの近縁話題が別々に残る
//   （実測: 34 話題の大半がメンバー 1 件）。このエンドポイントは既存話題タイトルを
//   まとめて 1 回渡し、「どの話題をどの正式名に寄せるか」の対応表だけを返す。本文は書かない・
//   話題ページの統合は呼び出し側（topic-stage / note-app）が対応表を見て行う。
app.post("/consolidate-topics", async (c) => {
  const body = await c.req.json<{
    language: string;
    existingTopics: TopicConsolidatorExistingRef[];
    proposedTitles: string[];
    model?: string;
    knowledgeSchema?: string;
  }>();

  if (!Array.isArray(body.proposedTitles) || body.proposedTitles.length === 0) {
    return c.json({ error: "proposedTitles are required" }, 400);
  }
  const knowledgeSchema = requiredTrimmedString(body.knowledgeSchema);
  if (!knowledgeSchema) {
    return c.json({ error: "knowledgeSchema is required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  let systemPrompt = buildTopicConsolidatorSystemPrompt(body.language || "en");
  systemPrompt += buildKnowledgeSchemaPromptSection(knowledgeSchema);
  const userMessage = buildTopicConsolidatorUserMessage(body.existingTopics ?? [], body.proposedTitles);

  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.consolidate-topics",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
    }));

    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);

    const parsed = parseTopicConsolidatorOutput(result.message);
    if (!parsed) {
      // 壊れた JSON: 統合は最適化であって必須ではないので、空の mapping で 200 を返す
      // （呼び出し側は「統合なし」で続行できる）。
      console.warn("Wiki consolidate-topics: パース失敗のため空の mapping を返します");
      return c.json({ mapping: {}, tokenUsage: result.tokenUsage, model: result.model });
    }

    return c.json({
      mapping: parsed,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki consolidate-topics error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// モデルの容量（1 回の文脈長・サーバーが同時に処理できる数）を返す。副作用なし。
//   クライアントが、改訂に使うモデルの同時数を決めるのに使う。モデル未登録・調べられないときは {}
app.post("/model-capacity", async (c) => {
  const body = await c.req.json<{ model?: string }>().catch(() => ({}) as { model?: string });
  const modelConfig = resolveModelConfig(c, { modelName: body?.model });
  if (!modelConfig) return c.json({});
  const capacity = await getModelCapacity(modelConfig);
  // 自分で動かしているサーバー（この端末・同じネットワーク・枠数を知らせる llama.cpp）は遅いことがあるので、
  // クライアントが待ち時間の上限を延ばすのに使う
  const selfHosted = await isSelfHostedModel(modelConfig);
  return c.json({ ...capacity, ...(selfHosted ? { selfHosted } : {}) });
});

// 新形式トピックの振り分け（資料 1 本 → 改訂する既存トピック / 新規に作るトピック名）。
//   埋め込み類似度・正規化タイトル一致による機械的な名寄せは撤去し、資料全文と既存トピックの
//   index を LLM に渡して自分で判断させる。件数の上限・しきい値は置かない。
app.post("/route-topics", async (c) => {
  const body = await c.req.json<{
    language: string;
    source: TopicRouterSource;
    existingTopics: TopicRouterExistingRef[];
    model?: string;
    knowledgeSchema?: string;
  }>();

  if (!body.source || typeof body.source.text !== "string" || isBlankText(body.source.text)) {
    return c.json({ error: "source is required" }, 400);
  }
  const knowledgeSchema = requiredTrimmedString(body.knowledgeSchema);
  if (!knowledgeSchema) {
    return c.json({ error: "knowledgeSchema is required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  let systemPrompt = buildTopicRouterSystemPrompt(body.language || "en");
  systemPrompt += buildKnowledgeSchemaPromptSection(knowledgeSchema);
  const allTopics = body.existingTopics ?? [];

  try {
    const model = await createModel(modelConfig);
    const effort = await topicExtractEffort(modelConfig);
    // 既存トピックの一覧は、モデルの入力（1 回の枠）に収まるうちは全部送る。枠が分かって収まらない
    // ときだけ、資料と言葉の重なりが多い順に絞る。枠が分からない（クラウドなど）ときは今までどおり全部
    const capacity = await getModelCapacity(modelConfig);
    const sourceText = `${body.source.title}\n${body.source.text}`;
    const fixedPromptTokens =
      estimateTokens(systemPrompt) + estimateTokens(buildTopicRouterUserMessage(body.source, []));
    let selection = selectTopicsForRouter(
      allTopics,
      sourceText,
      routerListBudget(capacity.contextTokens, fixedPromptTokens),
    );
    let result: Awaited<ReturnType<typeof runAgentLoop>> | undefined;
    // 枠を超えたと断られたら、一覧を縮めてやり直す（最大 2 回やり直し）
    for (let attempt = 0; ; attempt++) {
      const userMessage = buildTopicRouterUserMessage(body.source, selection.shown);
      try {
        ({ result } = await askTopicWithCutOffRetry(modelConfig, effort, (reasoningEffort) => runAgentLoop({
          model,
          modelId: modelConfig.modelId,
          systemPrompt,
          messages: [{ role: "user" as const, content: userMessage }],
          maxSteps: 1,
          feature: "wiki.route-topics",
          modelConfig,
          ...(reasoningEffort ? { reasoningEffort } : {}),
          abortSignal: c.req.raw.signal,
        })));
        break;
      } catch (err) {
        if (attempt >= 2 || selection.shown.length === 0 || !isContextOverflowError(err)) throw err;
        const sentListTokens = topicListTokens(selection.shown);
        const learned = learnContextFromError(modelConfig, err);
        let nextBudget = Math.floor(sentListTokens / 2);
        if (learned) {
          // 実測の比（断られた量 ÷ 見積り）で、枠に収まる一覧の見積りを出す
          const ratio = learned.promptTokens / (estimateTokens(systemPrompt) + estimateTokens(userMessage));
          const learnedBudget =
            Math.floor(((learned.contextTokens - ROUTER_OUTPUT_MARGIN_TOKENS) / ratio) * ROUTER_BUDGET_SAFETY) -
            fixedPromptTokens;
          // 必ず縮める（比が小さく出て、今回と同じかそれ以上になるときは半分）
          if (Number.isFinite(learnedBudget) && learnedBudget < sentListTokens) nextBudget = learnedBudget;
        }
        const next = selectTopicsForRouter(allTopics, sourceText, nextBudget);
        // 下限（MIN_EXISTING_INDEX_TOKENS）に当たって縮まないなら、やり直しても同じなので失敗として返す
        if (next.shown.length >= selection.shown.length) throw err;
        console.warn(
          `Wiki route-topics: 文脈の枠を超えたため一覧を ${selection.shown.length} 件から ${next.shown.length} 件に縮めてやり直す`,
        );
        selection = next;
      }
    }

    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);

    const parsed = parseTopicRouterOutput(result.message);
    if (!parsed) {
      return c.json(topicOutputUnparseableBody(), 500);
    }

    return c.json({
      update: parsed.update,
      create: parsed.create,
      createTypes: parsed.createTypes,
      types: parsed.types,
      // 一覧に載せなかった既存トピックの数（0 でも返す）
      omittedTopics: selection.omitted,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki route-topics error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// 新形式トピックの改訂（前の本文 + 資料 1 本 → 次の版の本文）。
//   前の本文は member claims からではなく、そのトピック自身の wikiMeta.topicMarkdown を
//   呼び出し側が渡す。新規作成時は currentBody を空文字列で渡す。
app.post("/revise-topic", async (c) => {
  const body = await c.req.json<{
    title: string;
    language: string;
    currentBody: string;
    source: { id: string; title: string; text: string };
    model?: string;
    /** この資料が以前の版から既に [[source:<id>]] で引用済みか（再取り込み時の見直し指示に使う） */
    previouslyCited?: boolean;
    /** このページが回答ページ（answer）か。true のとき「問いに答え続ける」規則を追加する */
    isAnswer?: boolean;
    knowledgeSchema?: string;
    /** 前の試行で消えた、今回読んでいない資料の文（残させる。クライアントの書き直しの 2 回目） */
    keepSentences?: string[];
    /** 利用者のスキル（ナレッジの生成に足す） */
    skills?: unknown;
  }>();

  if (!body.title || !body.source || typeof body.source.text !== "string" || isBlankText(body.source.text)) {
    return c.json({ error: "title and source are required" }, 400);
  }
  const knowledgeSchema = requiredTrimmedString(body.knowledgeSchema);
  if (!knowledgeSchema) {
    return c.json({ error: "knowledgeSchema is required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  let systemPrompt = buildSourceTopicReviserSystemPrompt(body.language || "en", body.isAnswer);
  systemPrompt += buildKnowledgeSchemaPromptSection(knowledgeSchema);
  systemPrompt = appendSkillSection(systemPrompt, body.skills, "knowledge");
  const keepSentences = Array.isArray(body.keepSentences)
    ? body.keepSentences.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    : undefined;
  const userMessage = buildSourceTopicReviserUserMessage(body.title, body.currentBody || "", body.source, body.previouslyCited, keepSentences);

  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetry(modelConfig, undefined, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.revise-topic",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
    }));
    // 途中までの本文で、いまのページを置き換えない（後半が黙って消える）
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);

    const parsed = parseSourceTopicReviserOutput(result.message);
    if (!parsed) {
      return c.json(topicOutputUnparseableBody(), 500);
    }

    return c.json({
      body: parsed.body,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki revise-topic error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// 区間ごとに 1 回だけ抜き出す（トピック段の writeMode "extract"）。
//   文の番号づけはサーバーが行う（クライアントから番号や文の配列は受け取らない）。
app.post("/extract-window", async (c) => {
  const body = await c.req.json<{
    language?: string;
    source?: { id?: string; title?: string; text?: unknown; leadingPartial?: unknown };
    topics?: unknown;
    model?: string;
    knowledgeSchema?: string;
    section?: { index?: unknown; total?: unknown } | null;
  }>();

  const source = body.source;
  if (!source || typeof source.text !== "string" || isBlankText(source.text)) {
    return c.json({ error: "source is required" }, 400);
  }
  const tooLong = (v: unknown, max: number) => typeof v === "string" && v.length > max;
  if (tooLong(source.text, EXTRACT_MAX_TEXT_LENGTH)
    || tooLong(source.title, EXTRACT_MAX_META_LENGTH) || tooLong(source.id, EXTRACT_MAX_META_LENGTH)) {
    return c.json({ error: "source is too long" }, 400);
  }
  const leadingPartial = source.leadingPartial;
  if (leadingPartial !== undefined && typeof leadingPartial !== "boolean") {
    return c.json({ error: "source.leadingPartial must be a boolean" }, 400);
  }
  const rawTopics = Array.isArray(body.topics) ? body.topics : [];
  if (rawTopics.length < 1 || rawTopics.length > EXTRACT_MAX_TOPICS) {
    return c.json({ error: `topics must have 1 to ${EXTRACT_MAX_TOPICS} items` }, 400);
  }
  const topics: ExtractTopicRef[] = [];
  for (const t of rawTopics as Array<{ title?: unknown; main?: unknown } | null>) {
    const title = typeof t?.title === "string" ? t.title.replace(/\s+/g, " ").trim() : "";
    if (!title || title.length > EXTRACT_MAX_TITLE_LENGTH) {
      return c.json({ error: `each topic title must have 1 to ${EXTRACT_MAX_TITLE_LENGTH} characters` }, 400);
    }
    topics.push({ title, ...(t?.main === true ? { main: true } : {}) });
  }
  let section: { index: number; total: number } | undefined;
  if (body.section !== undefined) {
    const index = body.section?.index;
    const total = body.section?.total;
    const ok = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 10000;
    if (!ok(index) || !ok(total) || index > total) {
      return c.json({ error: "section must be { index, total } with 1 <= index <= total <= 10000" }, 400);
    }
    section = { index, total };
  }
  const knowledgeSchema = requiredTrimmedString(body.knowledgeSchema);
  if (!knowledgeSchema) {
    return c.json({ error: "knowledgeSchema is required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  let systemPrompt = buildWindowExtractorSystemPrompt(body.language || "en");
  systemPrompt += buildKnowledgeSchemaPromptSection(knowledgeSchema);
  const items = splitSourceSentences(source.text, { leadingPartial });
  const { shown, sentences } = renderNumberedSection(items);
  const title = typeof source.title === "string" ? source.title : "";
  const userMessage = buildWindowExtractorUserMessage(title, topics, shown, section);
  const usage: TokenUsage = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
  // 見出しだけの区間は抜き出す文が無いので AI を呼ばない
  if (sentences.length === 0) {
    return c.json({ facts: [], sentenceCount: 0, badLines: 0, repaired: 0, followUp: null, tokenUsage: usage, model: null });
  }
  // 短い区間は文の数だけ行が取れれば受け取る
  const minFacts = Math.min(EXTRACT_MIN_FACTS, sentences.length);

  try {
    const model = await createModel(modelConfig);
    let effort = await topicExtractEffort(modelConfig);
    const askOnce = async (content: string, signal: AbortSignal, reasoningEffort: ShortThinkingEffort | undefined) => {
      const result = await runAgentLoop({
        model,
        modelId: modelConfig.modelId,
        systemPrompt,
        messages: [{ role: "user" as const, content }],
        maxSteps: 1,
        feature: "wiki.extract-window",
        modelConfig,
        ...(reasoningEffort ? { reasoningEffort } : {}),
        abortSignal: signal,
      });
      usage.input_tokens += result.tokenUsage?.input_tokens ?? 0;
      usage.output_tokens += result.tokenUsage?.output_tokens ?? 0;
      usage.total_tokens += result.tokenUsage?.total_tokens ?? 0;
      return result;
    };
    // 一度切れたら、この区間の残りの呼び出しは初めから考えない指定で送る
    const ask = async (content: string, signal: AbortSignal = c.req.raw.signal) => {
      const asked = await askTopicWithCutOffRetry(modelConfig, effort, (e) => askOnce(content, signal, e));
      effort = asked.effort;
      return asked.result;
    };
    const startedAt = Date.now();
    // 良い行が少ない（形が崩れた）応答は 1 回だけやり直す
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await ask(attempt === 0 ? userMessage : `${userMessage}\n\n${FORMAT_RETRY_NOTE}`);
      // 上限で切れた応答は途中までしか無い。行が読めても受け取らない（続きが黙って抜けるため）。
      // 同じ頼み方でもう一度待つと呼び出し元の待ち時間を超えうるので、ここで失敗として返す
      if (result.finishReason === "length") break;
      const parsed = parseWindowExtractorOutput(result.message, topics.length, sentences);
      // やり直しても行が少ないだけで形は合っていれば受け取る（参考文献だけの区間など）
      if (parsed.facts.length >= minFacts || (attempt > 0 && parsed.facts.length > parsed.badLines)) {
        const { facts } = parsed;
        let { badLines, repaired } = parsed;
        // 続けて読み飛ばされた文があれば、そこだけを 1 回読ませ直す（失敗しても 1 回目は返す）
        let followUp: { runs: number; sentences: number; facts: number } | null = null;
        const runs = findUnusedRuns(sentences, facts);
        // 1 回目に時間がかかったときは読ませ直さない（呼び出し元の待ち時間を超えると 1 回目も失われる）
        const limits = runs.length && (await isSelfHostedModel(modelConfig))
          ? EXTRACT_FOLLOW_UP_LIMITS_SELF_HOSTED : EXTRACT_FOLLOW_UP_LIMITS;
        if (runs.length && Date.now() - startedAt <= limits.startBy) {
          const only = new Set(runs.flat());
          followUp = { runs: runs.length, sentences: only.size, facts: 0 };
          const deadline = new AbortController();
          const abort = () => deadline.abort();
          const timer = setTimeout(abort, limits.timeout);
          if (c.req.raw.signal.aborted) abort();
          else c.req.raw.signal.addEventListener("abort", abort, { once: true });
          try {
            const part = `${FOLLOW_UP_NOTE}\n${renderNumberedSection(items, { only }).shown}`;
            const second = await ask(buildWindowExtractorUserMessage(title, topics, part, section), deadline.signal);
            // 切れた応答は、書きかけかもしれない最後の行を除いて足す
            const secondText = second.finishReason === "length"
              ? second.message.slice(0, Math.max(0, second.message.lastIndexOf("\n"))) : second.message;
            const more = parseWindowExtractorOutput(secondText, topics.length, sentences, only);
            const texts = new Set(facts.map((f) => f.text));
            for (const fact of more.facts) {
              if (texts.has(fact.text)) continue;
              texts.add(fact.text);
              facts.push(fact);
              followUp.facts++;
            }
            badLines += more.badLines;
            repaired += more.repaired;
          } catch (err) {
            console.warn("Wiki extract-window follow-up failed:", err);
          } finally {
            clearTimeout(timer);
            c.req.raw.signal.removeEventListener("abort", abort);
          }
        }
        return c.json({
          facts,
          sentenceCount: sentences.length,
          badLines,
          repaired,
          followUp,
          tokenUsage: usage,
          model: result.model,
        });
      }
    }
    return c.json(topicOutputUnparseableBody(), 500);
  } catch (err) {
    console.error("Wiki extract-window error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// 抜き出しで行を足したページの整理。LLM は番号と見出しだけを返し、本文はクライアントが
// 元の行のまま組み立てる。プロンプトは step ごとにサーバーが持つ。
app.post("/organize-topic", async (c) => {
  const body = await c.req.json<{
    step?: unknown;
    language?: string;
    title?: unknown;
    sentences?: unknown;
    headings?: unknown;
    model?: string;
    knowledgeSchema?: string;
  }>();

  const step = body.step;
  if (!isOrganizeStep(step)) {
    return c.json({ error: "unknown step" }, 400);
  }
  const title = requiredTrimmedString(body.title);
  if (!title || title.length > 200) {
    return c.json({ error: "title must have 1 to 200 characters" }, 400);
  }
  const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
  const sentences = body.sentences;
  if (!Array.isArray(sentences) || sentences.length < 1 || sentences.length > ORGANIZE_MAX_SENTENCES
    || !sentences.every((s) => isText(s, 4000))) {
    return c.json({ error: `sentences must have 1 to ${ORGANIZE_MAX_SENTENCES} items of 1 to 4000 characters` }, 400);
  }
  const headings = body.headings === undefined ? [] : body.headings;
  if (!Array.isArray(headings) || headings.length > ORGANIZE_MAX_HEADINGS || !headings.every((h) => isText(h, 120))) {
    return c.json({ error: `headings must have 0 to ${ORGANIZE_MAX_HEADINGS} items of 1 to 120 characters` }, 400);
  }
  if (step === "assign" && headings.length === 0) {
    return c.json({ error: "headings are required for assign" }, 400);
  }
  const knowledgeSchema = requiredTrimmedString(body.knowledgeSchema);
  if (!knowledgeSchema) {
    return c.json({ error: "knowledgeSchema is required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  let systemPrompt = buildOrganizeSystemPrompt(step, body.language || "en");
  systemPrompt += buildKnowledgeSchemaPromptSection(knowledgeSchema);
  const userMessage = buildOrganizeUserMessage(step, title, sentences as string[], headings as string[]);

  try {
    const model = await createModel(modelConfig);
    let effort = await topicExtractEffort(modelConfig);
    const usage: TokenUsage = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
    let capped = true;
    for (let attempt = 0; attempt < 2; attempt++) {
      const asked = await askTopicWithCutOffRetry(modelConfig, effort, async (reasoningEffort) => {
        const answer = await runAgentLoop({
          model,
          modelId: modelConfig.modelId,
          systemPrompt,
          messages: [{ role: "user" as const, content: userMessage }],
          maxSteps: 1,
          feature: "wiki.organize-topic",
          modelConfig,
          ...(reasoningEffort ? { reasoningEffort } : {}),
          ...(reasoningEffort === "none" && capped ? { maxOutputTokens: ORGANIZE_NO_THINKING_MAX_OUTPUT_TOKENS } : {}),
          abortSignal: c.req.raw.signal,
        });
        usage.input_tokens += answer.tokenUsage?.input_tokens ?? 0;
        usage.output_tokens += answer.tokenUsage?.output_tokens ?? 0;
        usage.total_tokens += answer.tokenUsage?.total_tokens ?? 0;
        return answer;
      });
      const { result } = asked;
      effort = asked.effort;
      // 答えが 1 文字も無いまま短い上限に当たったのは、考えない指定が効かないサーバー。上限を外して聞き直す
      if (result.finishReason === "length" && effort === "none" && capped && !result.message.trim()) {
        capped = false;
        continue;
      }
      // 上限で切れた応答は途中までしか無いので、読めても受け取らず、失敗として返す
      if (result.finishReason === "length") break;
      const parsed = parseOrganizeOutput(step, result.message, sentences.length, headings.length);
      if (parsed) {
        return c.json({ ...parsed, tokenUsage: usage, model: result.model });
      }
    }
    return c.json(topicOutputUnparseableBody(), 500);
  } catch (err) {
    console.error("Wiki organize-topic error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// 資料どうしの食い違い・別ページとの矛盾を、どちらが正しいかを決めずに両方の側を出典つきで
// 本文に書く（併記）。/revise-topic と同じ作り。knowledgeSchema は必須にしない。
app.post("/reconcile", async (c) => {
  const body = await c.req.json<ReconcileInput & { model?: string; knowledgeSchema?: string }>();

  const disagreements = Array.isArray(body.disagreements) ? body.disagreements : [];
  const conflicts = Array.isArray(body.conflicts) ? body.conflicts : [];
  // 形の崩れた項目（sources が配列でない）はプロンプトの組み立てで落ちるので先に除く
  const unbacked = (Array.isArray(body.unbacked) ? body.unbacked : []).filter((u) => u && Array.isArray(u.sources));
  if (!body.title || (body.format !== "sections" && body.format !== "body")) {
    return c.json({ error: "title and format are required" }, 400);
  }
  if (disagreements.length === 0 && conflicts.length === 0 && unbacked.length === 0) {
    return c.json({ error: "disagreements, conflicts or unbacked are required" }, 400);
  }
  if (body.format === "sections" && !Array.isArray(body.currentSections)) {
    return c.json({ error: "currentSections is required for format=sections" }, 400);
  }
  if (body.format === "body" && typeof body.currentBody !== "string") {
    return c.json({ error: "currentBody is required for format=body" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  let systemPrompt = buildReconcilerSystemPrompt(body.language || "en", body.format, body.kind);
  const knowledgeSchema = requiredTrimmedString(body.knowledgeSchema);
  if (knowledgeSchema) systemPrompt += buildKnowledgeSchemaPromptSection(knowledgeSchema);
  const userMessage = buildReconcilerUserMessage({ ...body, disagreements, conflicts, unbacked });

  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.reconcile",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
    }));

    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);

    const parsed = parseReconcilerOutput(result.message, body.format);
    if (!parsed) {
      return c.json(topicOutputUnparseableBody(), 500);
    }

    return c.json({
      ...(parsed.sections ? { sections: parsed.sections } : {}),
      ...(parsed.body !== undefined ? { body: parsed.body } : {}),
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki reconcile error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// 資料の見取り図を作る（窓分割で読むとき、資料冒頭の窓 1 枚だけから 1 回だけ生成する）。
//   /revise-topic と同じ作り。maxSteps 1・モデル未登録は同じ degrade。
app.post("/survey-source", async (c) => {
  const body = await c.req.json<{
    title: string;
    text: string;
    language?: string;
    model?: string;
  }>();

  if (!body.title || typeof body.text !== "string" || isBlankText(body.text)) {
    return c.json({ error: "title and text are required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  const systemPrompt = buildSourceSurveySystemPrompt(body.language || "en");
  const userMessage = buildSourceSurveyUserMessage(body.title, body.text);

  try {
    const model = await createModel(modelConfig);
    const effort = await topicExtractEffort(modelConfig);
    const { result } = await askTopicWithCutOffRetry(modelConfig, effort, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.survey-source",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
    }));

    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);

    const parsed = parseSourceSurveyOutput(result.message);
    if (!parsed) {
      return c.json({ error: "Failed to parse source survey output" }, 500);
    }

    return c.json({
      survey: parsed.survey,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki survey-source error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// 資料 1 本の要約ページ（カーパシー LLM Wiki の summary page に相当）。外部資料
// （PDF / URL / Word）の取り込みで、知見の抽出とは別に 1 回だけ呼ぶ。
//   /survey-source と同じ作り。maxSteps 1・モデル未登録は同じ degrade。
//   本文は呼び出し側が capForSingleCall で切って渡す（窓分割はしない — 1 回で全文を渡す経路）。
app.post("/summarize-source", async (c) => {
  const body = await c.req.json<{
    source: { id: string; title: string; text: string };
    language?: string;
    model?: string;
    knowledgeSchema?: string;
    /** 利用者のスキル（ナレッジの生成に足す） */
    skills?: unknown;
  }>();

  if (!body.source?.id || !body.source.title || typeof body.source.text !== "string" || isBlankText(body.source.text)) {
    return c.json({ error: "source.id, source.title and source.text are required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  const systemPrompt = appendSkillSection(buildSourceSummarySystemPrompt(body.language || "en", body.knowledgeSchema), body.skills, "knowledge");
  const userMessage = buildSourceSummaryUserMessage(body.source);

  try {
    const model = await createModel(modelConfig);
    const result = await runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.summarize-source",
      modelConfig,
      abortSignal: c.req.raw.signal,
    });

    const parsed = parseSourceSummaryOutput(result.message);
    if (!parsed) {
      return c.json(topicOutputUnparseableBody(), 500);
    }

    return c.json({
      body: parsed.body,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki summarize-source error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// 既存トピックの種類付け（設定の「トピックに種類を付ける」）。タイトルと定義の先頭文だけで
// 50 件ずつ 1 回の呼び出しで決める。/route-topics と同じ作り（maxSteps 1・モデル未登録は同じ degrade）。
app.post("/type-topics", async (c) => {
  const body = await c.req.json<{
    topics: { id: string; title: string; oneLiner?: string }[];
    model?: string;
  }>();

  if (!Array.isArray(body.topics) || body.topics.length === 0) {
    return c.json({ error: "topics are required" }, 400);
  }
  if (body.topics.length > TOPIC_TYPER_BATCH_SIZE) {
    return c.json({ error: `at most ${TOPIC_TYPER_BATCH_SIZE} topics per call` }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  const systemPrompt = buildTopicTyperSystemPrompt();
  const userMessage = buildTopicTyperUserMessage(body.topics);

  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.type-topics",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
    }));

    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);

    const parsed = parseTopicTyperOutput(result.message, body.topics.map((t) => t.id));
    if (!parsed) {
      return c.json(topicOutputUnparseableBody(), 500);
    }

    return c.json({
      types: parsed,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki type-topics error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// 知見とトピックを結ぶ判定（資料 1 本につき 1 回）。同じ資料の知見とトピックだけを受け取り、
// 知見ごとに閉じた集合から 0〜3 件を選ばせる。/route-topics と同じ作り（maxSteps 1・モデル未登録は同じ degrade）。
app.post("/link-claims-to-topics", async (c) => {
  const body = await c.req.json<{
    claims: ClaimLinkClaimRef[];
    topics: ClaimLinkTopicRef[];
    model?: string;
  }>();

  const isRef = (v: unknown): v is { id: string; title: string } =>
    !!v && typeof (v as { id?: unknown }).id === "string" && typeof (v as { title?: unknown }).title === "string";
  if (!Array.isArray(body.claims) || body.claims.length === 0 || !body.claims.every(isRef)) {
    return c.json({ error: "claims are required" }, 400);
  }
  const isTopicRef = (v: unknown) =>
    isRef(v) && ["string", "undefined"].includes(typeof (v as { oneLiner?: unknown }).oneLiner);
  if (!Array.isArray(body.topics) || body.topics.length === 0 || !body.topics.every(isTopicRef)) {
    return c.json({ error: "topics are required" }, 400);
  }
  if (body.claims.length > CLAIM_LINK_MAX_CLAIMS || body.topics.length > CLAIM_LINK_MAX_TOPICS) {
    return c.json({ error: `at most ${CLAIM_LINK_MAX_CLAIMS} claims and ${CLAIM_LINK_MAX_TOPICS} topics per call` }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  try {
    const model = await createModel(modelConfig);
    const result = await runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt: buildClaimTopicLinkerSystemPrompt(),
      messages: [{ role: "user" as const, content: buildClaimTopicLinkerUserMessage(body.claims, body.topics) }],
      maxSteps: 1,
      feature: "wiki.link-claims-to-topics",
      modelConfig,
      abortSignal: c.req.raw.signal,
    });

    const parsed = parseClaimTopicLinkerOutput(result.message, body.claims, body.topics);
    if (!parsed) {
      return c.json(topicOutputUnparseableBody(), 500);
    }

    return c.json({
      links: parsed.links,
      rejected: parsed.rejected,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki link-claims-to-topics error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// 新形式トピックどうしの本文統合（話題の統合を「本文の統合」に置き換える）。
//   知見（claim）を経由せず、統合対象の本文（すでに [[source:<id>]] 引用済み）を
//   そのまま 2 本以上渡し、1 本の本文にまとめさせる。
app.post("/merge-topics", async (c) => {
  const body = await c.req.json<{
    title: string;
    language: string;
    bodies: string[];
    model?: string;
    knowledgeSchema?: string;
    /** 利用者のスキル（ナレッジの生成に足す） */
    skills?: unknown;
  }>();

  if (!body.title || !Array.isArray(body.bodies) || body.bodies.length < 2) {
    return c.json({ error: "title and at least 2 bodies are required" }, 400);
  }
  const knowledgeSchema = requiredTrimmedString(body.knowledgeSchema);
  if (!knowledgeSchema) {
    return c.json({ error: "knowledgeSchema is required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  let systemPrompt = buildTopicMergerSystemPrompt(body.language || "en");
  systemPrompt += buildKnowledgeSchemaPromptSection(knowledgeSchema);
  systemPrompt = appendSkillSection(systemPrompt, body.skills, "knowledge");
  const userMessage = buildTopicMergerUserMessage(body.title, body.bodies);

  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.merge-topics",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
    }));

    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);

    const parsed = parseTopicMergerOutput(result.message);
    if (!parsed) {
      return c.json(topicOutputUnparseableBody(), 500);
    }

    return c.json({
      body: parsed.body,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki merge-topics error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// チャットの回答を、単体で読める記事に書き起こす（回答をナレッジ層の answer ページとして
// 保存するときに使う）。それまでの会話（呼び出し側で切り詰め済み）を渡し、指示語・省略を
// 解決させる。会話から新しい事実を持ち込ませない・出典は渡した一覧の id だけを使わせる。
app.post("/rewrite-answer", async (c) => {
  const body = await c.req.json<{
    question: string;
    answer: string;
    language: string;
    conversation?: AnswerRewriteMessage[];
    sources?: AnswerRewriteSourceRef[];
    model?: string;
    /** 利用者のスキル（ナレッジの生成に足す） */
    skills?: unknown;
  }>();

  if (!body.question || typeof body.answer !== "string" || isBlankText(body.answer)) {
    return c.json({ error: "question and answer are required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });

  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  const systemPrompt = appendSkillSection(buildAnswerRewriterSystemPrompt(body.language || "en"), body.skills, "knowledge");
  const userMessage = buildAnswerRewriterUserMessage(
    body.question,
    body.answer,
    Array.isArray(body.conversation) ? body.conversation : [],
    Array.isArray(body.sources) ? body.sources : [],
  );

  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.rewrite-answer",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
    }));

    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);

    const parsed = parseAnswerRewriterOutput(result.message);
    if (!parsed) {
      return c.json({ error: "Failed to parse answer rewriter output" }, 500);
    }

    return c.json({
      title: parsed.title,
      body: parsed.body,
      tokenUsage: result.tokenUsage,
      model: result.model,
    });
  } catch (err) {
    console.error("Wiki rewrite-answer error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

// Atomize（複数 Concept にまたがる共通抽象を発見する discovery）
//   experimental.atomLayer 有効時にクライアントから呼ばれる。
//   Concept[] を入力し、可搬性テストを通った Atom 候補 0〜N 件を返す（1 件の Concept からでも可）。
//   既存 Atom のタイトル一覧を渡すと重複提案を抑える。
app.post("/atomize", async (c) => {
  const body = await c.req.json<{
    concepts: ClaimSnapshot[];
    existingAtomTitles?: string[];
    /**
     * 既存の洞察（id と題）。渡すと、同じ規則の知見を既存の洞察への補強として名指しで返せる
     * （応答の reinforcements。審査は /judge-atom-reinforcements）。題だけの existingAtomTitles は
     * 重複を避けるための一覧として引き続き受ける（再生成など、補強を受け取らない呼び出し用）
     */
    existingAtoms?: ExistingAtomRef[];
    language: string;
    model?: string;
  }>();

  // 1 件の Concept からでも可搬な規則なら Atom 化する（2 件必須は撤廃）。
  if (!body.concepts || body.concepts.length < 1) {
    return c.json({ atoms: [] });
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) return c.json({ atoms: [] });

  // プロンプトの組み立てと、各ジャッジの対象選び・答えの反映は wiki-atom-pipeline の純関数
  // （MCP の洞察ツールと共用。ルートと MCP でずれを生まないため）
  const existingAtoms: ExistingAtomRef[] = Array.isArray(body.existingAtoms)
    ? body.existingAtoms.filter((a) => a && typeof a.id === "string" && typeof a.title === "string")
    : [];
  const { systemPrompt, userMessage } = buildAtomizePrompt(
    body.concepts,
    existingAtoms.length > 0 ? existingAtoms : (body.existingAtomTitles ?? []),
    body.language || "en",
  );

  try {
    const model = await createModel(modelConfig);
    const result = await runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.atomize",
      modelConfig,
      abortSignal: c.req.raw.signal,
    });
    // 配った Concept の id・epistemicStatus・rebuttalConditions だけを parser に渡す（parseAtomizeOutput）
    let atoms = parseAtomizeOutput(result.message, body.concepts);
    // 既存の洞察を名指しした補強の申し出（まだ審査していない）。呼び出し側が既存の洞察の中身を読み、
    // /judge-atom-reinforcements の審査を通してから足す（既存の洞察の本文はここには届いていないため）
    const reinforcements = parseAtomizeReinforcements(result.message, body.concepts, existingAtoms);
    // PR-B4.5: procedureContext は Atom に持たせない（砂時計のくびれ）。
    // fallback ロジックは削除した。

    // 越境転移の敵対的ジャッジ: atomizer が出した transfer 候補（別分野の類推）の構造一致を
    // 厳格に判定し、こじつけ（valid=false）の transfer は外す。principle(洞察) 自体は常に残す。
    // 検証では opus で 88-96%、弱モデル生成でも transfer の劣化をここで吸収できる。
    const transferPlan = planTransferJudge(atoms);
    if (transferPlan.targets.length > 0) {
      try {
        const judgeRes = await runAgentLoop({
          model,
          modelId: modelConfig.modelId,
          systemPrompt: buildTransferJudgeSystemPrompt(body.language || "en"),
          messages: [{ role: "user" as const, content: buildTransferJudgeMessage(transferPlan) }],
          maxSteps: 1,
          feature: "wiki.transfer-judge",
          modelConfig,
          abortSignal: c.req.raw.signal,
        });
        // 妥当と確認できないものは外す（判定が取れない場合も保守的に外す）。
        atoms = applyTransferVerdicts(atoms, transferPlan, parseTransferJudgeOutput(judgeRes.message));
      } catch (err) {
        // ジャッジ失敗時は保守的に全 transfer を外す（こじつけを残すより安全）。
        console.error("Wiki transfer-judge error:", describeErrorForLog(err));
        atoms = applyTransferVerdicts(atoms, transferPlan, null);
      }
    }

    // ── フォール検証（co-structure）の敵対的ジャッジ ──────────────────────────
    // derivedFromClaims が 2+ の Atom（= N 個の Claim を「同じ shape を共有する」と束ねた
    // フォール）だけを対象に、本当に同じ shape・role 構造を instantiate している Claim の
    // 部分集合を懐疑的に選び直す。confirm された subset に derivedFromClaims を絞り込み、
    // 落とした Claim 数を foldDroppedClaims に記録する（洞察=principle 自体は常に残す。
    // transfer judge と同じ「原理は残し、行き過ぎだけ削る」哲学）。
    // ジャッジ失敗時は fail-open で Atom をそのまま返す（検証できないフォールを黙って
    // 削るより、atomizer の誠実な当て推量を残すほうが安全。transfer judge が fail-closed
    // なのと意図的に逆）。relift の前に走らせ、元の atomizer 文言に対して fold を検証する。
    const foldPlan = planFoldJudge(atoms, body.concepts);
    if (foldPlan.targets.length > 0) {
      try {
        const foldRes = await runAgentLoop({
          model,
          modelId: modelConfig.modelId,
          systemPrompt: buildFoldJudgeSystemPrompt(body.language || "en"),
          messages: [{ role: "user" as const, content: buildFoldJudgeMessage(foldPlan) }],
          maxSteps: 1,
          feature: "wiki.fold-judge",
          modelConfig,
          abortSignal: c.req.raw.signal,
        });
        // 判定が取れない Atom は fail-open で as-is（何も削らない）。
        atoms = applyFoldVerdicts(atoms, foldPlan, parseFoldJudgeOutput(foldRes.message), body.concepts);
      } catch (err) {
        // fail-open: ジャッジ失敗時は Atom をそのまま返す（検証できないフォールを黙って
        // 削るより、atomizer の誠実な当て推量を残すほうが安全）。
        console.error("Wiki fold-judge error:", describeErrorForLog(err));
      }
    }

    // パイプライン C+D（平易化 / readability）— 分野非依存。
    //   pass 1: D を「全 Atom」に 1 回かける。LLM が任意分野のジャーゴンを判断して自然な
    //           文に整える（regex の検出範囲＝化学式/略語 に依存しない。生物/経済/人文も可）。
    //   pass 2: C（detectRung1Tokens, コード）で式/略語の取りこぼしを検出し、残っていれば
    //           該当 Atom だけ D を再適用（安いダブルチェック）。
    // silent drop はしない。relift が失敗しても B の Atom はそのまま返す。
    const runRelift = async (targets: ReliftTarget[]) => {
      if (targets.length === 0) return;
      const reliftRes = await runAgentLoop({
        model,
        modelId: modelConfig.modelId,
        systemPrompt: buildReliftSystemPrompt(body.language || "en"),
        messages: [{ role: "user" as const, content: buildReliftMessage(atoms, targets) }],
        maxSteps: 1,
        feature: "wiki.relift",
        modelConfig,
        abortSignal: c.req.raw.signal,
      });
      atoms = applyReliftRewrites(atoms, targets, parseReliftOutput(reliftRes.message));
    };
    try {
      // pass 1: 全 Atom（jargon 指定なし＝LLM が自分で判断・分野非依存）
      await runRelift(planReliftAll(atoms));
      // pass 2: regex で式/略語の残りを検出 → 該当だけ再適用
      await runRelift(planReliftResidual(atoms));
    } catch (err) {
      // relift 失敗時も B の Atom を消さずそのまま返す。
      console.error("Wiki relift error:", describeErrorForLog(err));
    }

    return c.json({ atoms, reinforcements, model: result.model, tokenUsage: result.tokenUsage });
  } catch (err) {
    console.error("Wiki atomize error:", describeErrorForLog(err));
    // degrade（200 + 空 atoms）だが code は添えておく（クライアントで i18n 変換される）
    return c.json({ atoms: [], ...errorBody(err) });
  }
});

// 洞察（Atom）discovery の重複候補を LLM で判定する。
// embedding（partitionCandidatesByEmbedding）は「候補探し」止まり — 同じ/矛盾/別物の
// 最終判定はここで行う（越境転移(transfer)判定と同じ流儀）。
app.post("/judge-atom-duplicates", async (c) => {
  const body = await c.req.json<{
    language: string;
    pairs: AtomDuplicateJudgePair[];
    model?: string;
  }>();

  if (!Array.isArray(body.pairs) || body.pairs.length === 0) {
    return c.json({ verdicts: [] });
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    // fail-closed: モデル未設定でも「different」に倒す（route を呼ぶ側が埋める）
    return c.json({ verdicts: [] });
  }

  const systemPrompt = buildAtomDuplicateJudgeSystemPrompt(body.language || "en");
  const userMessage = buildAtomDuplicateJudgeUserMessage(body.pairs);

  try {
    const model = await createModel(modelConfig);
    const result = await runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.judge-atom-duplicates",
      modelConfig,
      abortSignal: c.req.raw.signal,
    });
    const verdicts = parseAtomDuplicateJudgeOutput(result.message);
    return c.json({ verdicts, model: result.model, tokenUsage: result.tokenUsage });
  } catch (err) {
    console.error("Wiki judge-atom-duplicates error:", describeErrorForLog(err));
    // fail-closed（黙って統合しない側に倒す）: 呼び出し側が verdicts 欠落を "different" として扱う
    return c.json({ verdicts: [], ...errorBody(err) });
  }
});

// 補強（既存の洞察と同じ規則を言う知見を、既存の洞察に足す）の審査。
// /atomize が返した申し出（reinforcements）を、既存の洞察の題・形・本文と並べて懐疑的に選び直す。
// 返すのは確かめられた知見だけ。審査が取れない申し出は返さない（fail-closed）。
app.post("/judge-atom-reinforcements", async (c) => {
  const body = await c.req.json<{
    language: string;
    items: { atomId: string; title: string; shape?: string; body: string; claims: { id: string; title: string; preview: string }[] }[];
    model?: string;
  }>();

  const items = Array.isArray(body.items)
    ? body.items.filter((it) => it && typeof it.atomId === "string" && Array.isArray(it.claims) && it.claims.length > 0)
    : [];
  if (items.length === 0) return c.json({ reinforcements: [] });

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) return c.json({ reinforcements: [] });

  const atomById = new Map(items.map((it) => [it.atomId, { id: it.atomId, title: it.title, shape: it.shape, body: it.body }]));
  const concepts: ClaimSnapshot[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    for (const cl of it.claims) {
      if (seen.has(cl.id)) continue;
      seen.add(cl.id);
      concepts.push({ id: cl.id, title: cl.title, bodyPreview: cl.preview ?? "", relatedClaims: [] });
    }
  }
  const plan = planReinforceJudge(
    items.map((it) => ({ atomId: it.atomId, claimIds: it.claims.map((cl) => cl.id) })),
    (id) => atomById.get(id),
    concepts,
  );

  try {
    const model = await createModel(modelConfig);
    const result = await runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt: buildReinforceJudgeSystemPrompt(body.language || "en"),
      messages: [{ role: "user" as const, content: buildReinforceJudgeMessage(plan) }],
      maxSteps: 1,
      feature: "wiki.reinforce-judge",
      modelConfig,
      abortSignal: c.req.raw.signal,
    });
    const verdicts = parseFoldJudgeOutput(result.message);
    return c.json({
      reinforcements: applyReinforceVerdicts(plan, verdicts),
      // 審査の理由（記録用。申し出の並びに対応）
      reasons: plan.targets.map((t, k) => ({ atomId: t.atomId, reason: (verdicts.find((r) => r.index === k + 1) ?? verdicts[k])?.reason ?? "" })),
      model: result.model,
      tokenUsage: result.tokenUsage,
    });
  } catch (err) {
    console.error("Wiki judge-atom-reinforcements error:", describeErrorForLog(err));
    // fail-closed: 審査できなかった申し出は足さない
    return c.json({ reinforcements: [], ...errorBody(err) });
  }
});

// 出典照合（Source check, v1）— 出典 1 件 + それに依拠する知見群をまとめて判定する。
// 世界照合（/api/world-grounding/check）とは別レーン。1 呼び出し = 出典 1 件。
app.post("/check-sources", async (c) => {
  const body = await c.req.json<{
    source: SourceCheckSourceInput;
    claims: SourceCheckClaimInput[];
    language?: string;
    model?: string;
  }>();

  if (!body.source || typeof body.source.text !== "string" || isBlankText(body.source.text)) {
    return c.json({ result: null, error: "source.text is required" }, 400);
  }
  if (!Array.isArray(body.claims) || body.claims.length === 0) {
    return c.json({ result: null, error: "claims is required" }, 400);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    // モデル未登録 → degrade（world-grounding の /check と同じ流儀）。エラーにはしない。
    return c.json({ result: null, error: "no model registered", code: "NO_MODEL_REGISTERED" });
  }

  const language = body.language || "en";
  const systemPrompt = buildSourceCheckSystemPrompt(language);
  const userMessage = buildSourceCheckUserMessage(body.source, body.claims);

  try {
    const model = await createModel(modelConfig);
    const result = await runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt,
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "wiki.check-sources",
      modelConfig,
      abortSignal: c.req.raw.signal,
    });
    const parsed = parseSourceCheckOutput(result.message, body.claims, language);
    // 不変条件 3: quote は原文に実在すると照合できたものだけ残す（サーバー側で照合）。
    const verified = applyQuoteVerification(parsed, body.source.text, language);
    return c.json({
      result: { results: verified, model: result.model },
      tokenUsage: result.tokenUsage,
    });
  } catch (err) {
    console.error("Wiki check-sources error:", describeErrorForLog(err));
    // LLM 呼び出し失敗 → degrade（world-grounding と同じ精神）
    return c.json({ result: null, ...errorBody(err) });
  }
});

// URL からテキストコンテンツを取得（CORS 回避用サーバーサイドプロキシ）
app.post("/fetch-url", async (c) => {
  const body = await c.req.json<{ url: string }>();

  if (!body.url) {
    return c.json({ error: "url is required" }, 400);
  }

  try {
    const page = await fetchPageAsText(body.url);
    return c.json({
      title: page.title,
      description: page.description,
      text: page.text,
      url: page.url,
    });
  } catch (err) {
    const e = err as FetchPageError;
    if (typeof e?.status === "number" && typeof e?.message === "string") {
      return c.json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, e.status as 400 | 403 | 500);
    }
    return c.json(errorBody(err), 500);
  }
});

export default app;
