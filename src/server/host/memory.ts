// 土台の口の、メモリの上だけで持つ実装。Node.js の組み込みモジュールに頼らない。
//
// 使いどころ:
//   - Node.js のプロセスが無い場所で中核を束ねるときの差し替え先（scripts/check-core-bundle.mjs が
//     node.ts の代わりにこれを束ねて、中核が Node.js 無しで束ねられるかを数える）
//   - 中核のテストで、ファイルや OS の鍵の置き場に触らずに動かすとき（createMemoryHost）
//
// 書いたものはプロセスが終わると消える。端末に残す実装は、これを手本に別に書くこと。

import { digestEquals, hmacSha256Hex, sha256Hex } from "./sha256.js";
import type { Host } from "./types.js";

export function createMemoryHost(options: { secretsEnabled?: boolean; env?: Record<string, string> } = {}): Host {
  // 置き場ごとに別の中身を持つ（node.ts で置き場を替えると別のファイル群になるのと同じ）
  const roots = new Map<string, Map<string, string>>();
  const secrets = new Map<string, string>();
  // 環境変数は無い。テストで渡されたものだけを持つ
  const env = new Map(Object.entries(options.env ?? {}));
  let root = "memory:";
  const files = () => {
    let f = roots.get(root);
    if (!f) roots.set(root, (f = new Map()));
    return f;
  };
  return {
    privateFiles: {
      readText: (name) => files().get(name) ?? null,
      writeText: (name, text) => void files().set(name, text),
      describe: (name) => `${root}/${name}`,
      setRoot: (next) => {
        root = next;
      },
      getRoot: () => root,
    },
    secrets: {
      isEnabled: () => options.secretsEnabled === true,
      get: (id) => secrets.get(id) ?? null,
      set: (id, value) => void secrets.set(id, value),
      delete: (id) => void secrets.delete(id),
    },
    hashes: { sha256Hex, hmacSha256Hex, secretEquals: digestEquals },
    net: {
      // 待ち時間の上限は決められないので、標準の fetch をそのまま使う（呼ぶ時点の globalThis.fetch を読む）
      createLongWaitFetch: () => ((input, init) => globalThis.fetch(input, init)) as typeof globalThis.fetch,
      // 名前を引く手段が無く、つなぐ側の確認もしない。中核はホスト名の宛先を止める（types.ts の約束を参照）
      resolveAddresses: async () => null,
      checksTargetsOnConnect: false,
    },
    mcpStdio: {
      // 子プロセスを起こせない。リモート（HTTP）の MCP サーバーは中核がそのまま使える
      open: () => {
        throw new Error("Local (stdio) MCP servers are not available on this device.");
      },
    },
    subscriptions: {
      // CLI を動かせず、サインインの受け口も持てない。API キーの接続先は中核がそのまま使える
      copilotCliPathProblem: () => "GitHub Copilot is not available on this device.",
      loadCopilot: async () => {
        throw new Error("GitHub Copilot is not available on this device.");
      },
      chatGptPlanAccessToken: async () => {
        throw new Error("Sign in with ChatGPT is not available on this device.");
      },
    },
    env: {
      get: (name) => env.get(name),
      delete: (name) => void env.delete(name),
      processId: () => 0,
    },
  };
}

export const host: Host = createMemoryHost();
