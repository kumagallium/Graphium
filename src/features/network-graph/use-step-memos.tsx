// ステップ（手順のカード）のメモを、作業手順グラフの編集に結びつけるフック。
//
// StepFlowView に渡す口（stepMemos）と、カードの印を押して開くメモの小窓（MemoPopover）を返す。
// 線のメモ（use-edge-memos.tsx）と同じ流儀。captureIndex かノートの id が無い文脈では
// stepMemos を返さず、StepFlowView は従来のまま動く。
//
// - 件数は captureIndex を 1 回走査して Map にする（buildStepMemoIndex）
// - 小窓の見出しはステップの題（空なら「名前のない手順」）。書く欄は onCreateMemo があるときだけ
//   （読むだけのアーカイブ・ゴミ箱のノートでは出さない）
// - 保存の形はブロックのメニューの「メモ」と同じ（呼び出し側が sourceNote に blockId を付ける）。
//   0 件のステップには印を出さない。書き始める入口はブロックのメニューの「メモ」
// - 同じステップの小窓が開いている間に印を押すと閉じる

import type { MemoCreateResult } from "../mobile-capture/memo-create-result";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useT } from "../../i18n";
import type { Rect } from "../../ui/floating-position";
import { MemoPopover } from "../asset-browser/MemoPopover";
import type { CaptureIndex } from "../mobile-capture";
import { toMemoExcerpt } from "../mobile-capture/memo-target";
import type { FlowGraphData } from "./activity-graph-adapter";
import { buildStepMemoIndex, type StepMemos } from "./step-memo";

export type UseStepMemosInput = {
  graph: FlowGraphData;
  /** ステップを含むノートの fileId（メモの sourceNote.fileId と照合する） */
  noteFileId: string | null | undefined;
  captureIndex: CaptureIndex | null | undefined;
  /** メモを書く（保存に失敗したら reject する。書く欄が文を残す）。無ければ読むだけ */
  onCreateMemo?: (text: string, block: { blockId: string; blockText: string }) => MemoCreateResult;
  /** 一覧の項目を押したとき（メモのピークを開く） */
  onOpenMemo?: (memoId: string) => void;
};

export function useStepMemos({
  graph,
  noteFileId,
  captureIndex,
  onCreateMemo,
  onOpenMemo,
}: UseStepMemosInput): { stepMemos: StepMemos | undefined; popover: ReactNode } {
  const t = useT();
  const enabled = Boolean(noteFileId) && Boolean(captureIndex);
  const index = useMemo(
    () => (enabled ? buildStepMemoIndex(captureIndex, noteFileId) : null),
    [enabled, captureIndex, noteFileId],
  );
  const [open, setOpen] = useState<{ blockId: string; anchor: Rect } | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const canWrite = Boolean(onCreateMemo);

  const stepMemos = useMemo<StepMemos | undefined>(() => {
    if (!index) return undefined;
    return {
      count: (blockId) => index.get(blockId)?.length ?? 0,
      canWrite,
      onOpen: (blockId, anchor) =>
        setOpen((prev) => (prev && prev.blockId === blockId ? null : { blockId, anchor })),
    };
  }, [index, canWrite]);

  let popover: ReactNode = null;
  if (open) {
    const name = graph.steps.find((s) => s.id === open.blockId)?.name ?? "";
    const blockId = open.blockId;
    popover = (
      <MemoPopover
        // ステップが変わったら入力を持ち越さない
        key={blockId}
        anchor={open.anchor}
        title={name || t("memoEdge.unnamedStep")}
        memos={index?.get(blockId) ?? []}
        onCreate={
          onCreateMemo ? (text) => onCreateMemo(text, { blockId, blockText: toMemoExcerpt(name) }) : undefined
        }
        onOpenMemo={onOpenMemo}
        emptyText={onCreateMemo ? t("memoEdge.emptyWritable") : t("memoStep.empty")}
        onClose={close}
      />
    );
  }

  return { stepMemos, popover };
}
