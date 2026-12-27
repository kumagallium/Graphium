// 土台の口の入口。中核はここから host を読む（node.ts / memory.ts を直接 import しない）。
// Node.js のプロセスが前提のファイル（routes/storage など、中核に入れないもの）は node.ts を直接読んでよい。
// 中核が node.ts を直接読むと、`pnpm core:check` が Node.js への依存として数えて落とす。
//
// 既定は Node.js の実装。Node.js が無い場所へ束ねるときは、束ねる側が "./node.js" を
// 別の実装（memory.ts と同じ形のもの）に差し替える。実行時の切り替えは無い。

export { host } from "./node.js";
export type {
  Host,
  HostCompute,
  HostCopilotParts,
  HostEnv,
  HostHashes,
  HostMcpStdio,
  HostMcpStdioChild,
  HostMcpStdioSpec,
  HostNet,
  HostPrivateFiles,
  HostSecrets,
  HostSubscriptions,
} from "./types.js";
