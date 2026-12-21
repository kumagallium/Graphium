// 計画ノートの工程グラフの「工程の箱のメモ」を、工程グラフの編集に結びつけるフック。
//
// 箱 = 計画ノートの表の 1 行 = 工程ノート。メモは工程ノート（sourceNote.fileId）に付いたもの。
// 件数の印を StepFlowView（forNoteRef）に渡し、押すと MemoPopover で読める・書ける。
// - 工程ノートの無い箱（未作成の行）には印を出さない
// - 書く欄は onCreateMemoOnNote があるときだけ。保存先は工程ノート（fileId と題）
// - 同じ箱の小窓が開いている間に印を押すと閉じる

import type { MemoCreateResult } from "../mobile-capture/memo-create-result";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useT } from "../../i18n";
import type { Rect } from "../../ui/floating-position";
import { MemoPopover } from "../asset-browser/MemoPopover";
import type { CaptureIndex } from "../mobile-capture";
import type { FlowGraphData } from "./activity-graph-adapter";
import { buildPlanStepMemoIndex, type StepMemos } from "./step-memo";

export type UsePlanStepMemosInput = {
  graph: FlowGraphData;
  captureIndex: CaptureIndex | null | undefined;
  /** 別のノート（工程ノート）にメモを書く（保存に失敗したら reject する）。無ければ読むだけ */
  onCreateMemoOnNote?: (text: string, note: { fileId: string; title?: string }) => MemoCreateResult;
  /** 一覧の項目を押したとき（メモのピークを開く） */
  onOpenMemo?: (memoId: string) => void;
};

export function usePlanStepMemos({
  graph,
  captureIndex,
  onCreateMemoOnNote,
  onOpenMemo,
}: UsePlanStepMemosInput): { stepMemos: StepMemos | undefined; popover: ReactNode } {
  const t = useT();
  const index = useMemo(
    () => (captureIndex ? buildPlanStepMemoIndex(captureIndex, graph.steps) : null),
    [captureIndex, graph.steps],
  );
  const [open, setOpen] = useState<{ stepId: string; anchor: Rect } | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const canWrite = Boolean(onCreateMemoOnNote);

  const stepMemos = useMemo<StepMemos | undefined>(() => {
    if (!index) return undefined;
    return {
      forNoteRef: true,
      count: (stepId) => index.get(stepId)?.length ?? 0,
      canWrite,
      onOpen: (stepId, anchor) =>
        setOpen((prev) => (prev && prev.stepId === stepId ? null : { stepId, anchor })),
    };
  }, [index, canWrite]);

  let popover: ReactNode = null;
  if (open) {
    const step = graph.steps.find((s) => s.id === open.stepId);
    const noteId = step?.noteRef?.noteId;
    if (step && noteId) {
      const name = step.name ?? "";
      popover = (
        <MemoPopover
          // 箱が変わったら入力を持ち越さない
          key={open.stepId}
          anchor={open.anchor}
          title={name || t("memoEdge.unnamedStep")}
          memos={index?.get(open.stepId) ?? []}
          onCreate={
            onCreateMemoOnNote ? (text) => onCreateMemoOnNote(text, { fileId: noteId, title: name || undefined }) : undefined
          }
          onOpenMemo={onOpenMemo}
          emptyText={onCreateMemoOnNote ? t("memoEdge.emptyWritable") : t("memoStep.empty")}
          onClose={close}
        />
      );
    }
  }

  return { stepMemos, popover };
}
