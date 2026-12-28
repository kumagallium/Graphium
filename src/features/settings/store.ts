// 設定の永続化・取得
// localStorage を使ってユーザー設定を保存する

import { THEME_SETTINGS, type ThemeSetting } from "../../lib/theme";
import { isDuplicateModelName } from "../../lib/model-name-rules";
import { isDemoMode } from "../../lib/demo/demo-mode";
import type { WikiKind } from "../../lib/document-types";
import { curatedApprovalFreeToolsForUrl } from "./mcp-connect/catalog";
import { ownSet, ownTable } from "../../lib/own-table";
import { object } from "../../lib/document-shape";
import { bool, isPlainObject, str, strArray } from "../../lib/shape";
import { nullableStr, storedRecords } from "../../lib/stored-shape";

const STORAGE_KEY = "graphium-settings";

/** コアラベルのカスタム表示名（キーは内部ラベルキー、値はユーザーが設定した表示名） */
export type CustomLabels = Record<string, string>;

/**
 * ラテン文字用フォント。
 * - ""                    : デフォルト = Inter（design.md の元仕様、中立的なヒューマニスト体）
 * - "atkinson-next-mixed" : Atkinson Next + Inter 数字（dyslexia 配慮、Atkinson のスラッシュ 0 を回避）
 * - "atkinson-next"       : Atkinson Next 単体（数字もスラッシュ 0）
 * - "lexend"              : Lexend（NASA 共同研究の読み速度最適化）
 */
export type LatinFont = "" | "atkinson-next-mixed" | "atkinson-next" | "lexend";
export const LATIN_FONTS: readonly LatinFont[] = ["", "atkinson-next-mixed", "atkinson-next", "lexend"] as const;

/**
 * 日本語用フォント。
 * - ""         : デフォルト = OS のシステムフォント（Hiragino 等）
 * - "zen-kaku" : Zen Kaku Gothic New（大平善道、本文向きで字間ゆったり / OFL）
 * - "biz-udp"  : BIZ UDPGothic（モリサワ × 政府の UD ゴシック / OFL）
 */
export type JpFont = "" | "zen-kaku" | "biz-udp";
export const JP_FONTS: readonly JpFont[] = ["", "zen-kaku", "biz-udp"] as const;

/**
 * 読みやすさ（色）モード。フォントと同じ opt-in のプリセット方式。
 * - ""              : デフォルト = 緑がかった紙色（design.md のオフホワイト）
 * - "high-contrast" : 文字（ink 階層）を全段濃くする。紙色は変えない
 * - "white-paper"   : 紙（paper / rule 階層）を無彩色にし、紙面を純白へ
 */
export type ColorMode = "" | "high-contrast" | "white-paper";
export const COLOR_MODES: readonly ColorMode[] = ["", "high-contrast", "white-paper"] as const;

/**
 * MCP サーバーのトランスポート種別。
 * - "sse"             : Server-Sent Events（旧来のエンドポイント、パスは /sse 等）
 * - "streamable-http" : Streamable HTTP（新方式、パスは /mcp 等）
 */
export type McpTransport = "sse" | "streamable-http";
export const MCP_TRANSPORTS: readonly McpTransport[] = ["sse", "streamable-http"] as const;

/** MCP サーバー登録の共通フィールド */
type McpServerBase = {
  /** 内部 ID（crypto.randomUUID） */
  id: string;
  /** 表示名 / ツール名前空間 */
  name: string;
  /** AI チャットで使うか（false なら接続しない） */
  enabled: boolean;
  /**
   * 書き換えるかもしれない道具も、実行前に確認しない（利用者が「このサーバーは今後確認しない」と
   * 決めたもの・厳選の読むだけの接続先）。省略時は確認する
   */
  skipApproval?: boolean;
  /**
   * 確認なしで動かしてよい道具の名前（厳選の接続先が検索だけを免除するときに入る）。
   * これを持つサーバーでは、一覧に無い道具はサーバー自身の readOnlyHint があっても確認する
   */
  approvalFreeTools?: string[];
};

/**
 * ローカルで起動する MCP サーバー（stdio トランスポート）。
 * Claude Desktop と同じ方式: アプリがコマンドを子プロセスとして spawn し、
 * 標準入出力でツールと通信する。ユーザーはサーバーの起動・終了を意識しない。
 * バックエンド（Tauri sidecar / Docker / dev）がある環境でのみ動作する
 * （ブラウザ単体ではプロセスを起動できないため）。
 */
export type McpStdioServer = McpServerBase & {
  type: "stdio";
  /** 実行コマンド（例: "npx", "uvx", "node"） */
  command: string;
  /** コマンド引数（例: ["-y", "@modelcontextprotocol/server-filesystem", "~/notes"]） */
  args: string[];
  /** 子プロセスに渡す追加の環境変数（任意） */
  env?: Record<string, string>;
  /**
   * 子プロセスの作業フォルダ（任意。mcpServers 形式の `cwd`）。
   * `uv run` のように、プロジェクトのフォルダで動かす前提の登録例で使う
   */
  cwd?: string;
};

/**
 * リモート/起動済みの MCP サーバー（HTTP/SSE トランスポート）。
 * ユーザーが起動済みサーバーの URL を指定する。Crucible Registry が返す
 * エンドポイントもこの形（Crucible はエンドポイント参照の一ソースに過ぎない）。
 */
export type McpRemoteServer = McpServerBase & {
  type: "remote";
  /** 完全なエンドポイント URL（例: http://localhost:8100/sse） */
  url: string;
  /** トランスポート種別 */
  transport: McpTransport;
  /** 任意の認証トークン（Authorization: Bearer で送信） */
  apiKey?: string;
  /** Authorization 以外に送るヘッダー（x-api-key など、接続先が決めた名前。任意） */
  headers?: Record<string, string>;
};

/**
 * ユーザーが登録した MCP サーバー 1 件。stdio（ローカル spawn）か remote（HTTP/SSE）。
 * Crucible Registry から取り込んだサーバーも、候補から選んだ時点で具体的な URL を持つ
 * remote エントリとしてこのリストに individually 並ぶ（レジストリ自体は接続先ではない）。
 */
export type McpServerEntry = McpStdioServer | McpRemoteServer;

/**
 * 記憶しておく Crucible Registry。接続先ではなく「候補をブラウズする元」。
 * 「レジストリから追加」で URL を入れて候補取得すると、ここに保存され、
 * 次回プリフィル・再ブラウズできる。選んだサーバーは remote エントリになる。
 */
export type SavedRegistry = {
  id: string;
  /** Crucible Registry のベース URL（例: http://localhost:8080） */
  url: string;
  /** Registry API キー（X-API-Key、任意） */
  apiKey?: string;
};

/**
 * URL のパスからトランスポート種別を推定する。
 * /mcp を含めば Streamable HTTP、それ以外は SSE とみなす（registry.detectTransport と同じ規約）。
 */
export function detectMcpTransport(url: string): McpTransport {
  try {
    const path = new URL(url).pathname;
    return path.includes("/mcp") ? "streamable-http" : "sse";
  } catch {
    return url.includes("/mcp") ? "streamable-http" : "sse";
  }
}

/** JSON の type/transport 値を内部の McpTransport に正規化する */
function coerceTransport(raw: unknown, url: string): McpTransport {
  if (typeof raw === "string") {
    const v = raw.toLowerCase();
    if (v === "sse") return "sse";
    if (v.includes("http") || v.includes("stream")) return "streamable-http";
  }
  return detectMcpTransport(url);
}

/** Authorization ヘッダー（"Bearer xxx"）からトークンを抜き出す */
function bearerFromHeaders(headers: unknown): string | undefined {
  if (!headers || typeof headers !== "object") return undefined;
  const h = headers as Record<string, unknown>;
  const auth = h.Authorization ?? h.authorization;
  if (typeof auth === "string") {
    const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (m) return m[1];
  }
  return undefined;
}

/** Authorization（Bearer）以外のヘッダーを残す。apiKey に移した Bearer は二重に持たない */
function extraHeaders(headers: unknown): Record<string, string> | undefined {
  const all = toStringRecord(headers);
  if (!all) return undefined;
  const rest = Object.fromEntries(
    Object.entries(all).filter(([k, v]) => !(k.toLowerCase() === "authorization" && /^Bearer\s+/i.test(v.trim()))),
  );
  return Object.keys(rest).length > 0 ? rest : undefined;
}

/** unknown を Record<string,string> に変換（文字列値のみ採用） */
function toStringRecord(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string") ownSet(out, k, v);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * 編集で置き換えるとき、旧エントリの「今後確認しない」（skipApproval / approvalFreeTools）を引き継ぐ。
 * 接続先（stdio なら command・args・作業フォルダ、remote なら url）が変わるときは引き継がない
 * （別のコマンド・別のサーバーに、前のサーバーへの信頼が残らないように）。名前や env だけの編集では残す
 */
export function inheritApprovalFields(
  old: McpServerEntry | undefined,
  next: McpServerEntry,
): { skipApproval?: true; approvalFreeTools?: string[] } {
  // 接続先が変わって引き継げないときも、新しい接続先が厳選一覧と同じなら、その一覧の免除を入れる
  const curatedFallback = (): { approvalFreeTools?: string[] } => {
    const curated = next.type === "remote" ? curatedApprovalFreeToolsForUrl(next.url) : undefined;
    return curated ? { approvalFreeTools: curated } : {};
  };
  if (!old || old.type !== next.type) return curatedFallback();
  const sameTarget =
    old.type === "stdio" && next.type === "stdio"
      ? old.command === next.command &&
        JSON.stringify(old.args) === JSON.stringify(next.args) &&
        (old.cwd ?? "") === (next.cwd ?? "")
      : old.type === "remote" && next.type === "remote" && old.url === next.url;
  if (!sameTarget) return curatedFallback();
  return {
    ...(old.skipApproval ? { skipApproval: true as const } : {}),
    ...(old.approvalFreeTools ? { approvalFreeTools: old.approvalFreeTools } : {}),
  };
}

/**
 * 手入力のフォームで編集したとき、フォームに欄の無い stdio の値（作業フォルダ）を前のエントリから引き継ぐ。
 * 引き継がないと、フォームで名前や引数を直しただけで cwd が消え、起動できなくなる
 */
export function keepFormlessStdioFields(old: McpServerEntry | undefined, next: McpServerEntry): McpServerEntry {
  if (next.type !== "stdio" || old?.type !== "stdio" || !old.cwd || next.cwd) return next;
  return { ...next, cwd: old.cwd };
}

/**
 * 編集で置き換えた結果が他のエントリと同名にならないようにする。
 * 確認の免除はサーバー名で照合されるので、同名が並ぶと別のサーバーに免除が及ぶ。重なるときは「 (2)」「 (3)」を付ける
 */
export function uniqueMcpName(others: readonly { name: string }[], name: string): string {
  const taken = new Set(others.map((o) => o.name));
  if (!taken.has(name)) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`;
    if (!taken.has(candidate)) return candidate;
  }
}

export type McpJsonParseResult = { servers: McpServerEntry[]; error?: "invalid-json" | "no-servers" };

/**
 * MCP サーバーの標準設定 JSON（Claude Desktop / Cursor 等の `mcpServers` 形式）を
 * パースして McpServerEntry[] に変換する。README からコピペした JSON をそのまま受け取る。
 *
 * 受け付ける形:
 *   - { "mcpServers": { "name": { command|url, ... }, ... } }  … 完全形
 *   - { "name": { command|url, ... }, ... }                    … 中身だけ
 *   - { "command": ... } / { "url": ... }                      … 名前なし単体
 *
 * 各サーバーは command があれば stdio、url があれば remote として登録する。
 * キー名がサーバー名になる（単体形は command の basename / url の host から補完）。
 */
export function parseMcpServersJson(text: string): McpJsonParseResult {
  const trimmed = text.trim();
  if (!trimmed) return { servers: [], error: "no-servers" };

  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return { servers: [], error: "invalid-json" };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { servers: [], error: "no-servers" };
  }

  const obj = data as Record<string, unknown>;
  let map: Record<string, unknown>;
  if (obj.mcpServers && typeof obj.mcpServers === "object" && !Array.isArray(obj.mcpServers)) {
    map = obj.mcpServers as Record<string, unknown>;
  } else if (typeof obj.command === "string" || typeof obj.url === "string") {
    map = { "": obj }; // 名前なし単体
  } else {
    map = obj; // name → config のマップとみなす
  }

  const servers: McpServerEntry[] = [];
  for (const [key, raw] of Object.entries(map)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const cfg = raw as Record<string, unknown>;
    const id = crypto.randomUUID();

    // stdio: command が必須
    if (typeof cfg.command === "string" && cfg.command.trim()) {
      const command = cfg.command;
      const args = Array.isArray(cfg.args)
        ? cfg.args.filter((a): a is string => typeof a === "string")
        : [];
      const env = toStringRecord(cfg.env);
      const cwd = typeof cfg.cwd === "string" && cfg.cwd.trim() ? cfg.cwd.trim() : undefined;
      // 名前: キー名 → command の basename
      const fallback = command.split("/").pop() || command;
      servers.push({
        type: "stdio",
        id,
        name: key.trim() || fallback,
        command,
        args,
        env,
        ...(cwd ? { cwd } : {}),
        enabled: true,
      });
      continue;
    }

    // remote: url（または endpoint）が必須
    const url =
      typeof cfg.url === "string" && cfg.url.trim()
        ? cfg.url
        : typeof cfg.endpoint === "string" && cfg.endpoint.trim()
          ? cfg.endpoint
          : "";
    if (url) {
      let fallback = url;
      try {
        fallback = new URL(url).host;
      } catch {
        /* URL でなければ url 文字列 */
      }
      servers.push({
        type: "remote",
        id,
        name: key.trim() || fallback,
        url,
        transport: coerceTransport(cfg.type ?? cfg.transport, url),
        apiKey:
          (typeof cfg.apiKey === "string" && cfg.apiKey ? cfg.apiKey : undefined) ??
          bearerFromHeaders(cfg.headers),
        headers: extraHeaders(cfg.headers),
        enabled: true,
      });
    }
  }

  if (servers.length === 0) return { servers: [], error: "no-servers" };
  return { servers };
}

/**
 * 登録済みエントリを mcpServers 形式の JSON 文字列に戻す（parseMcpServersJson の逆）。
 *
 * 編集も JSON で行えるようにするためのもの。登録は README からのコピペ（JSON）なのに
 * 編集だけフォームに切り替わると、貼った内容とフォームの項目の対応が分からなくなる。
 * 同じ表現で読み書きできれば、その断絶が無くなる。
 *
 * enabled / id は出力しない。前者は一覧のトグルが持つ状態で JSON の関心事ではなく、
 * 後者は内部 ID なのでユーザーに見せる意味がないため（保存時は編集前の id を引き継ぐ）。
 */
export function toMcpServersJson(entry: McpServerEntry): string {
  const cfg: Record<string, unknown> =
    entry.type === "stdio"
      ? {
          command: entry.command,
          args: entry.args,
          ...(entry.env && Object.keys(entry.env).length > 0 ? { env: entry.env } : {}),
          ...(entry.cwd ? { cwd: entry.cwd } : {}),
        }
      : {
          url: entry.url,
          // parseMcpServersJson は type を transport として読む（Claude Desktop 互換）
          type: entry.transport,
          ...(entry.apiKey ? { apiKey: entry.apiKey } : {}),
          ...(entry.headers && Object.keys(entry.headers).length > 0 ? { headers: entry.headers } : {}),
        };
  return JSON.stringify({ mcpServers: { [entry.name]: cfg } }, null, 2);
}

/**
 * 実験的機能のオン/オフ。
 * - atomLayer: 死んだフィールド。2026-05-27 の design revision で Atom 層は default
 *              昇格し、以後の可視性は features.insights（下記 FeatureFlags）が担う。
 *              旧バージョンで保存された値は互換のため型に残すが loadSettings では読まない。
 * - synthesis: Atom を組み合わせた "結晶化" 知識（Synthesis）を有効にする。
 *              Atom 層に依存するため atomLayer が ON の時のみ意味を持つ。
 * 既定はどちらも OFF（デフォルトのフローは Note → Summary → Concept のみ）。
 * 既存ユーザーの Synthesis ファイルは保持され、フラグ ON で UI に再表示される。
 */
export type ExperimentalSettings = {
  atomLayer: boolean;
  synthesis: boolean;
  /**
   * 自動 world-grounding（opt-in / 既定 OFF）。
   * ON のとき、未照合の洞察・知見を background で1件ずつ世界照合する
   * （KB-first / ミス時のみ LLM）。既存の "user-triggered only" を覆すので
   * 既定 OFF。コストはユーザーの新規性レートに収束する（使うほど KB ヒットが増える）。
   */
  autoGrounding: boolean;
  /**
   * 自動出典照合（opt-in / 既定 OFF）。
   * ON のとき、まだ出典照合していない知見・トピックを background で1件ずつ照合する。
   * autoGrounding と同じ作り（イベント駆動・直列・デバウンス・既定 OFF）。
   */
  autoSourceCheck: boolean;
  /**
   * チャットの agentic search（opt-in / 既定 OFF）。
   * ON のとき、AI が足りない情報をノートやトピックから自分で検索し直す・ページ全文を読む。
   */
  agenticSearch: boolean;
  /**
   * トピックの書き方「区間ごとに 1 回だけ抜き出す」。設定画面には出さない。
   * 無いとき（既定）は、自分で動かしているサーバーのモデルでだけ使う。
   * true = どのモデルでも使う / false = 使わない
   */
  topicExtractOnce?: boolean;
};

/**
 * AI 機能ごとの表示切り替え。
 * OFF は「無効化」ではなく「UI から隠す」— 作成済みのデータ（洞察 / 知見 / 照合結果）は
 * 消さず、再度 ON にすれば復帰する。初回起動（保存済み設定が無い状態）では既定 OFF で始める。
 * 知見・洞察は既存ユーザーも既定 OFF（2026-12-17 決定。件数が一番多いのに、検証で本文検索を
 * 上回らなかったため）。目印 claimsOptInV1 の無い設定は一度だけ OFF として読み、そのあとに
 * 本人が ON にした値は尊重する。世界照合は、features キーの無い既存ユーザーでは ON のまま。
 * - claims: 知見（Claims）層。トピック（Karpathy 方式・資料から直接作る）を既定の
 *           知識層とし、知見・洞察は Graphium 独自の拡張として ON/OFF できるように
 *           した（2026-09-17 決定）。OFF のとき、取り込みは知見の抽出（/api/wiki/ingest）
 *           を呼ばず、トピック段だけが資料本文から走る。作成済みの知見も、左ナビ・一覧・
 *           グラフ・引用メニュー・手入れから隠す（hiddenKnowledgeKinds）。チャットの検索は
 *           今ある知見を引き続き読む。
 * - insights: 洞察（Atom）層。サイドバー・一覧・全体グラフから隠す。
 *             知見（claims）から作るため、claims が OFF のときは常に false に倒す
 *             （loadSettings のマージで解決する。UI 側もトグルを無効化して理由を出す）。
 * - worldGrounding: 世界照合。ボタン・列・自動照合トグルを隠す。
 * - autoFullCheck: 自動で走る点検（取り込み直後・起動時 24h）で AI 解析（フル点検）まで
 *                  **オプトイン（既定オフ。既存ユーザーも含む）** —
 *                  走らせるかどうか。OFF のときは従来どおり機械判定のみのクイック点検になる。
 *                  ON でも「直すのは人」は変わらない — 冗長の自動統合・孤立の自動リンクは
 *                  ここでは追加しない（2026-09-18 決定。手入れ画面からの手動フル点検は
 *                  この設定に関わらずいつでも起動できる）。他の 3 フラグと同じ既定ロジック。
 */
export type FeatureFlags = {
  claims?: boolean;
  insights?: boolean;
  worldGrounding?: boolean;
  autoFullCheck?: boolean;
  /** Asterism 連携（受け口・書き出し）。オプトイン（既定オフ。既存ユーザーも含む）。
   *  オフのときは Asterism の UI を隠し、型の自動割当も行う。書き込み済みの wikiMeta.asterism は残す */
  /** 外部資料（PDF / URL）の取り込みで、資料ごとの要約ページを作る。オプトイン（既定オフ。
   *  既存ユーザーも含む — 取り込み 1 件につき AI 呼び出しが 1 回増えるので黙って増やさない）。
   *  ノート・メモには作らない（本人が書いた一次資料） */
  sourceSummaries?: boolean;
  asterism?: boolean;
  /** 本文に出てくるトピックの題に下線を付ける（試作機能）。オプトイン（既定オフ。既存ユーザーも含む） */
  termMentions?: boolean;
};

/** Asterism 連携の設定。既定は Asterism 側の推奨値（ASTERISM_RECOMMENDED）。
 *  利用者が空にした欄は空のまま尊重する（空なら知見に型を付けない） */
export type AsterismSettings = {
  vocabBaseIri: string;
  /** 書き出しで知見の IRI（iri 列）を作る基底。空なら iri 列を出さない */
  claimBaseIri?: string;
  typeSlugs: {
    observation: string;
    interpretation: string;
    rule: string;
    judgment: string;
  };
};

/** 会議録音の文字起こし設定の型 */
export type MeetingModelSize = "large-v3-turbo" | "small" | "base";
export type MeetingLanguage = "auto" | "ja" | "en";
export const MEETING_MODEL_SIZES: readonly MeetingModelSize[] = ["large-v3-turbo", "small", "base"];
export const MEETING_LANGUAGES: readonly MeetingLanguage[] = ["auto", "ja", "en"];

export type Settings = {
  /** 会議の文字起こしに使う whisper モデル（既定 large-v3-turbo。保存済みの small / base はそのまま）。デスクトップのみ */
  meetingModelSize: MeetingModelSize;
  /** 会議の文字起こしの言語（既定 auto = 窓ごとに判定） */
  meetingLanguage: MeetingLanguage;
  /**
   * 利用者が設定画面で取得を取り消した・削除した文字起こしモデルの大きさ。
   * ここにあるモデルは、受信箱や録音の開始から自動では取得し直さない
   * （設定の「取得」や音声の「文字起こし」ボタンなど、利用者が自分で押したときに外れる）。空なら持たない
   */
  meetingAutoDownloadDeclined?: MeetingModelSize[];
  /**
   * 画像の文字読みに、端末内のモデル（PP-OCRv6 small）を使うか。デスクトップのみ。
   * 未設定 = オン。false にすると Tesseract だけで読み、モデルの自動取得もしない
   */
  ocrNativeEnabled?: boolean;
  /**
   * 入れた画像を、端末で読んだあとに AI でも読むか（既定はオフ。オンだけを持つ）。
   * オンにすると、これから入れる画像が利用者の設定したモデルへ送られる
   */
  aiImageRead?: boolean;
  /**
   * 素材の画像を AI で読むときのモデルの表示名（「AI で文字にする」と、aiImageRead がオンのときの自動の読み）。
   * 空・未保存なら翻訳・手順・計画のモデル（→ 基本）。ノートの手書きの取り込みには使わない
   */
  imageReadModel?: string;
  /**
   * 声で書くとき、AI が聞き違いを直し、頼んだ形に整えるか。未設定 = オン。
   * 実際に使うのは、AI のモデルが使えるときだけ（呼び出し側で判定）
   */
  voiceWritingAi?: boolean;
  /**
   * 「関連メモ」を、ワクワクの付いたメモについて AI にも選んでもらうか。未設定 = オン。
   * 実際に使うのは、AI のモデルが使えて、音声ノートの AI がオンのときだけ（呼び出し側で判定）
   */
  memoConnectionsAi?: boolean;
  /**
   * ステップのあるノートを開いたら、右パネルにステップを出すか。未設定 = オン。
   * 自動で開いたパネルを利用者が閉じたら、オフにして覚える（設定で戻せる）。端末ごとの設定
   */
  autoOpenStepPanel?: boolean;
  /**
   * 本文の用語の印で「この語には印を付けない」を選んだトピック（古い順。上限 TERM_MENTIONS_MUTED_MAX）。
   * 設定画面は索引を持たないので、外したときの題も覚える。未保存は空と同じ
   */
  termMentionsMuted?: MutedTerm[];
  /** 文字起こしのヒントにする用語（カンマ区切り。既定は空） */
  meetingVocabulary: string;
  /** 録音中に文字起こしを進めるか（既定 ON） */
  meetingLiveTranscribe: boolean;
  /**
   * 音声ノートの清書と要約に使う AI モデルの表示名。空なら基本のモデル（旧: 精密 → 標準 → デフォルト）。
   * 文字起こし自体は手元の音声モデルで動き、AI モデルは使わない
   */
  meetingAiModel?: string;
  /**
   * 音声ノートで「名前などを伏せる」にしたとき、必ず伏せる語（カンマ区切り）。
   * AI の見逃しに備え、清書・要約の文から機械で置き換える
   */
  meetingMaskTerms?: string;
  /*
   * モデルは「基本のモデル 1 つ ＋ 機能ごとの上書き」で決まる（2026-12-24。それまでは難しさ別の 3 段）。
   * 上書きが空欄なら、いつも基本のモデル。空欄の行き先は 1 本だけにする。
   * キーの名前は 3 段のころのまま（保存済みの設定をそのまま読むため）:
   *   model = 基本／standardModel = ナレッジ化／preciseModel = 資料から作る（翻訳・手順の抽出・計画）
   *   chatModel = チャット／meetingAiModel = 音声ノート
   */
  /** 基本のモデル。上書きの無い機能（点検・出典照合・題付け・世界照合・トピックの統合と振り分け・洞察の重複判定）と、
   *  上書きが空欄の機能は、すべてこれで動く。空文字 = サーバーデフォルト（登録の先頭） */
  model: string;
  /** ナレッジ化（取り込みからトピックのページを書く・改訂・種類の付与）のモデル名。空文字 = `model` と同じ */
  standardModel?: string;
  /** 資料から作る機能（翻訳・手順の抽出と名寄せ・計画とその根拠の確認・紙の書き込みの読み取り）のモデル名。
   *  洞察の発見（試作）もこのモデルで動く。空文字 = `model` と同じ（3 段のころは `standardModel` を挟んでいた） */
  preciseModel?: string;
  /** 難しさ別の 3 段（v0.125）へ設定を移し替え済みか。無ければ読み込み時に 1 回だけ移し替える */
  modelTiersV1?: boolean;
  /** 3 段から「機能ごと」へ設定を移し替え済みか。無ければ読み込み時に 1 回だけ移し替える（migrateModelByFeature） */
  modelByFeatureV1?: boolean;
  /** ナレッジ化を使うか。false にすると、ナレッジ化・トピックの整理を UI から隠し、自動の取り込みも走らせない。
   *  未保存（undefined）はオン。作ったページは消さない */
  standardTierEnabled?: boolean;
  /** 資料から作る機能（翻訳・手順の抽出・計画）を使うか。false にすると UI から隠す。未保存（undefined）はオン。
   *  3 段のころは清書と要約・じっくり調べてから答える・洞察もこれで止めていたが、それぞれの見出しのスイッチに分けた */
  preciseTierEnabled?: boolean;
  /** 音声ノートで AI を使うか（清書と要約・関連メモ）。false にすると UI から隠し、自動では走らせない。
   *  未保存（undefined）はオン */
  meetingAiEnabled?: boolean;
  /** Embedding 用モデル名（空文字 = チャットモデルと同じ） */
  embeddingModel: string;
  /** AI チャットの回答に使うモデル名（空文字 = デフォルトモデル。設定 → AI → チャット）。
   *  選ぶと、ふつうの回答も「じっくり調べてから答える」の回答もこのモデルになる。
   *  題付けは基本のモデルのまま。未保存（undefined）は空と同じ */
  chatModel?: string;
  /** 旧: AI チャットだけを別のモデルにする上書き。v0.125.1 で選択欄を外し、読まない。
   *  今の上書きは `chatModel`（古い値が黙って生き返らないよう、キーを分けた）。キー名は旧 Chat & Synthesis */
  chatSynthesisModel: string;
  /** 旧: 世界照合用モデル名。v0.125 で選択欄を外し、世界照合はいつもデフォルトモデルを使う（読まない）。
   *  以下は当時の説明: 世界モデル照合用モデル名（PR 2B / 空文字 = `model` と同じ）。
   *  KB ヒットしなかった主張をモデル内部知識で判定する。プロンプトは厳密 JSON 出力を要求する。
   *  判定結果は appdata の grounding-kb-cache に「正規化主張 + keywords + verdict」として沈殿し、
   *  次回以降は KB ヒットで即答される（使うほど安くなる）。 */
  groundingModel: string;
  /** 旧: 洞察用モデル名。v0.125 で精密な処理の段（`preciseModel`）に吸収した。
   *  読み込み時の移し替えで空にし、以後は使わない */
  insightModel: string;
  /** 無効にしたツール名のリスト（ここに含まれるツールは AI チャットで使わない） */
  disabledTools: string[];
  /** Crucible Registry URL（空文字 = バックエンドの環境変数に委ねる）。
   *  Crucible は MCP サーバーを「一括取り込み」できる任意のソース。空でも mcpServers だけで動く。 */
  registryUrl: string;
  /** ユーザーが直接登録した MCP サーバー一覧（Crucible 非依存の接続経路） */
  mcpServers: McpServerEntry[];
  /** 記憶した Crucible Registry（候補をブラウズする元。接続先ではない） */
  savedRegistries: SavedRegistry[];
  /** コアラベルのカスタム表示名（空オブジェクト = デフォルト） */
  customLabels: CustomLabels;
  /** ラテン文字用フォント。空文字 = デフォルト（Atkinson Next + Inter 数字） */
  latinFont: LatinFont;
  /** 日本語用フォント。空文字 = デフォルト（OS システムフォント） */
  jpFont: JpFont;
  /** 読みやすさ（色）モード。空文字 = デフォルト（緑がかった紙色） */
  colorMode: ColorMode;
  /** 明暗。空文字 = 明るい（既定）、"system" = 端末に合わせる */
  theme: ThemeSetting;
  /** 実験的機能のオン/オフ */
  experimental: ExperimentalSettings;
  /** Asterism 連携（受け口）。型の語彙は Graphium では持たず、利用者が Asterism の
   *  「ことば」で鋳造した語（slug / CURIE / 完全 IRI）をここに書く。既定は全て空 = 型を付けない。 */
  asterism: AsterismSettings;
  /** AI 機能ごとの表示切り替え。省略 = 旧バージョンの設定 JSON */
  features?: FeatureFlags;
  /** 知見・洞察が「本人が選んだときだけ ON」になったあとに保存された設定か。
   *  保存のたびに saveSettings が付ける。無い設定の claims / insights は OFF として読む */
  claimsOptInV1?: boolean;
  /**
   * ノート取り込み時の洞察スキャン予算（= LLM 呼び出し回数の上限）。
   * 取り込みのたびに、知見全体からクラスタを最大この回数だけ選んで洞察を探す。
   * 0 = 取り込み時には探さない（メンテナンスの「洞察を発見」だけを使う運用）。
   * 「1 クラスタあたり何件拾えるか」の見積もり係数は置かず、実際に視野へ入った
   * 知見数（カバレッジ）は planCoverageSeeds() の実測値を結果表示に出す。
   */
  atomizeIngestBudget: number;
  /** 使用量ダッシュボードの表示通貨。"usd" | "jpy"。 */
  displayCurrency: LLMRateCurrency;
  /** USD ⇔ JPY 換算レート（1 USD = ¥X）。表示通貨と異なる単位の cost を換算するときに使う。 */
  usdJpyRate: number;
  /**
   * 自動更新チェックの有効/無効（既定 ON）。
   * ON のとき、デスクトップ版が起動 5 秒後と 24 時間ごとに更新サーバーへ問い合わせる。
   * OFF にすると一切自動接続しなくなる（＝セキュリティ更新の自動通知も届かない）ので、
   * 既定は ON のまま。設定 > About の「更新を確認」ボタンによる手動チェックは
   * この設定に関わらず常に動く。
   */
  autoUpdateCheck: boolean;
  /**
   * 見つけた更新を裏で取得し、次の起動で入れ替えるかどうか（既定 ON）。
   * autoUpdateCheck が OFF のときは働かない。
   */
  autoUpdateInstall: boolean;
  /**
   * ノート本文の外部メディアを常に読み込むかどうか（既定 OFF = 読み込まない）。
   *
   * ON にすると、本文の image / video / audio ブロックが持つ http(s) の URL を、
   * ノートを開いた時点でそのまま取りに行く。URL を書いた側は、受け取り手の
   * IP アドレスと開いた時刻を知ることになる。
   * OFF のときはブロックごとにプレースホルダを描くだけで、ノートごとの
   * 「外部メディアを読み込む」を押すまでそのホストへは接続しない
   * （blocks/remote-content/）。
   */
  allowRemoteContent: boolean;
  /**
   * 白紙から作る新しいノートを A4 の幅（paperSize: "a4"）で始めるか（個人の設定・既定 OFF）。
   * テンプレート・取り込み・AI・MCP・共有の fork で作るノートには効かない。
   * 任意項目にしてあるので、この項目を知らない古い設定もそのまま読める。
   */
  newNotesOnA4?: boolean;
  /**
   * MCP サーバーの画面を専用の場所（<乱数>.localhost）で開くか。既定は ON（項目が無ければ ON）。
   * false のときは画面用の窓口を呼ばず、すべて今までの不透明な枠で開く。任意項目なので古い設定もそのまま読める。
   */
  panelOriginEnabled?: boolean;
  /**
   * 来歴ラベル機能（手順の PROV 化のためのラベルづけ）の有効/無効。
   * かなり専門的な機能なので、設定で丸ごとオフにできる。オフのときはラベルの
   * 付与 UI・表示（バッジ / インライン装飾 / PROV パネル）を一切描画しない。
   * ラベルデータ自体（page.labels / mediaInlineLabels / inline style mark）は
   * 保持され、再度オンにすれば復帰する（削除ではなく非表示）。
   *
   * undefined = 未確定。起動時に一度だけ「既にラベルを使っているか」をインデックスから
   * 判定し、既存ユーザー = ON / 新規ユーザー = OFF に確定する（resolveProvLabelsDefault）。
   */
  enableProvLabels?: boolean;
};

/** 知見 IRI の既定 base（設定で変更可。空にすると書き出し不可） */
export const DEFAULT_CLAIM_BASE_IRI = "https://kumagallium.github.io/Graphium/claim/";

/** Asterism 側の推奨値（sv: の interpretation / rule / judgment、観察は sosa:Observation）。
 *  Asterism 連携の既定であり、設定の「推奨値に戻す」の戻し先。連携トグル自体の既定オフは変えない */
export const ASTERISM_RECOMMENDED: Required<AsterismSettings> = {
  vocabBaseIri: "https://kumagallium.github.io/asterism/vocab/shared#",
  claimBaseIri: DEFAULT_CLAIM_BASE_IRI,
  typeSlugs: {
    observation: "sosa:Observation",
    interpretation: "interpretation",
    rule: "rule",
    judgment: "judgment",
  },
};

const DEFAULT_SETTINGS: Settings = {
  meetingModelSize: "large-v3-turbo",
  meetingVocabulary: "",
  meetingLanguage: "auto",
  meetingLiveTranscribe: true,
  meetingAiModel: "",
  meetingMaskTerms: "",
  model: "",
  embeddingModel: "",
  chatModel: "",
  chatSynthesisModel: "",
  groundingModel: "",
  insightModel: "",
  standardModel: "",
  preciseModel: "",
  modelTiersV1: true,
  modelByFeatureV1: true,
  disabledTools: [],
  registryUrl: "",
  mcpServers: [],
  savedRegistries: [],
  customLabels: {},
  latinFont: "",
  jpFont: "",
  colorMode: "",
  theme: "",
  asterism: {
    ...ASTERISM_RECOMMENDED,
    typeSlugs: { ...ASTERISM_RECOMMENDED.typeSlugs },
  },
  experimental: {
    atomLayer: false,
    synthesis: false,
    autoGrounding: false,
    autoSourceCheck: false,
    agenticSearch: false,
  },
  features: {
    claims: false,
    insights: false,
    worldGrounding: false,
    autoFullCheck: false,
    asterism: false,
    sourceSummaries: false,
    termMentions: false,
  },
  displayCurrency: "usd",
  usdJpyRate: 150,
  atomizeIngestBudget: 3,
  autoUpdateCheck: true,
  autoUpdateInstall: true,
  allowRemoteContent: false,
  newNotesOnA4: false,
};

/** atomizeIngestBudget の許容範囲。上限は UI ガード（大規模スキャンはメンテナンスの
 *  「洞察を発見」が担当なので、取り込みごとの予算はこの範囲で足りる）。 */
export const ATOMIZE_INGEST_BUDGET_MAX = 10;

/** Asterism 設定を正規化する。キー欠損・文字列以外は推奨値、文字列 "" は利用者が消した状態として尊重、前後空白は trim */
/**
 * 連携をオンにした時点で語が 1 つも入っていなければ、Asterism の推奨値で埋める。
 * 以前の版で語が全部空のまま保存された設定でも「オンにするだけで使える」ようにするため。
 * 1 つでも語が入っていれば利用者の値として触らない。知見の基底 IRI は空なら既定を入れる。
 */
export function fillAsterismRecommendedIfEmpty(a: AsterismSettings): AsterismSettings {
  const slugs = a.typeSlugs;
  const allEmpty = !a.vocabBaseIri.trim() &&
    !slugs.observation.trim() && !slugs.interpretation.trim() && !slugs.rule.trim() && !slugs.judgment.trim();
  if (!allEmpty) {
    return (a.claimBaseIri ?? "").trim() ? a : { ...a, claimBaseIri: ASTERISM_RECOMMENDED.claimBaseIri };
  }
  return {
    ...ASTERISM_RECOMMENDED,
    typeSlugs: { ...ASTERISM_RECOMMENDED.typeSlugs },
    claimBaseIri: (a.claimBaseIri ?? "").trim() ? a.claimBaseIri : ASTERISM_RECOMMENDED.claimBaseIri,
  };
}

export function normalizeAsterismSettings(raw: unknown): AsterismSettings {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const slugs =
    obj.typeSlugs && typeof obj.typeSlugs === "object"
      ? (obj.typeSlugs as Record<string, unknown>)
      : {};
  const R = ASTERISM_RECOMMENDED;
  const pick = (v: unknown, fallback: string): string => (typeof v === "string" ? v.trim() : fallback);
  return {
    vocabBaseIri: pick(obj.vocabBaseIri, R.vocabBaseIri),
    claimBaseIri: pick(obj.claimBaseIri, R.claimBaseIri),
    typeSlugs: {
      observation: pick(slugs.observation, R.typeSlugs.observation),
      interpretation: pick(slugs.interpretation, R.typeSlugs.interpretation),
      rule: pick(slugs.rule, R.typeSlugs.rule),
      judgment: pick(slugs.judgment, R.typeSlugs.judgment),
    },
  };
}

/** 壊れた値・範囲外を既定値 3 / [0, MAX] に丸める */
function normalizeAtomizeIngestBudget(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_SETTINGS.atomizeIngestBudget;
  return Math.min(ATOMIZE_INGEST_BUDGET_MAX, Math.max(0, Math.round(raw)));
}

/**
 * customLabels のキーは Phase 2 で日本語ブラケット（[手順] 等）から
 * 内部キー（procedure 等）に移行した。localStorage に残っている旧キーを
 * 読み込み時に正規化して吸収する。
 */
const LEGACY_LABEL_KEY_MAP: Record<string, string> = ownTable({
  "[手順]": "procedure",
  "[材料]": "material",
  "[ツール]": "tool",
  "[属性]": "attribute",
  "[結果]": "output",
  "[使用したもの]": "material",
  "[条件]": "attribute",
  // Phase A: 旧内部キー "result" → "output"（Output Entity 意味）
  result: "output",
});

/**
 * localStorage から読んだ mcpServers を正規化する。
 * - stdio / remote の discriminated union に整える
 * - type 欠落の旧フラット形式（{url, transport}）は remote にマイグレーション
 * - 不正なエントリ（command も url も無い等）は捨てる
 */
function normalizeMcpServers(raw: unknown): McpServerEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: McpServerEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    const id = typeof s.id === "string" && s.id ? s.id : crypto.randomUUID();
    const enabled = s.enabled !== false;

    // stdio: command が必須
    if (s.type === "stdio") {
      if (typeof s.command !== "string" || !s.command.trim()) continue;
      const args = Array.isArray(s.args) ? s.args.filter((a): a is string => typeof a === "string") : [];
      const env =
        s.env && typeof s.env === "object" && !Array.isArray(s.env)
          ? Object.fromEntries(
              Object.entries(s.env as Record<string, unknown>).filter(
                (e): e is [string, string] => typeof e[1] === "string",
              ),
            )
          : undefined;
      out.push({
        type: "stdio",
        id,
        name: typeof s.name === "string" && s.name.trim() ? s.name : s.command,
        command: s.command,
        args,
        env: env && Object.keys(env).length > 0 ? env : undefined,
        ...(typeof s.cwd === "string" && s.cwd.trim() ? { cwd: s.cwd.trim() } : {}),
        enabled,
        ...(s.skipApproval === true ? { skipApproval: true } : {}),
      });
      continue;
    }

    // remote（明示 type="remote" or 旧フラット形式）: url が必須
    if (typeof s.url !== "string" || !s.url.trim()) continue;
    const url = s.url;
    const transport: McpTransport =
      s.transport === "streamable-http" || s.transport === "sse" ? s.transport : detectMcpTransport(url);
    let fallbackName = url;
    try {
      fallbackName = new URL(url).host;
    } catch {
      /* URL でなければ url 文字列をそのまま名前に使う */
    }
    out.push({
      type: "remote",
      id,
      name: typeof s.name === "string" && (s.name as string).trim() ? (s.name as string) : fallbackName,
      url,
      transport,
      apiKey: typeof s.apiKey === "string" && s.apiKey ? s.apiKey : undefined,
      headers: toStringRecord(s.headers),
      enabled,
      ...remoteApprovalFields(s, url),
    });
  }
  return out;
}

/**
 * remote サーバーの確認の免除まわり（skipApproval / approvalFreeTools）を読み込む。
 * 以前の版は厳選一覧のサーバーを skipApproval: true（サーバー丸ごと免除）で保存していた。
 * approvalFreeTools を持たないそれは、一覧の定義（検索の道具だけ免除）に読み替える。
 * approvalFreeTools を持つものの skipApproval は、利用者が「今後確認しない」と選んだものなのでそのまま残す
 */
function remoteApprovalFields(
  s: Record<string, unknown>,
  url: string,
): { skipApproval?: true; approvalFreeTools?: string[] } {
  const own = Array.isArray(s.approvalFreeTools)
    ? s.approvalFreeTools.filter((t): t is string => typeof t === "string" && t !== "")
    : [];
  if (own.length > 0) {
    return { ...(s.skipApproval === true ? { skipApproval: true as const } : {}), approvalFreeTools: own };
  }
  if (s.skipApproval === true) {
    const curated = curatedApprovalFreeToolsForUrl(url);
    if (curated) return { approvalFreeTools: curated };
    return { skipApproval: true };
  }
  return {};
}

/** localStorage から読んだ savedRegistries を正規化する（url 必須・dedup） */
function normalizeSavedRegistries(raw: unknown): SavedRegistry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SavedRegistry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    if (typeof s.url !== "string" || !s.url.trim()) continue;
    const url = s.url.replace(/(?<!\/)\/+$/, "");
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({
      id: typeof s.id === "string" && s.id ? s.id : crypto.randomUUID(),
      url,
      apiKey: typeof s.apiKey === "string" && s.apiKey ? s.apiKey : undefined,
    });
  }
  return out;
}

function migrateCustomLabels(customLabels: CustomLabels | undefined): CustomLabels {
  if (!customLabels) return {};
  const next: CustomLabels = {};
  for (const [key, value] of Object.entries(customLabels)) {
    const normalized = LEGACY_LABEL_KEY_MAP[key] ?? key;
    ownSet(next, normalized, value);
  }
  return next;
}

/**
 * localStorage から設定を読み込む。
 * 見本モード（?demo=）では、知見・洞察の表示を ON に倒した値を返す（保存はしない）。
 * 見本の束には知見と洞察が入っているので、初回起動の既定（OFF）のままだと見せたいものが隠れる
 */
type ModelTierFields = Pick<Settings, "model" | "chatSynthesisModel" | "insightModel"> & {
  meetingAiModel: string;
  standardModel: string;
  preciseModel: string;
  modelTiersV1: boolean;
};

/**
 * モデルの割り当てを「機能ごと」から「難しさ別の 3 段」に移し替える（v0.125、1 回だけ）。
 *
 * 移し替えの前後で、各機能が実際に使うモデルが変わらないことを優先する
 * （利用者の知らないうちに使うモデルを入れ替えない）:
 * - 軽い処理（点検・出典照合・トピックの統合）は旧チャットモデルで動いていた → 新しいデフォルトにする
 * - 標準の処理（ナレッジ化・翻訳・トピック）は旧デフォルトで動いていた → 違えば標準の段に置く
 * - 精密な処理のうち洞察は旧洞察モデル（→ チャット → デフォルト）で動いていた → 決めてあれば精密の段に置く。
 *   手順の抽出・計画は旧デフォルトだったので、洞察モデルを決めていた人だけ、ここが洞察モデルに変わる
 *   洞察モデルを空欄にしていた人の洞察は、旧チャットモデルから旧デフォルトに変わる（洞察を
 *   チャットに落とさないと決めた 2026-11-08 の判断どおり。精密の段は 1 つなので、手順と洞察を両方は保てない）
 * - 清書と要約は旧チャットモデルに落ちていた → 専用の欄があるので、使うモデルが変わる人だけ元のモデルを書き込む
 * - 世界照合は旧チャットモデルで動いていた → 新しいデフォルト（＝旧チャット）なので変わらない
 * 旧チャットモデルの上書きは、新しいデフォルトに吸収したので空にする（チャットの使うモデルは同じ）。
 */
export function migrateModelTiers(f: ModelTierFields): ModelTierFields {
  if (f.modelTiersV1) return f;
  const oldDefault = f.model;
  const light = f.chatSynthesisModel || oldDefault;
  const standard = f.standardModel || (oldDefault !== light ? oldDefault : "");
  const precise = f.preciseModel || f.insightModel || "";
  // 清書と要約: 旧は 専用 → チャット → デフォルト。新は 専用 → 精密 → 標準 → デフォルト
  const meetingOld = f.meetingAiModel || light;
  const meetingNew = f.meetingAiModel || precise || standard || light;
  const meeting = meetingOld !== meetingNew ? meetingOld : f.meetingAiModel;
  return {
    model: light,
    chatSynthesisModel: "",
    insightModel: "",
    standardModel: standard,
    preciseModel: precise,
    meetingAiModel: meeting,
    modelTiersV1: true,
  };
}

export type ModelByFeatureFields = {
  model: string;
  standardModel: string;
  preciseModel: string;
  meetingAiModel: string;
  chatModel: string;
  standardTierEnabled: boolean;
  preciseTierEnabled: boolean;
  meetingAiEnabled: boolean;
  /** 関連メモを AI にも探してもらうか（自動で送るので、高度をオフにしていた人はオフで引き継ぐ） */
  memoConnectionsAi: boolean;
  agenticSearch: boolean;
  insights: boolean;
  /** 素材の画像を AI で読むときのモデル（空なら資料から作るモデル）。引き継ぎで書くのは下の 1 つの場合だけ */
  imageReadModel?: string;
  modelByFeatureV1: boolean;
};

/**
 * モデルの割り当てを「難しさ別の 3 段」から「基本のモデル ＋ 機能ごとの上書き」に移し替える（1 回だけ）。
 *
 * 3 段のころは、空欄が 高度 → 標準 → 軽い と順に落ちていた。今は、空欄はいつも基本のモデル。
 * 落ち方が変わっても各機能の使うモデルが変わらないよう、落ちた先のモデルを欄に書き込む
 * （利用者の知らないうちに使うモデルを入れ替えない。migrateModelTiers と同じ考え方）:
 * - 資料から作る（翻訳・計画・名寄せ）: 高度の段（→ 標準 → 軽い）で動いていた → 基本と違えばその名前を書く。
 *   高度の段をオフにしていた人の翻訳は標準の段で動いていたので、標準のモデルを書く
 * - 音声ノートの清書と要約: 専用 → 高度（→ 標準 → 軽い）だった → 専用が空で、落ちた先が基本と違えば書く
 * - 高度の段のスイッチは、清書と要約・じっくり調べる・洞察も止めていた。オフにしていた人は、
 *   それぞれのスイッチをオフにして、止めたものが黙って動き出さないようにする
 * - じっくり調べる: チャットのモデルが空なら高度の段で答えていた。今はチャットのモデル（→ 基本）。
 *   オンにしていて、チャットのモデルが空で、高度の段が基本と違う人は、チャットのモデルにその名前を書く
 *   （じっくり調べる回答のモデルを保つ。ふつうの回答も同じモデルに変わる）
 *
 * - 画像を AI で読む（紙の書き込み・素材の「AI で文字にする」・入れた画像を自動で読む設定）は、段のスイッチを見ずに
 *   高度の段のモデルで読んでいた。高度だけオフにしていた人は、資料から作る欄が標準のモデルに替わるので、
 *   素材を読むモデルの欄が空なら、読んでいたモデルの名前をそこに書く（自動で送る先を黙って入れ替えない）
 *
 * 保てないもの（1 つの欄に 2 つのモデルは入らない）:
 * - 上の場合の、紙の書き込みを読む画面（専用の欄が無い）。資料から作るモデルで読むように変わる
 * - 手順の抽出は標準の段で動いていた。今は翻訳・計画と同じ欄なので、標準と高度に別々のモデルを選んでいた人は、
 *   手順の抽出が高度の段のモデルに変わる
 * - 高度の段だけオフにしていた人は、翻訳・手順の抽出が見えていた。それを残すので、計画も見えるようになる
 */
export function migrateModelByFeature(f: ModelByFeatureFields): ModelByFeatureFields {
  if (f.modelByFeatureV1) return f;
  const base = f.model;
  const standard = f.standardModel || base;
  const precise = f.preciseModel || standard;
  const diff = (name: string) => (name !== base ? name : "");
  // 高度だけオフの人は、翻訳と手順の抽出が標準のモデルで動いていたので、そのモデルを引き継ぐ。
  // 両方オフの人は何も動いていなかったので、選んであった高度のモデル名を残す（オンに戻したときのため）
  const documents = f.preciseTierEnabled || !f.standardTierEnabled ? diff(precise) : diff(standard);
  const keepAgenticModel = f.preciseTierEnabled && f.agenticSearch && !f.chatModel && precise !== base;
  // 画像を読むときの最初の候補は、これまで高度の段のモデル、これからは資料から作る欄（空なら基本）
  const imageRead = f.imageReadModel || (precise !== (documents || base) ? precise : "");
  return {
    model: base,
    standardModel: f.standardModel,
    preciseModel: documents,
    meetingAiModel: f.meetingAiModel || diff(precise),
    chatModel: keepAgenticModel ? precise : f.chatModel,
    standardTierEnabled: f.standardTierEnabled,
    // 翻訳・手順の抽出は、どちらかの段がオンなら見えていた
    preciseTierEnabled: f.preciseTierEnabled || f.standardTierEnabled,
    meetingAiEnabled: f.meetingAiEnabled && f.preciseTierEnabled,
    memoConnectionsAi: f.memoConnectionsAi && f.preciseTierEnabled,
    agenticSearch: f.agenticSearch && f.preciseTierEnabled,
    insights: f.insights && f.preciseTierEnabled,
    ...(imageRead ? { imageReadModel: imageRead } : {}),
    modelByFeatureV1: true,
  };
}

export function loadSettings(): Settings {
  const s = loadStoredSettings();
  if (!isDemoMode()) return s;
  return {
    ...s,
    features: { ...s.features, claims: true, insights: true } as FeatureFlags,
  };
}

/**
 * 文字列・数・真偽・並びの欄の型が違う控えは、その欄を捨てて既定値で読む。
 * 欄ごとの整えは後ろにもあるので、ここは既定値の型と合わないものだけを落とす
 */
function dropMistypedSettings(parsed: unknown): void {
  if (!isPlainObject(parsed)) return;
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    const value = parsed[key];
    if (value !== undefined && typeof fallback !== "object" && typeof value !== typeof fallback) delete parsed[key];
  }
  if (parsed.meetingAutoDownloadDeclined !== undefined && !Array.isArray(parsed.meetingAutoDownloadDeclined)) {
    delete parsed.meetingAutoDownloadDeclined;
  }
  if (parsed.disabledTools !== undefined) {
    const tools = strArray(parsed.disabledTools);
    if (tools === undefined) delete parsed.disabledTools;
    else parsed.disabledTools = tools;
  }
  if (parsed.termMentionsMuted !== undefined) {
    const muted = parsed.termMentionsMuted;
    if (!Array.isArray(muted)) delete parsed.termMentionsMuted;
    else {
      parsed.termMentionsMuted = muted
        .flatMap((v: unknown) =>
          isPlainObject(v) && typeof v.id === "string" && typeof v.title === "string"
            ? [{ id: v.id, title: v.title }]
            : [],
        )
        .slice(-TERM_MENTIONS_MUTED_MAX);
    }
  }
}

/** 「印を付けない語」の 1 件（title は外したときの題） */
export type MutedTerm = { id: string; title: string };

/** 「印を付けない語」の上限。超えたら古いものから捨てる */
export const TERM_MENTIONS_MUTED_MAX = 500;

function loadStoredSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<Settings> & { font?: string; synthesisModel?: string };
    dropMistypedSettings(parsed);
    // 会議モデルの既定は、未保存（新規ユーザー）なら large-v3-turbo、保存済みで項目だけ無い人は旧既定の small
    // （勝手に 574 MB の取得を促さない）
    // 旧 `synthesisModel` を `chatSynthesisModel` に吸収（一回限りのマイグレーション）。
    // 新キーが既に書かれていればそれを優先する。
    const migratedChatSynth =
      typeof parsed.chatSynthesisModel === "string"
        ? parsed.chatSynthesisModel
        : typeof parsed.synthesisModel === "string"
          ? parsed.synthesisModel
          : "";
    // 旧 `font` フィールドを latinFont / jpFont に振り分ける（一回限りのマイグレーション）
    const legacyFont = typeof parsed.font === "string" ? parsed.font : "";
    // 旧 latinFont = "inter" は新デフォルト（""）と等価なので丸める。
    // それ以外で LATIN_FONTS に該当しない値は ""（デフォルト）にフォールバック。
    const rawLatin = parsed.latinFont as string | undefined;
    const migratedLatin: LatinFont = rawLatin !== undefined
      ? (rawLatin === "inter" ? ""
        : (LATIN_FONTS as readonly string[]).includes(rawLatin) ? (rawLatin as LatinFont)
        : "")
      : (legacyFont === "lexend" ? "lexend"
        : legacyFont === "inter" ? ""
        : "");
    const migratedJp: JpFont = parsed.jpFont !== undefined
      ? (JP_FONTS.includes(parsed.jpFont) ? parsed.jpFont : "")
      : (legacyFont === "biz-udp" ? "biz-udp" : "");
    // 読みやすさ（色）。未知の値は ""（デフォルト）にフォールバック
    const migratedColorMode: ColorMode =
      parsed.colorMode !== undefined && COLOR_MODES.includes(parsed.colorMode) ? parsed.colorMode : "";
    const exp = (parsed as { experimental?: Partial<ExperimentalSettings> }).experimental;
    const feat = (parsed as { features?: Partial<FeatureFlags> }).features;
    // 旧来の専用 registryUrl 設定を、記憶レジストリ（savedRegistries）へマイグレーションする。
    // これは接続先ではなく「候補をブラウズする元」。同 URL が無ければ追加し registryUrl は空に倒す。
    const savedRegistries = normalizeSavedRegistries(parsed.savedRegistries);
    const legacyRegistryUrl = typeof parsed.registryUrl === "string" ? parsed.registryUrl.trim().replace(/(?<!\/)\/+$/, "") : "";
    if (legacyRegistryUrl && !savedRegistries.some((r) => r.url === legacyRegistryUrl)) {
      savedRegistries.unshift({ id: crypto.randomUUID(), url: legacyRegistryUrl });
    }
    const tiers = migrateModelTiers({
      model: typeof parsed.model === "string" ? parsed.model : "",
      chatSynthesisModel: migratedChatSynth,
      insightModel: typeof parsed.insightModel === "string" ? parsed.insightModel : "",
      meetingAiModel: typeof parsed.meetingAiModel === "string" ? parsed.meetingAiModel : "",
      standardModel: typeof parsed.standardModel === "string" ? parsed.standardModel : "",
      preciseModel: typeof parsed.preciseModel === "string" ? parsed.preciseModel : "",
      modelTiersV1: parsed.modelTiersV1 === true,
    });
    // 知見・洞察の読み方（下の features と同じ規則）。洞察は、高度の段をオフにしていた人ではオフにして引き継ぐ
    const claimsOptIn = (parsed as { claimsOptInV1?: unknown }).claimsOptInV1 === true;
    const claimsValue = claimsOptIn && feat?.claims === true;
    const byFeature = migrateModelByFeature({
      model: tiers.model,
      standardModel: tiers.standardModel,
      preciseModel: tiers.preciseModel,
      meetingAiModel: tiers.meetingAiModel,
      chatModel: typeof parsed.chatModel === "string" ? parsed.chatModel : "",
      standardTierEnabled: parsed.standardTierEnabled !== false,
      preciseTierEnabled: parsed.preciseTierEnabled !== false,
      meetingAiEnabled: parsed.meetingAiEnabled !== false,
      memoConnectionsAi: parsed.memoConnectionsAi !== false,
      agenticSearch: exp?.agenticSearch === true,
      insights: claimsValue && feat?.insights === true,
      imageReadModel: typeof parsed.imageReadModel === "string" ? parsed.imageReadModel : "",
      modelByFeatureV1: parsed.modelByFeatureV1 === true,
    });
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      ...tiers,
      model: byFeature.model,
      standardModel: byFeature.standardModel,
      preciseModel: byFeature.preciseModel,
      chatModel: byFeature.chatModel,
      modelByFeatureV1: true,
      standardTierEnabled: byFeature.standardTierEnabled,
      preciseTierEnabled: byFeature.preciseTierEnabled,
      meetingAiEnabled: byFeature.meetingAiEnabled,
      registryUrl: "", // savedRegistries へ移行済み。専用フィールドは使わない
      customLabels: migrateCustomLabels(parsed.customLabels),
      mcpServers: normalizeMcpServers(parsed.mcpServers),
      savedRegistries,
      latinFont: migratedLatin,
      jpFont: migratedJp,
      colorMode: migratedColorMode,
      theme: parsed.theme !== undefined && THEME_SETTINGS.includes(parsed.theme) ? parsed.theme : "",
      chatSynthesisModel: tiers.chatSynthesisModel,
      asterism: normalizeAsterismSettings((parsed as { asterism?: unknown }).asterism),
      experimental: {
        atomLayer: typeof exp?.atomLayer === "boolean" ? exp.atomLayer : false,
        // Synthesis は Atom 依存のため、atomLayer OFF なら強制的に OFF とする
        synthesis: typeof exp?.synthesis === "boolean" && exp?.atomLayer === true ? exp.synthesis : false,
        autoGrounding: typeof exp?.autoGrounding === "boolean" ? exp.autoGrounding : false,
        autoSourceCheck: typeof exp?.autoSourceCheck === "boolean" ? exp.autoSourceCheck : false,
        agenticSearch: byFeature.agenticSearch,
        // 無いときはモデルで決める。画面に出さないので、本人が入れたときだけ持ち越す
        ...(typeof exp?.topicExtractOnce === "boolean" ? { topicExtractOnce: exp.topicExtractOnce } : {}),
      },
      // ここに来るのは保存済み設定が存在するケース（raw が無ければ関数の先頭で
      // DEFAULT_SETTINGS を返しており、その features は false/false/false）。
      // 保存済み設定はあるが features キー自体が無い場合（この版より前から使っている
      // ユーザー）は既定 true にする — typeof ガードなので undefined は true 側に倒れる
      // （autoUpdateCheck と同じパターン）。features があればその値に従う。
      // claims が OFF のときは insights を常に false に倒す（洞察は知見から作るため。
      // 2026-09-17 決定）。claims / insights はこの規則から外れる: 目印 claimsOptInV1 の
      // 無い設定では、true が残っていても OFF として読む。以前の版は既定の true を
      // そのまま保存していて、本人が選んだ ON と見分けられないため（2026-12-17 決定）。
      features: (() => {
        const insightsValue = byFeature.insights;
        return {
          claims: claimsValue,
          insights: claimsValue ? insightsValue : false,
          worldGrounding: typeof feat?.worldGrounding === "boolean" ? feat.worldGrounding : true,
          // autoFullCheck だけは「キーが無い＝既存ユーザー」でも false に倒す。他の 3 フラグの
          // 既定 true は「既存ユーザーの挙動を変えない」ための向きだが、自動フル点検は
          // これまで走っていなかった処理（#967 で止めた AI 呼び出し）なので、true に倒すと
          // 既存ユーザーの費用が黙って増える。オプトインにする（2026-09-18）。
          autoFullCheck: typeof feat?.autoFullCheck === "boolean" ? feat.autoFullCheck : false,
          // asterism も autoFullCheck と同じオプトイン型（キーが無い既存ユーザーも false）
          asterism: typeof feat?.asterism === "boolean" ? feat.asterism : false,
          // sourceSummaries も同じオプトイン型（取り込みの AI 呼び出しが増えるため）
          sourceSummaries: typeof feat?.sourceSummaries === "boolean" ? feat.sourceSummaries : false,
          // termMentions もオプトイン型（試作機能。欄の無い保存済み設定は false）
          termMentions: typeof feat?.termMentions === "boolean" ? feat.termMentions : false,
        };
      })(),
      atomizeIngestBudget: normalizeAtomizeIngestBudget(parsed.atomizeIngestBudget),
      // boolean 以外（壊れた値）は undefined（未確定）に倒す。起動時に判定して確定する。
      enableProvLabels:
        typeof parsed.enableProvLabels === "boolean" ? parsed.enableProvLabels : undefined,
      // 未保存・壊れた値は既定 ON に倒す（更新はセキュリティ修正の配信経路でもあるため）
      autoUpdateCheck:
        typeof parsed.autoUpdateCheck === "boolean" ? parsed.autoUpdateCheck : true,
      autoUpdateInstall:
        typeof parsed.autoUpdateInstall === "boolean" ? parsed.autoUpdateInstall : true,
      // 未保存・壊れた値は既定 OFF（＝読み込まない）に倒す。ここを true に倒すと、
      // 設定が壊れているだけで本文の外部 URL へ接続してしまう。
      allowRemoteContent:
        typeof parsed.allowRemoteContent === "boolean" ? parsed.allowRemoteContent : false,
      // 未保存・壊れた値は既定 OFF（標準の幅）に倒す
      newNotesOnA4: parsed.newNotesOnA4 === true,
      // false と明示されたときだけ OFF（未保存・壊れた値は ON のまま。項目自体を足さない）
      ...(parsed.panelOriginEnabled === false ? { panelOriginEnabled: false } : {}),
      // 会議の文字起こし: 未保存は turbo、保存済みで項目が無い・壊れた値は small（旧既定）。言語 auto・ライブ ON
      meetingModelSize: MEETING_MODEL_SIZES.includes(parsed.meetingModelSize as MeetingModelSize)
        ? (parsed.meetingModelSize as MeetingModelSize)
        : "small",
      meetingVocabulary: typeof parsed.meetingVocabulary === "string" ? parsed.meetingVocabulary : "",
      meetingAiModel: byFeature.meetingAiModel,
      meetingMaskTerms: typeof parsed.meetingMaskTerms === "string" ? parsed.meetingMaskTerms : "",
      meetingLanguage: MEETING_LANGUAGES.includes(parsed.meetingLanguage as MeetingLanguage)
        ? (parsed.meetingLanguage as MeetingLanguage)
        : "auto",
      ...(Array.isArray(parsed.meetingAutoDownloadDeclined) &&
      parsed.meetingAutoDownloadDeclined.some((x) => MEETING_MODEL_SIZES.includes(x))
        ? {
            meetingAutoDownloadDeclined: MEETING_MODEL_SIZES.filter((x) =>
              (parsed.meetingAutoDownloadDeclined as unknown[]).includes(x),
            ),
          }
        : {}),
      meetingLiveTranscribe:
        typeof parsed.meetingLiveTranscribe === "boolean" ? parsed.meetingLiveTranscribe : true,
      // オフだけを持つ（未設定・壊れた値はオン）
      ...(parsed.ocrNativeEnabled === false ? { ocrNativeEnabled: false } : {}),
      // オンだけを持つ（未設定・壊れた値はオフ。黙って画像を外へ送らない）
      ...(parsed.aiImageRead === true ? { aiImageRead: true } : {}),
      ...(byFeature.imageReadModel ? { imageReadModel: byFeature.imageReadModel } : {}),
      ...(parsed.voiceWritingAi === false ? { voiceWritingAi: false } : {}),
      ...(byFeature.memoConnectionsAi ? {} : { memoConnectionsAi: false }),
      ...(parsed.autoOpenStepPanel === false ? { autoOpenStepPanel: false } : {}),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** localStorage に設定を保存する */
export function saveSettings(settings: Settings): void {
  // ここへ来る features は loadSettings を通った値か、設定画面で本人が選んだ値なので、目印を付ける
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...settings, claimsOptInV1: true }));
  // 設定の写し（MCP 向け feature-flags）など、保存を拾いたい側への通知
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SETTINGS_SAVED_EVENT));
}

/**
 * MCP サーバーの登録だけを保存する。ほかの項目は保存済みの値のまま変えない。
 * MCP の登録は一覧の変化を拾って書くので、ほかの項目に触れないこの口を使う。
 * 追加・編集・削除・切り替えはその場で保存する。
 */
export function saveMcpServers(servers: McpServerEntry[]): void {
  // 保存済みの JSON をそのまま使い、mcpServers だけを差し替える（読み込み時の移行や既定値の補完を書き戻さない）
  let current: Record<string, unknown> = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) current = parsed as Record<string, unknown>;
  } catch {
    // 壊れた JSON は、通常の読み込みと同じく既定値から始める
    current = { ...DEFAULT_SETTINGS };
  }
  if (Object.keys(current).length === 0) current = { ...DEFAULT_SETTINGS };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, mcpServers: servers }));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SETTINGS_SAVED_EVENT));
}

/** saveSettings の後に window へ送るイベント名 */
export const SETTINGS_SAVED_EVENT = "graphium:settings-saved";

// ── モデルの改名・削除への追従 ──
// 設定はモデルを表示名で覚えている（保存形式は名前のまま変えない）。名前が変わったり
// モデルが消えたりすると古い名前が残り、デスクトップ版はサーバーに断られ、Web 版は
// 黙って先頭のモデルに置き換わっていた。設定画面での改名・削除のときに、ここで追従させる。

/** モデルを表示名で覚えている設定の項目（ここに挙げたものだけ） */
export const MODEL_NAME_SETTING_KEYS = [
  "model",
  "standardModel",
  "preciseModel",
  "chatModel",
  "chatSynthesisModel",
  "embeddingModel",
  "groundingModel",
  "insightModel",
  "meetingAiModel",
  "imageReadModel",
] as const satisfies readonly (keyof Settings)[];

/**
 * 1 項目ぶん、モデルの改名に追従させた値を返す（oldName を覚えていれば newName に）。
 * 名前が重なるときは変えない — 使うモデルが黙って入れ替わるため:
 * - 同じ名前（oldName）のモデルがほかにも残っている: 設定はそのモデルを指し続けている
 * - 新しい名前（newName）がほかのモデルと同じ: 書き換えると、名前で引いたときに先に
 *   並ぶほうのモデルが使われる。書き換えずに残し、「（見つかりません）」として選び直してもらう
 */
export function followModelRename(
  value: string,
  oldName: string,
  newName: string,
  otherModelNames: readonly string[],
): string {
  if (!oldName || !newName || value !== oldName) return value;
  if (otherModelNames.includes(oldName) || otherModelNames.includes(newName)) return value;
  return newName;
}

/**
 * 1 項目ぶん、モデルの削除に追従させた値を返す。削除したモデルを覚えていれば空
 * （その項目の既定 — 「サーバーデフォルト」「デフォルトモデルと同じ」など）に戻す。
 * 同じ名前のモデルがほかにも残っていれば変えない。
 */
export function followModelDeletion(
  value: string,
  deletedName: string,
  otherModelNames: readonly string[],
): string {
  if (!deletedName || value !== deletedName || otherModelNames.includes(deletedName)) return value;
  return "";
}

/** 設定のモデル名 5 項目に fn を当てる。1 つも変わらなければ同じオブジェクトを返す */
export function mapModelNameSettings(settings: Settings, fn: (value: string) => string): Settings {
  let next: Settings | null = null;
  for (const key of MODEL_NAME_SETTING_KEYS) {
    const value = settings[key] ?? "";
    const mapped = fn(value);
    if (mapped !== value) {
      next ??= { ...settings };
      next[key] = mapped;
    }
  }
  return next ?? settings;
}

/**
 * 選択欄の一覧に無い名前か（改名・削除のあとで残った古い名前）。一覧を読めていない
 * （読み込み中・失敗 = null、1 件も無い）ときは判定しない — 空の一覧を理由に全部を
 * 「見つからない」と扱うと、保存で設定を消してしまう。
 */
export function isMissingModelName(value: string, availableNames: readonly string[] | null): boolean {
  return !!value && availableNames !== null && availableNames.length > 0 && !availableNames.includes(value);
}

/**
 * 埋め込みモデルの選択欄だけの追加判定。名前は一覧に実在するが、埋め込みに使える
 * プロバイダー（OpenAI / OpenAI 互換）ではないモデル名か（手で編集した設定など）。
 * - isMissingModelName が「見つからない」と判定する名前は対象外（その表示を優先する）。
 * - 一覧を読めていない（embeddingCapableNames === null）ときは判定しない。
 * - isMissingModelName と違い、embeddingCapableNames が 0 件でも判定する。埋め込みに
 *   使えるモデルを 1 つも登録していない利用者（Anthropic だけ登録、等）でも、この判定は
 *   働く必要があるため（「一覧を読めたか」と「該当件数」は別の軸）。
 */
export function isUnsupportedEmbeddingModelName(
  value: string,
  embeddingCapableNames: readonly string[] | null,
  availableNames: readonly string[] | null,
): boolean {
  if (!value) return false;
  // "local:<name>"（このパソコンで動くモデル）は一覧のモデルではないので判定しない
  if (value.startsWith("local:")) return false;
  if (isMissingModelName(value, availableNames)) return false;
  if (embeddingCapableNames === null) return false;
  return !embeddingCapableNames.includes(value);
}

/** 選択中のモデル名を取得する（空文字 = サーバーデフォルト） */
export function getSelectedModel(): string {
  return loadSettings().model;
}

/** 無効にしたツール名リストを取得する */
export function getDisabledTools(): string[] {
  return loadSettings().disabledTools;
}

/** Crucible Registry URL を取得する（空文字 = バックエンドのデフォルト） */
export function getRegistryUrl(): string {
  return loadSettings().registryUrl;
}

/** ユーザーが直接登録した MCP サーバー一覧を取得する */
export function getMcpServers(): McpServerEntry[] {
  return loadSettings().mcpServers ?? [];
}

/** AI チャットで接続すべき有効な MCP サーバー一覧を取得する（enabled かつ接続先が有効） */
export function getEnabledMcpServers(): McpServerEntry[] {
  return getMcpServers().filter(
    (s) => s.enabled && (s.type === "stdio" ? s.command.trim() : s.url.trim()),
  );
}

/**
 * 名前で選んだ MCP サーバーの「実行前に確認しない」を切り替えて保存する。
 * チャットの確認ダイアログの「このサーバーは今後確認しない」から呼ぶ
 */
export function setMcpServerSkipApproval(name: string, skip: boolean): void {
  const settings = loadSettings();
  const servers = settings.mcpServers ?? [];
  if (!servers.some((s) => s.name === name)) return;
  saveSettings({
    ...settings,
    mcpServers: servers.map((s) => {
      if (s.name !== name) return s;
      const { skipApproval: _drop, ...rest } = s;
      return skip ? { ...rest, skipApproval: true } : rest;
    }) as McpServerEntry[],
  });
}

/** 記憶した Crucible Registry 一覧を取得する */
export function getSavedRegistries(): SavedRegistry[] {
  return loadSettings().savedRegistries ?? [];
}

/** コアラベルのカスタム表示名を取得する */
export function getCustomLabels(): CustomLabels {
  return loadSettings().customLabels;
}

/** Embedding 用モデル名を取得する（空文字 = チャットモデルと同じ） */
export function getEmbeddingModel(): string {
  return loadSettings().embeddingModel;
}

/** AI チャットの回答に選んだモデル名（空文字 = デフォルトモデルと同じ。設定 → AI → チャット） */
export function getChatModel(): string {
  return loadSettings().chatModel ?? "";
}

/**
 * AI チャット（回答・回答の書き直し）の LLMModelConfig。チャットのモデルを選んでいればそれ、
 * 空ならデフォルトモデル（軽い処理の段）。
 * v0.125.1 で「機能ごとに変える」のチャットモデルを外した（2026-11-07 の測定で、ノートから答える
 * 回答は 10B 級でも 10/10）が、一緒に考える会話には賢いモデルを使いたいので、選べる欄を戻した。
 * 古い設定に `chatSynthesisModel` が残っていても読まない（今の欄は `chatModel`）。
 * 名前があるのに一覧に見つからない（改名・削除後の古い名前）ときは、黙って回さず undefined。
 * 題付けはこの関数を使わない（軽い処理のまま、デフォルトモデル）
 */
export function getChatSynthesisLLMModel(): LLMModelConfig | undefined {
  const name = getChatModel();
  if (!name) return getDefaultLLMModel();
  return getLLMModels().find((m) => m.name === name);
}

/** AI チャットのモデル名（body.model 用）。チャットのモデル → デフォルトモデル名 */
export function getChatSynthesisModelName(): string {
  return getChatModel() || getSelectedModel() || "";
}

/** 「じっくり調べてから答える」で答えるモデル名。ふつうの回答と同じで、チャットのモデル（→ 基本のモデル）。
 *  「チャットはチャットのモデルで答える」を 1 つの決まりにする（3 段のころは、空なら高度の段で答えていた） */
export function getAgenticSearchModelName(): string {
  return getChatSynthesisModelName();
}

/** 「じっくり調べてから答える」の LLMModelConfig（Web 版のヘッダー用） */
export function getAgenticSearchLLMModel(): LLMModelConfig | undefined {
  return getChatSynthesisLLMModel();
}

/*
 * 以下の「標準」「精密」は 3 段のころの名前。今は機能のまとまりを指す:
 *   標準（standard）= ナレッジ化／精密（precise）= 資料から作る（翻訳・手順の抽出と名寄せ・計画・紙の書き込み）と洞察
 * どちらも、空欄なら基本のモデルで動く。
 */

/** ナレッジ化（取り込みからトピックのページを書く・改訂・種類の付与）のモデル名（空文字 = 基本と同じ） */
export function getStandardModel(): string {
  return loadSettings().standardModel ?? "";
}

/** 標準の処理に使うモデル名（body.model 用）。空ならデフォルトモデル名 */
export function getStandardModelName(): string {
  return getStandardModel() || getSelectedModel() || "";
}

/** 標準の処理の LLMModelConfig（Web 版のヘッダー用）。空なら default。
 *  名前があるのに一覧に見つからない（改名・削除後の古い名前）ときは、黙って回さず undefined */
export function getStandardLLMModel(): LLMModelConfig | undefined {
  const name = getStandardModel();
  if (!name) return getDefaultLLMModel();
  return getLLMModels().find((m) => m.name === name);
}

/** 資料から作る機能（翻訳・手順の抽出と名寄せ・計画とその根拠の確認）と洞察のモデル名（空文字 = 基本と同じ） */
export function getPreciseModel(): string {
  return loadSettings().preciseModel ?? "";
}

/** 資料から作る機能に使うモデル名（body.model 用）。空なら基本のモデル名（標準の欄は挟まない） */
export function getPreciseModelName(): string {
  return getPreciseModel() || getSelectedModel() || "";
}

/** 資料から作る機能の LLMModelConfig。空なら default。名前があって一覧に無ければ undefined */
export function getPreciseLLMModel(): LLMModelConfig | undefined {
  const name = getPreciseModel();
  if (!name) return getDefaultLLMModel();
  return getLLMModels().find((m) => m.name === name);
}

/*
 * 手順の抽出と翻訳は、どちらも「資料から作る」のまとまり。同じスイッチ（isPreciseTierEnabled）と同じモデルで動く。
 * 3 段のころは、手順の抽出が標準の段・翻訳が高度の段で、片方の段がオフなら他方の段で動いていた
 * （2026-11-14 の測定で段をまたいで移したため）。呼び出し側を変えないよう、関数は残してある。
 */

/** 手順の抽出（URL・PDF・Word → 手順ノート）を画面に出すか */
export function isProcedureExtractionEnabled(): boolean {
  return isPreciseTierEnabled();
}

/** 手順の抽出のモデル名（body.model 用）。資料から作る機能のモデル（→ 基本） */
export function getProcedureModelName(): string {
  return getPreciseModelName();
}

/** 手順の抽出の LLMModelConfig（Web 版のヘッダー用）。名前があって一覧に無ければ undefined */
export function getProcedureLLMModel(): LLMModelConfig | undefined {
  return getPreciseLLMModel();
}

/** 翻訳（PDF・URL）を画面に出すか */
export function isTranslateEnabled(): boolean {
  return isPreciseTierEnabled();
}

/** 翻訳のモデル名（body.model 用）。資料から作る機能のモデル（→ 基本） */
export function getTranslateModelName(): string {
  return getPreciseModelName();
}

/** 翻訳の LLMModelConfig（Web 版のヘッダー用）。名前があって一覧に無ければ undefined */
export function getTranslateLLMModel(): LLMModelConfig | undefined {
  return getPreciseLLMModel();
}

/** 世界照合（一般知識での照合）のモデル。v0.125 からは軽い処理として、いつもデフォルトモデルを使う
 *  （専用の選択欄は外した。2026-11-07 の測定で 30B 級も上位のクラウドと同じ 15/16）。
 *  `groundingModel` は古い設定に残っていても読まない */
export function getGroundingLLMModel(): LLMModelConfig | undefined {
  return getDefaultLLMModel();
}

/** 世界照合のモデル名（body.model 用）。デフォルトモデル名 */
export function getGroundingModelName(): string {
  return getSelectedModel() || "";
}

/** Embedding 用の LLMModelConfig を取得する。
 *  embeddingModel 設定が空の場合は default にフォールバック（embeddings が動かない場合あり）。
 *  名前があるのに一覧に見つからない（改名・削除後の古い名前）ときは、default へ黙って
 *  回さず undefined を返す。
 *  Web モードでは `wikiHeaders("embedding")` でこの認証情報をヘッダーに入れる必要がある —
 *  そうしないと resolveModelConfig がデフォルトの chat モデルでヘッダーを上書きしてしまう。
 */
export function getEmbeddingLLMModel(): LLMModelConfig | undefined {
  const embName = getEmbeddingModel();
  if (!embName) return getDefaultLLMModel();
  // "local:<name>"（このパソコンで動くモデル）は API の認証情報を持たない
  if (embName.startsWith("local:")) return undefined;
  return getLLMModels().find((m) => m.name === embName);
}

// AI モデルが 1 件以上登録されているかのキャッシュ。
// desktop はサーバーの models.json、web は localStorage が実体で、いずれも非同期に
// 数える必要があるため、起動時チェック（note-app の checkAiReadiness）が結果をここへ
// 書き込み、同期関数の isAgentConfigured() や各 AI アクションのガードが読む。
// 既定 true = 楽観的（起動直後のチェック未了の一瞬に、設定済みユーザーを誤って
// ブロックしないため）。実測で 0 件と判明したときだけ false になる。
let _aiModelsAvailable = true;

/** 起動時 / 設定変更時に、登録モデルの有無を反映する（note-app の checkAiReadiness から呼ぶ）。 */
export function setAiModelsAvailable(hasModels: boolean): void {
  _aiModelsAvailable = hasModels;
}

/** AI が実際に使えるか（モデルが 1 件以上登録されているか）。 */
export function isAgentConfigured(): boolean {
  return _aiModelsAvailable;
}

/**
 * 知見（Claims）層が有効かどうか。
 * 2026-09-17 決定: トピック（Karpathy 方式）を既定の知識層とし、知見・洞察は
 * Graphium 独自の拡張として ON/OFF できるようにした。OFF のとき、取り込みは
 * 知見の抽出（/api/wiki/ingest）を呼ばず、トピック段だけが資料本文から走る。
 * 既存の知見・洞察ページ自体は消さない。画面からは隠す（hiddenKnowledgeKinds）。
 * 既定値の向きは loadSettings 側（どちらも OFF。2026-12-17）にのみ持たせる。
 */
export function isClaimsEnabled(): boolean {
  return isStandardTierEnabled() && loadSettings().features?.claims === true;
}

/**
 * 画面に並べないナレッジの種別（知見を使わない → claim、洞察を使わない → atom）。
 * 一覧・件数・候補・グラフなど「並べて見せる」ところで使う。ページを直接開くこと、
 * チャットの検索、保存・書き出しのデータには使わない（隠すだけで、消さない）。
 */
export function hiddenKnowledgeKinds(features: FeatureFlags | undefined = loadSettings().features): ReadonlySet<WikiKind> {
  const hidden = new Set<WikiKind>();
  if (features?.claims !== true) hidden.add("claim");
  if (features?.claims !== true || features?.insights !== true) hidden.add("atom");
  return hidden;
}

/**
 * 保存済みの設定で知見を使っていたのに、既定の変更（2026-12-17）で今回からオフとして読まれたか。
 * 一度だけ出す案内に使う。保存すると目印が付いて false になる
 */
export function claimsTurnedOffByDefaultChange(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { claimsOptInV1?: unknown; features?: { claims?: unknown } } | null;
    // features が無い設定は、以前の版では既定でオンだった
    return !!parsed && parsed.claimsOptInV1 !== true && parsed.features?.claims !== false;
  } catch {
    return false;
  }
}

/** ナレッジ化を使うか（未保存はオン）。オフのとき、ナレッジ化・トピックの整理を隠す */
export function isStandardTierEnabled(): boolean {
  return loadSettings().standardTierEnabled !== false;
}

/** 資料から作る機能（翻訳・手順の抽出・計画）を使うか（未保存はオン）。オフのとき、それらを隠す */
export function isPreciseTierEnabled(): boolean {
  return loadSettings().preciseTierEnabled !== false;
}

/** 音声ノートで AI を使うか（清書と要約・関連メモ。未保存はオン）。オフのとき、それらを隠し、自動では走らせない */
export function isMeetingAiEnabled(): boolean {
  return loadSettings().meetingAiEnabled !== false;
}

/**
 * Atom レイヤ（洞察）が有効かどうか。
 * 2026-05-27 の design revision で experimental から default に昇格し、以後は
 * features.insights が可視性を持つ（OFF は無効化ではなく UI から隠すだけ）。
 * experimental.atomLayer は死んだフィールドで、ここでは読まない。
 * 知見（features.claims）が OFF のときは常に false（loadSettings のマージで
 * 既に反映済みだが、直接読む箇所のための二重防御としてここでも明示する）。
 * 既定値の向きは loadSettings 側（どちらも OFF。2026-12-17）にのみ持たせる。
 */
export function isAtomLayerEnabled(): boolean {
  const settings = loadSettings();
  return (
    settings.standardTierEnabled !== false &&
    settings.features?.claims === true &&
    settings.features?.insights === true
  );
}

/**
 * 世界照合が有効かどうか。
 * OFF のときは照合ボタン・列・自動照合トグルを UI から隠す。既に照合済みの
 * ノートの結果（grounding.validity）は消さない。
 * 既定値の向きは loadSettings 側（初回起動は OFF、既存ユーザーは ON）にのみ持たせる。
 */
export function isWorldGroundingEnabled(): boolean {
  return loadSettings().features?.worldGrounding === true;
}

/**
 * 自動で走る点検（取り込み直後・起動時 24h）で AI 解析（フル点検）まで行うかどうか。
 * OFF のときは従来どおり機械判定のみのクイック点検（localOnly=true）になる。
 * ON でも自動の手当て（冗長の自動統合・孤立の自動リンク）は追加しない — 直すのは人のまま。
 * 手入れ画面からの手動フル点検は、この設定に関わらずいつでも起動できる。
 * 既定値の向きは loadSettings 側（初回起動は OFF、既存ユーザーは ON）にのみ持たせる。
 */
export function isAutoFullCheckEnabled(): boolean {
  return loadSettings().features?.autoFullCheck === true;
}

/** チャットの agentic search が ON か（送信のたびに即時判定する） */
export function isAgenticSearchEnabled(): boolean {
  return loadSettings().experimental?.agenticSearch === true;
}

/** 会議の文字起こし設定を読む（録音開始と設定画面が使う） */
export function getMeetingSettings(): {
  modelSize: MeetingModelSize;
  language: MeetingLanguage;
  liveTranscribe: boolean;
  vocabulary: string;
  /** 清書と要約に使う AI モデル（空 = 基本のモデル） */
  aiModel: string;
  /** 清書と要約・関連メモに AI を使うか */
  aiEnabled: boolean;
  /** 「名前などを伏せる」にしたとき必ず伏せる語（カンマ区切り） */
  maskTerms: string;
} {
  const s = loadSettings();
  return {
    modelSize: s.meetingModelSize,
    language: s.meetingLanguage,
    liveTranscribe: s.meetingLiveTranscribe,
    vocabulary: s.meetingVocabulary,
    aiModel: s.meetingAiModel ?? "",
    aiEnabled: s.meetingAiEnabled !== false,
    maskTerms: s.meetingMaskTerms ?? "",
  };
}

/** 画像の文字読みで端末内のモデルを使うか（未設定はオン。画像を読むたびに即時判定する） */
export function isOcrNativeEnabled(): boolean {
  return loadSettings().ocrNativeEnabled !== false;
}

/** 端末内のモデルで読むかを保存する（他の設定は触らない。オンに戻すときはキーごと消す） */
export function setOcrNativeEnabled(on: boolean): void {
  const { ocrNativeEnabled: _old, ...rest } = loadSettings();
  saveSettings({ ...rest, ...(on ? {} : { ocrNativeEnabled: false }) });
}

/** 入れた画像を AI でも読む設定か（未設定はオフ。画像を読み終えるたびに即時判定する） */
export function isAiImageReadEnabled(): boolean {
  return loadSettings().aiImageRead === true;
}

/** 入れた画像を AI でも読むかを保存する（他の設定は触らない。オフに戻すときはキーごと消す） */
export function setAiImageReadEnabled(on: boolean): void {
  const { aiImageRead: _old, ...rest } = loadSettings();
  saveSettings({ ...rest, ...(on ? { aiImageRead: true } : {}) });
}

/** 素材の画像を AI で読むときに選んだモデル名（空 = 高度な処理のモデル） */
export function getImageReadModel(): string {
  return loadSettings().imageReadModel ?? "";
}

/** 素材の画像を AI で読むときのモデルを保存する（他の設定は触らない。空に戻すときはキーごと消す） */
export function setImageReadModel(name: string): void {
  const { imageReadModel: _old, ...rest } = loadSettings();
  saveSettings({ ...rest, ...(name ? { imageReadModel: name } : {}) });
}

/** 声で書くとき AI で整える設定か（未設定はオン） */
export function isVoiceWritingAiEnabled(): boolean {
  return loadSettings().voiceWritingAi !== false;
}

/** 声で書くときの AI 利用を保存する（他の設定は触らない。オンに戻すときはキーごと消す） */
export function setVoiceWritingAiEnabled(on: boolean): void {
  const { voiceWritingAi: _old, ...rest } = loadSettings();
  saveSettings({ ...rest, ...(on ? {} : { voiceWritingAi: false }) });
}

/** 「関連メモ」を AI にも選んでもらう設定か（未設定はオン） */
export function isMemoConnectionsAiEnabled(): boolean {
  return loadSettings().memoConnectionsAi !== false;
}

/** 上の設定を保存する（他の設定は触らない。オンに戻すときはキーごと消す） */
export function setMemoConnectionsAiEnabled(on: boolean): void {
  const { memoConnectionsAi: _old, ...rest } = loadSettings();
  saveSettings({ ...rest, ...(on ? {} : { memoConnectionsAi: false }) });
}

/** ステップのあるノートを開いたら右パネルにステップを出す設定か（未設定はオン） */
export function isAutoOpenStepPanelEnabled(): boolean {
  return loadSettings().autoOpenStepPanel !== false;
}

/** 上の設定を保存する（他の設定は触らない。オンに戻すときはキーごと消す） */
export function setAutoOpenStepPanelEnabled(on: boolean): void {
  const { autoOpenStepPanel: _old, ...rest } = loadSettings();
  saveSettings({ ...rest, ...(on ? {} : { autoOpenStepPanel: false }) });
}

/** 本文の用語の印を付けないトピックを 1 つ足す（他の設定は触らない。もうあれば保存しない） */
export function muteTermMention(id: string, title: string): void {
  const s = loadSettings();
  const cur = s.termMentionsMuted ?? [];
  if (cur.some((m) => m.id === id)) return;
  saveSettings({ ...s, termMentionsMuted: [...cur, { id, title }].slice(-TERM_MENTIONS_MUTED_MAX) });
}

/** 印を付けないトピックを 1 つ戻す（他の設定は触らない。無ければ保存しない） */
export function unmuteTermMention(id: string): void {
  const s = loadSettings();
  const cur = s.termMentionsMuted ?? [];
  const next = cur.filter((m) => m.id !== id);
  if (next.length === cur.length) return;
  saveSettings({ ...s, termMentionsMuted: next });
}

/** 利用者が取り消した・削除した文字起こしモデルか（自動では取得し直さない印） */
export function isMeetingModelAutoDownloadDeclined(size: MeetingModelSize): boolean {
  return loadSettings().meetingAutoDownloadDeclined?.includes(size) === true;
}

/** 自動で取得し直さない印を付ける / 外す（他の設定は触らない。変わらなければ保存しない） */
export function setMeetingModelAutoDownloadDeclined(size: MeetingModelSize, declined: boolean): void {
  const s = loadSettings();
  const cur = s.meetingAutoDownloadDeclined ?? [];
  if (cur.includes(size) === declined) return;
  const next = declined ? [...cur, size] : cur.filter((x) => x !== size);
  const { meetingAutoDownloadDeclined: _old, ...rest } = s;
  saveSettings({ ...rest, ...(next.length > 0 ? { meetingAutoDownloadDeclined: next } : {}) });
}

/** 会議の文字起こし設定を 1 項目ずつ即時保存する（他の設定は触らない） */
export function setMeetingSettings(
  patch: Partial<
    Pick<Settings, "meetingModelSize" | "meetingLanguage" | "meetingLiveTranscribe" | "meetingVocabulary" | "meetingAiModel" | "meetingMaskTerms" | "meetingAiEnabled">
  >,
): void {
  saveSettings({ ...loadSettings(), ...patch });
}

/**
 * 音声ノートの清書と要約に使うモデルの表示名（body.model 用）。
 * 専用の設定 → 基本のモデルの順（3 段のころは高度の段を挟んでいた）
 */
export function getMeetingAiModelName(): string {
  return loadSettings().meetingAiModel || getSelectedModel() || "";
}

/** 同じ順で LLMModelConfig を引く（Web 版のヘッダー用）。名前があって一覧に無ければ undefined */
export function getMeetingAiLLMModel(): LLMModelConfig | undefined {
  const name = loadSettings().meetingAiModel;
  if (!name) return getDefaultLLMModel();
  return getLLMModels().find((m) => m.name === name);
}

/** Asterism 連携が有効か（オプトイン。既定は false） */
export function isAsterismEnabled(): boolean {
  return loadSettings().features?.asterism === true;
}

/**
 * ノート取り込み時の洞察スキャン予算（LLM 呼び出し回数の上限）。0 = 取り込み時は探さない。
 */
export function getAtomizeIngestBudget(): number {
  return normalizeAtomizeIngestBudget(loadSettings().atomizeIngestBudget);
}

/**
 * 自動 world-grounding が有効かどうか（opt-in / 既定 OFF）。
 * features.worldGrounding が OFF のときは、experimental.autoGrounding の値に
 * 関わらず常に false（マスタースイッチが優先）。
 * 反応的に使いたい箇所では loadSettings().experimental.autoGrounding を state に
 * 載せること（既存の experimentalFlags パターン）。これは即時判定用。
 */
export function isAutoGroundingEnabled(): boolean {
  const settings = loadSettings();
  return settings.features?.worldGrounding === true && (settings.experimental?.autoGrounding ?? false);
}

/**
 * 自動更新チェックが有効かどうか（既定 ON）。
 * lib/updater.ts のスケジューラがこれを見て、起動時／設定トグル時に
 * タイマーを張るか取り消すかを決める。手動チェックはこの値を参照しない。
 */
export function isAutoUpdateCheckEnabled(): boolean {
  return loadSettings().autoUpdateCheck !== false;
}

/** 更新を裏で取得し、次の起動で入れ替えるか（自動の確認が OFF なら常に false） */
export function isAutoUpdateInstallEnabled(): boolean {
  const settings = loadSettings();
  return settings.autoUpdateCheck !== false && settings.autoUpdateInstall !== false;
}

/**
 * ノート本文の外部メディアを常に読み込む設定が ON かどうか（既定 OFF）。
 * blocks/remote-content のゲートがブロック描画のたびに読む即時判定。
 * 反応的に読む側は useRemoteContentGate を使うこと。
 */
export function isRemoteContentAlwaysAllowed(): boolean {
  return loadSettings().allowRemoteContent === true;
}

/**
 * 自分で始める新しいノート（白紙・テンプレート・取り込み・表の行から）を A4 の幅で始める設定が
 * ON かどうか（既定 OFF）。
 * ノートを作る瞬間に 1 回読む即時判定（反応的に購読しない）。
 */
export function isNewNotesOnA4(): boolean {
  return loadSettings().newNotesOnA4 === true;
}

/** MCP サーバーの画面を専用の場所で開くか（既定 ON）。画面を開く瞬間に 1 回読む */
export function isPanelOriginEnabled(): boolean {
  return loadSettings().panelOriginEnabled !== false;
}

/**
 * Synthesis レイヤ（発想）が有効かどうか。
 * 2026-05-27 の design revision で自動生成パイプラインを撤退済み。
 * UI 動線からも非表示化されたため常に false を返す。
 * 既存 synthesis ファイルの物理データは保持され、Cmd-K Composer 経由で再構築する想定。
 */
export function isSynthesisEnabled(): boolean {
  return false;
}

/**
 * 来歴ラベル機能は常時有効。
 * かつては設定トグル（enableProvLabels）で丸ごと隠せたが、付与 UI が
 * step ブロックの中に構造的に畳まれた（ステップを使う人にだけ現れる）ため、
 * 設定での段階的開示は撤去した。保存済みの enableProvLabels は無視される。
 */
export function isProvLabelsEnabled(): boolean {
  return true;
}

/** @deprecated 常時有効になったため何もしない（互換のため残置） */
export function resolveProvLabelsDefault(_indexHasLabels: boolean): boolean {
  return true;
}

/** @deprecated 常時有効になったため何もしない（互換のため残置） */
export function setProvLabelsEnabled(_enabled: boolean): void {
  /* no-op */
}

/** 選択中のラテン用フォントを取得する（空文字 = デフォルト） */
export function getSelectedLatinFont(): LatinFont {
  const v = loadSettings().latinFont;
  return LATIN_FONTS.includes(v) ? v : "";
}

/** 選択中の日本語用フォントを取得する（空文字 = デフォルト） */
export function getSelectedJpFont(): JpFont {
  const v = loadSettings().jpFont;
  return JP_FONTS.includes(v) ? v : "";
}

/** 選択中の読みやすさ（色）モードを取得する（空文字 = デフォルト） */
export function getSelectedColorMode(): ColorMode {
  const v = loadSettings().colorMode;
  return COLOR_MODES.includes(v) ? v : "";
}

/** 選択中の明暗を取得する（空文字 = 明るい） */
export function getSelectedTheme(): ThemeSetting {
  const v = loadSettings().theme;
  return THEME_SETTINGS.includes(v) ? v : "";
}

/**
 * 本文フォントを body に反映する。
 * 空文字（デフォルト）の場合は対応する data 属性を削除し、CSS の `--ui` フォールバックを使う。
 */
export function applyFontMode(latinFont: LatinFont, jpFont: JpFont): void {
  if (typeof document === "undefined") return;
  if (latinFont) document.body.setAttribute("data-latin-font", latinFont);
  else document.body.removeAttribute("data-latin-font");
  if (jpFont) document.body.setAttribute("data-jp-font", jpFont);
  else document.body.removeAttribute("data-jp-font");
}

/**
 * 読みやすさ（色）モードを html（:root）に反映する。
 * app.css の :root[data-color-mode="..."] が scene tokens を再宣言し、
 * @theme エイリアス経由で UI 全体（BlockNote エディタ含む）に波及する。
 *
 * body ではなく :root に付ける理由: @theme の --color-* は :root で
 * `var(--paper)` 等を参照しており、カスタムプロパティは宣言要素の
 * computed value 計算時に解決される。body で --paper を再宣言しても
 * :root で解決済みの --color-* には届かない（フォントの data 属性が
 * body なのは、あちらは変数連鎖でなく body 自身の宣言で解決されるため）。
 * 空文字（デフォルト）の場合は属性を削除し、:root の既定値に戻す。
 */
export function applyColorMode(colorMode: ColorMode): void {
  if (typeof document === "undefined") return;
  if (colorMode) document.documentElement.setAttribute("data-color-mode", colorMode);
  else document.documentElement.removeAttribute("data-color-mode");
}

// --- Web モード用: クライアント側 LLM モデル管理 ---
// Vercel 等の Serverless 環境では API キーをサーバーに保存できないため、
// クライアント（localStorage）でモデル設定を管理し、リクエストヘッダーで送信する

/** addLLMModel / handleSaveEdit の Web 分岐が名前の重複で断るときの Error.message。
 *  呼び出し側（modal.tsx）が i18n 文言に置き換える */
export const DUPLICATE_MODEL_NAME_ERROR = "DUPLICATE_MODEL_NAME";

const LLM_MODELS_KEY = "graphium-llm-models";

export type LLMRateCurrency = "usd" | "jpy";

/** モデルの 1M トークンあたり単価。AI 使用量ダッシュボードのコスト計算用。 */
export type LLMTokenRate = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  /** 単価の通貨。未指定なら "usd" 扱い */
  currency?: LLMRateCurrency;
};

export type LLMModelConfig = {
  id: string;
  name: string;
  provider: string;
  modelId: string;
  apiKey: string;
  apiBase: string | null;
  /** トークン単価。未設定ならコスト計算をスキップする。 */
  rate?: LLMTokenRate;
  /** 画像を読めるか（利用者が決めた値）。未設定なら名前から推し量る（lib/model-vision） */
  vision?: boolean;
};

/** クライアント保存のモデル一覧を取得 */
export function getLLMModels(): LLMModelConfig[] {
  try {
    const raw = localStorage.getItem(LLM_MODELS_KEY);
    if (!raw) return [];
    const models = storedRecords<LLMModelConfig>(JSON.parse(raw), {
      required: ["id"],
      fixes: { name: str, provider: str, modelId: str, apiKey: str, apiBase: nullableStr, rate: object(), vision: bool },
      defaults: { name: () => "", provider: () => "", modelId: () => "", apiKey: () => "" },
    });
    // 撤去済みプロバイダ（claude-subscription）のエントリは読み込み時に取り除き、
    // localStorage にも書き戻す（サーバー側 models.json の purge と対をなす web 版）。
    // 残すと一覧・既存プロバイダー選択に出続け、使うたびに失敗するだけのため。
    const kept = models.filter((m) => m.provider !== "claude-subscription");
    if (kept.length !== models.length) {
      localStorage.setItem(LLM_MODELS_KEY, JSON.stringify(kept));
      console.warn(
        "[models] removed Claude subscription model(s) — the provider was discontinued (Anthropic's terms do not allow third-party apps to use subscription auth). Register a GitHub Copilot subscription or an API-key model instead.",
      );
    }
    return kept;
  } catch {
    return [];
  }
}

/** クライアントにモデルを保存。同じ表示名のモデルが既にあれば断る（DUPLICATE_MODEL_NAME_ERROR） */
export function addLLMModel(model: Omit<LLMModelConfig, "id">): LLMModelConfig {
  const models = getLLMModels();
  // サーバー側 addModel と同じ規則で断る（クライアント専用モジュールのため i18n は
  // 持たず、決まったメッセージを throw する。呼び出し側で文言に置き換える）
  if (isDuplicateModelName(model.name, "", models)) {
    throw new Error(DUPLICATE_MODEL_NAME_ERROR);
  }
  const newModel: LLMModelConfig = { ...model, id: crypto.randomUUID() };
  models.push(newModel);
  localStorage.setItem(LLM_MODELS_KEY, JSON.stringify(models));
  return newModel;
}

/** クライアントからモデルを削除 */
export function removeLLMModel(id: string): void {
  const models = getLLMModels().filter((m) => m.id !== id);
  localStorage.setItem(LLM_MODELS_KEY, JSON.stringify(models));
}

/**
 * デフォルトの LLM モデルを取得する。
 *
 * settings.model が空（未設定）のときは先頭のモデルにフォールバックする（初回起動時の
 * 意図的な挙動）。settings.model に名前があるのに一覧に見つからない場合（改名・削除後の
 * 古い名前）は、別のモデルへ黙って回さず undefined を返す — 呼び出し側は「モデル未登録」
 * として断る（#464 の方針。web はヘッダー、desktop は body.model の名前引きでこの
 * undefined を活かす）。
 */
export function getDefaultLLMModel(): LLMModelConfig | undefined {
  const settings = loadSettings();
  const models = getLLMModels();
  if (models.length === 0) return undefined;
  if (settings.model) {
    return models.find((m) => m.name === settings.model);
  }
  return models[0];
}

/**
 * 外部資料の要約ページを作るかどうか（オプトイン / 既定 OFF）。
 * 素材（PDF / URL）の取り込みで、知見の抽出とは別に 1 回だけ要約を書かせる。
 */
export function isSourceSummariesEnabled(): boolean {
  return loadSettings().features?.sourceSummaries === true;
}
