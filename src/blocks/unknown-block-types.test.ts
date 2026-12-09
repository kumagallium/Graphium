// 知らない種類のブロックの検出（試作）。D-12 の案 a の下ごしらえ
// いちばん大事なのは「今の版が書くノートを、誤って読むだけにしない」こと
import { describe, expect, it, vi } from "vitest";

// registry は pdf-viewer 経由で react-pdf（canvas 前提）を読み込むので、描画まわりだけモックする（registry.test.ts と同じ）
vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock("../lib/pdfjs-config", () => ({}));

import { defaultBlockSpecs } from "@blocknote/core";
import { buildCorpus, docsOf } from "../test-support/relation-corpus/corpus";
import { CUSTOM_BLOCK_TYPES, KNOWN_BLOCK_TYPES, customBlockEntries, sanitizeBlocksForLoad } from "./registry";
import { displayBlockTypeNames, unknownBlockTypesIn, unknownBlockTypesOf } from "./unknown-block-types";
import { LEVEL_7_BLOCK_TYPES } from "../lib/document-required-level";

const para = (id: string, children: unknown[] = []) => ({ id, type: "paragraph", props: {}, content: [], children });

describe("unknownBlockTypesIn / unknownBlockTypesOf", () => {
  it("知らない種類の名前を、出てきた順・重複なしで返す（子・全ページを歩く）", () => {
    const blocks = [para("a"), { id: "f1", type: "futureBlock", props: {}, children: [{ id: "f2", type: "futureWidget" }, para("b")] }, { id: "f3", type: "futureBlock" }];
    expect(unknownBlockTypesIn(blocks)).toEqual(["futureBlock", "futureWidget"]);
    // 1 ページ目だけを見る（2 ページ目以降はエディタが読まず、保存で読み込んだまま持ち越すので消えない）
    expect(unknownBlockTypesOf({ pages: [{ blocks: [para("a")] }, { blocks: [{ id: "x", type: "later" }] }] })).toEqual([]);
    expect(unknownBlockTypesOf({ pages: [{ blocks: [{ id: "y", type: "first" }] }, { blocks: [{ id: "x", type: "later" }] }] })).toEqual(["first"]);
  });

  it("ブロックの形をしていない要素（null・数・type の無いオブジェクト・type が文字列でない）は数えない", () => {
    expect(unknownBlockTypesIn([null, 5, "x", {}, { id: "n", type: 7 }, { id: "o", type: null }, para("a")])).toEqual([]);
    for (const bad of [null, undefined, 5, "x", {}, { pages: null }, { pages: [null, { blocks: "x" }] }]) expect(unknownBlockTypesOf(bad)).toEqual([]);
  });

  it("読み込みの sanitizeBlocksForLoad が落とすブロックの種類と一致する（種類が文字列のものについて）", () => {
    const blocks = [para("a"), { id: "f1", type: "futureBlock", props: {}, children: [para("kept")] }, { id: "d", type: "divider", props: {} }, { id: "f3", type: "another", props: {} }];
    const kept = new Set<string>();
    const collect = (list: any[]) => { for (const b of list) { kept.add(b.id); collect(b.children ?? []); } };
    collect(sanitizeBlocksForLoad(blocks));
    expect([...kept].sort()).toEqual(["a", "d", "kept"]);
    expect(unknownBlockTypesIn(blocks)).toEqual(["futureBlock", "another"]);
  });
});

describe("displayBlockTypeNames", () => {
  it("名前が空・空白だけの種類も読めるように、引用符で囲んで出す", () => {
    expect(unknownBlockTypesIn([{ id: "e", type: "" }, { id: "f", type: "future" }])).toEqual(["", "future"]);
    expect(displayBlockTypeNames(["", "future", " "])).toBe('"", future, " "');
    expect(displayBlockTypeNames(["a", "b"])).toBe("a, b");
  });
});

describe("今の版のノートを、誤って「知らない種類がある」と判定しない", () => {
  it("登録簿のブロックと BlockNote の標準は、全部知っている種類", () => {
    for (const e of customBlockEntries) expect(KNOWN_BLOCK_TYPES.has(e.type), e.type).toBe(true);
    for (const t of Object.keys(defaultBlockSpecs)) expect(KNOWN_BLOCK_TYPES.has(t), t).toBe(true);
    expect(CUSTOM_BLOCK_TYPES.size).toBe(customBlockEntries.length);
  });

  it("v0.195.0（関所が入った版）の時点の種類は、今も全部知っている（消えた種類が無い）", () => {
    // v0.195.0 の src を取り出して、KNOWN_BLOCK_TYPES（登録簿＋@blocknote/core 0.56.0 の標準）を機械的に読んだもの
    const AT_V0_195_0 = [
      "audio", "bookmark", "bulletListItem", "calc", "callout", "chart", "checkListItem", "codeBlock", "column", "columnList",
      "dataTable", "diagram", "divider", "file", "heading", "htmlPreview", "image", "math", "mcpApp", "meetingTranscript",
      "numberedListItem", "paragraph", "pdf", "quote", "sharedCitation", "step", "table", "toggleListItem", "video",
    ];
    for (const t of AT_V0_195_0) expect(KNOWN_BLOCK_TYPES.has(t), t).toBe(true);
    // 種類を足したら、ここが落ちる（足した種類を lib/document-required-level.ts の LEVEL_7_BLOCK_TYPES と
    // LEVEL_7_FEATURES に入れるのを忘れないための関所。古い版はその種類をブロックごと落とす）
    expect([...KNOWN_BLOCK_TYPES].sort(), "足したブロックの種類を LEVEL_7_BLOCK_TYPES に入れること").toEqual(
      [...AT_V0_195_0, ...LEVEL_7_BLOCK_TYPES.keys()].sort(),
    );
  });

  it("見本の束（保存されたまま・読み込みを通したもの）に、知らない種類は 0 件", () => {
    const corpus = buildCorpus();
    let docs = 0; let blocks = 0;
    const count = (list: any[]) => { for (const b of list ?? []) { blocks++; count(b?.children); } };
    for (const route of ["raw", "app"] as const) {
      for (const c of docsOf(corpus, route)) {
        docs++;
        for (const p of c.doc.pages ?? []) count(p.blocks as any[]);
        expect(unknownBlockTypesOf(c.doc), `${route}:${c.id}`).toEqual([]);
      }
    }
    expect(docs).toBeGreaterThan(80);
    expect(blocks).toBeGreaterThan(250);
  });
});
