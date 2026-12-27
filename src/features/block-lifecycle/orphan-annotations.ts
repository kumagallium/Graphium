// 本文に無いブロックの付随の情報を落とす（手元の外へ出す写し用）
//
// 表の名前・画像から読み取った文字・配置などは、本文とは別の欄に blockId で持つ。ブロックを消しても、
// 手元の保存にはその分が残る（Undo や、切り取ったものの貼り直しで戻すため）。画面には出ないので、
// そのまま共有コピーやひな形に載せると、消したはずのものが相手に渡る。
// 外へ出す写しは、ここを通してから作る。手元の保存では使わない。

import type { ColumnType, GraphiumDocument, GraphiumPage, TableMeta } from "../../lib/document-types";
import { ownGet, ownSet } from "../../lib/own-table";
import { OCR_CAPABLE_BLOCK_TYPES } from "../media-ocr/collect";
import { collectOperationRowsFromBlocks, normalizeOperationName, type OperationRow } from "../network-graph/plan-flow";
import { collectTableBlocks, readCellFullText, readCellText } from "../table-meta/table-cells";
import { visibleTableSource, withoutHiddenSettings } from "./hidden-settings";
import { liveBlocksOf, type LiveBlocks } from "./live-blocks";

type Table<T> = Record<string, T>;

const isTable = (v: unknown): v is Table<any> => !!v && typeof v === "object" && !Array.isArray(v);

/** キーごとに、残す値を決め直す（undefined のキーは落とす）。何も変わらなければ同じ参照、全部落ちたら undefined */
function mapTable<T>(table: Table<T>, valueOf: (value: T, key: string) => T | undefined): Table<T> | undefined {
  const next: Table<T> = {};
  let changed = false;
  for (const key of Object.keys(table)) {
    const value = ownGet(table, key)!;
    const kept = valueOf(value, key);
    if (kept !== value) changed = true;
    if (kept !== undefined) ownSet(next, key, kept);
  }
  if (!changed) return table;
  return Object.keys(next).length > 0 ? next : undefined;
}

type Fits = (block: any) => boolean;
const anyBlock: Fits = () => true;

/**
 * blockId → 値 の欄を、本文にあるブロックの分だけにする。
 * 落とすものが無ければ同じ参照、全部落ちたら undefined
 */
export function keepLiveBlocks<T>(table: Table<T>, live: LiveBlocks, fits: Fits = anyBlock): Table<T> | undefined {
  return mapTable(table, (value, id) => (live.has(id) && fits(live.get(id)) ? value : undefined));
}

// ── 残っている表の、消した行・列の名前 ─────────────────────────────

const isCell = (cell: any): boolean => Array.isArray(cell) || cell?.type === "tableCell";

/** 行のセルの文字（値だけの読み方と、リンクの中も含む読み方の両方）。読めない形なら null */
function rowTextsOf(row: any): string[] | null {
  if (!Array.isArray(row?.cells) || !row.cells.every(isCell)) return null;
  return row.cells.flatMap((cell: any) => [readCellText(cell), readCellFullText(cell)]);
}

/** 表の中の文字を、行名を比べるときの形（"@名前" と "名前" を同じに見る）にそろえたもの。読めない表なら null */
function rowNamesOf(block: any): ReadonlySet<string> | null {
  if (!Array.isArray(block.content?.rows)) return null;
  const names = new Set<string>();
  for (const row of block.content.rows) {
    const texts = rowTextsOf(row);
    if (!texts) return null;
    for (const text of texts) names.add(normalizeOperationName(text));
  }
  return names;
}

/**
 * 表にその行の名前があるか。線の名前の鍵は、書くときに比べるときの形へそろえてあるので、
 * そのままでも比べる（"@@名前" の行の鍵は "@名前" で、もう一度そろえると別の名前になる）
 */
const hasName = (names: ReadonlySet<string>, name: string): boolean =>
  names.has(name) || names.has(normalizeOperationName(name));

/**
 * 見出しにその名前が無くても効くふるまい（先頭の列に当てる。table-cells.ts の findColumnIndexByName）。
 * 名前が合わないからと落とすと、写した先でふるまいが消える
 */
const WORKS_WITHOUT_HEADER: ReadonlySet<ColumnType> = new Set(["note-link", "datetime-auto", "planned-input"]);

/** 工程図の箱 1 つ（同じノートに紐付く行は、1 つの箱にまとまる）。first は最初の行、plannedFrom は予定の線の元の箱 */
type Step = { first: OperationRow; plannedFrom: Set<Step> };
type Operation = { row: OperationRow; step: Step };

/** 工程図の行（名前 → その名前の行。表の並び順） */
type Operations = ReadonlyMap<string, readonly Operation[]>;

/** 工程図の行を、図を描くときと同じ読み方で集める。読めない表が 1 つでもあれば null */
function operationsIn(tableMeta: Table<TableMeta>, blocks: unknown): Operations | null {
  if (!Array.isArray(blocks)) return null;
  for (const block of collectTableBlocks(blocks).values()) if (!rowNamesOf(block)) return null;
  const forPlan = mapTable(tableMeta, (meta) => (isTable(meta) ? { columns: meta.columns, noteLinks: meta.noteLinks } : undefined));
  const steps = new Map<string | OperationRow, Step>();
  const operations = new Map<string, Operation[]>();
  const all = collectOperationRowsFromBlocks(blocks, forPlan).map((row): Operation => {
    const step = steps.get(row.noteId || row) ?? { first: row, plannedFrom: new Set() };
    steps.set(row.noteId || row, step);
    return { row, step };
  });
  for (const operation of all) {
    const name = normalizeOperationName(operation.row.name);
    const same = operations.get(name);
    if (same) same.push(operation);
    else operations.set(name, [operation]);
  }
  for (const { row, step } of all) {
    for (const name of row.plannedFrom) {
      // 同じ名前の行がいくつかあれば、図と同じく先の行
      const from = operations.get(normalizeOperationName(name))?.[0];
      if (from) step.plannedFrom.add(from.step);
    }
  }
  return operations;
}

/**
 * from の行から to の行への線の名前が、どこかに出うるか。予定の線は「入力元」の列に名前があるときに、実績の線は
 * どちらにもノートがあるときに出る（実績が本当にあるかは、相手のノートを読まないと分からない）。
 * 名前は、系譜図と来歴の書き出しでは「入力元」のある行で、工程図では箱の最初の行で引く
 */
const canHaveLine = (from: Operation, to: Operation): boolean => {
  const sender = normalizeOperationName(from.row.name);
  if (to.row.plannedFrom.some((name) => normalizeOperationName(name) === sender)) return true;
  if (from.row !== from.step.first || to.row !== to.step.first) return false;
  return to.step.plannedFrom.has(from.step) || (from.step !== to.step && !!from.row.noteId && !!to.row.noteId);
};

/** 表 1 つ分の注釈から、いまの表に無い行・列の名前と、工程図に出ない線の名前を落とす。戻り値は mapTable と同じ */
function withoutGoneNames(meta: TableMeta, block: any, operationsInNote: () => Operations | null): TableMeta | undefined {
  const { choices, columns, noteLinks, edgeLabels, source } = meta;
  const next: TableMeta = { ...meta };

  const header = rowTextsOf(block.content?.rows?.[0]);
  if (header) {
    const inHeader = (name: string) => header.includes(name);
    if (isTable(choices)) next.choices = mapTable(choices, (list, name) => (inHeader(name) ? list : undefined));
    if (isTable(columns)) {
      const stays = (types: ColumnType[]) => Array.isArray(types) && types.some((t) => WORKS_WITHOUT_HEADER.has(t));
      next.columns = mapTable(columns, (types, name) => (inHeader(name) || stays(types) ? types : undefined));
    }
    if (source) next.source = visibleTableSource(source, (name) => header.some((h) => h.trim() === name.trim()));
  }

  const names = isTable(noteLinks) || isTable(edgeLabels) ? rowNamesOf(block) : null;
  if (names) {
    if (isTable(noteLinks)) next.noteLinks = mapTable(noteLinks, (id, name) => (hasName(names, name) ? id : undefined));
    if (isTable(edgeLabels)) {
      // 受け取る側の行名（この表） → 渡す側の行名（ノートのどれかの表） → 線の名前
      const operations = operationsInNote();
      next.edgeLabels = mapTable(edgeLabels, (labels, receiver) => {
        if (!operations || !isTable(labels)) return hasName(names, receiver) ? labels : undefined;
        const here = (operations.get(receiver) ?? []).filter(({ row }) => row.tableBlockId === block.id);
        return mapTable(labels, (label, sender) =>
          operations.get(sender)?.some((from) => here.some((to) => canHaveLine(from, to))) ? label : undefined,
        );
      });
    }
  }

  return mapTable(meta as Table<unknown>, (_value, key) => next[key as keyof TableMeta]) as TableMeta | undefined;
}

/** 表の付随の情報を、本文（blocks）にある表と、その表にある行・列の分だけにする。戻り値は keepLiveBlocks と同じ */
export function keepLiveTableMeta(tableMeta: Table<TableMeta>, blocks: unknown): Table<TableMeta> | undefined {
  const live = liveBlocksOf(blocks);
  let operations: Operations | null | undefined;
  const operationsInNote = () => (operations === undefined ? (operations = operationsIn(tableMeta, blocks)) : operations);
  return mapTable(tableMeta, (meta, id) => {
    const block = live.get(id);
    if (!block) return undefined;
    return block.type === "table" && isTable(meta) ? withoutGoneNames(meta, block, operationsInNote) : meta;
  });
}

// ── ページ ───────────────────────────────────────────

/**
 * ページの欄ごとの決まり。関数は blockId → 値 の欄で、そのブロックの分を残すかを答える。
 * null は、ブロックごとに持つ欄ではない（または下で別に扱う）。
 * ページの型に欄を足したら、ここで決める（足し忘れると型エラーになる）
 */
const KEEP_BY_FIELD: Record<keyof GraphiumPage, Fits | null> = {
  id: null,
  title: null,
  blocks: null, // 画面に出なくなった設定だけ。下で扱う
  derivedFromPageId: null,
  derivedFromBlockId: null,
  // リンクは、本文の `@…` と突き合わせて決める（共有の写し: sharing/gone-links.ts）。ひな形には載せない
  provLinks: null,
  knowledgeLinks: null,
  links: null,
  highlights: null, // 配列（blockId は値の側に持つ）。下で扱う
  tableMeta: null, // 行・列の名前まで見る。下で扱う
  labels: anyBlock,
  mediaInlineLabels: anyBlock,
  blockAlignments: anyBlock,
  indexTables: anyBlock,
  logTables: anyBlock,
  mediaOcr: (block) => OCR_CAPABLE_BLOCK_TYPES.has(block.type),
  imageAnnotations: (block) => block.type === "image",
  memoQuotes: (block) => block.type === "quote",
};

function withoutOrphansInPage(page: GraphiumPage): GraphiumPage {
  if (!isTable(page)) return page;
  const live = liveBlocksOf(page.blocks);
  const next: Table<unknown> = { ...page };
  let changed = false;
  /** 欄を差し替える。空になった欄は、欄ごと無くす */
  const put = (key: keyof GraphiumPage, value: unknown) => {
    if (value === page[key]) return;
    changed = true;
    if (value === undefined) delete next[key];
    else next[key] = value;
  };

  for (const [field, fits] of Object.entries(KEEP_BY_FIELD)) {
    const key = field as keyof GraphiumPage;
    const table: unknown = page[key];
    // ラベルは必須の欄なので、空でも残す
    if (fits && isTable(table)) put(key, keepLiveBlocks(table, live, fits) ?? (key === "labels" ? {} : undefined));
  }
  if (Array.isArray(page.blocks)) put("blocks", withoutHiddenSettings(page.blocks, live, page.tableMeta));
  if (isTable(page.tableMeta)) put("tableMeta", keepLiveTableMeta(page.tableMeta, page.blocks));
  if (Array.isArray(page.highlights)) {
    const kept = page.highlights.filter((h) => live.has(h?.blockId));
    if (kept.length < page.highlights.length) put("highlights", kept.length > 0 ? kept : undefined);
  }
  return changed ? (next as unknown as GraphiumPage) : page;
}

/**
 * 手元の外へ出す写しのために、本文に無いブロックの付随の情報を落としたノートを返す。
 * 落とすものが無ければ、doc をそのまま返す（同じ参照）。doc は書き換えない。
 */
export function withoutOrphanAnnotations(doc: GraphiumDocument): GraphiumDocument {
  if (!Array.isArray(doc?.pages)) return doc;
  const pages = doc.pages.map(withoutOrphansInPage);
  return pages.some((page, i) => page !== doc.pages[i]) ? { ...doc, pages } : doc;
}
