import { describe, expect, it } from "vitest";
import {
  choiceSuggestions,
  columnChoices,
  followSelectColumns,
  MAX_CHOICES,
  normalizeChoices,
  type SelectColumnTrack,
} from "./select-column";

describe("normalizeChoices", () => {
  it("空白・空・重複・長すぎるもの・文字でないものを除き、並びを保つ", () => {
    expect(normalizeChoices([" 粉 ", "", "酵母", "粉", 3, null, "x".repeat(101)])).toEqual(["粉", "酵母"]);
    expect(normalizeChoices("粉")).toEqual([]);
    expect(normalizeChoices(Array.from({ length: 500 }, (_, i) => `v${i}`))).toHaveLength(MAX_CHOICES);
  });
});

describe("columnChoices", () => {
  it("選択肢の列だけ一覧を返す。一覧が無い・壊れていれば空", () => {
    const meta: any = { columns: { 区分: ["select"], 金額: ["protected"], 種類: ["select"] }, choices: { 区分: ["粉"], 種類: "x" } };
    expect(columnChoices(meta, "区分")).toEqual(["粉"]);
    expect(columnChoices(meta, "種類")).toEqual([]);
    expect(columnChoices(meta, "金額")).toBeNull();
    expect(columnChoices(meta, "constructor")).toBeNull();
  });
});

describe("choiceSuggestions", () => {
  const list = ["粉", "全粒粉", "Yeast"];
  it("打つまでは全部、打ったら絞る。一覧と同じ値になったら全部に戻す", () => {
    expect(choiceSuggestions(list, "粒", false).items).toEqual(list);
    expect(choiceSuggestions(list, "粒", true)).toEqual({ items: ["全粒粉"], add: "粒" });
    expect(choiceSuggestions(list, "yea", true).items).toEqual(["Yeast"]);
    expect(choiceSuggestions(list, "粉", true)).toEqual({ items: list, add: null });
  });
  it("一覧に無い値だけ「足す」を出す", () => {
    expect(choiceSuggestions(list, "", true).add).toBeNull();
    expect(choiceSuggestions(list, "塩", false).add).toBe("塩");
  });
});

describe("followSelectColumns", () => {
  /** 見出しの移り変わりを順に流し、最後に付いている名前を返す */
  const run = (steps: string[][], start: string[]) => {
    let track: SelectColumnTrack | undefined;
    let names = start;
    for (const headers of steps) {
      const r = followSelectColumns(track, headers, names);
      track = r.track;
      names = names
        .filter((n) => !r.removed.includes(n))
        .map((n) => r.renamed.find(([from]) => from === n)?.[1] ?? n);
    }
    return names;
  };
  it("1 文字ずつの改名と、消してからの打ち直しに追従する", () => {
    expect(run([["材料", "区分"], ["材料", "区"], ["材料", ""], ["材料", "種"], ["材料", "種類"]], ["区分"])).toEqual(["種類"]);
  });
  it("打ち直しの途中でほかの列と同じ名前になっても、移さない", () => {
    expect(run([["A", "区分"], ["A", ""], ["A", "A"], ["A", "AB"]], ["区分"])).toEqual(["AB"]);
  });
  it("列の並べ替え・挿入では変わらず、列を消したら外れる", () => {
    expect(run([["A", "区分", "B"], ["区分", "A", "B"], ["区分", "", "A", "B"]], ["区分"])).toEqual(["区分"]);
    expect(run([["A", "区分", "B"], ["A", "B"]], ["区分"])).toEqual([]);
  });
  it("開いたときから見出しに無い名前は、どの列にも付けない", () => {
    expect(run([["A", "B"], ["A", "BC"]], ["区分"])).toEqual(["区分"]);
  });
});
