// 計算ブロックの評価を Web Worker とやり取りするときの形
//
// CalcView の列は `texts()`（全部の行の文字を作る関数）を持つが、関数は Worker をまたげない。
// Worker の中で作った文字を 1 本の文字列にまとめて渡し、画面側で読むときに分ける
// （大きな表でも、行ごとの文字列を写すより軽い）

import type { CalcView, CalcViewColumn } from "./table-view";
import { headerUnitLines, type CalcReferenceCheck } from "./engine";
import type { TableColumnsIndex, TableRowNamesIndex } from "../../features/table-meta/types";

export type CalcEvalOptions = {
  unitsFirst?: boolean;
  exportNames?: string[];
  references?: CalcReferenceCheck[];
  /** 行（0 始まり）ごとに、表の見出しの単位を使うか。関数は Worker をまたげないので、真偽の並びで渡す */
  headerUnitLines?: boolean[];
  /** 変数を書き戻す表と列（見出しに単位があれば、その単位の数で書く） */
  exportColumns?: Record<string, { table: string; column: string }>;
};

/** Worker をまたいだ設定を、buildCalcView の設定に戻す */
export function viewOptionsOf({ headerUnitLines: lines, ...rest }: CalcEvalOptions) {
  return { ...rest, ...headerUnitLines(lines) };
}

export type CalcEvalRequest = {
  id: number;
  source: string;
  tables?: TableColumnsIndex;
  rowNames?: TableRowNamesIndex;
  options: CalcEvalOptions;
  /** エンジンの文言（画面の言語の calc.*）。Worker の中では i18n を読まない */
  messages: Record<string, string>;
};

type WireColumn = Omit<CalcViewColumn, "texts"> & { packedTexts: string };
export type WireView = Omit<CalcView, "groups"> & {
  groups: (Omit<CalcView["groups"][number], "columns"> & { columns: WireColumn[] })[];
};

export type CalcEvalResponse =
  | { type: "ready" }
  | { type: "failed" }
  | { type: "result"; id: number; view: WireView | null };

const SEPARATOR = "\u0000";

export function toWireView(view: CalcView): WireView {
  return {
    ...view,
    groups: view.groups.map((g) => ({
      ...g,
      columns: g.columns.map(({ texts, ...c }) => ({ ...c, packedTexts: texts().join(SEPARATOR) })),
    })),
  };
}

export function fromWireView(view: WireView): CalcView {
  return {
    ...view,
    groups: view.groups.map((g) => ({
      ...g,
      columns: g.columns.map(({ packedTexts, ...c }) => ({
        ...c,
        texts: () => (c.length === 0 ? [] : packedTexts.split(SEPARATOR)),
      })),
    })),
  };
}
