// AI の答えから作る派生ノート: 書く前に読み込みと同じ移行をかけ、番号を本文から付ける（D-12）。
// 今までは版 2 のまま書き、開いたときの読み込みの移行で 6 にしていた。できあがる中身が今と同じことを確かめる
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { migrateToLatest } from "../../lib/document-migration";
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION, migrateAndStampDocumentVersion } from "../../lib/document-version";
import { buildSavedForm } from "../note-save/saved-form";
import { buildAiDerivedDocument } from "./note-builder";

const T = (text: string) => ({ type: "text", text, styles: {} });
const response = {
  session_id: "",
  message: "回答",
  tool_calls: [],
  provenance_id: null,
  token_usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
  model: null,
};
const build = (blocks: unknown[]) =>
  buildAiDerivedDocument({
    title: "要約",
    quotedMarkdown: "引用",
    question: "質問",
    agentResponse: response,
    sourceNoteId: "src",
    sourceBlockIds: ["b1"],
    parseMarkdown: () => JSON.parse(JSON.stringify(blocks)),
  });

// 答えの HTML から入れた自作の HTML のブロック（answer-html-blocks.ts が入れ替える形）
const htmlBlock = {
  id: "h1",
  type: "mcpApp",
  props: { server: "", tool: "", input: "", result: "", source: "html", htmlFileId: "file-1", htmlSha256: "", aiFill: "" },
  children: [],
};
// ラベルの印・手順の見出し・材料の印・表を含む答え（版 2 の書き方のラベルが移行で変わる形）
const labeled = [
  { id: "hd", type: "heading", props: { level: 2 }, content: [T("[[label:procedure]]パンを焼く")], children: [] },
  { id: "p1", type: "paragraph", props: {}, content: [T("[[m]]小麦粉[[/m]] を [[t]]ボウル[[/t]] で混ぜる")], children: [] },
  {
    id: "tb",
    type: "table",
    props: {},
    content: { type: "tableContent", rows: [{ cells: [[T("工程")], [T("温度")]] }, { cells: [[T("こね")], [T("25℃")]] }] },
    children: [],
  },
  { id: "hd2", type: "heading", props: { level: 2 }, content: [T("[[label:result]]結果")], children: [] },
  { id: "p2", type: "paragraph", props: {}, content: [T("[[o]]パン[[/o]] ができた")], children: [] },
];

/** 今までの流れ: 版 2 で書いて、開いたときに読み込みの移行がかかった中身 */
const oldOpened = (x: GraphiumDocument) => migrateToLatest(structuredClone(x));
const withoutVersion = (d: GraphiumDocument) => ({ ...d, version: undefined });

describe("migrateAndStampDocumentVersion（AI の派生ノート）", () => {
  for (const [name, blocks, expected] of [
    ["ふつうの答え", [{ id: "p", type: "paragraph", props: {}, content: [T("本文")], children: [] }], BASE_DOCUMENT_VERSION],
    ["ラベル・表・手順を含む答え", labeled, BASE_DOCUMENT_VERSION],
    ["自作の HTML のブロックを含む答え", [{ id: "p", type: "paragraph", props: {}, content: [T("本文")], children: [] }, htmlBlock], MAX_DOCUMENT_VERSION],
    ["ラベルと自作の HTML の両方", [...labeled, htmlBlock], MAX_DOCUMENT_VERSION],
  ] as const) {
    it(`${name}: 番号は ${expected}。中身は今までの「版 2 で書いて開いたとき」と同じ。渡した文書は書き換えない`, () => {
      const x = build(blocks as unknown[]);
      expect(x.version).toBe(2);
      const before = JSON.stringify(x);
      const written = migrateAndStampDocumentVersion(x);
      expect(JSON.stringify(x)).toBe(before);
      expect(written.version).toBe(expected);
      expect(withoutVersion(written)).toEqual(withoutVersion(oldOpened(x)));
      // 開き直したとき: 読み込みの移行をもう一度かけても中身は変わらず、比べる形も同じ（開いただけでは書かない）
      const reopened = migrateToLatest(structuredClone(written), "new-id");
      expect(reopened).toEqual(written);
      expect(buildSavedForm(reopened)).toBe(buildSavedForm(written));
    });
  }

  it("ラベル・表・手順の答えは、移行で形が実際に変わる（比べ方が空振りしていない）", () => {
    const x = build(labeled);
    expect(JSON.stringify(oldOpened(x).pages)).not.toBe(JSON.stringify(x.pages));
  });
});
