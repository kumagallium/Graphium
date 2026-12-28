// Graphium ビルトインバックエンド API クライアント
// /api/* エンドポイントを呼び出して AI 機能を提供する

import { apiBase, isTauri } from "../../lib/platform";
import { toAsciiJson } from "../../lib/ascii-json";
import type { GroundingScope } from "../../lib/grounding-scope";
import type { ChatAppPanel } from "../../lib/document-types";
import { aiErrorFromResponse } from "../../lib/ai-error";
import { clipText } from "../../lib/normalize-text";
import { getEnabledMcpServers, getDefaultLLMModel, getSelectedModel, getMeetingAiModelName, getChatSynthesisLLMModel, getAgenticSearchLLMModel, getAgenticSearchModelName, setMcpServerSkipApproval, getDisabledTools } from "../settings/store";
import { buildChatMcpHeaderValue } from "../settings/mcp-servers-header";
import { requestToolApproval, type ToolApprovalAnswer, type ToolApprovalRequest } from "./tool-approval";
import { canRememberApproval } from "./approval-remember";
import { canApproveWhileOpen } from "../mcp-apps/call-approval";
import {
  acceptToolFingerprint,
  knownToolFingerprints,
  recordToolFingerprints,
  type FingerprintMap,
  type ToolChange,
} from "./tool-fingerprints";
import type { ApprovalReason } from "../../lib/mcp-tool-guard";
import { getActiveProvider } from "../../lib/storage/registry";
import { migrateToLatest } from "../../lib/document-migration";
import { loadKnowledgeSchemaPrompt } from "../skill/skill-service";

/**
 * 直接登録した MCP サーバー（stdio / remote）を X-MCP-Servers ヘッダーの値にする。無ければ null。
 * AI チャット専用（世界照合は厳選の検索サーバーだけを別に送る: settings/mcp-servers-header.ts）。
 */
function mcpServersHeaderValue(): string | null {
  // レジストリから選んだサーバーも具体 URL を持つ remote としてここに含まれる。
  // id を含めるのはバックエンドの接続プールのキーに使うため（編集時に差し替え）。
  return buildChatMcpHeaderValue(getEnabledMcpServers());
}

/**
 * Registry URL・LLM API キーが設定されている場合はヘッダーに含める。
 * mode="chat" のとき、AI チャット用のモデル（設定 → AI → チャットで選んだモデル、未設定なら default）の
 * 認証情報を送る。インフラ系（fetchModels / fetchProfiles）は default のみで十分。
 */
// 注意: ここで送るカスタムヘッダーを追加・変更したら、server/app.ts の cors
// allowHeaders にも必ず追加すること。漏れると Tauri 版（tauri:// → 127.0.0.1 の
// cross-origin）で preflight が失敗し、そのヘッダーが付く全リクエストが落ちる
// （server/app.test.ts の回帰テストが検知する）。
function apiHeaders(
  mode: "default" | "chat" | "agentic" = "default",
  extra?: Record<string, string>,
): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json", ...extra };

  const mcpHeader = mcpServersHeaderValue();
  if (mcpHeader) h["X-MCP-Servers"] = mcpHeader;

  // Web モード（非 Tauri）: クライアント保持の API キーをヘッダーで送信
  if (!isTauri()) {
    const model =
      mode === "agentic" ? getAgenticSearchLLMModel()
      : mode === "chat" ? getChatSynthesisLLMModel()
      : getDefaultLLMModel();
    if (model) {
      h["X-LLM-API-Key"] = toAsciiJson({
        provider: model.provider,
        modelId: model.modelId,
        apiKey: model.apiKey,
        apiBase: model.apiBase,
        name: model.name,
        rate: model.rate,
        // 利用者が決めた「画像を読める」（チャットの画像をそのまま見せるかの判定に使う）
        vision: model.vision,
      });
    }
  }
  return h;
}

import type { ModelContentPart } from "../chat-images/model-content";
import { toServerReport, type McpServerReport } from "../../lib/mcp-server-report";
import { bool, str } from "../../lib/shape";
import { recordMcpConnectionResults } from "./mcp-connection-failures";
import { nullableStr, storedRecords } from "../../lib/stored-shape";
export type AgentChatMessage = {
  role: "user" | "assistant";
  /** 画像を添えたメッセージはパート配列（text + image）。それ以外は文字列 */
  content: string | ModelContentPart[];
};

/**
 * 送る会話の role を user か assistant にそろえる。
 *
 * 保存された会話（ノートの中・ノートなしのチャット・素材や共有ノートの履歴）は、他人が書いた値を含みうる。
 * "system" などを名乗る発言を、その役割のまま AI に渡さない（読み込み時の直しと、サーバーの検査との三重の守り）。
 */
export function withChatRoles(messages: readonly AgentChatMessage[]): AgentChatMessage[] {
  // 型の上では user か assistant だけだが、保存された会話から来た値は型どおりとは限らない
  return messages.map((m) => ({ ...m, role: (m.role as unknown) === "user" ? "user" : "assistant" }));
}

export type AgentRunRequest = {
  message: string;
  /** 会話履歴（最新の user メッセージを含む完全な配列）。指定時は messages が優先される。 */
  messages?: AgentChatMessage[];
  session_id?: string;
  custom_instructions?: string;
  server_names?: string[];
  disabled_tools?: string[];
  /** true なら MCP の道具を渡さない（声で書くの、呼びかけなしでチャットへ渡した発話） */
  no_mcp?: boolean;
  /** Wiki Retriever が検索したコンテキスト */
  wiki_context?: string;
  /** 「信頼できる」の印が付いた資料がある。サーバーが印の使い方を system prompt に足す */
  trusted_sources?: boolean;
  /** grounding スコープ。"external"（外部参照）のときサーバーが Web 検索の強制指示を注入する */
  grounding_scope?: GroundingScope;
  /** 構造化出力用のシステムプロンプトに使う言語（"en" | "ja"） */
  language?: string;
  /** 保存済み Knowledge Schema。通常 Skill の custom_instructions とは別に注入する。 */
  knowledge_schema?: string;
  options?: {
    max_turns?: number;
    model?: string;
  };
};

export type ToolCallRecord = {
  tool_name: string;
  server: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  duration_ms: number;
};

export type TokenUsage = {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
};

/** 検索 MCP（Tavily 等）のツール結果から抽出した web 出典。 */
export type WebSource = { title?: string; url: string };

/** 応答に載る MCP Apps のパネル 1 件（サーバー側の形。画面では ChatAppPanel に直す） */
export type AgentAppPanel = {
  server: string;
  tool: string;
  resource_uri: string;
  input: Record<string, unknown>;
  result?: unknown;
  result_omitted?: true;
};

/** 応答の app_panels を、チャットに保存する camelCase の形に直す */
export function toChatAppPanels(panels: AgentAppPanel[] | undefined): ChatAppPanel[] {
  return (panels ?? []).map((p) => ({
    server: p.server,
    tool: p.tool,
    resourceUri: p.resource_uri,
    input: p.input ?? {},
    ...(p.result !== undefined ? { result: p.result } : {}),
    ...(p.result_omitted ? { resultOmitted: true } : {}),
  }));
}

export type AgentRunResponse = {
  session_id: string;
  message: string;
  tool_calls: ToolCallRecord[];
  /** 検索 MCP 由来の web 出典（内蔵 WebSearch 経路では空）。 */
  web_sources?: WebSource[];
  /** MCP Apps のパネル（道具が ui:// の HTML を持つとき）。result は MCP の CallToolResult */
  app_panels?: AgentAppPanel[];
  provenance_id: string | null;
  token_usage: TokenUsage;
  model: string | null;
  /**
   * 接続できなかった MCP サーバー。空でなくてもチャット自体は成功している
   * （動くサーバーのツールだけで走る）。回答の本文には書かず、runAgent が端末に覚えて
   * 設定画面の一覧に出す（mcp-connection-failures.ts）。
   */
  mcp_errors?: { name: string; target: string; message: string }[];
  /** 接続を試した MCP サーバーの名前（つながった分の記録を消すのに使う。古いサーバー側は返さない） */
  mcp_tried?: string[];
  /** 今の道具の指紋（サーバー名 → 道具名 → 指紋）。runAgent が端末の記録と比べる */
  tool_fingerprints?: FingerprintMap;
  /** 前回から中身が変わった・増えた道具（runAgent が記録と比べて付ける。同じ変化は 1 回だけ） */
  tool_changes?: ToolChange[];
};

export type ModelInfo = {
  name: string;
  provider: string;
  model_id: string;
  api_base: string;
  supports_function_calling: boolean;
  id: string;
  /** 画像を読めるか（利用者が決めた値）。未設定なら名前から推し量る */
  vision?: boolean;
  /** トークン単価（1M tokens あたり）。AI 使用量ダッシュボードのコスト計算用 */
  rate?: {
    input: number;
    output: number;
    cache_read?: number;
    cache_write?: number;
    /** 単価の通貨。未指定なら "usd" 扱い */
    currency?: "usd" | "jpy";
  };
};

export type ModelsResponse = {
  models: ModelInfo[];
  default: string;
};

/**
 * 登録済みモデル一覧を取得する
 */
export async function fetchModels(): Promise<ModelsResponse> {
  const res = await fetch(`${apiBase()}/models`, { headers: apiHeaders() });
  if (!res.ok) {
    throw new Error(`Failed to fetch models: ${res.status}`);
  }
  const body = (await res.json()) as Partial<ModelsResponse> | null;
  return {
    ...body,
    models: storedRecords<ModelInfo>(body?.models, {
      fixes: { name: str, provider: str, model_id: str, api_base: nullableStr, id: str, vision: bool },
      defaults: { name: () => "", provider: () => "", model_id: () => "", id: () => "" },
    }),
    default: typeof body?.default === "string" ? body.default : "",
  };
}


/**
 * AI にセッションタイトル（15文字以内の要約）を生成させる
 */
export async function generateTitle(
  firstMessage: string,
): Promise<string> {
  const res = await fetch(`${apiBase()}/agent/sessions/title`, {
    method: "POST",
    // 題付けは軽い処理。チャットのモデルを選んでいても、デフォルトモデルで付ける
    headers: apiHeaders(),
    body: JSON.stringify({
      first_message: firstMessage,
      ...(getSelectedModel() ? { model: getSelectedModel() } : {}),
    }),
  });

  if (!res.ok) {
    // フォールバック: 先頭25文字
    return clipText(firstMessage, 25) + (firstMessage.length > 25 ? "…" : "");
  }

  const data = await res.json();
  return cleanGeneratedTitle(data.title as string);
}

/** AI が返した題から Markdown 修飾子・余分な記号・末尾ゴミを除去する */
export function cleanGeneratedTitle(raw: string): string {
  // 前置き・説明が続いて複数行で返るモデルがあるので、最初の空でない行だけを題にする
  const firstLine = raw.split(/\r?\n/).find((line) => line.trim()) ?? "";
  const unquoted = firstLine
    .replace(/\*+/g, "")
    .replace(/^#+\s*/, "")
    .replace(/^['"""「」『』]+|(?<!['"""「」『』])['"""「」『』]+$/g, "");
  return cutAtPipe(unquoted)
    .replace(/(?<!\.)\.{2,}$/, "")
    .trim();
}

/** /\s*[|｜].*$/ を除くのと同じ結果（正規表現は長い空白や「|」の並びで 2 乗になる） */
function cutAtPipe(s: string): string {
  // 「.」は改行をまたがないので、切れるのは最後の行にある最初の「|」
  const lineStart = Math.max(...["\n", "\r", "\u2028", "\u2029"].map((c) => s.lastIndexOf(c))) + 1;
  const at = s.slice(lineStart).search(/[|｜]/);
  return at < 0 ? s : s.slice(0, lineStart + at).trimEnd();
}

/** ノートのタイトル生成に渡す本文の上限（文字数）。題は冒頭で決まるので全文は送らない */
export const NOTE_TITLE_MAX_INPUT = 6000;

/**
 * ノート本文から AI にタイトルを付けさせる（⋯ メニューの「AI でタイトルを付ける」）。
 * generateTitle と違い、失敗は先頭の文字列に化けさせず投げる（localizeAiError で表示する）。
 */
export async function generateNoteTitle(
  bodyText: string,
  signal?: AbortSignal,
  /** voice: 録音のまとめを読ませるとき。「声の記録に使う AI モデル」で付ける（デスクトップ版だけ） */
  use: "base" | "voice" = "base",
): Promise<string> {
  const model = use === "voice" ? getMeetingAiModelName() : getSelectedModel();
  const res = await fetch(`${apiBase()}/agent/notes/title`, {
    method: "POST",
    headers: apiHeaders(),
    body: JSON.stringify({
      text: bodyText.slice(0, NOTE_TITLE_MAX_INPUT),
      ...(model ? { model } : {}),
    }),
    signal,
  });
  if (!res.ok) {
    throw await aiErrorFromResponse(res, `Note title API error ${res.status}`);
  }
  const data = await res.json();
  const title = cleanGeneratedTitle(String(data.title ?? ""));
  if (!title) throw new Error("Empty title");
  return title;
}

/**
 * AI エージェントにメッセージを送信し、回答を取得する
 */
export async function runAgent(
  req: AgentRunRequest,
  signal?: AbortSignal,
  options?: AgentRunOptions,
): Promise<AgentRunResponse> {
  // Assistant の全経路で同じ保存済み Schema を使う。欠落・読み込み失敗時は
  // 既定本文へ置換せず、呼び出し元の既存エラー表示へ伝播する。
  const knowledgeSchema = req.knowledge_schema ?? await loadKnowledgeSchemaPrompt(async (id) => {
    const provider = getActiveProvider();
    if (!provider.loadSkillFile) throw new Error("Skill 非対応のストレージプロバイダーです");
    return migrateToLatest(await provider.loadSkillFile(id), id);
  });
  const clientTools = options?.clientTools;
  // 「じっくり調べてから答える」（道具をブラウザで実行する）ときは、チャットのモデルを選んでいれば
  // それ、空なら精密な処理の段のモデルで答える。ふつうのチャットは呼び出し元が req.options.model に
  // 入れた名前（チャットのモデル → デフォルトモデル）のまま
  // 書き換えの道具（read_for_edit / propose_edit）だけのときは「じっくり調べる」ではない（モデルも経路も変えない）
  const agentic = !!clientTools && clientTools.names.includes("search_my_knowledge");
  const agenticModel = agentic ? getAgenticSearchModelName() : "";
  const runReq: AgentRunRequest = agentic && agenticModel
    ? { ...req, options: { ...req.options, model: agenticModel } }
    : req;
  const res = await fetch(`${apiBase()}/agent/run`, {
    method: "POST",
    headers: apiHeaders(agentic ? "agentic" : "chat"),
    body: JSON.stringify({
      ...runReq,
      ...(runReq.messages ? { messages: withChatRoles(runReq.messages) } : {}),
      knowledge_schema: knowledgeSchema,
      ...(clientTools && clientTools.names.length > 0 ? { client_tools: clientTools.names } : {}),
      // 書き換えるかもしれない・URL へ送るかもしれない MCP の道具は、実行前にここで確かめる（approval_request に答える）
      tool_approval: true,
      // 前回確かめた道具の指紋。中身が変わった道具は、次の 1 回を確かめる
      tool_fingerprints: knownToolFingerprints(),
    }),
    signal,
  });

  if (!res.ok) {
    // { error, code } を code 付き Error に変換（localizeAiError が i18n 表示する）
    throw await aiErrorFromResponse(res, `Agent API error ${res.status}`);
  }

  // 道具をブラウザで動かすときと、MCP の道具があるときだけサーバーは NDJSON で返す
  const response: AgentRunResponse = !(res.headers.get("content-type") ?? "").includes("ndjson")
    ? await res.json()
    : await readAgentStream(res, clientTools, signal, options?.confirmTool ?? confirmToolWithDialog);
  // つながらなかったサーバーを端末に覚える（回答には書かない。設定画面の一覧に出る）
  if (response) recordMcpConnectionResults(response.mcp_tried, response.mcp_errors);
  return withToolChanges(response);
}

/** 今の道具の指紋を端末の記録と比べ、まだ知らせていない変化を tool_changes に付ける */
function withToolChanges(response: AgentRunResponse): AgentRunResponse {
  if (!response || !response.tool_fingerprints) return response;
  const changes = recordToolFingerprints(response.tool_fingerprints);
  return changes.length > 0 ? { ...response, tool_changes: changes } : response;
}

/**
 * 既定の確かめ方: アプリのダイアログで聞き、「今後確認しない」なら設定に覚える。
 * 許したら、その道具の今の指紋を確かめ済みにする（中身が変わった道具は、この 1 回で元に戻る）
 */
export async function confirmToolWithDialog(request: ToolApprovalRequest, signal?: AbortSignal): Promise<boolean> {
  return (await confirmToolWithDialogDetail(request, signal)).approved;
}

/** confirmToolWithDialog の答えを詳しく返す版（画面からの呼び出しが「開いている間は聞かない」を受け取る） */
export async function confirmToolWithDialogDetail(
  request: ToolApprovalRequest,
  signal?: AbortSignal,
): Promise<{ approved: boolean; whileOpen: boolean }> {
  const answer: ToolApprovalAnswer = await requestToolApproval(request, signal);
  if (answer.approved && answer.remember && request.server && canRememberApproval(request)) {
    setMcpServerSkipApproval(request.server, true);
  }
  if (answer.approved && request.fingerprint) acceptToolFingerprint(request.server, request.name, request.fingerprint);
  return {
    approved: answer.approved,
    whileOpen: answer.approved && !!answer.whileOpen && request.caller === "panel" && canApproveWhileOpen(request.reasons, request.panelOnly === true),
  };
}

/** ブラウザで実行する道具（サーバーの代理ツールから tool_request で呼ばれる） */
export type AgentClientTools = {
  names: string[];
  execute(name: string, input: Record<string, unknown>): Promise<string>;
};

export type AgentRunOptions = {
  clientTools?: AgentClientTools;
  /** 書き換えるかもしれない道具を実行してよいか（既定はアプリの確認ダイアログ） */
  confirmTool?: (request: ToolApprovalRequest, signal?: AbortSignal) => Promise<boolean>;
};

type AgentStreamLine =
  | { type: "run"; run_id: string }
  | { type: "tool_request"; run_id: string; call_id: string; name: string; input?: Record<string, unknown> }
  | {
      type: "approval_request";
      run_id: string;
      call_id: string;
      name: string;
      title?: string;
      server: string;
      input?: unknown;
      reasons?: ApprovalReason[];
      urls?: string[];
      fingerprint?: string;
    }
  | { type: "ping" }
  | ({ type: "result" } & AgentRunResponse)
  | { type: "error"; error: string; code?: string };

/** 道具の実行結果をサーバーへ返す（失敗しても run 側はタイムアウトで続くので握る） */
async function postToolResult(
  runId: string,
  callId: string,
  payload: { output?: string; error?: string },
  signal?: AbortSignal,
): Promise<void> {
  try {
    await fetch(`${apiBase()}/agent/run/tool-result`, {
      method: "POST",
      headers: apiHeaders("chat"),
      body: JSON.stringify({ run_id: runId, call_id: callId, ...payload }),
      signal,
    });
  } catch {
    // 中断・通信失敗はここでは無視（サーバー側の待ちはタイムアウトで解ける）
  }
}

/** 実行前の確認への返事をサーバーへ返す（失敗しても run 側はタイムアウトで「やめる」になる） */
async function postApproval(runId: string, callId: string, approved: boolean, signal?: AbortSignal): Promise<void> {
  try {
    await fetch(`${apiBase()}/agent/run/approval`, {
      method: "POST",
      headers: apiHeaders("chat"),
      body: JSON.stringify({ run_id: runId, call_id: callId, approved }),
      signal,
    });
  } catch {
    // 中断・通信失敗はここでは無視
  }
}

function isApprovalReason(x: unknown): x is ApprovalReason {
  return x === "writes" || x === "url" || x === "changed";
}

/** NDJSON の応答を読み、tool_request の実行と approval_request への返事をしながら最後の result を返す */
async function readAgentStream(
  res: Response,
  clientTools: AgentClientTools | undefined,
  signal: AbortSignal | undefined,
  confirmTool: (request: ToolApprovalRequest, signal?: AbortSignal) => Promise<boolean>,
): Promise<AgentRunResponse> {
  if (!res.body) throw new Error("Agent stream has no body");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: AgentRunResponse | null = null;

  const handleLine = (raw: string) => {
    const line = raw.trim();
    if (!line) return;
    let msg: AgentStreamLine;
    try {
      msg = JSON.parse(line) as AgentStreamLine;
    } catch {
      return;
    }
    if (msg.type === "approval_request") {
      // 返事を待つ間も読み取り（ping・ほかの頼み）は止めない
      void (async () => {
        let approved = false;
        try {
          approved = await confirmTool(
            {
              server: msg.server,
              name: msg.name,
              ...(msg.title ? { title: msg.title } : {}),
              input: msg.input,
              ...(Array.isArray(msg.reasons) ? { reasons: msg.reasons.filter(isApprovalReason) } : {}),
              ...(Array.isArray(msg.urls) ? { urls: msg.urls.filter((u): u is string => typeof u === "string") } : {}),
              ...(typeof msg.fingerprint === "string" ? { fingerprint: msg.fingerprint } : {}),
            },
            signal,
          );
        } catch {
          approved = false;
        }
        await postApproval(msg.run_id, msg.call_id, approved, signal);
      })();
    } else if (msg.type === "tool_request") {
      // 複数同時でも読み取りを止めないよう、実行は待たずに走らせる
      void (async () => {
        let payload: { output?: string; error?: string };
        try {
          if (!clientTools) throw new Error(`Unknown client tool: ${msg.name}`);
          payload = { output: await clientTools.execute(msg.name, msg.input ?? {}) };
        } catch (err) {
          payload = { error: err instanceof Error ? err.message : String(err) };
        }
        await postToolResult(msg.run_id, msg.call_id, payload, signal);
      })();
    } else if (msg.type === "result") {
      const { type: _type, ...rest } = msg;
      result = rest as AgentRunResponse;
    } else if (msg.type === "error") {
      const err = new Error(msg.error || "Agent run failed");
      if (typeof msg.code === "string") (err as Error & { code?: string }).code = msg.code;
      throw err;
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        handleLine(line);
      }
    }
    buffer += decoder.decode();
    handleLine(buffer);
  } finally {
    reader.cancel().catch(() => {});
  }
  if (!result) throw new Error("Agent stream ended without a result");
  return result;
}

/** MCP Apps のパネルの HTML とその許可（サーバーが ui:// リソースから取り出したもの） */
export type McpAppResource = {
  html: string;
  /** そのサーバーの道具の注釈（パネルからの呼び出しの承認の判定に使う） */
  tools?: Array<{
    name: string;
    title?: string;
    readOnly?: boolean;
    visibility?: ("model" | "app")[];
    /** inputSchema が URL を受け取る道具 */
    takesUrl?: boolean;
    /** 道具の中身の指紋（前回から変わったかの比べに使う） */
    fingerprint?: string;
  }>;
  csp?: { connectDomains?: string[]; resourceDomains?: string[] };
  permissions?: Record<string, unknown>;
  /** csp.frameDomains の宣言がある（中身は渡さない。未対応の注記に使う） */
  frame_domains_declared?: boolean;
  prefers_border?: boolean;
};

/** MCP Apps の API の失敗。status が無いときは通信できなかった（sidecar に届かない） */
export class McpAppApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** サーバーが返した理由（短く切ったもの。画面にはテキストとしてだけ出す） */
    readonly detail?: string,
  ) {
    super(message);
    this.name = "McpAppApiError";
  }
}

/** MCP Apps の API が返した理由の文の上限 */
const MCP_APP_ERROR_DETAIL_MAX_CHARS = 500;


async function postMcpApp<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/mcp-apps/${path}`, {
      method: "POST",
      headers: apiHeaders("chat"),
      // チャットで無効にしたサーバーは、パネルの経路でも使わない
      body: JSON.stringify({ ...(body as Record<string, unknown>), disabled_tools: getDisabledTools() }),
    });
  } catch (err) {
    throw new McpAppApiError(err instanceof Error ? err.message : String(err));
  }
  if (!res.ok) {
    let detail: string | undefined;
    try {
      const body = (await res.json()) as { error?: unknown };
      if (typeof body?.error === "string" && body.error) detail = body.error.slice(0, MCP_APP_ERROR_DETAIL_MAX_CHARS);
    } catch {
      // 本文が JSON でなければ理由なし
    }
    throw new McpAppApiError(`MCP Apps API error ${res.status}`, res.status, detail);
  }
  return res.json() as Promise<T>;
}

/** パネルの HTML を取る（POST /mcp-apps/resource）。tool はそのリソースを宣言した道具（サーバーが照合する） */
export function fetchMcpAppResource(server: string, uri: string, tool: string): Promise<McpAppResource> {
  return postMcpApp<McpAppResource>("resource", { server, uri, tool });
}

/** パネルからの道具の呼び出しを、そのパネルの MCP サーバーへ中継する（POST /mcp-apps/call-tool）。結果は CallToolResult */
export function callMcpAppTool(
  server: string,
  name: string,
  args: Record<string, unknown> | undefined,
): Promise<Record<string, unknown>> {
  return postMcpApp<Record<string, unknown>>("call-tool", { server, name, arguments: args ?? {} });
}

/**
 * ノートの道具のブロックの「描く」: 道具を呼び、相手が接続のときに名乗った名前と版も受け取る。
 * 名乗りはサーバーで検査して短く切ったもの。名乗らない相手なら null
 */
export async function callMcpAppToolWithServer(
  server: string,
  name: string,
  args: Record<string, unknown> | undefined,
): Promise<{ result: Record<string, unknown>; serverReport: McpServerReport | null }> {
  const res = await postMcpApp<{ result?: unknown; serverReport?: unknown }>("call-tool", {
    server,
    name,
    arguments: args ?? {},
    with_server_report: true,
  });
  const result = res.result && typeof res.result === "object" && !Array.isArray(res.result) ? (res.result as Record<string, unknown>) : {};
  return { result, serverReport: toServerReport(res.serverReport) };
}

/** パネルからのリソースの読み出しを、そのパネルの MCP サーバーへ中継する（POST /mcp-apps/read-resource）。結果は ReadResourceResult */
export function readMcpAppResource(server: string, uri: string): Promise<Record<string, unknown>> {
  return postMcpApp<Record<string, unknown>>("read-resource", { server, uri });
}

/** パネルからのリソース一覧の要求を、そのパネルの MCP サーバーへ中継する（POST /mcp-apps/list-resources）。結果は ListResourcesResult */
export function listMcpAppResources(server: string, cursor?: string): Promise<Record<string, unknown>> {
  return postMcpApp<Record<string, unknown>>("list-resources", { server, ...(cursor ? { cursor } : {}) });
}

/** 画面（パネル）付きで、利用者が直接呼べる道具 1 件（POST /mcp-apps/tools の戻り） */
export type McpAppToolDef = {
  name: string;
  title?: string;
  description?: string;
  /** 道具の入力の JSON Schema（そのサーバーが宣言したもの。信頼せず、欄を作るときに形を確かめる） */
  inputSchema: unknown;
  readOnly: boolean;
  /** その道具が宣言した ui:// のリソース */
  resourceUri: string;
};

/** そのサーバーの、画面付きで利用者が呼べる道具の一覧を取る（POST /mcp-apps/tools） */
export async function fetchMcpAppTools(server: string): Promise<McpAppToolDef[]> {
  const res = await postMcpApp<{ tools?: McpAppToolDef[] }>("tools", { server });
  return Array.isArray(res.tools) ? res.tools : [];
}

/** 「一言で頼む」の戻り: AI が埋めた引数（サーバーが inputSchema で確かめたもの）と、必須で欠けた項目 */
export type McpAppFillResult = { args: Record<string, unknown>; missing: string[]; model: string };

/**
 * 選んだ道具 1 つの引数を、一言から AI に埋めさせる（POST /mcp-apps/fill-args）。道具は呼ばない。
 * 送り先は軽い処理の段のモデル（設定 → AI のデフォルトモデル）。Web 版はそのモデルの認証情報をヘッダーで送る。
 * 失敗は code 付きの Error（FILL_MISMATCH・FILL_UNREADABLE・NO_MODEL_REGISTERED など）
 */
export async function fillMcpAppArgs(server: string, tool: string, request: string): Promise<McpAppFillResult> {
  const model = getSelectedModel();
  const res = await fetch(`${apiBase()}/mcp-apps/fill-args`, {
    method: "POST",
    headers: apiHeaders("default"),
    body: JSON.stringify({ server, tool, request, ...(model ? { model } : {}), disabled_tools: getDisabledTools() }),
  });
  if (!res.ok) throw await aiErrorFromResponse(res, `MCP Apps fill API error ${res.status}`);
  const json = (await res.json()) as Partial<McpAppFillResult>;
  return {
    args: json.args && typeof json.args === "object" && !Array.isArray(json.args) ? json.args : {},
    missing: Array.isArray(json.missing) ? json.missing.filter((x): x is string => typeof x === "string") : [],
    model: typeof json.model === "string" ? json.model : "",
  };
}
