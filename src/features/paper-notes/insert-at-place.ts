// 紙の書き込みを、並び（outline）の行のすぐ下へ段落として入れる
// 足し方は voice-routing の apply-records と同じ（plain な paragraph・1 回の取り消し・入れる直前に探す）

import { findBlockById } from "../voice-routing/apply-records";
import { t } from "../../i18n";
import { tableCells, withCellPrefix, type PaperPlaceLine } from "./outline";

/** cell: 入れる表のセル [行, 列]（1 から）。place がその表の行のときだけ */
export type PlaceItem = { place: number; text: string; recordId: string; cell?: [number, number] | null };

/** 入れた先。セルに入れたときは id が表のブロックの id で、cell にそのセルが付く */
export type InsertedBlock = { id: string; recordId: string; cell?: [number, number]; text?: string };

/**
 * 入れたはずのものが、本当に文書にあるかを確かめる（入れたあとに呼ぶ）。
 * エディタの守り（列の保護など）が変更を黙って捨てることがあり、そのとき insertPaperNotes の戻り値だけでは分からない。
 * 段落はその id のブロックがあること、セルはそのセルに入れた文字があることを見る
 */
export function verifyInserted(editor: any, blocks: InsertedBlock[]): { ok: InsertedBlock[]; lost: InsertedBlock[] } {
  const doc: any[] = editor?.document ?? [];
  const ok: InsertedBlock[] = [];
  const lost: InsertedBlock[] = [];
  for (const b of blocks) {
    const block = findBlockById(doc, b.id);
    let there = !!block;
    if (there && b.cell) {
      const cell = block.content?.rows?.[b.cell[0] - 1]?.cells?.[b.cell[1] - 1];
      const content: any[] = Array.isArray(cell) ? cell : (cell?.content ?? []);
      const text = content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("");
      there = b.text !== undefined && text === b.text;
    }
    (there ? ok : lost).push(b);
  }
  return { ok, lost };
}

let seq = 0;
function newBlockId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `paper-notes-${Date.now().toString(36)}-${seq++}`;
}

/** 文字が無く、リンクやメンションなど文字以外の要素もない段落（apply-records と同じ判定） */
function isEmptyParagraph(b: any): boolean {
  return (
    b?.type === "paragraph" &&
    !(b.content ?? []).some((c: any) => (c?.type === "text" ? typeof c.text === "string" && c.text.trim() !== "" : true))
  );
}

/** セルが空か（文字が無く、リンクなど text 以外の要素も無い） */
function isEmptyCell(cell: any): boolean {
  const content: any[] | null = Array.isArray(cell) ? cell : cell?.type === "tableCell" ? (cell.content ?? []) : null;
  if (!content) return false;
  return !content.some((c: any) => (c?.type === "text" ? typeof c.text === "string" && c.text.trim() !== "" : true));
}

/** セルの形（tableCell / 旧 inline 配列）を保ったまま、中身を plain な text に替える */
function withCellContent(cell: any, text: string): any {
  const content = [{ type: "text", text, styles: {} }];
  return cell && !Array.isArray(cell) && cell.type === "tableCell" ? { ...cell, content } : content;
}

/**
 * place の行のすぐ下へ、渡された順に段落を足す。
 * - cell があるときは、表のそのセルが今も空なら、そのセルに入れる（表ごとにまとめて 1 回の updateBlock）。
 *   空でない・行や列が無いときは、既にある値を上書きせず、表のすぐ下へ「行名・列名: 文」の段落にする。表が無ければ missing
 * - 0 は本文の先頭（最初のトップレベルブロックの前。本文が空ならそのまま足す）
 * - block の行はそのブロックの後ろ / stepStart はステップの中の先頭 / stepEnd はステップの外のすぐ下
 * - ステップの子が空の段落 1 つだけで、place がその段落か見出しなら、足さずにその段落を置き換える（1 回だけ）
 * - 同じ place に複数あるときは、直前に足したブロックの後ろに続ける
 * - 対象のブロックが入れる直前に見つからなければ missing に数える
 * - editor に transact があれば全体を 1 回の取り消しにまとめる
 */
export function insertPaperNotes(
  editor: any,
  outline: PaperPlaceLine[],
  items: PlaceItem[],
  opts?: {
    /** 表のブロック id → 紙から値を入れない列の名前（列の保護・計算が書き込む列）。入れる直前にも見る */
    lockedColumnNames?: (blockId: string) => Set<string> | undefined;
  },
): { inserted: number; missing: number; insertedBlocks: InsertedBlock[] } {
  const insertedBlocks: InsertedBlock[] = [];
  if (!editor) return { inserted: 0, missing: items.length, insertedBlocks };
  let missing = 0;
  // place ごとの「直前に足したブロック」。transact 中は document が追随しないことがあるので自分で持つ
  const lastAdded = new Map<number, string>();
  // 空の段落を置き換え済みの場所（段落の id）。置き換えは 1 回だけ
  const replaced = new Set<string>();

  // 表ごとの「入れたあとの rows」。transact 中は document が追随しないことがあるので自分で持ち、最後に 1 回だけ updateBlock する
  // grid は、入れる前の今の表の文字（行 × 列）。並びを作ったときの表と照らすのに使う
  const tables = new Map<string, { block: any; rows: any[]; grid: string[][]; dirty: boolean }>();
  const sameRow = (a: string[] | undefined, b: string[] | undefined) =>
    !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);

  // putInCell が実際に入れたセル（行が動いていたら、一覧のときの行と違う）
  let placedCell: [number, number] | null = null;

  /** セルに入れられたら true。入れられない（空でない・行や列が無い・表が無い）ときは false */
  const putInCell = (item: PlaceItem, line: PaperPlaceLine | undefined): boolean => {
    if (!item.cell || !line || line.kind !== "block") return false;
    let state = tables.get(line.blockId);
    if (!state) {
      const block = findBlockById(editor.document ?? [], line.blockId);
      if (!block || block.type !== "table") return false;
      // 結合セルができた・列の数がそろわなくなった表には入れない
      const grid = tableCells(block.content);
      if (!grid) return false;
      state = { block, rows: [...block.content.rows], grid, dirty: false };
      tables.set(line.blockId, state);
    }
    const [r0, c] = item.cell;
    const snap = line.table;
    if (!snap || !Number.isInteger(r0) || !Number.isInteger(c) || r0 < 2 || c < 1) return false;
    // 一覧で確かめたのは「並びを作ったときの行と列」。見出しの行が変わっていたら入れない。
    // 行は、同じ場所に同じ中身の行があればそこへ。動いていたら、同じ中身の行が 1 つだけのときに限りそこへ（行の追加・並べ替えに耐える）
    if (!sameRow(state.grid[0], snap[0])) return false;
    let r = r0;
    if (!sameRow(state.grid[r0 - 1], snap[r0 - 1])) {
      const hits = state.grid.flatMap((row, i) => (i > 0 && sameRow(row, snap[r0 - 1]) ? [i + 1] : []));
      if (hits.length !== 1) return false;
      r = hits[0];
    }
    // 保護された列・計算が書き込む列には入れない（保護を破らない。破ろうとすると、この回の変更が丸ごと捨てられる）
    const locked = opts?.lockedColumnNames?.(line.blockId);
    if (locked && locked.has((state.grid[0][c - 1] ?? "").trim())) return false;
    const row = state.rows[r - 1];
    const cells: any[] = Array.isArray(row?.cells) ? row.cells : [];
    if (c > cells.length) return false;
    if (!isEmptyCell(cells[c - 1])) return false;
    const nextCells = [...cells];
    nextCells[c - 1] = withCellContent(cells[c - 1], item.text);
    state.rows[r - 1] = { ...row, cells: nextCells };
    state.dirty = true;
    placedCell = [r, c];
    return true;
  };

  const insertOne = (item: PlaceItem): string | null => {
    const content = [{ type: "text", text: item.text, styles: {} }];
    const after = lastAdded.get(item.place);
    if (after) {
      const id = newBlockId();
      editor.insertBlocks([{ id, type: "paragraph", content }], after, "after");
      return id;
    }
    const doc: any[] = editor.document ?? [];
    const line = item.place === 0 ? null : outline[item.place - 1];
    if (item.place !== 0 && !line) return null;

    if (!line) {
      // 本文の先頭
      const first = doc[0];
      const id = newBlockId();
      if (first) editor.insertBlocks([{ id, type: "paragraph", content }], first.id, "before");
      else editor.insertBlocks([{ id, type: "paragraph", content }], undefined, "after");
      return id;
    }

    const target = findBlockById(doc, line.blockId);
    if (!target) return null;
    // 見出しのすぐ下・ステップの子の最後の空の段落: 空の段落 1 つだけの step なら置き換える
    const stepOf = line.kind === "stepStart" ? target : null;
    const children: any[] = stepOf?.children ?? [];
    if (line.kind === "stepStart") {
      if (target.type !== "step") return null;
      if (children.length === 1 && isEmptyParagraph(children[0]) && !replaced.has(children[0].id)) {
        replaced.add(children[0].id);
        editor.updateBlock(children[0].id, { content });
        return children[0].id;
      }
      const id = newBlockId();
      if (children.length > 0) editor.insertBlocks([{ id, type: "paragraph", content }], children[0].id, "before");
      else editor.updateBlock(target.id, { children: [{ id, type: "paragraph", content }] });
      return id;
    }
    if (line.kind === "block") {
      // 空の段落 1 つだけのステップの、その段落への書き込みは置き換え（今までの動きを保つ）
      const parent = line.step === null ? null : findParentStep(doc, target.id);
      if (
        parent &&
        (parent.children ?? []).length === 1 &&
        isEmptyParagraph(target) &&
        !replaced.has(target.id)
      ) {
        replaced.add(target.id);
        editor.updateBlock(target.id, { content });
        return target.id;
      }
    }
    // block の行はそのブロックの後ろ、stepEnd の行はステップのブロックの後ろ（ステップの外）
    const id = newBlockId();
    editor.insertBlocks([{ id, type: "paragraph", content }], target.id, "after");
    return id;
  };

  const run = () => {
    for (const original of items) {
      let item = original;
      try {
        if (item.cell && item.place > 0) {
          const line = outline[item.place - 1];
          placedCell = null;
          if (putInCell(item, line) && placedCell) {
            insertedBlocks.push({ id: (line as { blockId: string }).blockId, recordId: item.recordId, cell: placedCell, text: item.text });
            continue;
          }
          // セルに入れられなかった: 表のすぐ下へ、行名・列名を添えた段落にする（表が無ければ insertOne が null）
          if (line?.kind === "block" && line.table) {
            const [r, c] = item.cell;
            // すでに行と列の名前が頭に付いている文には重ねない
            if (line.table[r - 1]?.[c - 1] !== undefined && !item.text.startsWith(withCellPrefix(line.table, r, c, "", t).trimEnd())) {
              item = { ...item, text: withCellPrefix(line.table, r, c, item.text, t) };
            }
          }
        }
        const id = insertOne(item);
        if (!id) {
          missing += 1;
          continue;
        }
        lastAdded.set(item.place, id);
        insertedBlocks.push({ id, recordId: item.recordId });
      } catch {
        // 編集中に対象が消えた場合は足せなかったものとして数える
        missing += 1;
      }
    }
  };

  // 表ごとに 1 回だけ updateBlock する（他のセル・columnWidths・headerRows などは block.content のまま保つ）
  const flushTables = () => {
    for (const [tableId, s] of tables) {
      if (!s.dirty) continue;
      try {
        editor.updateBlock(tableId, { content: { ...s.block.content, rows: s.rows } });
      } catch {
        // 表が編集中に消えたとき: その表のセルに入れた分は入れられなかったものとして数える
        for (let i = insertedBlocks.length - 1; i >= 0; i--) {
          if (insertedBlocks[i].cell && insertedBlocks[i].id === tableId) {
            insertedBlocks.splice(i, 1);
            missing += 1;
          }
        }
      }
    }
  };
  const all = () => {
    run();
    flushTables();
  };

  if (typeof editor.transact === "function") editor.transact(all);
  else all();
  return { inserted: insertedBlocks.length, missing, insertedBlocks };
}

/** blockId を直接の子に持つ step ブロック（入れ子の step も探す） */
function findParentStep(doc: any[], blockId: string): any | null {
  for (const b of doc ?? []) {
    if (!b || typeof b !== "object") continue;
    const children: any[] = Array.isArray(b.children) ? b.children : [];
    if (b.type === "step" && children.some((c: any) => c?.id === blockId)) return b;
    const deeper = findParentStep(children, blockId);
    if (deeper) return deeper;
  }
  return null;
}
