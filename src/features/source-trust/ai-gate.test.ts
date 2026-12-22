import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetAiGateForTest,
  ensureAiGate,
  INDEX_WAIT_TIMEOUT_MS,
  isAiGateReady,
  withoutAiExcluded,
  getAiExcluded,
  getAiExcludedSourceCount,
  hasAiExcluded,
  isExcludedFromAi,
  isMemoExcludedFromAi,
  isMediaExcludedFromAi,
  isNoteExcludedFromAi,
  isSourceRefTrusted,
  mediaTrustForDisplay,
  noteTrustForDisplay,
  setAiGateIndexes,
  withAiExcluded,
  withoutAiExcludedMedia,
  mediaAiBlockReason,
  isNoteOrDraftExcludedFromAi,
} from "./ai-gate";
import { emptyTrustFile } from "./trust-file-format";
import { __setTrustFileForTest, clearTrustFileCache } from "./trust-store";

const notes = [
  { noteId: "old1", noteContexts: ["過去の記録"] },
  { noteId: "mine", noteContexts: ["自分の試作"] },
  { noteId: "paper", noteContexts: ["文献"] },
  { noteId: "claimOld", source: "ai", wikiKind: "concept", derivedFromNotes: ["old1"] },
  { noteId: "claimMixed", source: "ai", wikiKind: "concept", derivedFromNotes: ["old1", "mine"] },
];
const media = [
  { fileId: "pdfOld", noteContexts: ["過去の記録"] },
  { fileId: "photoOld", usedIn: [{ noteId: "old1" }] },
  { fileId: "pdfPaper", noteContexts: ["文献"] },
];

beforeEach(() => {
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

describe("ai-gate", () => {
  it("印が無ければ何も外さず、渡された集合をそのまま返す", () => {
    setAiGateIndexes({ notes, media, memos: [] });
    __setTrustFileForTest(emptyTrustFile());
    expect(hasAiExcluded()).toBe(false);
    const given = new Set(["x"]);
    expect(withAiExcluded(given)).toBe(given);
    expect(withAiExcluded(undefined)).toBeUndefined();
    expect(getAiExcludedSourceCount()).toBe(0);
  });

  it("フォルダの「参照しない」で、ノート・素材・そこだけから作ったナレッジが外れる", () => {
    setAiGateIndexes({ notes, media, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    expect(isNoteExcludedFromAi("old1")).toBe(true);
    expect(isNoteExcludedFromAi("mine")).toBe(false);
    expect(isNoteExcludedFromAi("claimOld")).toBe(true);
    expect(isNoteExcludedFromAi("claimMixed")).toBe(false);
    expect(isMediaExcludedFromAi("pdfOld")).toBe(true);
    // 外れたノートに貼ってある素材も外れる
    expect(isMediaExcludedFromAi("photoOld")).toBe(true);
    expect(isMediaExcludedFromAi("pdfPaper")).toBe(false);
    // 派生元の ID の形でも聞ける
    expect(isExcludedFromAi("pdf:pdfOld")).toBe(true);
    expect(isExcludedFromAi("pdf:pdfPaper")).toBe(false);
  });

  it("検索の「除く ID」に、外れた資料を足す（元の集合は書き換えない）", () => {
    setAiGateIndexes({ notes, media, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    const given = new Set(["x"]);
    const merged = withAiExcluded(given)!;
    expect(merged).not.toBe(given);
    expect(given.size).toBe(1);
    expect([...merged].sort()).toEqual(["claimOld", "old1", "pdfOld", "photoOld", "x"].sort());
  });

  it("利用者に見せる件数は、ノートと素材だけを数える（一緒に外れたナレッジは数えない）", () => {
    setAiGateIndexes({ notes, media, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    // old1 ＋ pdfOld ＋ photoOld
    expect(getAiExcludedSourceCount()).toBe(3);
  });

  it("印が変わると、次に聞いたときに作り直す", () => {
    setAiGateIndexes({ notes, media, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), notes: { mine: "excluded" } });
    expect(isNoteExcludedFromAi("mine")).toBe(true);
    const before = getAiExcluded();
    __setTrustFileForTest(emptyTrustFile());
    expect(isNoteExcludedFromAi("mine")).toBe(false);
    expect(getAiExcluded()).not.toBe(before);
  });

  it("索引が変わっても作り直す", () => {
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    setAiGateIndexes({ notes: [], media: [], memos: [] });
    expect(isNoteExcludedFromAi("old1")).toBe(false);
    setAiGateIndexes({ notes, memos: [] });
    expect(isNoteExcludedFromAi("old1")).toBe(true);
  });

  it("変わらないあいだは同じ集合を返す（描画のたびに作り直さない）", () => {
    setAiGateIndexes({ notes, media, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    expect(getAiExcluded()).toBe(getAiExcluded());
  });

  it("一覧に出す印: 自身の印はそのまま、フォルダから効いている印は inherited", () => {
    setAiGateIndexes({ notes, media, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 文献: "trusted", 過去の記録: "excluded" }, notes: { mine: "trusted" } });
    expect(noteTrustForDisplay(notes[2])).toEqual({ trust: "trusted", inherited: true });
    expect(noteTrustForDisplay(notes[1])).toEqual({ trust: "trusted", inherited: false });
    expect(noteTrustForDisplay(notes[0])).toEqual({ trust: "excluded", inherited: true });
    expect(mediaTrustForDisplay(media[1])).toEqual({ trust: "excluded", inherited: true });
    expect(mediaTrustForDisplay(media[2])).toEqual({ trust: "trusted", inherited: true });
  });

  it("回答の出典が「信頼できる」の資料かを、参照の形ごとに見分ける", () => {
    setAiGateIndexes({ notes, media, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 文献: "trusted" }, notes: { claimMixed: "trusted" } });
    expect(isSourceRefTrusted("note:paper")).toBe(true);
    expect(isSourceRefTrusted("note:mine")).toBe(false);
    expect(isSourceRefTrusted("asset:pdfPaper")).toBe(true);
    expect(isSourceRefTrusted("asset:pdfOld")).toBe(false);
    // ナレッジのページは接頭辞なしの id
    expect(isSourceRefTrusted("claimMixed")).toBe(true);
    expect(isSourceRefTrusted("claimOld")).toBe(false);
    expect(isSourceRefTrusted("shared:abc")).toBe(false);
  });
});

describe("メモの除外", () => {
  it("付け先のノートに従う。メモの一覧が読めるまでは送らない側に倒す", () => {
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    setAiGateIndexes({ notes, media });
    expect(isMemoExcludedFromAi("free")).toBe(true);
    setAiGateIndexes({ memos: [{ id: "onOld", sourceNote: { fileId: "old1" } }, { id: "free" }] });
    expect(isMemoExcludedFromAi("onOld")).toBe(true);
    expect(isExcludedFromAi("memo:onOld")).toBe(true);
    expect(isMemoExcludedFromAi("free")).toBe(false);
  });
});

describe("索引が差し込まれる前", () => {
  const marked = { ...emptyTrustFile(), folders: { 過去の記録: "excluded" as const } };

  it("印があれば「送らない」側に倒し、ready にならない", () => {
    __setTrustFileForTest(marked);
    expect(isAiGateReady()).toBe(false);
    expect(isNoteExcludedFromAi("mine")).toBe(true);
    expect(isMediaExcludedFromAi("pdfPaper")).toBe(true);
    expect(isExcludedFromAi("pdf:pdfPaper")).toBe(true);
    // null は「まだ読めていない」
    setAiGateIndexes({ notes: null, media: null, memos: null });
    expect(isAiGateReady()).toBe(false);
    setAiGateIndexes({ notes, media, memos: [] });
    expect(isAiGateReady()).toBe(true);
    expect(isNoteExcludedFromAi("mine")).toBe(false);
  });

  it("印が無ければ索引を待たない", async () => {
    __setTrustFileForTest(emptyTrustFile());
    expect(isAiGateReady()).toBe(true);
    expect((await ensureAiGate()).noteIds.size).toBe(0);
  });

  it("ensureAiGate は索引の注入を待ってから返す", async () => {
    __setTrustFileForTest(marked);
    let done = false;
    const waiting = ensureAiGate().then((sets) => {
      done = true;
      return sets;
    });
    await new Promise((r) => setTimeout(r, 5));
    expect(done).toBe(false);
    setAiGateIndexes({ notes, media, memos: [] });
    expect((await waiting).noteIds.has("old1")).toBe(true);
  });

  it("索引がいつまでも来なければ例外にする（待ち続けない）", async () => {
    vi.useFakeTimers();
    try {
      __setTrustFileForTest(marked);
      const rejected = expect(ensureAiGate()).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(INDEX_WAIT_TIMEOUT_MS);
      await rejected;
    } finally {
      vi.useRealTimers();
    }
  });

  it("一覧から「参照しない」を落とす", () => {
    setAiGateIndexes({ notes, media, memos: [] });
    __setTrustFileForTest(marked);
    const items = [{ id: "claimOld" }, { id: "claimMixed" }];
    expect(withoutAiExcluded(items, (i) => i.id)).toEqual([{ id: "claimMixed" }]);
  });
});

describe("判定できないあいだの同期の答え", () => {
  const marked = { ...emptyTrustFile(), notes: { mine: "excluded" as const } };

  it("印が未読込（読めない・知らない版も未読込のまま）なら、どれも「外れている」", () => {
    setAiGateIndexes({ notes, media, memos: [] });
    expect(isNoteExcludedFromAi("mine")).toBe(true);
    expect(isNoteExcludedFromAi("paper")).toBe(true);
    expect(isMediaExcludedFromAi("pdfPaper")).toBe(true);
    expect(isExcludedFromAi("pdf:pdfPaper")).toBe(true);
    expect(isMemoExcludedFromAi("free")).toBe(true);
    expect(hasAiExcluded()).toBe(true);
    expect(withoutAiExcluded(["paper"], (x) => x)).toEqual([]);
    expect(getAiExcluded().noteIds.has("paper")).toBe(true);
    expect(withAiExcluded(undefined)?.has("paper")).toBe(true);
  });

  it("表示用の印と件数は、未読込でも全部に付いたりしない", () => {
    setAiGateIndexes({ notes, media, memos: [] });
    expect(noteTrustForDisplay(notes[0])).toBeNull();
    expect(mediaTrustForDisplay(media[0])).toBeNull();
    expect(getAiExcludedSourceCount()).toBe(0);
  });

  it("索引を待つあいだに印が捨てられたら、読み直してから返す", async () => {
    __setTrustFileForTest(marked);
    let settled: string = "pending";
    const waiting = ensureAiGate().then(
      (sets) => (settled = sets.noteIds.has("mine") ? "excluded" : "leak"),
      () => (settled = "error"),
    );
    await new Promise((r) => setTimeout(r, 5));
    clearTrustFileCache();
    await waiting;
    // 読み直せなければ例外。除外 0 件で進むことはない
    expect(settled).not.toBe("leak");
    expect(settled).not.toBe("pending");
  });

  it("AI に送る素材の一覧と、送る直前の確認で「参照しない」を落とす", async () => {
    __setTrustFileForTest({ ...emptyTrustFile(), media: { pdfOld: "excluded" } });
    setAiGateIndexes({ notes, media, memos: [] });
    expect(withoutAiExcludedMedia(media).map((m) => m.fileId)).toEqual(["photoOld", "pdfPaper"]);
    expect(await mediaAiBlockReason("pdfOld")).toBe("excluded");
    expect(await mediaAiBlockReason("pdfPaper")).toBeNull();
  });

  it("紙の読み取りで作ったメモは、元の写真が「参照しない」なら外れる", () => {
    __setTrustFileForTest({ ...emptyTrustFile(), media: { photo: "excluded" } });
    setAiGateIndexes({ notes, media, memos: [{ id: "paperMemo", generatedBy: { sourceFileId: "photo" } }, { id: "free" }] });
    expect(isMemoExcludedFromAi("paperMemo")).toBe(true);
    expect(isMemoExcludedFromAi("free")).toBe(false);
  });
});

describe("isNoteOrDraftExcludedFromAi（未保存の新規ノート）", () => {
  it("フォルダの印で決め、食い違えば「参照しない」が勝つ", () => {
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 秘密: "excluded", 文献: "trusted" } });
    setAiGateIndexes({ notes: [], media: [], memos: [] });
    expect(isNoteOrDraftExcludedFromAi(null, ["秘密/子"])).toBe(true);
    expect(isNoteOrDraftExcludedFromAi(null, ["文献", "秘密"])).toBe(true);
    expect(isNoteOrDraftExcludedFromAi(null, ["文献"])).toBe(false);
    expect(isNoteOrDraftExcludedFromAi(null, [])).toBe(false);
  });
});
