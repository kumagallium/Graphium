// MCP 経由で新しいノートを書き込む。
//
// 既存ノートは一切変更しない（Phase 1 の方針）。新規ファイルを足すだけなので
// 競合・ロック・インデックス再構築の設計を持ち込まずに済む。note-index には
// 書かない（フロントの ensureIndex が次回起動時に拾う）。
//
// 書き込み形式は scripts/claude-code-skill/save-to-graphium/save.mjs と揃える。
// 片方を変えたら両方直すこと。
//
// generatedBy は「誰がこのノートを書いたか」の観測記録として残す。会話から手順を
// 推論して PROV を捏造するのではなく、**実際に起きた書き込みという事実**だけを
// 記録する（PROVision と同じ流儀）。

import { foldTitleSpaces } from "../lib/blank-text";
import { mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

import type { BlockLink } from "../lib/block-link-types";
import type { GraphiumDocument } from "../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../lib/document-version";
import { makeProps, markdownToBlocks, parseInlineContent, type Block } from "./markdown-to-blocks";
import { newNoteWidthDocFields } from "../features/paper-mode/new-note-draft";
import { normalizeFolderScope } from "../features/note-context/folder-scope";
import { normalizeSourceDateKind, parseSourceDate, type SourceDateKind } from "../lib/source-date";
import { startsNewNotesOnA4 } from "./feature-flags";
import { notesDir, readNote, resolveGraphiumRoot, canonicalIdResolver } from "./vault";
import { checkPanelCount, markdownWithPanelsToBlocks, remainingPanelBlocks, type PanelPlacement } from "./app-panel-blocks";
import { markdownWithImagesToBlocks, vaultMaterialImageResolver } from "./material-image-blocks";

/** 回答が引いた Graphium 内のページ/ノートの参照。id は noteId（wiki も同じ id 空間で読める） */
export type CitationInput = {
  id: string;
  title?: string;
};

export type CreateNoteInput = {
  title: string;
  /**
   * Markdown 本文。行だけの `![説明](material:<素材 id>)` は素材の画像ブロックになる
   * （使えない素材なら投げ、ノートは作らない。material-image-blocks.ts）
   */
  body: string;
  /** 呼び出し側のセッション識別子（あれば） */
  sessionId?: string;
  /** 書記役の LLM モデル ID（例: claude-opus-5） */
  model?: string;
  /** MCP クライアント名（claude-desktop / claude-code など）。initialize の clientInfo 由来 */
  client?: string;
  /**
   * 回答が引いた Graphium 内のページ/ノートの参照。指定すると本文末尾に
   * References 節を作る。実在する id は @リンク、実在しない id は文字のまま残す
   * （落とさない）。
   */
  citations?: CitationInput[];
  /**
   * 入れるフォルダ（"親" または "親/子"）。doc.noteContexts に入り、Graphium の
   * サイドバーのフォルダに並ぶ。フォルダはタグなので、まだ無い名前でもそのまま作られる。
   */
  folder?: string;
  /**
   * 資料の日付（その資料がいつのものか。論文の出版日・ブログの公開日など）。
   * "2012" / "2012-03" / "2012-03-15" / "2012年3月" などを受け、保存形（YYYY / YYYY-MM / YYYY-MM-DD）にして
   * doc.sourceDate に入れる。読めない値は投げる（黙って捨てると、付いたと思われてしまう）。
   * 作成日時（createdAt）は書き込んだ時刻のまま変えない。
   */
  sourceDate?: string;
  /** 資料の日付の種類（published / presented / recorded / other）。sourceDate があるときだけ入れる */
  sourceDateKind?: SourceDateKind;
  /**
   * 置く MCP Apps のパネル（app-panel-blocks.ts）。本文の行だけの `<!-- panel:N -->` の位置に入り、
   * 書かなかったものは本文の末尾（References の前）に入る。値はアプリと同じ検査に通らなければ投げる
   */
  panels?: PanelPlacement[];
};

export type CreateNoteResult = {
  noteId: string;
  filePath: string;
  title: string;
  author: { username: string; email?: string };
  /** 書き込んだドキュメント。検索索引は受け取った Markdown ではなくこれから組む */
  doc: GraphiumDocument;
};

/**
 * 誰が保存したかを解決する。
 * username は識別のため常に記録し、email は明示的な opt-in があるときだけ入れる。
 */
function resolveAuthor(): { username: string; email?: string } {
  const user: { username: string; email?: string } = { username: userInfo().username };
  const email = process.env.GRAPHIUM_USER_EMAIL?.trim();
  if (email) user.email = email;
  return user;
}

/**
 * citations から本文末尾に付ける References ブロックを組む。
 * 見た目・knowledgeLinks の形は wiki-service.ts の buildSourceReferenceBlocks に揃える。
 * 実在する id（root の notes/ または wiki/ にある）だけ @リンクにし、実在しない id は
 * 文字のまま残す（読者に見えなくなるのを避けるため落とさない）。
 */
function buildCitationReferenceBlocks(
  citations: CitationInput[],
  root: string,
): { blocks: Block[]; knowledgeLinks: BlockLink[] } {
  const blocks: Block[] = [];
  const knowledgeLinks: BlockLink[] = [];
  if (citations.length === 0) return { blocks, knowledgeLinks };

  blocks.push({
    id: randomUUID(),
    type: "heading",
    props: makeProps({ level: 2 }),
    content: parseInlineContent("References"),
    children: [],
  });

  const canonical = canonicalIdResolver(root);
  for (const given of citations) {
    // リンク先の id は、実際のファイル名の表記で保存する
    const citation = { ...given, id: canonical(given.id) || given.id };
    const note = readNote(citation.id, root);
    const resolvedTitle = citation.title?.trim() || note?.title || citation.id;
    const blockId = randomUUID();
    if (note) {
      blocks.push({
        id: blockId,
        type: "bulletListItem",
        props: makeProps(),
        content: [{ type: "text", text: `@${resolvedTitle}`, styles: { textColor: "blue" } }],
        children: [],
      });
      knowledgeLinks.push({
        id: randomUUID(),
        sourceBlockId: blockId,
        targetBlockId: "",
        targetNoteId: citation.id,
        type: "reference",
        layer: "knowledge",
        createdBy: "ai",
      });
    } else {
      // 実在しない id はリンクにせず文字のまま残す（既存の引用の扱いと同じ。落とさない）
      blocks.push({
        id: blockId,
        type: "bulletListItem",
        props: makeProps(),
        content: parseInlineContent(resolvedTitle),
        children: [],
      });
    }
  }

  return { blocks, knowledgeLinks };
}

export function buildNoteDocument(input: CreateNoteInput, root = resolveGraphiumRoot()): GraphiumDocument {
  const now = new Date().toISOString();
  const generatedBy: NonNullable<GraphiumDocument["generatedBy"]> = {
    // どの経路で書かれたかが後から分かるように、クライアント名まで残す
    agent: input.client ? `graphium-mcp (${input.client})` : "graphium-mcp",
    sessionId: input.sessionId ?? "unknown",
    user: resolveAuthor(),
  };
  if (input.model?.trim()) generatedBy.model = input.model.trim();

  const refs = buildCitationReferenceBlocks(input.citations ?? [], root);
  const panels = checkPanelCount(input.panels);
  const used = new Set<number>();
  // 画像の枚数は、パネルで区切られた本文をまたいで数える
  const imageCount = { images: 0 };
  const resolveImage = vaultMaterialImageResolver(root);
  // 素材を指していない本文は、これまでどおりの変換にそのまま渡す
  const toBlocks = (md: string) =>
    /material:/i.test(md)
      ? markdownWithImagesToBlocks(md, resolveImage, "body", markdownToBlocks, imageCount, "keep")
      : markdownToBlocks(md);
  const bodyBlocks = panels.length
    ? markdownWithPanelsToBlocks(input.body, panels, used, "body", toBlocks)
    : toBlocks(input.body);
  const panelTail = panels.length ? remainingPanelBlocks(panels, used) : [];

  const doc: GraphiumDocument = stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title: input.title,
    pages: [
      {
        id: "main",
        title: input.title,
        blocks: [...bodyBlocks, ...panelTail, ...refs.blocks],
        labels: {},
        provLinks: [],
        knowledgeLinks: refs.knowledgeLinks,
      },
    ],
    generatedBy,
    source: "human",
    createdAt: now,
    modifiedAt: now,
    // 本文の幅は、アプリの設定「新しいノートを A4 の幅で始める」に従う（写しから読む）
    ...newNoteWidthDocFields(startsNewNotesOnA4(root)),
  });
  const folder = normalizeFolderScope(input.folder);
  if (folder) doc.noteContexts = [folder];
  if (input.sourceDate !== undefined && input.sourceDate.trim() !== "") {
    const sourceDate = parseSourceDate(input.sourceDate);
    if (!sourceDate) {
      throw new Error(
        `sourceDate を日付として読めません: "${input.sourceDate}"（例: 2012 / 2012-03 / 2012-03-15）`,
      );
    }
    doc.sourceDate = sourceDate;
    if (input.sourceDateKind !== undefined) {
      const kind = normalizeSourceDateKind(input.sourceDateKind);
      if (!kind) throw new Error(`sourceDateKind が不明です: "${input.sourceDateKind}"`);
      doc.sourceDateKind = kind;
    }
  }
  return doc;
}

export function createNote(
  input: CreateNoteInput,
  root = resolveGraphiumRoot(),
): CreateNoteResult {
  input = { ...input, title: foldTitleSpaces(input.title ?? "") };
  if (!input.title) throw new Error("title is required");
  if (typeof input.body !== "string") throw new Error("body is required");

  const dir = notesDir(root);
  mkdirSync(dir, { recursive: true });

  const noteId = randomUUID();
  const filePath = join(dir, `${noteId}.json`);
  const doc = buildNoteDocument(input, root);
  // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7）
  writeFileSync(filePath, JSON.stringify(stampDocumentVersion(doc), null, 2), "utf8");

  return {
    noteId,
    filePath,
    title: input.title,
    author: (doc.generatedBy as { user: { username: string; email?: string } }).user,
    doc,
  };
}
