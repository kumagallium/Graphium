// 外の AI の改訂案を、本文に重ねて見せる（右は「AI の改訂案」のパネル）。
// ✓ と × で 1 件ずつ決め、全部決めると案が消える（バーを閉じる前に ⌘Z で戻すと、案も戻る）。取り込みは見本用の簡単な差し替え。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useCallback, useEffect, useState } from "react";
import { SandboxEditor } from "../../base/editor";
import { LocaleProvider } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { AiAssistantProvider } from "../ai-assistant";
import { EditReview } from "../ai-assistant/edit-proposal/review/EditReview";
import { startRevisionReview, stopEditReview } from "../ai-assistant/edit-proposal/review/review-store";
import { applyProposalChanges } from "../sharing/proposal-apply";
import { NoteRevisionOffersPanel } from "./NoteRevisionOffersPanel";
import type { AdoptRevisionOfferRequest } from "./offer-docs";
import type { NoteRevisionOffer } from "./offer-file";
import "../../app.css";
import { BlockAlignmentProvider } from "../block-alignment/store";
import { LinkStoreProvider } from "../block-link/store";
import { LabelStoreProvider, ProvLabelsEnabledProvider } from "../context-label/store";
import { MediaInlineLabelProvider } from "../inline-label/media-store";
import { TableMetaStoreProvider } from "../table-meta/store";

const text = (value: string) => ({ type: "text", text: value, styles: {} });
/** 保存したノートと同じく、既定の設定も書いておく（無いと「このノートも変えた」に見える） */
const PLAIN = { backgroundColor: "default", textColor: "default", textAlignment: "left" };
const line = (id: string, value: string, type = "paragraph", props = {}) => ({
  id, type, props: { ...PLAIN, ...(type === "heading" ? { isToggleable: false } : {}), ...props }, content: [text(value)], children: [],
});
const grid = (id: string, rows: string[][]) => ({
  id, type: "table", props: { textColor: "default" }, children: [],
  content: { type: "tableContent", headerRows: 1, columnWidths: rows[0].map(() => undefined), rows: rows.map((cells) => ({ cells: cells.map((c) => [text(c)]) })) },
});

const BASE = [
  line("how", "What I did", "heading", { level: 2 }),
  line("ferment", "First proof: 30 °C for 50 min. The dough doubled in size.", "bulletListItem"),
  line("memo", "Check the temperature later"),
  grid("bake", [["Loaf", "Oven", "Time"], ["A", "200 °C", "25 min"], ["B", "220 °C", "20 min"]]),
  line("next", "Try a longer second proof."),
];
/** 案が出たあとに、最後の段落を自分でも直している */
const MINE = [...BASE.slice(0, 4), line("next", "Try a longer second proof at 32 °C.")];
const TITLE = "Whole wheat loaf";

const OFFER: NoteRevisionOffer = {
  version: 1,
  id: "story-revision",
  noteId: "story-note",
  client: "Claude",
  model: "claude-opus-5-6",
  reason: "Matched the proofing conditions to your log and filled in the bake time.",
  offeredAt: "2026-12-27T09:00:00Z",
  base: { title: TITLE, blocks: BASE },
  proposed: {
    title: "30% whole wheat loaf (2nd try)",
    blocks: [
      BASE[0],
      line("ferment", "First proof: 28 °C for 60 min. The dough doubled in size.", "bulletListItem"),
      line("temp", "Dough temperature after kneading: 26 °C.", "bulletListItem"),
      grid("bake", [["Loaf", "Oven", "Time"], ["A", "200 °C", "28 min"], ["B", "220 °C", "20 min"]]),
      line("next", "Try a shorter second proof."),
    ],
  },
  summary: { replaced: 3, inserted: 1, deleted: 1, titleChanged: true },
};

/** 番号のある文を取り込むと、参考文献の行も一緒に入る案 */
const CITED: NoteRevisionOffer = {
  ...OFFER,
  id: "story-revision-cited",
  reason: "Added the sources for the proofing conditions.",
  proposed: {
    title: TITLE,
    blocks: [
      BASE[0],
      line("ferment", "First proof: 28 °C for 60 min[1]. The dough doubled in size.", "bulletListItem"),
      BASE[2],
      BASE[3],
      line("next", "Try a shorter second proof[2]."),
      line("refs", "References", "heading", { level: 2 }),
      line("r1", "[1] Proofing log, November"),
      line("r2", "[2] Paper notebook, page 12"),
    ],
  },
  summary: { replaced: 2, inserted: 3, deleted: 0, titleChanged: false },
};

function Demo({ offer = OFFER, start = MINE }: { offer?: NoteRevisionOffer; start?: unknown[] }) {
  // 決めた記録は案の ID ごとに残る。開き直したら最初から試せるように、ID を毎回変える
  const [offers, setOffers] = useState<NoteRevisionOffer[]>(() => [{ ...offer, id: `${offer.id}-${Date.now().toString(36)}` }]);
  const [held, setHeld] = useState<NoteRevisionOffer[]>([]);
  const [title, setTitle] = useState(TITLE);
  const [editor, setEditor] = useState<any>(null);
  const [pane, setPane] = useState<HTMLElement | null>(null);
  useEffect(() => stopEditReview, []);
  const resolveMine = async () =>
    ({ version: 5, title, pages: [{ id: "p", title, blocks: structuredClone(editor.document), labels: {}, provLinks: [], knowledgeLinks: [] }] }) as unknown as GraphiumDocument;
  const adopt = async ({ mine, theirs, diff, selected }: AdoptRevisionOfferRequest) => {
    const result = applyProposalChanges({ mine, theirs, diff, selected });
    editor.replaceBlocks(editor.document, result.doc.pages[0].blocks);
    setTitle(result.doc.title);
    return result;
  };
  const remove = (id: string) => setOffers((list) => list.filter((o) => o.id !== id));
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
      <div className="flex h-screen gap-4 bg-background p-4">
        <div ref={setPane} className="relative min-w-0 flex-1 overflow-auto rounded-lg border border-border">
          <EditReview
            editor={editor}
            docKey="story-note"
            paneEl={pane}
            revision={{
              offers: [...offers, ...held],
              title,
              resolveMine,
              keepVersion: async () => true,
              onAdopt: adopt,
              onSettle: (offer) => {
                setHeld([offer]);
                remove(offer.id);
              },
              onReopen: (offer) => setOffers([offer]),
              onClose: () => setHeld([]),
            }}
          />
          <h1 className="px-14 pt-4 text-2xl font-bold">{title}</h1>
          <div className="py-4">
            <SandboxEditor initialContent={start as any} onEditorReady={ready} />
          </div>
        </div>
        <div className="flex w-[320px] shrink-0 flex-col rounded-lg border border-border">
          {editor && (
            <NoteRevisionOffersPanel
              offers={offers}
              resolveMine={resolveMine}
              onAdopt={async (request) => {
                const outcome = await adopt(request);
                remove(request.offer.id);
                return outcome;
              }}
              onDismiss={remove}
              onReviewInBody={startRevisionReview}
            />
          )}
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

const meta: Meta<typeof Demo> = { title: "Features/NoteRevisionOffer/InBody", component: Demo, parameters: { layout: "fullscreen" } };
export default meta;
export const InBody: StoryObj<typeof Demo> = {};
export const WithReferences: StoryObj<typeof Demo> = { args: { offer: CITED, start: BASE } };
