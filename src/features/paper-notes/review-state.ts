// 確かめる画面の行の状態を書き換える純関数（画面の外に出してテストできるようにする）

import type { PaperPlaceLine } from "./outline";
import type { PaperRecord } from "./types";

const update = (records: PaperRecord[], id: string, patch: (r: PaperRecord) => PaperRecord): PaperRecord[] =>
  records.map((r) => (r.id === id ? patch(r) : r));

/** 入れる文を直す */
export const setText = (records: PaperRecord[], id: string, text: string): PaperRecord[] =>
  update(records, id, (r) => ({ ...r, text }));

/** 入れる場所を変える（並びの行番号。0 は本文の先頭、null は未決）。入れるセル・矢印・ステップのメモ・工程のメモは外れる */
export const setPlace = (records: PaperRecord[], id: string, place: number | null): PaperRecord[] =>
  update(records, id, (r) => ({ ...r, place, cell: null, edge: null, stepMemo: null, boxMemo: null }));

/** 入れるセルを選ぶ（null はセルに入れず、表のすぐ下へ）。矢印・ステップのメモ・工程のメモは外れる */
export const setCell = (records: PaperRecord[], id: string, cell: [number, number] | null): PaperRecord[] =>
  update(records, id, (r) => ({ ...r, cell, edge: null, stepMemo: null, boxMemo: null }));

/** 入れ先を矢印のメモにする（null は外す。外したあとの本文の入れ先は place のまま）。入れるセル・ステップのメモは外れる */
export const setEdge = (
  records: PaperRecord[],
  id: string,
  edge: { from: number; to: number } | null,
): PaperRecord[] => update(records, id, (r) => ({ ...r, edge, cell: null, stepMemo: null, boxMemo: null }));

/** 入れ先をステップのメモにする（null は外す。外したあとの本文の入れ先は place のまま）。入れるセル・矢印・工程のメモは外れる */
export const setStepMemo = (records: PaperRecord[], id: string, step: number | null): PaperRecord[] =>
  update(records, id, (r) => ({ ...r, stepMemo: step, ...(step !== null ? { edge: null, cell: null, boxMemo: null } : {}) }));

/** 入れ先を工程のメモ（計画ノートの工程グラフの箱）にする（null は外す。外したあとの本文の入れ先は place のまま）。入れるセル・矢印・ステップのメモは外れる */
export const setBoxMemo = (records: PaperRecord[], id: string, box: number | null): PaperRecord[] =>
  update(records, id, (r) => ({ ...r, boxMemo: box, ...(box !== null ? { edge: null, cell: null, stepMemo: null } : {}) }));

/** 「入れない」へ移す。元の kind は戻せるよう覚える */
export const exclude = (records: PaperRecord[], id: string): PaperRecord[] =>
  update(records, id, (r) => (r.kind === "skip" ? r : { ...r, kind: "skip", prevKind: r.kind }));

/** 「入れない」から戻す。元の kind・入れる場所・文はそのまま */
export const restore = (records: PaperRecord[], id: string): PaperRecord[] =>
  update(records, id, (r) => {
    if (r.kind !== "skip") return r;
    const { prevKind, ...rest } = r;
    return { ...rest, kind: prevKind ?? "add" };
  });

/** 入れる場所が決まっていない入れる行の数 */
export const unresolvedCount = (records: PaperRecord[]): number =>
  records.filter((r) => r.kind !== "skip" && !r.edge && r.stepMemo === null && r.boxMemo === null && r.place === null).length;

/** 「ノートに入れる」を押してよいか。入れる行が 0 件・未決が残る・空の文があるときは不可 */
export function canApply(records: PaperRecord[]): boolean {
  const items = records.filter((r) => r.kind !== "skip");
  return items.length > 0 && items.every((r) => (r.edge || r.stepMemo !== null || r.boxMemo !== null || r.place !== null) && r.text.trim().length > 0);
}

/** 半角・全角の数字を含むか（数値の読み違いを見てもらう目印に使う） */
export const hasNumber = (text: string): boolean => /[0-9０-９]/.test(text);

/** 入れる行を紙の上から下の順（box の top の昇順、box 無しは元の順で後ろ）にして、ノートへ入れる形にする */
export function toInsertItems(
  records: PaperRecord[],
  outline: PaperPlaceLine[],
): { place: number; text: string; recordId: string; edited: boolean; cell: [number, number] | null }[] {
  const ordered = records
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const ta = a.r.box ? a.r.box[1] : Infinity;
      const tb = b.r.box ? b.r.box[1] : Infinity;
      if (ta !== tb) return ta < tb ? -1 : 1;
      return a.i - b.i;
    });
  const items: { place: number; text: string; recordId: string; edited: boolean; cell: [number, number] | null }[] = [];
  for (const { r } of ordered) {
    if (r.kind === "skip" || r.edge || r.stepMemo !== null || r.boxMemo !== null || r.place === null) continue;
    // 並びの範囲外（0 〜 行数）は入れない
    if (!Number.isInteger(r.place) || r.place < 0 || r.place > outline.length) continue;
    const text = r.text.trim();
    if (!text) continue;
    items.push({ place: r.place, text, recordId: r.id, edited: r.text !== r.initialText, cell: r.cell });
  }
  return items;
}

/** 線のメモ（矢印）へ入れる行。入れない行・文が空白だけの行・矢印の無い行は含めない */
export function toEdgeMemoItems(
  records: PaperRecord[],
): { recordId: string; text: string; edge: { from: number; to: number }; edited: boolean }[] {
  const items: { recordId: string; text: string; edge: { from: number; to: number }; edited: boolean }[] = [];
  for (const r of records) {
    if (r.kind === "skip" || !r.edge) continue;
    const text = r.text.trim();
    if (!text) continue;
    items.push({ recordId: r.id, text, edge: r.edge, edited: r.text !== r.initialText });
  }
  return items;
}

/** ステップのメモ（ブロックのメモ）へ入れる行。入れない行・文が空白だけの行・ステップのメモでない行は含めない */
export function toStepMemoItems(records: PaperRecord[]): { recordId: string; text: string; step: number; edited: boolean }[] {
  const items: { recordId: string; text: string; step: number; edited: boolean }[] = [];
  for (const r of records) {
    if (r.kind === "skip" || r.stepMemo === null) continue;
    const text = r.text.trim();
    if (!text) continue;
    items.push({ recordId: r.id, text, step: r.stepMemo, edited: r.text !== r.initialText });
  }
  return items;
}

/** 工程のメモ（計画ノートの工程グラフの箱）へ入れる行。入れない行・文が空白だけの行・工程のメモでない行は含めない */
export function toBoxMemoItems(records: PaperRecord[]): { recordId: string; text: string; box: number; edited: boolean }[] {
  const items: { recordId: string; text: string; box: number; edited: boolean }[] = [];
  for (const r of records) {
    if (r.kind === "skip" || r.boxMemo === null) continue;
    const text = r.text.trim();
    if (!text) continue;
    items.push({ recordId: r.id, text, box: r.boxMemo, edited: r.text !== r.initialText });
  }
  return items;
}
