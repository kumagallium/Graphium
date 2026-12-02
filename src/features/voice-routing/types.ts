/** 振り分けた 1 件（確かめる画面の 1 行） */
export type RoutedRecord = {
  utteranceId: string;
  startMs: number;
  /** 聞き取ったままの文 */
  heard: string;
  kind: "memo" | "skip";
  /** 付け先（steps の添字 + 1）。決めていなければ null */
  step: number | null;
  /** ノートに入れる文（利用者が直せる） */
  memo: string;
};
export type RoutingStep = { blockId: string; title: string };
