// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("graphium_locale", "ja"));
const { localizeIpadFolderError } = await import("./ipad-folder-error");

describe("localizeIpadFolderError", () => {
  it("知っている理由は画面の言葉にする", () => {
    expect(localizeIpadFolderError("the chosen item is not a folder")).not.toMatch(/chosen item/);
    expect(localizeIpadFolderError("the folder is no longer available")).not.toMatch(/no longer/);
  });
  it("OS の説明は後ろに残す", () => {
    expect(localizeIpadFolderError("could not remember the folder: 権限がありません")).toContain("権限がありません");
    expect(localizeIpadFolderError("the folder moved to /a/b")).toContain("/a/b");
  });
  it("知らない文はそのまま", () => {
    expect(localizeIpadFolderError("something else")).toBe("something else");
  });
});
