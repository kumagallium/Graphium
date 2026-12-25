import { describe, it, expect, vi } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { listSnapshots, loadSnapshot, takeSnapshot } from "./snapshot-store";
import { buildRestoredNote, restoreNoteToSnapshot, runNoteRestore } from "./restore-note";

function makeDoc(text: string, extra: Partial<GraphiumDocument> = {}): GraphiumDocument {
  return {
    version: 6,
    title: "実験記録",
    pages: [
      {
        id: "main",
        title: "実験記録",
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text, styles: {} }] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-02T00:00:00Z",
    ...extra,
  };
}

/** ノート 1 件と app データを持つだけのプロバイダ */
function makeProvider(current: GraphiumDocument) {
  const store = new Map<string, unknown>();
  let saved = current;
  const provider = {
    loadFile: async () => structuredClone(saved),
    readAppData: async (k: string) => store.get(k) ?? null,
    writeAppData: async (k: string, v: unknown) => {
      store.set(k, structuredClone(v));
    },
  } as unknown as StorageProvider;
  const write = vi.fn(async (doc: GraphiumDocument) => {
    saved = doc;
  });
  return { provider, write, current: () => saved };
}

const textOf = (doc: GraphiumDocument | null) => (doc?.pages[0].blocks[0] as any).content[0].text;

describe("restoreNoteToSnapshot", () => {
  it("戻す直前の状態を版に残してから、版の内容を書き、履歴に残す", async () => {
    const env = makeProvider(makeDoc("消してしまった本文"));
    const taken = await takeSnapshot(env.provider, "n1", makeDoc("初期案"));

    const res = await restoreNoteToSnapshot({
      provider: env.provider,
      noteId: "n1",
      snapshotId: taken.meta.id,
      beforeLabel: "戻す前",
      write: env.write,
    });

    expect(res.status).toBe("restored");
    expect(textOf(env.current())).toBe("初期案");
    const revisions = env.current().documentProvenance!.revisions;
    const activities = env.current().documentProvenance!.activities;
    expect(revisions).toHaveLength(1);
    expect(activities[0].type).toBe("snapshot_restore");

    const metas = await listSnapshots(env.provider, "n1");
    expect(metas.map((m) => m.label)).toEqual([undefined, "戻す前"]);
    expect(textOf(await loadSnapshot(env.provider, metas[1].id))).toBe("消してしまった本文");
  });

  it("戻す直前の版を残せなければ、ノートは書き換えない", async () => {
    const env = makeProvider(makeDoc("今の本文"));
    const taken = await takeSnapshot(env.provider, "n1", makeDoc("初期案"));
    (env.provider as any).writeAppData = async () => {
      throw new Error("disk full");
    };

    await expect(
      restoreNoteToSnapshot({
        provider: env.provider,
        noteId: "n1",
        snapshotId: taken.meta.id,
        beforeLabel: "戻す前",
        write: env.write,
      }),
    ).rejects.toThrow("disk full");
    expect(env.write).not.toHaveBeenCalled();
    expect(textOf(env.current())).toBe("今の本文");
  });

  it("新しい版の形の版・無い版は戻さない", async () => {
    const env = makeProvider(makeDoc("今の本文"));
    const newer = await takeSnapshot(env.provider, "n1", makeDoc("x", { version: 99 as never }));
    const common = { provider: env.provider, noteId: "n1", beforeLabel: "戻す前", write: env.write };
    expect((await restoreNoteToSnapshot({ ...common, snapshotId: newer.meta.id })).status).toBe("newer");
    expect((await restoreNoteToSnapshot({ ...common, snapshotId: "none" })).status).toBe("missing");
    expect(env.write).not.toHaveBeenCalled();
    // 版も増やさない
    expect(await listSnapshots(env.provider, "n1")).toHaveLength(1);
  });
});

describe("restoreNoteToSnapshot: 版の読み方を渡したとき", () => {
  it("渡した読み方で読んだ中身に戻す（画面で見せた版と同じ中身）", async () => {
    const env = makeProvider(makeDoc("今の本文"));
    const taken = await takeSnapshot(env.provider, "n1", makeDoc("版のファイルの中身"));
    const loadVersion = vi.fn(async () => makeDoc("固定したときの中身"));

    const res = await restoreNoteToSnapshot({
      provider: env.provider,
      noteId: "n1",
      snapshotId: taken.meta.id,
      beforeLabel: "戻す前",
      write: env.write,
      loadVersion,
    });

    expect(res.status).toBe("restored");
    expect(loadVersion).toHaveBeenCalledWith(env.provider, taken.meta.id);
    expect(textOf(env.current())).toBe("固定したときの中身");
    // 戻す直前の状態は、読み方に関わらず版に残る
    const kept = (await listSnapshots(env.provider, "n1")).find((m) => m.label === "戻す前");
    expect(textOf(await loadSnapshot(env.provider, kept!.id))).toBe("今の本文");
  });

  it("渡した読み方が版を返さなければ、何も書かない", async () => {
    const env = makeProvider(makeDoc("今の本文"));
    const res = await restoreNoteToSnapshot({
      provider: env.provider,
      noteId: "n1",
      snapshotId: "any",
      beforeLabel: "戻す前",
      write: env.write,
      loadVersion: async () => null,
    });
    expect(res.status).toBe("missing");
    expect(env.write).not.toHaveBeenCalled();
    expect(await listSnapshots(env.provider, "n1")).toHaveLength(0);
  });
});

describe("buildRestoredNote", () => {
  it("フォルダ・会話・派生の線は今のまま残し、本文と題は版のものにする", () => {
    const current = makeDoc("今", {
      title: "新しい題",
      noteContexts: ["研究"],
      chats: [{ id: "c1" } as never],
      noteLinks: [{ targetNoteId: "derived", sourceBlockId: "b1", type: "derived_from" }],
      fullWidth: true,
    });
    const snapshot = makeDoc("昔", { title: "古い題", noteContexts: ["下書き"] });

    const out = buildRestoredNote(current, snapshot);

    expect(out.title).toBe("古い題");
    expect(textOf(out)).toBe("昔");
    expect(out.noteContexts).toEqual(["研究"]);
    expect(out.chats).toEqual(current.chats);
    expect(out.noteLinks).toEqual(current.noteLinks);
    expect(out.fullWidth).toBe(true);
  });

  it("今のノートに無い置き場や会話は、版から持ち込まない", () => {
    const out = buildRestoredNote(
      makeDoc("今"),
      makeDoc("昔", { noteContexts: ["下書き"], chats: [{ id: "c1" } as never] }),
    );
    expect("noteContexts" in out).toBe(false);
    expect("chats" in out).toBe(false);
  });
});

// エディタ側の順序。古いエディタは、打ちかけの本文を持ったまま、締められていなければいつでも保存できる
describe("runNoteRestore", () => {
  async function setup() {
    const env = makeProvider(makeDoc("保存ずみの本文"));
    const taken = await takeSnapshot(env.provider, "n1", makeDoc("初期案"));
    const editor = { locked: false, blocked: false };
    const oldEditorSave = async () => {
      if (editor.blocked) return false;
      await env.write(makeDoc("打ちかけの本文"));
      return true;
    };
    const run = (over: Partial<Parameters<typeof runNoteRestore>[0]> = {}) =>
      runNoteRestore({
        lockInput: () => {
          editor.locked = true;
          return () => {
            editor.locked = false;
          };
        },
        flushUnsaved: async () => {
          expect(editor.locked).toBe(true);
          return oldEditorSave();
        },
        blockWrites: () => {
          editor.blocked = true;
          return () => {
            editor.blocked = false;
          };
        },
        restore: () =>
          restoreNoteToSnapshot({
            provider: env.provider,
            noteId: "n1",
            snapshotId: taken.meta.id,
            beforeLabel: "戻す前",
            write: env.write,
          }),
        ...over,
      });
    return { env, editor, oldEditorSave, run };
  }

  it("未保存を確定してから直前の版を残して差し替え、そのあと古いエディタには書かせない", async () => {
    const { env, editor, oldEditorSave, run } = await setup();

    expect((await run()).status).toBe("restored");

    const metas = await listSnapshots(env.provider, "n1");
    expect(metas[metas.length - 1].label).toBe("戻す前");
    expect(textOf(await loadSnapshot(env.provider, metas[metas.length - 1].id))).toBe("打ちかけの本文");
    // 作り直される前の古いエディタが保存しようとしても、戻した内容は残る
    expect(await oldEditorSave()).toBe(false);
    expect(textOf(env.current())).toBe("初期案");
    expect(editor).toEqual({ locked: true, blocked: true });
  });

  it("未保存を確定できなければ、何も残さず差し替えず、締めを解く", async () => {
    const { env, editor, run } = await setup();

    await expect(run({ flushUnsaved: async () => false })).rejects.toThrow();

    expect(env.write).not.toHaveBeenCalled();
    expect(await listSnapshots(env.provider, "n1")).toHaveLength(1);
    expect(editor).toEqual({ locked: false, blocked: false });
  });

  it("戻すのに失敗した・戻さなかったときは締めを解く", async () => {
    const failed = await setup();
    await expect(
      failed.run({
        restore: async () => {
          throw new Error("disk full");
        },
      }),
    ).rejects.toThrow("disk full");
    expect(failed.editor).toEqual({ locked: false, blocked: false });

    const newer = await setup();
    expect((await newer.run({ restore: async () => ({ status: "newer" }) })).status).toBe("newer");
    expect(newer.editor).toEqual({ locked: false, blocked: false });
  });
});
