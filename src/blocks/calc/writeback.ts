// 計算ブロック → 表への書き戻し
//
// 変数代入行（`w = 5 * table["配合表"]["比率"]`）の結果を、選んだ表の列へ
// 書き込む。式は calc 側に見えたまま、表には**値だけ**が入る（Excel の
// 計算列と違い、式がセルに隠れない）。
//
// 生きた同期: 元の列や式が変わるたびに書き戻し先も更新される。循環は
// 3 つのルールで防ぐ:
// 1. 書き戻せるのは変数代入行だけ（行の増減・並べ替えに強い、変数名で紐付け）
// 2. その calc が読んでいる列へは書けない（extractReadColumns で静的に抽出）。
//    cell() で 1 セルだけ読んでいる列へは書けるが、そのセルの行は書かない（extractReadCells）
// 3. セルの現在値と同じなら書き込まない（updateBlock しない = 収束する）
//
// 実際の書き込みはホスト（実エディタを持つ note-app / SidePeek）が行う。
// ブロックの render に渡る editor.document は古くなるため（実測）、calc 自身が
// 表を読み書きすると他セルを巻き戻す事故になる。calc は「書きたい内容」を
// ストアに宣言するだけで、ホストが最新の表と突き合わせて差分だけ書く。

import type { Node as ProseMirrorNode } from "prosemirror-model";
import type { Transaction } from "prosemirror-state";
import { NAME_PATTERN, toHalfWidth } from "./familiar";
import { readCellText } from "../../features/table-meta/table-cells";
import { columnIndexOf, skippedRowIndexes } from "../../features/table-meta/calc-cells";
import { withProtectionBypass } from "../../features/table-meta/column-protection";
import { ownSet } from "../../lib/own-table";

/** 書き戻し先。表は blockId で持つ（自動名「表 N」は表の増減でずれるため名前では持たない） */
export type CalcTarget = { tableBlockId: string; column: string };

/** 変数名 → 書き戻し先（calc の props.targets に JSON で保存する形） */
export type CalcTargets = Record<string, CalcTarget>;

/** calc 1 ブロックが宣言する書き込み内容 */
export type CalcWritebackRequest = {
  tableBlockId: string;
  column: string;
  /** データ行（2 行目以降）へ上から順に入れる文字列。行数より少ない分は空になる */
  texts: string[];
  /** 表側のバッジに出す計算ブロックの名前（無名なら undefined → 既定ラベル） */
  calcName?: string;
  /**
   * 書かない行の名前（表の 1 列目の文字）。式が cell() でこの列から読んでいる行で、
   * 基準の値を人が書く場所。読んでいるセルを上書きしなければ循環しない
   */
  skipRows?: string[];
};

/** props.targets（JSON）を安全に読む。壊れていたら空 */
export function parseCalcTargets(raw: string): CalcTargets {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: CalcTargets = {};
    for (const [name, t] of Object.entries(parsed as Record<string, unknown>)) {
      const target = t as Partial<CalcTarget> | null;
      if (target && typeof target.tableBlockId === "string" && typeof target.column === "string") {
        ownSet(out, name, { tableBlockId: target.tableBlockId, column: target.column });
      }
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * 変数の無い式の行に ⇥ を押したときに付ける変数名。v1, v2, … のうち、
 * どの行にもまだ代入されていない最初の名前。書き戻し先は変数名で紐付けるので、
 * 名前の無い行は書き戻せない — ならば押した瞬間に名付ければよい
 */
export function autoVariableName(source: string): string {
  const used = new Set<string>();
  for (const line of source.split("\n")) {
    const name = assignedVariableOf(line);
    if (name) used.add(name);
  }
  for (let n = 1; ; n += 1) {
    const candidate = `v${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

const ASSIGNMENT = new RegExp(`^\\s*(${NAME_PATTERN})\\s*=(?!=)`, "u");

/** 行が変数代入（`名前 = 式`）なら変数名を返す */
export function assignedVariableOf(line: string): string | null {
  const m = ASSIGNMENT.exec(toHalfWidth(line));
  return m ? m[1] : null;
}

/**
 * 式が読んでいる (表名, 列名) を "表名 列名" の集合で返す。
 * 書き戻し先の候補からこの列を外す（自分が読む列へ書くと発振するため）。
 * 静的なパターン抽出なので、変数経由の間接参照（t = "表"; table[t]…）は
 * 拾えない — その場合も同値スキップで書き込み自体は止まるが、
 * 循環設定を UI の時点で防ぐのはこの範囲まで
 */
export function extractReadColumns(source: string): Set<string> {
  const reads = new Set<string>();
  for (const m of source.matchAll(/table\[\s*"([^"]+)"\s*\]\s*\[\s*"([^"]+)"\s*\]/g)) {
    reads.add(`${m[1]} ${m[2]}`);
  }
  for (const m of source.matchAll(/\bcol(?:umn)?\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*\)/g)) {
    reads.add(`${m[1]} ${m[2]}`);
  }
  // cell("表", "行", "列") は列ではなく 1 セルを読む。その列へは書き戻せる —
  // 読んでいる行だけ書かずに残す（extractReadCells → skipRows）ので循環しない
  return reads;
}

/** cell("表", "行", "列") で読んでいるセル。書き戻しはこの行を飛ばす */
export type CalcReadCell = { table: string; row: string; column: string };

/**
 * 式が cell() で読んでいるセルを返す。量論表の基準行のように、同じ列の 1 セルを
 * 入力にして残りの行を計算で埋める形を許すため、書き戻しはこのセルを上書きしない。
 * extractReadColumns と同じく静的なパターン抽出（変数経由の参照は拾えない）
 */
export function extractReadCells(source: string): CalcReadCell[] {
  const cells: CalcReadCell[] = [];
  for (const m of source.matchAll(/\bcell\(\s*"([^"]+)"\s*,\s*"([^"]*)"\s*,\s*"([^"]+)"\s*\)/g)) {
    cells.push({ table: m[1], row: m[2].trim(), column: m[3] });
  }
  return cells;
}

/** 書き戻し先 (表名, 列名) のうち、式が cell() で読んでいる行の名前（重複なし） */
export function skipRowsFor(
  readCells: CalcReadCell[],
  tableName: string | undefined,
  column: string,
): string[] {
  if (!tableName) return [];
  const rows = new Set<string>();
  for (const c of readCells) {
    if (c.table === tableName && c.column === column) rows.add(c.row);
  }
  return [...rows];
}

/** セルの形式（tableCell / 旧 inline 配列）を保ったままテキストだけ差し替える */
function withCellText(cell: any, text: string): any {
  const content = text === "" ? [] : [{ type: "text", text, styles: {} }];
  if (cell && !Array.isArray(cell) && cell.type === "tableCell") {
    return { ...cell, content };
  }
  return content;
}

type CellEdit = { row: number; text: string };

/**
 * 変わるセルの中身だけを、取り消しの履歴に積まずに書き換える。書けなければ false。
 * - 履歴に積むと、⌘Z で戻した書き戻しを直後に書き直して新しい 1 手にしてしまい、
 *   利用者の編集まで戻れなくなる（入力が戻れば計算し直して追従する）
 * - 表ごと置き換えると、同じ表に打った手前の編集の行き先が無くなり、取り消せなくなる
 */
function writeCellsInPlace(editor: any, tableBlockId: string, colIdx: number, edits: readonly CellEdit[]): boolean {
  if (typeof editor.transact !== "function") return false;
  return editor.transact((tr: Transaction) => {
    let table: { node: ProseMirrorNode; pos: number } | null = null;
    tr.doc.descendants((node, pos) => {
      if (table) return false;
      if (node.attrs.id === tableBlockId && node.firstChild?.type.name === "table") {
        table = { node: node.firstChild, pos: pos + 1 };
      }
      return !table;
    });
    if (!table) return false;
    const { node: tableNode, pos: tablePos } = table as { node: ProseMirrorNode; pos: number };
    const ranges: { from: number; to: number; text: string }[] = [];
    for (const { row, text } of edits) {
      const rowNode = tableNode.maybeChild(row);
      const line = rowNode?.maybeChild(colIdx)?.firstChild;
      if (!rowNode || !line?.inlineContent) return false;
      let from = tablePos + 1;
      for (let r = 0; r < row; r++) from += tableNode.child(r).nodeSize;
      from += 1;
      for (let c = 0; c < colIdx; c++) from += rowNode.child(c).nodeSize;
      from += 2; // セル → 段落 → 中身
      ranges.push({ from, to: from + line.content.size, text });
    }
    tr.setMeta("addToHistory", false);
    // 後ろから書くと、前の位置がずれない
    for (const { from, to, text } of ranges.sort((a, b) => b.from - a.from)) {
      if (text === "") tr.delete(from, to);
      else tr.replaceWith(from, to, tr.doc.type.schema.text(text));
    }
    return true;
  });
}

/**
 * ストアに宣言された書き戻しを、いまの表に適用する。ホストが
 * onEditorContentChange（と宣言の変化）のたびに呼ぶ。差分が無ければ
 * 何もしないので、何度呼んでも安全（この冪等性が収束の要）。
 */
export function applyCalcWritebacks(
  editor: any,
  writebacks: Record<string, CalcWritebackRequest[]> | null | undefined,
): void {
  if (!editor || !writebacks) return;
  for (const requests of Object.values(writebacks)) {
    for (const req of requests) {
      const block = editor.getBlock?.(req.tableBlockId);
      if (!block || block.type !== "table") continue;
      const rows: any[] = block.content?.rows ?? [];
      if (rows.length < 2) continue;
      const colIdx = columnIndexOf(rows, req.column);
      if (colIdx < 0) continue; // 列が改名・削除されたら書かない（設定は残り、列を戻せば再開する）
      const skipped = skippedRowIndexes(rows, req.skipRows);
      const edits: CellEdit[] = [];
      const nextRows = rows.map((row, r) => {
        if (r === 0 || skipped.has(r)) return row;
        const want = (req.texts[r - 1] ?? "").trim();
        const cells: any[] = row.cells ?? [];
        if (colIdx >= cells.length) return row; // 形の崩れた行には触らない
        const current = readCellText(cells[colIdx]).trim();
        if (current === want) return row;
        edits.push({ row: r, text: want });
        const nextCells = [...cells];
        nextCells[colIdx] = withCellText(cells[colIdx], want);
        return { ...row, cells: nextCells };
      });
      if (edits.length > 0) {
        withProtectionBypass(() => {
          if (writeCellsInPlace(editor, req.tableBlockId, colIdx, edits)) return;
          editor.updateBlock(req.tableBlockId, { content: { ...block.content, rows: nextRows } });
        });
      }
    }
  }
}
