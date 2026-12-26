// 直す前の題や名前の控えを、いまのノートに合わせる決まり。共有の口を通した試験は shared-scope.test.ts
import { describe, expect, it } from "vitest";

import type { GraphiumDocument } from "../../lib/document-types";
import { buildProvNoteDocument } from "../url-to-prov/prov-note-builder";
import { withCurrentNames } from "./current-names";
import type { KnownTargets } from "./gone-links";

const text = (t: string) => ({ type: "text", text: t, styles: {} });
const p = (id: string, ...content: unknown[]) => ({ id, type: "paragraph", props: {}, content, children: [] });
const docWith = (more: object = {}, page: object = {}) =>
  ({
    version: 6,
    title: "いまの題",
    pages: [{ id: "p1", title: "いまの題", blocks: [p("b1", text("本文"))], labels: {}, provLinks: [], knowledgeLinks: [], ...page }],
    ...more,
  }) as unknown as GraphiumDocument;

/** 渡した文書が書き換えられていないことも見る */
const named = (doc: GraphiumDocument, known?: KnownTargets) => {
  const before = structuredClone(doc);
  const next = withCurrentNames(doc, known);
  expect(doc).toEqual(before);
  return next;
};

describe("ページの題", () => {
  it("横のパネルで題を直したノートでも、直す前の題を残さない", () => {
    expect(named(docWith({}, { title: "直す前の題" })).pages[0].title).toBe("いまの題");
    expect(named(docWith({ title: "" }, { title: "直す前の題" })).pages[0].title).toBe("");
  });

  it("2 ページ目からの題は、そのページのもの", () => {
    const pages = [...docWith().pages, { ...docWith().pages[0], title: "別のページ" }];
    const doc = docWith({ pages });
    expect(named(doc)).toBe(doc);
  });
});

describe("つないだ相手のノートの題", () => {
  const link = (targetNoteId: string, targetNoteTitle?: string) => ({ id: targetNoteId, sourceBlockId: "b1", targetNoteId, targetNoteTitle, type: "used" });
  const known = { noteIndex: { notes: [{ noteId: "a", title: "いまの名前" }, { noteId: "untitled", title: "" }] } } as unknown as KnownTargets;

  it("相手のいまの題に替える。見つからない相手・題の控えの無いリンクは変えない", () => {
    for (const field of ["provLinks", "knowledgeLinks", "links"] as const) {
      const links = [link("a", "前の名前"), link("a", "いまの名前"), link("a"), link("ほかの人のノート", "前の名前"), link("untitled", "前の名前")];
      const next = named(docWith({}, { [field]: links }), known).pages[0][field]!;
      expect(next.map((l) => l.targetNoteTitle)).toEqual(["いまの名前", "いまの名前", undefined, "前の名前", "前の名前"]);
      expect(next[1]).toBe(links[1]);
    }
  });

  it("一覧が無ければ変えない", () => {
    const doc = docWith({}, { provLinks: [link("a", "前の名前")] });
    expect(named(doc)).toBe(doc);
    expect(named(doc, { noteIndex: null })).toBe(doc);
  });
});

describe("取り込み元の名前", () => {
  const FIELDS = ["sourceTitle", "sourcePdfName", "sourceDocumentName"] as const;

  it("本文か題に見えていれば残し、どこにも無ければ欄ごと落とす", () => {
    for (const field of FIELDS) {
      const source = { [field]: "顧客A の報告書.pdf", sourceUrl: "https://example.com/a", sourcePdfFileId: "f1" };
      const gone = named(docWith(source));
      expect(field in gone).toBe(false);
      expect([gone.sourceUrl, gone.sourcePdfFileId]).toEqual(["https://example.com/a", "f1"]);
      const inTitle = docWith({ ...source, title: "顧客A の報告書.pdf の要約" }, { title: "顧客A の報告書.pdf の要約" });
      expect(named(inTitle)).toBe(inTitle);
      // リンクの文字・表のセル・入れ子の中も「見えている」に数える
      const name = text("Source: 顧客A の報告書.pdf");
      const cell = { type: "tableCell", props: {}, content: [name] };
      const blocks = [
        p("b1", { type: "link", href: "https://example.com/a", content: [name] }),
        { id: "t", type: "table", props: {}, content: { type: "tableContent", rows: [{ cells: [cell] }] }, children: [] },
        { ...p("outer", text("外")), children: [p("inner", name)] },
      ];
      for (const block of blocks) {
        const doc = docWith(source, { blocks: [block] });
        expect(named(doc)).toBe(doc);
      }
    }
  });

  it("空白の数と、濁点の持ち方の違いは同じ名前とみなす", () => {
    const doc = docWith({ sourceTitle: " ガラスの\n 転移  " }, { blocks: [p("b1", text("Source: カ\u3099ラスの 転移"))] });
    expect(named(doc)).toBe(doc);
  });

  it("一部だけを直した名前は、直す前の控えを残さない", () => {
    const doc = docWith({ sourceTitle: "顧客A の報告書" }, { blocks: [p("b1", text("Source: 顧客 の報告書"))] });
    expect("sourceTitle" in named(doc)).toBe(false);
  });

  it("取り込んだままのノートは、URL・PDF・文書のどれでも変わらない", () => {
    const sources = [{ sourceUrl: "https://example.com/a" }, { sourcePdfFileId: "f1" }, { sourceDocumentFileId: "f2" }];
    for (const source of sources) {
      const doc = buildProvNoteDocument({
        title: "手順",
        sourceTitle: "A *long*  title — with [marks]_and_ spaces ",
        sourceFetchedAt: "2026-01-01T00:00:00.000Z",
        blocks: [{ blockType: "paragraph", text: "本文" }],
        ...source,
      });
      expect(named(doc)).toBe(doc);
    }
  });
});

it("合わせるものが無ければ同じ参照を返す。形の崩れた文書でも投げない", () => {
  const doc = docWith();
  expect(named(doc)).toBe(doc);
  const broken = [{}, { pages: null }, { pages: [] }, { pages: [null, "x", {}], sourceTitle: "x" }, { pages: [{ blocks: "x", provLinks: "x", links: [null] }], sourceTitle: "x", title: 1 }];
  for (const value of broken) expect(() => withCurrentNames(value as unknown as GraphiumDocument)).not.toThrow();
});
