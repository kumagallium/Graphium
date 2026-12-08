// チャットの図を「ノートに残す」ための部品（純ロジック）
//
// mcp-app の mcpAppBlockFor / buildMcpAppNoteDocument と同じ作り。
// ノートの横のチャットは末尾に diagram ブロックを足し、単独のチャットは新しいノートを作る。

import type { GraphiumDocument } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import { DIAGRAM_KIND_MERMAID } from "./diagram-source";

/** 「ノートに残す」で足す diagram ブロック 1 個（BlockNote の挿入にも、保存文書の blocks にもそのまま使える形） */
export function diagramBlockFor(source: string, id: string = crypto.randomUUID()) {
  return {
    id,
    type: "diagram" as const,
    props: { source, kind: DIAGRAM_KIND_MERMAID },
    children: [] as never[],
  };
}

/** 単独チャットから作るノートの題（回答の最初の見出し。無ければ fallback） */
export function diagramNoteTitle(heading: string | null | undefined, fallback: string): string {
  const h = (heading ?? "").trim();
  return h || fallback;
}

/** 単独チャットから作る新しいノート（本文は diagram ブロック 1 つ） */
export function buildDiagramNoteDocument(
  source: string,
  title: string,
  now: string = new Date().toISOString(),
): GraphiumDocument {
  return stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title,
    pages: [
      {
        id: "main",
        title,
        blocks: [diagramBlockFor(source)],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    source: "human",
    createdAt: now,
    modifiedAt: now,
  });
}
