// @vitest-environment jsdom
//
// 新しい文書を作る作り手が、最新の版の番号（BASE_DOCUMENT_VERSION）で書くことの固定。
//
// 作り手は pages[].labels が常に {} で、step・procedure 見出しを作らないので、読み込み時の移行
// （migrateToLatest）はこの文書に何もしない。番号だけを最新にそろえても、読み込んだあとの文書は
// 直す前と同じになる。それを次の 2 つで確かめる:
//   1. 作り手の文書 doc は version が最新で、migrateToLatest(写し) が doc と深く等しい
//   2. version だけを直す前の値に書き換えた写しを移行した結果が、直した後の文書を移行した結果と等しい

import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GraphiumDocument } from "./document-types";
import { migrateToLatest } from "./document-migration";
import { BASE_DOCUMENT_VERSION } from "./document-version";
import { buildSkillDocument } from "../features/skill/skill-service";
import { buildVerbSuggestionDocument } from "../features/composer/verb-suggestion-doc";
import { buildMemoNoteDoc } from "../features/wiki/memo-note-doc";
import { buildAtomDocument, buildSourceBackedWikiDocument, buildWikiDocument } from "../features/wiki/wiki-service";
import { importMarkdownToGraphiumDoc } from "../features/markdown-import/import";
import { buildPlanAndExecutionNotes } from "../features/url-to-prov/plan-execution-builder";
import { buildNoteDocument } from "../mcp/create-note";

const clone = <T>(v: T): T => structuredClone(v);

/**
 * 移行（migrateToLatest）が、文書の直下に kind: "note" を補うことがある。これは版の番号に依らない
 * 掃除（resolveNoteKind）で、version を 2 や 5 にしても同じに補われる。差はこの 1 点だけなので、
 * 名指しで除いて比べる（ほかの差は見逃さない）。
 */
function withoutNoteKindFill(migrated: GraphiumDocument, original: GraphiumDocument): GraphiumDocument {
  if (original.kind === undefined && migrated.kind === "note") {
    const { kind: _kind, ...rest } = migrated;
    return rest as GraphiumDocument;
  }
  return migrated;
}

/** 版の番号が最新で、移行が何もしない。直す前の番号で書いても、移行後は同じ文書になる */
function expectVersionSafe(doc: GraphiumDocument, oldVersion: 2 | 5): void {
  expect(doc.version).toBe(BASE_DOCUMENT_VERSION);
  expect(withoutNoteKindFill(migrateToLatest(clone(doc)), doc)).toStrictEqual(doc);
  const old = clone(doc);
  old.version = oldVersion;
  expect(migrateToLatest(old)).toStrictEqual(migrateToLatest(clone(doc)));
  // 前提: 作り手の文書は、ラベル無し
  for (const page of doc.pages) expect(page.labels).toEqual({});
}

const MARKDOWN = [
  "# 見出し",
  "",
  "段落 **太字** と `code`。",
  "",
  "- 箇条書き 1",
  "- 箇条書き 2",
  "",
  "1. 番号付き",
  "",
  "> 引用文",
  "",
  "| 列 A | 列 B |",
  "| --- | --- |",
  "| 1 | 2 |",
].join("\n");

describe("新しい文書の版の番号は最新", () => {
  it("buildSkillDocument（2 → 6）", () => {
    expectVersionSafe(buildSkillDocument("スキル", "説明", MARKDOWN, true, { language: "ja" }), 2);
  });

  it("buildVerbSuggestionDocument（2 → 6）", () => {
    const block = (text: string) => ({
      id: crypto.randomUUID(),
      type: "paragraph",
      props: {},
      content: [{ type: "text", text, styles: {} }],
      children: [],
    });
    const doc = buildVerbSuggestionDocument({
      bodyBlocks: [block("段落 1。"), block("段落 2。")] as never,
      kind: "claim",
      title: "提案",
      sourceNoteId: "note-1",
      citedNotes: [
        { noteId: "c1", title: "引用元 1" },
        { noteId: "c2", title: "引用元 2" },
      ],
    } as never);
    expect(doc.pages[0].knowledgeLinks.length).toBe(2);
    expectVersionSafe(doc, 2);
  });

  it("buildMemoNoteDoc（5 → 6）", () => {
    expectVersionSafe(buildMemoNoteDoc("1 行目\n\n- 箇条書き風の行\n> 引用風の行", "メモ"), 5);
  });

  it("buildWikiDocument（2 → 6）", () => {
    const doc = buildWikiDocument(
      {
        kind: "claim",
        title: "知見",
        sections: [{ heading: "概要", content: "本文[[資料]]。\n\n- 箇条書き" }],
        suggestedAction: "create",
        relatedClaims: [],
        externalReferences: [],
        confidence: 0.9,
      } as never,
      "document:d1",
      "model-x",
      "資料",
      undefined,
      "ja",
      [],
      undefined,
      undefined,
      [{ id: "document:d1", title: "資料" }],
    )!;
    expect(doc).toBeTruthy();
    expectVersionSafe(doc, 2);
  });

  it("buildAtomDocument（2 → 6）", () => {
    const doc = buildAtomDocument(
      { title: "洞察", body: "一段落目\n\n二段落目", derivedFromClaims: ["claim-a"], derivedFromConceptTitles: ["A"], confidence: 0.9 },
      "model-x",
      "ja",
    );
    expect(doc.pages[0].knowledgeLinks.length).toBeGreaterThan(0);
    expectVersionSafe(doc, 2);
  });

  it("buildSourceBackedWikiDocument（2 → 6）", () => {
    const doc = buildSourceBackedWikiDocument(
      "topic",
      "パン",
      "## 要点\n- 焼成は 230 度。[[source:b]]\n\n> 引用\n\n| 列 | 値 |\n| --- | --- |\n| a | 1 |",
      [
        { id: "a", title: "古い記録" },
        { id: "b", title: "焼成の記録" },
      ],
      null,
      undefined,
      "ja",
    );
    expectVersionSafe(doc, 2);
  });

  it("importMarkdownToGraphiumDoc（5 → 6）", async () => {
    const file = new File(["---\ntags: [a]\n---\n" + MARKDOWN + "\n\n[[別のノート]]"], "取り込み.md", { type: "text/markdown" });
    const { doc, wikilinks } = await importMarkdownToGraphiumDoc(file);
    expect(wikilinks.length).toBe(1);
    expectVersionSafe(doc, 5);
  });

  it("buildPlanNote（buildPlanAndExecutionNotes 経由、5 → 6）", () => {
    const procedure = (title: string) => ({
      title,
      blocks: [
        { blockType: "heading", level: 2, role: "procedure", stepId: "s1", text: "Sealing" },
        { blockType: "paragraph", content: [{ text: "Seal " }, { text: "Cu", role: "material" }] },
      ],
    });
    const { planNote } = buildPlanAndExecutionNotes([procedure("A") , procedure("B")] as never, {
      paperTitle: "論文",
      sourceUrl: "https://example.com/paper",
      sourceTitle: "論文",
      sourceFetchedAt: "2026-05-18T00:00:00.000Z",
      abstract: "概要",
    });
    expect(planNote).not.toBeNull();
    expectVersionSafe(planNote!, 5);
  });

  it("buildNoteDocument（MCP create_note、2 → 6）", () => {
    const root = mkdtempSync(join(tmpdir(), "graphium-version-builders-"));
    try {
      const doc = buildNoteDocument({ title: "MCP のノート", body: MARKDOWN, folder: "AI 会話", model: "m" }, root);
      expectVersionSafe(doc, 2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("save.mjs（単体スクリプト）の version は BASE_DOCUMENT_VERSION と同じ値", () => {
    const src = readFileSync(join(__dirname, "../../scripts/claude-code-skill/save-to-graphium/save.mjs"), "utf8");
    const m = src.match(/^\s*version:\s*(\d+),\s*$/m);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBe(BASE_DOCUMENT_VERSION);
  });
});
