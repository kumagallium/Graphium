import { describe, expect, it } from "vitest";
import {
  codeLineCount,
  filterSavedCode,
  findByName,
  findSameCode,
  isTooLongToSave,
  normalizeSavedCode,
  parseSavedCode,
  SAVED_CODE_MAX,
  SAVED_CODE_NAME_MAX,
  type SavedPythonCode,
} from "./saved-code";

const item = (name: string, code = "print(1)", note = ""): SavedPythonCode => ({ name, code, note, addedAt: "" });

describe("normalizeSavedCode", () => {
  it("名前と説明は 1 行に、コードは前後の空行と行末の空白だけ落とす（字下げは残す）", () => {
    expect(normalizeSavedCode({ name: "  平均\n値 ", note: " a  b ", code: "\n\n  x = 1  \r\n\n  y = 2\n\n" })).toEqual({
      name: "平均 値",
      note: "a b",
      code: "  x = 1\n\n  y = 2",
    });
  });

  it("名前が無い・コードが無い・長すぎるものは null", () => {
    expect(normalizeSavedCode({ name: " ", code: "x" })).toBeNull();
    expect(normalizeSavedCode({ name: "a", code: " \n " })).toBeNull();
    expect(normalizeSavedCode({ name: "a".repeat(SAVED_CODE_NAME_MAX + 1), code: "x" })).toBeNull();
    expect(normalizeSavedCode({ name: "a", code: "x".repeat(SAVED_CODE_MAX + 1) })).toBeNull();
    expect(normalizeSavedCode({ name: 1, code: "x" })).toBeNull();
  });

  it("空行だけの巨大なコードでもすぐ終わる", () => {
    expect(normalizeSavedCode({ name: "a", code: "\n".repeat(SAVED_CODE_MAX) })).toBeNull();
  });
});

describe("parseSavedCode", () => {
  it("決まった欄だけを読む（実行結果などの知らない欄は入れない）", () => {
    expect(parseSavedCode({ name: "a", code: "x", note: 3, addedAt: "2026-01-01", output: "secret" })).toEqual({
      name: "a",
      note: "",
      code: "x",
      addedAt: "2026-01-01",
    });
  });

  it("形の違うもの・整っていない名前は捨てる", () => {
    for (const raw of [null, "x", [], {}, { name: " a ", code: "x" }, { name: "a" }]) expect(parseSavedCode(raw)).toBeNull();
  });
});

it("同じコード・同じ名前を探せる", () => {
  const saved = [item("a", "x = 1"), item("b", "y = 2")];
  expect(findSameCode("\nx = 1  \n", saved)?.name).toBe("a");
  expect(findSameCode("  ", saved)).toBeUndefined();
  expect(findByName(" b ", saved)?.name).toBe("b");
});

it("名前・説明・コードのどれでも絞り込める", () => {
  const saved = [item("平均", "import numpy", "重さ"), item("図", "import matplotlib")];
  expect(filterSavedCode(saved, "重さ numpy").map((s) => s.name)).toEqual(["平均"]);
  expect(filterSavedCode(saved, "import")).toHaveLength(2);
  expect(filterSavedCode(saved, "ない")).toEqual([]);
});

it("行数は空の行を数えない。長すぎるかは整えた長さで見る", () => {
  expect(codeLineCount("a\n\n b\n")).toBe(2);
  expect(isTooLongToSave("x".repeat(SAVED_CODE_MAX + 1))).toBe(true);
  expect(isTooLongToSave("x" + "\n".repeat(SAVED_CODE_MAX))).toBe(false);
});
