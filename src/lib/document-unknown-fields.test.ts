// 保存で「アプリが知らない欄」を消さないための部品のテスト

import { describe, it, expect } from "vitest";
import {
  carryUnknownFields,
  carryUnknownSkillMetaFields,
  hasUnknownParts,
  overlayUnknownFields,
  unknownDocumentFields,
  unknownPageFields,
  unknownSkillMetaFields,
  withoutUnknownFields,
} from "./document-unknown-fields";
import type { GraphiumDocument, SkillMeta } from "./document-types";
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "./document-version";
import { FUTURE_VERSION, lostFutureFields, withFutureFields } from "./document-unknown-fields.test-helpers";

/** エディタが組み立てる形（知っている欄だけ。値の無い欄は undefined で持つ） */
function built(over?: Record<string, unknown>): GraphiumDocument {
  return {
    version: BASE_DOCUMENT_VERSION,
    title: "ノート",
    pages: [
      {
        id: "main",
        title: "ノート",
        blocks: [{ id: "b1", type: "paragraph", content: [], children: [] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
        tableMeta: undefined,
      },
    ],
    noteLinks: undefined,
    createdAt: "2026-12-01T00:00:00.000Z",
    modifiedAt: "2026-12-03T00:00:00.000Z",
    ...over,
  } as GraphiumDocument;
}

/** 保存先から読み込んだ形。over でノートの直下、page でページの直下に欄を足す */
function loaded(over?: Record<string, unknown>, page?: Record<string, unknown>, restPages: unknown[] = []): GraphiumDocument {
  return {
    version: BASE_DOCUMENT_VERSION,
    title: "ノート",
    pages: [
      {
        id: "main",
        title: "ノート",
        blocks: [{ id: "b1", type: "paragraph", content: [], children: [] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
        ...page,
      },
      ...restPages,
    ],
    createdAt: "2026-12-01T00:00:00.000Z",
    modifiedAt: "2026-12-02T00:00:00.000Z",
    ...over,
  } as unknown as GraphiumDocument;
}

describe("unknownDocumentFields / unknownPageFields", () => {
  it("知っている欄だけのノートからは、何も取り出さない", () => {
    const doc = loaded({ noteLinks: [], noteContexts: ["a"], kind: "note", sharedRef: { id: "s" }, paperSize: "a4" });
    expect(unknownDocumentFields(doc)).toEqual({});
    expect(unknownPageFields(doc.pages[0])).toEqual({});
  });

  it("知らない欄だけを取り出す（値はそのまま）", () => {
    const relations = [{ type: "derivedFrom", to: { note: "n1" } }];
    const doc = loaded({ relations, deletedAt: "2026-12-03T00:00:00.000Z" }, { rowNotes: { row_1: "n2" } });
    expect(unknownDocumentFields(doc)).toEqual({ relations, deletedAt: "2026-12-03T00:00:00.000Z" });
    expect(unknownDocumentFields(doc).relations).toBe(relations);
    expect(unknownPageFields(doc.pages[0])).toEqual({ rowNotes: { row_1: "n2" } });
  });

  it("廃止して書かなくなったページの欄は、知っている欄として扱う（取り出さない）", () => {
    const page = { links: [], indexTables: {}, logTables: {}, highlights: [], derivedFromPageId: "p", derivedFromBlockId: "b" };
    expect(unknownPageFields(loaded(undefined, page).pages[0])).toEqual({});
  });

  it("オブジェクトでないもの・配列からは何も取り出さない", () => {
    for (const v of [null, undefined, "x", 1, true, [{ future: 1 }]]) {
      expect(unknownDocumentFields(v)).toEqual({});
      expect(unknownPageFields(v)).toEqual({});
    }
  });

  it("__proto__ という名前の欄は取り出さない", () => {
    const doc = JSON.parse('{"version":6,"title":"t","pages":[],"__proto__":{"polluted":true},"future":1}');
    expect(Object.keys(unknownDocumentFields(doc))).toEqual(["future"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("unknownSkillMetaFields / carryUnknownSkillMetaFields（skillMeta の直下）", () => {
  /** 既定から作り直した skillMeta（知っている欄をすべて持つ） */
  const builtMeta = (): SkillMeta => ({
    description: "既定の説明",
    availableForIngest: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    systemSkillId: "default-voice-ja",
    language: "ja",
    systemSkillVersion: 2,
    defaultPromptHash: "new-hash",
  });
  /** 置き換える前の skillMeta。over で知らない欄を足す */
  const loadedMeta = (over?: Record<string, unknown>): SkillMeta =>
    ({
      description: "利用者が変えた説明",
      availableForIngest: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      systemSkillId: "default-voice-ja",
      language: "ja",
      systemSkillVersion: 1,
      defaultPromptHash: "old-hash",
      ...over,
    }) as SkillMeta;

  it("知っている欄だけの skillMeta からは、何も取り出さない", () => {
    expect(unknownSkillMetaFields(loadedMeta())).toEqual({});
  });

  it("知らない欄だけを取り出す（値はそのまま）", () => {
    const scope = { appliesTo: ["chat"] };
    expect(unknownSkillMetaFields(loadedMeta({ futureScope: scope, futurePinned: true }))).toEqual({
      futureScope: scope,
      futurePinned: true,
    });
    expect(unknownSkillMetaFields(loadedMeta({ futureScope: scope })).futureScope).toBe(scope);
  });

  it("オブジェクトでないもの・配列からは何も取り出さない。__proto__ という名前の欄も取り出さない", () => {
    for (const v of [null, undefined, "x", 1, true, [{ future: 1 }]]) {
      expect(unknownSkillMetaFields(v)).toEqual({});
    }
    const meta = JSON.parse('{"description":"d","__proto__":{"polluted":true},"future":1}');
    expect(Object.keys(unknownSkillMetaFields(meta))).toEqual(["future"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("写すものが無ければ、作り直した skillMeta をそのまま返す（同じ参照）", () => {
    const b = builtMeta();
    expect(carryUnknownSkillMetaFields(b, loadedMeta())).toBe(b);
    expect(carryUnknownSkillMetaFields(b, undefined)).toBe(b);
    expect(carryUnknownSkillMetaFields(b, null)).toBe(b);
  });

  it("知らない欄だけを写す。知っている欄は、作り直した値のまま", () => {
    const b = builtMeta();
    const next = carryUnknownSkillMetaFields(b, loadedMeta({ futurePinned: true }));
    expect(next).toEqual({ ...b, futurePinned: true });
    expect(next).not.toBe(b);
  });

  it("作り直した側が同じ名前の欄を持っていれば、上書きしない", () => {
    const b = { ...builtMeta(), futurePinned: false } as SkillMeta;
    expect(carryUnknownSkillMetaFields(b, loadedMeta({ futurePinned: true }))).toBe(b);
  });

  it("入力を書き換えない", () => {
    const b = builtMeta();
    const l = loadedMeta({ futurePinned: true });
    const before = JSON.stringify([b, l]);
    carryUnknownSkillMetaFields(b, l);
    expect(JSON.stringify([b, l])).toBe(before);
  });
});

describe("carryUnknownFields", () => {
  it("読み込んだノートが無ければ、組み立てたノートをそのまま返す", () => {
    const b = built();
    expect(carryUnknownFields(b, null)).toBe(b);
    expect(carryUnknownFields(b, undefined)).toBe(b);
  });

  it("知らない欄が無ければ、組み立てたノートをそのまま返す（同じ参照）", () => {
    const b = built();
    expect(carryUnknownFields(b, loaded({ noteLinks: [{ targetNoteId: "n", sourceBlockId: "b1", type: "derived_from" }] }))).toBe(b);
  });

  it("ノートの直下の知らない欄を写す", () => {
    const b = built();
    const out = carryUnknownFields(b, loaded({ relations: [{ type: "x" }], deletedAt: "2026-12-03T00:00:00.000Z" }));
    expect(out).toMatchObject({ relations: [{ type: "x" }], deletedAt: "2026-12-03T00:00:00.000Z" });
    // 組み立てた値はそのまま
    expect(out.title).toBe(b.title);
    expect(out.modifiedAt).toBe(b.modifiedAt);
    expect(out.pages[0]).toBe(b.pages[0]);
  });

  it("先頭ページの直下の知らない欄を写す（ページの ID が違っていても先頭どうしで写す）", () => {
    const b = built();
    const out = carryUnknownFields(b, loaded(undefined, { id: "p1", rowNotes: { row_1: "n2" } }));
    expect(out.pages).toHaveLength(1);
    expect(out.pages[0]).toMatchObject({ id: "main", rowNotes: { row_1: "n2" } });
    expect(out.pages[0].blocks).toBe(b.pages[0].blocks);
  });

  it("知っている欄は、読み込んだ側から写さない（組み立てで値を省いた欄は、省いたまま）", () => {
    const b = built();
    const out = carryUnknownFields(
      b,
      loaded(
        { noteLinks: [{ targetNoteId: "n", sourceBlockId: "b1", type: "derived_from" }], chats: [{ id: "c" }], future: 1 },
        { tableMeta: { t1: { caption: "表" } }, highlights: [{ id: "h" }], links: [{ id: "l" }], future: 2 },
      ),
    );
    expect(out.noteLinks).toBeUndefined();
    expect(out.chats).toBeUndefined();
    expect(out.pages[0].tableMeta).toBeUndefined();
    expect(out.pages[0]).not.toHaveProperty("highlights");
    expect(out.pages[0]).not.toHaveProperty("links");
    expect(out).toMatchObject({ future: 1 });
    expect(out.pages[0]).toMatchObject({ future: 2 });
  });

  it("2 ページ目以降は、そのまま残す", () => {
    const second = { id: "p2", title: "2 枚目", blocks: [{ id: "x" }], labels: {}, provLinks: [], knowledgeLinks: [], future: true };
    const third = { id: "p3", title: "3 枚目", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] };
    const b = built();
    const out = carryUnknownFields(b, loaded(undefined, undefined, [second, third]));
    expect(out.pages).toHaveLength(3);
    expect(out.pages[0]).toBe(b.pages[0]);
    expect(out.pages[1]).toBe(second);
    expect(out.pages[2]).toBe(third);
  });

  it("2 ページ目以降を写すときは、先頭ページの ID も読み込んだまま保つ（ほかのページからの参照を切らず、ID も重ねない）", () => {
    // 2 ページ目が先頭ページを ID で指し、しかも自分の ID がエディタの決まった ID と同じ
    const second = { id: "main", title: "2 枚目", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [], derivedFromPageId: "p1" };
    const b = built();
    const out = carryUnknownFields(b, loaded(undefined, { id: "p1" }, [second]));
    expect(out.pages.map((p) => p.id)).toEqual(["p1", "main"]);
    // 先頭ページの中身は組み立てた値のまま
    expect(out.pages[0].blocks).toBe(b.pages[0].blocks);
    expect(out.pages[0].title).toBe(b.pages[0].title);
    expect(out.pages[1]).toBe(second);
    expect(b.pages[0].id).toBe("main");
  });

  it("1 ページのノートでは、先頭ページの ID は組み立てた値のまま（今までどおり）", () => {
    const b = built();
    expect(carryUnknownFields(b, loaded(undefined, { id: "p1" }))).toBe(b);
    const out = carryUnknownFields(b, loaded(undefined, { id: "p1", rowNotes: {} }));
    expect(out.pages[0].id).toBe("main");
  });

  it("版の番号がこの版より新しいノートは、番号を下げない", () => {
    const b = built();
    const out = carryUnknownFields(b, loaded({ version: MAX_DOCUMENT_VERSION + 1 }));
    expect(out.version).toBe(MAX_DOCUMENT_VERSION + 1);
    // ほかは組み立てた値のまま
    expect(out.title).toBe(b.title);
    expect(out.modifiedAt).toBe(b.modifiedAt);
    expect(out.pages[0]).toBe(b.pages[0]);
    expect(b.version).toBe(BASE_DOCUMENT_VERSION);
  });

  it("読み込んだ番号が 7（上限）で、組んだ番号が 6 なら 6（持ち越さない。番号は書くときに本文から付け直す）", () => {
    const b = built();
    const out = carryUnknownFields(b, loaded({ version: MAX_DOCUMENT_VERSION }));
    expect(out).toBe(b);
    expect(out.version).toBe(BASE_DOCUMENT_VERSION);
  });

  it("読み込んだ番号が 8（上限より新しい）なら 8 を持ち越す", () => {
    const out = carryUnknownFields(built(), loaded({ version: MAX_DOCUMENT_VERSION + 1 }));
    expect(out.version).toBe(MAX_DOCUMENT_VERSION + 1);
  });

  it("版の番号が同じ・古い・数でないときは、組み立てた番号のまま（同じ参照を返す）", () => {
    for (const version of [BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION, 5, 2, 1, undefined, null, "7", NaN, Infinity, { n: 7 }]) {
      const b = built();
      expect(carryUnknownFields(b, loaded({ version }))).toBe(b);
    }
  });

  it("組み立てた側がすでに複数ページを持つときは、ページを足さない", () => {
    const b = built();
    const two = { ...b, pages: [b.pages[0], { ...b.pages[0], id: "second" }] } as GraphiumDocument;
    const out = carryUnknownFields(two, loaded({ future: 1 }, undefined, [{ id: "p2" }]));
    expect(out.pages).toHaveLength(2);
    expect(out).toMatchObject({ future: 1 });
  });

  it("組み立てた側がすでに持っている知らない欄は、上書きしない（SidePeek は読み込んだノートを広げて組む）", () => {
    const b = { ...built(), future: "組み立てた値" } as unknown as GraphiumDocument;
    const withPageField = {
      ...b,
      pages: [{ ...b.pages[0], pageFuture: "組み立てた値" }],
    } as unknown as GraphiumDocument;
    const out = carryUnknownFields(
      withPageField,
      loaded({ future: "読み込んだ値", other: 1 }, { pageFuture: "読み込んだ値", pageOther: 2 }),
    );
    expect(out).toMatchObject({ future: "組み立てた値", other: 1 });
    expect(out.pages[0]).toMatchObject({ pageFuture: "組み立てた値", pageOther: 2 });
  });

  it("知らない欄はすでに持っていて、2 ページ目だけが足りないとき、2 ページ目だけを足す", () => {
    const second = { id: "p2", title: "2 枚目", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] };
    const l = loaded({ future: 1 }, { pageFuture: 2 }, [second]);
    // SidePeek の組み立て: 読み込んだノートを広げ、先頭ページだけを組み直す
    const b = { ...l, pages: [{ ...l.pages[0], blocks: [] }], modifiedAt: "2026-12-03T00:00:00.000Z" } as GraphiumDocument;
    const out = carryUnknownFields(b, l);
    expect(out.pages).toHaveLength(2);
    expect(out.pages[0]).toBe(b.pages[0]);
    expect(out.pages[1]).toBe(second);
    expect(out).toMatchObject({ future: 1, modifiedAt: "2026-12-03T00:00:00.000Z" });
  });

  it("入力を書き換えない", () => {
    const b = built();
    const l = loaded({ future: { a: 1 } }, { future: [1] }, [{ id: "p2" }]);
    const beforeBuilt = JSON.stringify(b);
    const beforeLoaded = JSON.stringify(l);
    carryUnknownFields(b, l);
    expect(JSON.stringify(b)).toBe(beforeBuilt);
    expect(JSON.stringify(l)).toBe(beforeLoaded);
  });

  it("写したノートは JSON にして読み戻しても、知らない欄を保つ", () => {
    const l = loaded({ relations: [{ type: "x", to: { note: "n" } }] }, { rowNotes: { row_1: "n2" } }, [{ id: "p2", blocks: [] }]);
    const out = JSON.parse(JSON.stringify(carryUnknownFields(built(), l)));
    expect(out.relations).toEqual([{ type: "x", to: { note: "n" } }]);
    expect(out.pages[0].rowNotes).toEqual({ row_1: "n2" });
    expect(out.pages[1]).toEqual({ id: "p2", blocks: [] });
  });
});

describe("withoutUnknownFields（手元の外へ出す写し）", () => {
  it("知らない欄も 2 ページ目も無ければ、そのまま返す（同じ参照）", () => {
    const doc = loaded({ noteLinks: [], noteContexts: ["a"], chats: [], sharedRef: { id: "s" } }, { tableMeta: {}, memoQuotes: {} });
    expect(withoutUnknownFields(doc)).toBe(doc);
  });

  it("ノートの直下・先頭ページの直下の知らない欄を外す。知っている欄はそのまま", () => {
    const doc = loaded(
      { relations: [{ type: "x" }], noteContexts: ["a"], chats: [{ id: "c" }] },
      { rowNotes: { row_1: "n2" }, tableMeta: { t1: { caption: "表" } } },
    );
    const out = withoutUnknownFields(doc);
    expect(out).not.toHaveProperty("relations");
    expect(out.pages[0]).not.toHaveProperty("rowNotes");
    expect(out.noteContexts).toBe(doc.noteContexts);
    expect(out.chats).toBe(doc.chats);
    expect(out.pages[0].blocks).toBe(doc.pages[0].blocks);
    expect(out.pages[0].tableMeta).toBe(doc.pages[0].tableMeta);
    expect(Object.keys(out).sort()).toEqual(Object.keys(doc).filter((k) => k !== "relations").sort());
  });

  it("2 ページ目以降を外す（先頭ページに知らない欄が無ければ、先頭ページは同じ参照）", () => {
    const doc = loaded(undefined, undefined, [{ id: "p2", blocks: [{ id: "x" }] }, { id: "p3", blocks: [] }]);
    const out = withoutUnknownFields(doc);
    expect(out.pages).toHaveLength(1);
    expect(out.pages[0]).toBe(doc.pages[0]);
  });

  it("入力を書き換えない", () => {
    const doc = loaded({ future: { a: 1 } }, { future: [1] }, [{ id: "p2" }]);
    const before = JSON.stringify(doc);
    withoutUnknownFields(doc);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("__proto__ という名前の欄も外す", () => {
    const doc = JSON.parse(
      '{"version":6,"title":"t","pages":[{"id":"main","title":"t","blocks":[],"labels":{},"provLinks":[],"knowledgeLinks":[],"__proto__":{"x":1}}],"__proto__":{"polluted":true},"createdAt":"a","modifiedAt":"b"}',
    ) as GraphiumDocument;
    const out = withoutUnknownFields(doc);
    expect(Object.keys(out).sort()).toEqual(["createdAt", "modifiedAt", "pages", "title", "version"]);
    expect(Object.keys(out.pages[0]).sort()).toEqual(["blocks", "id", "knowledgeLinks", "labels", "provLinks", "title"]);
    expect(JSON.stringify(out)).not.toContain("polluted");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("保存で写したもの（carryUnknownFields）を、外へ出す写しではすべて外す", () => {
    const l = loaded({ relations: [{ type: "x" }] }, { rowNotes: { row_1: "n2" } }, [{ id: "p2", blocks: [] }]);
    const saved = carryUnknownFields(built(), l);
    expect(saved).toHaveProperty("relations");
    const out = withoutUnknownFields(saved);
    expect(out).not.toHaveProperty("relations");
    expect(out.pages).toHaveLength(1);
    expect(out.pages[0]).not.toHaveProperty("rowNotes");
    // 知っている欄だけのノートと同じ形になる
    expect(unknownDocumentFields(out)).toEqual({});
    expect(unknownPageFields(out.pages[0])).toEqual({});
  });

  it("版の番号には触れない（この版より新しい番号でも、そのまま）", () => {
    const doc = loaded({ version: MAX_DOCUMENT_VERSION + 1, future: 1 });
    const out = withoutUnknownFields(doc);
    expect(out.version).toBe(MAX_DOCUMENT_VERSION + 1);
    expect(out).not.toHaveProperty("future");
  });

  it("ページが無い・形が違うノートでも落ちない", () => {
    const noPages = { version: 6, title: "t", future: 1 } as unknown as GraphiumDocument;
    expect(withoutUnknownFields(noPages)).toEqual({ version: 6, title: "t" });
    const emptyPages = { version: 6, title: "t", pages: [] } as unknown as GraphiumDocument;
    expect(withoutUnknownFields(emptyPages)).toBe(emptyPages);
    const oddPage = { version: 6, title: "t", pages: ["x", { id: "p2" }] } as unknown as GraphiumDocument;
    expect(withoutUnknownFields(oddPage).pages).toEqual(["x"]);
    expect(withoutUnknownFields(null as unknown as GraphiumDocument)).toBeNull();
  });
});

describe("見本（withFutureFields / lostFutureFields。既存の文書を書き直す経路のテストが使う）", () => {
  const wiki = (): GraphiumDocument =>
    loaded({ wikiMeta: { kind: "claim", derivedFromNotes: [], derivedFromChats: [] } });

  it("足したものがすべて残っていれば、欠けは無い（JSON にして読み戻しても）", () => {
    const seeded = withFutureFields(wiki());
    expect(seeded.version).toBe(FUTURE_VERSION);
    expect(seeded.pages).toHaveLength(3);
    expect(lostFutureFields(seeded, seeded)).toEqual([]);
    expect(lostFutureFields(JSON.parse(JSON.stringify(seeded)), seeded)).toEqual([]);
  });

  it("欠けたものを、種類ごとに名前で返す", () => {
    const seeded = withFutureFields(wiki());
    const as = (v: unknown) => v as unknown as GraphiumDocument;
    const { futureFlag: _dropped, ...withoutDocField } = seeded as unknown as Record<string, unknown>;

    expect(lostFutureFields(as(withoutDocField), seeded)).toEqual(["(a) 文書の直下: futureFlag"]);
    expect(lostFutureFields(as({ ...seeded, wikiMeta: { kind: "claim" } }), seeded)).toEqual([
      "(a') wikiMeta の直下: futureReview",
    ]);
    expect(lostFutureFields(as({ ...seeded, pages: [{ id: "main" }, ...seeded.pages.slice(1)] }), seeded)).toEqual([
      "(b) 先頭ページの直下: futureRowNotes",
    ]);
    expect(lostFutureFields({ ...seeded, pages: [seeded.pages[0]] }, seeded)).toEqual(["(c) 2 ページ目以降"]);
    expect(lostFutureFields({ ...seeded, version: BASE_DOCUMENT_VERSION }, seeded)).toEqual(["(d) 新しい版の番号"]);
  });

  it("2 ページ目以降は、順番や中身が変わっても欠けと見なす", () => {
    const seeded = withFutureFields(wiki());
    const [first, second, third] = seeded.pages;
    expect(lostFutureFields({ ...seeded, pages: [first, third, second] }, seeded)).toEqual(["(c) 2 ページ目以降"]);
    expect(lostFutureFields({ ...seeded, pages: [first, { ...second, blocks: [] }, third] }, seeded)).toEqual([
      "(c) 2 ページ目以降",
    ]);
  });

  it("先頭ページの ID が変わっていれば、欠けと見なす（2 ページ目以降が ID で指していることがある）", () => {
    const seeded = withFutureFields(wiki());
    const [first, ...rest] = seeded.pages;
    expect(lostFutureFields({ ...seeded, pages: [{ ...first, id: "renamed" }, ...rest] }, seeded)).toEqual([
      "(c) 先頭ページの ID",
    ]);
  });

  it("wikiMeta の無い文書には (a') を足さず、検査もしない", () => {
    const seeded = withFutureFields(loaded());
    expect(seeded.wikiMeta).toBeUndefined();
    expect(lostFutureFields(seeded, seeded)).toEqual([]);
  });

  it("skillMeta を持つ文書には (a'') を足し、欠ければ名前で返す。無い文書には足さず、検査もしない", () => {
    const skill = (): GraphiumDocument =>
      loaded({
        source: "skill",
        skillMeta: { description: "説明", availableForIngest: true, createdAt: "2026-12-01T00:00:00.000Z" },
      });
    const seeded = withFutureFields(skill());
    expect(seeded.skillMeta).toMatchObject({ description: "説明", futureScope: { appliesTo: ["ingest", "chat"] } });
    expect(lostFutureFields(seeded, seeded)).toEqual([]);
    expect(lostFutureFields(JSON.parse(JSON.stringify(seeded)), seeded)).toEqual([]);
    expect(lostFutureFields({ ...seeded, skillMeta: skill().skillMeta }, seeded)).toEqual([
      "(a'') skillMeta の直下: futureScope",
    ]);

    expect(withFutureFields(loaded()).skillMeta).toBeUndefined();
    expect(withFutureFields(wiki()).skillMeta).toBeUndefined();
  });

  it("元の文書は書き換えない。複数ページの文書には使えない", () => {
    const doc = wiki();
    const before = JSON.stringify(doc);
    const seeded = withFutureFields(doc);
    expect(JSON.stringify(doc)).toBe(before);
    expect(() => withFutureFields(seeded)).toThrow();
  });

  it("メインエディタの保存（carryUnknownFields）は、見本に足したものを残す", () => {
    const seeded = withFutureFields(loaded());
    expect(lostFutureFields(carryUnknownFields(built(), seeded), seeded)).toEqual([]);
  });

  it("外へ出す写し（withoutUnknownFields）は、知らない欄と 2 ページ目以降を外す。版の番号は変えない", () => {
    const seeded = withFutureFields(loaded());
    expect(lostFutureFields(withoutUnknownFields(seeded), seeded)).toEqual([
      "(a) 文書の直下: futureRelations",
      "(a) 文書の直下: futureFlag",
      "(b) 先頭ページの直下: futureRowNotes",
      "(c) 2 ページ目以降",
    ]);
  });
});

describe("hasUnknownParts", () => {
  it("知らないものが無ければ false", () => {
    expect(hasUnknownParts(built())).toBe(false);
    expect(hasUnknownParts(null)).toBe(false);
    expect(hasUnknownParts("x")).toBe(false);
  });

  it("文書の直下の知らない欄", () => {
    expect(hasUnknownParts({ ...built(), futureFlag: true })).toBe(true);
  });

  it("先頭ページの直下の知らない欄", () => {
    const doc = built();
    expect(hasUnknownParts({ ...doc, pages: [{ ...doc.pages[0], futureRowNotes: {} }] })).toBe(true);
  });

  it("2 ページ目以降", () => {
    const doc = built();
    expect(hasUnknownParts({ ...doc, pages: [doc.pages[0], { ...doc.pages[0], id: "p2" }] })).toBe(true);
  });

  it("wikiMeta・skillMeta の直下の知らない欄", () => {
    expect(hasUnknownParts({ ...built(), wikiMeta: { kind: "atom", futureReview: 1 } })).toBe(true);
    expect(hasUnknownParts({ ...built(), wikiMeta: { kind: "atom" } })).toBe(false);
    expect(hasUnknownParts({ ...built(), skillMeta: { description: "d", futureScope: 1 } })).toBe(true);
    expect(hasUnknownParts({ ...built(), skillMeta: { description: "d" } })).toBe(false);
  });
});

describe("overlayUnknownFields", () => {
  const base = (): GraphiumDocument => built();
  const clonePage = (id: string) => ({ ...built().pages[0], id });

  it("知らないものが無い current なら base をそのまま返す（同じ参照）", () => {
    const b = base();
    expect(overlayUnknownFields(b, built())).toBe(b);
    expect(overlayUnknownFields(b, null)).toBe(b);
    expect(overlayUnknownFields(b, "x" as unknown as GraphiumDocument)).toBe(b);
  });

  it("current の知らない欄が残り、同じ名前なら current の値が勝つ", () => {
    const b = { ...base(), futureFlag: false, onlyInBase: 1 } as unknown as GraphiumDocument;
    const current = { ...built(), futureFlag: true, futureX: 2 } as unknown as GraphiumDocument;
    const out = overlayUnknownFields(b, current) as unknown as Record<string, unknown>;
    expect(out.futureFlag).toBe(true);
    expect(out.futureX).toBe(2);
    expect(out.onlyInBase).toBe(1);
  });

  it("先頭ページの知らない欄も current が勝ち、base だけのものは残る", () => {
    const b = base();
    b.pages = [{ ...b.pages[0], fa: "base", fb: "base-only" } as never];
    const c = built();
    c.pages = [{ ...c.pages[0], fa: "cur", fc: "cur-only" } as never];
    const out = overlayUnknownFields(b, c).pages[0] as unknown as Record<string, unknown>;
    expect(out.fa).toBe("cur");
    expect(out.fb).toBe("base-only");
    expect(out.fc).toBe("cur-only");
  });

  it("current の 2 ページ目以降を使い、先頭ページの id も current のものにする", () => {
    const b = base();
    b.pages = [{ ...b.pages[0], id: "base-first" }, clonePage("base-2")];
    const c = built();
    c.pages = [{ ...c.pages[0], id: "cur-first" }, clonePage("cur-2"), clonePage("cur-3")];
    const out = overlayUnknownFields(b, c);
    expect(out.pages.map((p) => p.id)).toEqual(["cur-first", "cur-2", "cur-3"]);
    expect(out.pages[0].blocks).toEqual(b.pages[0].blocks);
  });

  it("current に 2 ページ目以降が無ければ base のページの並びのまま（id も変えない）", () => {
    const b = base();
    b.pages = [{ ...b.pages[0], id: "base-first" }, clonePage("base-2")];
    const c = { ...built(), futureFlag: true } as unknown as GraphiumDocument;
    const out = overlayUnknownFields(b, c);
    expect(out.pages.map((p) => p.id)).toEqual(["base-first", "base-2"]);
  });

  it("current の先頭ページの id が文字列でなければ base の id のまま", () => {
    const b = base();
    const c = built();
    c.pages = [{ ...c.pages[0], id: 5 as unknown as string }, clonePage("cur-2")];
    expect(overlayUnknownFields(b, c).pages[0].id).toBe("main");
  });

  it("base に先頭ページが無ければページは触らない", () => {
    const b = { ...base(), pages: [] } as GraphiumDocument;
    const c = { ...built(), futureFlag: true } as unknown as GraphiumDocument;
    expect(overlayUnknownFields(b, c).pages).toEqual([]);
  });

  it("wikiMeta・skillMeta は両方にあるときだけ重ねる", () => {
    const wiki = { kind: "atom", futureReview: "cur" };
    const skill = { description: "d", futureScope: "cur" };
    const both = overlayUnknownFields(
      { ...base(), wikiMeta: { kind: "atom", futureReview: "base", baseOnly: 1 }, skillMeta: { description: "x" } } as unknown as GraphiumDocument,
      { ...built(), wikiMeta: wiki, skillMeta: skill } as unknown as GraphiumDocument,
    ) as unknown as Record<string, Record<string, unknown>>;
    expect(both.wikiMeta.futureReview).toBe("cur");
    expect(both.wikiMeta.baseOnly).toBe(1);
    expect(both.skillMeta.futureScope).toBe("cur");
    expect(both.skillMeta.description).toBe("x");

    // base に無いときは足さない
    const none = overlayUnknownFields(
      base(),
      { ...built(), wikiMeta: wiki, skillMeta: skill } as unknown as GraphiumDocument,
    ) as unknown as Record<string, unknown>;
    expect(none.wikiMeta).toBeUndefined();
    expect(none.skillMeta).toBeUndefined();
  });

  it("version は触らない", () => {
    const c = { ...built(), version: FUTURE_VERSION, futureFlag: true } as unknown as GraphiumDocument;
    expect(overlayUnknownFields(base(), c).version).toBe(BASE_DOCUMENT_VERSION);
  });

  it("__proto__ という名前の欄は写さない", () => {
    const c = JSON.parse('{"title":"t","pages":[],"futureFlag":1,"__proto__":{"polluted":true}}') as GraphiumDocument;
    const out = overlayUnknownFields(base(), c);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect((out as unknown as Record<string, unknown>).polluted).toBeUndefined();
    expect((out as unknown as Record<string, unknown>).futureFlag).toBe(1);
  });

  it("current は書き換えない・withFutureFields の見本が丸ごと残る", () => {
    const seeded = withFutureFields(built(), { newerVersion: false });
    const copy = JSON.parse(JSON.stringify(seeded));
    const out = overlayUnknownFields(base(), seeded);
    expect(seeded).toEqual(copy);
    expect(lostFutureFields(out, { ...seeded, version: out.version, pages: [{ ...seeded.pages[0], id: "main" }, ...seeded.pages.slice(1)] })).toEqual([]);
  });
});
