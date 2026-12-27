// AI の直しの案を、本文に重ねて描く（ProseMirror の装飾。文書は変えない = 保存も版も発生しない）
//
// 何を描くかは review-model.ts が決め、React 側（EditReview.tsx）が本文の変化のたびに作り直して渡す。
// ここは位置の割り出しと描画だけ。渡されるまでの間は、今ある印を本文の動きに合わせてずらす
// （変換中の文字入力のたびに装飾を作り直すと、変換が途切れるため）。

import { createExtension } from "@blocknote/core";
import { Extension as TiptapExtension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { getLocale, t } from "../../../../i18n";
import type { PreviewBlock, ReviewRow } from "./review-model";

export type ReviewHandlers = {
  accept(changeId: string): void;
  decline(changeId: string): void;
};

export type ReviewView = {
  rows: ReviewRow[];
  activeId: string | null;
  /** 競合で「AI の案にする」を選べる変更 */
  forcible: ReadonlySet<string>;
  handlers: ReviewHandlers;
};

type State = { view: ReviewView | null; decorations: DecorationSet };

export const editReviewKey = new PluginKey<State>("editReview");

const EMPTY: State = { view: null, decorations: DecorationSet.empty };

// ── 部品（DOM） ───────────────────────────────────────
// 消す・足すの印に del / ins 要素は使わない。BlockNote が自分の印として見た目を当て、入力中の読み戻しで
// 本文の書式と取り違える恐れもあるため。意味は role で伝える

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 本文の外の部品。クリックでカーソルや選択を動かさない */
function island(tag: string, className: string): HTMLElement {
  const node = el(tag, className);
  node.contentEditable = "false";
  node.addEventListener("mousedown", (e) => e.preventDefault());
  return node;
}

function button(label: string, test: string, onClick: () => void, icon?: string): HTMLElement {
  const b = el("button", icon ? "gph-edit-icon" : "gph-edit-choice", icon ?? label) as HTMLButtonElement;
  b.type = "button";
  if (icon) {
    b.setAttribute("aria-label", label);
    b.dataset.tooltip = label;
  }
  b.dataset.test = test;
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return b;
}

function renderBlocks(blocks: PreviewBlock[]): HTMLElement {
  const box = el("div", "gph-edit-added");
  for (const b of blocks) {
    const line = el("div", "gph-edit-added-line");
    line.dataset.kind = b.type === "heading" ? `heading-${b.level ?? 2}` : b.type;
    if (b.type === "checkListItem") line.appendChild(el("span", "", b.checked ? "☑ " : "☐ "));
    const body = el("span", "gph-edit-add");
    body.setAttribute("role", "insertion");
    for (const r of b.runs) {
      let node: Node = document.createTextNode(r.text);
      for (const [on, tag] of [[r.code, "code"], [r.bold, "strong"]] as const) {
        if (!on) continue;
        const outer = document.createElement(tag);
        outer.appendChild(node);
        node = outer;
      }
      body.appendChild(node);
    }
    line.appendChild(body);
    box.appendChild(line);
  }
  return box;
}

function renderControls(row: ReviewRow, handlers: ReviewHandlers): HTMLElement {
  const box = island("span", "gph-edit-controls");
  box.append(
    button(t("editReview.accept"), "edit-review-accept", () => handlers.accept(row.id), "✓"),
    button(t("editReview.decline"), "edit-review-decline", () => handlers.decline(row.id), "×"),
  );
  return box;
}

function renderConflict(row: ReviewRow, forcible: boolean, handlers: ReviewHandlers): HTMLElement {
  const box = island("div", "gph-edit-conflict");
  box.dataset.editChange = row.id;
  box.appendChild(el("p", "gph-edit-conflict-title", t(forcible ? "editReview.conflict" : "editReview.conflictLocked")));
  const ai = el("div", "gph-edit-conflict-ai");
  ai.appendChild(el("span", "gph-edit-conflict-label", t("editReview.aiVersion")));
  ai.appendChild(row.op === "delete" ? el("span", "", t("editReview.aiDeletes")) : renderBlocks(row.added));
  box.appendChild(ai);
  box.appendChild(renderChoices(row, forcible, handlers));
  return box;
}

function renderChoices(row: ReviewRow, forcible: boolean, handlers: ReviewHandlers): HTMLElement {
  const actions = el("div", "gph-edit-conflict-actions");
  actions.appendChild(button(t("editReview.keepMine"), "edit-review-keep", () => handlers.decline(row.id)));
  if (forcible) actions.appendChild(button(t("editReview.useAi"), "edit-review-use-ai", () => handlers.accept(row.id)));
  return actions;
}

/** 表・画像など、文に重ねられないブロックの下に出す箱。何が変わるかを省かずに並べる */
function renderNote(row: ReviewRow, note: NonNullable<ReviewRow["note"]>, handlers: ReviewHandlers): HTMLElement {
  const box = island("div", "gph-edit-note");
  box.dataset.editChange = row.id;
  if (note.conflict) box.appendChild(el("p", "gph-edit-conflict-title", t("editReview.conflict")));
  box.appendChild(el("p", "gph-edit-note-title", note.title));
  const list = el("div", "gph-edit-note-lines");
  for (const l of note.lines) {
    const line = el("p", "gph-edit-note-line");
    if (l.label) line.appendChild(el("span", "gph-edit-conflict-label", `${l.label}: `));
    for (const p of l.parts) {
      const span = el("span", p.kind === "same" ? "" : `gph-edit-${p.kind}`, p.text);
      if (p.kind !== "same") span.setAttribute("role", p.kind === "del" ? "deletion" : "insertion");
      line.appendChild(span);
    }
    list.appendChild(line);
  }
  if (note.lines.length > 0) box.appendChild(list);
  box.appendChild(note.conflict ? renderChoices(row, true, handlers) : renderControls(row, handlers));
  return box;
}

// ── 位置 ────────────────────────────────────────────

/** ブロックの文字 1 つずつの位置（改行は 1 文字と数える） */
function readText(content: any, start: number): { text: string; at: number[] } | null {
  if (!content?.isTextblock) return null;
  let text = "";
  const at: number[] = [];
  content.forEach((node: any, offset: number) => {
    if (node.isText) {
      for (let i = 0; i < node.text.length; i++) at.push(start + offset + i);
      text += node.text;
    } else if (node.type.name === "hardBreak") {
      at.push(start + offset);
      text += "\n";
    } else {
      // 数式やメンション: 文字に数えない（書き換えの対象にならないブロック）
      text += "\uFFFC";
      at.push(start + offset);
    }
  });
  at.push(start + content.content.size);
  return { text, at };
}

function decorateRow(row: ReviewRow, node: any, pos: number, view: ReviewView, order: number): Decoration[] {
  const out: Decoration[] = [];
  const active = row.id === view.activeId;
  const content = node.firstChild;
  const contentPos = pos + 1;
  const innerEnd = pos + node.nodeSize - 1;
  // 足したブロックは、同じ所に 2 つ足す案では後の案ほど上に来る（反映したときの並びと同じ）
  // （inOrder の行は、並びの順のまま上から出す）
  const before = row.place === "before";
  const side = before ? order - 1000 : row.inOrder ? 1 + order : 1000 - order;
  const outside = before ? pos : innerEnd;
  // 同じ鍵の印は DOM が使い回される。選択中か・言語が変わったら描き直す
  const key = (what: string) => `gph-edit-${what}-${row.id}-${active ? 1 : 0}-${getLocale()}`;
  const widget = (at: number, render: () => HTMLElement, what: string, s: number) =>
    out.push(Decoration.widget(at, render, { key: key(what), side: s, ignoreSelection: true, stopEvent: () => true }));
  const rowClass = active ? "gph-edit-row gph-edit-row--active" : "gph-edit-row";

  if (row.note) {
    const note = row.note;
    widget(outside, () => {
      const box = renderNote(row, note, view.handlers);
      if (active) box.classList.add("gph-edit-row--active");
      return box;
    }, `note-${JSON.stringify(note)}`, side);
    return out;
  }
  if (row.mode === "conflict") {
    if (row.op !== "insert") out.push(Decoration.node(contentPos, contentPos + content.nodeSize, { class: "gph-edit-row--conflict" }));
    widget(outside, () => {
      const box = renderConflict(row, view.forcible.has(row.id), view.handlers);
      if (active) box.classList.add("gph-edit-row--active");
      return box;
    }, `conflict-${view.forcible.has(row.id) ? 1 : 0}`, side);
    return out;
  }

  const addedBox = (withControls: boolean) => () => {
    const box = island("div", withControls ? `gph-edit-insert ${rowClass}` : "gph-edit-extra");
    if (withControls) box.dataset.editChange = row.id;
    box.appendChild(renderBlocks(row.added));
    if (withControls) box.appendChild(renderControls(row, view.handlers));
    return box;
  };
  if (row.op === "insert") {
    widget(outside, addedBox(true), "insert", side);
    return out;
  }

  const read = readText(content, contentPos + 1);
  // 渡されたあとに本文が動いた。次の作り直しを待つ
  if (!read || read.text !== row.currentText) return out;
  out.push(
    Decoration.node(contentPos, contentPos + content.nodeSize, { class: rowClass, "data-edit-change": row.id }),
  );
  let offset = 0;
  row.parts.forEach((part, i) => {
    const from = read.at[offset];
    if (part.kind === "add") {
      widget(from, () => {
        const ins = island("span", "gph-edit-add");
        ins.setAttribute("role", "insertion");
        ins.textContent = part.text;
        return ins;
      }, `add-${i}-${part.text}`, -1);
      return;
    }
    const to = read.at[offset + part.text.length];
    if (part.kind === "del" && to > from) out.push(Decoration.inline(from, to, { class: "gph-edit-del", role: "deletion" }));
    offset += part.text.length;
  });
  widget(read.at[read.at.length - 1], () => renderControls(row, view.handlers), "controls", 1);
  if (row.added.length > 0) widget(innerEnd, addedBox(false), "rest", side);
  return out;
}

function build(doc: EditorState["doc"], view: ReviewView): DecorationSet {
  const byBlock = new Map<string, { row: ReviewRow; order: number }[]>();
  view.rows.forEach((row, order) => byBlock.set(row.blockId, [...(byBlock.get(row.blockId) ?? []), { row, order }]));
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "blockContainer") return !node.isTextblock;
    for (const { row, order } of byBlock.get(node.attrs.id) ?? []) found.push(...decorateRow(row, node, pos, view, order));
    return true;
  });
  return DecorationSet.create(doc, found);
}

export function createEditReviewPlugin(): Plugin<State> {
  return new Plugin<State>({
    key: editReviewKey,
    state: {
      init: () => EMPTY,
      apply(tr, prev) {
        const meta = tr.getMeta(editReviewKey) as { view: ReviewView | null } | undefined;
        if (meta) return meta.view ? { view: meta.view, decorations: build(tr.doc, meta.view) } : EMPTY;
        if (!tr.docChanged || !prev.view) return prev;
        return { ...prev, decorations: prev.decorations.map(tr.mapping, tr.doc) };
      },
    },
    props: { decorations: (state) => editReviewKey.getState(state)?.decorations },
  });
}

/** 重ねる中身を渡す（null で消す） */
export function setEditReview(view: EditorView, next: ReviewView | null): void {
  if (view.isDestroyed) return;
  if (!next && !editReviewKey.getState(view.state)?.view) return;
  view.dispatch(view.state.tr.setMeta(editReviewKey, { view: next }).setMeta("addToHistory", false));
}

/** BlockNote の editor 生成時に `extensions` へ渡す拡張 */
export const editReviewExtension = createExtension({
  key: "edit-review",
  tiptapExtensions: [
    TiptapExtension.create({
      name: "editReview",
      addProseMirrorPlugins() {
        return [createEditReviewPlugin()];
      },
    }),
  ],
});
