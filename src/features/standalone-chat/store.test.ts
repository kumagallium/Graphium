import { describe, it, expect } from "vitest";
import type { StorageProvider } from "../../lib/storage/types";
import type { StandaloneChat } from "./types";
import {
  loadStandaloneChatIndex,
  loadStandaloneChat,
  saveStandaloneChat,
  deleteStandaloneChat,
  createStandaloneChat,
  renameStandaloneChat,
} from "./store";

/** readAppData / writeAppData だけを in-memory で実装した最小プロバイダ */
function makeProvider(): StorageProvider {
  const store = new Map<string, unknown>();
  return {
    readAppData: async (k: string) => (store.has(k) ? store.get(k) : null),
    writeAppData: async (k: string, v: unknown) => {
      if (v === null) {
        store.delete(k);
      } else {
        store.set(k, v);
      }
    },
    __store: store,
  } as unknown as StorageProvider;
}

function makeChat(overrides?: Partial<StandaloneChat>): StandaloneChat {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    messages: [
      { role: "user", content: "最初の質問", timestamp: now },
      { role: "assistant", content: "回答", timestamp: now },
    ],
    createdAt: now,
    modifiedAt: now,
    ...overrides,
  };
}

describe("standalone-chat/store", () => {
  it("索引が空のとき空配列", async () => {
    const provider = makeProvider();
    expect(await loadStandaloneChatIndex(provider)).toEqual([]);
  });

  it("保存すると索引に 1 行増え、firstQuestion と messageCount が本文から導出される", async () => {
    const provider = makeProvider();
    const chat = makeChat();
    await saveStandaloneChat(provider, chat);

    const index = await loadStandaloneChatIndex(provider);
    expect(index).toHaveLength(1);
    expect(index[0].id).toBe(chat.id);
    expect(index[0].firstQuestion).toBe("最初の質問");
    expect(index[0].messageCount).toBe(2);

    const loaded = await loadStandaloneChat(provider, chat.id);
    expect(loaded?.messages).toHaveLength(2);
  });

  it("同じ id で 2 回保存しても索引が重複しない", async () => {
    const provider = makeProvider();
    const chat = makeChat();
    await saveStandaloneChat(provider, chat);
    const updated: StandaloneChat = {
      ...chat,
      messages: [...chat.messages, { role: "user", content: "追加の質問", timestamp: new Date().toISOString() }],
      modifiedAt: new Date().toISOString(),
    };
    await saveStandaloneChat(provider, updated);

    const index = await loadStandaloneChatIndex(provider);
    expect(index).toHaveLength(1);
    expect(index[0].messageCount).toBe(3);
  });

  it("削除で索引から消え、本体が null になる", async () => {
    const provider = makeProvider();
    const chat = makeChat();
    await saveStandaloneChat(provider, chat);
    await deleteStandaloneChat(provider, chat.id);

    expect(await loadStandaloneChatIndex(provider)).toEqual([]);
    expect(await loadStandaloneChat(provider, chat.id)).toBeNull();
  });

  it("壊れた JSON（配列でない・オブジェクトでない）でも落ちずに空として扱う", async () => {
    const provider: StorageProvider = {
      readAppData: async () => "壊れたデータ",
      writeAppData: async () => {},
    } as unknown as StorageProvider;
    expect(await loadStandaloneChatIndex(provider)).toEqual([]);

    const providerArray: StorageProvider = {
      readAppData: async () => [1, 2, 3],
      writeAppData: async () => {},
    } as unknown as StorageProvider;
    expect(await loadStandaloneChatIndex(providerArray)).toEqual([]);
  });

  it("長い質問文は索引の firstQuestion で切り詰められる（本文は切り詰めない）", async () => {
    const provider = makeProvider();
    const longQuestion = "あ".repeat(300);
    const chat = makeChat({
      messages: [{ role: "user", content: longQuestion, timestamp: new Date().toISOString() }],
    });
    await saveStandaloneChat(provider, chat);

    const index = await loadStandaloneChatIndex(provider);
    expect(index[0].firstQuestion.length).toBeLessThan(longQuestion.length);
    expect(index[0].firstQuestion.length).toBeLessThanOrEqual(120);

    const loaded = await loadStandaloneChat(provider, chat.id);
    expect(loaded?.messages[0].content).toBe(longQuestion);
  });

  it("attachedAssetIds は保存・読み込みで保たれ、持たない旧データはそのまま読める", async () => {
    const provider = makeProvider();
    const chat = makeChat({ attachedNoteIds: ["note-1"], attachedAssetIds: ["asset-1", "asset-2"] });
    await saveStandaloneChat(provider, chat);
    const loaded = await loadStandaloneChat(provider, chat.id);
    expect(loaded?.attachedAssetIds).toEqual(["asset-1", "asset-2"]);
    expect(loaded?.attachedNoteIds).toEqual(["note-1"]);

    const old = makeChat();
    await saveStandaloneChat(provider, old);
    expect((await loadStandaloneChat(provider, old.id))?.attachedAssetIds).toBeUndefined();
  });

  it("createStandaloneChat は素材の添付を引き継ぎ、無いときは欄を作らない", () => {
    expect(createStandaloneChat(["n"], ["a"]).attachedAssetIds).toEqual(["a"]);
    expect(createStandaloneChat(["n"])).not.toHaveProperty("attachedAssetIds");
    expect(createStandaloneChat(undefined, [])).not.toHaveProperty("attachedAssetIds");
  });

  it("createStandaloneChat は保存せず空の会話を返す", async () => {
    const provider = makeProvider();
    const chat = createStandaloneChat(["note-1"]);
    expect(chat.messages).toEqual([]);
    expect(chat.attachedNoteIds).toEqual(["note-1"]);
    expect(await loadStandaloneChatIndex(provider)).toEqual([]);
  });
});

describe("standalone-chat/store: 渡す範囲（scope）", () => {
  it("scope は本体に保存され、開き直しても残る（索引には載せない）", async () => {
    const provider = makeProvider();
    const chat = makeChat({ scope: "external" });
    await saveStandaloneChat(provider, chat);

    const loaded = await loadStandaloneChat(provider, chat.id);
    expect(loaded?.scope).toBe("external");

    const index = await loadStandaloneChatIndex(provider);
    expect(index[0]).not.toHaveProperty("scope");
  });

  it("scope を持たない旧データも読める（undefined のまま）", async () => {
    const provider = makeProvider();
    const chat = makeChat();
    await saveStandaloneChat(provider, chat);
    const loaded = await loadStandaloneChat(provider, chat.id);
    expect(loaded?.scope).toBeUndefined();
  });

  it("createStandaloneChat は scope を持たずに始まる（既定は表示側で internal）", () => {
    expect(createStandaloneChat().scope).toBeUndefined();
  });
});

describe("renameStandaloneChat", () => {
  it("題を変え、索引の行にも反映する（modifiedAt は据え置く）", async () => {
    const provider = makeProvider();
    const chat = makeChat({ title: "AI が付けた題", modifiedAt: "2026-11-01T00:00:00.000Z" });
    await saveStandaloneChat(provider, chat);

    const renamed = await renameStandaloneChat(provider, chat.id, "  自分で付けた題  ");
    expect(renamed?.title).toBe("自分で付けた題");
    expect(renamed?.modifiedAt).toBe("2026-11-01T00:00:00.000Z");

    const stored = await loadStandaloneChat(provider, chat.id);
    expect(stored?.title).toBe("自分で付けた題");
    expect(stored?.messages).toHaveLength(2);
    const index = await loadStandaloneChatIndex(provider);
    expect(index.find((c) => c.id === chat.id)?.title).toBe("自分で付けた題");
  });

  it("空白だけの題・無い会話は何もしない", async () => {
    const provider = makeProvider();
    const chat = makeChat({ title: "元の題" });
    await saveStandaloneChat(provider, chat);

    expect(await renameStandaloneChat(provider, chat.id, "   ")).toBeNull();
    expect((await loadStandaloneChat(provider, chat.id))?.title).toBe("元の題");
    expect(await renameStandaloneChat(provider, "missing", "題")).toBeNull();
  });
});

describe("型の違う索引と会話", () => {
  it("指せない行は落とし、描く欄は文字列にする", async () => {
    const provider = makeProvider();
    await provider.writeAppData!("standalone-chat-index", {
      version: 1,
      chats: [null, 5, { title: "id なし" }, { id: "a", title: { a: 1 }, firstQuestion: { a: 1 }, modifiedAt: 5 }],
    });
    expect(await loadStandaloneChatIndex(provider)).toStrictEqual([
      { id: "a", firstQuestion: "", modifiedAt: "", messageCount: 0 },
    ]);
  });

  it("会話の本文は文字列にする", async () => {
    const provider = makeProvider();
    await provider.writeAppData!("standalone-chat:a", {
      id: "a",
      messages: [null, { role: "user", content: { a: 1 } }],
    });
    expect((await loadStandaloneChat(provider, "a"))!.messages).toStrictEqual([
      { role: "user", content: "", timestamp: "" },
    ]);
  });

  it("添えたノート・素材の id は文字列の配列にする（配列でない値は外し、文字列でない要素は落とす）", async () => {
    // 読み手はそのまま回して描くので、数だと ids.map が無く、オブジェクトの要素は描けない
    const provider = makeProvider();
    await provider.writeAppData!("standalone-chat:a", {
      id: "a",
      messages: [],
      attachedNoteIds: 5,
      attachedAssetIds: ["m1", { a: 1 }, null, 5, "m2"],
    });
    const chat = (await loadStandaloneChat(provider, "a"))!;
    expect(chat.attachedNoteIds).toBeUndefined();
    expect(chat.attachedAssetIds).toStrictEqual(["m1", "m2"]);

    await provider.writeAppData!("standalone-chat:b", {
      id: "b",
      messages: [],
      attachedNoteIds: ["n1", "n2"],
      attachedAssetIds: { a: 1 },
    });
    const other = (await loadStandaloneChat(provider, "b"))!;
    expect(other.attachedNoteIds).toStrictEqual(["n1", "n2"]);
    expect(other.attachedAssetIds).toBeUndefined();
  });
});
