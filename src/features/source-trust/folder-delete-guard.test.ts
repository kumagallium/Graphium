import { describe, expect, it } from "vitest";
import { folderDeleteBlocked } from "./folder-delete-guard";

describe("folderDeleteBlocked", () => {
  it("自分・親・子のどれかに「参照しない」が効いていれば消させない", () => {
    expect(folderDeleteBlocked("Students", { students: "excluded" })).toBe(true);
    expect(folderDeleteBlocked("Students/2024", { students: "excluded" })).toBe(true);
    expect(folderDeleteBlocked("Students", { "students/2024": "excluded" })).toBe(true);
  });

  it("子の印が親の「参照しない」に勝っていれば消せる", () => {
    expect(folderDeleteBlocked("Students/Papers", { students: "excluded", "students/papers": "trusted" })).toBe(false);
  });

  it("印が無い・「信頼できる」だけ・名前が前方一致するだけの別フォルダなら消せる", () => {
    expect(folderDeleteBlocked("Students", {})).toBe(false);
    expect(folderDeleteBlocked("Students", { students: "trusted" })).toBe(false);
    expect(folderDeleteBlocked("Students", { studentship: "excluded" })).toBe(false);
    expect(folderDeleteBlocked("  ", { "": "excluded" })).toBe(false);
  });
});
