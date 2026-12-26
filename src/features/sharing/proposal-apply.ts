// 「変更の提案」を元の作者の手元ノートへ取り込む（純関数・React 非依存）。仕様 §25b A。
//
// 何をするか:
//   8a の差分エンジン（proposal-diff）が出した項目のうち、選ばれた id だけを
//   mine（作者の現在の本文）へ適用し、新しい GraphiumDocument を返す。
//   mine は一切変更しない（構造化クローンの上で組み立てる）。
//
// 守ること: 取り込まれるのは差分の画面でチェックが付いている項目だけ。
//   - 削除はそのブロックだけを外し、下の段のブロックは 1 つ上の段へ引き上げて残す
//   - 追加はそのブロック自身だけを入れる。子は子の項目が選ばれたときに、取り込んだ親の下へ入る
//     （利用者が選べる親を取り込まないとき、その子は入れない。作者が消した段のように
//     選べない親の下の子は、1 つ上の段へ入れる）
//   - 提案が持ち込む mcpApp には「開くまで読み込まない」印を付ける
//   - 計算の答えと会議の書き出し先の控え（LOCAL_ONLY_PROPS）は案から受け取らない。
//     Python の結果は受け取るが、表への書き込みの控えは手元のもの（コードが違えば外す）
//   - ブックマークの domain（カードに出る行き先の表示）は、案の値でなく url から出し直す
//   - 手元にあるラベルと provLinks は変えない。案から足すのは、取り込んだブロックの、手元に無い分だけ
//   - 新しく入る行は、手元で使っている行の識別子（tableRowIdentity）を持ち込めない
//
// 何をしないか:
//   - pages[1..] は触らない（比べていないので取り込みようがない）。skipped に理由が入る
//   - knowledgeLinks / noteLinks（提案者ローカルの id）/ highlights（範囲がずれる）は運ばない
//   - 実エディタへの反映・来歴の記録・保存は呼び出し側（note-app）の仕事
//
// 表の扱い:
//   セルの書き換えは提案側のセルの中身（リンク・数式を含む）を入れる。
//   提案側の中身は、エディタが描く形へそろえてから読む（proposal-normalize）。
//   先頭セルの tableRowIdentity（行の永続 id）は壊さない。
//   列の増減で先頭セルが入れ替わったときは identity を新しい先頭セルへ移す。
//   columnWidths / headerRows などは `{ ...content, rows }` で持ち越す。

import type { GraphiumDocument } from "../../lib/document-types";
import type { BlockLink } from "../../lib/block-link-types";
import { gateForeignPanels } from "../../blocks/mcp-app/foreign-gate";
import { extractDomain } from "../asset-browser/media-index";
import { collectTableTexts } from "../../blocks/calc/table-scope";
import { parseCalcTargets, type CalcTargets } from "../../blocks/calc/writeback";
import { syncPythonOutputWrites } from "../../blocks/python/tables";
import {
  LOCAL_ONLY_PROPS,
  pythonOutputSignature,
  pythonOutputWithWritesOf,
  withKeptMediaUrl,
} from "./proposal-block-text";
import { normalizeProposalBlocks } from "./proposal-normalize";
import { withoutUnusedSettings } from "../block-lifecycle/hidden-settings";
import { liveBlocksOf } from "../block-lifecycle/live-blocks";
import { withCellContentFrom } from "../table-meta/table-cells";
import { TABLE_ROW_IDENTITY_STYLE, tableRowIdentityOfCell } from "../../lib/table-row-identity";
import {
  readTableSnapshot,
  type BlockChange,
  type ProposalDiff,
  type TableCellChange,
} from "./proposal-diff";
import { isChangeSelectable } from "./proposal-selection";
import { ownGet, ownSet } from "../../lib/own-table";

// ──────────────────────────────────────────────
// 型
// ──────────────────────────────────────────────

export type ApplyProposalChangesInput = {
  /** 元のノートの現在の本文（作者側）。この関数は書き換えない */
  mine: GraphiumDocument;
  /** 提案の本文 */
  theirs: GraphiumDocument;
  /** computeProposalDiff の結果 */
  diff: ProposalDiff;
  /** 取り込む項目の id（BlockChange.id / TableCellChange.id / "title"） */
  selected: ReadonlySet<string>;
};

export type ApplyProposalChangesResult = {
  /** 取り込み後の本文（mine とは別物） */
  doc: GraphiumDocument;
  /** 実際に適用できた項目の数 */
  applied: number;
  /**
   * 適用できなかった理由。
   *   "multiple-pages"        … 2 ページ目以降があるので 1 ページ目だけ扱った
   *   "not-found:<項目 id>"    … 対象のブロックが手元に見つからなかった
   *   "table-unreadable:<id>" … 表として読めなかった
   *   "parent-not-selected:<項目 id>" … 追加先の親（提案で新しく入る段）を取り込まないので入れなかった
   *   "duplicate-id:<項目 id>"  … 同じ id のブロックが手元にあるので、新しくは入れなかった
   */
  skipped: string[];
};

// ──────────────────────────────────────────────
// 木の操作（すべてクローンの上で行う）
// ──────────────────────────────────────────────

/** レイアウトの器。差分エンジンと同じく項目にはせず、位置決めの手がかりにもしない */
const LAYOUT_BLOCK_TYPES = new Set(["columnList", "column"]);

function clone<T>(value: T): T {
  return structuredClone(value);
}

type Found = { list: any[]; index: number };

/** 木をたどってブロックを探す（親配列と位置つき） */
function findBlock(blocks: any[], id: string): Found | null {
  if (!id) return null;
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (!block || typeof block !== "object") continue;
    if (block.id === id) return { list: blocks, index: i };
    if (Array.isArray(block.children)) {
      const found = findBlock(block.children, id);
      if (found) return found;
    }
  }
  return null;
}

function hasBlock(blocks: any[], id: string): boolean {
  return findBlock(blocks, id) !== null;
}

/** 提案側の平坦化。並び順は差分エンジン（proposal-diff）と同じ */
type TheirsFlat = { block: any; parent: number | null };

function flattenTheirs(blocks: any[]): TheirsFlat[] {
  const out: TheirsFlat[] = [];
  const visit = (list: any[], parent: number | null): void => {
    for (const block of list ?? []) {
      if (!block || typeof block !== "object") continue;
      const type = typeof block.type === "string" ? block.type : "";
      let childParent = parent;
      if (!LAYOUT_BLOCK_TYPES.has(type)) {
        childParent = out.length;
        out.push({ block, parent });
      }
      if (Array.isArray(block.children)) visit(block.children, childParent);
    }
  };
  visit(blocks ?? [], null);
  return out;
}

/** 根から対象ブロックまでの道筋（親配列と位置つき） */
function findPath(blocks: any[], target: any): (Found & { block: any })[] | null {
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (!block || typeof block !== "object") continue;
    const step = { list: blocks, index, block };
    if (block === target) return [step];
    if (Array.isArray(block.children)) {
      const rest = findPath(block.children, target);
      if (rest) return [step, ...rest];
    }
  }
  return null;
}

// ──────────────────────────────────────────────
// 表
// ──────────────────────────────────────────────

/** インラインに載った行 identity を読む（link の入れ子も見る） */
function readInlineIdentity(inlines: any[]): string | undefined {
  for (const inline of inlines ?? []) {
    const value = inline?.styles?.[TABLE_ROW_IDENTITY_STYLE];
    if (typeof value === "string" && value) return value;
    if (inline?.type === "link" && Array.isArray(inline.content)) {
      const nested = readInlineIdentity(inline.content);
      if (nested) return nested;
    }
  }
  return undefined;
}

function cellContent(cell: any): any[] | null {
  if (Array.isArray(cell)) return cell;
  if (cell?.type === "tableCell" && Array.isArray(cell.content)) return cell.content;
  return null;
}

function readCellIdentity(cell: any): string | undefined {
  return readInlineIdentity(cellContent(cell) ?? []);
}

/** その行のどこかのセルに載っている identity（列の増減で先頭がずれた場合の拾い直し） */
function readRowIdentityAnywhere(row: any): string | undefined {
  for (const cell of row?.cells ?? []) {
    const found = readCellIdentity(cell);
    if (found) return found;
  }
  return undefined;
}

function emptyCell(): any {
  return { type: "tableCell", props: {}, content: [] };
}

function tableRows(block: any): any[] {
  return Array.isArray(block?.content?.rows) ? block.content.rows : [];
}

/** rows だけ差し替えた表ブロック（columnWidths / headerRows などはそのまま持ち越す） */
function withRows(block: any, rows: any[], columnWidths?: any[]): any {
  const content: Record<string, any> = { ...(block.content ?? {}), rows };
  if (columnWidths) content.columnWidths = columnWidths;
  return { ...block, content };
}

/** 列を足し引きした後、行 identity が先頭セルに載った状態へ戻す */
function restoreRowIdentities(rows: any[]): any[] {
  return rows.map((row, index) => {
    if (index === 0 || !Array.isArray(row?.cells) || row.cells.length === 0) return row;
    const identity = readRowIdentityAnywhere(row);
    if (!identity || readCellIdentity(row.cells[0]) === identity) return row;
    const first = row.cells[0];
    const content = cellContent(first) ?? [];
    if (content.length === 0) return row;
    const next = content.map((inline: any) =>
      inline && typeof inline === "object" && inline.type !== "link"
        ? { ...inline, styles: { ...(inline.styles ?? {}), [TABLE_ROW_IDENTITY_STYLE]: identity } }
        : inline,
    );
    const cells = [...row.cells];
    cells[0] = Array.isArray(first) ? next : { ...first, content: next };
    return { ...row, cells };
  });
}

function columnWidthsOf(block: any): any[] | undefined {
  const widths = block?.content?.columnWidths;
  return Array.isArray(widths) ? [...widths] : undefined;
}

/** 行内の中身から、drop が真になる行の識別子を外した写し（リンクの中も見る） */
function withoutIdentities(inlines: any[], drop: (identity: string) => boolean): any[] {
  return inlines.map((inline) => {
    if (!inline || typeof inline !== "object") return inline;
    const next = { ...inline };
    if (Array.isArray(inline.content)) next.content = withoutIdentities(inline.content, drop);
    const identity = inline.styles?.[TABLE_ROW_IDENTITY_STYLE];
    if (identity !== undefined && drop(String(identity))) {
      const { [TABLE_ROW_IDENTITY_STYLE]: _dropped, ...styles } = inline.styles;
      next.styles = styles;
    }
    return next;
  });
}

function scrubCell(cell: any, drop: (identity: string) => boolean): any {
  const content = cellContent(cell);
  if (!content) return cell;
  const next = withoutIdentities(content, drop);
  return Array.isArray(cell) ? next : { ...cell, content: next };
}

/** 文書の全ページ・全部の表で使っている行の識別子 */
function collectRowIdentities(doc: GraphiumDocument): Set<string> {
  const used = new Set<string>();
  const scan = (inlines: any[]): void => {
    for (const inline of inlines) {
      const identity = inline?.styles?.[TABLE_ROW_IDENTITY_STYLE];
      if (typeof identity === "string" && identity) used.add(identity);
      if (Array.isArray(inline?.content)) scan(inline.content);
    }
  };
  const walk = (blocks: any[]): void => {
    for (const block of blocks ?? []) {
      for (const row of tableRows(block)) {
        for (const cell of row?.cells ?? []) scan(cellContent(cell) ?? []);
      }
      if (Array.isArray(block?.children)) walk(block.children);
    }
  };
  for (const page of doc.pages ?? []) walk(page.blocks ?? []);
  return used;
}

/**
 * 提案の表（新しく入る・置き換わる）から、手元で使っている行の識別子を外す。
 * 持ち込めると、保存時の正規化で、もとからある行のほうが振り直される。
 * 置き換える表（current）自身の行の識別子だけは、先頭セルに 1 回ずつ残せる
 */
function scrubTableIdentities(block: any, current: any | null, used: ReadonlySet<string>): any {
  if (block?.type !== "table" || !Array.isArray(block.content?.rows)) return block;
  const own = new Set(tableRows(current).slice(1).map((row) => tableRowIdentityOfCell(row?.cells?.[0])));
  const claimed = new Set<string>();
  const rows = tableRows(block).map((row, r) => {
    if (!Array.isArray(row?.cells)) return row;
    const cells = row.cells.map((cell: any, c: number) =>
      scrubCell(cell, (id) => used.has(id) && !(r > 0 && c === 0 && own.has(id) && !claimed.has(id))),
    );
    const kept = r > 0 ? tableRowIdentityOfCell(cells[0]) : undefined;
    if (kept) claimed.add(kept);
    return { ...row, cells };
  });
  return withRows(block, rows);
}

/**
 * 案から受け取らない欄を、手元の値にする。計算の答えは、式が手元と同じときだけ残し、違えば空にする
 * （開いたときに計算し直す）。新しいブロックではどれも空にする
 */
function keepLocalOnlyProps(next: any, current: any | null): any {
  const keys = LOCAL_ONLY_PROPS.get(next?.type);
  if (!keys) return next;
  const local = current?.type === next.type ? (current.props ?? {}) : null;
  const keep =
    local !== null && (next.type !== "calc" || String(local.source ?? "") === String(next.props?.source ?? ""));
  const props: Record<string, any> = { ...(next.props ?? {}) };
  for (const key of keys) {
    // 新しく入る会議ブロックの開閉と伏せ字の設定は、ほかのブロックを指さないので案のままにする
    if (!keep && (key === "expanded" || key === "maskSensitive")) continue;
    ownSet(props, key, keep ? (ownGet<any>(local, key) ?? (key === "expanded" || key === "maskSensitive" ? false : "")) : "");
  }
  return { ...next, props };
}

const samePythonCode = (a: any, b: any): boolean => String(a?.props?.code ?? "") === String(b?.props?.code ?? "");

/** コードも結果も同じ Python ブロックか */
const samePythonResult = (a: any, b: any): boolean =>
  a?.type === "python" &&
  b?.type === "python" &&
  samePythonCode(a, b) &&
  pythonOutputSignature(a.props?.output) === pythonOutputSignature(b.props?.output);

/**
 * Python の結果と計算の書き戻し先を、手元に入れる形にする。
 * Python は、コードも結果も手元と同じなら手元の結果を残す（図の id も書き込みの控えも手元のまま）。結果だけが
 * 違えば、案の結果に手元の控えを付けて入れる。コードが違えば控えは外す（残すと、案のコードが、許した覚えの
 * 無い値をその列へ書ける）。
 * 計算は、書き戻し先の表を手元の id に読み替える（どの表のどの列へ書くかは差分に出ている）
 */
function localizeResults(next: any, current: any | null, localIdOf: (id: string) => string): any {
  if (next?.type === "python") {
    const local = current?.type === "python" && samePythonCode(current, next) ? current.props?.output : null;
    const output = next.props?.output;
    const kept = samePythonResult(current, next) ? (local ?? "") : pythonOutputWithWritesOf(output, local);
    return { ...next, props: { ...next.props, output: kept } };
  }
  if (next?.type === "calc") {
    const targets: CalcTargets = {};
    const incoming = Object.entries(parseCalcTargets(String(next.props?.targets ?? "")));
    for (const [name, target] of incoming) {
      ownSet(targets, name, { ...target, tableBlockId: localIdOf(target.tableBlockId) });
    }
    return { ...next, props: { ...next.props, targets: incoming.length > 0 ? JSON.stringify(targets) : "" } };
  }
  return next;
}

/**
 * 取り込んだ表へ書いている Python の控えを、取り込んだあとの中身に合わせる。前の値のまま残すと、
 * 開いている間ずっと前の値を表へ入れ直し、取り込んだ値が黙って消える。
 * theirs は手元の id → 案の Python ブロック。結果が案と同じなら、案の実行のときの行の構成も当たるものとする
 */
function syncPythonWrites(blocks: any[], tableIds: ReadonlySet<string>, theirs: ReadonlyMap<string, any>): void {
  if (tableIds.size === 0) return;
  const tables = collectTableTexts(blocks, new Map([...tableIds].map((id) => [id, id])));
  const visit = (list: any[]): void => {
    for (const block of list) {
      if (block?.type === "python") {
        const their = theirs.get(block.id);
        const ran = samePythonResult(block, their) ? their.props?.output : undefined;
        const output = syncPythonOutputWrites(block.props?.output, tables, ran);
        if (output !== null) block.props = { ...block.props, output };
      }
      if (Array.isArray(block?.children)) visit(block.children);
    }
  };
  visit(blocks);
}

/** ブックマークの domain が url のホストと違えば、url から出し直す（手元と同じ組はそのまま） */
function withUrlDomain(next: any, current: any | null): any {
  if (next?.type !== "bookmark" || !next.props?.domain) return next;
  if (current?.props?.url === next.props.url && current?.props?.domain === next.props.domain) return next;
  const domain = extractDomain(String(next.props.url ?? ""));
  return domain === next.props.domain ? next : { ...next, props: { ...next.props, domain } };
}

/**
 * 表のセル項目を適用する。行と列は、すべて取り込む前の表に対する指示として先に決めてから、
 * 並びを 1 回で組み立てる（途中の表を位置で引き直すと、行の鍵 index:N が別の行を指す）。
 */
function applyTableCellChanges(
  mineBlock: any,
  theirsBlock: any,
  changes: TableCellChange[],
  selected: ReadonlySet<string>,
  used: ReadonlySet<string>,
): { block: any; applied: string[]; skipped: string[] } {
  const applied: string[] = [];
  const skipped: string[] = [];
  // 行・列の対応付けは差分と同じ読み方にする
  const work = normalizeProposalBlocks([mineBlock])[0];
  const mineSnap = readTableSnapshot(mineBlock);
  const baseSnap = readTableSnapshot(work);
  const theirsSnap = readTableSnapshot(theirsBlock);
  if (!mineSnap || !baseSnap || !theirsSnap) {
    for (const change of changes) {
      if (selected.has(change.id)) skipped.push(`table-unreadable:${change.id}`);
    }
    return { block: mineBlock, applied, skipped };
  }

  const baseRows = tableRows(work);
  const theirsRows = tableRows(theirsBlock);
  const columnAt = (key: string | undefined): number =>
    key ? baseSnap.columns.findIndex((column) => column.key === key) : -1;
  const rowAt = (key: string | undefined): number =>
    key ? baseSnap.rows.findIndex((row) => row.key === key) : -1;
  const chosen = changes.filter((change) => selected.has(change.id));

  // ── 指示を集める（位置はすべて取り込む前の表のもの）──
  const removedRows = new Set<number>();
  const removedColumns = new Set<number>();
  for (const change of chosen) {
    if (change.kind === "rowRemoved") {
      const r = rowAt(mineSnap.rows[change.rowIndex]?.key);
      if (r < 0 || removedRows.has(r)) {
        skipped.push(`not-found:${change.id}`);
        continue;
      }
      removedRows.add(r);
      applied.push(change.id);
    } else if (change.kind === "columnRemoved") {
      const c = columnAt(mineSnap.columns[change.columnIndex]?.key);
      if (c < 0 || removedColumns.has(c)) {
        skipped.push(`not-found:${change.id}`);
        continue;
      }
      removedColumns.add(c);
      applied.push(change.id);
    }
  }

  /** 書き換え: "行:列"（行は見出しが -1） → 提案側のセル */
  const writes = new Map<string, { r: number; c: number; cell: any }>();
  for (const change of chosen) {
    if (change.kind !== "cellModified") continue;
    const isHeader = change.rowIndex < 0;
    const r = isHeader ? -1 : rowAt(theirsSnap.rows[change.rowIndex]?.key);
    const column = theirsSnap.columns[change.columnIndex];
    const c = columnAt(column?.key);
    const at = `${r}:${c}`;
    if (!column || c < 0 || (!isHeader && (r < 0 || removedRows.has(r))) || writes.has(at)) {
      skipped.push(`not-found:${change.id}`);
      continue;
    }
    writes.set(at, { r, c, cell: theirsRows[change.rowIndex + 1]?.cells?.[column.index] });
    applied.push(change.id);
  }

  // 列の並び: 取り込む前の列（from）に、足す列（source = 提案側の列）を挟む
  type Slot = { key: string; from?: number; source?: number };
  const layout: Slot[] = baseSnap.columns.map((column, from) => ({ key: column.key, from }));
  for (const change of chosen) {
    if (change.kind !== "columnAdded") continue;
    const source = theirsSnap.columns[change.columnIndex];
    if (!source) {
      skipped.push(`not-found:${change.id}`);
      continue;
    }
    applied.push(change.id);
    if (layout.some((slot) => slot.key === source.key)) continue;
    const prevKey = theirsSnap.columns[change.columnIndex - 1]?.key;
    const prevAt = prevKey ? layout.findIndex((slot) => slot.key === prevKey) : -1;
    const at = prevAt >= 0 ? prevAt + 1 : change.columnIndex === 0 ? 0 : layout.length;
    layout.splice(at, 0, { key: source.key, source: source.index });
  }

  // 行の並び: 取り込む前の行（from）に、足す行（raw = 提案側の行）を挟む
  type Line = { key: string; from?: number; raw?: any };
  const lines: Line[] = baseSnap.rows.map((row, from) => ({ key: row.key, from }));
  for (const change of chosen) {
    if (change.kind !== "rowAdded") continue;
    const source = theirsSnap.rows[change.rowIndex];
    const raw = theirsRows[change.rowIndex + 1];
    if (!source || !raw) {
      skipped.push(`not-found:${change.id}`);
      continue;
    }
    applied.push(change.id);
    // すでに同じ行がある（別の項目で入った）ので何もしない
    if (lines.some((line) => line.key === source.key)) continue;
    // 提案側で 1 つ前にあった行の後ろへ。無ければ先頭 / 末尾
    const prevKey = theirsSnap.rows[change.rowIndex - 1]?.key;
    const prevAt = prevKey ? lines.findIndex((line) => line.key === prevKey) : -1;
    const at = prevAt >= 0 ? prevAt + 1 : change.rowIndex === 0 ? 0 : lines.length;
    lines.splice(at, 0, { key: source.key, raw });
  }

  // ── 組み立て ──
  const addsColumn = layout.length > baseSnap.columns.length;
  /** 取り込む前の行（見出しは index 0）に、書き換えと列の足し引きを当てる */
  const buildExisting = (index: number): any => {
    const row = baseRows[index];
    const own = [...writes.values()].filter((write) => write.r === index - 1);
    if (own.length === 0 && !addsColumn && removedColumns.size === 0) return row;
    const cells = [...(row?.cells ?? [])];
    // 提案側のセルの中身をそのまま入れる（文字だけを書くとリンクの行き先と数式が落ちる）
    for (const { c, cell } of own) {
      while (cells.length <= c) cells.push(emptyCell());
      cells[c] = withCellContentFrom(cells[c], cell);
    }
    if (addsColumn) {
      while (cells.length < baseSnap.columns.length) cells.push(emptyCell());
      const key = index > 0 ? baseSnap.rows[index - 1]?.key : undefined;
      const theirsRow = index === 0 ? 0 : theirsSnap.rows.findIndex((r) => r.key === key) + 1;
      layout.forEach((slot, at) => {
        if (slot.source === undefined) return;
        const found = index === 0 || theirsRow > 0 ? theirsRows[theirsRow]?.cells?.[slot.source] : undefined;
        // 足す列のセルは手元の行の一部になるので、行の識別子は持ち込まない
        cells.splice(at, 0, scrubCell(clone(found ?? emptyCell()), () => true));
      });
    }
    return { ...row, cells };
  };

  let existing = baseRows.map((_, index) => buildExisting(index));
  const widths = columnWidthsOf(work);
  if (addsColumn) {
    existing = restoreRowIdentities(existing);
    layout.forEach((slot, at) => {
      if (slot.source !== undefined) widths?.splice(at, 0, undefined);
    });
  }
  const isRemoved = (slot: Slot) => slot.from !== undefined && removedColumns.has(slot.from);
  if (removedColumns.size > 0) {
    // 後ろから外すと、手前の位置がずれない
    for (let at = layout.length - 1; at >= 0; at -= 1) {
      if (!isRemoved(layout[at])) continue;
      existing = existing.map((row) => {
        const cells = [...(row?.cells ?? [])];
        if (at < cells.length) cells.splice(at, 1);
        return { ...row, cells };
      });
      if (widths && at < widths.length) widths.splice(at, 1);
    }
    existing = restoreRowIdentities(existing);
  }

  const columns = layout.filter((slot) => !isRemoved(slot));
  const rows = [
    existing[0],
    ...lines.flatMap((line) => {
      if (line.from !== undefined) return removedRows.has(line.from) ? [] : [existing[line.from + 1]];
      // 提案側の列順を手元の列順へ組み替える。手元にしかない列は空セル
      const cells = columns.map((slot) => {
        const at = theirsSnap.columns.findIndex((c) => c.key === slot.key);
        if (at < 0) return emptyCell();
        return scrubCell(clone(line.raw.cells?.[at] ?? emptyCell()), (id) => used.has(id));
      });
      return [{ ...clone(line.raw), cells }];
    }),
  ];

  return { block: withRows(work, rows, widths), applied, skipped };
}

// ──────────────────────────────────────────────
// 本体
// ──────────────────────────────────────────────

/** 元側のブロック id（id 以外で対応付いたときは mineBlockId が入っている） */
function mineIdOf(change: BlockChange): string {
  return change.mineBlockId || change.blockId;
}

/**
 * カスタムブロック（mcpApp）の htmlTables（同じノートの表を HTML に渡す選び）を、取り込み後の blocks で手元の値に戻す。
 * 提案の側が同じノート id・同じ HTML の選びを持ち込んでも、利用者が選んでいない表は渡さない。
 * blocks はその場で書き換える（applyProposalChanges が複製した配列）
 */
function keepLocalHtmlTables(mineBlocks: any[], blocks: any[]): void {
  const local = new Map<string, string>();
  const collect = (list: any[]): void => {
    for (const b of list ?? []) {
      if (b?.type === "mcpApp" && typeof b.id === "string" && typeof b.props?.htmlTables === "string") {
        local.set(b.id, b.props.htmlTables);
      }
      if (b?.children?.length) collect(b.children);
    }
  };
  collect(mineBlocks);
  const apply = (list: any[]): void => {
    for (const b of list ?? []) {
      if (b?.type === "mcpApp" && b.props && b.props.htmlTables !== (local.get(b.id) ?? "")) {
        b.props = { ...b.props, htmlTables: local.get(b.id) ?? "" };
      }
      if (b?.children?.length) apply(b.children);
    }
  };
  apply(blocks);
}

/**
 * 「変更」の項目で丸ごと置き換えるブロック。id と子ブロックは手元のまま
 * （子は差分の別項目として扱われるので、ここで持ち込むと二重になる）。
 * 媒体は、名前が同じに見えるときは手元の url を保つ（withKeptMediaUrl）
 */
function replacementBlock(
  current: any,
  source: any,
  used: ReadonlySet<string>,
  localIdOf: (id: string) => string,
): any {
  const kept = keepLocalOnlyProps(
    scrubTableIdentities(clone({ ...source, id: current.id, children: [] }), current, used),
    current,
  );
  const next = withUrlDomain(withKeptMediaUrl(current, localizeResults(kept, current, localIdOf)), current);
  const [gated] = gateForeignPanels<any>([next]);
  return { ...gated, children: current.children ?? [] };
}

/**
 * 選んだ項目だけを手元の本文へ取り込む。純関数で、mine は変更しない。
 */
export function applyProposalChanges(
  input: ApplyProposalChangesInput,
): ApplyProposalChangesResult {
  const { mine, theirs, diff, selected } = input;
  const skipped: string[] = [];
  let applied = 0;

  if ((mine.pages?.length ?? 0) > 1 || (theirs.pages?.length ?? 0) > 1) {
    skipped.push("multiple-pages");
  }

  const minePage = mine.pages?.[0];
  const theirsPage = theirs.pages?.[0];
  if (!minePage) return { doc: mine, applied: 0, skipped };

  const blocks: any[] = clone(minePage.blocks ?? []);
  const usedIdentities = collectRowIdentities(mine);
  // 差分の画面と同じ形にそろえてから取り込む（画面に出ていない文字や設定を持ち込まない）
  const normalized: any[] = normalizeProposalBlocks(theirsPage?.blocks ?? []);
  const theirsBlocks = withoutUnusedSettings(normalized, liveBlocksOf(normalized));
  const theirsFlat = flattenTheirs(theirsBlocks);

  // 提案側 id → 手元 id。差分の画面が使ったのと同じ対応表で引く（提案に同じ id が 2 つあるとき、
  // 項目の側の対応を混ぜると、計算の書き戻し先が、画面に出した表と別の表になる）
  const localIdOf = (theirsId: string): string => diff.mineIds?.get(theirsId) ?? theirsId;

  /** 画面に出したのと同じ提案側ブロック。並び順が合わなければ id で引く */
  const theirsBlockOf = (change: BlockChange): any | null => {
    const at = change.theirsIndex;
    if (at !== undefined && theirsFlat[at]?.block.id === change.blockId) return theirsFlat[at].block;
    const found = findBlock(theirsBlocks, change.blockId);
    return found ? found.list[found.index] : null;
  };
  const theirsIndexOf = (change: BlockChange): number => {
    const block = theirsBlockOf(change);
    const at = block ? theirsFlat.findIndex((flat) => flat.block === block) : -1;
    return at >= 0 ? at : Number.MAX_SAFE_INTEGER;
  };

  // 提案で新しく入る段（追加の項目）と、そのうち実際に取り込んだものの写し
  const addedAt = new Set(
    diff.blocks.filter((change) => change.kind === "added").map(theirsIndexOf),
  );
  // そのうち利用者が取り込むかを選べるもの。作者が消した段は選べないので、下の子を止める理由にしない
  const declinableAt = new Set(
    diff.blocks
      .filter((change) => change.kind === "added" && isChangeSelectable(change.by))
      .map(theirsIndexOf),
  );
  const addedCopies = new Map<number, any>();
  const localBlockAt = (at: number): any | null => {
    const copy = addedCopies.get(at);
    // 写しが移動中のブロックの中にあるときは使わない（そこへ差し込むと輪ができ、部分木が文書から外れる）
    if (copy) return findPath(blocks, copy) ? copy : null;
    if (addedAt.has(at)) return null;
    const found = findBlock(blocks, localIdOf(theirsFlat[at].block.id));
    return found ? found.list[found.index] : null;
  };

  /**
   * 提案側の親にあたる手元のブロック（null は一番上の段）。
   * missingNewParent は「親が選べる追加の項目で、取り込んでいない」
   */
  const localParentOf = (at: number): { parent: any | null; missingNewParent: boolean } => {
    let missingNewParent = false;
    for (let p = theirsFlat[at]?.parent ?? null; p !== null; p = theirsFlat[p].parent) {
      const parent = localBlockAt(p);
      if (parent) return { parent, missingNewParent };
      if (declinableAt.has(p)) missingNewParent = true;
    }
    return { parent: null, missingNewParent };
  };

  /** 提案側で手前にあり手元にもあるブロックを遡り、親の段を合わせてその後ろへ入れる */
  const placeBlock = (at: number, block: any, parent: any | null): void => {
    if (parent && !Array.isArray(parent.children)) parent.children = [];
    const list: any[] = parent ? parent.children : blocks;
    for (let i = Math.min(at, theirsFlat.length) - 1; i >= 0; i -= 1) {
      const anchor = localBlockAt(i);
      if (!anchor) continue;
      if (anchor === parent) {
        list.unshift(block);
        return;
      }
      const path = findPath(blocks, anchor);
      if (!path) continue;
      for (let k = path.length - 1; k >= 0; k -= 1) {
        const owner =
          path.slice(0, k).reverse().find((step) => !LAYOUT_BLOCK_TYPES.has(step.block.type))
            ?.block ?? null;
        if (owner === parent) {
          path[k].list.splice(path[k].index + 1, 0, block);
          return;
        }
      }
    }
    if (at === 0) list.unshift(block);
    else list.push(block);
  };

  // 取り込んだブロックの対応（提案側 id → 手元 id）。案のラベルと provLinks を足す範囲になる
  const adopted = new Map<string, string>();
  // そのうち新しく入れたブロックの id
  const addedIds = new Set<string>();
  const removedIds = new Set<string>();
  // 中身を取り込んだ表（手元の id）
  const adoptedTables = new Set<string>();

  // 1) 削除 — 先に外しておくと、後の位置決めが提案側の並びに素直に従う
  for (const change of diff.blocks) {
    if (change.kind !== "removed" || !selected.has(change.id)) continue;
    const found = findBlock(blocks, change.blockId);
    if (!found) {
      skipped.push(`not-found:${change.id}`);
      continue;
    }
    // 外すのはこのブロックだけ。下の段は同じ位置へ引き上げて残す（子の削除も選んでいれば、後の回で外れる）
    const block = found.list[found.index];
    removedIds.add(change.blockId);
    found.list.splice(found.index, 1, ...(Array.isArray(block.children) ? block.children : []));
    applied += 1;
  }

  // 2) 中身の差し替え（modified / table）
  for (const change of diff.blocks) {
    if (change.kind !== "modified" && change.kind !== "table") continue;
    const mineId = mineIdOf(change);
    const source = theirsBlockOf(change);
    const found = findBlock(blocks, mineId);
    const wholeSelected = selected.has(change.id);
    const cellIds = (change.cells ?? []).filter((cell) => selected.has(cell.id));
    if (!wholeSelected && cellIds.length === 0) continue;
    if (!found || !source) {
      skipped.push(`not-found:${change.id}`);
      continue;
    }
    const current = found.list[found.index];
    if (change.kind === "table") adoptedTables.add(mineId);

    if (wholeSelected) {
      // 提案側の中身で丸ごと置き換える。id と子ブロックは手元のまま
      // （子は差分の別項目として扱われるので、ここで持ち込むと二重になる）
      found.list[found.index] =
        change.kind === "table"
          ? scrubTableIdentities(withRows(current, clone(tableRows(source))), current, usedIdentities)
          : replacementBlock(current, source, usedIdentities, localIdOf);
      adopted.set(change.blockId, mineId);
      applied += 1;
      continue;
    }

    // 表のセル項目だけを選んだとき
    const result = applyTableCellChanges(current, source, change.cells ?? [], selected, usedIdentities);
    found.list[found.index] = { ...result.block, id: current.id };
    skipped.push(...result.skipped);
    applied += result.applied.length;
    if (result.applied.length > 0) adopted.set(change.blockId, mineId);
  }

  // 3) 追加と並び替え — 提案側の文書順に処理すると、直前のブロックが先に置かれる
  const placements = diff.blocks
    .filter((change) => change.kind === "added" || change.kind === "moved")
    .filter((change) => selected.has(change.id))
    .sort(
      (a, b) => theirsIndexOf(a) - theirsIndexOf(b),
    );

  for (const change of placements) {
    if (change.kind === "added") {
      const source = change.blockId ? theirsBlockOf(change) : null;
      if (!source) {
        skipped.push(`not-found:${change.id}`);
        continue;
      }
      if (hasBlock(blocks, change.blockId)) {
        skipped.push(`duplicate-id:${change.id}`);
        continue;
      }
      const at = theirsIndexOf(change);
      const { parent, missingNewParent } = localParentOf(at);
      if (missingNewParent) {
        skipped.push(`parent-not-selected:${change.id}`);
        continue;
      }
      // 子は持ち込まない（子は自分の項目が選ばれたときに、この写しの下へ入る）
      const incoming = scrubTableIdentities(clone({ ...source, children: [] }), null, usedIdentities);
      const own = localizeResults(keepLocalOnlyProps(incoming, null), null, localIdOf);
      const [copy] = gateForeignPanels<any>([withUrlDomain(own, null)]);
      placeBlock(at, copy, parent);
      addedCopies.set(at, copy);
      if (copy.type === "table") adoptedTables.add(change.blockId);
      addedIds.add(change.blockId);
      adopted.set(change.blockId, change.blockId);
      applied += 1;
      continue;
    }

    // moved: いったん外して、提案側の位置へ入れ直す
    const mineId = mineIdOf(change);
    const found = findBlock(blocks, mineId);
    if (!found) {
      skipped.push(`not-found:${change.id}`);
      continue;
    }
    const [block] = found.list.splice(found.index, 1);
    const at = theirsIndexOf(change);
    placeBlock(at, block, localParentOf(at).parent);
    adopted.set(change.blockId, mineId);
    applied += 1;
  }

  const theirsPython = theirsFlat.map((flat) => flat.block).filter((block) => block.type === "python");
  syncPythonWrites(blocks, adoptedTables, new Map(theirsPython.map((block) => [localIdOf(block.id), block])));

  // 4) ラベルと provLinks。差分に出ないので、手元にあるものは変えない（上書き・削除をしない）。
  //    案から足すのは、取り込んだブロックの手元に無いラベルと、そこから出る同じノート内のリンクだけ
  const labels: Record<string, string> = { ...(minePage.labels ?? {}) };
  const theirsLabels = theirsPage?.labels ?? {};
  for (const [theirsId, mineId] of adopted) {
    const label = ownGet(theirsLabels, theirsId);
    if (typeof label !== "string") continue;
    if (addedIds.has(mineId) || !ownGet(labels, mineId)) ownSet(labels, mineId, label);
  }
  for (const id of removedIds) delete labels[id];

  const alive = (link: BlockLink): boolean =>
    !removedIds.has(link.sourceBlockId) && !removedIds.has(link.targetBlockId);
  const provById = new Map<string, BlockLink>();
  for (const link of minePage.provLinks ?? []) {
    if (alive(link)) provById.set(link.id, link);
  }
  // 手元で使っている行の識別子は、その行が今もリンク元のブロックにあるときだけ使える
  const ownsRow = (blockId: string, identity: string): boolean => {
    if (!usedIdentities.has(identity)) return true;
    const found = findBlock(blocks, blockId);
    return tableRows(found?.list[found.index]).some((row) => tableRowIdentityOfCell(row?.cells?.[0]) === identity);
  };
  for (const link of theirsPage?.provLinks ?? []) {
    const source = adopted.get(link.sourceBlockId);
    if (source === undefined || provById.has(link.id)) continue;
    // 別のノート・ページ・エンティティを指すリンクは受け取らない
    if (link.targetNoteId || link.targetPageId || link.targetEntityId) continue;
    const target = localIdOf(link.targetBlockId);
    if (!hasBlock(blocks, target)) continue; // 行き先が手元に無いリンクは運ばない
    const next: BlockLink = { ...clone(link), sourceBlockId: source, targetBlockId: target };
    // 手元の別の行を指す識別子は持ち込まない
    if (next.sourceEntityId && !ownsRow(source, next.sourceEntityId)) delete next.sourceEntityId;
    if (next.sourceRowIdentity && !ownsRow(source, next.sourceRowIdentity)) delete next.sourceRowIdentity;
    provById.set(link.id, next);
  }

  const knowledgeLinks = (minePage.knowledgeLinks ?? []).filter(alive);

  // 5) 題名
  let title = mine.title;
  if (diff.title && selected.has(diff.title.id)) {
    title = diff.title.after ?? "";
    applied += 1;
  }

  // 「表を渡す」の選び（htmlTables）は、提案の側の値を取り込まない。手元の値を保ち、提案で新しく入ったブロックは空にする
  keepLocalHtmlTables(minePage.blocks ?? [], blocks);

  const pages = [...(mine.pages ?? [])];
  pages[0] = { ...minePage, blocks, labels, provLinks: [...provById.values()], knowledgeLinks };

  return { doc: { ...mine, title, pages }, applied, skipped };
}

// ──────────────────────────────────────────────
// 取り込み済みの提案（share-note が封筒に載せる）
// ──────────────────────────────────────────────

const ADOPTED_SOURCE_PREFIX = "shared:";

/**
 * documentProvenance の proposal_adopt アクティビティから、取り込んだ提案の
 * 共有エントリ id を集める（重複は除き、記録された順を保つ）。
 */
export function collectAdoptedProposals(doc: GraphiumDocument | null | undefined): string[] {
  const activities = doc?.documentProvenance?.activities ?? [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const activity of activities) {
    if (activity?.type !== "proposal_adopt") continue;
    for (const source of activity.used ?? []) {
      if (typeof source !== "string" || !source.startsWith(ADOPTED_SOURCE_PREFIX)) continue;
      const id = source.slice(ADOPTED_SOURCE_PREFIX.length);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}
