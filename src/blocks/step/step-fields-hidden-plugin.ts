// 欄に出した表を本文側で隠す。
//
// ProseMirror の装飾（Decoration.node）で class を付け、隠すのは app.css の固定の規則。
// DOM に直接書いたり <style> を足したりしない理由は block-underlay-plugin.ts の冒頭を参照。
// 文書は変えない（保存も版も発生しない）。

import { createExtension } from "@blocknote/core";
import { Extension as TiptapExtension } from "@tiptap/core";
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";

export const STEP_HIDDEN_TABLE_CLASS = "gph-step-field-hidden";

export type HiddenTablesState = {
  /** ステップ id → 隠す表のブロック id */
  byStep: Map<string, string[]>;
  decorations: DecorationSet;
};

export const stepHiddenTablesKey = new PluginKey<HiddenTablesState>("stepHiddenTables");

type Meta = [stepId: string, tableIds: string[]][];

function hiddenIds(byStep: Map<string, string[]>): Set<string> {
  return new Set([...byStep.values()].flat());
}

export function buildHiddenDecorations(doc: EditorState["doc"], ids: Set<string>): DecorationSet {
  if (ids.size === 0) return DecorationSet.empty;
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "blockContainer" && ids.has(node.attrs.id)) {
      found.push(
        Decoration.node(pos, pos + node.nodeSize, { class: STEP_HIDDEN_TABLE_CLASS }, { tableId: node.attrs.id }),
      );
      return false;
    }
    return !node.isTextblock;
  });
  return DecorationSet.create(doc, found);
}

/** 消えたステップの指定は捨てる（中の表が外に残っても、隠れたままにしない） */
function dropMissingSteps(doc: EditorState["doc"], byStep: Map<string, string[]>): Map<string, string[]> {
  const present = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === "blockContainer" && node.firstChild?.type.name === "step") present.add(node.attrs.id);
    return !node.isTextblock;
  });
  return new Map([...byStep].filter(([stepId]) => present.has(stepId)));
}

/** カーソルが中にある表は隠さない（打っている最中に表が消えないようにする） */
export function visibleDecorations(state: EditorState): DecorationSet | undefined {
  const plugin = stepHiddenTablesKey.getState(state);
  if (!plugin || plugin.byStep.size === 0) return plugin?.decorations;
  const { $head } = state.selection;
  for (let d = $head.depth; d > 0; d--) {
    const node = $head.node(d);
    if (node.type.name !== "blockContainer") continue;
    const mine = plugin.decorations.find(undefined, undefined, (spec) => spec.tableId === node.attrs.id);
    if (mine.length > 0) return plugin.decorations.remove(mine);
  }
  return plugin.decorations;
}

type TableRange = { id: string; from: number; to: number };

/** この位置を含む、隠す指定の表 */
function hiddenTableAt(state: EditorState, pos: number, ids: Set<string>): TableRange | null {
  const $pos = state.doc.resolve(pos);
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    if (node.type.name === "blockContainer" && ids.has(node.attrs.id)) {
      return { id: node.attrs.id, from: $pos.before(d), to: $pos.after(d) };
    }
  }
  return null;
}

/** table を抜けて dir の向きにある、隠れていない文章の位置 */
function skipHidden(state: EditorState, table: TableRange, dir: 1 | -1, ids: Set<string>): Selection | null {
  let current = table;
  for (;;) {
    const found = Selection.findFrom(state.doc.resolve(dir > 0 ? current.to : current.from), dir, true);
    if (!found) return null;
    const next = hiddenTableAt(state, found.head, ids);
    if (!next) return found;
    current = next;
  }
}

/**
 * カーソルが外から隠れた表へ入ろうとしたら、進む向きの文章へ送る（矢印・Backspace・
 * ほかの画面からの移動すべて）。もともと中にいる（打っている最中に隠す指定が付いた）
 * ときは動かさない
 */
export function keepOutOfHiddenTables(
  transactions: readonly Transaction[],
  oldState: EditorState,
  newState: EditorState,
): Transaction | null {
  const plugin = stepHiddenTablesKey.getState(newState);
  if (!plugin || plugin.byStep.size === 0) return null;
  if (transactions.some((tr) => tr.getMeta(stepHiddenTablesKey))) return null;
  if (!transactions.some((tr) => tr.selectionSet || tr.docChanged)) return null;
  const ids = hiddenIds(plugin.byStep);
  const { selection } = newState;
  const table = hiddenTableAt(newState, selection.head, ids);
  if (!table) return null;
  // 範囲選択は、両端が同じ表の中にあるときだけ扱う（表をまたぐ選択は残す）
  if (!selection.empty && hiddenTableAt(newState, selection.anchor, ids)?.id !== table.id) return null;
  if (hiddenTableAt(oldState, oldState.selection.head, ids)?.id === table.id) return null;
  const dir = oldState.selection.head < selection.head ? 1 : -1;
  const next = skipHidden(newState, table, dir, ids) ?? skipHidden(newState, table, dir > 0 ? -1 : 1, ids);
  return next ? newState.tr.setSelection(next).scrollIntoView() : null;
}

type BlockAt = { pos: number; node: EditorState["doc"]; hidden: boolean };

/** 文書の順に並んだブロック。hidden は、自分か祖先が隠した表 */
function blocksInOrder(doc: EditorState["doc"], ids: Set<string>): BlockAt[] {
  const out: BlockAt[] = [];
  const hiddenEnds: number[] = [];
  doc.descendants((node, pos) => {
    while (hiddenEnds.length && pos >= hiddenEnds[hiddenEnds.length - 1]) hiddenEnds.pop();
    if (node.type.name === "blockContainer") {
      if (ids.has(node.attrs.id)) hiddenEnds.push(pos + node.nodeSize);
      out.push({ pos, node, hidden: hiddenEnds.length > 0 });
    }
    return !node.isTextblock;
  });
  return out;
}

/** この位置を含むいちばん内側のステップ */
function stepAround($pos: EditorState["selection"]["$head"]): number | null {
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    if (node.type.name === "blockContainer" && node.firstChild?.type.name === "step") return $pos.before(d);
  }
  return null;
}

/** 装飾とリンクを持てる文章か（コードブロックなどへつなげると、リンクや印が消える） */
function keepsMarks(node: EditorState["doc"]): boolean {
  const link = node.type.schema.marks.link;
  return !link || node.type.allowsMarkType(link);
}

/**
 * 同じステップの中身で、隠した表をまたいで選んだ範囲を消すトランザクション。見えている
 * 文章だけを消して表は残す。それ以外の選択（ステップごと・ステップ名から・すべて選択・
 * 「表で開く」の間）は null（標準の動き）
 */
export function deleteVisibleText(state: EditorState): Transaction | null {
  const plugin = stepHiddenTablesKey.getState(state);
  const { selection } = state;
  if (!plugin || plugin.byStep.size === 0 || !(selection instanceof TextSelection) || selection.empty) return null;
  const { $from, $to } = selection;
  for (const $pos of [$from, $to]) {
    if (!$pos.parent.isTextblock || $pos.parent.type.name === "step" || $pos.depth < 2) return null;
    if ($pos.node($pos.depth - 1).type.name !== "blockContainer") return null;
  }
  const step = stepAround($from);
  if (step === null || step !== stepAround($to)) return null;
  const blocks = blocksInOrder(state.doc, hiddenIds(plugin.byStep));
  const first = blocks.findIndex((b) => b.pos === $from.before($from.depth - 1));
  const last = blocks.findIndex((b) => b.pos === $to.before($to.depth - 1));
  if (first < 0 || last <= first) return null;
  const between = blocks.slice(first + 1, last);
  if (!between.some((b) => b.hidden)) return null;

  const tr = state.tr;
  const end = blocks[last];
  const join = keepsMarks($from.parent) && keepsMarks($to.parent);
  const rest = $to.parent.content.cut($to.parentOffset);
  const children = end.node.childCount > 1 ? end.node.child(1) : null;
  // 後ろから消す（前の位置はずれない）
  if (join) tr.delete(end.pos, end.pos + end.node.nodeSize);
  else tr.delete($to.start(), $to.pos);

  // 間の行。表や後ろの端を中に持つ行は文章だけを消し、ほかは行ごと消す
  const edits: { block: BlockAt; whole: boolean }[] = [];
  let skip = 0;
  for (const b of between) {
    if (b.hidden || b.pos < skip) continue;
    const stop = b.pos + b.node.nodeSize;
    const holds = end.pos < stop || between.some((h) => h.hidden && h.pos > b.pos && h.pos < stop);
    if (!holds) skip = stop;
    edits.push({ block: b, whole: !holds });
  }
  for (const { block, whole } of edits.reverse()) {
    const content = block.node.firstChild!;
    if (whole) tr.delete(block.pos, block.pos + tr.doc.nodeAt(block.pos)!.nodeSize);
    else if (content.isTextblock && content.type.name !== "step")
      tr.delete(block.pos + 2, block.pos + 2 + content.content.size);
  }

  tr.delete($from.pos, $from.end());
  if (join) {
    if (children) {
      const start = blocks[first].pos;
      const owner = tr.doc.nodeAt(start)!;
      if (owner.childCount > 1) tr.insert(start + owner.nodeSize - 2, children.content);
      else tr.insert(start + owner.nodeSize - 1, children);
    }
    tr.insert($from.pos, rest);
  }
  return tr.setSelection(TextSelection.create(tr.doc, $from.pos));
}

/** 隠した表をまたぐ選択なら、見えている文章を先に消す */
function clearVisibleSelection(view: EditorView): boolean {
  const tr = deleteVisibleText(view.state);
  if (tr) view.dispatch(tr.scrollIntoView());
  return !!tr;
}

/**
 * 隠した表の隣で Backspace / Delete を押したときの動き。標準のままだと、行がステップの外へ
 * 出たり、見えていない表が消えたりする。隣が隠した表でないときは false（標準の動き）。
 *
 * Backspace（行の先頭）: 隠した表を飛ばし、その前の見えている文章へつなげる。無ければ何もしない。
 * Delete（行の末尾）: 何もしない。
 * 隠した表をまたぐ選択: 見えている文章だけを消す。
 */
export function handleDeleteBesideHidden(view: EditorView, key: "Backspace" | "Delete"): boolean {
  const state = view.state;
  const plugin = stepHiddenTablesKey.getState(state);
  if (!plugin || plugin.byStep.size === 0) return false;
  const { selection } = state;
  const { $head } = selection;
  if (!selection.empty) return clearVisibleSelection(view);
  if (!$head.parent.isTextblock || $head.depth < 2) return false;
  const atEdge = key === "Backspace" ? $head.parentOffset === 0 : $head.parentOffset === $head.parent.content.size;
  if (!atEdge) return false;
  const blocks = blocksInOrder(state.doc, hiddenIds(plugin.byStep));
  const index = blocks.findIndex((b) => b.pos === $head.before($head.depth - 1));
  if (index < 0 || blocks[index].hidden) return false;
  if (key === "Delete") return !!blocks[index + 1]?.hidden;
  if (!blocks[index - 1]?.hidden) return false;
  // 見出しや箇条書きは、標準どおりまず段落に戻る（ステップの外へは出ない）
  if ($head.parent.type.name !== "paragraph") return false;
  let i = index - 1;
  while (i >= 0 && blocks[i].hidden) i--;
  const target = blocks[i]?.node.firstChild;
  // つなげ先が文章でない（ステップ名・画像・表など）ときは何もしない
  if (!target?.isTextblock || target.type.name === "step" || !keepsMarks(target)) return true;
  const current = blocks[index];
  const end = blocks[i].pos + 1 + target.nodeSize - 1;
  const inline = current.node.firstChild!.content;
  const children = current.node.childCount > 1 ? current.node.child(1) : null;
  const tr = state.tr.delete(current.pos, current.pos + current.node.nodeSize);
  // 後ろから順に書く（前の位置はずれない）。字下げの子はつなげ先の子に移す
  if (children) {
    // つなげ先が今の行の親のこともあるので、消した後の形を見る
    const owner = tr.doc.nodeAt(blocks[i].pos)!;
    if (owner.childCount > 1) tr.insert(blocks[i].pos + owner.nodeSize - 2, children.content);
    else tr.insert(blocks[i].pos + owner.nodeSize - 1, children);
  }
  tr.insert(end, inline);
  tr.setSelection(TextSelection.create(tr.doc, end));
  view.dispatch(tr.scrollIntoView());
  return true;
}

export function createStepHiddenTablesPlugin(): Plugin<HiddenTablesState> {
  return new Plugin<HiddenTablesState>({
    key: stepHiddenTablesKey,
    state: {
      init: () => ({ byStep: new Map(), decorations: DecorationSet.empty }),
      apply(tr, prev) {
        const meta = tr.getMeta(stepHiddenTablesKey) as Meta | undefined;
        if (!meta && (!tr.docChanged || prev.byStep.size === 0)) return prev;
        let byStep = tr.docChanged ? dropMissingSteps(tr.doc, prev.byStep) : prev.byStep;
        if (meta) {
          byStep = new Map(byStep);
          for (const [stepId, tableIds] of meta) {
            if (tableIds.length > 0) byStep.set(stepId, tableIds);
            else byStep.delete(stepId);
          }
        }
        return { byStep, decorations: buildHiddenDecorations(tr.doc, hiddenIds(byStep)) };
      },
    },
    appendTransaction: keepOutOfHiddenTables,
    props: {
      decorations: visibleDecorations,
      // 打ち込みで選択を上書きするときも、隠した表は残す
      handleTextInput(view, from, to, text) {
        const { selection } = view.state;
        if (view.composing || from !== selection.from || to !== selection.to) return false;
        const tr = deleteVisibleText(view.state);
        if (!tr) return false;
        view.dispatch(tr.insertText(text).scrollIntoView());
        return true;
      },
      // 日本語変換は、始まる前（keyCode 229）に選択を消してから標準の流れに任せる
      handleKeyDown(view, event) {
        if (event.keyCode === 229 && !view.composing) clearVisibleSelection(view);
        return false;
      },
      // 貼り付けの上書きも同じ。消してから、貼り付けはそのまま標準の処理へ
      handleDOMEvents: {
        paste(view) {
          clearVisibleSelection(view);
          return false;
        },
      },
    },
  });
}

/** そのステップが隠す表を差し替える。変わらないときは transaction を流さない */
export function setStepHiddenTables(view: EditorView, stepId: string, tableIds: string[]): void {
  queued.get(view)?.delete(stepId);
  const state = stepHiddenTablesKey.getState(view.state);
  if (!state) return;
  const current = state.byStep.get(stepId) ?? [];
  if (current.join("\n") === tableIds.join("\n")) return;
  view.dispatch(
    view.state.tr
      .setMeta(stepHiddenTablesKey, [[stepId, tableIds]] satisfies Meta)
      .setMeta("addToHistory", false),
  );
}

export const STEP_HINT_LINE_CLASS = "gph-step-hint-line";

/**
 * 自由記述の案内を出す段落を選ぶ。ステップの子のうち、表を除くと空の段落 1 つだけ
 * （= 文章の行がまだ無い）とき、その段落に class を付ける。文書は変えない
 */
export function buildHintDecorations(doc: EditorState["doc"]): DecorationSet {
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "blockContainer" && node.firstChild?.type.name === "step" && node.childCount > 1) {
      const group = node.child(1);
      // blockContainer(+1) > step content > blockGroup(+1) の先頭の子
      let childPos = pos + 1 + node.child(0).nodeSize + 1;
      const lines: { from: number; node: typeof node }[] = [];
      group.forEach((child) => {
        if (child.firstChild?.type.name !== "table") lines.push({ from: childPos, node: child });
        childPos += child.nodeSize;
      });
      const only = lines.length === 1 ? lines[0] : null;
      const content = only?.node.firstChild;
      if (only && only.node.childCount === 1 && content?.type.name === "paragraph" && content.content.size === 0) {
        found.push(Decoration.node(only.from, only.from + only.node.nodeSize, { class: STEP_HINT_LINE_CLASS }));
      }
    }
    return !node.isTextblock;
  });
  return DecorationSet.create(doc, found);
}

export function createStepHintPlugin(): Plugin<DecorationSet> {
  const key = new PluginKey<DecorationSet>("stepHintLine");
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: (_config, state) => buildHintDecorations(state.doc),
      apply: (tr, prev) => (tr.docChanged ? buildHintDecorations(tr.doc) : prev),
    },
    props: {
      decorations(state) {
        return key.getState(state);
      },
    },
  });
}

export const stepHiddenTablesExtension = createExtension({
  key: "step-hidden-tables",
  tiptapExtensions: [
    TiptapExtension.create({
      name: "stepHiddenTables",
      // 標準の Backspace / Delete より先に見る
      priority: 10000,
      addKeyboardShortcuts() {
        const run = (key: "Backspace" | "Delete") => () => handleDeleteBesideHidden(this.editor.view, key);
        return {
          Backspace: run("Backspace"),
          "Mod-Backspace": run("Backspace"),
          "Alt-Backspace": run("Backspace"),
          "Shift-Backspace": run("Backspace"),
          Delete: run("Delete"),
          "Mod-Delete": run("Delete"),
          "Alt-Delete": run("Delete"),
        };
      },
      addProseMirrorPlugins() {
        return [createStepHiddenTablesPlugin(), createStepHintPlugin()];
      },
    }),
  ],
});

const queued = new WeakMap<EditorView, Map<string, string[]>>();

/**
 * 同じ描画でまとめて来る指定を 1 回のトランザクションで流す。ステップごとに流すと、
 * ステップの多いノートを開くときに装飾の作り直しと表の測り直しがステップの数だけ起きる
 */
export function queueStepHiddenTables(view: EditorView, stepId: string, tableIds: string[]): void {
  const waiting = queued.get(view);
  if (waiting) {
    waiting.set(stepId, tableIds);
    return;
  }
  const batch = new Map([[stepId, tableIds]]);
  queued.set(view, batch);
  const flush = () => {
    if (view.isDestroyed) return void queued.delete(view);
    // 日本語の変換中は流さない（変換中の文字に触る描き直しを避ける）
    if (view.composing) return void setTimeout(flush, 200);
    queued.delete(view);
    const current = stepHiddenTablesKey.getState(view.state)?.byStep;
    const changed = [...batch].filter(([id, ids]) => (current?.get(id) ?? []).join("\n") !== ids.join("\n"));
    if (changed.length > 0) view.dispatch(view.state.tr.setMeta(stepHiddenTablesKey, changed satisfies Meta));
  };
  setTimeout(flush, 0);
}
