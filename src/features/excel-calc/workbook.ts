// Excel (.xlsx) を、式も含めて読む（計算ブロックへ移すため）
//
// 素材の取り込み（office-import/xlsx.ts）はシートを CSV にするので、計算済みの値しか残らない。
// ここではセルごとに「計算済みの値」と「式」の両方を持ち、結合セル（見出しの 2 段目など）も読む。
//
// 決め事:
// - 共有式（下へコピーした式を Excel が縮めて保存する形 <f t="shared" si="0"/>）は、
//   元の式（ref を持つ <f>）をずらして各セルの式に戻す（formula-refs.ts の shiftFormula）
// - エラーの値（#DIV/0! など、t="e"）は空の値として読み、印を付ける
// - 細工されたファイルで重くならないよう、シート数・セル数・式の長さに上限を置く

import { OFFICE_UNZIP_LIMITS, OfficeTooLargeError, unzipOffice } from "../../lib/office-unzip";
import {
  parseCellRef,
  parseSharedStrings,
  parseWorkbookRels,
  parseWorkbookSheets,
  textOf,
} from "../office-import/xlsx";
import { shiftFormula } from "./formula-refs";

export type WorkbookCell = {
  /** 計算済みの値（式のセルも Excel が保存した値）。空・エラーは "" */
  value: string;
  /** 式（先頭の = は付けない）。無ければ undefined */
  formula?: string;
  /** 値がエラー（#DIV/0! など）だった */
  error?: boolean;
};

export type WorkbookSheet = {
  name: string;
  /** 行番号 → 列番号 → セル（1 始まり） */
  cells: Map<number, Map<number, WorkbookCell>>;
  /** 結合セルの範囲（1 始まり・両端を含む） */
  merges: { r1: number; c1: number; r2: number; c2: number }[];
  maxRow: number;
  maxCol: number;
  /** セル数の上限で、下の行を読まなかった */
  truncated?: boolean;
};

const MAX_SHEETS = 32;
const MAX_CELLS_PER_SHEET = 200_000;
const MAX_FORMULA_CHARS = 4_000;
/** 展開した共有式の字数の、ブック全体の上限（子のセルごとに式を持つので、小さなファイルでもメモリが尽きる） */
const MAX_SHARED_FORMULA_CHARS = 40_000_000;
/** 展開する 1 つの XML の大きさの上限 */
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

function readSheet(
  name: string,
  xml: string,
  parser: DOMParser,
  sharedStrings: string[],
  sharedBudget: { left: number },
): WorkbookSheet {
  const doc = parser.parseFromString(xml, "application/xml");
  const cells = new Map<number, Map<number, WorkbookCell>>();
  let maxRow = 0;
  let maxCol = 0;
  let count = 0;
  let truncated = false;
  // 共有式の元（si → 元のセルと式）と、あとで直すセル
  const masters = new Map<string, { row: number; col: number; text: string }>();
  const pending: { row: number; col: number; si: string }[] = [];

  outer: for (const rowEl of Array.from(doc.getElementsByTagName("row"))) {
    for (const cEl of Array.from(rowEl.children).filter((c) => c.tagName === "c")) {
      const pos = parseCellRef(cEl.getAttribute("r") ?? "");
      if (!pos) continue;
      if (++count > MAX_CELLS_PER_SHEET) {
        truncated = true;
        break outer;
      }
      const type = cEl.getAttribute("t") ?? "n";
      let value = "";
      let error = false;
      if (type === "inlineStr") {
        const isEl = cEl.getElementsByTagName("is")[0];
        value = isEl ? Array.from(isEl.getElementsByTagName("t")).map((t) => t.textContent ?? "").join("") : "";
      } else {
        const raw = cEl.getElementsByTagName("v")[0]?.textContent ?? "";
        if (type === "s") value = sharedStrings[Number(raw)] ?? "";
        else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
        else if (type === "e") error = true;
        else value = raw;
      }
      const cell: WorkbookCell = { value, ...(error ? { error } : {}) };
      const fEl = cEl.getElementsByTagName("f")[0];
      if (fEl) {
        const text = (fEl.textContent ?? "").trim();
        const si = fEl.getAttribute("si");
        if (fEl.getAttribute("t") === "shared" && si !== null) {
          // 元の式も、保存の時点で長さを切る（子のセルごとに全文を走査するため）
          if (text) masters.set(si, { row: pos.row, col: pos.col, text: text.slice(0, MAX_FORMULA_CHARS) });
          else pending.push({ row: pos.row, col: pos.col, si });
        }
        if (text) cell.formula = text.slice(0, MAX_FORMULA_CHARS);
      }
      const rowCells = cells.get(pos.row) ?? new Map<number, WorkbookCell>();
      rowCells.set(pos.col, cell);
      cells.set(pos.row, rowCells);
      maxRow = Math.max(maxRow, pos.row);
      maxCol = Math.max(maxCol, pos.col);
    }
  }
  // 共有式の子に、元の式をずらして入れる
  for (const p of pending) {
    const master = masters.get(p.si);
    const cell = cells.get(p.row)?.get(p.col);
    if (!master || !cell) continue;
    cell.formula = shiftFormula(master.text, p.row - master.row, p.col - master.col).slice(0, MAX_FORMULA_CHARS);
    sharedBudget.left -= cell.formula.length;
    if (sharedBudget.left < 0) throw new OfficeTooLargeError("shared formulas");
  }

  const merges: WorkbookSheet["merges"] = [];
  for (const m of Array.from(doc.getElementsByTagName("mergeCell"))) {
    const [a, b] = (m.getAttribute("ref") ?? "").split(":");
    const p1 = parseCellRef(a ?? "");
    const p2 = parseCellRef(b ?? a ?? "");
    if (p1 && p2) merges.push({ r1: Math.min(p1.row, p2.row), c1: Math.min(p1.col, p2.col), r2: Math.max(p1.row, p2.row), c2: Math.max(p1.col, p2.col) });
    if (merges.length > 10_000) break;
  }
  return { name, cells, merges, maxRow, maxCol, ...(truncated ? { truncated } : {}) };
}

/** .xlsx を読み、シートごとに値と式を返す */
export function readWorkbookWithFormulas(
  bytes: Uint8Array,
  maxSharedFormulaChars = MAX_SHARED_FORMULA_CHARS,
): { sheets: WorkbookSheet[]; truncated?: boolean } {
  // 要る XML だけを展開する（画像・埋め込みは読まない）。1 項目と合計の上限を超えたら
  // OfficeTooLargeError（展開で画面が固まる・メモリを使い切るのを防ぐ）
  const entries = unzipOffice(
    bytes,
    (name) =>
      name === "xl/workbook.xml" || name === "xl/_rels/workbook.xml.rels" || name === "xl/sharedStrings.xml" || /^xl\/worksheets\/[^/]+\.xml$/.test(name),
    { ...OFFICE_UNZIP_LIMITS, maxEntryBytes: MAX_ENTRY_BYTES },
  );
  const parser = new DOMParser();
  const workbookXml = textOf(entries, "xl/workbook.xml");
  const relsXml = textOf(entries, "xl/_rels/workbook.xml.rels");
  if (!workbookXml || !relsXml) return { sheets: [] };
  const sharedStringsXml = textOf(entries, "xl/sharedStrings.xml");
  const sharedStrings = sharedStringsXml ? parseSharedStrings(sharedStringsXml, parser) : [];
  const rels = parseWorkbookRels(relsXml, parser);
  const sheets: WorkbookSheet[] = [];
  let truncated = false;
  const sharedBudget = { left: maxSharedFormulaChars };
  for (const def of parseWorkbookSheets(workbookXml, parser)) {
    if (sheets.length >= MAX_SHEETS) {
      truncated = true;
      break;
    }
    const target = rels.get(def.rId);
    if (!target) continue;
    const path = target.startsWith("worksheets/") ? `xl/${target}` : target.startsWith("/xl/") ? target.slice(1) : target;
    const xml = textOf(entries, path);
    if (!xml) continue;
    sheets.push(readSheet(def.name, xml, parser, sharedStrings, sharedBudget));
  }
  return { sheets, ...(truncated ? { truncated } : {}) };
}
