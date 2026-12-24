// スラッシュメニューの項目を「既定 + 追加」から 1 本の並びにする純関数（editor.tsx が使う）。
//
// BlockNote の SuggestionMenu はグループが切り替わる所に見出しを描くだけなので、同じグループの
// 項目が離れて並ぶと見出しが二度出る。ここでグループ単位にまとめる。
// グループの並びは groupOrder に挙がったものを先頭からその順に、挙がっていないものは
// 最初に現れた順で後ろに続ける。グループの中の順序は渡された順のまま
// （Array.prototype.sort は安定ソート）。

export type MergeableSlashItem = { title: string; group?: string; key?: string };

/** よく使う項目を前へ出す指定。keys の順に、group の見出しの先頭へ並べる */
export type SlashMenuFront = { keys: readonly string[]; group: string };

export function mergeSlashMenuItems<T extends MergeableSlashItem>(
  defaults: readonly T[],
  extras: readonly T[],
  groupOrder: readonly string[] = [],
  front?: SlashMenuFront,
): T[] {
  const combined = [...defaults, ...extras];
  // 同じ題名 + グループは 1 つにする（既定と追加で重なったときは既定を残す）
  const seen = new Set<string>();
  const unique = combined.filter((item) => {
    const key = `${item.title}|${item.group ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // 前へ出す項目は、見出しを移して先頭に置く（安定ソートなので、そのグループの先頭になる）
  const listed = front
    ? [
        ...front.keys.flatMap((key) =>
          unique.filter((item) => item.key === key).map((item) => withGroup(item, front.group)),
        ),
        ...unique.filter((item) => !item.key || !front.keys.includes(item.key)),
      ]
    : unique;
  const order: string[] = [...groupOrder];
  for (const item of listed) {
    const g = item.group ?? "";
    if (!order.includes(g)) order.push(g);
  }
  return listed.sort(
    (a, b) => order.indexOf(a.group ?? "") - order.indexOf(b.group ?? ""),
  );
}

/** 見出しだけを差し替えた写し（言語で引き直す getter は残す） */
function withGroup<T extends MergeableSlashItem>(item: T, group: string): T {
  const clone = Object.defineProperties({}, Object.getOwnPropertyDescriptors(item));
  Object.defineProperty(clone, "group", { value: group, enumerable: true, configurable: true });
  return clone as T;
}

/**
 * 「/」の後ろに打った言葉で項目を絞る。題名と別名だけを見る（グループ名で引っかけない）。
 * 打った言葉で中身を変える項目（forQuery）は、その言葉に合わせたものに差し替える
 */
export function filterSlashMenuItems<T>(items: readonly T[], query: string): T[] {
  if (!query) return [...items];
  const q = query.toLowerCase();
  return (items as readonly any[])
    .filter(
      (item) =>
        item.title?.toLowerCase().includes(q) ||
        item.aliases?.some((a: string) => a.toLowerCase().includes(q)),
    )
    .map((item) => item.forQuery?.(q) ?? item) as T[];
}
