import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_STANDALONE_CHAT_SCOPE,
  STANDALONE_CHAT_SCOPES,
  askAttachableNoteId,
  createStandaloneSendPlan,
  resolveSendScope,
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
  const base = { editorVisible: true, activeFileId: "abc", hasActiveDoc: true, isExcluded: () => false };

  it("開いているノートを返す（ナレッジは接頭辞を外す）", () => {
    expect(askAttachableNoteId(base)).toBe("abc");
    expect(askAttachableNoteId({ ...base, activeFileId: "wiki:w1" })).toBe("w1");
  });

  it("ノートの画面が出ていなければ、直前に開いたノートは添えない", () => {
    expect(askAttachableNoteId({ ...base, editorVisible: false })).toBeUndefined();
  });

  it("「参照しない」のノートは添えない（ナレッジのページも同じ）", () => {
    expect(askAttachableNoteId({ ...base, isExcluded: (id) => id === "abc" })).toBeUndefined();
    expect(askAttachableNoteId({ ...base, activeFileId: "wiki:w1", isExcluded: (id) => id === "w1" })).toBeUndefined();
  });

  it("本文が無い・保存前・スキルのページでは添えない", () => {
    expect(askAttachableNoteId({ ...base, hasActiveDoc: false })).toBeUndefined();
    expect(askAttachableNoteId({ ...base, activeFileId: null })).toBeUndefined();
    expect(askAttachableNoteId({ ...base, activeFileId: "skill:s1" })).toBeUndefined();
  });
});

describe("createStandaloneSendPlan（送信で使う道具はここからだけ作る）", () => {
  const run = async (input: Parameters<typeof createStandaloneSendPlan>[0]) => {
    const plan = createStandaloneSendPlan(input);
    const search = vi.fn(async () => "別のノートの知見");
    const createAgentic = vi.fn(() => "agentic");
    const createEditTools = vi.fn((options: unknown) => options);
    return {
      wikiContext: await plan.search(search),
      agentic: plan.agentic(true, createAgentic),
      editTools: plan.editTools(createEditTools) as { onlyIds?: ReadonlySet<string>; onlyListed?: boolean } | null,
      search,
      createAgentic,
      plan,
    };
  };

  it("「このノート」は横断検索もじっくり調べもせず、直せるのは添えたノートだけ", async () => {
    const r = await run({ scope: "notes", attachedNoteIds: ["a", "b"] });
    expect(r.search).not.toHaveBeenCalled();
    expect(r.createAgentic).not.toHaveBeenCalled();
    expect(r.wikiContext).toBeUndefined();
    expect(r.agentic).toBeNull();
    expect([...r.editTools!.onlyIds!]).toEqual(["a", "b"]);
    expect(r.editTools!.onlyListed).toBe(true);
  });

  it("素材だけを添えた「このノート」は、どのノートも読めない（空を制限なしにしない）", async () => {
    const r = await run({ scope: "notes", attachedNoteIds: [] });
    expect(r.editTools!.onlyIds).toBeInstanceOf(Set);
    expect(r.editTools!.onlyIds!.size).toBe(0);
    expect(r.editTools!.onlyListed).toBe(true);
  });

  it("「このノート」はフォルダの選択を無視し、添えたノートそのものを対象にする", async () => {
    const r = await run({ scope: "notes", attachedNoteIds: ["a", "b"], folderIds: new Set(["c"]) });
    expect([...r.editTools!.onlyIds!]).toEqual(["a", "b"]);
  });

  it("内部参照は横断検索し、直せる範囲はフォルダだけ", async () => {
    const folderIds = new Set(["c"]);
    const r = await run({ scope: "internal", attachedNoteIds: ["a"], folderIds });
    expect(r.wikiContext).toBe("別のノートの知見");
    expect(r.agentic).toBe("agentic");
    expect(r.editTools).toEqual({ onlyIds: folderIds });
  });

  it("使い方は道具を作らない", async () => {
    const r = await run({ scope: "help", attachedNoteIds: ["a"] });
    expect(r.agentic).toBeNull();
    expect(r.editTools).toBeNull();
  });

  it("「このノート」で読めたものが 0 件なら送らない（ほかの範囲は質問だけでも送る）", () => {
    const notes = createStandaloneSendPlan({ scope: "notes", attachedNoteIds: ["a"] });
    expect(notes.lacksMaterial(0)).toBe(true);
    expect(notes.lacksMaterial(1)).toBe(false);
    expect(createStandaloneSendPlan({ scope: "internal", attachedNoteIds: ["a"] }).lacksMaterial(0)).toBe(false);
  });
});

describe("resolveSendScope", () => {
  const base = { saved: undefined, hasMaterial: false, attachmentCount: 1 };

  it("明示で選んだ「このノート」は、本文の判定で広げない", () => {
    expect(resolveSendScope({ ...base, explicit: "notes" })).toBe("notes");
  });

  it("明示が無ければ、保存した値を本文の有無で読み替える", () => {
    expect(resolveSendScope({ ...base, explicit: undefined, saved: "notes" })).toBe("internal");
    expect(resolveSendScope({ ...base, explicit: undefined, saved: "notes", hasMaterial: true })).toBe("notes");
  });

  it("添えたものが 1 つも無ければ「このノート」は成り立たない", () => {
    expect(resolveSendScope({ ...base, explicit: "notes", attachmentCount: 0 })).toBe("internal");
  });
});
