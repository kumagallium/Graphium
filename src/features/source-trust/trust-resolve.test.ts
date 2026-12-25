import { describe, expect, it } from "vitest";
import { emptyTrustFile, isTrustFileEmpty, parseTrustFile, type TrustFile } from "./trust-file-format";
import {
  mediaFoldersOf,
  collectExcluded,
  collectExcludedMediaIds,
  collectExcludedNoteIds,
  folderMarksOf,
  resolveItemTrust,
  resolveMediaTrust,
  resolveNoteTrust,
  resolveVersionedMediaTrust,
  type TrustMediaEntry,
  type TrustNoteEntry,
} from "./trust-resolve";

function fileOf(partial: Partial<TrustFile>): TrustFile {
  return { ...emptyTrustFile(), ...partial };
}

describe("parseTrustFile", () => {
  it("形が合わないものは空の印として読む", () => {
    expect(isTrustFileEmpty(parseTrustFile(null))).toBe(true);
    expect(isTrustFileEmpty(parseTrustFile("x"))).toBe(true);
    expect(isTrustFileEmpty(parseTrustFile([]))).toBe(true);
  });

  it("知らない値の項目だけ落とし、残りは生かす", () => {
    const file = parseTrustFile({
      version: 1,
      folders: { " 過去の記録 ": "excluded", 文献: "trusted", 変: "maybe" },
      notes: { n1: "excluded", n2: 3 },
      media: { m1: "trusted", m2: null },
    });
    expect(file.folders).toEqual({ 過去の記録: "excluded", 文献: "trusted" });
    expect(file.notes).toEqual({ n1: "excluded" });
    expect(file.media).toEqual({ m1: "trusted" });
  });

  it("知っている版より新しいファイルは、印なしに倒さず例外にする", () => {
    expect(() => parseTrustFile({ version: 99, folders: { a: "excluded" } })).toThrow();
  });

  it("NFD と区切りごとの空白の違いをそろえる。食い違えば「参照しない」が残る", () => {
    const nfd = "データ".normalize("NFD");
    expect(parseTrustFile({ folders: { [` ${nfd} / Old `]: "excluded" } }).folders).toEqual({ "データ/old": "excluded" });
    expect(parseTrustFile({ folders: { "a/b": "excluded", "a / b": "trusted" } }).folders).toEqual({ "a/b": "excluded" });
  });

  it("フォルダの鍵は小文字にそろえる", () => {
    expect(parseTrustFile({ folders: { Papers: "trusted" } }).folders).toEqual({ papers: "trusted" });
  });
});

describe("resolveItemTrust", () => {
  const marks = folderMarksOf(fileOf({ folders: { 文献: "trusted", 過去の記録: "excluded" } }));

  it("ファイル自身の印が、フォルダの印に勝つ", () => {
    expect(resolveItemTrust("trusted", ["過去の記録"], marks)).toEqual({ trust: "trusted", inherited: false });
    expect(resolveItemTrust("excluded", ["文献"], marks)).toEqual({ trust: "excluded", inherited: false });
  });

  it("自身に印が無ければ、フォルダ（子フォルダを含む）の印が効く", () => {
    expect(resolveItemTrust(null, ["過去の記録/2023_高加水"], marks)).toEqual({ trust: "excluded", inherited: true });
    expect(resolveItemTrust(undefined, ["文献"], marks)).toEqual({ trust: "trusted", inherited: true });
  });

  it("複数のフォルダで食い違えば「参照しない」が勝つ（並び順によらない）", () => {
    expect(resolveItemTrust(null, ["文献", "過去の記録"], marks)?.trust).toBe("excluded");
    expect(resolveItemTrust(null, ["過去の記録", "文献"], marks)?.trust).toBe("excluded");
  });

  it("印のあるフォルダと無いフォルダに入っていれば、印のあるほうが効く", () => {
    expect(resolveItemTrust(null, ["自分の試作", "文献"], marks)?.trust).toBe("trusted");
  });

  it("どこにも印が無ければ null", () => {
    expect(resolveItemTrust(null, ["自分の試作"], marks)).toBeNull();
    expect(resolveItemTrust(null, [], marks)).toBeNull();
    expect(resolveItemTrust(null, undefined, marks)).toBeNull();
  });
});

describe("ノートと素材の印", () => {
  const file = fileOf({ folders: { 過去の記録: "excluded" }, notes: { k1: "trusted" }, media: { m2: "excluded" } });

  it("ナレッジのページはフォルダの印を見ない", () => {
    const claim: TrustNoteEntry = { noteId: "c1", wikiKind: "concept", noteContexts: ["過去の記録"] };
    expect(resolveNoteTrust(claim, file)).toBeNull();
    const aiPage: TrustNoteEntry = { noteId: "c2", source: "ai", noteContexts: ["過去の記録"] };
    expect(resolveNoteTrust(aiPage, file)).toBeNull();
  });

  it("ナレッジのページも、自身の印は効く", () => {
    expect(resolveNoteTrust({ noteId: "k1", wikiKind: "concept" }, file)?.trust).toBe("trusted");
  });

  it("素材は、自分に付けたフォルダと自身の印で決まる", () => {
    expect(resolveMediaTrust({ fileId: "m1", noteContexts: ["過去の記録/2022"] }, file)?.trust).toBe("excluded");
    expect(resolveMediaTrust({ fileId: "m2" }, file)?.trust).toBe("excluded");
    expect(resolveMediaTrust({ fileId: "m3", noteContexts: ["文献"] }, file)).toBeNull();
  });

  it("印のファイルが無ければ何も効かない", () => {
    expect(resolveNoteTrust({ noteId: "n", noteContexts: ["過去の記録"] }, null)).toBeNull();
    expect(resolveMediaTrust({ fileId: "m2" }, undefined)).toBeNull();
  });
});

describe("collectExcluded", () => {
  const notes: TrustNoteEntry[] = [
    { noteId: "old1", noteContexts: ["過去の記録/2022"] },
    { noteId: "old2", noteContexts: ["過去の記録/2023"] },
    { noteId: "mine", noteContexts: ["自分の試作"] },
    { noteId: "both", noteContexts: ["自分の試作", "過去の記録"] },
    // old1 だけから作った知見
    { noteId: "claimOld", wikiKind: "concept", derivedFromNotes: ["old1"] },
    // old1 と mine の両方から作った知見
    { noteId: "claimMixed", wikiKind: "concept", derivedFromNotes: ["old1", "mine"] },
    // 外れた知見だけを束ねたトピック
    { noteId: "topicOld", wikiKind: "topic", derivedFromClaims: ["claimOld"] },
    // 外れた知見と残る知見を束ねたトピック
    { noteId: "topicMixed", wikiKind: "topic", derivedFromClaims: ["claimOld", "claimMixed"] },
    // 外れた PDF から作った知見
    { noteId: "claimPdf", wikiKind: "concept", derivedFromNotes: ["pdf:badPdf"] },
    // 外れた URL の素材から作った知見
    { noteId: "claimUrl", wikiKind: "concept", derivedFromNotes: ["url:https://example.com/a"] },
    // 元が分からない知見（チャット由来）
    { noteId: "claimChat", wikiKind: "concept", derivedFromNotes: ["chat:123"] },
    // 派生元を持たないページ
    { noteId: "orphan", wikiKind: "concept" },
  ];
  const media: TrustMediaEntry[] = [
    { fileId: "badPdf", noteContexts: ["過去の記録"] },
    { fileId: "badUrl", url: "https://example.com/a" },
    { fileId: "goodPdf", noteContexts: ["文献"] },
  ];
  const file = fileOf({ folders: { 過去の記録: "excluded", 文献: "trusted" }, media: { badUrl: "excluded" } });

  it("フォルダの印で、中のノートと素材が外れる", () => {
    const { noteIds, mediaIds } = collectExcluded(notes, media, file);
    expect(noteIds.has("old1")).toBe(true);
    expect(noteIds.has("old2")).toBe(true);
    expect(noteIds.has("mine")).toBe(false);
    expect(mediaIds).toEqual(new Set(["badPdf", "badUrl"]));
  });

  it("外れたフォルダにも入っているノートは外れる（参照しないが勝つ）", () => {
    expect(collectExcluded(notes, media, file).noteIds.has("both")).toBe(true);
  });

  it("元がすべて外れたナレッジは外れ、段を重ねた先（トピック）も外れる", () => {
    const { noteIds } = collectExcluded(notes, media, file);
    expect(noteIds.has("claimOld")).toBe(true);
    expect(noteIds.has("topicOld")).toBe(true);
  });

  it("元の一部だけが外れたナレッジは残る", () => {
    const { noteIds } = collectExcluded(notes, media, file);
    expect(noteIds.has("claimMixed")).toBe(false);
    expect(noteIds.has("topicMixed")).toBe(false);
  });

  it("外れた素材（PDF・URL）だけから作ったナレッジは外れる", () => {
    const { noteIds } = collectExcluded(notes, media, file);
    expect(noteIds.has("claimPdf")).toBe(true);
    expect(noteIds.has("claimUrl")).toBe(true);
  });

  it("元が分からない・派生元を持たないページは残る", () => {
    const { noteIds } = collectExcluded(notes, media, file);
    expect(noteIds.has("claimChat")).toBe(false);
    expect(noteIds.has("orphan")).toBe(false);
  });

  it("持ち主が「信頼できる」を直接付けたページは、元がすべて外れていても残る", () => {
    const f = fileOf({ ...file, notes: { claimOld: "trusted" } });
    const { noteIds } = collectExcluded(notes, media, f);
    expect(noteIds.has("claimOld")).toBe(false);
    // そのページを束ねたトピックも、元が残るので残る
    expect(noteIds.has("topicOld")).toBe(false);
  });

  it("索引に無い ID でも、直接付いた「参照しない」は外れたままにする", () => {
    const f = fileOf({ notes: { gone: "excluded" }, media: { goneMedia: "excluded" } });
    expect(collectExcludedNoteIds([], f).has("gone")).toBe(true);
    expect(collectExcludedMediaIds([], f).has("goneMedia")).toBe(true);
  });

  it("素材は、使われているノートのフォルダの印でも外れる（素材の一覧がそのフォルダに見せるため）", () => {
    const m: TrustMediaEntry[] = [
      { fileId: "photoOld", usedIn: [{ noteId: "old1" }] },
      { fileId: "photoMine", usedIn: [{ noteId: "mine" }] },
      { fileId: "photoBoth", usedIn: [{ noteId: "mine" }, { noteId: "old2" }] },
    ];
    const f = fileOf({ folders: { 過去の記録: "excluded" } });
    expect(collectExcluded(notes, m, f).mediaIds).toEqual(new Set(["photoOld", "photoBoth"]));
    // 素材自身に「信頼できる」を付ければ、フォルダの印より勝つ
    const g = fileOf({ folders: { 過去の記録: "excluded" }, media: { photoOld: "trusted" } });
    expect(collectExcluded(notes, m, g).mediaIds).toEqual(new Set(["photoBoth"]));
  });

  it("印が無ければ何も外れない", () => {
    const { noteIds, mediaIds, sourceIds } = collectExcluded(notes, media, emptyTrustFile());
    expect(noteIds.size + mediaIds.size + sourceIds.size).toBe(0);
    expect(collectExcluded(notes, media, null).noteIds.size).toBe(0);
  });

  it("「信頼できる」だけでは何も外れない", () => {
    const f = fileOf({ folders: { 文献: "trusted" }, notes: { mine: "trusted" } });
    expect(collectExcluded(notes, media, f).noteIds.size).toBe(0);
  });
});

describe("素材の版は 1 つの素材として扱う", () => {
  // v1 ← v2 ← v3（v3 が最新）。other は関係の無い素材
  const media: TrustMediaEntry[] = [
    { fileId: "v1", usedIn: [{ noteId: "old1" }] },
    { fileId: "v2", revisionOf: "v1" },
    { fileId: "v3", revisionOf: "v2" },
    { fileId: "other" },
  ];
  const notes: TrustNoteEntry[] = [
    { noteId: "old1", noteContexts: ["過去の記録"] },
    // 新しい版だけから作った知見
    { noteId: "claimNew", wikiKind: "concept", derivedFromNotes: ["pdf:v3"] },
  ];
  const all = new Set(["v1", "v2", "v3"]);
  const versions = media.slice(0, 3);

  it("どの版に「参照しない」を付けても、ほかの版と、そこだけから作った知見が外れる", () => {
    for (const marked of ["v1", "v2", "v3"]) {
      const { mediaIds, noteIds } = collectExcluded(notes, media, fileOf({ media: { [marked]: "excluded" } }));
      expect(mediaIds, marked).toEqual(all);
      expect(noteIds, marked).toEqual(new Set(["claimNew"]));
    }
  });

  it("前の版を使っているノートのフォルダの印も、新しい版に効く", () => {
    const f = fileOf({ folders: { 過去の記録: "excluded" } });
    expect(collectExcluded(notes, media, f).mediaIds).toEqual(all);
  });

  it("「信頼できる」はほかの版へ広げない。片方が「参照しない」なら、信頼できる版も外す", () => {
    const trusted = fileOf({ media: { v1: "trusted" } });
    expect(collectExcluded(notes, media, trusted).mediaIds.size).toBe(0);
    expect(resolveVersionedMediaTrust(media[1], versions, trusted)).toBeNull();
    expect(resolveVersionedMediaTrust(media[0], versions, trusted)).toEqual({ trust: "trusted", inherited: false });
    const both = fileOf({ media: { v1: "excluded", v3: "trusted" } });
    expect(collectExcluded(notes, media, both).mediaIds).toEqual(all);
    expect(resolveVersionedMediaTrust(media[2], versions, both)).toEqual({ trust: "excluded", inherited: false });
  });

  it("版に直接付いた印か、フォルダから効いている印かを見分ける", () => {
    const folderOnly = fileOf({ folders: { 過去の記録: "excluded" } });
    const folders = new Map([["old1", ["過去の記録"]]]);
    expect(resolveVersionedMediaTrust(media[2], versions, folderOnly, folderMarksOf(folderOnly), folders)).toEqual({
      trust: "excluded",
      inherited: true,
    });
    const withOwn = fileOf({ folders: { 過去の記録: "excluded" }, media: { v2: "excluded" } });
    expect(resolveVersionedMediaTrust(media[2], versions, withOwn, folderMarksOf(withOwn), folders)).toEqual({
      trust: "excluded",
      inherited: false,
    });
  });

  it("つながりの無い素材は、今までと同じ答え", () => {
    const f = fileOf({ media: { other: "excluded" } });
    expect(collectExcluded(notes, media, f).mediaIds).toEqual(new Set(["other"]));
    expect(resolveVersionedMediaTrust(media[3], undefined, f)).toEqual({ trust: "excluded", inherited: false });
  });
});

describe("メモは付け先に従う", () => {
  const file = fileOf({ folders: { 秘密: "excluded" }, notes: { secret: "excluded" }, media: { pdfX: "excluded" } });
  const notes: TrustNoteEntry[] = [
    { noteId: "secret" },
    { noteId: "open" },
    { noteId: "onlyMemo", source: "ai", wikiKind: "concept", derivedFromNotes: ["memo:onNote", "memo:onAsset"] },
    { noteId: "mixed", source: "ai", wikiKind: "concept", derivedFromNotes: ["memo:onNote", "memo:free"] },
    // 外れたページに付けたメモ → そのメモだけから作ったページ、と連なる
    { noteId: "chained", source: "ai", wikiKind: "concept", derivedFromNotes: ["memo:onPage"] },
  ];
  const memos = [
    { id: "onPage", sourceNote: { fileId: "wiki:onlyMemo" } },
    { id: "onNote", sourceNote: { fileId: "secret" } },
    { id: "onAsset", sourceNote: { fileId: "open" }, sourceAsset: { fileId: "pdfX" } },
    { id: "inFolder", noteContexts: ["秘密/下の階層"] },
    { id: "free" },
    { id: "lost", sourceNote: { fileId: "gone" }, sourceAsset: { fileId: "goneMedia" } },
    { id: "openNote", sourceNote: { fileId: "open" }, noteContexts: ["ほか"] },
  ];

  it("付け先ノート・引用元の素材・フォルダのどれかで外れ、付け先が無い・見つからないメモは外れない", () => {
    const { sourceIds } = collectExcluded(notes, [], file, memos);
    const excluded = memos.filter((m) => sourceIds.has(`memo:${m.id}`)).map((m) => m.id);
    expect(excluded).toEqual(["onPage", "onNote", "onAsset", "inFolder"]);
  });

  it("外れたメモだけを元にしたページは外れ、残るメモも元にしたページは残る", () => {
    const { noteIds } = collectExcluded(notes, [], file, memos);
    expect(noteIds.has("onlyMemo")).toBe(true);
    expect(noteIds.has("chained")).toBe(true);
    expect(noteIds.has("mixed")).toBe(false);
  });
});

describe("大きな入力（素材のフォルダ）", () => {
  it("フォルダが 20 万件あっても例外にならず、順も同じ", () => {
    const folders = Array.from({ length: 200_000 }, (_, i) => "f" + i);
    const t = performance.now();
    const out = mediaFoldersOf({ noteContexts: ["own"], usedIn: [{ noteId: "n" }] } as any, new Map([["n", folders]]));
    expect(performance.now() - t).toBeLessThan(3_000);
    expect(out).toHaveLength(200_001);
    expect([out[0], out[1], out[200_000]]).toEqual(["own", "f0", "f199999"]);
  });
});
