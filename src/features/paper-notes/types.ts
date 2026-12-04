/** 紙の書き込みから読み取った 1 件（確かめる画面の 1 行） */
export type PaperRecord = {
  id: string;
  /** AI が読んだまま */
  read: string;
  /** ノートに入れる文（利用者が直せる） */
  text: string;
  /** 付け先（steps の添字 + 1）。決めていなければ null */
  step: number | null;
  /** add=書き足し / correct=訂正 / general=全体へのメモ / skip=入れない */
  kind: "add" | "correct" | "general" | "skip";
  /** 訂正のとき、消された元の文 */
  replaces: string | null;
  /** AI が読みに自信が無かった語 */
  unsure: string[];
  /** 写真の幅と高さを 1 とした [left, top, width, height]。場所が分からなければ null */
  box: [number, number, number, number] | null;
  /** skip にする前の kind（戻すために覚える） */
  prevKind?: "add" | "correct" | "general";
  /** text の初期値（利用者が直したかの判定に使う） */
  initialText: string;
};

export type PaperStep = { blockId: string; title: string };
