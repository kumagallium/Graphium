// MCP の接続先を足す・変える前に通す。中核が画面の中で動くとき（iPad）だけ、OS のシートで
// 接続先を確かめ、鍵を引換券に替える。それ以外では何もしない。

import { getInProcessBackend } from "../../lib/in-process-backend";
import type { McpServerEntry } from "./store";
import { ownGet } from "../../lib/own-table";

const looksLikeKey = (value: string) => value.length >= 16 && /[A-Za-z]/.test(value) && /\d/.test(value);

/**
 * 保存済みの同じ接続先が平文で持っているヘッダーのうち、今回も同じ名前・同じ値のもの。
 * いちど公開の値として受けたものを、編集のたびに入力し直させないために使う。
 * URL が変わったら別の接続先とみなす（鍵らしい名前は secureRemoteEntry が平文にしない）。
 * 値が鍵らしいもの（core_host.rs の key_like_value と同じ規則）は、平文の鍵かもしれないので含めない
 */
export function savedPublicValues(saved: McpServerEntry | undefined, next: McpServerEntry): Record<string, string> {
  if (saved?.type !== "remote" || next.type !== "remote" || saved.url !== next.url) return {};
  return Object.fromEntries(
    Object.entries(next.headers ?? {}).filter(
      ([name, value]) => ownGet(saved.headers, name) === value && !value.startsWith("graphium-credential:") && !looksLikeKey(value),
    ),
  );
}

/** やめたときは null。シートが出せない・受けない URL のときは投げる */
export async function secureMcpEntry(
  entry: McpServerEntry,
  publicValues?: Record<string, string>,
): Promise<McpServerEntry | null> {
  if (!__GRAPHIUM_IN_PROCESS_CORE__ || !getInProcessBackend()) return entry;
  const { secureRemoteEntry } = await import("../../in-process/key-prompt");
  try {
    return await secureRemoteEntry(entry, publicValues);
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  }
}

/** 複数をまとめて通す。1 件でもやめたら null。savedOf は、その 1 件が置き換える保存済みの接続先 */
export async function secureMcpEntries(
  entries: McpServerEntry[],
  savedOf?: (entry: McpServerEntry, index: number) => McpServerEntry | undefined,
): Promise<McpServerEntry[] | null> {
  const out: McpServerEntry[] = [];
  for (const [i, e] of entries.entries()) {
    const secured = await secureMcpEntry(e, savedPublicValues(savedOf?.(e, i), e));
    if (!secured) return null;
    out.push(secured);
  }
  return out;
}
