// MCP クライアント管理
// 2 つの接続方式に対応する:
//   - remote : 起動済みサーバーへ HTTP/SSE で接続（Crucible Registry 由来もこれ）
//   - stdio  : ローカルでコマンドを子プロセスとして spawn（Claude Desktop と同じ方式）
//
// stdio / remote とも接続コスト（特に stdio の spawn + handshake）が高いので、
// サーバー id をキーにした永続プールでクライアントを使い回す。設定が変わると
// 署名が変わり、自動で旧クライアントを閉じて張り直す。

import { host, type HostMcpStdioChild } from "../host/index.js";
import { createMCPClient } from "@ai-sdk/mcp";
import { clipForLog, maskKeyedValues } from "./log-redact.js";
import { schemaTakesUrl, stableStringify } from "../../lib/mcp-tool-guard.js";
import { trimChars } from "../../lib/linear-scan.js";
import { stringifyJsonProps, stringOnlyProps } from "./tool-input-strings.js";

/** プールのキーになる接続情報。id で同一サーバーを識別する */
export type MCPServerInfo =
  | {
      id: string;
      type: "remote";
      name: string;
      url: string;
      transport: "sse" | "streamable-http";
      /** 任意の認証トークン（Authorization: Bearer で送信） */
      apiKey?: string;
      /** Authorization 以外に送るヘッダー（x-api-key など） */
      headers?: Record<string, string>;
    }
  | {
      id: string;
      type: "stdio";
      name: string;
      command: string;
      args: string[];
      env?: Record<string, string>;
      /** 子プロセスの作業フォルダ（mcpServers 形式の cwd。未指定なら Graphium の作業フォルダ） */
      cwd?: string;
    };

type MCPClient = Awaited<ReturnType<typeof createMCPClient>>;

const CONNECTION_TIMEOUT_MS = 10_000;

/**
 * 接続テストで呼び出し側が指定できる待ち時間の上限。npx / uvx は初回にパッケージを取ってくるので
 * 10 秒では足りないことがある（設定画面の「何をつなぎますか？」の流れが長めに指定する）
 */
export const MAX_TEST_TIMEOUT_MS = 180_000;

/** 呼び出し側が指定した待ち時間を整える。数でない・0 以下なら未指定（既定の 10 秒）、上限は 180 秒 */
export function resolveTestTimeout(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return undefined;
  return Math.min(Math.floor(raw), MAX_TEST_TIMEOUT_MS);
}

// id → { 署名, 接続中/接続済みクライアント } の永続プール。
// 同じプロセス（Tauri sidecar / Docker / dev）が生きている限り使い回す。
type PoolEntry = { signature: string; clientPromise: Promise<MCPClient> };
const pool = new Map<string, PoolEntry>();

/** 接続情報の署名。接続に関わる全フィールドを含めるので、設定変更で必ず変わる */
function signatureOf(s: MCPServerInfo): string {
  return JSON.stringify(s);
}

/** クライアントを静かに閉じる（エラーは握りつぶす） */
function closeQuietly(p: Promise<MCPClient>): void {
  void p.then((c) => c.close()).catch(() => {});
}

/** ログ用: 文字列中の URL からクエリ文字列を落とす */
export function redactQuery(text: string): string {
  // クエリが無くても URL を読み切る（読み直すと、「http://」が並んだ文で 2 乗になる）
  return text.replace(/(https?:\/\/[^\s?#]+)(\?[^\s#]*)?/gi, (m, base: string, query?: string) => (query ? `${base}?…` : m));
}

/** 接続先の説明（ログ用） */
function describe(s: MCPServerInfo): string {
  return s.type === "stdio" ? `${s.command} ${s.args.join(" ")}`.trim() : s.url;
}

/** 値の一部だけが理由の文に写る場合に備えて、全体に加えて空白区切りの各語と「=」より後ろも挙げる */
function secretPieces(value: string): string[] {
  const words = [value, ...value.split(/\s+/)];
  const tails = words.filter((w) => w.includes("=")).map((w) => w.slice(w.indexOf("=") + 1));
  // 端の引用符を落とす（正規表現で書くと、途中に引用符が長く並ぶ語で 2 乗になる）
  return [...words, ...tails].map((w) => trimChars(w, "\"'", "\"'"));
}

/**
 * 接続失敗のログの 1 行。起動引数・環境変数・ヘッダーの値は秘密を含みうるので出さない
 * （コマンド名と引数の個数、URL はオリジン、環境変数とヘッダーは名前だけ）
 */
export function connectionFailureLogLine(s: MCPServerInfo, message: string): string {
  let target: string;
  let values: string[];
  if (s.type === "stdio") {
    // コマンド欄には引数まで 1 行で書かれることがある。名前に出すのは先頭の語だけ
    const words = s.command.trim().split(/\s+/);
    const command = words[0].includes("=") ? "***" : (words[0].split(/[\\/]/).pop() ?? "");
    const envNames = Object.keys(s.env ?? {});
    target = `${command}, args: ${s.args.length}${envNames.length ? `, env: ${envNames.join(" ")}` : ""}`;
    // 先頭の語（実行ファイル）は、理由の文を読めるように残す（「名前=値」の形は伏せる）
    const fromCommand = words[0].includes("=") ? words : words.slice(1);
    values = [...fromCommand, ...s.args, ...Object.values(s.env ?? {})];
  } else {
    let origin = "invalid URL";
    try {
      origin = new URL(s.url).origin;
    } catch {
      // 読めない URL は出さない
    }
    const headerNames = Object.keys(s.headers ?? {});
    target = `${origin}${headerNames.length ? `, headers: ${headerNames.join(" ")}` : ""}`;
    values = [s.url, s.apiKey ?? "", ...Object.values(s.headers ?? {})];
  }
  // 理由の文（子プロセスの stderr を含む）に値が写っていれば伏せる。短い値は誤爆するので対象外
  let reason = message;
  for (const v of values.flatMap(secretPieces).filter((x) => x.length >= 6).sort((a, b) => b.length - a.length)) {
    reason = reason.split(v).join("***");
  }
  return `MCP 接続失敗: ${s.name} (${target}): ${clipForLog(reason, 300)}`;
}

/** MCP Apps（io.modelcontextprotocol/ui）に対応していることをサーバーへ伝える */
const UI_CAPABILITIES = {
  extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
} as NonNullable<Parameters<typeof createMCPClient>[0]["capabilities"]>;

/** 覚えておく stderr の末尾の長さ（起動の失敗の理由に添えるため。全文は sidecar のログに残る） */
const STDERR_TAIL_CHARS = 4000;

/**
 * stderr の末尾から、理由として見せる最後の数行を取り出す（空行を除き、長すぎれば先頭を切る）。
 * 「Connection closed」だけでは、`No module named …` のような起動の失敗に気づけないため
 */
export function lastStderrLines(text: string, lines = 3, maxChars = 400): string {
  // 伏せ字は切り詰めの前に掛ける（先に切ると URL の頭が欠けて、伏せ字の形に合わなくなる）
  const picked = redactSecrets(
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(-lines)
      .join(" / "),
  );
  return picked.length > maxChars ? `…${picked.slice(-maxChars)}` : picked;
}

/**
 * 画面へ返す文から、秘密らしいものを伏せる（URL のクエリ・Bearer・key=… の形・URL の利用者:合言葉）。
 * sidecar のログに流す stderr も全文ではなく、伏せ字にして 1 行の長さに上限を掛けたもの
 * （mcp-stdio-node.ts の createStderrRedactor）
 */
export function redactSecrets(text: string): string {
  const head = redactQuery(text).replace(/\b(Bearer\s+)[^\s"',;]+/gi, "$1…");
  return maskKeyedValues(head, SECRET_KEY_RE, SECRET_VALUE_RE, "…")
    .replace(/([a-z0-9+.-]:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1…@")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "sk-…");
}

/** 「名前=値」「名前: 値」の名前の側（後ろの引用符まで） */
const SECRET_KEY_RE =
  /\b(?:api[_-]?key|access[_-]?token|token|secret|password|passwd|passphrase|passcode)\s*[=:]\s*["']?/gi;
/** 値の側（空白・引用符・区切りの手前まで） */
const SECRET_VALUE_RE = /[^\s"',;&]+/y;

/** 起動に失敗した理由に、サーバーが stderr に最後に出した言葉を添える（無ければ元の誤りのまま） */
export function withStderrReason(err: unknown, stderrTail: string): Error {
  const base = err instanceof Error ? err : new Error(String(err));
  const said = lastStderrLines(stderrTail);
  if (!said) return base;
  return new Error(`${redactQuery(base.message)}. The server's last output: ${said}`);
}

/** 外へ直接出られない場所（WebView の中）では土台の fetch を使う。流れっぱなしの応答があるので長く待つ */
const MCP_STREAM_TIMEOUT_MS = 30 * 60_000;
function hostFetch(): { fetch?: typeof globalThis.fetch } {
  return host.net.fetch ? { fetch: host.net.createLongWaitFetch(MCP_STREAM_TIMEOUT_MS) } : {};
}

/** 起動中の接続。client が成立するのを待てて、closeNow でいつでも（成立前でも）止められる */
type Connection = { client: Promise<MCPClient>; closeNow: () => void };

/**
 * 1 サーバーへの接続を始める。
 *
 * stdio の子プロセスの用意は build の外でして持っておく。時間切れのとき、握手に答えない子プロセスを
 * ここから確実に止められるように（build の中に閉じ込めると、時間切れ後も子が残る）。
 * 子プロセスの起こし方（PATH の補い・作業フォルダの確認・コマンドの読み替え）は土台の口の側にある
 * （Node.js では services/mcp-stdio-node.ts）。
 *
 * 止められるのは起動した子だけ。子が自分で生んだプロセス（孫）は残ることがある（npx は合図を孫へ伝える）。
 */
function startConnection(s: MCPServerInfo): Connection {
  // 用意に失敗したとき（作業フォルダが使えない・この端末では stdio を動かせない）は子プロセスを起動せず、
  // その理由で失敗させる（「Connection closed」で終わらせない）
  let openError: Error | undefined;
  let child: HostMcpStdioChild | undefined;
  if (s.type === "stdio") {
    try {
      child = host.mcpStdio.open({ command: s.command, args: s.args, env: s.env, cwd: s.cwd });
    } catch (e) {
      openError = e instanceof Error ? e : new Error(String(e));
    }
  }
  let stderrTail = "";
  child?.onStderr((text) => {
    stderrTail = (stderrTail + text).slice(-STDERR_TAIL_CHARS);
  });
  const build = async (): Promise<MCPClient> => {
    if (s.type === "stdio") {
      if (openError) throw openError;
      try {
        return await createMCPClient({ transport: child!.transport, capabilities: UI_CAPABILITIES });
      } catch (err) {
        await child!.waitForStderrEnd(300);
        throw withStderrReason(err, stderrTail);
      }
    }
    const merged: Record<string, string> = { ...(s.headers ?? {}) };
    if (s.apiKey) merged.Authorization = `Bearer ${s.apiKey}`;
    const headers = Object.keys(merged).length > 0 ? merged : undefined;
    const transport =
      s.transport === "streamable-http"
        ? { type: "http" as const, url: s.url, headers, ...hostFetch() }
        : { type: "sse" as const, url: s.url, headers, ...hostFetch() };
    return createMCPClient({ transport, capabilities: UI_CAPABILITIES });
  };
  const client = build();
  let connected = false;
  client.then(() => (connected = true), () => {});
  // 止めたあとに起動が成立したら、そのクライアントも閉じる（stdio の子プロセスを残さない）。close は 1 回だけ
  let clientClosed = false;
  const closeClient = (c: MCPClient) => {
    if (clientClosed) return;
    clientClosed = true;
    closeQuietly(Promise.resolve(c));
  };
  return {
    client,
    closeNow: () => {
      // 握手の前なら、書きかけの仕事は無いので猶予を置かずに止める。成立後は SDK の手順（stdin を閉じて待つ）に従う
      void (connected ? child?.close() : child?.closeWithoutGrace())?.catch(() => {});
      client.then(closeClient, () => {});
    },
  };
}

/** promise に期限を付ける。期限が来たら onTimeout を呼んで "message" で失敗する */
function withDeadline<T>(promise: Promise<T>, ms: number, message: string, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        onTimeout();
        reject(new Error(message));
      }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** 1 サーバーに接続して MCP クライアントを生成する（タイムアウト付き） */
function connectWithTimeout(s: MCPServerInfo, timeoutMs: number = CONNECTION_TIMEOUT_MS): Promise<MCPClient> {
  const conn = startConnection(s);
  return withDeadline(conn.client, timeoutMs, "Connection timeout", conn.closeNow);
}

/**
 * 道具の一覧を取る（接続と同じ 10 秒の期限つき）。握手は返すのに tools/list に答えないサーバーで
 * 待ち続けないよう、時間切れならそのクライアントを閉じて pool から外す
 */
async function listToolsBounded(client: MCPClient, server: MCPServerInfo): ReturnType<MCPClient["listTools"]> {
  return withDeadline(client.listTools(), CONNECTION_TIMEOUT_MS, "Tool list timeout", () => {
    closeQuietly(Promise.resolve(client));
    pool.delete(server.id);
  });
}

/** プールからクライアントを取得（無ければ接続）。署名が変わっていたら張り直す */
function getOrConnect(s: MCPServerInfo): Promise<MCPClient> {
  const sig = signatureOf(s);
  const existing = pool.get(s.id);
  if (existing && existing.signature !== sig) {
    closeQuietly(existing.clientPromise);
    pool.delete(s.id);
  }
  let entry = pool.get(s.id);
  if (!entry) {
    entry = { signature: sig, clientPromise: connectWithTimeout(s) };
    pool.set(s.id, entry);
  }
  return entry.clientPromise;
}

/**
 * 道具 1 つの出どころと、書き換えるかどうか（MCP の annotations）。
 * readOnly は readOnlyHint が true と明示されたときだけ true。印の無い道具は
 * MCP の仕様（readOnlyHint の既定は false）どおり「書き換えるかもしれない」とみなす
 */
export type MCPToolInfo = {
  server: string;
  title?: string;
  readOnly: boolean;
  destructive?: boolean;
  /** MCP Apps のパネル（ui:// の HTML リソース）を持つ道具 */
  ui?: { resourceUri: string };
  /** 誰に見せる道具か。省略は両方。["app"] だけの道具はパネル専用でモデルに渡さない */
  visibility?: ("model" | "app")[];
  /** inputSchema が URL を受け取ると読める道具（読むだけの印があっても、呼ぶ前に確かめる） */
  takesUrl?: true;
  /** 文字列だけと宣言した欄。モデルが配列のまま入れたら JSON の文字列に直す（tool-input-strings.ts） */
  stringProps?: string[];
  /** 道具の中身（見出し・説明・inputSchema・annotations）の指紋。前回と比べて変わったかを見る */
  fingerprint: string;
};

/** 道具定義の _meta から MCP Apps の情報（resourceUri・visibility）を読む。旧形式 "ui/resourceUri" も読む */
function readUiMeta(meta: unknown): { ui?: { resourceUri: string }; visibility?: ("model" | "app")[] } {
  if (!meta || typeof meta !== "object") return {};
  const m = meta as Record<string, unknown>;
  const nested = m.ui && typeof m.ui === "object" ? (m.ui as Record<string, unknown>) : {};
  const uri = typeof nested.resourceUri === "string" ? nested.resourceUri : m["ui/resourceUri"];
  const out: { ui?: { resourceUri: string }; visibility?: ("model" | "app")[] } = {};
  if (typeof uri === "string" && uri.startsWith("ui://")) out.ui = { resourceUri: uri };
  if (Array.isArray(nested.visibility)) {
    const v = nested.visibility.filter((x): x is "model" | "app" => x === "model" || x === "app");
    out.visibility = [...new Set(v)];
  }
  return out;
}

/** パネル専用（visibility が ["app"] だけ）の道具か */
function isAppOnly(info: MCPToolInfo): boolean {
  return info.visibility !== undefined && !info.visibility.includes("model");
}

/** 指紋に使う道具の中身。名前は表のキーなので入れない */
type ToolDefinitionLike = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean };
  _meta?: unknown;
};

/**
 * 道具の中身の指紋（見出し・説明・inputSchema・outputSchema・annotations・_meta.ui）。
 * AI が読む文（説明・各 schema の説明）と、確認の判定・パネルに効くものを全部入れる。キーの順をそろえてから要約するので、
 * サーバーが同じ定義を違う順で返しても変わらない。16 進 16 文字
 */
export function toolFingerprint(d: ToolDefinitionLike): string {
  const body = stableStringify({
    title: d.title ?? null,
    description: d.description ?? null,
    inputSchema: d.inputSchema ?? null,
    outputSchema: d.outputSchema ?? null,
    annotations: d.annotations ?? null,
    ui: uiMetaForFingerprint(d._meta),
  });
  return host.hashes.sha256Hex(body).slice(0, 16);
}

/** 指紋に入れる _meta の部分（MCP Apps の ui と、旧形式の ui/resourceUri）。ほかの _meta は入れない */
function uiMetaForFingerprint(meta: unknown): unknown {
  if (!meta || typeof meta !== "object") return null;
  const m = meta as Record<string, unknown>;
  return { ui: m.ui ?? null, legacy: m["ui/resourceUri"] ?? null };
}

/** 道具定義 1 件から MCPToolInfo を作る（title・readOnly・destructive・ui・visibility・takesUrl・fingerprint） */
export function toolInfoFromDefinition(d: ToolDefinitionLike, server: MCPServerInfo): MCPToolInfo {
  const title = d.title ?? d.annotations?.title;
  const uiMeta = readUiMeta((d as { _meta?: unknown })._meta);
  const stringProps = stringOnlyProps(d.inputSchema);
  return {
    ...uiMeta,
    server: server.name,
    fingerprint: toolFingerprint(d),
    ...(schemaTakesUrl(d.inputSchema) ? { takesUrl: true as const } : {}),
    ...(stringProps.length > 0 ? { stringProps } : {}),
    ...(typeof title === "string" && title ? { title } : {}),
    readOnly: d.annotations?.readOnlyHint === true,
    // destructiveHint が明示的に true のときだけ付ける（印が無ければ付けない）
    ...(d.annotations?.destructiveHint === true ? { destructive: true } : {}),
  };
}

/**
 * 道具の一覧を取り、AI SDK の道具と annotations をそろえて返す。
 * client.tools() は annotations を落とすので、listTools() の定義から自分で組み立てる
 */
async function listWithInfo(
  client: MCPClient,
  server: MCPServerInfo,
): Promise<{ tools: Record<string, unknown>; info: Record<string, MCPToolInfo> }> {
  const definitions = await listToolsBounded(client, server);
  const allTools = client.toolsFromDefinitions(definitions) as Record<string, unknown>;
  const tools: Record<string, unknown> = Object.create(null);
  const info: Record<string, MCPToolInfo> = Object.create(null);
  for (const d of definitions.tools) {
    const entry = toolInfoFromDefinition(d, server);
    // パネル専用（["app"] だけ）の道具はモデルに渡さず、toolInfo にも入れない。
    // 同名の道具が複数サーバーにあっても「tools に入った道具」と toolInfo が必ず同じ道具を指すようにする
    // （承認の判定と app_panels は toolInfo を引くため、食い違うと別サーバーの印で判定してしまう）
    if (isAppOnly(entry) || !Object.prototype.hasOwnProperty.call(allTools, d.name)) continue;
    tools[d.name] = withStringProps(allTools[d.name], entry.stringProps);
    info[d.name] = entry;
  }
  return { tools, info };
}

/** 呼ぶ直前に、文字列の欄へ入った配列・オブジェクトを JSON の文字列に直す */
function withStringProps(tool: unknown, names: string[] | undefined): unknown {
  const original = tool as { execute?: (input: unknown, options?: unknown) => unknown };
  if (!names || typeof original?.execute !== "function") return tool;
  const execute = original.execute.bind(original);
  return { ...original, execute: (input: unknown, options?: unknown) => execute(stringifyJsonProps(input, names), options) };
}

/** 接続に失敗した 1 サーバー。呼び出し側が UI に出せるよう構造化して返す */
export type MCPConnectionFailure = { name: string; target: string; message: string };

/** Promise.allSettled の reason にサーバー名を載せて運ぶための内部エラー */
class MCPConnectionError extends Error {
  readonly serverName: string;
  readonly target: string;
  readonly detail: string;
  constructor(server: MCPServerInfo, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`${server.name} (${describe(server)}): ${detail}`);
    this.name = "MCPConnectionError";
    this.serverName = server.name;
    this.target = describe(server);
    this.detail = detail;
  }
}

/**
 * 指定サーバー群のツールを取得する。
 * 接続は永続プールで使い回し、接続失敗したサーバーはスキップする（graceful degradation）。
 * 死んだクライアントは破棄して 1 度だけ再接続を試みる。
 *
 * 失敗は errors に載せて返す。以前は console.warn で握りつぶしていたため、設定を
 * 間違えたユーザーには「ツールが出てこない」ようにしか見えず、原因に辿り着けなかった。
 * ツールが 1 つも取れなくても throw はしない（動くサーバーだけで続行する方針は維持）。
 */
export async function getMCPTools(
  servers: MCPServerInfo[],
): Promise<{ tools: Record<string, unknown>; toolInfo: Record<string, MCPToolInfo>; errors: MCPConnectionFailure[] }> {
  const tools: Record<string, unknown> = Object.create(null);
  const toolInfo: Record<string, MCPToolInfo> = Object.create(null);

  const results = await Promise.allSettled(
    servers.map(async (server) => {
      try {
        const client = await getOrConnect(server);
        try {
          return { ...(await listWithInfo(client, server)), name: server.name };
        } catch {
          // ツール取得に失敗 = クライアントが死んでいる可能性。破棄して 1 度だけ張り直す。
          closeQuietly(Promise.resolve(client));
          pool.delete(server.id);
          const retry = await getOrConnect(server);
          return { ...(await listWithInfo(retry, server)), name: server.name };
        }
      } catch (err) {
        pool.delete(server.id);
        throw new MCPConnectionError(server, err);
      }
    }),
  );

  const errors: MCPConnectionFailure[] = [];
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") {
      for (const [k, v] of Object.entries(result.value.tools)) tools[k] = v;
      for (const [k, v] of Object.entries(result.value.info)) toolInfo[k] = v;
    } else {
      const reason: unknown = result.reason;
      const failure: MCPConnectionFailure =
        reason instanceof MCPConnectionError
          ? { name: reason.serverName, target: reason.target, message: reason.detail }
          : { name: "", target: "", message: reason instanceof Error ? reason.message : String(reason) };
      errors.push(failure);
      // 画面へは接続先の全文を返すが、ログには秘密になりうる値を出さない
      console.warn(connectionFailureLogLine(servers[index], failure.message));
    }
  }

  return { tools, toolInfo, errors };
}

/**
 * パネル用の経路（道具の呼び出し・リソースの読み出し・道具の一覧）で使う。実行の失敗では再試行しない。再試行するのは「接続の取得」が失敗したときだけ。
 * 道具を走らせたあとの失敗（エラー・タイムアウト）で書き込み系が 2 回走らないよう、
 * 共有プールのクライアントも閉じない（他の呼び出しが使っている）。
 * 道具の一覧・リソースの読み出しの失敗でも同じ（一覧の失敗でクライアントを閉じると、走行中の書き込み呼び出しを巻き込む）
 */
async function withClientNoRetry<T>(server: MCPServerInfo, fn: (client: MCPClient) => Promise<T>): Promise<T> {
  const redact = (err: unknown) => new Error(redactQuery(err instanceof Error ? err.message : String(err)));
  let client: MCPClient;
  try {
    client = await getOrConnect(server);
  } catch {
    pool.delete(server.id);
    try {
      client = await getOrConnect(server);
    } catch (err) {
      pool.delete(server.id);
      throw redact(err);
    }
  }
  try {
    return await fn(client);
  } catch (err) {
    throw redact(err);
  }
}

type RawToolDef = { name: string; _meta?: Record<string, unknown> } & Record<string, unknown>;

/** 1 サーバーの道具定義一覧（listTools の生の定義） */
export async function listMcpToolDefinitions(server: MCPServerInfo): Promise<RawToolDef[]> {
  const defs = await withClientNoRetry(server, (c) => listToolsBounded(c, server));
  return defs.tools as unknown as RawToolDef[];
}

/** 1 サーバーの道具の情報（readOnly・ui・visibility など）を名前で引く表。パネル用ルートが道具定義を直接引くのに使う */
export async function listMcpToolInfo(server: MCPServerInfo): Promise<Record<string, MCPToolInfo>> {
  const defs = await listMcpToolDefinitions(server);
  const info: Record<string, MCPToolInfo> = Object.create(null);
  for (const d of defs) {
    info[d.name] = toolInfoFromDefinition(d as Parameters<typeof toolInfoFromDefinition>[0], server);
  }
  return info;
}

export type McpReadResourceResult = {
  contents: Array<{ uri?: string; mimeType?: string; text?: string; blob?: string; _meta?: Record<string, unknown> }>;
  _meta?: Record<string, unknown>;
};

/** リソースを読む（resources/read の結果をそのまま返す） */
export async function readMcpResource(server: MCPServerInfo, uri: string): Promise<McpReadResourceResult> {
  const res = await withClientNoRetry(server, (c) => c.readResource({ uri }));
  return res as unknown as McpReadResourceResult;
}

/** リソースの一覧（resources/list の 1 ページ分をそのまま返す。パネルが自分のサーバーの一覧を見るのに使う） */
export async function listMcpResources(
  server: MCPServerInfo,
  cursor?: string,
): Promise<{ resources: Array<Record<string, unknown>>; nextCursor?: string }> {
  const res = await withClientNoRetry(server, (c) => c.listResources(cursor ? { params: { cursor } } : undefined));
  return res as unknown as { resources: Array<Record<string, unknown>>; nextCursor?: string };
}

/** MCP の CallToolResult */
export type McpCallToolResult = {
  content?: unknown[];
  structuredContent?: unknown;
  isError?: boolean;
  _meta?: Record<string, unknown>;
};

/**
 * 道具を直接呼ぶ（パネルからの呼び出し用）。CallToolResult をそのまま返す。
 * AI SDK の道具の execute は outputSchema があると structuredContent だけに変えてしまうので、
 * クライアントの生の callTool があればそれを使う。
 */
export async function callMcpTool(
  server: MCPServerInfo,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<McpCallToolResult> {
  return (await callMcpToolWithServerInfo(server, name, args, signal)).result;
}

/**
 * 道具を直接呼び、相手が接続のときに名乗った名前と版（serverInfo）も返す（ノートの道具のブロックの「描く」用）。
 * 名乗りは相手が自由に書くので、そのまま返す（残す側で検査して短く切る）
 */
export async function callMcpToolWithServerInfo(
  server: MCPServerInfo,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ result: McpCallToolResult; serverInfo: unknown }> {
  let serverInfo: unknown = null;
  const result = await withClientNoRetry(server, async (client) => {
    serverInfo = (client as unknown as { serverInfo?: unknown }).serverInfo ?? null;
    const raw = client as unknown as {
      callTool?: (a: { name: string; args: Record<string, unknown>; options?: { abortSignal?: AbortSignal } }) => Promise<McpCallToolResult>;
    };
    if (typeof raw.callTool === "function") {
      return raw.callTool({ name, args, options: { abortSignal: signal } });
    }
    const defs = await client.listTools();
    const tool = (client.toolsFromDefinitions(defs) as unknown as Record<string, { execute?: (a: unknown, o: unknown) => Promise<unknown> }>)[name];
    if (!tool?.execute) throw new Error(`tool not found: ${name}`);
    return (await tool.execute(args, { abortSignal: signal })) as McpCallToolResult;
  });
  return { result, serverInfo };
}

export type MCPTestResult =
  | { ok: true; tools: string[] }
  | { ok: false; error: string };

/**
 * 1 サーバーの設定が実際に使えるかを確かめる（設定画面の「接続テスト」用）。
 *
 * プールは使わず毎回新しく繋いで、終わったら閉じる。プールを使うと「設定を直した
 * のに古い接続が生きていて成功に見える」「壊れた接続が残って失敗に見える」が起こり、
 * テストとして信用できないため。
 *
 * 検証しているのは MCP プロトコルの握手（initialize → tools/list）だけなので、
 * stdio / SSE / streamable-http のどれでも、どのサーバーでも同じように効く。
 * 逆に「トークンのスコープが足りているか」「向き先が正しいワークスペースか」は
 * ここでは判定できない — 接続できてツールが見えるところまでが保証範囲。
 */
export async function testMCPServer(server: MCPServerInfo, timeoutMs?: number): Promise<MCPTestResult> {
  const conn = startConnection(server);
  try {
    // 期限は接続から道具の一覧までの全体に掛ける。握手は返すのに tools/list に答えないサーバーでも、
    // 時間内に失敗を返し、子プロセスを残さない
    const tools = await withDeadline(
      (async () => Object.keys(await (await conn.client).tools()))(),
      resolveTestTimeout(timeoutMs) ?? CONNECTION_TIMEOUT_MS,
      "Connection timeout",
      conn.closeNow,
    );
    return { ok: true, tools };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    conn.closeNow();
  }
}

/**
 * プール内のすべての MCP クライアントを閉じる（プロセス終了時など）。
 */
export async function closeAllMCPClients(): Promise<void> {
  const entries = [...pool.values()];
  pool.clear();
  await Promise.allSettled(entries.map((e) => e.clientPromise.then((c) => c.close())));
}
