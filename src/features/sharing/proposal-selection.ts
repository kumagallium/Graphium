// 「変更の提案」を取り込むときの選択（純関数・React 非依存）。仕様 §25b B-2。
//
// 何をする場所か:
//   差分エンジン（proposal-diff）が出した項目のうち、どれにチェックが入っているかを
//   Set<項目 id> で持つ。既定の選択と、チェックの入れ外しの規則だけをここに置く。
//
// 守っていること:
//   - 項目 id は文字列として解釈しない。差分エンジンが付けた id をそのまま鍵に使う
//     （`block:` / `cell:` の形は差分エンジンの都合であって、こちらの関心ではない）
//   - 親子は排他。表ブロックは「丸ごと置き換え」（BlockChange.id）と「セル単位」
//     （cells[].id）の 2 段があり、両方選ぶと適用側で丸ごと置換が勝つ。どちらの
//     つもりだったのか分からない状態を UI に作らない
//   - 追加の親を取り込まないとき、その下の追加はチェックを外し、押しても入らないようにする
//     （取り込み側でも入らない）。親を入れ直したら、下の段の提案者だけの追加も入れ直す。
//     ただし利用者が自分で外したものは戻さない
//   - `by: "mine"`（元の作者だけが変えた）は取り込む対象ではない。表示はするが
//     選べない。既定で選ぶのは `by: "theirs"` だけで、`both`（競合）と
//     `unknown`（2 者比較）は人が判断して入れる
//   - 表のセルで画像のファイルだけが違うもの（名前は同じ）は、既定で選ばない

import type { BlockChange, ProposalChangeBy, ProposalDiff } from "./proposal-diff";

/** 取り込みの候補になりうるか。元の作者だけが変えたものは取り込む相手がいない */
export function isChangeSelectable(by: ProposalChangeBy): boolean {
  return by !== "mine";
}

/** 表ブロックのセル項目 id（セル単位の内訳を持たないブロックでは空） */
export function cellIdsOf(change: BlockChange): string[] {
  return (change.cells ?? []).map((cell) => cell.id);
}

/**
 * 既定の選択。`by: "theirs"` だけを選ぶ。
 *
 * 表ブロックにセル単位の内訳があるときは、丸ごと置き換えではなくセル項目を選ぶ。
 * 丸ごと置き換えは元の作者が足した行まで消してしまうので、既定にはしない。
 */
export type DefaultProposalSelectionOptions = {
  /**
   * 表の行・列の足し引きが両側にあるとき、提案の側の足し引きを既定で選ばない。
   *
   * AI の改訂案で、同じ表を置き換える案が 2 つあり、片方を取り込んだあとにもう片方を取り込むと、
   * 先の案の行は「このノートが足した行」、後の案の行は「案だけが足した行」に見える。
   * 後の行だけが既定で選ばれ、表が二重になっていた（2026-12-17）。どちらの表にするかは人が選ぶ
   * （丸ごと置き換えか、行ごとか）
   */
  holdTableStructureOnConflict?: boolean;
};

const STRUCTURE_KINDS = new Set(["rowAdded", "rowRemoved", "columnAdded", "columnRemoved"]);

/** 表の中で、元の側（このノート）が行・列を足し引きしているか */
function mineChangedTableStructure(change: BlockChange): boolean {
  return (change.cells ?? []).some(
    (cell) => STRUCTURE_KINDS.has(cell.kind) && (cell.by === "mine" || cell.by === "both"),
  );
}

export function defaultProposalSelection(
  diff: ProposalDiff | null | undefined,
  options: DefaultProposalSelectionOptions = {},
): Set<string> {
  const selected = new Set<string>();
  if (!diff) return selected;
  if (diff.title && diff.title.by === "theirs") selected.add(diff.title.id);
  for (const change of diff.blocks) {
    const cells = change.cells ?? [];
    if (cells.length > 0) {
      const holdStructure =
        options.holdTableStructureOnConflict === true && mineChangedTableStructure(change);
      for (const cell of cells) {
        if (holdStructure && STRUCTURE_KINDS.has(cell.kind)) continue;
        // 行内の画像は共有で実体が運ばれないので、ファイルだけの差し替えは人が選ぶ
        if (cell.kind === "cellModified" && cell.imageFileOnly) continue;
        if (cell.by === "theirs") selected.add(cell.id);
      }
      continue;
    }
    if (change.by === "theirs") selected.add(change.id);
  }
  // 親の追加が既定で外れているときは、下の段も外す（チェックが付いていても入らないため）
  for (const id of blockedProposalIds(diff, selected)) selected.delete(id);
  return selected;
}

/** 親の追加が外れているので、いまは入れられない項目（その下の段の追加） */
export function blockedProposalIds(diff: ProposalDiff, selected: ReadonlySet<string>): Set<string> {
  const blocked = new Set<string>();
  for (const change of diff.blocks) {
    if (change.kind === "added" && isChangeSelectable(change.by) && !selected.has(change.id)) {
      for (const id of change.descendantIds ?? []) blocked.add(id);
    }
  }
  return blocked;
}

/** 親（ブロック項目）→ 子（セル項目）と、その逆引き */
function relations(diff: ProposalDiff): {
  childrenOf: Map<string, string[]>;
  parentOf: Map<string, string>;
} {
  const childrenOf = new Map<string, string[]>();
  const parentOf = new Map<string, string>();
  for (const change of diff.blocks) {
    const cells = cellIdsOf(change);
    if (cells.length === 0) continue;
    childrenOf.set(change.id, cells);
    for (const cellId of cells) parentOf.set(cellId, change.id);
  }
  return { childrenOf, parentOf };
}

/**
 * 利用者が自分で外した項目。選択の Set にひも付けて持つので、呼び出し側は返した Set を
 * そのまま持ち回ればよい（差分が変わって既定の選択に戻すと、覚えも空になる）
 */
const uncheckedByUser = new WeakMap<ReadonlySet<string>, ReadonlySet<string>>();

/**
 * チェックの入れ外し。親子が同時に入った状態は作らない。
 *   - 親（丸ごと置き換え）を入れる → その表のセル項目を全部外す
 *   - セル項目を入れる → その表の丸ごと置き換えを外す
 *   - 親の追加が外れている下の段の追加は、押しても変わらない
 */
export function toggleProposalSelection(
  diff: ProposalDiff,
  selected: ReadonlySet<string>,
  id: string,
): Set<string> {
  const next = new Set(selected);
  const unchecked = new Set(uncheckedByUser.get(selected));
  uncheckedByUser.set(next, unchecked);
  if (next.has(id)) {
    next.delete(id);
    unchecked.add(id);
    // 追加の親を外したら、その下の追加も外す（親を取り込まないと入らない）。
    // 削除の項目は 1 段ずつ外せるので、子は連動させない
    const change = diff.blocks.find((c) => c.id === id);
    if (change?.kind === "added") {
      for (const childId of change.descendantIds ?? []) next.delete(childId);
    }
    return next;
  }
  if (blockedProposalIds(diff, selected).has(id)) return next;
  const { childrenOf, parentOf } = relations(diff);
  next.add(id);
  unchecked.delete(id);
  // 追加の親を入れたら、下の段も既定と同じ状態に戻す（descendantIds は上の段が先に並ぶ）
  const added = diff.blocks.find((c) => c.id === id);
  if (added?.kind === "added") {
    for (const childId of added.descendantIds ?? []) {
      const child = diff.blocks.find((c) => c.id === childId);
      if (child?.by !== "theirs" || unchecked.has(childId)) continue;
      if (!blockedProposalIds(diff, next).has(childId)) next.add(childId);
    }
  }
  for (const childId of childrenOf.get(id) ?? []) next.delete(childId);
  const parent = parentOf.get(id);
  if (parent) next.delete(parent);
  return next;
}

/**
 * そのセル項目が「親（丸ごと置き換え）に飲み込まれている」か。
 * UI ではチェック済み・操作不可として出す（選んだつもりの取りこぼしを作らない）。
 */
export function isCoveredByParent(
  selected: ReadonlySet<string>,
  parentId: string,
): boolean {
  return selected.has(parentId);
}

/** 選ばれている項目の数（表示用。親が選ばれていればその子は数えない） */
export function countSelected(
  diff: ProposalDiff | null | undefined,
  selected: ReadonlySet<string>,
): number {
  if (!diff) return 0;
  let count = 0;
  if (diff.title && selected.has(diff.title.id)) count += 1;
  for (const change of diff.blocks) {
    if (selected.has(change.id)) {
      count += 1;
      continue;
    }
    for (const cellId of cellIdsOf(change)) {
      if (selected.has(cellId)) count += 1;
    }
  }
  return count;
}
