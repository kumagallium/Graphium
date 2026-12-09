// Excel の計画（plan.ts）から、Graphium のノートを組み立てる（純粋な関数）
//
// ノートの形:
//   段落: どの Excel から取り込んだか
//   シートごとに: 見出し＋表（名前はシート名）。入力の列と、Excel が計算していた列（計算済みの値）
//   見出し「Excel の式（取り込み時）」＋列ごとの式の規則（コードブロック）
// 計算していた列は、あとで計算ブロックが表へ書き戻す先になる（チャットの propose_calc が
// Excel の値と照らしてから書き戻しを決める）。式はノートに残るので、出どころを見返せる。

import type { GraphiumDocument } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import { describePlanForAi, type PlanSheet } from "./plan";

type T = (key: string, params?: Record<string, string>) => string;

const id = () => crypto.randomUUID();

const text = (value: string) => (value ? [{ type: "text", text: value, styles: {} }] : []);

const paragraph = (value: string) => ({
  id: id(),
  type: "paragraph",
  props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
  content: text(value),
  children: [],
});

const heading = (value: string, level: 2 | 3) => ({
  id: id(),
  type: "heading",
  props: { textColor: "default", backgroundColor: "default", textAlignment: "left", level },
  content: text(value),
  children: [],
});

const tableCell = (value: string) => ({
  type: "tableCell",
  content: text(value),
  props: { colspan: 1, rowspan: 1, backgroundColor: "default", textColor: "default", textAlignment: "left" },
});

function tableBlock(sheet: PlanSheet) {
  const header = sheet.columns.map((c) => c.name);
  const rows = [header, ...sheet.cells];
  return {
    id: id(),
    type: "table",
    props: { textColor: "default" },
    content: {
      type: "tableContent",
      columnWidths: header.map(() => undefined),
      rows: rows.map((r) => ({ cells: r.map(tableCell) })),
    },
    children: [],
  };
}

export function buildCalcNoteDocument(
  sheets: PlanSheet[],
  opts: { title: string; sourceFileId: string; sourceName: string; t: T; now?: string },
): GraphiumDocument {
  const { t } = opts;
  const now = opts.now ?? new Date().toISOString();
  const blocks: any[] = [paragraph(t("excelCalc.intro", { name: opts.sourceName }))];
  const tableMeta: Record<string, { caption: string }> = {};
  const shown = sheets.filter((s) => s.columns.length > 0);
  for (const sheet of shown) {
    blocks.push(heading(sheet.name, 2));
    const table = tableBlock(sheet);
    blocks.push(table);
    // 表の名前はシート名。計算ブロックは col("シート名", "列名") で読む
    tableMeta[table.id] = { caption: sheet.name };
    if (sheet.truncated) blocks.push(paragraph(t("excelCalc.truncated", { n: String(sheet.cells.length) })));
  }
  blocks.push(heading(t("excelCalc.formulasHeading"), 2));
  blocks.push(paragraph(t("excelCalc.formulasNote")));
  blocks.push({
    id: id(),
    type: "codeBlock",
    props: { language: "text" },
    content: text(describePlanForAi(shown)),
    children: [],
  });
  blocks.push(paragraph(""));
  return stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title: opts.title,
    pages: [{ id: "main", title: opts.title, blocks, labels: {}, provLinks: [], knowledgeLinks: [], tableMeta }],
    sourceDocumentFileId: opts.sourceFileId,
    sourceDocumentName: opts.sourceName,
    createdAt: now,
    modifiedAt: now,
  } as GraphiumDocument);
}
