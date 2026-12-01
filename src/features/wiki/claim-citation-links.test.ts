// 知見の本文の引用が @リンクになること（作成・書き足し・清書）と、文字のまま残った既存ページの修復。
// 素材・会話・メモは noteIndex に載らないため、以前は引用がただの文字になり番号も付かなかった。

import { describe, expect, it } from "vitest";
import { buildRewrittenPage, buildWikiDocument, mergeIntoWikiDocument, urlReferenceTitle } from "./wiki-service";
import { repairRawTitleCitations } from "./repair-raw-citations";
import { claimHashBody } from "../source-check/claim-hash";

const output = (content: string): any => ({
  kind: "claim",
  title: "知見",
  sections: [{ heading: "概要", content }],
  suggestedAction: "create",
  relatedClaims: [],
  externalReferences: [],
  confidence: 0.9,
});

const isBlue = (c: any) => c.styles?.textColor === "blue";
function bodyMentions(doc: any): string[] {
  const blocks = doc.pages[0].blocks;
  const ref = blocks.findIndex((b: any) => b.content?.[0]?.text === "References");
  return blocks.slice(0, ref).flatMap((b: any) => b.content.filter(isBlue).map((c: any) => c.text));
}
const referenceLines = (doc: any): string[] =>
  doc.pages[0].blocks.filter((b: any) => b.content?.[0]?.text === "Source: ").map((b: any) => b.content[1].text);

const build = (content: string, title = "20150514.docx", aliases: string[] = []) =>
  buildWikiDocument(output(content), "document:d1", null, title, undefined, "ja", [], undefined, undefined, [
    { id: "document:d1", title, aliases },
  ])!;

describe("作成", () => {
  it("拡張子なしの題・AI に渡した題で引いた引用を、References と同じ文字のリンクにする", () => {
    const doc = build("一つ目[[20150514]]。二つ目[[抽出した題]]。", "20150514.docx", ["抽出した題"]);
    expect(bodyMentions(doc)).toEqual(["@20150514.docx", "@20150514.docx"]);
    expect(referenceLines(doc)).toEqual(["@20150514.docx"]);
    expect(doc.pages[0].knowledgeLinks.filter((l) => l.targetNoteId === "document:d1")).toHaveLength(3);
  });

  it("濁点が分かれたファイル名（NFD）でもリンクにする", () => {
    const nfd = "ミーティング.docx".normalize("NFD");
    expect(bodyMentions(build("本文[[ミーティング]]。", nfd))).toEqual([`@${nfd}`]);
  });

  it("資料でない題は文字のまま", () => {
    expect(bodyMentions(build("本文[[知らない題]]。"))).toEqual([]);
  });

  it("開く先の無い会話の仮の id にはリンクしない", () => {
    const doc = buildWikiDocument(output("本文[[会話]]。"), "chat:1", null, "会話", undefined, "ja", [])!;
    expect(bodyMentions(doc)).toEqual([]);
  });
});

describe("書き足し・清書", () => {
  it("書き足した資料の引用をリンクにし、References に行を足す（2 度目は増やさない）", () => {
    const source = { id: "pdf:p1", title: "論文.pdf" };
    const once = mergeIntoWikiDocument(build("本文[[20150514]]。"), output("追記[[論文]]。"), "pdf:p1", null, [], source);
    expect(bodyMentions(once)).toEqual(["@20150514.docx", "@論文.pdf"]);
    expect(referenceLines(once)).toEqual(["@20150514.docx", "@論文.pdf"]);
    const twice = mergeIntoWikiDocument(once, output("さらに[[論文]]。"), "pdf:p1", null, [], source);
    expect(referenceLines(twice)).toEqual(["@20150514.docx", "@論文.pdf"]);
  });

  it("清書で本文を差し替えても、References にある資料の引用はリンクになる", () => {
    const doc = build("本文[[20150514]]。");
    const page = buildRewrittenPage(doc, [{ heading: "概要", content: "書き直し[[20150514.docx]]。" }], []);
    expect(bodyMentions({ pages: [page] })).toEqual(["@20150514.docx"]);
  });
});

describe("URL の題", () => {
  const url = "https://note.com/a/n/1";
  it("素材の名前がサイト名・URL のままならページの題を使う", () => {
    expect(urlReferenceTitle("note.com", url, "記事の題")).toBe("記事の題");
    expect(urlReferenceTitle(url, url, "記事の題")).toBe("記事の題");
    expect(urlReferenceTitle("付けた名前", url, "記事の題")).toBe("付けた名前");
    expect(urlReferenceTitle("note.com", url, "")).toBe("note.com");
  });
});

/** v0.177.1 までに作られた知見の形: 解決できなかった引用が、題だけの独立した文字の要素で残る */
function oldClaim(content: any[], label = "@20150514.docx", target = "document:d1"): any {
  return {
    version: 6,
    title: "知見",
    source: "ai",
    wikiMeta: { kind: "claim", derivedFromNotes: [target] },
    pages: [
      {
        id: "p",
        title: "知見",
        blocks: [
          { id: "b1", type: "paragraph", props: {}, content, children: [] },
          { id: "h", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "References", styles: {} }], children: [] },
          {
            id: "r1",
            type: "bulletListItem",
            props: {},
            content: [
              { type: "text", text: "Source: ", styles: { bold: true } },
              { type: "text", text: label, styles: { textColor: "blue" } },
            ],
            children: [],
          },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [{ id: "k", sourceBlockId: "r1", targetBlockId: "", targetNoteId: target, type: "reference", layer: "knowledge", createdBy: "ai" }],
      },
    ],
  };
}
const t = (text: string, styles: any = {}) => ({ type: "text", text, styles });

describe("既存ページの修復", () => {
  it("題だけの独立した要素をリンクにし、出典照合の指紋は変えない。2 度目は何もしない", () => {
    const doc = oldClaim([t("観察された。"), t("20150514"), t("。")]);
    const before = claimHashBody(doc);
    repairRawTitleCitations(doc);
    expect(bodyMentions(doc)).toEqual(["@20150514.docx"]);
    expect(doc.pages[0].knowledgeLinks).toHaveLength(2);
    expect(claimHashBody(doc)).toBe(before);
    const once = JSON.stringify(doc);
    repairRawTitleCitations(doc);
    expect(JSON.stringify(doc)).toBe(once);
  });

  it("角括弧で囲んだ題をリンクにする。Markdown のリンクには触らない", () => {
    const doc = oldClaim([t("示された（[20150514]）。【20150514】によれば [20150514](https://example.com)。")]);
    const before = claimHashBody(doc);
    repairRawTitleCitations(doc);
    expect(bodyMentions(doc)).toEqual(["@20150514.docx", "@20150514.docx"]);
    expect(claimHashBody(doc)).toBe(before);
  });

  it("地の文に同じ文字が出てくるだけなら触らない（文の途中・段落全体・書式つき）", () => {
    for (const content of [[t("20150514 に測った。")], [t("20150514")], [t("実験 "), t("20150514", { bold: true })]]) {
      const doc = oldClaim(content);
      const json = JSON.stringify(doc);
      repairRawTitleCitations(doc);
      expect(JSON.stringify(doc)).toBe(json);
    }
  });

  it("ページ自身と同じ題は引用とみなさない", () => {
    const doc = oldClaim([t("本文"), t("知見")], "@知見");
    const json = JSON.stringify(doc);
    repairRawTitleCitations(doc);
    expect(JSON.stringify(doc)).toBe(json);
  });

  describe("References がサイト名のままの URL", () => {
    const URL_ID = "url:https://note.com/a/n/1";
    it("壊れた引用の題で References も直す", () => {
      const doc = oldClaim([t("[[第三部] 題｜書き手] では述べている。")], "@note.com", URL_ID);
      const before = claimHashBody(doc);
      repairRawTitleCitations(doc);
      expect(bodyMentions(doc)).toEqual(["@[第三部] 題｜書き手"]);
      expect(referenceLines(doc)).toEqual(["@[第三部] 題｜書き手"]);
      expect(claimHashBody(doc)).toBe(before);
    });

    it("題の候補が 2 種類あるときは直さない", () => {
      const doc = oldClaim([t("[[第一部] 題] と [[第二部] 題] では。")], "@note.com", URL_ID);
      const json = JSON.stringify(doc);
      repairRawTitleCitations(doc);
      expect(JSON.stringify(doc)).toBe(json);
    });
  });
});
