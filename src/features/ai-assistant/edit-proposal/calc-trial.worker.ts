// 計算ブロックの案（propose_calc）の試し評価を動かす Web Worker。
// AI が書いた式は利用者が承認する前に評価されるので、巨大な配列を作る式で画面が固まらない
// よう別スレッドで動かし、呼び出し側が時間切れで terminate する。mathjs のインスタンスも
// 画面側とは別になるので、試し評価が画面の計算ブロックの状態に触れることもない。
import { evaluateSource, type CalcLineResult } from "../../../blocks/calc/engine";
import type { TableColumnsIndex, TableRowNamesIndex } from "../../table-meta/types";

export type CalcTrialRequest = { source: string; tables: TableColumnsIndex; rowNames: TableRowNamesIndex };

self.onmessage = async (ev: MessageEvent<CalcTrialRequest>) => {
  let lines: CalcLineResult[] | null = null;
  try {
    lines = (await evaluateSource(ev.data.source, ev.data.tables, undefined, ev.data.rowNames)).lines;
  } catch {
    lines = null;
  }
  (self as unknown as Worker).postMessage(lines);
};
