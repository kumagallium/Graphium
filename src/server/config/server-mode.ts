// サーバーの動いている場所（Node.js のプロセスか、Vercel の関数か）。
//
// config/models.ts から分けてある。Node.js 専用で host/node.ts から読み込まれる側のファイル
// （services/chatgpt-plan/manager.ts）が、config/models.ts を経由せずに読めるように
// （config/models.ts → host → そのファイル → config/models.ts と輪になるのを避ける）。
// ふつうは config/models.ts の getServerMode / setServerMode を使う（同じものを再 export している）。

export type ServerMode = "node" | "vercel";

let serverMode: ServerMode = "node";

/** サーバーモードを設定する（Vercel ではファイル I/O を無効化） */
export function setServerMode(mode: ServerMode): void {
  serverMode = mode;
}

export function getServerMode(): ServerMode {
  return serverMode;
}
