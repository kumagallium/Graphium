import { describe, expect, it } from "vitest";
import { isDefaultNoteTitle, titleFieldView, titleFromFieldInput } from "./default-note-title";

describe("isDefaultNoteTitle", () => {
  it("全言語の既定名を既定名とみなす", () => {
    for (const title of ["新しいノート", "New note", "새 노트"]) {
      expect(isDefaultNoteTitle(title)).toBe(true);
    }
  });

  it("続きがある題・空・派生ノートの英語の題は既定名ではない", () => {
    for (const title of ["新しいノート 2", "New notes", "", "Derived note"]) {
      expect(isDefaultNoteTitle(title)).toBe(false);
    }
  });
});

describe("titleFieldView", () => {
  it("既定名は空の欄と placeholder で見せる", () => {
    expect(titleFieldView("新しいノート", false, "題")).toEqual({ value: "", placeholder: "新しいノート" });
  });

  it("利用者が打って既定名と同じになった間は、打った文字を消さない", () => {
    expect(titleFieldView("New note", true, "題").value).toBe("New note");
  });

  it("ふつうの題はそのまま", () => {
    expect(titleFieldView("焼成条件", false, "題")).toEqual({ value: "焼成条件", placeholder: "題" });
  });
});

describe("titleFromFieldInput", () => {
  it("全部消したら既定名に戻す", () => {
    expect(titleFromFieldInput("", "新しいノート")).toBe("新しいノート");
  });

  it("改行は取り除く", () => {
    expect(titleFromFieldInput("a\nb", "新しいノート")).toBe("ab");
  });
});
