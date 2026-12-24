// 会議 API ルート
// POST /api/meeting/summarize — 文字起こし（発言の列）から決定事項 / TODO / 論点を要約し、
//                               各項目に根拠の発言 id を付けて返す。
// POST /api/meeting/summarize-merge — 長い会議を分けて要約した結果の重なりを 1 つにまとめる。
// POST /api/meeting/cleanup   — 文字起こしを読みやすい段落に清書し、各段落に元の発言 id を付けて返す。
// POST /api/meeting/route-steps — 声の記録（文字起こし）をノートのステップへ振り分ける（付け先と記録の文を返す）。
// POST /api/meeting/voice-turn — 「声で書く」の発話 1 つを、書き取り・組み直しの頼みごと・既存の記録の変更の頼みごとに分ける。
// POST /api/meeting/context   — 清書・要約に使うモデルがこのパソコンの LM Studio なら、読み込み中の
//                               コンテキスト長を返す（送る前に足りるかを画面で確かめる）。

import { Hono } from "hono";
import { createModel } from "../services/llm.js";
import { resolveModelConfig } from "../services/header-model.js";
import { runAgentLoop } from "../services/agent-loop.js";
import {
  buildMeetingSummarySystemPrompt,
  buildMeetingSummaryUserMessage,
  parseMeetingSummaryOutput,
  isMeetingInputTooLarge,
  buildMeetingMergeSystemPrompt,
  buildMeetingMergeUserMessage,
  parseMeetingMergeOutput,
  isMeetingMergeInputTooLarge,
  sanitizeMergeOverviews,
  meetingTopicLimit,
  type MeetingUtterance,
  type MeetingSummary,
  type MeetingSummaryTodo,
} from "../services/meeting-summary.js";
import {
  buildMeetingCleanupSystemPrompt,
  parseMeetingCleanupOutput,
  parseMeetingCleanupFixes,
  isMeetingCleanupInputTooLarge,
  sanitizeVocabulary,
} from "../services/meeting-cleanup.js";
import {
  buildVoiceRoutingSystemPrompt,
  parseVoiceRoutingOutput,
  isVoiceRoutingInputTooLarge,
  sanitizeVoiceRoutingSteps,
  MAX_VOICE_ROUTING_STEPS,
  MAX_VOICE_ROUTING_TITLE_CHARS,
} from "../services/voice-routing.js";
import {
  buildVoiceTurnSystemPrompt,
  buildVoiceTurnUserMessage,
  parseVoiceTurnOutput,
} from "../services/voice-turn.js";
import { MAX_VOICE_TURN_RECENT, MAX_VOICE_TURN_TEXT_CHARS } from "../../features/voice-writing/turn-types.js";
import { maskText, parseMaskTerms } from "../../lib/meeting-mask.js";
import { noModelRegisteredBody, errorBody, outputTruncatedBody } from "../../lib/ai-error-codes.js";
import { meetingCutOffRetryEffort, shortThinkingEffort, type ShortThinkingEffort } from "../services/short-thinking.js";
import { fetchLoadedContext, isLocalApiBase } from "../services/local-model.js";
import { estimateTokens } from "../../lib/context-estimate.js";
import { GENERATION_LANGUAGES, isGenerationLanguage } from "../../lib/language.js";
import { appendSkillSection } from "../services/skill-section.js";

/**
 * このパソコンで動くモデルの清書 1 回分の出力上限。清書は入力とほぼ同じ長さなので入力の 3 倍に、
 * 考えるモデル向けの余白を足す（tight = 前の回で考える部分が 0 だったとき）。
 * 温度 0 のローカルの LLM が同じ文を繰り返し続けても、コンテキストの上限まで待たずに打ち切る
 */
export function cleanupOutputCap(inputTokens: number, budget: "tight" | "roomy"): number {
  return inputTokens * 3 + (budget === "tight" ? 1024 : 12288);
}

/**
 * 考えるだけで出力の上限を使い切って切れたら、考える量を抑えて 1 回だけやり直す。
 * retried は、やり直した結果を返したとき true（読めなかったら「切れた」と伝えるために使う）
 */
async function askWithCutOffRetry<R extends { finishReason?: string }>(
  modelConfig: Parameters<typeof shortThinkingEffort>[0],
  firstEffort: ShortThinkingEffort | undefined,
  ask: (reasoningEffort: ShortThinkingEffort | undefined) => Promise<R>,
): Promise<{ result: R; retried: boolean }> {
  const first = await ask(firstEffort);
  if (first.finishReason !== "length") return { result: first, retried: false };
  const retryEffort = meetingCutOffRetryEffort(modelConfig, firstEffort);
  if (!retryEffort) return { result: first, retried: false };
  return { result: await ask(retryEffort), retried: true };
}

const app = new Hono();

function isUtterance(u: unknown): u is MeetingUtterance {
  if (!u || typeof u !== "object") return false;
  const r = u as Record<string, unknown>;
  return (
    typeof r.id === "string" &&
    r.id.length > 0 &&
    (r.track === "system" || r.track === "mic" || r.track === null) &&
    typeof r.startMs === "number" &&
    typeof r.text === "string"
  );
}

/** 要約の文（概要・話題のまとめ・各項目・担当・期限）を機械で伏せる */
function maskSummary(s: MeetingSummary, m: (text: string) => string): MeetingSummary {
  return {
    ...(s.overview ? { overview: m(s.overview) } : {}),
    ...(s.topics
      ? { topics: s.topics.map((tp) => ({ title: m(tp.title), points: tp.points.map((x) => ({ ...x, text: m(x.text) })) })) }
      : {}),
    decisions: s.decisions.map((x) => ({ ...x, text: m(x.text) })),
    todos: s.todos.map((x) => ({
      ...x,
      text: m(x.text),
      ...(x.owner ? { owner: m(x.owner) } : {}),
      ...(x.due ? { due: m(x.due) } : {}),
    })),
    issues: s.issues.map((x) => ({ ...x, text: m(x.text) })),
  };
}

app.post("/summarize", async (c) => {
  const body = await c.req
    .json<{ model?: string; language?: string; utterances?: unknown; notes?: unknown; mask?: unknown; maskTerms?: unknown; skills?: unknown }>()
    .catch(() => null);
  if (!body) return c.json({ error: "Invalid JSON body." }, 400);

  if (!isGenerationLanguage(body.language)) {
    return c.json({ error: `language must be one of: ${GENERATION_LANGUAGES.join(", ")}.` }, 400);
  }
  const language = body.language;
  // 名前などを伏せる（音声ノートのブロックのチェック）と、利用者の「必ず伏せる語」
  const mask = body.mask === true;
  const maskTerms = mask ? parseMaskTerms(body.maskTerms) : [];
  if (!Array.isArray(body.utterances) || !body.utterances.every(isUtterance)) {
    return c.json({ error: "utterances is invalid." }, 400);
  }
  const utterances = (body.utterances as MeetingUtterance[]).filter((u) => u.text.trim().length > 0);
  if (utterances.length === 0) {
    return c.json({ error: "No utterances to summarize." }, 400);
  }
  if (isMeetingInputTooLarge(utterances, language)) {
    return c.json(
      { error: "The transcript is too large to summarize at once.", code: "INPUT_TOO_LARGE" },
      413,
    );
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  try {
    const model = await createModel(modelConfig);
    const firstEffort = shortThinkingEffort(modelConfig);
    const { result, retried } = await askWithCutOffRetry(modelConfig, firstEffort, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt: appendSkillSection(
        buildMeetingSummarySystemPrompt(language, body.notes, mask, meetingTopicLimit(utterances)),
        // 「伏せる」がオンのときはスキルを足さない。人名を伏せるのはモデルへの指示頼みなので、
        // 後ろに足した利用者の指示（「参加者の名前を必ず書く」など）に負けると、伏せ済みとして
        // 保存される要約に名前が残る。伏せる約束を、指示の優先順位に預けない
        mask ? undefined : body.skills,
        "summary",
      ),
      messages: [{ role: "user" as const, content: buildMeetingSummaryUserMessage(utterances, language) }],
      maxSteps: 1,
      feature: "meeting.summarize",
      modelConfig,
      reasoningEffort,
      abortSignal: c.req.raw.signal,
      temperature: 0,
    }));

    // 出力が上限で切れていたら、読めても途中まで（壊れた JSON は修復で空の要約に化ける）。
    // 理由を伝えて失敗にする（考える部分で枠を使い切ったときなど）
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    const parsed = parseMeetingSummaryOutput(result.message ?? "", utterances.map((u) => u.id));
    if (!parsed) {
      // やり直しても読めなかったら、もとの理由（上限で切れた）を伝える
      if (retried) return c.json(outputTruncatedBody(), 502);
      return c.json({ error: "The AI's reply could not be read." }, 502);
    }
    // 伏せるときは、AI の見逃しに備えて返ってきた文を機械でも伏せる
    const summary = mask ? maskSummary(parsed, (s) => maskText(s, maskTerms, language)) : parsed;
    return c.json({ ...summary, masked: mask, model: result.model, tokenUsage: result.tokenUsage });
  } catch (err) {
    console.error("meeting summarize error:", err);
    return c.json(errorBody(err), 500);
  }
});

/** まとめの入力の 1 項目（根拠の発言 id は 1 つ以上） */
function isSummaryItem(u: unknown): u is MeetingSummaryTodo {
  if (!u || typeof u !== "object") return false;
  const r = u as Record<string, unknown>;
  return (
    typeof r.text === "string" &&
    Array.isArray(r.sources) &&
    r.sources.length > 0 &&
    r.sources.every((s) => typeof s === "string" && s.length > 0) &&
    (r.owner === undefined || typeof r.owner === "string") &&
    (r.due === undefined || typeof r.due === "string")
  );
}

/** まとめの入力（分けて要約した結果をつなげたもの）を確かめて、要る形だけを取り出す */
function parseSummaryInput(u: unknown): MeetingSummary | null {
  if (!u || typeof u !== "object") return null;
  const r = u as Record<string, unknown>;
  const pick = (v: unknown): MeetingSummaryTodo[] | null =>
    Array.isArray(v) && v.every(isSummaryItem)
      ? v.map((x) => ({
          text: x.text,
          sources: [...x.sources],
          ...(x.owner ? { owner: x.owner } : {}),
          ...(x.due ? { due: x.due } : {}),
        }))
      : null;
  const decisions = pick(r.decisions);
  const todos = pick(r.todos);
  const issues = pick(r.issues);
  if (!decisions || !todos || !issues) return null;
  return {
    decisions: decisions.map(({ text, sources }) => ({ text, sources })),
    todos,
    issues: issues.map(({ text, sources }) => ({ text, sources })),
  };
}

app.post("/summarize-merge", async (c) => {
  const body = await c.req
    .json<{ model?: string; language?: string; summary?: unknown; mask?: unknown; maskTerms?: unknown; skills?: unknown }>()
    .catch(() => null);
  if (!body) return c.json({ error: "Invalid JSON body." }, 400);
  if (!isGenerationLanguage(body.language)) {
    return c.json({ error: `language must be one of: ${GENERATION_LANGUAGES.join(", ")}.` }, 400);
  }
  const language = body.language;
  const mask = body.mask === true;
  const maskTerms = mask ? parseMaskTerms(body.maskTerms) : [];
  const parsedInput = parseSummaryInput(body.summary);
  if (!parsedInput) return c.json({ error: "summary is invalid." }, 400);
  // 伏せるときは、AI に送る前にも機械で伏せる（画面は伏せ済みの要約を渡すが、それに頼らない）
  const mi = (s: string) => maskText(s, maskTerms, language);
  const input: MeetingSummary = mask ? maskSummary(parsedInput, mi) : parsedInput;
  // 分けた回ごとの概要（あれば 1 つにまとめ直してもらう）
  const overviews = sanitizeMergeOverviews(
    (body.summary as { overviews?: unknown } | null)?.overviews,
    mask ? mi : undefined,
  );
  if (isMeetingMergeInputTooLarge(input, overviews)) {
    return c.json({ error: "The summary is too large to combine at once.", code: "INPUT_TOO_LARGE" }, 413);
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  try {
    const model = await createModel(modelConfig);
    const { result, retried } = await askWithCutOffRetry(modelConfig, undefined, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt: appendSkillSection(buildMeetingMergeSystemPrompt(language, mask), mask ? undefined : body.skills, "summary"),
      messages: [{ role: "user" as const, content: buildMeetingMergeUserMessage(input, overviews) }],
      maxSteps: 1,
      feature: "meeting.summarize",
      modelConfig,
      // 初めは考える量を抑えない。考えずに答えると、重なった項目をまとめ損ねることがある（2026-12-24 の測定）。
      // 上限で切れたときだけ抑えてやり直す（切れたままだと、つなげただけのまとめになる）
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
      temperature: 0,
    }));
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    const parsed = parseMeetingMergeOutput(result.message ?? "", input);
    if (!parsed) {
      if (retried) return c.json(outputTruncatedBody(), 502);
      return c.json({ error: "The AI's reply could not be read." }, 502);
    }
    // 伏せるときは、AI の見逃しに備えて返ってきた文を機械でも伏せる（要約と同じ）
    // 概要は、入力に概要があったときだけ返す（無いのに AI が書いたものは採らない）
    const { overview, ...items } = parsed;
    const kept: MeetingSummary = overviews.length > 0 && overview ? { overview, ...items } : items;
    const summary = mask ? maskSummary(kept, (s) => maskText(s, maskTerms, language)) : kept;
    return c.json({ ...summary, masked: mask, model: result.model, tokenUsage: result.tokenUsage });
  } catch (err) {
    console.error("meeting summarize-merge error:", err);
    return c.json(errorBody(err), 500);
  }
});

app.post("/cleanup", async (c) => {
  const body = await c.req
    .json<{
      model?: string;
      language?: string;
      utterances?: unknown;
      vocabulary?: unknown;
      notes?: unknown;
      mask?: unknown;
      maskTerms?: unknown;
      /** 出力上限の余白（tight = 考えないモデル）。ローカルのモデルにだけ効く */
      outputBudget?: unknown;
      /** 切れた塊のやり直し（温度を少し上げて、同じ繰り返しを抜けやすくする） */
      retry?: unknown;
    }>()
    .catch(() => null);
  if (!body) return c.json({ error: "Invalid JSON body." }, 400);

  if (!isGenerationLanguage(body.language)) {
    return c.json({ error: `language must be one of: ${GENERATION_LANGUAGES.join(", ")}.` }, 400);
  }
  const language = body.language;
  // 名前などを伏せる（音声ノートのブロックのチェック）と、利用者の「必ず伏せる語」
  const mask = body.mask === true;
  const maskTerms = mask ? parseMaskTerms(body.maskTerms) : [];
  if (!Array.isArray(body.utterances) || !body.utterances.every(isUtterance)) {
    return c.json({ error: "utterances is invalid." }, 400);
  }
  const utterances = (body.utterances as MeetingUtterance[]).filter((u) => u.text.trim().length > 0);
  if (utterances.length === 0) {
    return c.json({ error: "No utterances to clean up." }, 400);
  }
  if (isMeetingCleanupInputTooLarge(utterances, language)) {
    return c.json(
      { error: "The transcript is too large to clean up at once.", code: "INPUT_TOO_LARGE" },
      413,
    );
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  try {
    const model = await createModel(modelConfig);
    const userMessage = buildMeetingSummaryUserMessage(utterances, language);
    const local = isLocalApiBase(modelConfig.apiBase);
    const { result, retried } = await askWithCutOffRetry(modelConfig, shortThinkingEffort(modelConfig), (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      ...(local
        ? { maxOutputTokens: cleanupOutputCap(estimateTokens(userMessage), body.outputBudget === "tight" ? "tight" : "roomy") }
        : {}),
      systemPrompt: buildMeetingCleanupSystemPrompt(
        language,
        sanitizeVocabulary(body.vocabulary),
        typeof body.notes === "string" ? body.notes : undefined,
        mask,
      ),
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "meeting.cleanup",
      modelConfig,
      reasoningEffort,
      abortSignal: c.req.raw.signal,
      temperature: body.retry === true ? 0.3 : 0,
    }));

    // 出力が上限で切れていたら、後半の欠けた清書になるので失敗にして理由を伝える
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    const paragraphs = parseMeetingCleanupOutput(result.message ?? "", utterances.map((u) => u.id));
    if (!paragraphs) {
      if (retried) return c.json(outputTruncatedBody(), 502);
      return c.json({ error: "The AI's reply could not be read." }, 502);
    }
    const fixes = parseMeetingCleanupFixes(result.message ?? "");
    return c.json({
      paragraphs: mask ? paragraphs.map((p) => ({ ...p, text: maskText(p.text, maskTerms, language) })) : paragraphs,
      // 伏せるときは直した語を返さない（「たなか → 田中」のように生の名前が入りうる）
      fixes: mask ? [] : fixes,
      masked: mask,
      model: result.model,
      tokenUsage: result.tokenUsage,
      // 考える部分を使ったか（次の回の出力上限の余白を決める。分からなければ null）
      reasoningTokens: typeof result.tokenUsage?.reasoning_tokens === "number" ? result.tokenUsage.reasoning_tokens : null,
    });
  } catch (err) {
    console.error("meeting cleanup error:", err);
    return c.json(errorBody(err), 500);
  }
});

app.post("/route-steps", async (c) => {
  const body = await c.req
    .json<{ model?: string; language?: string; utterances?: unknown; steps?: unknown; startStep?: unknown }>()
    .catch(() => null);
  if (!body) return c.json({ error: "Invalid JSON body." }, 400);

  if (!isGenerationLanguage(body.language)) {
    return c.json({ error: `language must be one of: ${GENERATION_LANGUAGES.join(", ")}.` }, 400);
  }
  const language = body.language;
  if (!Array.isArray(body.utterances) || !body.utterances.every(isUtterance)) {
    return c.json({ error: "utterances is invalid." }, 400);
  }
  const utterances = (body.utterances as MeetingUtterance[]).filter((u) => u.text.trim().length > 0);
  if (utterances.length === 0) {
    return c.json({ error: "No utterances to route." }, 400);
  }
  if (isVoiceRoutingInputTooLarge(utterances, language)) {
    return c.json(
      { error: "The transcript is too large to route at once.", code: "INPUT_TOO_LARGE" },
      413,
    );
  }
  const steps = sanitizeVoiceRoutingSteps(body.steps);
  if (!steps) return c.json({ error: "steps is invalid." }, 400);
  const startStep =
    typeof body.startStep === "number" &&
    Number.isInteger(body.startStep) &&
    body.startStep >= 1 &&
    body.startStep <= steps.length
      ? body.startStep
      : 1;

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  try {
    const model = await createModel(modelConfig);
    const userMessage = buildMeetingSummaryUserMessage(utterances, language);
    const result = await runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      // 出力は入力とほぼ同じ長さ（発話ごとに 1 要素）。このパソコンのモデルが同じ文を繰り返し続けても
      // コンテキストの上限まで待たずに打ち切る（清書と同じ上限の考え方）
      ...(isLocalApiBase(modelConfig.apiBase)
        ? { maxOutputTokens: cleanupOutputCap(estimateTokens(userMessage), "roomy") }
        : {}),
      systemPrompt: buildVoiceRoutingSystemPrompt(language, steps, startStep),
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "meeting.routeSteps",
      modelConfig,
      abortSignal: c.req.raw.signal,
      temperature: 0,
    });

    // 出力が上限で切れていたら、後半の欠けた振り分けになるので失敗にして理由を伝える
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    const parsed = parseVoiceRoutingOutput(result.message ?? "", utterances, steps.length, startStep);
    if (!parsed) {
      return c.json({ error: "The AI's reply could not be read." }, 502);
    }
    return c.json({ ...parsed, model: result.model, tokenUsage: result.tokenUsage });
  } catch (err) {
    console.error("meeting route-steps error:", err);
    return c.json(errorBody(err), 500);
  }
});

app.post("/voice-turn", async (c) => {
  const body = await c.req
    .json<{
      model?: string;
      language?: string;
      utterance?: unknown;
      recent?: unknown;
      steps?: unknown;
      vocabulary?: unknown;
    }>()
    .catch(() => null);
  if (!body) return c.json({ error: "Invalid JSON body." }, 400);

  if (!isGenerationLanguage(body.language)) {
    return c.json({ error: `language must be one of: ${GENERATION_LANGUAGES.join(", ")}.` }, 400);
  }
  const language = body.language;
  if (typeof body.utterance !== "string" || body.utterance.trim().length === 0) {
    return c.json({ error: "utterance is invalid." }, 400);
  }
  const utterance = body.utterance.trim();
  if ([...utterance].length > MAX_VOICE_TURN_TEXT_CHARS) {
    return c.json({ error: "The utterance is too large.", code: "INPUT_TOO_LARGE" }, 413);
  }

  // recent: 超えたら新しい側を残し、各 text は上限で切る
  let recent: Array<{ id: string; text: string }> = [];
  if (body.recent !== undefined) {
    if (!Array.isArray(body.recent)) return c.json({ error: "recent is invalid." }, 400);
    for (const r of body.recent as unknown[]) {
      const o = r as Record<string, unknown> | null;
      if (
        !o ||
        typeof o !== "object" ||
        typeof o.id !== "string" ||
        o.id.length < 1 ||
        [...o.id].length > 100 ||
        typeof o.text !== "string"
      ) {
        return c.json({ error: "recent is invalid." }, 400);
      }
      recent.push({ id: o.id, text: [...o.text].slice(0, MAX_VOICE_TURN_TEXT_CHARS).join("") });
    }
    recent = recent.slice(-MAX_VOICE_TURN_RECENT);
  }

  // steps: 文字列の配列（件数・字数の上限は route-steps と同じ。制御文字は空白に）
  let steps: string[] = [];
  if (body.steps !== undefined) {
    if (
      !Array.isArray(body.steps) ||
      body.steps.length > MAX_VOICE_ROUTING_STEPS ||
      !body.steps.every((s) => typeof s === "string")
    ) {
      return c.json({ error: "steps is invalid." }, 400);
    }
    steps = (body.steps as string[]).map((s) =>
      // eslint-disable-next-line no-control-regex
      [...s.replace(/[\u0000-\u001f\u007f]+/g, " ").trim()].slice(0, MAX_VOICE_ROUTING_TITLE_CHARS).join("").trim(),
    );
  }

  const modelConfig = resolveModelConfig(c, { modelName: body.model });
  if (!modelConfig) {
    return c.json(noModelRegisteredBody(), 400);
  }

  try {
    const model = await createModel(modelConfig);
    const userMessage = buildVoiceTurnUserMessage(utterance, recent);
    const result = await runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      ...(isLocalApiBase(modelConfig.apiBase)
        ? { maxOutputTokens: cleanupOutputCap(estimateTokens(userMessage), "tight") }
        : {}),
      systemPrompt: buildVoiceTurnSystemPrompt(language, steps, sanitizeVocabulary(body.vocabulary)),
      messages: [{ role: "user" as const, content: userMessage }],
      maxSteps: 1,
      feature: "meeting.voiceTurn",
      modelConfig,
      abortSignal: c.req.raw.signal,
      temperature: 0,
    });

    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    const parsed = parseVoiceTurnOutput(
      result.message ?? "",
      utterance,
      recent.map((r) => r.id),
      recent.map((r) => r.text),
      steps.length,
    );
    if (!parsed) return c.json({ error: "The AI's reply could not be read." }, 502);
    return c.json({ result: parsed, model: result.model, tokenUsage: result.tokenUsage });
  } catch (err) {
    console.error("meeting voice-turn error:", err);
    return c.json(errorBody(err), 500);
  }
});

app.post("/context", async (c) => {
  const body = await c.req.json<{ model?: string }>().catch(() => null);
  const modelConfig = resolveModelConfig(c, { modelName: body?.model });
  // ローカルでなければ問い合わせない（クラウドのモデルは十分な長さを持つ前提で、何も言わない）
  if (!modelConfig || !modelConfig.apiBase || !isLocalApiBase(modelConfig.apiBase)) {
    return c.json({ loadedContext: null });
  }
  const loadedContext = await fetchLoadedContext(modelConfig.apiBase, modelConfig.modelId);
  return c.json({ loadedContext });
});

export default app;
