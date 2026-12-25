// エージェントループ
// Vercel AI SDK の generateText + stepCountIs でマルチステップ実行する

import { generateText, stepCountIs, type ModelMessage, type LanguageModel } from "ai";
import type { LanguageModelV3Prompt } from "@ai-sdk/provider";
import type { ModelConfig } from "../config/models.js";
import { recordUsage, extractTokenFields } from "./llm-usage.js";
import { FINAL_ANSWER_NUDGE, runTextToolsLoop, refuseDownload } from "./agent-loop-text-tools.js";
import { aliasToolNames, restoreToolNames } from "./tool-name-alias.js";
import { deferTools, type DeferrableTools } from "./deferred-tools.js";
import { toWellFormed, sanitizeMessages } from "./well-formed-text.js";
import { CodedError, type AiErrorCode } from "../../lib/ai-error-codes.js";
import { errorText, isLocalCapacityError, isLocalUnavailableError, isNearbyApiBase } from "./local-model.js";
import { isSubscriptionProvider, runsToolsThroughLanguageModel } from "../../lib/subscription-providers.js";
import {
  nativeToolsCacheKey,
  getNativeToolsVerdict,
  setNativeToolsVerdict,
  isToolsUnsupportedError,
} from "./native-tools-support.js";
import { host } from "../host/index.js";

export type AgentRunParams = {
  model: LanguageModel;
  modelId: string;
  systemPrompt: string;
  messages: ModelMessage[];
  tools?: Record<string, unknown>;
  /**
   * プロバイダ内蔵ツールの許可リスト（現状 copilot-subscription の "web_search" のみ）。
   * 実行はプロバイダ側で行われ、結果は toolCalls に記録される。他プロバイダでは無視する。
   */
  builtinTools?: readonly string[];
  /**
   * 定義が多すぎるときに後回しにしてよい道具（MCP の道具。値はサーバー名）。
   * 合計が上限を超えたときだけ「探す・呼ぶ」の 2 つに置き換わる。未指定なら置き換えない。
   */
  deferrableTools?: DeferrableTools;
  maxSteps?: number;
  /** AI 使用量ログ用の機能識別子。"wiki.ingest" 等。未指定なら計測スキップ。 */
  feature?: string;
  /** モデル単価特定用の ModelConfig。指定があれば provider / rate を記録に焼き込む。 */
  modelConfig?: ModelConfig;
  /** サンプリング温度。0 で実行間のブレを抑える（翻訳など決定性が欲しい用途向け）。未指定はモデル既定。 */
  temperature?: number;
  /** 中断シグナル。ユーザーが Stop したとき LLM 呼び出しを打ち切る（無駄なトークン消費を止める）。 */
  abortSignal?: AbortSignal;
  /**
   * 出力トークンの上限。同じ文を繰り返し続けるモデル（ローカルの LLM で温度 0 のとき）を
   * 打ち切るために、音声ノートの清書が渡す。未指定は従来どおり（Anthropic は 32K、ほかはプロバイダ既定）
   */
  maxOutputTokens?: number;
  /**
   * 考える量の指定（reasoning_effort）。長い会議の清書・要約で、考えるだけで上限を使い切るモデルに渡す
   * （決め方は short-thinking.ts）。OpenAI 互換にだけ効き、受け付けない接続先では指定なしでやり直す
   */
  reasoningEffort?: string;
};

export type AgentRunResult = {
  message: string;
  toolCalls: ToolCallRecord[];
  tokenUsage: {
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
    cache_read_tokens?: number;
    cache_write_tokens?: number;
    reasoning_tokens?: number;
  };
  model: string | null;
  /**
   * 最後の生成が止まった理由（AI SDK の finishReason）。"length" は出力の上限で切れた
   * （考える部分で枠を使い切ったときも）。Copilot をエージェントとして使う経路では無い
   */
  finishReason?: string;
};

export type ToolCallRecord = {
  tool_name: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  duration_ms: number;
};

/**
 * エージェントループを実行して最終テキストを返す
 *
 * ツールが渡されているとき、ネイティブの function calling を扱えないモデルへは
 * tools 定義を system prompt に埋め込んで `<tool_call>...</tool_call>` ベースのテキスト応答を
 * パースする fallback ループへ切り替える。切り替えの判断は provider ごとに異なる:
 *
 * - copilot-subscription: generateText を経由せず、Copilot SDK にツール（handler 付き）を
 *   渡してエージェントとして実行する（runCopilotAgentLoop）。ネイティブのツール実行
 * - 他のサブスク型: SDK が tools を通さない前提で常に fallback
 * - openai-compatible: endpoint 次第（さくらの AI Engine のように tool_calls を返すものもある）。
 *   まずネイティブで試し、tools 起因のエラーが出たときだけ fallback して結果を記憶する
 *   → native-tools-support.ts
 * - それ以外（anthropic / openai / google）: 常にネイティブ
 */
/**
 * LLM 呼び出しで生じた認証エラー（401 / authentication_error）を、ユーザーが次に
 * 何をすべきか分かるメッセージ + 機械可読コードへ変換する。認証エラーでなければ null を返す。
 * メッセージはサーバー発の英語フォールバック（サーバーは locale を知らない）。
 * クライアントは code を i18n 文言に置き換える（src/lib/ai-error.ts の localizeAiError）。
 * 全 AI 機能（翻訳・Wiki・Chat 等）は runAgentLoop を通るため、ここ 1 箇所で導線を集約できる。
 */
export function describeAuthError(
  err: unknown,
  provider?: string,
): { message: string; code: AiErrorCode } | null {
  const e = err as { statusCode?: number; status?: number; message?: string } | undefined;
  const status = e?.statusCode ?? e?.status;
  const msg = String(e?.message ?? err ?? "").toLowerCase();
  const isAuth =
    status === 401 ||
    msg.includes("authentication_error") ||
    msg.includes("invalid authentication") ||
    msg.includes("unauthorized") ||
    /\b401\b/.test(msg);
  if (!isAuth) return null;
  if (provider === "chatgpt-plan") {
    // ChatGPT のサインイン切れ。API キーは無いので、再サインインを案内する。
    return {
      message: "Your ChatGPT sign-in is missing or has expired. Sign in again in Settings → AI.",
      code: "CHATGPT_PLAN_AUTH_EXPIRED",
    };
  }
  if (provider === "copilot-subscription") {
    // GitHub Copilot CLI のログイン切れ・未ログイン。API キー再設定では直らない。
    return {
      message:
        "GitHub Copilot authentication is missing or expired. Sign in again from Settings → AI (Sign in to GitHub again), then retry.",
      code: "COPILOT_SUBSCRIPTION_AUTH_EXPIRED",
    };
  }
  return {
    message:
      "The model API key is invalid or expired. Check the key in Settings → AI.",
    code: "INVALID_API_KEY",
  };
}

/**
 * Anthropic プロバイダに明示する出力トークン上限。
 * 現行 Claude（Opus/Sonnet/Haiku 4.5+）の出力上限は 64K〜128K なので全モデル安全圏。
 * thinking（Opus 5 系は常時オン）と本文がこの枠を分け合うため、小さすぎると
 * JSON 出力が途中切断される。16K では、長い会議の要約が考える部分と本文の合計で切れた
 * （2026-12-24 の測定。考える部分 9K ＋ 本文 7K）ので 32K にした。
 */
const ANTHROPIC_MAX_OUTPUT_TOKENS = 32000;

/** 温度の指定を拒んだモデル（modelId）。プロセスの間だけ覚える */
const temperatureRejectedModels = new Set<string>();

/** モデルが温度の指定を拒んだエラーか（例: Anthropic の「`temperature` is deprecated for this model」） */
export function isTemperatureRejectedError(err: unknown): boolean {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur; i++) {
    const e = cur as { message?: unknown; responseBody?: unknown; cause?: unknown };
    if (typeof e.message === "string") parts.push(e.message);
    if (typeof e.responseBody === "string") parts.push(e.responseBody);
    cur = e.cause;
  }
  const text = parts.join(" ").toLowerCase();
  return text.includes("temperature") && /(deprecated|not supported|unsupported|does not support|not allowed)/.test(text);
}

/** テスト用: 覚えたモデルを忘れる */
export function resetTemperatureRejectedModelsForTest(): void {
  temperatureRejectedModels.clear();
}

/** 考える量の指定を拒んだモデル（接続先とモデル）。プロセスの間だけ覚える */
const reasoningEffortRejectedModels = new Set<string>();

/** 接続先が考える量の指定（reasoning_effort）を拒んだエラーか */
export function isReasoningEffortRejectedError(err: unknown): boolean {
  const status = (err as { statusCode?: number } | undefined)?.statusCode;
  return (status === 400 || status === 422) && /reasoning[_ ]?effort/i.test(errorText(err));
}

/** テスト用: 覚えたモデルを忘れる */
export function resetReasoningEffortRejectedForTest(): void {
  reasoningEffortRejectedModels.clear();
}

/** 道具を探す歩のために足す歩数（道具ごとに「探す → 呼ぶ」で 1 歩ずつ増える。上限であって、使った分だけ進む） */
const DEFERRED_EXTRA_STEPS = 4;

export async function runAgentLoop(params: AgentRunParams): Promise<AgentRunResult> {
  try {
    if (!params.tools) return await runAgentLoopInner(params);
    // (1) MCP の道具が多すぎるときは、定義を送らず「探す・呼ぶ」の 2 つに置き換える（deferred-tools.ts）
    // (2) 道具名は、どのプロバイダも受け付ける形にしてから渡す（点入りの MCP 道具名など。tool-name-alias.ts）
    // どちらも呼び出しの記録を本当の名前に戻すので、呼び出し側は MCP の名前のまま扱える
    const deferred = await deferTools(params.tools, params.deferrableTools);
    const aliased = aliasToolNames(deferred.tools, params.builtinTools ?? []);
    const result = await runAgentLoopInner({
      ...params,
      tools: aliased.tools,
      ...(deferred.promptSection
        ? {
            systemPrompt: `${params.systemPrompt}\n\n${deferred.promptSection}`,
            // 探す歩が増えるぶん、歩数に余裕を足す
            maxSteps: (params.maxSteps ?? 10) + DEFERRED_EXTRA_STEPS,
          }
        : {}),
    });
    if (aliased.realNames.size === 0 && deferred.deferredCount === 0) return result;
    return { ...result, toolCalls: deferred.restoreRecords(restoreToolNames(result.toolCalls, aliased.realNames)) };
  } catch (err) {
    // 認証エラー（401）だけ provider 別の導線メッセージ + code へ変換。それ以外はそのまま投げ直す。
    // CodedError の code は各ルートの catch（errorBody）が JSON レスポンスへ通す。
    const friendly = describeAuthError(err, params.modelConfig?.provider);
    if (friendly) throw new CodedError(friendly.message, friendly.code);
    // chatgpt-plan は 401 以外（利用上限・利用不可・対象外）も code 付きで案内する。
    // 動的 import: 使わない端末で読み込まない（llm.ts と同じ理由）
    if (params.modelConfig?.provider === "chatgpt-plan") {
      const { describeChatGptPlanError } = await import("./chatgpt-plan/model.js");
      const plan = describeChatGptPlanError(err);
      if (plan) throw new CodedError(plan.message, plan.code);
    }
    // 手元（このパソコン・同じネットワーク）で動くモデルの文脈の枠が足りなかったらしい失敗は、設定の見直しを案内する
    if (isNearbyApiBase(params.modelConfig?.apiBase) && isLocalCapacityError(err)) {
      const coded = new CodedError(
        "The local model ran out of room for this request. In LM Studio (or your local server), raise the context length, set the number of requests it handles at once to 1, and load the model again.",
        "LOCAL_MODEL_CAPACITY",
      );
      // 元の失敗を cause に残す。振り分け（/route-topics）が、サーバーの返した
      // 「送った量・枠の大きさ」を読んで一覧を縮めるのに使う（応答の JSON には出ない）
      (coded as { cause?: unknown }).cause = err;
      throw coded;
    }
    // 手元で動くモデルが応答しない・読み込めない（入れ替えの競合・未読み込み・サーバー停止）
    if (isNearbyApiBase(params.modelConfig?.apiBase) && isLocalUnavailableError(err)) {
      throw new CodedError(
        "The local model did not respond. Check that the model is loaded in LM Studio (or your local server) and that no other app has loaded a different model, then try again.",
        "LOCAL_MODEL_UNAVAILABLE",
      );
    }
    throw err;
  }
}

async function runAgentLoopInner(params: AgentRunParams): Promise<AgentRunResult> {
  // ノート本文や Wiki context を文字数で切り詰めた際に生じる lone surrogate（壊れたサロゲートペア）を
  // ここで無害化する。これを残したまま JSON.stringify すると Anthropic API（Python 側）が
  // 「no low surrogate in string」で 400 を返すため、API 境界の手前で一括サニタイズする。
  // ネイティブループ・text-tools フォールバックの両経路がこの params を起点にするので、ここ 1 箇所で両方カバーできる。
  const safeParams: AgentRunParams = {
    ...params,
    systemPrompt: toWellFormed(params.systemPrompt),
    messages: sanitizeMessages(params.messages),
  };
  const { model, modelId, systemPrompt, messages, tools, builtinTools, maxSteps = 10, feature, modelConfig, temperature, abortSignal, maxOutputTokens, reasoningEffort } = safeParams;

  const hasTools = !!tools && Object.keys(tools).length > 0;
  const hasBuiltinTools = !!builtinTools && builtinTools.length > 0;
  const isOpenAiCompatible = modelConfig?.provider === "openai-compatible";

  // copilot-subscription のツール付き呼び出しは、generateText を経由せず Copilot SDK に
  // ツール（handler 付き）を渡してエージェントとして実行する第 3 の経路へ。
  // AI SDK の LanguageModel 経路では execute が剥がされて実行できないため
  // （詳細は copilot-subscription.ts の runCopilotWithTools）。内蔵ツール（web_search）
  // だけの呼び出しも同じ経路 — LanguageModel 経路は availableTools: [] で内蔵ツールを閉じている。
  if ((hasTools || hasBuiltinTools) && modelConfig?.provider === "copilot-subscription") {
    return runCopilotAgentLoop(safeParams);
  }
  // 他のサブスク型の既定: SDK が tools を通さない前提で text-tool-call へ。
  // chatgpt-plan は公開 Responses API を LanguageModel 経路で呼ぶので、関数ツールを
  // ネイティブに実行できる（下の generateText 経路へ進む）。
  if (hasTools && isSubscriptionProvider(modelConfig?.provider) && !runsToolsThroughLanguageModel(modelConfig?.provider)) {
    return runTextToolsLoop(safeParams);
  }

  // openai-compatible は endpoint によってネイティブ tool calling の可否が分かれる。
  // 学習済みなら記憶した経路へ直行し、未探索ならネイティブで試して結果を記憶する。
  const toolsCacheKey = nativeToolsCacheKey({
    provider: modelConfig?.provider,
    apiBase: modelConfig?.apiBase,
    modelId,
  });
  const nativeToolsVerdict = isOpenAiCompatible && hasTools
    ? getNativeToolsVerdict(toolsCacheKey)
    : "supported";
  if (nativeToolsVerdict === "unsupported") {
    return runTextToolsLoop(safeParams);
  }
  // 未探索の openai-compatible だけが「失敗したらフォールバックする」対象。
  const probingNativeTools = isOpenAiCompatible && hasTools && nativeToolsVerdict === "unknown";

  // サブスク型プロバイダは temperature 等のサンプリングパラメータ非対応（CLI が制御）。
  // 渡すと unsupported 警告が出るだけなので、これらのプロバイダでは送らない。
  // 温度の指定そのものを受け付けないモデル（Claude Opus 5 など。「temperature is deprecated」で 400）も
  // あるので、一度拒まれたモデルは覚えて以後送らない
  const supportsTemperature = !isSubscriptionProvider(modelConfig?.provider) && !temperatureRejectedModels.has(modelId);

  const effortKey = `${modelConfig?.apiBase ?? ""}|${modelId}`;
  const sendsEffort = reasoningEffort !== undefined && !reasoningEffortRejectedModels.has(effortKey);

  const startedAt = Date.now();
  let result: Awaited<ReturnType<typeof generateText>>;
  const generate = (withTemperature: boolean, withEffort: boolean) =>
    generateText({
      model,
      experimental_download: refuseDownload,
      system: systemPrompt,
      messages,
      ...(temperature !== undefined && withTemperature ? { temperature } : {}),
      ...(withEffort && reasoningEffort !== undefined ? { providerOptions: { openaiCompatible: { reasoningEffort } } } : {}),
      // Anthropic は API 仕様上 max_tokens が必須で、未指定だと AI SDK の小さな既定値に
      // 頭打ちされる。現行 Claude は thinking が同じ max_tokens を消費するため、既定値の
      // ままだと atomize / ingest のような長い JSON 出力が本文の途中で切れて壊れ JSON に
      // なる（「洞察 0 件」に見える silent failure の原因）。現行 Claude の出力上限は
      // 64K〜128K なので 32K は全モデル安全圏。openai-compatible はプロバイダ既定
      // （通常はモデル上限）が使われるので指定しない。
      ...(maxOutputTokens !== undefined
        ? { maxOutputTokens }
        : modelConfig?.provider === "anthropic"
          ? { maxOutputTokens: ANTHROPIC_MAX_OUTPUT_TOKENS }
          : {}),
      // tools が空の場合は undefined にする
      ...(hasTools ? { tools: tools as any } : {}),
      stopWhen: stepCountIs(maxSteps),
      ...(abortSignal ? { abortSignal } : {}),
    });
  try {
    let withTemperature = supportsTemperature;
    let withEffort = sendsEffort;
    for (;;) {
      try {
        result = await generate(withTemperature, withEffort);
        break;
      } catch (err) {
        // 指定を拒まれたら、覚えたうえでその指定だけを外してやり直す（それぞれ 1 回まで）
        if (withEffort && isReasoningEffortRejectedError(err)) {
          reasoningEffortRejectedModels.add(effortKey);
          withEffort = false;
          console.warn(`[agent-loop] ${modelId}: reasoning_effort を受け付けない接続先なので、指定なしでやり直した`);
        } else if (temperature !== undefined && withTemperature && isTemperatureRejectedError(err)) {
          temperatureRejectedModels.add(modelId);
          withTemperature = false;
          console.warn(`[agent-loop] ${modelId}: temperature を受け付けないモデルなので、温度なしでやり直した`);
        } else {
          throw err;
        }
      }
    }
  } catch (err) {
    // tools を受け付けない endpoint だと分かったら、記憶したうえで text-tool-call 経路へ回す。
    // それ以外のエラー（認証・レート制限・サーバー障害・中断）はそのまま呼び出し元へ。
    if (probingNativeTools && isToolsUnsupportedError(err)) {
      setNativeToolsVerdict(toolsCacheKey, "unsupported");
      console.warn(
        `[agent-loop] ${modelId}: endpoint がネイティブ tool calling を受け付けなかったため text-tool-call 経路へ切り替えた`,
      );
      return runTextToolsLoop(safeParams);
    }
    throw err;
  }
  if (probingNativeTools) {
    // ネイティブで通った endpoint は以降フォールバックの検討をしない。
    setNativeToolsVerdict(toolsCacheKey, "supported");
  }
  const durationMs = Date.now() - startedAt;

  // ツール呼び出しの記録を収集。ツール結果（output）も toolCallId で突き合わせて焼き込む
  // （web 検索 MCP の出典抽出 web-sources.ts が output を読む）。
  const toolCalls: ToolCallRecord[] = [];
  for (const step of result.steps) {
    const outputById = new Map<string, unknown>();
    for (const tr of step.toolResults ?? []) {
      const r = tr as { toolCallId?: string; output?: unknown };
      if (r.toolCallId !== undefined) outputById.set(r.toolCallId, r.output);
    }
    for (const tc of step.toolCalls ?? []) {
      const raw = outputById.get((tc as { toolCallId?: string }).toolCallId ?? "");
      const output =
        raw && typeof raw === "object" ? (raw as Record<string, unknown>)
        : raw != null ? { result: raw }
        : {};
      toolCalls.push({
        tool_name: tc.toolName,
        input: tc.input as Record<string, unknown>,
        output,
        duration_ms: 0,
      });
    }
  }

  // usage は最後のステップだけ。道具を使うと何ステップも呼ぶので、全ステップの合計（totalUsage）を記録する
  const tokens = extractTokenFields(result.totalUsage ?? result.usage);

  // 道具を呼んだまま歩数の上限に達すると、最後のステップが道具の呼び出しで終わり回答が空になる。
  // そのときだけ、道具を使わずに答えるだけの 1 回を足す。会話に道具の呼び出しと結果が残るので
  // tools は渡したまま toolChoice: "none" にする（tools 無しで tool_use を送ると拒むプロバイダがある）
  let message = result.text;
  if (!message.trim() && toolCalls.length > 0 && !abortSignal?.aborted) {
    const final = await generateText({
      model,
      experimental_download: refuseDownload,
      system: systemPrompt,
      messages: [...messages, ...result.response.messages, { role: "user", content: FINAL_ANSWER_NUDGE }],
      ...(maxOutputTokens !== undefined
        ? { maxOutputTokens }
        : modelConfig?.provider === "anthropic"
          ? { maxOutputTokens: ANTHROPIC_MAX_OUTPUT_TOKENS }
          : {}),
      ...(hasTools ? { tools: tools as any, toolChoice: "none" as const } : {}),
      stopWhen: stepCountIs(1),
      ...(abortSignal ? { abortSignal } : {}),
    });
    message = final.text;
    const extra = extractTokenFields(final.totalUsage ?? final.usage);
    tokens.inputTokens += extra.inputTokens;
    tokens.outputTokens += extra.outputTokens;
    tokens.totalTokens += extra.totalTokens;
    if (extra.cacheReadTokens !== undefined) tokens.cacheReadTokens = (tokens.cacheReadTokens ?? 0) + extra.cacheReadTokens;
    if (extra.cacheWriteTokens !== undefined) tokens.cacheWriteTokens = (tokens.cacheWriteTokens ?? 0) + extra.cacheWriteTokens;
    if (extra.reasoningTokens !== undefined) tokens.reasoningTokens = (tokens.reasoningTokens ?? 0) + extra.reasoningTokens;
  }

  // 使用量記録（feature 指定時のみ）
  if (feature) {
    recordUsage({
      ts: new Date().toISOString(),
      feature,
      provider: modelConfig?.provider ?? "unknown",
      modelId,
      modelConfigId: modelConfig?.id,
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      cacheReadTokens: tokens.cacheReadTokens,
      cacheWriteTokens: tokens.cacheWriteTokens,
      reasoningTokens: tokens.reasoningTokens,
      totalTokens: tokens.totalTokens,
      durationMs,
      rateSnapshot: modelConfig?.rate,
    });
  }

  return {
    message,
    toolCalls,
    finishReason: result.finishReason,
    tokenUsage: {
      input_tokens: tokens.inputTokens,
      output_tokens: tokens.outputTokens,
      total_tokens: tokens.totalTokens,
      cache_read_tokens: tokens.cacheReadTokens,
      cache_write_tokens: tokens.cacheWriteTokens,
      reasoning_tokens: tokens.reasoningTokens,
    },
    model: modelId,
  };
}

// ── Copilot をエージェントとして実行する経路 ──
//
// copilot-subscription でツールが渡されたときだけ通る。generateText を経由せず、
// Copilot SDK にツール（handler 付き）を渡してエージェントループを CLI 側に回させる。
// 戻り値は他の経路と同じ AgentRunResult に揃える（呼び出し側は経路を意識しない）。

/** AI SDK の ModelMessage（content が string のこともある）を LanguageModelV3Prompt の形へ */
function toV3Prompt(system: string, messages: ModelMessage[]): LanguageModelV3Prompt {
  const out: LanguageModelV3Prompt = [];
  if (system.trim()) out.push({ role: "system", content: system });
  for (const m of messages) {
    if (m.role === "system") {
      out.push({ role: "system", content: typeof m.content === "string" ? m.content : "" });
      continue;
    }
    if (typeof m.content === "string") {
      if (m.role === "user") out.push({ role: "user", content: [{ type: "text", text: m.content }] });
      else if (m.role === "assistant") out.push({ role: "assistant", content: [{ type: "text", text: m.content }] });
      continue;
    }
    // パート配列はそのまま流す（flattenPromptForCopilot が画像を blob 添付に回し、
    // それ以外のテキスト以外を落として warning にする）。ModelMessage の image パートは
    // V3 では file パートなので、ここで形を揃える（generateText 経由なら SDK が行う変換）
    const content = (m.content as Array<{ type: string; [k: string]: unknown }>).map((part) =>
      part.type === "image"
        ? { type: "file", data: part.image, mediaType: (part.mediaType as string | undefined) ?? "image/jpeg" }
        : part,
    );
    out.push({ role: m.role, content } as unknown as LanguageModelV3Prompt[number]);
  }
  return out;
}

async function runCopilotAgentLoop(params: AgentRunParams): Promise<AgentRunResult> {
  const { modelId, systemPrompt, messages, tools, builtinTools, feature, modelConfig, abortSignal } = params;
  const copilot = await host.subscriptions.loadCopilot();

  const cliPath = copilot.resolveBinaryPath(modelConfig?.apiBase);
  if (!cliPath) {
    throw new Error(
      "GitHub Copilot CLI not found. Install it (e.g. `npm install -g @github/copilot`), sign in with `copilot`, or set the CLI path in Settings → AI.",
    );
  }

  const startedAt = Date.now();
  const result = await copilot.runWithTools({
    settings: { cliPath, modelId: modelConfig?.modelId ?? modelId },
    // system は runCopilotWithTools 側で結合する。ここでは prompt に system を含めない。
    systemPrompt,
    prompt: toV3Prompt("", messages),
    tools: (tools ?? {}) as Record<string, { description?: string; inputSchema: unknown; execute?: (input: unknown, options: unknown) => unknown }>,
    ...(builtinTools && builtinTools.length > 0 ? { builtinTools } : {}),
    ...(abortSignal ? { abortSignal } : {}),
  });
  const durationMs = Date.now() - startedAt;

  // runCopilotWithTools は provider レベルの LanguageModelV3Usage（inputTokens が
  // { total, cacheRead, ... } のネスト）を返す。extractTokenFields は generateText の
  // フラットな LanguageModelUsage を期待するので、ここで同じ形に写してから渡す。
  const v3 = result.usage;
  const tokens = extractTokenFields({
    inputTokens: v3.inputTokens?.total,
    outputTokens: v3.outputTokens?.total,
    inputTokenDetails: {
      cacheReadTokens: v3.inputTokens?.cacheRead,
      cacheWriteTokens: v3.inputTokens?.cacheWrite,
    },
    outputTokenDetails: { reasoningTokens: v3.outputTokens?.reasoning },
  });
  if (feature) {
    recordUsage({
      ts: new Date().toISOString(),
      feature,
      provider: modelConfig?.provider ?? "copilot-subscription",
      modelId,
      modelConfigId: modelConfig?.id,
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      cacheReadTokens: tokens.cacheReadTokens,
      cacheWriteTokens: tokens.cacheWriteTokens,
      reasoningTokens: tokens.reasoningTokens,
      totalTokens: tokens.totalTokens,
      durationMs,
      rateSnapshot: modelConfig?.rate,
    });
  }

  return {
    message: result.text,
    toolCalls: result.toolCalls,
    tokenUsage: {
      input_tokens: tokens.inputTokens,
      output_tokens: tokens.outputTokens,
      total_tokens: tokens.totalTokens,
      cache_read_tokens: tokens.cacheReadTokens,
      cache_write_tokens: tokens.cacheWriteTokens,
      reasoning_tokens: tokens.reasoningTokens,
    },
    model: modelId,
  };
}
