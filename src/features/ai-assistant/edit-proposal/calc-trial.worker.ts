// 計算ブロックの案（propose_calc）の試し評価を動かす Web Worker。
// AI が書いた式は利用者が承認する前に評価されるので、巨大な配列を作る式で画面が固まらない
// よう別スレッドで動かし、呼び出し側が時間切れで terminate する。mathjs のインスタンスも
// 画面側とは別になるので、試し評価が画面の計算ブロックの状態に触れることもない。
import { evaluateSource, headerUnitLines, type CalcLineResult, type HeaderUnitOptions } from "../../../blocks/calc/engine";
import type { TableColumnsIndex, TableRowNamesIndex } from "../../table-meta/types";
import { lockdownWorker } from "../../../blocks/calc/worker-lockdown";

// 式を受け取る前に、文字列からコードを作る入口を塞ぐ（mathjs はこのあとで読み込まれる）
lockdownWorker();

export type CalcTrialRequest = { source: string; tables: TableColumnsIndex; rowNames: TableRowNamesIndex; exportNames: string[]; unitsFirst?: boolean; /** 行ごとに、表の見出しの単位を使うか */ headerUnits?: boolean[]; exportColumns?: HeaderUnitOptions["exportColumns"] };
export type CalcTrialResponse = { lines: CalcLineResult[]; exports: Record<string, string[]> } | null;

self.onmessage = async (ev: MessageEvent<CalcTrialRequest>) => {
  let out: CalcTrialResponse = null;
  try {
    const r = await evaluateSource(ev.data.source, ev.data.tables, ev.data.exportNames, ev.data.rowNames, undefined, undefined, ev.data.unitsFirst, { ...headerUnitLines(ev.data.headerUnits), exportColumns: ev.data.exportColumns });
    out = { lines: r.lines, exports: r.exports };
  } catch {
    out = null;
  }
  (self as unknown as Worker).postMessage(out);
};
