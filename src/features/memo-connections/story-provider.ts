// Storybook 用: メモリ上の保存先を差して、つながりの操作ができる状態にする。
// 操作した内容は story を開いている間だけ残る。

import { __setMemoConnectionProviderForTest, memoConnectionKey, type MemoConnectionProvider } from "./memo-connection-store";

const AT = "2026-01-01T00:00:00.000Z";

/** seed = 最初から残してある組・外してある組（メモの id の対）。差した保存先を返す */
export function installMemoryMemoConnectionProvider(
  seed: { connections?: ReadonlyArray<readonly [string, string]>; dismissed?: ReadonlyArray<readonly [string, string]> } = {},
): MemoConnectionProvider {
  const connections: Record<string, { a: string; b: string; at: string }> = {};
  for (const [x, y] of seed.connections ?? []) {
    const [a, b] = x <= y ? [x, y] : [y, x];
    connections[memoConnectionKey(a, b)] = { a, b, at: AT };
  }
  const dismissed: Record<string, { at: string }> = {};
  for (const [x, y] of seed.dismissed ?? []) dismissed[memoConnectionKey(x, y)] = { at: AT };
  let data: unknown = { version: 1, updatedAt: AT, connections, dismissed, log: [] };
  const provider: MemoConnectionProvider = {
    readAppData: async () => data,
    writeAppData: async (_key: string, next: unknown) => {
      data = JSON.parse(JSON.stringify(next));
    },
    listAppDataKeys: async () => ["memo-connections"],
  };
  __setMemoConnectionProviderForTest(provider);
  return provider;
}
