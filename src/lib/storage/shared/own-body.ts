// 自分が共有した本文の控え（手元だけ。共有フォルダには書かない）。
//
// 共有フォルダの封筒は、そのフォルダに書ける人なら誰でも書ける（作者の名前も hash も）。読んだ本文が
// 自分の共有したままかは、共有したときに手元へ控えた本文の hash と比べて確かめる。
// 控えるのは封筒でなく本文の hash なので、受け付けのスイッチなどで封筒だけが変わっても答えは変わらない。
// 控えが無いとき（この控えができる前に共有した・ほかの端末で共有した）は「自分のままとは言えない」と答える。
// 元のノートが手元にあるものは、ノートが覚えている共有の記録からも分かる（features/sharing/local-refs.ts の
// isOwnSharedContent）。

import { ownGet } from "../../own-table";
import { computeBlobHash } from "./hash";
import { readStringTable, writeStringTable } from "./own-copy-root";

const KEY = "graphium-shared-own-body";

/** 自分の文書だけで作った本文を共有したときに控える */
export function rememberOwnSharedBody(id: string, bodyHash: string): void {
  writeStringTable(KEY, { ...readStringTable(KEY), [id]: bodyHash });
}

/** 共有をやめたとき・自分の文書だけではない本文を書いたとき */
export function forgetOwnSharedBody(id: string): void {
  const table = readStringTable(KEY);
  if (ownGet(table, id) === undefined) return;
  delete table[id];
  writeStringTable(KEY, table);
}

/** この本文は、自分がこの id で共有したままか */
export async function isOwnSharedBody(id: string, body: Uint8Array): Promise<boolean> {
  const recorded = ownGet(readStringTable(KEY), id);
  return recorded !== undefined && recorded === (await computeBlobHash(body));
}

/** テスト用: 控えを捨てる */
export function __clearOwnSharedBodiesForTest(): void {
  writeStringTable(KEY, {});
}
