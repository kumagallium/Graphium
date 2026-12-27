// Excel の式を機械的に訳した計算ブロックを、取り込んだノートに足す
//
// 流れ: translateWorkbook で訳す → ノートの表で試しに評価する → Excel が保存していた値と
// 列ごとに照らす → 計算ブロックを 1 つ足す。表へ書き戻すのは、全行が合った列だけ。
// 「入力が空なのに値がある行」だけで合わない列（手で書いた値・式を値で上書きした行）は、
// 書き戻すとその値が消えるので書き戻さない。それ以外で合わない列と、訳せなかった列は、
// あとでチャットに任せる（AI が設定されていれば）。
//
// 計算ブロックの変数は 1 つのブロックの中でしか読めず、シートをまたいで式が値を読むので、
// ブロックは 1 つにまとめる（上限を超えるときはコメントを落とし、それでも超えれば足さない）。

import type { GraphiumDocument } from "../../lib/document-types";
import {
  checkCalcSource,
  compareCalcColumns,
  isUncomputableOnly,
  normalizeCalcSource,
  trialEvaluateCalc,
  type CalcTrialEvaluator,
} from "../ai-assistant/edit-proposal/calc-proposal";
import type { PlanSheet } from "./plan";
import { translateWorkbook, type UntranslatedColumn } from "./translate";
import { ownSet } from "../../lib/own-table";

type T = (key: string, params?: Record<string, string>) => string;

/** チャットに任せる列（訳せなかった・訳したが合わなかった） */
export type LeftColumn = { sheet: string; column: string; letter: string; reason: string };

export type ExcelCalcOutcome = {
  /** 計算ブロックを足したか */
  added: boolean;
  /** 訳せた列の数 */
  translated: number;
  /** Excel の値と全行が合い、書き戻す列の数 */
  matched: number;
  /** 入力が空なのに値がある行だけで合わず、書き戻さない列の数 */
  uncomputable: number;
  /** チャットに任せる列 */
  left: LeftColumn[];
};

const id = () => crypto.randomUUID();

const text = (value: string) => (value ? [{ type: "text", text: value, styles: {} }] : []);

const paragraph = (value: string) => ({
  id: id(),
  type: "paragraph",
  props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
  content: text(value),
  children: [],
});

const heading = (value: string) => ({
  id: id(),
  type: "heading",
  props: { textColor: "default", backgroundColor: "default", textAlignment: "left", level: 2 },
  content: text(value),
  children: [],
});

/** 計算ブロックの上限に収まる式にする（収まらなければ null） */
function fitSource(raw: string): string | null {
  const source = normalizeCalcSource(raw);
  if (checkCalcSource(source) === null) return source;
  const bare = normalizeCalcSource(
    source
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("#"))
      .join("\n"),
  );
  return checkCalcSource(bare) === null ? bare : null;
}

/**
 * 訳した計算ブロックを doc に足す（doc はその場で書き換える）。
 * 足す場所は「Excel の式（取り込み時）」の見出しの前（無ければ末尾）
 */
export async function attachTranslatedCalc(
  doc: GraphiumDocument,
  sheets: PlanSheet[],
  opts: { t: T; formulasHeading: string; evaluate?: CalcTrialEvaluator; timeoutMs?: number },
): Promise<ExcelCalcOutcome> {
  const { t } = opts;
  const tr = translateWorkbook(sheets, { exceptionNote: (rows) => t("excelCalc.exceptionRows", { rows }) });
  // 文字の列（名前・日付）は計算ではないので、任せる先にも入れない
  const untranslated: LeftColumn[] = tr.untranslated.filter((u: UntranslatedColumn) => !u.text).map(({ sheet, column, letter, reason }) => ({ sheet, column, letter, reason }));
  const none: ExcelCalcOutcome = { added: false, translated: 0, matched: 0, uncomputable: 0, left: untranslated };
  if (!tr.source || tr.columns.length === 0) return none;

  const source = fitSource(tr.source);
  if (source === null) {
    const tooLong = tr.columns.map((c) => ({ sheet: c.sheet, column: c.column, letter: c.letter, reason: "the calculation is too long for one calc block" }));
    return { ...none, left: [...tooLong, ...untranslated] };
  }

  const page = doc.pages[0] as { blocks: any[]; tableMeta?: Record<string, { caption?: string }> };
  const captions: Record<string, string> = {};
  const tableIdBySheet = new Map<string, string>();
  for (const [blockId, meta] of Object.entries(page.tableMeta ?? {})) {
    if (!meta?.caption) continue;
    captions[blockId] = meta.caption;
    tableIdBySheet.set(meta.caption, blockId);
  }

  const trial = await trialEvaluateCalc(
    source,
    page.blocks,
    captions,
    opts.evaluate,
    opts.timeoutMs,
    tr.columns.map((c) => c.variable),
  );
  const byVariable = new Map(tr.columns.map((c) => [c.variable, c]));
  const { matched, mismatches } = compareCalcColumns(
    trial,
    tr.columns.map((c) => ({ variable: c.variable, table: c.sheet, column: c.column })),
  );
  const uncomputable = mismatches.filter(isUncomputableOnly);
  const wrong = mismatches.filter((m) => !isUncomputableOnly(m));

  // 書き戻し先: 全行が合った列だけ
  const targets: Record<string, { tableBlockId: string; column: string }> = {};
  for (const m of matched) {
    const tableBlockId = tableIdBySheet.get(m.table);
    if (tableBlockId) ownSet(targets, m.variable, { tableBlockId, column: m.column });
  }

  const left: LeftColumn[] = [
    ...wrong.map((m) => ({
      sheet: m.table,
      column: m.column,
      letter: byVariable.get(m.variable)?.letter ?? "",
      reason: m.reason ?? `the result differs from the value Excel saved in ${m.rows.length} row(s)`,
    })),
    ...untranslated,
  ];

  const lines = [t("excelCalc.calcSummary", { matched: String(matched.length), total: String(tr.columns.length) })];
  if (uncomputable.length > 0) lines.push(t("excelCalc.calcUncomputable", { n: String(uncomputable.length) }));
  if (left.length > 0) lines.push(t("excelCalc.calcLeft", { columns: left.map((l) => `${l.sheet} / ${l.column}`).join("、") }));

  const blocks = [
    heading(t("excelCalc.calcHeading")),
    ...lines.map(paragraph),
    {
      id: id(),
      type: "calc",
      props: {
        source,
        results: "",
        name: t("excelCalc.calcName"),
        targets: Object.keys(targets).length > 0 ? JSON.stringify(targets) : "",
      },
      children: [],
    },
  ];
  const at = page.blocks.findIndex(
    (b) => b?.type === "heading" && Array.isArray(b.content) && b.content.map((c: any) => c?.text ?? "").join("") === opts.formulasHeading,
  );
  page.blocks.splice(at >= 0 ? at : page.blocks.length, 0, ...blocks);
  return { added: true, translated: tr.columns.length, matched: matched.length, uncomputable: uncomputable.length, left };
}

/** チャットに残りを頼む文（任せる列が無ければ null） */
export function promptForLeftColumns(left: LeftColumn[], t: T): string | null {
  if (left.length === 0) return null;
  const list = left
    .slice(0, 30)
    .map((l) => `- ${l.sheet} / ${l.column}${l.letter ? ` (Excel ${l.letter})` : ""}: ${l.reason}`)
    .join("\n");
  return t("excelCalc.chatPromptLeft", { list });
}
