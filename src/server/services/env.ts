// 環境設定のヘルパー
// リクエストヘッダー → 環境変数の優先順で値を取得する

import type { Context } from "hono";
import { host } from "../host/index.js";
import { normalizeStdioCwd } from "./stdio-cwd-shape.js";

/**
 * Crucible Registry URL を取得する
 * 優先順: X-Registry-URL ヘッダー → CRUCIBLE_API_URL 環境変数
 */
export function getRegistryUrl(c: Context): string {
  return c.req.header("X-Registry-URL") || host.env.get("CRUCIBLE_API_URL") || "";
}

/**
 * Crucible Registry API Key を取得する
 */
export function getRegistryKey(): string {
  return host.env.get("CRUCIBLE_API_KEY") || "";
}

/**
 * ユーザーが直接登録した MCP サーバー（Crucible 非依存の接続経路）。
 * フロントエンドが X-MCP-Servers ヘッダーに JSON 配列で送る。
 * stdio（ローカル spawn）か remote（HTTP/SSE）のいずれか。
 */
export type ManualMcpServer = (
  | {
      id: string;
      type: "stdio";
      name: string;
      command: string;
      args: string[];
      env?: Record<string, string>;
      /** 子プロセスの作業フォルダ（mcpServers 形式の cwd） */
      cwd?: string;
    }
  | {
      id: string;
      type: "remote";
      name: string;
      url: string;
      transport: "sse" | "streamable-http";
      apiKey?: string;
      /** Authorization 以外に送るヘッダー（x-api-key など、接続先が決めた名前） */
      headers?: Record<string, string>;
    }
) & {
  /** 利用者が「このサーバーは今後確認しない」と決めた（書き換える道具も確認なしで実行する） */
  skipApproval?: boolean;
  /** 確認なしで動かしてよい道具の名前（厳選の接続先の検索だけ）。これを持つサーバーは readOnlyHint では免除しない */
  approvalFreeTools?: string[];
};

/** unknown を文字列値だけのヘッダー表にする。空なら undefined */
export function toHeaderRecord(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    (e): e is [string, string] => typeof e[1] === "string" && e[0].trim() !== "",
  );
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/**
 * X-MCP-Servers ヘッダーをパースして手動登録 MCP サーバー一覧を取得する。
 * 不正な JSON / 必須フィールド欠落エントリは無視する（graceful degradation）。
 */
export function getManualMcpServers(c: Context): ManualMcpServer[] {
  const raw = c.req.header("X-MCP-Servers");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: ManualMcpServer[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const s = item as Record<string, unknown>;
      const name = typeof s.name === "string" ? s.name : "";
      const id = typeof s.id === "string" && s.id ? s.id : name;
      if (!name) continue;

      const freeToolNames = Array.isArray(s.approvalFreeTools)
        ? s.approvalFreeTools.filter((t): t is string => typeof t === "string" && t !== "")
        : [];
      const freeTools = freeToolNames.length > 0 ? { approvalFreeTools: freeToolNames } : {};

      if (s.type === "stdio") {
        if (typeof s.command !== "string" || !s.command.trim()) continue;
        const args = Array.isArray(s.args) ? s.args.filter((a): a is string => typeof a === "string") : [];
        const env =
          s.env && typeof s.env === "object" && !Array.isArray(s.env)
            ? (Object.fromEntries(
                Object.entries(s.env as Record<string, unknown>).filter(
                  (e): e is [string, string] => typeof e[1] === "string",
                ),
              ) as Record<string, string>)
            : undefined;
        const cwd = normalizeStdioCwd(s.cwd);
        out.push({ id, type: "stdio", name, command: s.command, args, env, ...(cwd ? { cwd } : {}), ...(s.skipApproval === true ? { skipApproval: true } : {}), ...freeTools });
        continue;
      }

      // remote（type 未指定の旧形式もここで吸収）
      if (typeof s.url !== "string" || !s.url.trim()) continue;
      out.push({
        id,
        type: "remote",
        name,
        url: s.url,
        transport: s.transport === "streamable-http" ? "streamable-http" : "sse",
        apiKey: typeof s.apiKey === "string" && s.apiKey ? s.apiKey : undefined,
        headers: toHeaderRecord(s.headers),
        ...(s.skipApproval === true ? { skipApproval: true } : {}),
        ...freeTools,
      });
    }
    return out;
  } catch {
    return [];
  }
}
