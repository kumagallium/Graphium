// チャットの HTML を「ノートに残す」ための部品（純ロジック。blocks/diagram/keep.ts と同じ作り）
//
// ノートの横のチャットは末尾に htmlPreview ブロックを足し、単独のチャットは新しいノートを作る。
// 残すのはコード（props.source）だけ。開いても自動では動かさない。

import type { GraphiumDocument } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";

/** 「ノートに残す」で足す htmlPreview ブロック 1 個（BlockNote の挿入にも、保存文書の blocks にもそのまま使える形） */
export function htmlPreviewBlockFor(source: string, id: string = crypto.randomUUID()) {
  return {
    id,
    type: "htmlPreview" as const,
    props: { source },
    children: [] as never[],
  };
}

/** 単独チャットから作るノートの題（回答の最初の見出し。無ければ fallback） */
export function htmlPreviewNoteTitle(heading: string | null | undefined, fallback: string): string {
  const h = (heading ?? "").trim();
  return h || fallback;
}

/** 単独チャットから作る新しいノート（本文は htmlPreview ブロック 1 つ） */
export function buildHtmlPreviewNoteDocument(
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
        blocks: [htmlPreviewBlockFor(source)],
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
