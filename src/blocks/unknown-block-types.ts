// このアプリが知らない種類のブロックを、読み込んだノートから探す（試作。D-12 の案 a の下ごしらえ）
//
// 読み込みの sanitizeBlocksForLoad（registry.ts）は、KNOWN_BLOCK_TYPES に無い種類のブロックを落とす
// （子は持ち上げる）。そのあとに保存すると、落としたブロックはファイルから消える。
// ここは「落とされるブロックがあるか」を先に知るための読み取りだけで、何も落とさない。
//
// 数えるのは「種類が文字列で、知らない名前」のブロックだけ。ブロックの形をしていない要素
// （null・数・type の無いオブジェクト）は、今までどおり読み込みで捨てられるだけで、数えない
// （ゴミの要素 1 つで、利用者のノートを読むだけにしないため）。props は見ない。

import { KNOWN_BLOCK_TYPES } from "./registry";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

/** ブロックの列（子も歩く）にある、知らない種類の名前（出てきた順・重複なし） */
export function unknownBlockTypesIn(blocks: unknown, known: ReadonlySet<string> = KNOWN_BLOCK_TYPES): string[] {
  const found: string[] = [];
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const b of list) {
      if (!isRec(b)) continue;
      if (typeof b.type === "string" && !known.has(b.type) && !found.includes(b.type)) found.push(b.type);
      walk(b.children);
    }
  };
  walk(blocks);
  return found;
}

/**
 * 文書の 1 ページ目にある、知らない種類の名前。
 * エディタが読み込んで掃除するのは 1 ページ目だけで、2 ページ目以降は保存のときに読み込んだまま持ち越す
 * （lib/document-unknown-fields.ts の carryUnknownFields）ので、そこにある知らないブロックは消えない
 */
export function unknownBlockTypesOf(doc: unknown, known: ReadonlySet<string> = KNOWN_BLOCK_TYPES): string[] {
  const pages = isRec(doc) && Array.isArray(doc.pages) ? doc.pages : [];
  const first = pages[0];
  return isRec(first) ? unknownBlockTypesIn(first.blocks, known) : [];
}

/** 帯と確認に出す種類の名前（名前が空・空白だけのものも読めるように、引用符で囲んで出す） */
export function displayBlockTypeNames(types: readonly string[]): string {
  return types.map((t) => (t.trim() === "" ? JSON.stringify(t) : t)).join(", ");
}
