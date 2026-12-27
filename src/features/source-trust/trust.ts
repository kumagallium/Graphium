// 資料の「AI の扱い」の印。
//
// 状態は 3 つで、利用者が選ぶのは 2 つだけ:
//   - trusted  = 信頼できる（根拠にしてよいと持ち主が認めた）
//   - excluded = 参照しない（AI に渡さない。資料は消えず、一覧と検索には出る）
//   - 印なし   = まだ判断していない（既定。今まで通りに扱う）
//
// 資料の良し悪しを言う語ではなく、扱いを決める語にしている（2026-12-22 の合意）。
// 印はフォルダに付け、配下に効く。子に自分の印があれば、子の印が勝つ。

import { normalizeNfc } from "../../lib/normalize-text";

export type SourceTrust = "trusted" | "excluded";

/** フォルダの path（小文字にそろえたもの）→ 印。印なしのフォルダは入れない */
export type TrustMarks = ReadonlyMap<string, SourceTrust>;

export type ResolvedTrust = {
  trust: SourceTrust;
  /** true = 自分には印が無く、親フォルダの印が効いている */
  inherited: boolean;
};

/** path の表記ゆれ（大文字小文字・区切りごとの前後の空白・Unicode の合成の違い）をそろえた鍵 */
export function trustKey(path: string): string {
  return normalizeNfc(path)
    .split("/")
    .map((part) => part.trim())
    .join("/")
    .toLowerCase();
}

/**
 * フォルダに効いている印を返す。自分の印 → 近い親の印の順に探し、無ければ null（印なし）。
 */
export function resolveFolderTrust(path: string, marks: TrustMarks | undefined): ResolvedTrust | null {
  if (!marks || marks.size === 0) return null;
  const key = trustKey(path);
  const own = marks.get(key);
  if (own) return { trust: own, inherited: false };
  let rest = key;
  for (;;) {
    const slash = rest.lastIndexOf("/");
    if (slash < 0) return null;
    rest = rest.slice(0, slash);
    const parent = marks.get(rest);
    if (parent) return { trust: parent, inherited: true };
  }
}

/**
 * 複数選んだファイルに共通する印。全部が同じ印ならその印、1 つでも違えば null
 *（メニューのチェックを出さない。押すと選んだ全部がその印にそろう）。
 */
export function commonTrust(values: readonly (SourceTrust | null | undefined)[]): SourceTrust | null {
  if (values.length === 0) return null;
  const first = values[0] ?? null;
  if (!first) return null;
  return values.every((v) => v === first) ? first : null;
}

/**
 * メニューで項目を押したときの次の状態。同じ印をもう一度押すと印なしに戻る
 *（外すための別の項目を作らない）。
 */
export function nextTrust(current: SourceTrust | null | undefined, pressed: SourceTrust): SourceTrust | null {
  return current === pressed ? null : pressed;
}
