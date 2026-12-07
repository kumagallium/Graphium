// 見本: 引用ブロックとメモ・編集の履歴・チャット

import type { DocumentProvenance } from "../../features/document-provenance/types";
import { docOf, entry, heading, mediaBlock, para, txt, type CorpusDoc } from "./builders";

const T1 = "2026-03-01T09:10:00.000Z";
const T2 = "2026-03-01T10:20:00.000Z";
const T3 = "2026-03-02T08:00:00.000Z";

/** メモを引用したノート（memoQuotes と quote ブロック） */
function memoQuoteNote(): CorpusDoc {
  const doc = docOf(
    "メモを引用したノート",
    [
      heading("h-mq", 2, "メモから"),
      { id: "q-live", type: "quote", props: {}, content: [txt("生地は耳たぶくらいの固さ")], children: [] },
      { id: "q-live2", type: "quote", props: {}, content: [txt("オーブンは予熱しておく")], children: [] },
      para("p-mq", txt("引用のあとの考察")),
    ],
    { kind: "note" },
    {
      memoQuotes: {
        "q-live": { captureId: "memo-1", quotedAt: T2, quotedText: "生地は耳たぶくらいの固さ" },
        "q-live2": { captureId: "memo-3", quotedAt: T2, quotedText: "オーブンは予熱しておく" },
        // 本文に引用ブロックが残っていない紐づけ（消された後）
        "q-gone": { captureId: "memo-2", quotedAt: T2, quotedText: "消した引用" },
      },
    },
  );
  return entry("memo-quote-note", doc);
}

/** 編集の履歴を持つノート（used・paperInputs・voiceInputs） */
function editHistoryNote(): CorpusDoc {
  const provenance: DocumentProvenance = {
    agents: [
      { id: "agent-human", type: "human", label: "編集者" },
      { id: "agent-ai", type: "ai", label: "assistant-model" },
    ],
    activities: [
      { id: "act-1", type: "human_edit", startedAt: T1, endedAt: T1, wasAssociatedWith: "agent-human" },
      {
        id: "act-2",
        type: "ai_derivation",
        startedAt: T2,
        endedAt: T2,
        wasAssociatedWith: "agent-ai",
        used: ["note-a", "pdf:file-pdf-1", "url:https://example.com/article", "chat:chat-1", "shared:shared-note-9"],
      },
      { id: "act-3", type: "human_edit", startedAt: T3, endedAt: T3, wasAssociatedWith: "agent-human" },
    ],
    revisions: [
      {
        id: "rev-1",
        savedAt: T1,
        contentHash: "hash-rev-1",
        wasGeneratedBy: "act-1",
        summary: {
          blocksAdded: 2,
          blocksRemoved: 0,
          blocksModified: 0,
          addedBlockIds: ["p-eh-1", "p-eh-2"],
          labelsChanged: [],
          provLinksAdded: 0,
          provLinksRemoved: 0,
          knowledgeLinksAdded: 0,
          knowledgeLinksRemoved: 0,
          paperInputs: [
            { blockId: "p-eh-1", sourceFileId: "file-img-6", model: "reader-model", edited: true },
            { blockId: "m-eh-table", sourceFileId: "file-img-6", cell: { row: 2, col: 1 } },
          ],
        },
      },
      {
        id: "rev-2",
        savedAt: T2,
        contentHash: "hash-rev-2",
        prevContentHash: "hash-rev-1",
        wasDerivedFrom: "rev-1",
        wasGeneratedBy: "act-2",
        summary: {
          blocksAdded: 1,
          blocksRemoved: 0,
          blocksModified: 1,
          labelsChanged: [],
          provLinksAdded: 1,
          provLinksRemoved: 0,
          knowledgeLinksAdded: 1,
          knowledgeLinksRemoved: 0,
          mediaLabelsChanged: ["m-eh-img"],
          tableMetaChanged: [{ blockId: "m-eh-table", fields: ["noteLinks", "edgeLabels"] }],
          voiceInputs: [
            { blockId: "p-eh-2", via: "recording", offsetMs: 12000, sourceFileId: "file-aud-3", tidiedByAi: true },
            { blockId: "p-eh-3", via: "live", spokenAt: T2 },
          ],
        },
      },
      {
        id: "rev-3",
        savedAt: T3,
        contentHash: "hash-rev-3",
        prevContentHash: "hash-rev-2",
        wasDerivedFrom: "rev-2",
        wasGeneratedBy: "act-3",
        summary: {
          blocksAdded: 0,
          blocksRemoved: 1,
          blocksModified: 0,
          removedBlockIds: ["p-gone"],
          labelsChanged: [],
          provLinksAdded: 0,
          provLinksRemoved: 0,
          knowledgeLinksAdded: 0,
          knowledgeLinksRemoved: 0,
        },
      },
    ],
  };
  const doc = docOf(
    "編集の履歴の見本",
    [
      para("p-eh-1", txt("紙から入れた段落")),
      para("p-eh-2", txt("録音から入れた段落")),
      para("p-eh-3", txt("声で書いた段落")),
      mediaBlock("m-eh-img", "image", { url: "media-server://file-img-1", name: "生地.png" }),
    ],
    { kind: "note", documentProvenance: provenance },
  );
  return entry("edit-history-note", doc);
}

/** チャットを持つノート */
function chatNote(): CorpusDoc {
  const doc = docOf(
    "チャットの見本",
    [heading("h-chat", 2, "相談"), para("p-chat-1", txt("発酵の時間について相談した"))],
    {
      kind: "note",
      chats: [
        {
          id: "chat-scope-1",
          scopeBlockId: "p-chat-1",
          scopeType: "block",
          createdAt: T1,
          modifiedAt: T2,
          generatedBy: { agent: "assistant", sessionId: "sess-1", model: "assistant-model" },
          messages: [
            { role: "user", content: "発酵は何分がいい？", timestamp: T1, attachments: [{ id: "note-a", title: "ノートA" }] },
            {
              role: "assistant",
              content: "室温なら 60 分が目安です。",
              timestamp: T2,
              readRefs: ["note-b", "pdf:file-pdf-1"],
              walkedEdges: [{ from: "note-a", to: "note-b" }],
              toolSteps: [{ tool: "search_my_knowledge", input: "発酵", hits: 2 }],
            },
          ],
        },
        // メッセージが空のチャット（書き出しに出ない）
        { id: "chat-scope-2", scopeBlockId: "", scopeType: "page", createdAt: T1, modifiedAt: T1, messages: [] },
      ],
    },
  );
  return entry("chat-note", doc);
}

export function recordDocs(): CorpusDoc[] {
  return [memoQuoteNote(), editHistoryNote(), chatNote()];
}
