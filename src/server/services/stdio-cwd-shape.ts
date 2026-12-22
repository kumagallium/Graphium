// stdio の MCP サーバーの作業フォルダ（`cwd`）の、受け取った値の整え方だけ。
//
// フォルダが実在するかの確認や `~` の読み替え（services/stdio-cwd.ts）は Node.js に頼るので、
// 登録内容を読むだけの中核（routes/mcp.ts・services/env.ts）はこちらを読む。

/** 受け取った値を作業フォルダの文字列に整える（文字列でない・空なら undefined） */
export function normalizeStdioCwd(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cwd = raw.trim();
  return cwd ? cwd : undefined;
}
