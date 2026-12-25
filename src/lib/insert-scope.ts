// 貼り付けを自前で処理している間だけ立つ、「いま入れている中身の出どころ」の控え。
//
// 貼り付けの入口（foreign-paste.ts）は、中身を確かめたあと view.pasteHTML でエディタに入れる。
// エディタ側の関所（base/editor.tsx の clipboardParser と transformPasted）は、この控えを見て
// 通す関所を決める。立つのは同期の処理の間だけ。入れ子になったら厳しい方を保つ（foreign > shared > own）。
//
// 控えが立っていない挿入は、関所が外から来た中身として扱う。view.pasteHTML を呼ぶ所を足すときは、
// 中身の出どころを確かめたうえで、ここで名乗ること（名乗り忘れても、独自のブロックが入らないだけで済む）。

/**
 * foreign: 外から来た中身 / shared: 他人の中身を描く画面で作った中身 / own: 自分のノートの画面で作った中身
 * （shared と own は、印を確かめたもの。lib/clipboard-trust.ts）
 */
export type InsertOrigin = "foreign" | "shared" | "own";

export type InsertScope = {
  origin: InsertOrigin;
  /**
   * shared の中身を解析した直後に控える、中身の中の表の id の並び（文書の順。id の無い表は null）。
   * ブロックの id は、このあと BlockNote が外す。一緒に運んだ表を指す書き込み先を残すのに使う
   * （blocks/shared-slice-gate.ts）
   */
  tables: (string | null)[] | null;
};

const STRICTNESS: Record<InsertOrigin, number> = { own: 0, shared: 1, foreign: 2 };

/** 2 つの出どころのうち、厳しい方 */
export function stricterOrigin(a: InsertOrigin, b: InsertOrigin): InsertOrigin {
  return STRICTNESS[a] >= STRICTNESS[b] ? a : b;
}

let scope: InsertScope | null = null;

/** run の間だけ、入れている中身の出どころを立てる */
export function whileInserting<T>(origin: InsertOrigin, run: () => T): T {
  const outer = scope;
  scope = { origin: outer ? stricterOrigin(outer.origin, origin) : origin, tables: null };
  try {
    return run();
  } finally {
    scope = outer;
  }
}

/** いま立っている控え（無ければ null） */
export function insertScope(): InsertScope | null {
  return scope;
}
