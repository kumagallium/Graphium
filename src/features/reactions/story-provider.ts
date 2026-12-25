// Storybook 用: メモリ上の保存先を差して、リアクションが付け外しできる状態にする。
// 付けたものは story を開いている間だけ残る。

import { __setReactionProviderForTest, type ReactionProvider } from "./reaction-store";
import type { ReactionValue } from "./ReactionButtons";
import { ownSet } from "../../lib/own-table";

const AT = "2026-01-01T00:00:00.000Z";

/** seed = 対象 → 最初から付いている種類。差した保存先を返す */
export function installMemoryReactionProvider(seed: Record<string, readonly ReactionValue[]> = {}): ReactionProvider {
  const reactions: Record<string, Record<string, { at: string }>> = {};
  for (const [target, kinds] of Object.entries(seed)) {
    ownSet(reactions, target, Object.fromEntries(kinds.map((k) => [k, { at: AT }])));
  }
  let data: unknown = { version: 1, updatedAt: AT, reactions, log: [] };
  const provider: ReactionProvider = {
    readAppData: async () => data,
    writeAppData: async (_key: string, next: unknown) => {
      data = JSON.parse(JSON.stringify(next));
    },
    listAppDataKeys: async () => ["reactions"],
  };
  __setReactionProviderForTest(provider);
  return provider;
}
