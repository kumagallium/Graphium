// つなげたメモの一覧を「軸のメモ」ごとにまとめる（見た目のための並べ替え。記録は変えない）。
// 記録は 2 つ 1 組だが、同じメモが何本もつながっていると、組を並べた一覧では同じメモが何度も出る。
// そこで、つながりのいちばん多いメモを軸にして、相手を枝として下に並べる。
// - どのつながりも、ちょうど 1 つのまとまりに入る（同じ線を 2 回出さない）
// - 1 対 1 のつながりは、枝が 1 本のまとまりになる（軸は新しく書いた側）
// - 片方が消えたつながりは、残っている側を軸にする

import type { MemoConnectionListItem, MemoConnectionListMemo } from "./MemoConnectionList";

export type MemoConnectionBranch = {
  /** つながりのキー */
  key: string;
  /** 軸の相手（消えていれば null） */
  other: MemoConnectionListMemo;
  /** つなげた日時 */
  keptAt: string;
  /** 本人の一言 */
  note?: string;
};

export type MemoConnectionGroup = {
  /** 軸のメモ（両方消えたつながりだけ null） */
  axis: MemoConnectionListMemo;
  /** 新しくつなげた順 */
  branches: MemoConnectionBranch[];
};

/** まとまりは、いちばん新しくつなげた枝の日時の新しい順 */
export function groupMemoConnections(items: readonly MemoConnectionListItem[]): MemoConnectionGroup[] {
  const rest = new Set(items);
  const groups: MemoConnectionGroup[] = [];

  while (rest.size > 0) {
    // 残りの線だけで数える（先に取られた線は、もう軸を決める材料にしない）
    const stat = new Map<string, { memo: NonNullable<MemoConnectionListMemo>; count: number; latest: string }>();
    for (const item of rest) {
      for (const memo of [item.a, item.b]) {
        if (!memo) continue;
        const cur = stat.get(memo.id);
        if (cur) {
          cur.count += 1;
          if (item.keptAt > cur.latest) cur.latest = item.keptAt;
        } else {
          stat.set(memo.id, { memo, count: 1, latest: item.keptAt });
        }
      }
    }

    if (stat.size === 0) {
      // 両方とも消えた線だけが残った
      for (const item of rest) {
        groups.push({ axis: null, branches: [{ key: item.key, other: null, keptAt: item.keptAt, note: item.note }] });
      }
      break;
    }

    // 線の多い順 → 新しくつなげた順 → 新しく書いた順 → id（並びを安定させる）
    const axis = [...stat.values()].sort(
      (x, y) =>
        y.count - x.count ||
        y.latest.localeCompare(x.latest) ||
        y.memo.createdAt.localeCompare(x.memo.createdAt) ||
        x.memo.id.localeCompare(y.memo.id),
    )[0].memo;

    const branches: MemoConnectionBranch[] = [];
    for (const item of [...rest]) {
      const isA = item.a?.id === axis.id;
      const isB = item.b?.id === axis.id;
      if (!isA && !isB) continue;
      rest.delete(item);
      branches.push({ key: item.key, other: isA ? item.b : item.a, keptAt: item.keptAt, note: item.note });
    }
    branches.sort((x, y) => y.keptAt.localeCompare(x.keptAt));
    groups.push({ axis, branches });
  }

  return groups.sort((x, y) => y.branches[0].keptAt.localeCompare(x.branches[0].keptAt));
}
