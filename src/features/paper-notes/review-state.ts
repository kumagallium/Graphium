// 確かめる画面の行の状態を書き換える純関数（画面の外に出してテストできるようにする）

import type { PaperRecord, PaperStep } from "./types";

const update = (records: PaperRecord[], id: string, patch: (r: PaperRecord) => PaperRecord): PaperRecord[] =>
  records.map((r) => (r.id === id ? patch(r) : r));

/** 入れる文を直す */
export const setText = (records: PaperRecord[], id: string, text: string): PaperRecord[] =>
  update(records, id, (r) => ({ ...r, text }));

/** 付け先を変える（null は未決） */
export const setStep = (records: PaperRecord[], id: string, step: number | null): PaperRecord[] =>
  update(records, id, (r) => ({ ...r, step }));

/** 「入れない」へ移す。元の kind は戻せるよう覚える */
export const exclude = (records: PaperRecord[], id: string): PaperRecord[] =>
  update(records, id, (r) => (r.kind === "skip" ? r : { ...r, kind: "skip", prevKind: r.kind }));

/** 「入れない」から戻す。元の kind・付け先・文はそのまま */
export const restore = (records: PaperRecord[], id: string): PaperRecord[] =>
  update(records, id, (r) => {
    if (r.kind !== "skip") return r;
    const { prevKind, ...rest } = r;
    return { ...rest, kind: prevKind ?? "add" };
  });

/** 付け先が決まっていない入れる行の数 */
export const unresolvedCount = (records: PaperRecord[]): number =>
  records.filter((r) => r.kind !== "skip" && r.step === null).length;

/** 「ノートに入れる」を押してよいか。入れる行が 0 件・未決が残る・空の文があるときは不可 */
export function canApply(records: PaperRecord[]): boolean {
  const items = records.filter((r) => r.kind !== "skip");
  return items.length > 0 && items.every((r) => r.step !== null && r.text.trim().length > 0);
}

/** 半角・全角の数字を含むか（数値の読み違いを見てもらう目印に使う） */
export const hasNumber = (text: string): boolean => /[0-9０-９]/.test(text);

/** 入れる行を紙の上から下の順（box の top の昇順、box 無しは元の順で後ろ）にして、ノートへ入れる形にする */
export function toInsertItems(
  records: PaperRecord[],
  steps: PaperStep[],
): { stepBlockId: string; text: string; recordId: string; edited: boolean }[] {
  const ordered = records
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const ta = a.r.box ? a.r.box[1] : Infinity;
      const tb = b.r.box ? b.r.box[1] : Infinity;
      if (ta !== tb) return ta < tb ? -1 : 1;
      return a.i - b.i;
    });
  const items: { stepBlockId: string; text: string; recordId: string; edited: boolean }[] = [];
  for (const { r } of ordered) {
    if (r.kind === "skip" || r.step === null) continue;
    const step = steps[r.step - 1];
    const text = r.text.trim();
    if (!step || !text) continue;
    items.push({ stepBlockId: step.blockId, text, recordId: r.id, edited: r.text !== r.initialText });
  }
  return items;
}
