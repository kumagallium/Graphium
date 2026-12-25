// ステップの下に「続きは『…』へ」の行を出す（提案・試作）。
//
// 行は本文のブロックではない。ほかのノートがこのステップから物を受け取っている、という
// 線から描く表示（ProseMirror の widget 装飾）。文書は変えない（保存も版も発生しない）。
// 押したときにノートを開く配線は、形が決まってから入れる（data-open-note-id を拾う）。

import { createExtension } from "@blocknote/core";
import { Extension as TiptapExtension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { t } from "../../i18n";
import type { StepContinuation, StepNoteAction } from "./step-handoff";

type State = {
  byStep: Map<string, StepContinuation[]>;
  /** 「続きを新しいノートで書く」の受け口（このエディタのノートのもの）。無ければ入口を出さない */
  action: StepNoteAction | null;
  decorations: DecorationSet;
};
type Meta = { changed: [stepId: string, rows: StepContinuation[]][] } | { action: StepNoteAction | null };

export const stepContinuationKey = new PluginKey<State>("stepContinuation");

const signature = (rows: readonly StepContinuation[]) => rows.map((r) => `${r.noteId}\t${r.title}`).join("\n");

function renderRows(rows: readonly StepContinuation[]): HTMLElement {
  const box = document.createElement("div");
  box.className = "gph-step-continues";
  box.contentEditable = "false";
  for (const row of rows) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.openNoteId = row.noteId;
    button.dataset.test = "step-continues";
    button.textContent = `${t("step.continuesTo", { title: row.title })} →`;
    box.appendChild(button);
  }
  return box;
}

/** 最後のステップの下の「続きを新しいノートで書く」 */
function renderNewNote(stepId: string, action: StepNoteAction): HTMLElement {
  const box = document.createElement("div");
  box.className = "gph-step-new-note";
  box.contentEditable = "false";
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.test = "step-continue-new-note";
  button.textContent = `+ ${t("step.continueInNewNoteBelow")}`;
  button.addEventListener("click", () => action(stepId));
  box.appendChild(button);
  return box;
}

function build(
  doc: EditorState["doc"],
  byStep: Map<string, StepContinuation[]>,
  action: StepNoteAction | null,
): DecorationSet {
  const found: Decoration[] = [];
  // いちばん外側の、最後のステップ（下に移すステップが無い所）
  if (action) {
    let last: { id: string; end: number } | null = null;
    doc.firstChild?.forEach((node, offset) => {
      if (node.type.name === "blockContainer" && node.firstChild?.type.name === "step") {
        last = { id: node.attrs.id, end: 1 + offset + node.nodeSize - 1 };
      }
    });
    const target = last as { id: string; end: number } | null;
    if (target) {
      found.push(
        Decoration.widget(target.end, () => renderNewNote(target.id, action), {
          key: `gph-new-note-${target.id}`,
          side: 2,
          ignoreSelection: true,
          stopEvent: () => true,
        }),
      );
    }
  }
  if (byStep.size === 0) return DecorationSet.create(doc, found);
  doc.descendants((node, pos) => {
    if (node.type.name !== "blockContainer") return !node.isTextblock;
    const rows = node.firstChild?.type.name === "step" ? byStep.get(node.attrs.id) : undefined;
    if (rows && rows.length > 0) {
      // ステップの入れ物の「内側の末尾」（中身のあと）に置く
      found.push(
        Decoration.widget(pos + node.nodeSize - 1, () => renderRows(rows), {
          key: `gph-continues-${node.attrs.id}-${signature(rows)}`,
          side: 1,
          ignoreSelection: true,
          stopEvent: () => true,
        }),
      );
    }
    return true;
  });
  return DecorationSet.create(doc, found);
}

export function createStepContinuationPlugin(): Plugin<State> {
  return new Plugin<State>({
    key: stepContinuationKey,
    state: {
      init: () => ({ byStep: new Map(), action: null, decorations: DecorationSet.empty }),
      apply(tr, prev) {
        const meta = tr.getMeta(stepContinuationKey) as Meta | undefined;
        if (!meta && !tr.docChanged) return prev;
        const changed = meta && "changed" in meta ? meta.changed : [];
        const byStep = changed.length > 0 ? new Map(prev.byStep) : prev.byStep;
        const action = meta && "action" in meta ? meta.action : prev.action;
        for (const [stepId, rows] of changed) {
          if (rows.length > 0) byStep.set(stepId, rows);
          else byStep.delete(stepId);
        }
        return { byStep, action, decorations: build(tr.doc, byStep, action) };
      },
    },
    props: {
      decorations: (state) => stepContinuationKey.getState(state)?.decorations,
    },
  });
}

const queued = new WeakMap<EditorView, Map<string, StepContinuation[]>>();

/**
 * このステップの続きのノートを知らせる（同じ中身なら何もしない）。同じ描画で来た分は 1 回にまとめて流す。
 * ステップごとに流すと、続きの多いノートを開くときに、装飾の作り直しがステップの数だけ起きる
 */
export function setStepContinuations(view: EditorView, stepId: string, rows: StepContinuation[]): void {
  const waiting = queued.get(view);
  if (waiting) {
    waiting.set(stepId, rows);
    return;
  }
  const batch = new Map([[stepId, rows]]);
  queued.set(view, batch);
  setTimeout(() => {
    queued.delete(view);
    if (view.isDestroyed) return;
    const current = stepContinuationKey.getState(view.state)?.byStep;
    const changed = [...batch].filter(([id, next]) => signature(current?.get(id) ?? []) !== signature(next));
    if (changed.length > 0) view.dispatch(view.state.tr.setMeta(stepContinuationKey, { changed } satisfies Meta));
  }, 0);
}

/** 「続きを新しいノートで書く」の受け口を知らせる（同じなら何もしない） */
export function setStepContinueAction(view: EditorView, action: StepNoteAction | null): void {
  setTimeout(() => {
    if (view.isDestroyed) return;
    if ((stepContinuationKey.getState(view.state)?.action ?? null) === action) return;
    view.dispatch(view.state.tr.setMeta(stepContinuationKey, { action } satisfies Meta));
  }, 0);
}

export const stepContinuationExtension = createExtension({
  key: "step-continuation",
  tiptapExtensions: [
    TiptapExtension.create({
      name: "stepContinuation",
      addProseMirrorPlugins() {
        return [createStepContinuationPlugin()];
      },
    }),
  ],
});
