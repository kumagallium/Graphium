// MCP 経由で AI チャットの回答をナレッジ層の「回答」ページ（answer）として書き込む。
//
// アプリ内チャットの「ナレッジに残す」（note-app.tsx の handleSaveChatAsAnswer /
// #989, #990）と同じ形のページを作る。本文の組み立ては
// buildSourceBackedWikiDocument（トピックと共通の出典つきページビルダー）をそのまま
// 再利用する — MCP は Node で動くが、この関数の呼び出し経路は window / fetch に
// 依存しないため import してよい（apiBase() 等はモジュール最上位で呼ばれるが、
// window 未定義時は安全にフォールバックする。実行確認済み）。
//
// ノート（create_note, notes/ 配下, 人が保守）とは違い、回答ページは wiki/ 配下に置き、
// Graphium 側で取り込みのたびに改訂・点検・出典照合の対象になる（ノートは一切自動で
// 変更されない）。

import { foldTitleSpaces } from "../lib/blank-text";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

import type { GraphiumDocument } from "../lib/document-types";
import { recordRevision } from "../features/document-provenance/tracker";
import { buildNoteIndex, buildSourceBackedWikiDocument, type TopicSourceRef } from "../features/wiki/wiki-service";
import { readNote, readNoteIndex, resolveGraphiumRoot, wikiDir, canonicalIdResolver, withCanonicalCitations } from "./vault";
import { resolveAuthor } from "./upkeep/actor";
import { stampDocumentVersion } from "../lib/document-version";

/** 回答が引いた Graphium 内のノート・ページの参照。create_note の CitationInput と同じ形 */
export type AnswerCitationInput = {
  id: string;
  title?: string;
};

export type SaveAnswerInput = {
  /** 問い（回答ページのタイトルになる） */
  question: string;
  /** 回答本文（Markdown）。[[source:<id>]] で citations を引用できる */
  answer: string;
  /** 呼び出し側のセッション識別子（あれば） */
  sessionId?: string;
  /** 回答を書いた LLM のモデル ID */
  model?: string;
  /** MCP クライアント名（claude-desktop / claude-code など） */
  client?: string;
  /** 回答が引いた Graphium 内のノート・ページの参照 */
  citations?: AnswerCitationInput[];
};

export type SaveAnswerResult = {
  noteId: string;
  filePath: string;
  title: string;
  /** 本文に含まれていた [[source:<id>]] の数（0 なら出典照合の対象にならない） */
  sourceRefCount: number;
  /** 書き込んだドキュメント。検索索引は受け取った Markdown ではなくこれから組む */
  doc: GraphiumDocument;
};

/**
 * citations から TopicSourceRef[] を組む。タイトルは実在するノート/ページのタイトルを
 * 優先し、次に呼び出し側が渡した title、最後に id そのものにフォールバックする
 * （resolveSourceCitations は必ずタイトルを持つ前提のため、フォールバックを切らさない）。
 */
function resolveSources(citations: AnswerCitationInput[], root: string): TopicSourceRef[] {
  return citations.map((c) => {
    const note = readNote(c.id, root);
    const title = note?.title?.trim() || c.title?.trim() || c.id;
    return { id: c.id, title };
  });
}

/**
 * buildSourceBackedWikiDocument が作る References ブロック・本文中の [[source:id]] 引用は、
 * 渡した sources を無条件に @リンクとして描画する（トピックの通常フローでは sources が
 * 必ず実在する前提のため。wiki-service.ts の pushCitation は noteIndex に加え、この
 * sources 由来のタイトル→id（extraTitleToId）でも解決する）。
 * MCP の citations は呼び出し側の自己申告で実在しない id を含みうるので、create_note の
 * buildCitationReferenceBlocks と同じ規則（実在する id だけ @リンク・knowledgeLink を持ち、
 * 実在しない id は文字のまま残す）に揃えて References・本文の両方を描き直す。
 */
function fixReferenceBlockExistence(
  doc: GraphiumDocument,
  sources: TopicSourceRef[],
  root: string,
): GraphiumDocument {
  if (sources.length === 0) return doc;
  const page = doc.pages[0] as any;
  const refBlockCount = sources.length + 1; // heading + 資料ごとの bulletListItem
  const blocks: any[] = page.blocks;
  const refBlocks = blocks.slice(blocks.length - refBlockCount);
  const bodyBlocks = blocks.slice(0, blocks.length - refBlockCount);
  const headingBlock = refBlocks[0];
  const bulletBlocks = refBlocks.slice(1);
  if (headingBlock?.type !== "heading" || bulletBlocks.length !== sources.length) return doc;

  const missingSources = new Map<string, string>(); // id → title
  bulletBlocks.forEach((bullet: any, i: number) => {
    const source = sources[i];
    if (readNote(source.id, root)) return; // 実在するので @リンクのまま
    missingSources.set(source.id, source.title);
    bullet.content = [{ type: "text", text: source.title }];
  });

  // 本文中の [[source:<missing-id>]] は pushCitation の extraTitleToId 解決で
  // 既に `@タイトル`（青リンク）になっている。References と同じ「実在しない id は
  // 文字のまま」に揃えるため、該当テキストだけプレーンに戻す。
  if (missingSources.size > 0) {
    const missingTitles = new Set(missingSources.values());
    for (const block of bodyBlocks) {
      if (!Array.isArray(block.content)) continue;
      block.content = block.content.map((c: any) =>
        c.type === "text" && typeof c.text === "string" && c.text.startsWith("@") && missingTitles.has(c.text.slice(1))
          ? { type: "text", text: c.text.slice(1), styles: {} }
          : c,
      );
    }
  }

  const knowledgeLinks = (page.knowledgeLinks as any[]).filter(
    (l) => !(l.type === "reference" && l.layer === "knowledge" && missingSources.has(l.targetNoteId)),
  );

  return {
    ...doc,
    pages: [{ ...page, knowledgeLinks }],
  };
}

/**
 * 回答ページの GraphiumDocument を組み立てる（保存はしない。テストで組み立てだけ検証できるように分離）。
 */
export function buildAnswerDocument(
  input: SaveAnswerInput,
  root = resolveGraphiumRoot(),
): GraphiumDocument {
  const question = foldTitleSpaces(input.question ?? "");
  if (!question) throw new Error("question is required");
  if (typeof input.answer !== "string" || !input.answer.trim()) throw new Error("answer is required");

  // 引用の id は、実際のファイル名の表記で保存する（本文の [[source:id]] も同じ表記にする）
  const canonical = canonicalIdResolver(root);
  const citations = (input.citations ?? []).map((c) => ({ ...c, id: canonical(c.id) || c.id }));
  const answer = withCanonicalCitations(input.answer, canonical);
  const sources = resolveSources(citations, root);
  const noteIndex = buildNoteIndex(readNoteIndex(root));
  const model = input.model?.trim() || "unknown";

  let doc = buildSourceBackedWikiDocument("answer", question, answer, sources, model, noteIndex);
  doc = fixReferenceBlockExistence(doc, sources, root);

  // wikiMeta.generatedBy（AI モデルの記録。lint・改訂の対象判定に使われる）はそのまま残し、
  // 文書トップレベルの generatedBy だけ、どの経路（MCP クライアント）で作られたかが
  // 後から分かるよう create_note と同じ形に上書きする。
  doc.generatedBy = {
    agent: input.client ? `graphium-mcp (${input.client})` : "graphium-mcp",
    sessionId: input.sessionId ?? "unknown",
    user: resolveAuthor(),
    ...(model !== "unknown" ? { model } : {}),
  };

  return doc;
}

/**
 * 回答ページを wiki/ に書き込む。来歴（PROV）は handleCreateWikiFile と同じ作法
 * （recordRevision, activityType: "wiki_ingest"）で残す。
 */
export async function saveAnswer(
  input: SaveAnswerInput,
  root = resolveGraphiumRoot(),
): Promise<SaveAnswerResult> {
  const built = buildAnswerDocument(input, root);
  const sources = built.wikiMeta?.derivedFromNotes ?? [];
  const agentLabel =
    built.wikiMeta?.generatedBy?.model ?? built.generatedBy?.model ?? built.generatedBy?.agent ?? "ai";

  const doc = await recordRevision(built, null, "wiki_ingest", {
    agentLabel,
    force: true,
    sources,
  });

  const dir = wikiDir(root);
  mkdirSync(dir, { recursive: true });

  const noteId = randomUUID();
  const filePath = join(dir, `${noteId}.json`);
  // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7）
  writeFileSync(filePath, JSON.stringify(stampDocumentVersion(doc), null, 2), "utf8");

  // 本文に [[source:<id>]] が 1 つも無い回答ページは、出典照合が文ごとに照らす対象を持たない。
  // 呼び出し側（外部チャット）に気づいてもらうため件数を返す（ツール側が注意文を添える）。
  // 閉じの無い形が並んでも読み直さないように、閉じは任意にして、閉じたものだけを数える
  const sourceRefCount = (input.answer.match(/\[\[source:[^\]]+(?:\]\])?/g) ?? []).filter((m) => m.endsWith("]]")).length;
  return { noteId, filePath, title: doc.title, sourceRefCount, doc };
}
