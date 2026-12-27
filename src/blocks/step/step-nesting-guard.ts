// ステップが、今より深いステップの入れ子にならないようにする
// （Tab・Shift+Tab・書式バーの字下げ／字下げ解除ボタン・並べ替えのキー）
//
// ステップは 1 段に並べる。BlockNote の既定では、次の操作でステップがほかのステップの中に入る:
// - Tab／字下げボタン（nestBlock）: 直前の兄弟の子にする
// - Shift+Mod+↑/↓（moveBlocksUp / moveBlocksDown）: 隣のブロックに子があれば、その中へ入れる。
//   ステップは必ず本文（子）を持つので、並べ替えのつもりで隣のステップに入ってしまう
// - Shift+Tab／字下げ解除ボタン（unnestBlock）: 外に出したブロックが、後ろに続く兄弟を子にする。
//   段落の子として並んだステップの 1 つ目を出すと、2 つ目がその中に入る
//
// 決まりは 1 つ: 操作のあとで、どのステップも「囲んでいるステップの数」が増えない。
// 既にある入れ子は変えない（数が増えない移動や、外に出す操作は既定のまま）。
//
// 見分け方: 既定の操作を transact の中で試し、結果の文書を読んだら例外で抜ける。
// BlockNote の StateManager.transact は、コールバックが投げるとトランザクションを捨てる
// （dispatch しない）ので、画面にも取り消しの履歴にも何も残らない。既定の動き（選択の取り方・
// 入り先の探し方）を自前で言い直さないので、BlockNote の側が変わってもずれない
// （BlockNote 自身の canNestBlock も「やってみて、結果を捨てる」で答えている）。
//
// キーの順番: Tab と Shift+Tab は、BlockNote の字下げ（KeyboardShortcutsExtension、priority 50）
// の直前で見る（priority 60）。表のセル移動（TableExtension）とコードブロックの空白（どちらも
// 100 以上）・表の端で行を足す処理（table-end-keys.ts、200）は Tab を先に処理するので、
// それらが引き受けるときは、ここまで来ない（字下げが起きない場面で Tab を握らないため）。
// IME: 変換中の Tab は判定しない（view.composing / isComposing）。

import { Extension as TiptapExtension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState, type Transaction } from "prosemirror-state";
import type { Node, NodeRange } from "prosemirror-model";
import { createExtension } from "@blocknote/core";

const pluginKey = new PluginKey("stepNestingGuard");

/** blockContainer 自身がステップか */
function isStepContainer(node: Node): boolean {
  return node.type.name === "blockContainer" && node.firstChild?.type.name === "step";
}

/** 自分か子孫にステップを含むか */
function containsStep(node: Node): boolean {
  let found = node.type.name === "step";
  node.descendants((child) => {
    if (child.type.name === "step") found = true;
    return !found;
  });
  return found;
}

/** 文書の中の各ステップ（ブロックの id）について、囲んでいるステップの数 */
export function stepDepths(doc: Node): Map<string, number> {
  const depths = new Map<string, number>();
  const walk = (node: Node, depth: number) => {
    node.forEach((child) => {
      // 文字を持つノード（段落・題・表のセルの中身）と葉の中に、ブロックは無い
      if (child.isText || child.isLeaf || child.inlineContent) return;
      if (isStepContainer(child)) {
        depths.set(String(child.attrs.id), depth);
        walk(child, depth + 1);
      } else {
        walk(child, depth);
      }
    });
  };
  walk(doc, 0);
  return depths;
}

/** before → after で、どれかのステップが今より深い入れ子になったか */
export function deepensStep(before: Node, after: Node): boolean {
  let was: Map<string, number> | null = null;
  for (const [id, depth] of stepDepths(after)) {
    if (depth === 0) continue;
    was ??= stepDepths(before);
    if (depth > (was.get(id) ?? 0)) return true;
  }
  return false;
}

const DRY_RUN = Symbol("stepNestingGuard.dryRun");

/** transact の中にいるか（中では prosemirrorState が読めず、例外になる） */
function insideTransact(editor: any): boolean {
  try {
    void editor.prosemirrorState;
    return false;
  } catch {
    return true;
  }
}

/**
 * run（BlockNote の既定の操作）をいま実行すると、どれかのステップが今より深い入れ子になるか。
 * 実行はしない: transact の中で試し、結果の文書を読んだら例外で抜けて捨てる
 */
function wouldDeepenStep(editor: any, run: () => unknown): boolean {
  // 外側の transact の中では、試した分を捨てられない（同じトランザクションに混ざる）。既定に任せる
  if (insideTransact(editor)) return false;
  const before: Node = editor.prosemirrorState.doc;
  const result: { doc: Node | null } = { doc: null };
  try {
    editor.transact((tr: Transaction) => {
      run();
      result.doc = tr.doc;
      throw DRY_RUN;
    });
  } catch (error) {
    // 既定の操作そのものが失敗するなら、ここでは判定しない（実行したときに同じ失敗が表に出る）
    if (error !== DRY_RUN) return false;
  }
  return result.doc !== null && result.doc !== before && deepensStep(before, result.doc);
}

/**
 * 選択がまたがる、同じ並びのブロックの範囲。
 * 取り方は BlockNote の nestBlock.ts（sinkItem / holdsItems）に合わせる
 */
function selectedSiblings(state: EditorState): NodeRange | null {
  const itemType = state.schema.nodes.blockContainer;
  const { $from, $to } = state.selection;
  return (
    $from.blockRange(
      $to,
      (node) =>
        node.childCount > 0 &&
        node.type.isInGroup("childContainer") &&
        node.type.contentMatch.matchType(itemType) !== null,
    ) ?? null
  );
}

/** 隣のステップ（siblingPos にある）を insertAt へ移す、という入れ替えの指示 */
export type StepSwap = { siblingPos: number; insertAt: number };

/**
 * 並べ替えのキーで、ステップが隣のステップの中に入るときの代わりの動かし方。
 *
 * 隣のステップを、選んでいるブロックの反対側へ移す（＝順番を入れ替える）。
 * 動かすのは隣の側なので、カーソルのあるブロックは作り直されず、選択もそのまま残る。
 * 入れ子の中のステップ同士も同じ扱い（入れ替えるだけで、深くはしない）。
 *
 * 当てはまらなければ null:
 * - 選んでいる範囲にステップが無い、隣がステップでない
 * - moved（既定が動かすブロックの id）が、この範囲と違う。選択がステップの本文から
 *   始まって外へ続くと、既定は別の組を動かす。そのときは入れ替えで言い換えられない
 */
export function stepSwapFor(
  state: EditorState,
  direction: "up" | "down",
  moved?: readonly string[],
): StepSwap | null {
  const range = selectedSiblings(state);
  if (!range) return null;
  const blocks: Node[] = [];
  for (let i = range.startIndex; i < range.endIndex; i++) blocks.push(range.parent.child(i));
  if (!blocks.some(containsStep)) return null;
  if (moved && (moved.length !== blocks.length || blocks.some((b, i) => b.attrs.id !== moved[i]))) {
    return null;
  }
  const index = direction === "up" ? range.startIndex - 1 : range.endIndex;
  if (index < 0 || index >= range.parent.childCount) return null;
  const sibling = range.parent.child(index);
  if (!isStepContainer(sibling)) return null;
  return direction === "up"
    ? { siblingPos: range.start - sibling.nodeSize, insertAt: range.end }
    : { siblingPos: range.end, insertAt: range.start };
}

/** 入れ替えを 1 つのトランザクションに書く（取り消しは 1 回） */
function applyStepSwap(tr: Transaction, swap: StepSwap): void {
  const sibling = tr.doc.nodeAt(swap.siblingPos);
  if (!sibling) return;
  const siblingEnd = swap.siblingPos + sibling.nodeSize;
  if (swap.insertAt > swap.siblingPos) {
    // 上へ: 先に後ろへ挿してから、手前の元を消す（手前の位置は挿入でずれない）
    tr.insert(swap.insertAt, sibling);
    tr.delete(swap.siblingPos, siblingEnd);
  } else {
    // 下へ: 先に後ろの元を消してから、手前へ挿す
    tr.delete(swap.siblingPos, siblingEnd);
    tr.insert(swap.insertAt, sibling);
  }
  tr.scrollIntoView();
}

/** 既定の並べ替えが動かすブロックの id（BlockNote の moveBlocksInDirection と同じ取り方） */
function movedBlockIds(editor: any): string[] {
  const blocks: any[] = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
  return blocks.map((block) => block.id);
}

type Originals = {
  nest: () => unknown;
  unnest: () => unknown;
  moveUp: (blockIdentifier?: unknown) => unknown;
  moveDown: (blockIdentifier?: unknown) => unknown;
};

/** 包む前の（BlockNote 既定の）操作。包んだエディタの印も兼ねる */
const originals = new WeakMap<object, Originals>();

/**
 * エディタの字下げ・字下げ解除・並べ替えを包み、ステップが今より深い入れ子になるときだけ止める。
 *
 * - 字下げ／字下げ解除: 書式バーの既定ボタンは editor.canNestBlock() / canUnnestBlock() で
 *   押せるかを決め、editor.nestBlock() / unnestBlock() で動かす。包めば、そのときだけ
 *   ボタンが押せない表示になる（ボタンを作り直さないので、見た目は既定のまま）。
 *   Tab と Shift+Tab は既定の処理が関数を直接呼ぶので、下の handleKeyDown で握る
 * - 並べ替え: 既定のキー（Shift+Mod+↑/↓）は editor.moveBlocksUp() / moveBlocksDown() を呼ぶ。
 *   隣のステップと順番を入れ替えれば済む形ならそうし、そうでなければ動かさない
 *
 * 拡張（stepNestingGuardExtension）がエディタごとに 1 回呼ぶ。何度呼んでも 1 回しか包まない。
 */
function guardStepNesting(editor: any): void {
  if (!editor || originals.has(editor)) return;
  const original: Originals = {
    nest: editor.nestBlock.bind(editor),
    unnest: editor.unnestBlock.bind(editor),
    moveUp: editor.moveBlocksUp.bind(editor),
    moveDown: editor.moveBlocksDown.bind(editor),
  };
  originals.set(editor, original);

  const canNestBlock = editor.canNestBlock.bind(editor);
  const canUnnestBlock = editor.canUnnestBlock.bind(editor);
  editor.canNestBlock = () => canNestBlock() && !wouldDeepenStep(editor, original.nest);
  editor.nestBlock = () => {
    if (!wouldDeepenStep(editor, original.nest)) original.nest();
  };
  editor.canUnnestBlock = () => canUnnestBlock() && !wouldDeepenStep(editor, original.unnest);
  editor.unnestBlock = () => {
    if (!wouldDeepenStep(editor, original.unnest)) original.unnest();
  };

  const guardMove =
    (direction: "up" | "down", move: (blockIdentifier?: unknown) => unknown) =>
    (blockIdentifier?: unknown) => {
      // ブロックを名指しする呼び出しは今は無い。選択から動かすとき（並べ替えのキー）だけ見る
      if (
        blockIdentifier !== undefined ||
        !editor.isEditable ||
        !wouldDeepenStep(editor, () => move())
      ) {
        return move(blockIdentifier);
      }
      const swap = stepSwapFor(editor.prosemirrorState, direction, movedBlockIds(editor));
      if (swap) editor.transact((tr: Transaction) => applyStepSwap(tr, swap));
    };
  editor.moveBlocksUp = guardMove("up", original.moveUp);
  editor.moveBlocksDown = guardMove("down", original.moveDown);
}

const tiptapExt = TiptapExtension.create({
  name: "stepNestingGuard",
  // BlockNote の字下げ（50）より前、表・コードブロックなどの Tab（100 以上）より後
  priority: 60,
  addProseMirrorPlugins() {
    const editor = (this.options as { editor: any }).editor;
    return [
      new Plugin({
        key: pluginKey,
        props: {
          handleKeyDown(view, event) {
            if (event.key !== "Tab") return false;
            if (event.metaKey || event.ctrlKey || event.altKey) return false;
            if (view.composing || event.isComposing) return false;
            const original = originals.get(editor);
            if (!original) return false;

            // 矢印キー直後は selection の同期が済んでいないことがある（step-title-enter.ts と同じ）
            try {
              (view as any).domObserver?.flush?.();
            } catch {
              /* PM 内部 API のため念のため握りつぶす */
            }

            // true なら何もしないで握る（BlockNote の字下げ／字下げ解除に渡さない）
            return wouldDeepenStep(editor, event.shiftKey ? original.unnest : original.nest);
          },
        },
      }),
    ];
  },
});

export const stepNestingGuardExtension = createExtension(({ editor }) => {
  guardStepNesting(editor);
  return {
    key: "step-nesting-guard",
    tiptapExtensions: [tiptapExt.configure({ editor })],
  };
});
