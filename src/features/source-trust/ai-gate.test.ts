import { beforeEach, describe, expect, it } from "vitest";
import {
  __resetAiGateForTest,
  getAiExcluded,
  getAiExcludedSourceCount,
  hasAiExcluded,
  isExcludedFromAi,
  isMediaExcludedFromAi,
  isNoteExcludedFromAi,
  isSourceRefTrusted,
  mediaTrustForDisplay,
  noteTrustForDisplay,
  setAiGateIndexes,
  withAiExcluded,
} from "./ai-gate";
import { emptyTrustFile } from "./trust-file-format";
import { __setTrustFileForTest } from "./trust-store";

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
    setAiGateIndexes({ notes, media });
    __setTrustFileForTest(emptyTrustFile());
    expect(hasAiExcluded()).toBe(false);
    const given = new Set(["x"]);
    expect(withAiExcluded(given)).toBe(given);
    expect(withAiExcluded(undefined)).toBeUndefined();
    expect(getAiExcludedSourceCount()).toBe(0);
  });

  it("フォルダの「参照しない」で、ノート・素材・そこだけから作ったナレッジが外れる", () => {
    setAiGateIndexes({ notes, media });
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
    setAiGateIndexes({ notes, media });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    const given = new Set(["x"]);
    const merged = withAiExcluded(given)!;
    expect(merged).not.toBe(given);
    expect(given.size).toBe(1);
    expect([...merged].sort()).toEqual(["claimOld", "old1", "pdfOld", "photoOld", "x"].sort());
  });

  it("利用者に見せる件数は、ノートと素材だけを数える（一緒に外れたナレッジは数えない）", () => {
    setAiGateIndexes({ notes, media });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    // old1 ＋ pdfOld ＋ photoOld
    expect(getAiExcludedSourceCount()).toBe(3);
  });

  it("印が変わると、次に聞いたときに作り直す", () => {
    setAiGateIndexes({ notes, media });
    __setTrustFileForTest({ ...emptyTrustFile(), notes: { mine: "excluded" } });
    expect(isNoteExcludedFromAi("mine")).toBe(true);
    const before = getAiExcluded();
    __setTrustFileForTest(emptyTrustFile());
    expect(isNoteExcludedFromAi("mine")).toBe(false);
    expect(getAiExcluded()).not.toBe(before);
  });

  it("索引が変わっても作り直す", () => {
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    setAiGateIndexes({ notes: [], media: [] });
    expect(isNoteExcludedFromAi("old1")).toBe(false);
    setAiGateIndexes({ notes });
    expect(isNoteExcludedFromAi("old1")).toBe(true);
  });

  it("変わらないあいだは同じ集合を返す（描画のたびに作り直さない）", () => {
    setAiGateIndexes({ notes, media });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 過去の記録: "excluded" } });
    expect(getAiExcluded()).toBe(getAiExcluded());
  });

  it("一覧に出す印: 自身の印はそのまま、フォルダから効いている印は inherited", () => {
    setAiGateIndexes({ notes, media });
    __setTrustFileForTest({ ...emptyTrustFile(), folders: { 文献: "trusted", 過去の記録: "excluded" }, notes: { mine: "trusted" } });
    expect(noteTrustForDisplay(notes[2])).toEqual({ trust: "trusted", inherited: true });
    expect(noteTrustForDisplay(notes[1])).toEqual({ trust: "trusted", inherited: false });
    expect(noteTrustForDisplay(notes[0])).toEqual({ trust: "excluded", inherited: true });
    expect(mediaTrustForDisplay(media[1])).toEqual({ trust: "excluded", inherited: true });
    expect(mediaTrustForDisplay(media[2])).toEqual({ trust: "trusted", inherited: true });
  });

  it("回答の出典が「信頼できる」の資料かを、参照の形ごとに見分ける", () => {
    setAiGateIndexes({ notes, media });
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
