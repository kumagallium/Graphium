// MCP の接続先を足す・変える前に通す。中核が画面の中で動くとき（iPad）だけ、OS のシートで
// 接続先を確かめ、鍵を引換券に替える。それ以外では何もしない。

import { getInProcessBackend } from "../../lib/in-process-backend";
import type { McpServerEntry } from "./store";

/** やめたときは null。シートが出せない・受けない URL のときは投げる */
export async function secureMcpEntry(entry: McpServerEntry): Promise<McpServerEntry | null> {
  if (!__GRAPHIUM_IN_PROCESS_CORE__ || !getInProcessBackend()) return entry;
  const { secureRemoteEntry } = await import("../../in-process/key-prompt");
  try {
    return await secureRemoteEntry(entry);
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  }
}

/** 複数をまとめて通す。1 件でもやめたら null */
export async function secureMcpEntries(entries: McpServerEntry[]): Promise<McpServerEntry[] | null> {
  const out: McpServerEntry[] = [];
  for (const e of entries) {
    const secured = await secureMcpEntry(e);
    if (!secured) return null;
    out.push(secured);
  }
  return out;
}
