// 取り込み直後の検索の見本（テストとストーリーで共用）
//
// 架空の研究の 3 件: 議事メモ（ノート）と、作業日誌・測定表（PDF の素材）。
// 試験番号 TGK417 は本文にだけあり、題名とファイル名には無い。

import type { GraphiumDocument } from "../../lib/document-types";
import type { MediaIndex, MediaIndexEntry } from "../asset-browser/media-index";
import { lexicalSearch } from "../lexical-search";
import type { GraphiumIndex } from "../navigation/index-file";

const AT = "2026-12-30T01:00:00.000Z";
const FINGERPRINT = "v1";

const MEETING = {
  id: "note-meeting",
  title: "0821-meeting",
  text: "試験番号 TGK417 の結果を受け、次の試作ではプレス圧を 100 MPa に戻す。",
};
const PDFS = [
  { id: "pdf-log", name: "0819-log.pdf", text: "作業日誌 試験番号 TGK417 試料 5 ペレットの縁に細い割れが 2 本入っていた。" },
  { id: "pdf-results", name: "0819-results.pdf", text: "焼結後の測定結果 試験番号 TGK417 相対密度 73→76% 抵抗率 8.5→9.0 mΩ·cm" },
];

const pdfEntry = ({ id, name }: { id: string; name: string }): MediaIndexEntry => ({
  fileId: id,
  name,
  type: "pdf",
  mimeType: "application/pdf",
  url: `${id}.pdf`,
  thumbnailUrl: "",
  uploadedAt: AT,
  usedIn: [],
});

/** PDF だけ / PDF と Markdown の混在 */
export type TrialSet = "pdfs" | "mixed";

export function trialNoteIndex(set: TrialSet): GraphiumIndex {
  return {
    version: 6,
    updatedAt: AT,
    notes:
      set === "pdfs"
        ? []
        : [
            {
              noteId: MEETING.id,
              title: MEETING.title,
              modifiedAt: AT,
              createdAt: AT,
              headings: [],
              labels: [],
              outgoingLinks: [],
              source: "human",
            },
          ],
  };
}

export const trialMediaIndex: MediaIndex = { version: 5, updatedAt: AT, media: PDFS.map(pdfEntry) };

/** 議事メモを検索の索引に載せる（アプリでは取り込みの約 1 秒後） */
export function indexTrialNote(): void {
  const doc = {
    title: MEETING.title,
    pages: [{ blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: MEETING.text }] }] }],
  } as unknown as GraphiumDocument;
  lexicalSearch.upsertNote(MEETING.id, MEETING.title, doc, FINGERPRINT);
}

/** PDF 2 件の本文を検索の索引に載せる（アプリではノートより後） */
export function indexTrialPdfs(): void {
  for (const p of PDFS) lexicalSearch.upsertAsset(p.id, p.name, p.text, FINGERPRINT);
}
