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

export function createMemoryHost(options: { secretsEnabled?: boolean } = {}): Host {
  // 置き場ごとに別の中身を持つ（node.ts で置き場を替えると別のファイル群になるのと同じ）
  const roots = new Map<string, Map<string, string>>();
  const secrets = new Map<string, string>();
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
  };
}

export const host: Host = createMemoryHost();
