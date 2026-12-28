// チャットでつながらなかった MCP サーバーの記録（端末ごと）。
//
// つながらなかったことは、回答の本文には書かない（質問と関係のない知らせが毎回付き、
// ノートへの反映にも混ざるため）。代わりにここへ覚えておき、設定画面の一覧のその行に出す。
//
// 置き場所は、MCP サーバーの設定と同じ localStorage（端末ごと）。つながるかどうかは端末ごとに違う。
//
// 決まり:
//   - 試してつながらなかったサーバーは、理由を上書きして覚える
//   - 試してつながったサーバーは、記録を消す
//   - 試していないサーバー（そのチャットで外した・使い方の質問だった）は、記録をそのままにする

import { ownGet, ownSet } from "../../lib/own-table";

const STORAGE_KEY = "graphium-mcp-connection-failures";
const VERSION = 1;
/** 理由の長さの上限。サーバーの出すエラーは長いことがある */
const MAX_MESSAGE = 300;

export type McpConnectionFailure = { message: string; at: string };
type Store = { version: number; servers: Record<string, McpConnectionFailure> };

// サーバー名は外から来る（"__proto__" などもありうる）ので、表は原型の無いオブジェクトにする
function dict<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function load(): Record<string, McpConnectionFailure> {
  const out = dict<McpConnectionFailure>();
  const ls = storage();
  if (!ls) return out;
  try {
    const raw = JSON.parse(ls.getItem(STORAGE_KEY) ?? "null") as Store | null;
    if (!raw || typeof raw !== "object" || raw.version !== VERSION) return out;
    if (!raw.servers || typeof raw.servers !== "object") return out;
    for (const [name, e] of Object.entries(raw.servers)) {
      if (!e || typeof e !== "object" || typeof e.message !== "string") continue;
      ownSet(out, name, { message: e.message, at: typeof e.at === "string" ? e.at : "" });
    }
  } catch {
    // 壊れた記録は無いものとして扱う
  }
  return out;
}

function save(servers: Record<string, McpConnectionFailure>): void {
  try {
    const ls = storage();
    if (!ls) return;
    if (Object.keys(servers).length === 0) ls.removeItem(STORAGE_KEY);
    else ls.setItem(STORAGE_KEY, JSON.stringify({ version: VERSION, servers } satisfies Store));
  } catch {
    // 書けない（容量・無効）ときは覚えない
  }
}

/**
 * 1 回のチャットの接続の結果を記録する。
 *
 * @param tried そのチャットで接続を試したサーバーの名前。古いサーバー側は返さないので undefined もありうる
 *   （そのときは、つながらなかった分を覚えるだけで、消すのは設定画面の接続テストに任せる）
 * @param errors つながらなかったサーバー
 */
export function recordMcpConnectionResults(
  tried: ReadonlyArray<string> | undefined,
  errors: ReadonlyArray<{ name?: string; message?: string }> | undefined,
  now: Date = new Date(),
): void {
  const failed = (errors ?? []).filter((e) => typeof e.name === "string" && e.name !== "");
  if (failed.length === 0 && (!tried || tried.length === 0)) return;
  const servers = load();
  const before = JSON.stringify(servers);
  const failedNames = new Set(failed.map((e) => e.name as string));
  for (const name of tried ?? []) {
    if (typeof name === "string" && !failedNames.has(name)) delete servers[name];
  }
  for (const e of failed) {
    ownSet(servers, e.name as string, {
      message: String(e.message ?? "").slice(0, MAX_MESSAGE),
      at: now.toISOString(),
    });
  }
  if (JSON.stringify(servers) !== before) save(servers);
}

/** 前回のチャットでつながらなかったサーバー（名前 → 理由）。設定画面が開いたときに読む */
export function mcpConnectionFailures(): Record<string, McpConnectionFailure> {
  return load();
}

/** 1 つのサーバーの記録を引く */
export function mcpConnectionFailure(name: string): McpConnectionFailure | undefined {
  return ownGet(load(), name);
}

/** 記録を消す（設定を直した・接続テストが通った・サーバーを消した） */
export function clearMcpConnectionFailure(name: string): void {
  const servers = load();
  if (!Object.prototype.hasOwnProperty.call(servers, name)) return;
  delete servers[name];
  save(servers);
}
