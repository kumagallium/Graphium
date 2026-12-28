import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_STANDALONE_CHAT_SCOPE,
  STANDALONE_CHAT_SCOPES,
  askAttachableNoteId,
  crossSearchContext,
  standaloneChatScopes,
  toStandaloneChatScope,
} from "./scope";

describe("toStandaloneChatScope", () => {
  it("外部参照・内部参照・使い方は、添えたものの有無によらずそのまま通す", () => {
    for (const has of [true, false]) {
      expect(toStandaloneChatScope("external", has)).toBe("external");
      expect(toStandaloneChatScope("internal", has)).toBe("internal");
      expect(toStandaloneChatScope("help", has)).toBe("help");
    }
  });

  it("添えたものがあれば「このノート」が成り立つ", () => {
    expect(toStandaloneChatScope("notes", true)).toBe("notes");
  });

  it("添えたものが無ければ「このノート」は内部参照になる", () => {
    expect(toStandaloneChatScope("notes", false)).toBe("internal");
  });

  it("未指定は既定（内部参照）", () => {
    expect(toStandaloneChatScope(undefined, true)).toBe(DEFAULT_STANDALONE_CHAT_SCOPE);
    expect(DEFAULT_STANDALONE_CHAT_SCOPE).toBe("internal");
  });
});

describe("standaloneChatScopes", () => {
  it("添えたものがあるときだけ「このノート」を選べる", () => {
    expect(standaloneChatScopes(true)).toContain("notes");
    expect(standaloneChatScopes(false)).toEqual(STANDALONE_CHAT_SCOPES);
    expect(STANDALONE_CHAT_SCOPES).toEqual(["external", "internal", "help"]);
  });
});

describe("crossSearchContext", () => {
  it("「このノート」と使い方では横断検索を呼ばない", async () => {
    const search = vi.fn(async () => "別のノートの知見");
    expect(await crossSearchContext("notes", search)).toBeUndefined();
    expect(await crossSearchContext("help", search)).toBeUndefined();
    expect(search).not.toHaveBeenCalled();
  });

  it("内部参照と外部参照では横断検索の結果を渡す", async () => {
    const search = vi.fn(async () => "知見");
    expect(await crossSearchContext("internal", search)).toBe("知見");
    expect(await crossSearchContext("external", search)).toBe("知見");
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("結果が無い・失敗したときは文脈なしで続ける", async () => {
    expect(await crossSearchContext("internal", async () => null)).toBeUndefined();
    expect(
      await crossSearchContext("internal", async () => {
        throw new Error("no index");
      }),
    ).toBeUndefined();
  });
});

describe("askAttachableNoteId", () => {
  const base = { editorVisible: true, activeFileId: "abc", hasActiveDoc: true };

  it("開いているノートを返す（ナレッジは接頭辞を外す）", () => {
    expect(askAttachableNoteId(base)).toBe("abc");
    expect(askAttachableNoteId({ ...base, activeFileId: "wiki:w1" })).toBe("w1");
  });

  it("ノートの画面が出ていなければ、直前に開いたノートは添えない", () => {
    expect(askAttachableNoteId({ ...base, editorVisible: false })).toBeUndefined();
  });

  it("本文が無い・保存前・スキルのページでは添えない", () => {
    expect(askAttachableNoteId({ ...base, hasActiveDoc: false })).toBeUndefined();
    expect(askAttachableNoteId({ ...base, activeFileId: null })).toBeUndefined();
    expect(askAttachableNoteId({ ...base, activeFileId: "skill:s1" })).toBeUndefined();
  });
});
