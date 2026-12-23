// 「参照しない」の資料が、チャットの文脈・AI が自分で検索する道具・ページを読む道具に出ないことの試験。
// 語彙索引は search / listChunks だけ差し替え、埋め込みは fetch 失敗で空にする（語彙側だけを見る）。
// 語彙索引そのものには資料が残っている（利用者の検索には出す）前提で、AI に渡す側で落ちることを確かめる。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LexicalHit } from "../lexical-search";

const searchMock = vi.hoisted(() => vi.fn());
const listChunksMock = vi.hoisted(() => vi.fn());
vi.mock("../lexical-search", async (importActual) => {
  const actual = await importActual<typeof import("../lexical-search")>();
  return { ...actual, lexicalSearch: { ...actual.lexicalSearch, search: searchMock, listChunks: listChunksMock } };
});

import {
  readSourceForTool,
  retrieveWikiContext,
  searchKnowledgeForTool,
  setNoteTitleMap,
  setWikiIndexForRetriever,
  setWikiTitleMap,
} from "./retriever";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";

const lex = (kind: LexicalHit["kind"], sourceId: string, title: string, text: string): LexicalHit => ({
  id: `${kind}:${sourceId}:c1`, kind, sourceId, chunkId: "c1", title, text, score: 1, terms: [],
});

/** 索引には全部残っている。検索は「除く ID」を守る（本物の lexicalSearch.search と同じ約束） */
const ALL: LexicalHit[] = [
  lex("wiki", "claimOld", "古い加水率の知見", "加水率 95% で成功"),
  lex("wiki", "claimMine", "自分の加水率の知見", "加水率 80% が安定"),
  lex("note", "old1", "2022 の記録", "学生の試作メモ"),
  lex("note", "mine", "自分の試作", "先週の試作"),
  lex("asset", "pdfOld", "古い報告書.pdf", "報告書の本文"),
];

beforeEach(() => {
  searchMock.mockReset();
  listChunksMock.mockReset();
  searchMock.mockImplementation((_q: string, opts: { kinds: string[]; excludeSourceIds?: Set<string> }) =>
    ALL.filter((h) => opts.kinds.includes(h.kind) && !opts.excludeSourceIds?.has(h.sourceId)),
  );
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  setWikiTitleMap(new Map([["claimOld", "古い加水率の知見"], ["claimMine", "自分の加水率の知見"]]));
  setNoteTitleMap(new Map([["old1", "2022 の記録"], ["mine", "自分の試作"]]));
  setWikiIndexForRetriever("");
  __resetAiGateForTest();
  setAiGateIndexes({
    memos: [],
    notes: [
      { noteId: "old1", noteContexts: ["過去の記録"] },
      { noteId: "mine", noteContexts: ["自分の試作"] },
      { noteId: "claimOld", source: "ai", wikiKind: "concept", derivedFromNotes: ["old1"] },
      { noteId: "claimMine", source: "ai", wikiKind: "concept", derivedFromNotes: ["mine"] },
    ],
    media: [{ fileId: "pdfOld", noteContexts: ["過去の記録"] }],
  });
  __setTrustFileForTest(emptyTrustFile());
});
afterEach(() => {
  vi.unstubAllGlobals();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

describe("「参照しない」の資料を AI に渡さない", () => {
  it("印が無ければ、今まで通り全部が候補になる", async () => {
    const r = await searchKnowledgeForTool("加水率", 0);
    expect(r.text).toContain("古い加水率の知見");
    expect(r.text).toContain("2022 の記録");
    expect(r.text).toContain("古い報告書.pdf");
  });

  it("フォルダに「参照しない」を付けると、ノート・素材・そこだけから作った知見が道具の結果に出ない", async () => {
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    const r = await searchKnowledgeForTool("加水率", 0);
    expect(r.text).not.toContain("古い加水率の知見");
    expect(r.text).not.toContain("95%");
    expect(r.text).not.toContain("2022 の記録");
    expect(r.text).not.toContain("学生の試作メモ");
    expect(r.text).not.toContain("古い報告書.pdf");
    // 外れていない資料は残る
    expect(r.text).toContain("自分の加水率の知見");
    expect(r.text).toContain("自分の試作");
  });

  it("チャットの文脈（最初に入れる検索結果）にも出ない", async () => {
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    const context = (await retrieveWikiContext("加水率")) ?? "";
    expect(context).not.toContain("古い加水率の知見");
    expect(context).not.toContain("学生の試作メモ");
    expect(context).not.toContain("報告書の本文");
    expect(context).toContain("自分の加水率の知見");
  });

  it("呼び出し側が渡した「除く ID」も守る（足し合わせる）", async () => {
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    const r = await searchKnowledgeForTool("加水率", 0, new Set(["mine"]));
    expect(r.text).not.toContain("先週の試作");
    expect(r.text).not.toContain("学生の試作メモ");
    expect(r.text).toContain("自分の加水率の知見");
  });

  it("ページを読む道具は、題名を当てても「参照しない」の資料を読ませない（無いものと同じ応答）", () => {
    listChunksMock.mockReturnValue([{ chunkId: "a", text: "学生の試作メモ", terms: [] }]);
    expect(readSourceForTool("2022 の記録", new Map())).toContain("学生の試作メモ");
    __setTrustFileForTest({ ...emptyTrustFile(), notes: { old1: "excluded" } });
    listChunksMock.mockClear();
    const out = readSourceForTool("2022 の記録", new Map());
    expect(out).toBe("Not found: 2022 の記録");
    expect(listChunksMock).not.toHaveBeenCalled();
  });

  it("残った混在ページからは、外した資料の「@題」だけが落ちる（チャットの文脈・検索・読む道具）", async () => {
    const text = "加水率 80% が安定 References: @2022 の記録 @古い報告書 @自分の試作";
    searchMock.mockImplementation((_q: string, opts: { kinds: string[] }) =>
      opts.kinds.includes("wiki") ? [lex("wiki", "claimMine", "自分の加水率の知見", text)] : [],
    );
    listChunksMock.mockReturnValue([{ chunkId: "a", text, terms: [] }]);
    setAiGateIndexes({
      memos: [],
      notes: [
        { noteId: "old1", title: "2022 の記録", noteContexts: ["過去の記録"] },
        { noteId: "mine", title: "自分の試作" },
        { noteId: "claimMine", source: "ai", wikiKind: "concept", derivedFromNotes: ["old1", "mine"] },
      ],
      media: [{ fileId: "pdfOld", name: "古い報告書.pdf", noteContexts: ["過去の記録"] }],
    });
    const all = async () => [
      (await searchKnowledgeForTool("加水率", 0)).text,
      (await retrieveWikiContext("加水率")) ?? "",
      readSourceForTool("自分の加水率の知見", new Map()),
    ];
    for (const out of await all()) expect(out).toContain("@2022 の記録");
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    for (const out of await all()) {
      expect(out).not.toContain("2022 の記録");
      expect(out).not.toContain("古い報告書");
      expect(out).toContain("加水率 80% が安定");
      expect(out).toContain("@自分の試作");
    }
  });

  it("印を外すと、また候補に戻る", async () => {
    __setTrustFileForTest({ ...emptyTrustFile(), notes: { old1: "excluded" } });
    expect((await searchKnowledgeForTool("記録", 0)).text).not.toContain("2022 の記録");
    __setTrustFileForTest(emptyTrustFile());
    expect((await searchKnowledgeForTool("記録", 0)).text).toContain("2022 の記録");
  });
});
