// 確かめる画面の行の状態を書き換える純関数（画面の外に出してテストできるようにする）

import { END_OF_NOTE, type RoutedRecord, type RoutingStep } from "./types";

const update = (
  records: RoutedRecord[],
  utteranceId: string,
  patch: (r: RoutedRecord) => RoutedRecord,
): RoutedRecord[] => records.map((r) => (r.utteranceId === utteranceId ? patch(r) : r));

/** 記録の文を直す */
export const setMemo = (records: RoutedRecord[], utteranceId: string, memo: string): RoutedRecord[] =>
  update(records, utteranceId, (r) => ({ ...r, memo }));

/** 付け先を変える（null は未決） */
export const setStep = (records: RoutedRecord[], utteranceId: string, step: number | null): RoutedRecord[] =>
  update(records, utteranceId, (r) => ({ ...r, step }));

/** 「入れない」へ移す */
export const exclude = (records: RoutedRecord[], utteranceId: string): RoutedRecord[] =>
  update(records, utteranceId, (r) => ({ ...r, kind: "skip" }));

/** 「入れない」から戻す。付け先は未決、文は聞き取ったまま */
export const restore = (records: RoutedRecord[], utteranceId: string): RoutedRecord[] =>
  update(records, utteranceId, (r) => ({ ...r, kind: "memo", step: null, memo: r.heard }));

/** 時刻順に並べる（同時刻は元の順を保つ） */
export const sortByTime = (records: RoutedRecord[]): RoutedRecord[] =>
  records
    .map((r, i) => ({ r, i }))
    .sort((a, b) => a.r.startMs - b.r.startMs || a.i - b.i)
    .map((x) => x.r);

/** 付け先が決まっていない入れる行の数 */
export const unresolvedCount = (records: RoutedRecord[]): number =>
  records.filter((r) => r.kind === "memo" && r.step === null).length;

/** 「ノートに入れる」を押してよいか。未決が残っている・入れる行が 0 件のときは不可 */
export function canApply(records: RoutedRecord[]): boolean {
  const memos = records.filter((r) => r.kind === "memo");
  return memos.length > 0 && memos.every((r) => r.step !== null);
}

/**
 * 入れる行を時刻順にして、ノートへ入れる形にする。文が空白だけの行・付け先が範囲外の行は入れない。
 * stepBlockId が null の行は本文の最後（ステップの外）へ入れる
 */
export function toInsertItems(
  records: RoutedRecord[],
  steps: RoutingStep[],
): { stepBlockId: string | null; text: string; startMs: number; tidied: boolean }[] {
  const items: { stepBlockId: string | null; text: string; startMs: number; tidied: boolean }[] = [];
  for (const r of sortByTime(records)) {
    if (r.kind !== "memo" || r.step === null) continue;
    const stepBlockId = r.step === END_OF_NOTE ? null : steps[r.step - 1]?.blockId;
    const memo = r.memo.trim();
    if (stepBlockId === undefined || !memo) continue;
    // 聞き取ったままの文と違えば、AI（か利用者）が整えた文。編集履歴に「AI が整えた」と残す目安にする
    const squash = (x: string) => x.normalize("NFKC").replace(/[\s。、.,]+/g, "");
    items.push({ stepBlockId, text: memo, startMs: r.startMs, tidied: squash(memo) !== squash(r.heard) });
  }
  return items;
}
