// 改訂案から取り込んだ変更を、そのあと利用者が書き換えたかどうかを見分ける（純粋な関数）。
//
// 取り込んだ所は本文と案が同じになって差分から消える。そのあと同じ所を書き足すと、3 者の差分では
// 「両方が変えた」になり、決め終わったことをもう一度聞いてしまう。⌘Z で取り込みを戻したときは
// 取り込む前の形で差分に戻るので、そちらはこれまでどおり出す。

import type { ProposalDiff } from "../sharing/proposal-diff";

type Item = { by: string; before: string };
type Adopted = {
  /** 取り込んだときに「両方が変えた」だったなら、そのときのこのノートの中身 */
  conflictBefore: string | null;
  /** いま取り込まれた状態か（⌘Z で戻すと false、やり直すと true） */
  live: boolean;
};
/** 差分の項目の id → 取り込んだときのようす */
export type AdoptedItems = Map<string, Adopted>;

function itemsOf(diff: ProposalDiff): Map<string, Item> {
  const out = new Map<string, Item>();
  const add = (raw: { id: string; by: string }) => {
    const before = (raw as { before?: unknown }).before;
    out.set(raw.id, { by: raw.by, before: typeof before === "string" ? before : "" });
  };
  if (diff.title) add(diff.title);
  for (const change of diff.blocks) {
    add(change);
    for (const cell of change.cells ?? []) add(cell);
  }
  return out;
}

/** 取り込んだ項目を覚える。表を丸ごと取り込んだときは、中のセルも取り込んだことにする */
export function rememberAdopted(adopted: AdoptedItems, diff: ProposalDiff, selected: ReadonlySet<string>): void {
  const items = itemsOf(diff);
  const ids = new Set(selected);
  for (const change of diff.blocks) {
    if (selected.has(change.id)) for (const cell of change.cells ?? []) ids.add(cell.id);
  }
  for (const id of ids) {
    const item = items.get(id);
    if (item) adopted.set(id, { conflictBefore: item.by === "both" ? item.before : null, live: true });
  }
}

/** 取り込んだあとに、利用者が書き換えた項目の id。取り込みを戻した項目は入れない（adopted の live を更新する） */
export function editedAfterAdoption(diff: ProposalDiff, adopted: AdoptedItems): Set<string> {
  const edited = new Set<string>();
  if (adopted.size === 0) return edited;
  const items = itemsOf(diff);
  for (const [id, was] of adopted) {
    const item = items.get(id);
    if (!item || item.by === "mine") was.live = true;
    else if (item.by !== "both" || item.before === was.conflictBefore) was.live = false;
    else if (was.live) edited.add(id);
  }
  return edited;
}
