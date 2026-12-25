import { describe, it, expect } from "vitest";
import {
  setMediaEntryContexts,
  editMediaEntriesContexts,
  remapMediaContexts,
  type MediaIndex,
  type MediaIndexEntry,
} from "./media-index";

const entry = (fileId: string, extra: Partial<MediaIndexEntry> = {}): MediaIndexEntry => ({
  fileId,
  name: `${fileId}.png`,
  type: "image",
  mimeType: "image/png",
  url: "",
  thumbnailUrl: "",
  uploadedAt: "2026-09-03T00:00:00.000Z",
  usedIn: [],
  ...extra,
});

const index = (media: MediaIndexEntry[]): MediaIndex => ({
  version: 7,
  updatedAt: "2026-09-03T00:00:00.000Z",
  media,
});

describe("setMediaEntryContexts", () => {
  it("指定した素材だけフォルダが変わる", () => {
    const next = setMediaEntryContexts(index([entry("a"), entry("b")]), "a", ["材料X"]);
    expect(next.media.find((m) => m.fileId === "a")?.noteContexts).toEqual(["材料X"]);
    expect(next.media.find((m) => m.fileId === "b")?.noteContexts).toBeUndefined();
  });

  it("ノートと同じ規則で正規化する（trim・小文字比較の重複除去・表示は初出の形）", () => {
    const next = setMediaEntryContexts(index([entry("a")]), "a", ["  材料X ", "材料x", "実験"]);
    expect(next.media[0].noteContexts).toEqual(["材料X", "実験"]);
  });

  it("空にすると欄ごと落ちる", () => {
    const before = index([entry("a", { noteContexts: ["材料X"] })]);
    expect(setMediaEntryContexts(before, "a", []).media[0].noteContexts).toBeUndefined();
  });

  it("更新時刻を進める", () => {
    const next = setMediaEntryContexts(index([entry("a")]), "a", ["材料X"]);
    expect(next.updatedAt).not.toBe("2026-09-03T00:00:00.000Z");
  });

  it("存在しない fileId なら中身は変わらない", () => {
    const before = index([entry("a", { noteContexts: ["材料X"] })]);
    const next = setMediaEntryContexts(before, "zzz", ["別"]);
    expect(next.media).toEqual(before.media);
  });

  it("他のフィールドは保つ（usedIn や OCR を落とさない）", () => {
    const before = index([
      entry("a", { ocrText: "読み取り済み", usedIn: [{ noteId: "n1", noteTitle: "N", blockId: "b" }] }),
    ]);
    const next = setMediaEntryContexts(before, "a", ["材料X"]);
    expect(next.media[0].ocrText).toBe("読み取り済み");
    expect(next.media[0].usedIn).toHaveLength(1);
  });
});

// ── フォルダの改名・削除への追従 ──
// 素材が自前で持つフォルダ（手で入れた分）は、フォルダの名前が変わったときに
// 一緒に直さないと、その素材だけ古い名前に取り残されてフォルダから消える。

describe("remapMediaContexts", () => {
  const base = () =>
    index([
      entry("a", { noteContexts: ["材料X"] }),
      entry("b", { noteContexts: ["材料X/粉体", "実験B"] }),
      entry("c", { noteContexts: ["材料Xたち"] }),
      entry("d"),
    ]);

  it("改名すると子フォルダも連れて動く", () => {
    const { index: next, changed } = remapMediaContexts(base(), "材料X", "原料X");
    expect(changed).toBe(2);
    const byId = Object.fromEntries(next.media.map((m) => [m.fileId, m.noteContexts]));
    expect(byId.a).toEqual(["原料X"]);
    expect(byId.b).toEqual(["原料X/粉体", "実験B"]);
  });

  it("前方一致でも別フォルダは巻き込まない", () => {
    const { index: next } = remapMediaContexts(base(), "材料X", "原料X");
    expect(next.media.find((m) => m.fileId === "c")?.noteContexts).toEqual(["材料Xたち"]);
  });

  it("削除すると子ごと外れ、他のフォルダは残る", () => {
    const { index: next, changed } = remapMediaContexts(base(), "材料X", null);
    expect(changed).toBe(2);
    const byId = Object.fromEntries(next.media.map((m) => [m.fileId, m.noteContexts]));
    expect(byId.a).toBeUndefined();
    expect(byId.b).toEqual(["実験B"]);
  });

  it("大文字小文字の違いでも同じフォルダとして直す", () => {
    expect(remapMediaContexts(base(), "材料x", "原料X").changed).toBe(2);
  });

  it("該当が無ければ index ごと据え置く", () => {
    const i = base();
    expect(remapMediaContexts(i, "無い", "何か").index).toBe(i);
    expect(remapMediaContexts(i, "  ", "何か").changed).toBe(0);
  });
});

describe("editMediaEntriesContexts", () => {
  it("それぞれの素材のいまの値に編集を当てる", () => {
    const before = index([
      entry("a", { noteContexts: ["材料X"] }),
      entry("b", { noteContexts: ["実験A"] }),
      entry("c"),
    ]);
    const { index: next, changed } = editMediaEntriesContexts(before, ["a", "b"], (prev) => [
      ...(prev ?? []),
      "写真",
    ]);
    expect(changed).toBe(2);
    expect(next.media.map((m) => m.noteContexts)).toEqual([
      ["材料X", "写真"],
      ["実験A", "写真"],
      undefined,
    ]);
  });

  it("続けて編集しても前の変更を落とさない（最新の値に重ねる）", () => {
    const first = editMediaEntriesContexts(index([entry("a")]), ["a"], (prev) => [
      ...(prev ?? []),
      "材料X",
    ]);
    const second = editMediaEntriesContexts(first.index, ["a"], (prev) => [...(prev ?? []), "実験A"]);
    expect(second.index.media[0].noteContexts).toEqual(["材料X", "実験A"]);
  });

  it("ノートと同じ規則で正規化し、空なら欄ごと落とす", () => {
    const before = index([entry("a", { noteContexts: ["材料X"] })]);
    expect(
      editMediaEntriesContexts(before, ["a"], () => [" 実験A ", "実験a"]).index.media[0].noteContexts,
    ).toEqual(["実験A"]);
    expect(
      editMediaEntriesContexts(before, ["a"], () => undefined).index.media[0].noteContexts,
    ).toBeUndefined();
  });

  it("何も変わらなければ同じインデックスを返し、件数は 0", () => {
    const before = index([entry("a", { noteContexts: ["材料X"] }), entry("b")]);
    const r1 = editMediaEntriesContexts(before, ["a"], (prev) => prev?.slice());
    expect(r1.changed).toBe(0);
    expect(r1.index).toBe(before);
    const r2 = editMediaEntriesContexts(before, ["b", "zzz"], () => undefined);
    expect(r2.changed).toBe(0);
    expect(r2.index).toBe(before);
  });

  describe("版でつながった素材（一覧では 1 行）", () => {
    const versions = () =>
      index([
        entry("v1", { noteContexts: ["過去の記録", "実験A"] }),
        entry("v2", { noteContexts: ["過去の記録", "材料X"], revisionOf: "v1" }),
        entry("v3", { noteContexts: ["過去の記録 "], revisionOf: "v2" }),
        entry("other", { noteContexts: ["過去の記録"] }),
      ]);
    const foldersOf = (i: MediaIndex) =>
      Object.fromEntries(i.media.map((m) => [m.fileId, m.noteContexts]));

    it("外したフォルダは、ほかの版からも外す。ほかの版だけのフォルダと、ほかの素材は変えない", () => {
      const { index: next, changed } = editMediaEntriesContexts(versions(), ["v2"], (prev) =>
        prev?.filter((c) => c !== "過去の記録"),
      );
      expect(foldersOf(next)).toEqual({
        v1: ["実験A"],
        v2: ["材料X"],
        v3: undefined,
        other: ["過去の記録"],
      });
      expect(changed).toBe(3);
    });

    it("付けるのは選んだ版だけ", () => {
      const { index: next } = editMediaEntriesContexts(versions(), ["v2"], (prev) => [...(prev ?? []), "写真"]);
      expect(foldersOf(next)).toEqual({
        v1: ["過去の記録", "実験A"],
        v2: ["過去の記録", "材料X", "写真"],
        v3: ["過去の記録 "],
        other: ["過去の記録"],
      });
    });

    it("一緒に選んだ版には、それぞれの編集だけを当てる", () => {
      const { index: next } = editMediaEntriesContexts(versions(), ["v1", "v2"], (prev) =>
        prev?.includes("材料X") ? ["材料X"] : prev?.slice(),
      );
      expect(foldersOf(next)).toMatchObject({ v1: ["過去の記録", "実験A"], v2: ["材料X"], v3: undefined });
    });

    it("種類の違う版は一覧で別の行になるので、変えない", () => {
      const before = index([
        entry("table", { type: "data", noteContexts: ["過去の記録"] }),
        entry("chart", { noteContexts: ["過去の記録"], revisionOf: "table" }),
      ]);
      const { index: next } = editMediaEntriesContexts(before, ["chart"], () => undefined);
      expect(foldersOf(next)).toEqual({ table: ["過去の記録"], chart: undefined });
    });
  });
});
