// 見本: 素材の索引（使用先を入れる前）とメモ（captures）

import type { CaptureEntry, CaptureIndex } from "../../features/mobile-capture/capture-store";
import type { MediaIndex, MediaIndexEntry, MediaType } from "../../features/asset-browser/media-index";
import { T_CREATED } from "./builders";

function media(
  fileId: string,
  name: string,
  type: MediaType,
  mimeType: string,
  over: Partial<MediaIndexEntry> = {},
): MediaIndexEntry {
  return {
    fileId,
    name,
    type,
    mimeType,
    url: `media-server://${fileId}`,
    thumbnailUrl: "",
    uploadedAt: T_CREATED,
    usedIn: [],
    ...over,
  };
}

/** 素材の索引（usedIn は空。使用先は syncUsedIn で足す） */
export function baseMediaIndex(): MediaIndex {
  return {
    version: 15,
    updatedAt: T_CREATED,
    media: [
      media("file-img-1", "生地.png", "image", "image/png"),
      media("file-img-2", "断面.png", "image", "image/png"),
      media("file-img-3", "断面2.png", "image", "image/png", { revisionOf: "file-img-2" }),
      media("file-img-4", "グラフの静止画.png", "image", "image/png"),
      media("file-img-5", "焼き色.png", "image", "image/png"),
      media("file-img-6", "紙のメモ写真.png", "image", "image/png"),
      media("file-img-7", "2ページ目の写真.png", "image", "image/png"),
      media("file-vid-1", "こねる.mp4", "video", "video/mp4"),
      media("file-aud-1", "音声メモ.m4a", "audio", "audio/mp4"),
      media("file-aud-2", "打ち合わせ.m4a", "audio", "audio/mp4"),
      media("file-aud-3", "声のメモ.m4a", "audio", "audio/mp4"),
      media("file-pdf-1", "パンの本.pdf", "pdf", "application/pdf", {
        sourceInfo: { authors: ["作者A"], year: 2020, origin: "manual" },
        webClip: { noteId: "origin-url" },
      }),
      media("file-doc-1", "手順書.docx", "document", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", {
        url: "file-media://file-doc-1",
      }),
      media("file-txt-1", "原文.txt", "data", "text/plain"),
      media("file-csv-0", "全温度.csv", "data", "text/csv"),
      media("file-csv-1", "焼成温度.csv", "data", "text/csv", { derivedFromAssets: ["file-csv-0"] }),
      media("file-csv-2", "発酵の記録.csv", "data", "text/csv"),
      media("file-csv-3", "写真の一覧.csv", "data", "text/csv", { derivedFromAssets: ["file-csv-4"] }),
      media("file-csv-4", "元の一覧.csv", "data", "text/csv"),
      media("url_1700000000_ab12", "家庭で焼くパン", "url", "text/html", { url: "https://example.com/article" }),
      media("conv-claude-code-sess1", "パンの相談", "conversation", "text/markdown", {
        url: "media-server://conv-claude-code-sess1",
        conversation: {
          provider: "claude-code",
          sessionId: "sess1",
          workdir: "/work/bread",
          startedAt: T_CREATED,
          endedAt: T_CREATED,
          ownTurns: 3,
          ownChars: 120,
          bodyChars: 900,
          importedAt: T_CREATED,
          createdNoteIds: ["note-a"],
        },
      }),
    ],
  };
}

const at = (hhmm: string) => `2026-03-01T${hhmm}:00.000Z`;

function memo(id: string, text: string, over: Partial<CaptureEntry> = {}): CaptureEntry {
  return { id, text, createdAt: at("08:00"), ...over };
}

/** メモ（captures.json） */
export function baseCaptureIndex(): CaptureIndex {
  return {
    version: 1,
    updatedAt: at("12:00"),
    captures: [
      // ノートに挿入したメモ。出典は素材（PDF の一節）とノート
      memo("memo-1", "生地は耳たぶくらいの固さ", {
        usedIn: [{ noteId: "memo-quote-note", noteTitle: "メモを引用したノート", insertedAt: at("09:00") }],
        sourceAsset: { fileId: "file-pdf-1", type: "pdf", pageNumber: 3, quote: { exact: "耳たぶくらいの固さ", prefix: "生地は" } },
        sourceNote: { fileId: "mentions-hub", title: "つながりの見本", blockId: "p-m-pdf", blockText: "パンの本.pdf" },
        knowledgedInto: [{ noteId: "claim-gluten", noteTitle: "グルテンが粘りを作る", knowledgedAt: at("10:00") }],
      }),
      // 工程グラフの線についてのメモ（出典のつながり）
      memo("memo-2", "発酵と焼成の間は短くする", {
        sourceNote: { fileId: "plan-bread", title: "パンの計画" },
        sourceEdge: { graph: "plan", from: "step-proof", to: "step-bake", fromLabel: "発酵", toLabel: "焼成" },
        modifiedAt: at("09:30"),
        editHistory: [{ editedAt: at("09:30"), previousText: "発酵と焼成の間を短く" }],
      }),
      // 本文の引用ブロック（memoQuotes）で紐づくメモ（usedIn は無い）
      memo("memo-3", "オーブンは予熱しておく", {
        sourceNote: { fileId: "step-bake", title: "焼成", blockId: "p-bake-1", blockText: "オーブンで焼く" },
      }),
      // 紙の写真から作ったメモ
      memo("memo-4", "紙に書いてあった配合", {
        generatedBy: { activity: "paper-read", sourceFileId: "file-img-6", model: "reader-model", edited: true },
        sourceAsset: { fileId: "file-img-6", type: "image" },
        createdBy: "editor@example.com",
      }),
      // 手順ノートの手順に付けたメモ（素材を使うノートに出る）
      memo("memo-5", "この素材について", { sourceAsset: { fileId: "file-csv-1", type: "data" } }),
      // ゴミ箱・アーカイブのメモ（書き出しに出ない）
      memo("memo-6", "捨てたメモ", { deletedAt: at("11:00"), sourceNote: { fileId: "plan-bread" } }),
      memo("memo-7", "しまったメモ", { archivedAt: at("11:00"), sourceNote: { fileId: "plan-bread" } }),
    ],
  };
}
