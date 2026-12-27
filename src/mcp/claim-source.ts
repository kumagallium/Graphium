// start_claim_task / submit_claims が読む「知見の元」の解決。
// 対象は通常のノート（notes/）に加え、素材（pdf: / document: / url: / conversation:）とメモ（memo:）。
// 本文の作り方はアプリの取り込みと同じ関数を使う（features/wiki/source-ingest-input.ts・memo-note-doc.ts）:
//   - ノート: extractPlainTextFromDoc（アプリの ingestNote）
//   - メモ:   buildMemoNoteDoc で一時 doc を作って同じ（アプリの「メモのナレッジ化」）
//   - PDF / Word: 抽出（Node 版）→ buildPdfIngestInput / buildDocxIngestInput（ingestFromPdf / ingestFromDocx）
//   - URL:    fetchPageAsText（アプリの /fetch-url と同じ関数）→ buildUrlIngestInput（ingestFromUrl）
//   - AI との会話: 保存した本文 → buildConversationIngestInput（ingestFromConversation）

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { GraphiumDocument } from "../lib/document-types";
import { isBlankText, visibleTextLength } from "../lib/blank-text";
import { sanitizeOcrText } from "../lib/ocr-text";
import { extractDocxText } from "../lib/docx-text";
import { syncLocale, t } from "../i18n";
import { parseExternalSource } from "../features/network-graph/external-source";
import { buildMemoNoteDoc } from "../features/wiki/memo-note-doc";
import { buildConversationIngestInput, buildDocxIngestInput, buildPdfIngestInput, buildUrlIngestInput, capForSingleCall, MIN_VISIBLE_SOURCE_CHARS, outputLanguageHint } from "../features/wiki/source-ingest-input";
import { extractPlainTextFromDoc, urlReferenceTitle } from "../features/wiki/wiki-service";
import { readCaptureIndex } from "./captures";
import { extractPdfTextNode } from "./pdf-text-node";
import { conversationTextFile, findMediaFile } from "./source-text";
import { describeLinkedFile, readMediaIndex } from "./sources";
import { materialOcrText } from "./page-text";
import { withoutHiddenRefs } from "./trashed-links";
import { isDocExcluded, isNoteExcluded } from "./trust";
import { getFlags } from "./upkeep/index-store";
import { notesDir, parseNoteJson, wikiDir } from "./vault";
import type { GenerationLanguage } from "../lib/language";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export type ClaimSourceKind = "note" | "memo" | "pdf" | "document" | "url" | "conversation";

/** 知見の元。ingester に渡す入力と、保存・照合に使う情報 */
export type ClaimSource = {
  kind: ClaimSourceKind;
  /** ingester に渡すタイトル */
  noteTitle: string;
  /** ingester に渡す本文（PDF / Word は先頭に出力言語ヒントが付く）。frame の原文照合もこれに対して行う */
  noteContent: string;
  /** buildWikiDocument に渡す出どころのタイトル（素材は素材の名前。アプリの ingestMediaEntry と同じ） */
  sourceTitle: string;
  /** TASK_STALE 判定の指紋の元 */
  hashBasis: string;
  /** ノート・メモの一時 doc（PROV 要約に使う）。素材は無い */
  doc?: GraphiumDocument;
  /** 取り込みに Skill（Voice など）・既存知見のタイトル表・PROV 要約を渡す経路か（ノート・メモ。素材は渡さない） */
  noteLike: boolean;
  /** メモの captureId */
  captureId?: string;
};

export type LoadedClaimSource = { ok: true; src: ClaimSource } | { ok: false; message: string };

/** 外部の取得部分を差し替えるための口（テストが URL の取得を差し替える） */
export const claimSourceDeps: {
  fetchUrl: (url: string) => Promise<{ title?: string; description?: string; text: string }>;
} = {
  // アプリの /api/wiki/fetch-url と同じ本文の取り出し・同じ既定（本文は 5000 字まで）。
  // ただし MCP は外部の AI が宛先を選ぶので、取得は宛先（リダイレクト先も）を検査する public-url-fetch を通す
  fetchUrl: async (url) => {
    const { fetchPublicUrlHtml } = await import("./public-url-fetch");
    const { extractFromHtml } = await import("../server/services/url-fetcher");
    // 読むのは先頭の 2 MiB まで（url-fetcher.ts の MAX_HTML_BYTES と同じ値）。残りは読まずに捨てる
    const { html } = await fetchPublicUrlHtml(url, { headBytes: 2 * 1024 * 1024 });
    return extractFromHtml(html);
  },
};

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function claimSourceKindOf(noteId: string): ClaimSourceKind | "unsupported" {
  const ext = parseExternalSource(noteId);
  if (!ext) return "note";
  if (ext.kind === "pdf" || ext.kind === "document" || ext.kind === "url" || ext.kind === "memo" || ext.kind === "conversation") return ext.kind;
  return "unsupported";
}

const notFound = (what: string, id: string): LoadedClaimSource => ({
  ok: false,
  message: `NOT_FOUND: ${what}が見つかりません: ${id}`,
});

/** 知見の元を読む。language は PDF / Word の出力言語ヒントとメモの既定タイトルに使う */
export async function loadClaimSource(root: string, noteId: string, language: GenerationLanguage): Promise<LoadedClaimSource> {
  const kind = claimSourceKindOf(noteId);
  if (kind === "unsupported") {
    return {
      ok: false,
      message: `NOT_A_NOTE: この種類の資料は対象外です（対象: ノート・PDF・Word・URL 素材・AI との会話・メモ）: ${noteId}`,
    };
  }
  if (kind === "note") return loadNote(root, noteId);
  if (kind === "memo") return loadMemo(root, noteId, language);
  if (kind === "url") return loadUrl(root, noteId);
  if (kind === "conversation") return loadConversation(root, noteId, language);
  return loadFileSource(root, noteId, kind, language);
}

function loadNote(root: string, noteId: string): LoadedClaimSource {
  if (!noteId || /[\\/]/.test(noteId) || noteId.includes("..")) return notFound("ノート", noteId);
  const path = join(notesDir(root), `${noteId}.json`);
  if (!existsSync(path)) {
    if (existsSync(join(wikiDir(root), `${noteId}.json`))) {
      if (isNoteExcluded(noteId, root)) return notFound("ノート", noteId);
      return { ok: false, message: `NOT_A_NOTE: ナレッジのページは対象外です（通常のノートだけが対象です）: ${noteId}` };
    }
    return notFound("ノート", noteId);
  }
  let doc: GraphiumDocument;
  try {
    doc = parseNoteJson(readFileSync(path, "utf8"));
  } catch {
    return { ok: false, message: `NOT_FOUND: ノートを読めません: ${noteId}` };
  }
  // 「参照しない」のノートは存在しない ID と同じ応答（存在を教えない）
  if (isDocExcluded(noteId, doc, root)) return notFound("ノート", noteId);
  if (doc.source === "ai" || doc.source === "skill") {
    return { ok: false, message: `NOT_A_NOTE: AI 派生のページ・Skill は対象外です（通常のノートだけが対象です）: ${noteId}` };
  }
  if (getFlags(root, noteId)?.deletedAt) {
    return { ok: false, message: `NOT_FOUND: ノートはゴミ箱にあります: ${noteId}` };
  }
  // 課題の文に載せる本文は、知らせない相手（素材の名前・URL など）を外した写しから組む
  doc = withoutHiddenRefs(doc, root);
  const noteContent = extractPlainTextFromDoc(doc);
  if (isBlankText(noteContent)) return { ok: false, message: `EMPTY_NOTE: ノートの本文が空です: ${noteId}` };
  return {
    ok: true,
    src: {
      kind: "note",
      noteTitle: doc.title,
      noteContent,
      sourceTitle: doc.title,
      hashBasis: `${doc.title}\n${noteContent}`,
      doc,
      noteLike: true,
    },
  };
}

function loadMemo(root: string, noteId: string, language: GenerationLanguage): LoadedClaimSource {
  const captureId = noteId.slice("memo:".length);
  const entry = readCaptureIndex(root)?.captures?.find((c) => c.id === captureId);
  if (!entry || entry.deletedAt || entry.archivedAt) return notFound("メモ", noteId);
  // アプリは text.trim() が空のメモを飛ばす。一時 doc も trim した本文から作る
  const text = entry.text?.trim();
  if (!text) return { ok: false, message: `EMPTY_NOTE: メモの本文が空です: ${noteId}` };
  syncLocale(language);
  const doc = buildMemoNoteDoc(text, t("memo.title"));
  const noteContent = extractPlainTextFromDoc(doc);
  if (isBlankText(noteContent)) return { ok: false, message: `EMPTY_NOTE: メモの本文が空です: ${noteId}` };
  return {
    ok: true,
    src: {
      kind: "memo",
      noteTitle: doc.title,
      noteContent,
      sourceTitle: doc.title,
      hashBasis: `${doc.title}\n${noteContent}`,
      doc,
      noteLike: true,
      captureId,
    },
  };
}

function loadConversation(root: string, noteId: string, language: GenerationLanguage): LoadedClaimSource {
  const fileId = noteId.slice(noteId.indexOf(":") + 1);
  const entry = readMediaIndex(root).get(fileId);
  if (!entry || entry.archivedAt || entry.type !== "conversation") return notFound("AI との会話", noteId);
  const path = conversationTextFile(fileId, root);
  if (!path) return { ok: false, message: `SOURCE_UNAVAILABLE: 会話の本文が見つかりません。取り込み直すと戻ります: ${noteId}` };
  const input = buildConversationIngestInput(readFileSync(path, "utf8"), entry.name, language);
  if (!input.ok) return { ok: false, message: `EMPTY_NOTE: 会話の本文が空です: ${noteId}` };
  return {
    ok: true,
    src: {
      kind: "conversation",
      noteTitle: input.noteTitle,
      noteContent: input.noteContent,
      sourceTitle: entry.name,
      hashBasis: `${input.noteTitle}\n${input.sourceText}`,
      noteLike: false,
    },
  };
}

function loadUrl(root: string, noteId: string): Promise<LoadedClaimSource> | LoadedClaimSource {
  const url = noteId.slice("url:".length);
  const entry = [...readMediaIndex(root).values()].find((m) => m.type === "url" && m.url === url);
  if (!entry || entry.archivedAt) return notFound("URL 素材", noteId);
  // リンクした素材（置き場のファイル）は Web へ取りに行かず、場所の説明を返す
  const linkedNote = describeLinkedFile(entry);
  if (linkedNote) return { ok: false, message: `SOURCE_UNAVAILABLE: ${linkedNote}` };
  return (async (): Promise<LoadedClaimSource> => {
    let page: Awaited<ReturnType<typeof claimSourceDeps.fetchUrl>>;
    try {
      page = await claimSourceDeps.fetchUrl(url);
    } catch (e) {
      const m = e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);
      return { ok: false, message: `SOURCE_UNAVAILABLE: URL を取得できませんでした（ネットワークが必要です）: ${m}` };
    }
    const input = buildUrlIngestInput(page, url);
    if (input.blank) return { ok: false, message: `EMPTY_NOTE: ページから本文を取り出せませんでした: ${noteId}` };
    return {
      ok: true,
      src: {
        kind: "url",
        noteTitle: input.noteTitle,
        noteContent: input.noteContent,
        sourceTitle: urlReferenceTitle(entry.name, entry.url, input.noteTitle),
        hashBasis: `${input.noteTitle}\n${input.noteContent}`,
        noteLike: false,
      },
    };
  })();
}

async function loadFileSource(
  root: string,
  noteId: string,
  kind: "pdf" | "document",
  language: GenerationLanguage,
): Promise<LoadedClaimSource> {
  const fileId = noteId.slice(noteId.indexOf(":") + 1);
  const entry = readMediaIndex(root).get(fileId);
  if (!entry || entry.archivedAt) return notFound("素材", noteId);
  if (kind === "pdf" ? entry.type !== "pdf" : entry.type !== "document" || entry.mimeType !== DOCX_MIME) {
    return {
      ok: false,
      message: `NOT_A_NOTE: この種類の素材は対象外です（PDF と Word（.docx）だけが対象です）: ${noteId}`,
    };
  }
  const path = findMediaFile(fileId, root);
  if (!path) return { ok: false, message: `SOURCE_UNAVAILABLE: 素材のファイルが見つかりません: ${noteId}` };
  const bytes = new Uint8Array(readFileSync(path));
  try {
    if (kind === "pdf") {
      const extracted = await extractPdfTextNode(bytes);
      // 文字の層が無い PDF は、アプリで読んで素材に残した文字を使う（get_source_text と同じ）
      const read = visibleTextLength(extracted.text) < MIN_VISIBLE_SOURCE_CHARS ? materialOcrText(entry, root) : undefined;
      const input = buildPdfIngestInput(read ? { ...extracted, text: read } : extracted, entry.name || "document.pdf", language);
      if (!input.ok) return { ok: false, message: `EMPTY_NOTE: PDF から本文を取り出せませんでした（画像だけの PDF など）: ${noteId}` };
      return {
        ok: true,
        src: {
          kind,
          noteTitle: input.noteTitle,
          noteContent: input.noteContent,
          sourceTitle: entry.name || "PDF",
          hashBasis: `${input.noteTitle}\n${input.sourceText}`,
          noteLike: false,
        },
      };
    }
    const extracted = await extractDocxText(await import("mammoth"), { buffer: Buffer.from(bytes) });
    const input = buildDocxIngestInput(extracted.value ?? "", entry.name || "document.docx", language);
    if (!input.ok) return { ok: false, message: `EMPTY_NOTE: Word から本文を取り出せませんでした: ${noteId}` };
    return {
      ok: true,
      src: {
        kind,
        noteTitle: input.noteTitle,
        // MCP の課題だけ、Word にも PDF と同じ上限（同じ打ち切りの印）を掛ける。課題の本文はクライアントの
        // 会話に残って積み上がるため。アプリの ingestFromDocx は全文を渡す（ここは変えない）。指紋は全文で取る
        noteContent: `${outputLanguageHint(language)}\n\n${capForSingleCall(input.sourceText)}`,
        sourceTitle: entry.name || "Word",
        hashBasis: `${input.noteTitle}\n${input.sourceText}`,
        noteLike: false,
      },
    };
  } catch (e) {
    return {
      ok: false,
      message: `SOURCE_UNAVAILABLE: 素材の本文を読み取れませんでした: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}
