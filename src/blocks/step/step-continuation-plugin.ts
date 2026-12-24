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
import {
  getContinueInNewNoteFn,
  subscribeContinueInNewNoteFn,
  type StepContinuation,
} from "./step-handoff";

type State = { byStep: Map<string, StepContinuation[]>; decorations: DecorationSet };
type Meta = { stepId: string; rows: StepContinuation[] } | { refresh: true };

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
function renderNewNote(stepId: string): HTMLElement {
  const box = document.createElement("div");
  box.className = "gph-step-new-note";
  box.contentEditable = "false";
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.test = "step-continue-new-note";
  button.textContent = `+ ${t("step.continueInNewNoteBelow")}`;
  button.addEventListener("click", () => getContinueInNewNoteFn()?.(stepId));
  box.appendChild(button);
  return box;
}

function build(doc: EditorState["doc"], byStep: Map<string, StepContinuation[]>): DecorationSet {
  const found: Decoration[] = [];
  // いちばん外側の、最後のステップ（下に移すステップが無い所）
  if (getContinueInNewNoteFn()) {
    let last: { id: string; end: number } | null = null;
    doc.firstChild?.forEach((node, offset) => {
      if (node.type.name === "blockContainer" && node.firstChild?.type.name === "step") {
        last = { id: node.attrs.id, end: 1 + offset + node.nodeSize - 1 };
      }
    });
    const target = last as { id: string; end: number } | null;
    if (target) {
      found.push(
        Decoration.widget(target.end, () => renderNewNote(target.id), {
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
      init: (_config, state) => ({ byStep: new Map(), decorations: build(state.doc, new Map()) }),
      apply(tr, prev) {
        const meta = tr.getMeta(stepContinuationKey) as Meta | undefined;
        if (!meta && !tr.docChanged) return prev;
        const byStep = meta ? new Map(prev.byStep) : prev.byStep;
        if (meta && "stepId" in meta) {
          if (meta.rows.length > 0) byStep.set(meta.stepId, meta.rows);
          else byStep.delete(meta.stepId);
        }
        return { byStep, decorations: build(tr.doc, byStep) };
      },
    },
    props: {
      decorations: (state) => stepContinuationKey.getState(state)?.decorations,
    },
    // 受け口が後から登録されたら、描き直す
    view: (view) => {
      const off = subscribeContinueInNewNoteFn(() => {
        setTimeout(() => {
          if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(stepContinuationKey, { refresh: true } satisfies Meta));
        }, 0);
      });
      return { destroy: off };
    },
  });
}

/** このステップの続きのノートを知らせる（同じ中身なら何もしない） */
export function setStepContinuations(view: EditorView, stepId: string, rows: StepContinuation[]): void {
  setTimeout(() => {
    if (view.isDestroyed) return;
    const current = stepContinuationKey.getState(view.state)?.byStep.get(stepId) ?? [];
    if (signature(current) === signature(rows)) return;
    view.dispatch(view.state.tr.setMeta(stepContinuationKey, { stepId, rows } satisfies Meta));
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
