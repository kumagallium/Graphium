import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetAiGateForTest,
  directMediaTrust,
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
  maskKnowledgeText,
  withAiExcluded,
  withLinkedMediaVersions,
  withoutAiExcludedMedia,
  mediaAiBlockReason,
  isNoteOrDraftExcludedFromAi,
  isSharedEntryExcludedFromAi,
  isSharedEntryMarkedExcluded,
  isTrashedNow,
  noteAiBlockReason,
  isSourceExcludedNow,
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

describe("渡す直前の確かめ", () => {
  it("ノート・ナレッジは、外れているときだけ理由を返す（wiki: つきの id でも聞ける）", async () => {
    setAiGateIndexes({ notes, media, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), notes: { old1: "excluded" } });
    expect(await noteAiBlockReason("old1")).toBe("excluded");
    expect(await noteAiBlockReason("mine")).toBeNull();
    expect(await noteAiBlockReason("wiki:claimOld")).toBe("excluded");
    expect(await noteAiBlockReason("wiki:claimMixed")).toBeNull();
  });

  it("印が無ければ、索引を待たずに答える", async () => {
    __setTrustFileForTest(emptyTrustFile());
    expect(await noteAiBlockReason("old1")).toBeNull();
    expect(await isSourceExcludedNow("old1")).toBe(false);
  });

  it("印はあるのに索引が来なければ、渡さない側に倒す（例外は投げない）", async () => {
    vi.useFakeTimers();
    try {
      __setTrustFileForTest({ ...emptyTrustFile(), notes: { old1: "excluded" } });
      const answers = Promise.all([noteAiBlockReason("mine"), isSourceExcludedNow("mine")]);
      await vi.advanceTimersByTimeAsync(INDEX_WAIT_TIMEOUT_MS + 1);
      expect(await answers).toEqual(["load-failed", true]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("派生元の資料は、聞くたびに今の印で答える", async () => {
    setAiGateIndexes({ notes, media, memos: [] });
    __setTrustFileForTest(emptyTrustFile());
    expect(await isSourceExcludedNow("pdf:pdfPaper")).toBe(false);
    __setTrustFileForTest({ ...emptyTrustFile(), media: { pdfPaper: "excluded" } });
    expect(await isSourceExcludedNow("pdf:pdfPaper")).toBe(true);
  });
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

  it("素材の版は、AI に渡るか・一覧の印・件数のどれでも 1 つの素材として扱う", () => {
    const versioned = [
      { fileId: "v1" },
      { fileId: "v2", revisionOf: "v1" },
      { fileId: "alone" },
    ];
    setAiGateIndexes({ notes, media: versioned, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), media: { v1: "excluded" } });
    expect(isMediaExcludedFromAi("v2")).toBe(true);
    expect(isMediaExcludedFromAi("alone")).toBe(false);
    // 一覧には新しい版だけが出るので、その行に印を見せる
    expect(mediaTrustForDisplay(versioned[1])).toEqual({ trust: "excluded", inherited: false });
    expect(mediaTrustForDisplay(versioned[2])).toBeNull();
    expect(getAiExcludedSourceCount()).toBe(1);
  });

  it("素材に直接付いた印: 「参照しない」はどの版に付いていても答え、「信頼できる」は自分のものだけ", () => {
    const versioned = [{ fileId: "v1" }, { fileId: "v2", revisionOf: "v1" }];
    setAiGateIndexes({ notes, media: versioned, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), media: { v1: "excluded" } });
    expect(directMediaTrust("v2")).toBe("excluded");
    __setTrustFileForTest({ ...emptyTrustFile(), media: { v1: "trusted" } });
    expect(directMediaTrust("v1")).toBe("trusted");
    expect(directMediaTrust("v2")).toBeNull();
    expect(directMediaTrust("not-listed")).toBeNull();
    expect(withLinkedMediaVersions(["v2", "x"]).sort()).toEqual(["v1", "v2", "x"]);
  });

  it("ほかの版のフォルダから「参照しない」が効いているあいだは、自分の「信頼できる」にチェックを付けない", () => {
    const versioned = [
      { fileId: "v1", noteContexts: ["過去の記録"] },
      { fileId: "v2", revisionOf: "v1" },
    ];
    setAiGateIndexes({ notes, media: versioned, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" }, media: { v2: "trusted" } });
    expect(isMediaExcludedFromAi("v2")).toBe(true);
    expect(directMediaTrust("v2")).toBeNull();
    // 一覧で「信頼できる」を選ぶと全部の版に付くので、効くようになり、チェックも付く
    __setTrustFileForTest({
      ...emptyTrustFile(),
      folders: { 過去の記録: "excluded" },
      media: { v1: "trusted", v2: "trusted" },
    });
    expect(isMediaExcludedFromAi("v2")).toBe(false);
    expect(directMediaTrust("v2")).toBe("trusted");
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

describe("maskKnowledgeText", () => {
  it("外した相手の「@題」と生の引用の形を落とす", () => {
    setAiGateIndexes({ notes: [{ noteId: "gone", title: "外した*題*" }], media: [], memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), notes: { gone: "excluded" } });
    expect(maskKnowledgeText("a @外した題 b[[外した*題*]]c[[source:gone|一節]]d[[live]]")).toBe("a  bcd[[live]]");
  });
});

describe("共有の写しは、元のノートの印に従う", () => {
  const shared = [
    { noteId: "n", noteContexts: ["過去の記録"], sharedEntryId: "s-n" },
    { noteId: "free", sharedEntryId: "s-free" },
    { noteId: "k", source: "ai", wikiKind: "concept", derivedFromNotes: ["n"], sharedEntryId: "s-k" },
  ];

  it("外れたノート（と、そこだけから作ったナレッジ）の写しも外れ、印を外すと戻る。他の写しは残る", () => {
    setAiGateIndexes({ notes: shared, media, memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    expect(isSharedEntryExcludedFromAi("s-n")).toBe(true);
    expect(isSharedEntryExcludedFromAi("s-k")).toBe(true);
    expect(isSharedEntryExcludedFromAi("s-free")).toBe(false);
    expect(isSharedEntryExcludedFromAi("s-other")).toBe(false);
    expect(isExcludedFromAi("s-n")).toBe(true);
    expect(withAiExcluded(undefined)!.has("s-n")).toBe(true);
    __setTrustFileForTest(emptyTrustFile());
    expect(isSharedEntryExcludedFromAi("s-n")).toBe(false);
  });

  it("外した素材の写しも外れ、印を外すと戻る。他の素材の写しは残る", () => {
    setAiGateIndexes({
      notes: [],
      media: [
        { fileId: "secret", sharedRef: { id: "s-m" } },
        { fileId: "open", sharedRef: { id: "s-open" } },
        { fileId: "byFolder", noteContexts: ["過去の記録"], sharedRef: { id: "s-f" } },
      ],
      memos: [],
    });
    __setTrustFileForTest({ ...emptyTrustFile(), media: { secret: "excluded" }, folders: { 過去の記録: "excluded" } });
    expect(isSharedEntryExcludedFromAi("s-m")).toBe(true);
    expect(isSharedEntryExcludedFromAi("s-f")).toBe(true);
    expect(isSharedEntryExcludedFromAi("s-open")).toBe(false);
    __setTrustFileForTest(emptyTrustFile());
    expect(isSharedEntryExcludedFromAi("s-m")).toBe(false);
  });

  it("印が 1 つも無くても、ゴミ箱のノート・素材の写しは外れる。戻すと元どおり", () => {
    const at = "2026-12-01T00:00:00Z";
    setAiGateIndexes({
      notes: [{ noteId: "t", sharedEntryId: "s-t", deletedAt: at }, { noteId: "free", sharedEntryId: "s-free" }],
      media: [
        { fileId: "tm", sharedRef: { id: "s-tm" }, deletedAt: at, archivedAt: at },
        // deletedAt だけ（古い版で復元した素材）とアーカイブだけは、ゴミ箱ではない
        { fileId: "old", sharedRef: { id: "s-old" }, deletedAt: at },
        { fileId: "arc", sharedRef: { id: "s-arc" }, archivedAt: at },
      ],
      memos: [],
    });
    __setTrustFileForTest(emptyTrustFile());
    expect(["s-t", "s-tm", "s-old", "s-arc", "s-free"].map(isSharedEntryExcludedFromAi)).toEqual([true, true, false, false, false]);
    // 利用者が自分で開いた写しの横のチャットは、ゴミ箱では止めない（印だけを見る）
    expect(["s-t", "s-tm", "s-free"].map(isSharedEntryMarkedExcluded)).toEqual([false, false, false]);
    expect([...withAiExcluded(undefined)!].sort()).toEqual(["s-t", "s-tm"]);
    setAiGateIndexes({ notes: [{ noteId: "t", sharedEntryId: "s-t" }], media: [] });
    expect(isSharedEntryExcludedFromAi("s-t")).toBe(false);
    expect(withAiExcluded(undefined)).toBeUndefined();
  });

  it("いまゴミ箱にあるノート・素材・メモを見分ける（順番待ちの送信の直前に聞く）", () => {
    const at = "2026-12-01T00:00:00Z";
    setAiGateIndexes({
      notes: [{ noteId: "n-trash", deletedAt: at }, { noteId: "n" }],
      media: [
        { fileId: "m-trash", deletedAt: at, archivedAt: at },
        // deletedAt だけ（古い版で復元した素材）とアーカイブだけは、ゴミ箱ではない
        { fileId: "m-old", deletedAt: at },
        { fileId: "m-arc", archivedAt: at },
      ],
      memos: [{ id: "c-trash", deletedAt: at }, { id: "c" }],
    });
    expect(["n-trash", "n", "m-trash", "m-old", "m-arc", "memo:c-trash", "memo:c", "unknown", "memo:unknown"].map(isTrashedNow)).toEqual([
      true, false, true, false, false, true, false, false, false,
    ]);
    // 戻したら送れる
    setAiGateIndexes({ notes: [{ noteId: "n-trash" }], media: [], memos: [] });
    expect(isTrashedNow("n-trash")).toBe(false);
  });

  it("同じ写しにつながる、ゴミ箱でないノートが残っていれば外さない", () => {
    setAiGateIndexes({
      notes: [{ noteId: "copy", sharedEntryId: "s", deletedAt: "2026-12-01T00:00:00Z" }, { noteId: "orig", sharedEntryId: "s" }],
      media: [],
      memos: [],
    });
    __setTrustFileForTest(emptyTrustFile());
    expect(isSharedEntryExcludedFromAi("s")).toBe(false);
  });

  it("索引が差し込まれる前は、どの写しも外れた扱いにする", () => {
    __setTrustFileForTest({ ...emptyTrustFile(), notes: { n: "excluded" } });
    expect(isSharedEntryExcludedFromAi("s-other")).toBe(true);
    expect(isSharedEntryMarkedExcluded("s-other")).toBe(true);
  });

  it("印で外れた写しは、ゴミ箱に入れても戻しても、印を外すまで外れたまま", () => {
    const at = "2026-12-01T00:00:00Z";
    __setTrustFileForTest({ ...emptyTrustFile(), notes: { n: "excluded" } });
    setAiGateIndexes({ notes: [{ noteId: "n", sharedEntryId: "s-n", deletedAt: at }], media: [], memos: [] });
    expect(isSharedEntryMarkedExcluded("s-n")).toBe(true);
    setAiGateIndexes({ notes: [{ noteId: "n", sharedEntryId: "s-n" }], media: [], memos: [] });
    expect(isSharedEntryMarkedExcluded("s-n")).toBe(true);
    __setTrustFileForTest(emptyTrustFile());
    expect(isSharedEntryMarkedExcluded("s-n")).toBe(false);
  });
});
