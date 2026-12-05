/** 紙の書き込みから読み取った 1 件（確かめる画面の 1 行） */
export type PaperRecord = {
  id: string;
  /** AI が読んだまま */
  read: string;
  /** ノートに入れる文（利用者が直せる） */
  text: string;
  /** 読み取りで決まった付け先のステップ（steps の添字 + 1）。決められなければ null。入れる場所の正は place */
  step: number | null;
  /** 入れる場所: 並び（outline）の行番号のすぐ下。0 は本文の先頭。決めていなければ null */
  place: number | null;
  /** add=書き足し / correct=訂正 / general=全体へのメモ / skip=入れない */
  kind: "add" | "correct" | "general" | "skip";
  /** 訂正のとき、消された元の文 */
  replaces: string | null;
  /** AI が読みに自信が無かった語 */
  unsure: string[];
  /**
   * 入れる表のセル [行, 列]（1 から。1 行目は見出し）。place がその表の行で、空のセルのときだけ。
   * null のときは place の行のすぐ下へ段落で入れる
   */
  cell: [number, number] | null;
  /**
   * いまの入れ先が線のメモ（工程の図の矢印）のとき、その矢印のステップ番号の組 [from, to]（1 から）。
   * null のときは place の本文へ入れる
   */
  edge: { from: number; to: number } | null;
  /** AI が読んだ矢印の組。利用者が本文へ変えたあとも、矢印へ戻せるよう覚える */
  readEdge: { from: number; to: number } | null;
  /** いまの入れ先がステップのメモ（ブロックのメモ）のとき、そのステップ番号（1 から）。null のときは本文か矢印 */
  stepMemo: number | null;
  /** AI が図の箱の書き込みと読んだステップ。利用者が本文へ変えたあとも、ステップのメモへ戻せるよう覚える */
  readStepMemo: number | null;
  /** いまの入れ先が工程のメモ（計画ノートの工程グラフの箱）のとき、その箱の番号（1 から）。null のときは本文・矢印・ステップのメモ */
  boxMemo: number | null;
  /** AI が工程の図の箱の書き込みと読んだ箱の番号。利用者が本文へ変えたあとも、工程のメモへ戻せるよう覚える */
  readBoxMemo: number | null;
  /** 写真の幅と高さを 1 とした [left, top, width, height]。場所が分からなければ null */
  box: [number, number, number, number] | null;
  /** skip にする前の kind（戻すために覚える） */
  prevKind?: "add" | "correct" | "general";
  /** text の初期値（利用者が直したかの判定に使う） */
  initialText: string;
};

export type PaperStep = { blockId: string; title: string };
