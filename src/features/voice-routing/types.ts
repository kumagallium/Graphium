/** 振り分けた 1 件（確かめる画面の 1 行） */
export type RoutedRecord = {
  utteranceId: string;
  startMs: number;
  /** 聞き取ったままの文 */
  heard: string;
  kind: "memo" | "skip";
  /** 付け先（steps の添字 + 1）。END_OF_NOTE（0）は本文の最後（ステップの外）。決めていなければ null */
  step: number | null;
  /** ノートに入れる文（利用者が直せる） */
  memo: string;
};
export type RoutingStep = { blockId: string; title: string };

/**
 * 付け先「本文の最後（ステップの外）」。
 * AI は選ばない（サーバーは 1..ステップ数 だけを返す）。利用者が選ぶか、ステップの無いノートで最初から入る
 */
export const END_OF_NOTE = 0;
