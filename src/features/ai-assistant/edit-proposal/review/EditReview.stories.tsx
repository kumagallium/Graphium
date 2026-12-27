// AI の直しの案を、本物のエディタの本文に重ねて見せるストーリー。
// - 書き換え・追加・削除・見出しへの変更と、案のあとに自分でも直した段落（2 つを並べて選ぶ）
// - ✓ × とバーは本物の処理につながっている（反映・元に戻すまで試せる）

import { useCallback, useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider } from "@/i18n";
import { SandboxEditor } from "../../../../base/editor";
import "../../../../app.css";
import { LabelStoreProvider, ProvLabelsEnabledProvider } from "../../../context-label/store";
import { LinkStoreProvider } from "../../../block-link/store";
import { TableMetaStoreProvider } from "../../../table-meta/store";
import { MediaInlineLabelProvider } from "../../../inline-label/media-store";
import { BlockAlignmentProvider } from "../../../block-alignment/store";
import { AiAssistantProvider } from "../../store";
import type { ChatEditProposal } from "../../../../lib/document-types";
import { __resetEditProposalControllerForTest, registerEditFileHost, registerLiveEditor } from "../controller";
import { diffBlocksToOps } from "../edit-ops";
import { EditProposalList } from "../EditProposalList";
import { EditReview } from "./EditReview";
import { startEditReview, stopEditReview } from "./review-store";

const NOTE_ID = "story-edit-review";
const text = (value: string) => ({ type: "text", text: value, styles: {} });
const line = (id: string, value: string, type = "paragraph", props = {}) => ({ id, type, props, content: [text(value)] });

const BLOCKS = [
  line("goal", "目的", "heading", { level: 2 }),
  line("why", "全粒粉を 30% 混ぜた食パンの、発酵の条件を決める。"),
  line("how", "やったこと", "heading", { level: 2 }),
  line("ferment", "一次発酵は 30 ℃ で 50 分。生地は 2 倍にふくらんだ。", "bulletListItem"),
  line("knead", "こねは低速 3 分、中速 8 分。", "bulletListItem"),
  line("memo", "あとで温度を確認する"),
  line("bake", "200 ℃ で 25 分焼いた。自分でも時間を直した。"),
  line("next", "次にやること"),
];

const PROPOSAL: ChatEditProposal = {
  id: "story-review",
  target: { kind: "note", id: NOTE_ID, title: "全粒粉 30% の食パン（2 回目）" },
  reason: "温度と時間を表の値にそろえ、こね上げ温度の記録が抜けていたので足します。",
  changes: [
    { id: "sr1", op: "replace", blockId: "ferment", before: "- 一次発酵は 30 ℃ で 50 分。生地は 2 倍にふくらんだ。", after: "- 一次発酵は 28 ℃ で 60 分。生地は 2 倍にふくらんだ。" },
    { id: "sr2", op: "insert", blockId: "knead", before: "- こねは低速 3 分、中速 8 分。", after: "- こね上げ温度は 26 ℃。" },
    { id: "sr3", op: "delete", blockId: "memo", before: "あとで温度を確認する" },
    { id: "sr4", op: "replace", blockId: "bake", before: "200 ℃ で 25 分焼いた。", after: "200 ℃ で 28 分焼いた。" },
    { id: "sr5", op: "replace", blockId: "next", before: "次にやること", after: "## 次にやること" },
  ],
};

const EN_BLOCKS = [
  line("goal", "Find the proofing conditions for a loaf with 30% whole wheat flour."),
  line("how", "What I did", "heading", { level: 2 }),
  line("ferment", "First proof: 30 °C for 50 min. The dough doubled in size.", "bulletListItem"),
  line("knead", "Kneaded for 3 min on low, then 8 min on medium.", "bulletListItem"),
  line("memo", "Check the temperature later"),
  line("bake", "Baked at 200 °C for 25 min. The crust was pale on one side."),
];

const EN_PROPOSAL: ChatEditProposal = {
  id: "story-review-en",
  target: { kind: "note", id: NOTE_ID, title: "30% whole wheat loaf (2nd try)" },
  reason: "Matches the temperature and time to the table.",
  changes: [
    { id: "se1", op: "replace", blockId: "ferment", before: "- First proof: 30 °C for 50 min. The dough doubled in size.", after: "- First proof: 28 °C for 60 min. The dough doubled in size." },
    { id: "se2", op: "insert", blockId: "knead", before: "- Kneaded for 3 min on low, then 8 min on medium.", after: "- Dough temperature after kneading: 26 °C." },
    { id: "se3", op: "delete", blockId: "memo", before: "Check the temperature later" },
    { id: "se4", op: "replace", blockId: "bake", before: "Baked at 200 °C for 25 min.", after: "Baked at 200 °C for 28 min." },
  ],
};

/** 反映・やめるの状態は変更の ID ごとに残る。開き直したら最初から試せるように、ID を毎回変える */
const freshProposal = (base: ChatEditProposal): ChatEditProposal => {
  const stamp = Date.now().toString(36);
  return { ...base, id: `${base.id}-${stamp}`, changes: base.changes.map((c) => ({ ...c, id: `${c.id}-${stamp}` })) };
};

function Demo({ blocks = BLOCKS, proposal = PROPOSAL, manual = false }: { blocks?: typeof BLOCKS; proposal?: ChatEditProposal; manual?: boolean }) {
  const [proposals] = useState(() => [freshProposal(proposal)]);
  const [editor, setEditor] = useState<any>(null);
  const [pane, setPane] = useState<HTMLElement | null>(null);
  useEffect(() => {
    __resetEditProposalControllerForTest();
    stopEditReview();
    registerEditFileHost({ checkTarget: () => null, readFile: async () => null, writeFile: async () => false, openTarget: () => {} } as any);
  }, []);
  useEffect(() => {
    if (!editor) return;
    return registerLiveEditor(NOTE_ID, {
      read: () => structuredClone(editor.document),
      write: (blocks) => {
        for (const op of diffBlocksToOps(editor.document, blocks)) {
          if (op.kind === "remove") editor.removeBlocks(op.ids);
          else if (op.kind === "update") editor.updateBlock(op.id, op.block);
          else if (op.kind === "setChildren") editor.updateBlock(op.parentId, { children: op.children });
          else editor.insertBlocks(op.blocks, op.refId, op.placement);
        }
      },
    });
  }, [editor]);
  // マニュアルの図では、重ねたところから始める
  useEffect(() => {
    if (manual && editor) startEditReview(proposals[0]);
  }, [manual, editor, proposals]);
  const ready = useCallback((e: any) => setEditor(e), []);
  return (
    <LocaleProvider>
    <ProvLabelsEnabledProvider enabled={false}>
    <LabelStoreProvider>
    <LinkStoreProvider>
    <TableMetaStoreProvider>
    <MediaInlineLabelProvider>
    <BlockAlignmentProvider>
    <AiAssistantProvider>
      <div className={manual ? "flex w-[1100px] gap-4 bg-background p-4" : "flex h-screen gap-4 bg-background p-4"}>
        <div ref={setPane} className="relative min-w-0 flex-1 overflow-auto rounded-lg border border-border">
          <EditReview editor={editor} docKey={NOTE_ID} paneEl={pane} />
          <div className="py-4">
            <SandboxEditor initialContent={blocks as any} onEditorReady={ready} />
          </div>
        </div>
        <div className="w-[320px] shrink-0">
          <EditProposalList proposals={proposals} />
        </div>
      </div>
    </AiAssistantProvider>
    </BlockAlignmentProvider>
    </MediaInlineLabelProvider>
    </TableMetaStoreProvider>
    </LinkStoreProvider>
    </LabelStoreProvider>
    </ProvLabelsEnabledProvider>
    </LocaleProvider>
  );
}

const meta: Meta<typeof Demo> = { title: "Features/AiAssistant/EditReview", component: Demo, parameters: { layout: "fullscreen" } };
export default meta;
export const InBody: StoryObj<typeof Demo> = {};
/** マニュアルの図（scripts/manual-screenshots-chat.mjs が撮る） */
export const ManualEnglish: StoryObj<typeof Demo> = { args: { blocks: EN_BLOCKS, proposal: EN_PROPOSAL, manual: true } };
