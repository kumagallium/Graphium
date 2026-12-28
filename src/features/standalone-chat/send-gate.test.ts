import { afterEach, describe, expect, it, vi } from "vitest";
import { queuePeekSave, registerLivePeek } from "../../lib/peek-save-queue";
import type { GraphiumDocument } from "../../lib/document-types";
import { findEmptyAttachedNotes, hasAttachedMaterial, runStandaloneSendGate, settleAttachedSaves } from "./send-gate";

const doc = (blocks: any[], extra: Record<string, unknown> = {}) =>
  ({ pages: [{ blocks }], ...extra }) as unknown as GraphiumDocument;
const para = (text: string) => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [], children: [] });

const offs: (() => void)[] = [];
afterEach(() => offs.splice(0).forEach((off) => off()));

/** 保存待ちの編集を持つ、開いているエディタ */
function openEditor(key: string, write: () => Promise<void>) {
  let unsaved = true;
  offs.push(
    registerLivePeek(key, {
      hasUnsaved: () => unsaved,
      flush: () => {
        unsaved = false;
        void queuePeekSave(key, doc([]), write).catch(() => {});
      },
    }),
  );
}

describe("settleAttachedSaves（添えたノートを読む前に保存を済ませる）", () => {
  it("打った直後の編集を書き出させ、書き終わってから戻る", async () => {
    let saved = "古い本文";
    openEditor("n1", async () => {
      await new Promise((r) => setTimeout(r, 20));
      saved = "新しい本文";
    });
    await settleAttachedSaves(["n1"]);
    expect(saved).toBe("新しい本文");
  });

  it("ナレッジのページは wiki: 付きの鍵の保存も待つ", async () => {
    let saved = false;
    openEditor("wiki:w1", async () => {
      await new Promise((r) => setTimeout(r, 20));
      saved = true;
    });
    await settleAttachedSaves(["w1"]);
    expect(saved).toBe(true);
  });

  it("保存が失敗しても、終わらなくても、送信は止まらない", async () => {
    openEditor("fail", async () => {
      throw new Error("disk full");
    });
    openEditor("hang", () => new Promise<void>(() => {}));
    await settleAttachedSaves(["fail", "hang"], 30);
  });
});

describe("runStandaloneSendGate（読めるかを決めてから会話を巻き戻す）", () => {
  const run = async (rewinding: boolean, lacking: boolean, readError?: Error) => {
    const calls: string[] = [];
    const result = runStandaloneSendGate({
      signal: new AbortController().signal,
      rewinding,
      settle: async () => void calls.push("settle"),
      decide: async () => (calls.push("decide"), "d"),
      commit: async () => void calls.push("commit"),
      read: async () => {
        calls.push("read");
        if (readError) throw readError;
        return "m";
      },
      lacks: () => lacking,
    });
    await result.catch(() => {});
    return { calls, result };
  };

  it("初回・続きの送信は、保存を待ってから質問を残し、読めなくても質問は残る", async () => {
    expect((await run(false, false)).calls).toEqual(["settle", "decide", "commit", "read"]);
    expect((await run(false, true)).calls).toEqual(["settle", "decide", "commit", "read"]);
  });

  it("再生成・編集して再実行は、読めたと分かってから巻き戻す", async () => {
    expect((await run(true, false)).calls).toEqual(["settle", "decide", "read", "commit"]);
  });

  it("再生成・編集して再実行で読めないときは、会話を変えない", async () => {
    const r = await run(true, true);
    expect(r.calls).not.toContain("commit");
    await expect(r.result).resolves.toMatchObject({ lacking: true });
    const failed = await run(true, false, new Error("gate"));
    expect(failed.calls).not.toContain("commit");
    await expect(failed.result).rejects.toThrow("gate");
  });
});

describe("添えたノートが「このノート」の中身になるか", () => {
  const docs: Record<string, GraphiumDocument> = {
    blank: doc([para("")]),
    heading: doc([{ type: "heading", content: [], children: [] }]),
    text: doc([para("本文")]),
    image: doc([{ type: "image", props: {}, children: [] }]),
    nested: doc([{ ...para(""), children: [{ type: "table", children: [] }] }]),
    pdf: doc([], { sourcePdfFileId: "p1" }),
  };
  const load = vi.fn(async (id: string) => {
    if (!docs[id]) throw new Error("not found");
    return docs[id];
  });

  it("読めて空だったノートだけを空とする（ブロックがあれば本文あり・読めないものは空にしない）", async () => {
    const empty = await findEmptyAttachedNotes([...Object.keys(docs), "gone"], load);
    expect([...empty]).toEqual(["blank", "heading"]);
  });

  it("空のノートだけなら「このノート」の中身が無い。素材があればある", () => {
    const empty = new Set(["blank"]);
    expect(hasAttachedMaterial(["blank"], empty, 0)).toBe(false);
    expect(hasAttachedMaterial(["blank", "text"], empty, 0)).toBe(true);
    expect(hasAttachedMaterial(["blank"], empty, 1)).toBe(true);
    expect(hasAttachedMaterial([], empty, 0)).toBe(false);
  });
});

describe("送る準備の間の停止", () => {
  const run = async (rewinding: boolean, stopAt: "settle" | "read") => {
    const calls: string[] = [];
    const controller = new AbortController();
    // 停止を押した時点の段は、終わらないまま（待たずに戻ることを確かめる）
    const step = (name: "settle" | "read") => () => {
      calls.push(name);
      if (name !== stopAt) return Promise.resolve();
      queueMicrotask(() => controller.abort());
      return new Promise<void>(() => {});
    };
    await expect(
      runStandaloneSendGate({
        signal: controller.signal,
        rewinding,
        settle: step("settle"),
        decide: async () => "d",
        commit: async () => void calls.push("commit"),
        read: step("read"),
        lacks: () => false,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    return calls;
  };

  it("再生成・編集して再実行は、止めたら会話を変えない", async () => {
    expect(await run(true, "settle")).toEqual(["settle"]);
    expect(await run(true, "read")).toEqual(["settle", "read"]);
  });

  it("初回・続きの送信は、止めても質問は会話に残る", async () => {
    expect(await run(false, "settle")).toEqual(["settle", "commit"]);
    expect(await run(false, "read")).toEqual(["settle", "commit", "read"]);
  });
});
