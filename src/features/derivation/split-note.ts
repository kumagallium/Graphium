// ステップの境目でノートを 2 つに分ける（提案・試作）。
//
// 分けるのは「移す」で、消すのではない。切り口のステップから下を、ブロックの id も
// 表の行の id も変えずに新しいノートのページへ運ぶ。ここは文書どうしの計算だけを行い、
// 保存・画面には触れない（呼び出し側は use-file-manager の handleSplitNote）。
//
// 線の扱い:
//   - 両端が移る側にある線 → 移した先へ運ぶ
//   - 両端が残る側にある線 → 元のノートに残す
//   - 移る側のステップが、残る側のステップを前のステップにしている線 → ノートをまたぐ
//     受け渡しに置き換える。前のステップのできたものを 1 つずつ、移る側のステップの
//     「使ったもの」の行として受け取る（同じ名前の行があればその行、無ければ行を足す）。
//     前のステップにできたものが無い（順番だけの）線は、またげないので外す。ただし、
//     切り口のステップの線は「どのステップの続きか」（派生元）として残るので、失うものは無い
//   - 残る側のステップが、移る側のステップを前のステップにしている → 分けない
//     （分けるとノートどうしが輪になる）
//   - それ以外の、境目をまたぐ線 → 運べないので外す（数を返す。呼び出し側が先に知らせる）

import type { BlockLink } from "../block-link/link-types";
import {
  buildProcessEntry,
  collectCrossNoteOutputs,
  type CrossNoteOutputOccurrence,
} from "../network-graph/process-index";
import { PROCESS_INDEX_VERSION } from "../network-graph/process-index-version";
import type { GraphiumDocument, GraphiumPage, NoteLink } from "../../lib/document-types";
import {
  extractTableCellText,
  normalizeTableRowIdentities,
  tableRowIdentityOfCell,
} from "../../lib/table-row-identity";

export type SplitRefusal =
  /** 切り口にできない（いちばん外側のステップでない・上にステップが無い・ページが 1 つでない） */
  | "not-a-cut"
  /** 残る側のステップが、移る側のステップから受け取っている */
  | "receives-from-below";

export type SplitPlan =
  | {
      ok: true;
      /** 元のノートに残る文書（移した先への noteLinks は、呼び出し側が id を得てから足す） */
      kept: GraphiumDocument;
      /** 移した先のページ */
      movedPage: GraphiumPage;
      /** 移る側のブロックに付いていた noteLinks */
      movedNoteLinks: NoteLink[];
      /** 続きの出どころにするステップ（残る側） */
      fromStepId: string;
      /** 切り口のステップの題（空なら ""） */
      cutTitle: string;
      /** ノートをまたぐ受け渡しに置き換えた線の数 */
      handoffs: number;
      /** 順番だけの線のうち、派生元としても残らないもの（前のステップの題 → 次のステップの題） */
      lostOrders: { from: string; to: string }[];
      /** 境目をまたぐので外した、そのほかのリンクの数 */
      droppedLinks: number;
      /** 上の計算の値を読めなくなる計算ブロックの数 */
      calcAtRisk: number;
    }
  | { ok: false; reason: SplitRefusal };

const PAGE_KEYS_HANDLED = new Set(["id", "title", "blocks", "labels", "provLinks", "knowledgeLinks", "links"]);

/** 本文（先頭ページのブロック）が同じか */
export function sameBlocks(a: GraphiumDocument, b: GraphiumDocument): boolean {
  return JSON.stringify(a.pages?.[0]?.blocks ?? []) === JSON.stringify(b.pages?.[0]?.blocks ?? []);
}

export function collectBlockIds(blocks: readonly any[], into: Set<string> = new Set()): Set<string> {
  for (const block of blocks) {
    if (typeof block?.id === "string") into.add(block.id);
    if (Array.isArray(block?.children)) collectBlockIds(block.children, into);
  }
  return into;
}

function inlineText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((inline: any) => (typeof inline?.text === "string" ? inline.text : inlineText(inline?.content)))
    .join("")
    .trim();
}

function countNoteCalcs(blocks: readonly any[]): number {
  let count = 0;
  for (const block of blocks) {
    if (block?.type === "calc" && block.props?.scope === "note") count += 1;
    if (Array.isArray(block?.children)) count += countNoteCalcs(block.children);
  }
  return count;
}

/** 値が「ブロックの id → 何か」の表なら、移る側と残る側に分ける */
function partitionRecord(
  value: Record<string, unknown>,
  moved: Set<string>,
): { kept: Record<string, unknown>; moved: Record<string, unknown> } {
  const out = { kept: {} as Record<string, unknown>, moved: {} as Record<string, unknown> };
  for (const [key, entry] of Object.entries(value)) (moved.has(key) ? out.moved : out.kept)[key] = entry;
  return out;
}

const emptyToUndefined = <T extends Record<string, unknown>>(value: T): T | undefined =>
  Object.keys(value).length > 0 ? value : undefined;

/** 表の 1 列目のセルの文字を青（= ほかのノートの物）にする。セルはその場で書き換える */
function paintCellBlue(row: any): void {
  const cell = row?.cells?.[0];
  const content = Array.isArray(cell) ? cell : cell?.content;
  if (!Array.isArray(content)) return;
  const next = content.map((inline: any) =>
    inline?.type === "text" ? { ...inline, styles: { ...(inline.styles ?? {}), textColor: "blue" } } : inline,
  );
  if (Array.isArray(cell)) row.cells[0] = next;
  else cell.content = next;
}

/**
 * doc を splitBlockId のステップで分ける計画を立てる。doc は変えない。
 * newLinkId は、置き換えた線に振る id を返す
 */
export function planNoteSplit(
  doc: GraphiumDocument,
  noteId: string,
  splitBlockId: string,
  newLinkId: () => string,
  opts: { /** 受け取りの表を新しく作るときの、名前の列の見出し */ nameHeader?: string } = {},
): SplitPlan {
  if (doc.pages.length !== 1) return { ok: false, reason: "not-a-cut" };
  // 表の行に id を振ってから分ける（受け取った行は、行の id で追う）
  const source = normalizeTableRowIdentities(structuredClone(doc));
  const page = source.pages[0];
  const blocks: any[] = Array.isArray(page.blocks) ? page.blocks : [];
  const index = blocks.findIndex((block) => block?.id === splitBlockId);
  if (index <= 0 || blocks[index]?.type !== "step") return { ok: false, reason: "not-a-cut" };
  const keptBlocks = blocks.slice(0, index);
  const movedBlocks = blocks.slice(index);
  const keptSteps = keptBlocks.filter((block) => block?.type === "step");
  if (keptSteps.length === 0) return { ok: false, reason: "not-a-cut" };

  const moved = collectBlockIds(movedBlocks);
  const nameHeader = opts.nameHeader ?? "Name";
  const side = (id: string) => (moved.has(id) ? "moved" : "kept");

  // ── 線を分ける ──
  const keptProv: BlockLink[] = [];
  const movedProv: BlockLink[] = [];
  const forward: BlockLink[] = [];
  let droppedLinks = 0;
  // movedBlocks の中のブロックは、このあと書き換える（source は doc の写しなので doc は変わらない）
  for (const link of page.provLinks ?? []) {
    const from = side(link.sourceBlockId);
    if (link.targetNoteId) {
      (from === "moved" ? movedProv : keptProv).push(link);
      continue;
    }
    const to = side(link.targetBlockId);
    if (from === to) (from === "moved" ? movedProv : keptProv).push(link);
    else if (link.type !== "informed_by") droppedLinks += 1;
    else if (from === "moved") forward.push(link);
    else return { ok: false, reason: "receives-from-below" };
  }
  const keptKnowledge: BlockLink[] = [];
  const movedKnowledge: BlockLink[] = [];
  for (const link of page.knowledgeLinks ?? []) {
    const from = side(link.sourceBlockId);
    if (link.targetNoteId || from === side(link.targetBlockId)) {
      (from === "moved" ? movedKnowledge : keptKnowledge).push(link);
    } else droppedLinks += 1;
  }

  // ── ブロックの id で引く表（印・表の注釈・配置など）を分ける ──
  const labels = partitionRecord(page.labels ?? {}, moved);
  const keptExtra: Record<string, unknown> = {};
  const movedExtra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(page as Record<string, unknown>)) {
    if (PAGE_KEYS_HANDLED.has(key) || value === undefined) continue;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const parts = partitionRecord(value as Record<string, unknown>, moved);
      keptExtra[key] = emptyToUndefined(parts.kept);
      movedExtra[key] = emptyToUndefined(parts.moved);
    } else if (Array.isArray(value)) {
      // ブロックを指す配列（ハイライトなど）は blockId で分ける。指さないものは元に残す
      const toMoved = value.filter((item: any) => typeof item?.blockId === "string" && moved.has(item.blockId));
      const toKept = value.filter((item: any) => !toMoved.includes(item));
      keptExtra[key] = toKept.length > 0 ? toKept : undefined;
      movedExtra[key] = toMoved.length > 0 ? toMoved : undefined;
    } else {
      keptExtra[key] = value;
    }
  }

  const keptPage: GraphiumPage = {
    ...(keptExtra as Partial<GraphiumPage>),
    id: page.id,
    title: page.title,
    blocks: keptBlocks,
    labels: labels.kept as Record<string, string>,
    provLinks: keptProv,
    knowledgeLinks: keptKnowledge,
  };
  const noteLinks = source.noteLinks ?? [];
  const keptNoteLinks = noteLinks.filter((link) => !moved.has(link.sourceBlockId));
  const movedNoteLinks = noteLinks.filter((link) => moved.has(link.sourceBlockId));
  const kept: GraphiumDocument = {
    ...source,
    pages: [keptPage],
    noteLinks: keptNoteLinks.length > 0 ? keptNoteLinks : undefined,
  };

  // ── 前のステップの線を、ノートをまたぐ受け渡しに置き換える ──
  const entry = buildProcessEntry(noteId, kept, { modifiedTime: kept.modifiedAt });
  const outputs: CrossNoteOutputOccurrence[] = entry
    ? collectCrossNoteOutputs({ version: PROCESS_INDEX_VERSION, updatedAt: kept.modifiedAt, processes: [entry] })
    : [];
  const findBlock = (list: readonly any[], id: string): any | null => {
    for (const block of list) {
      if (block?.id === id) return block;
      const hit = Array.isArray(block?.children) ? findBlock(block.children, id) : null;
      if (hit) return hit;
    }
    return null;
  };
  const movedLabels = labels.moved as Record<string, string>;
  const cellOf = (text: string, like?: any) => ({
    type: "tableCell",
    content: text ? [{ type: "text", text, styles: {} }] : [],
    props: like?.props ?? {
      colspan: 1,
      rowspan: 1,
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
  });
  // 受け取る物ごとに、移る側のステップの「使ったもの」の行を決める（無ければ行を足す。表が無ければ作る）
  type Receipt = { link: BlockLink; output: CrossNoteOutputOccurrence; tableId: string; rowIndex: number };
  const receipts: Receipt[] = [];
  const fromStepId: string =
    forward.find((link) => link.sourceBlockId === splitBlockId)?.targetBlockId ??
    keptSteps[keptSteps.length - 1].id;
  const lostOrders: { from: string; to: string }[] = [];
  for (const link of forward) {
    const step = findBlock(movedBlocks, link.sourceBlockId);
    const stepOutputs = outputs.filter((o) => o.stepId === link.targetBlockId);
    // 前のステップにできたものが無い（順番だけの線）は、ノートをまたげない
    if (!step) {
      droppedLinks += 1;
      continue;
    }
    if (stepOutputs.length === 0) {
      if (link.sourceBlockId !== splitBlockId || link.targetBlockId !== fromStepId) {
        lostOrders.push({
          from: inlineText(findBlock(keptBlocks, link.targetBlockId)?.content),
          to: inlineText(step.content),
        });
      }
      continue;
    }
    if (!Array.isArray(step.children)) step.children = [];
    let table = step.children.find(
      (child: any) => child?.type === "table" && movedLabels[child.id] === "material",
    );
    if (!table) {
      table = {
        id: newLinkId(),
        type: "table",
        props: { textColor: "default" },
        content: { type: "tableContent", columnWidths: [null], rows: [{ cells: [cellOf(nameHeader)] }] },
        children: [],
      };
      step.children.unshift(table);
      movedLabels[table.id] = "material";
    }
    const rows: any[] = table.content.rows;
    const taken = new Set<number>();
    for (const output of stepOutputs) {
      let rowIndex = rows.findIndex(
        (row, i) => i > 0 && !taken.has(i) && extractTableCellText(row?.cells?.[0]) === output.label,
      );
      if (rowIndex < 0) {
        const header: any[] = rows[0]?.cells ?? [];
        rows.push({ cells: header.map((cell, i) => cellOf(i === 0 ? output.label : "", cell)) });
        rowIndex = rows.length - 1;
      }
      taken.add(rowIndex);
      receipts.push({ link, output, tableId: table.id, rowIndex });
    }
  }
  // 足した行に id を振ってから、線を作る
  const normalized = normalizeTableRowIdentities({
    ...source,
    pages: [{ ...page, blocks: movedBlocks }],
  } as GraphiumDocument);
  const finalMovedBlocks: any[] = normalized.pages[0].blocks;
  for (const { link, output, tableId, rowIndex } of receipts) {
    const row = findBlock(finalMovedBlocks, tableId)?.content?.rows?.[rowIndex];
    const rowIdentity = row ? tableRowIdentityOfCell(row.cells[0]) : undefined;
    if (!row || !rowIdentity) {
      droppedLinks += 1;
      continue;
    }
    paintCellBlue(row);
    movedProv.push({
      id: newLinkId(),
      sourceBlockId: link.sourceBlockId,
      targetBlockId: link.targetBlockId,
      targetNoteId: noteId,
      type: "informed_by",
      layer: "prov",
      createdBy: link.createdBy,
      targetNoteTitle: source.title,
      targetStepTitle: output.stepName,
      targetEntityId: output.entityIdentity,
      targetEntityIndex: output.outputIndex,
      targetEntityCount: output.outputCount,
      targetEntityStable: output.identityStable,
      targetSourceModifiedAt: output.sourceModifiedAt,
      sourceEntityId: rowIdentity,
      targetEntityLabel: output.label,
    } as BlockLink);
  }

  const cut = blocks[index];
  const cutTitle = inlineText(cut?.content);
  const movedPage: GraphiumPage = {
    ...(movedExtra as Partial<GraphiumPage>),
    id: "main",
    title: "",
    blocks: finalMovedBlocks,
    labels: movedLabels,
    provLinks: movedProv,
    knowledgeLinks: movedKnowledge,
  };

  return {
    ok: true,
    kept,
    movedPage,
    movedNoteLinks,
    fromStepId,
    cutTitle,
    handoffs: receipts.length,
    lostOrders,
    droppedLinks,
    calcAtRisk: countNoteCalcs(keptBlocks) > 0 ? countNoteCalcs(finalMovedBlocks) : 0,
  };
}
