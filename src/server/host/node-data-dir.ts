// Node.js のプロセスで使うデータの置き場（models.json・取得した uv など）。
//
// host/node.ts がここを読み書きする。Node.js 専用で、host/node.ts から読み込まれる側のファイル
// （services/uv-location.ts など）は、config/models.ts 経由ではなくここを直接読む
// （config/models.ts → host → そのファイル → config/models.ts と輪になるのを避ける）。
// 中核は読まない。置き場は host.privateFiles 越しに扱うこと。

import { join } from "node:path";

let dataDir = join(process.cwd(), "data");

/** いまの置き場 */
export function getNodeDataDir(): string {
  return dataDir;
}

/** 置き場を替える（起動時・テスト）。呼ぶのは host/node.ts の setRoot だけ */
export function setNodeDataDir(root: string): void {
  dataDir = root;
}
