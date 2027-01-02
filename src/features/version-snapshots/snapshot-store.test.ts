import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import {
  listSnapshots,
  loadSnapshot,
  takeSnapshot,
  renameSnapshot,
  deleteSnapshot,
  buildRestoredDocument,
} from "./snapshot-store";
import { BASE_DOCUMENT_VERSION } from "../../lib/document-version";
import { lostFutureFields, withFutureFields } from "../../lib/document-unknown-fields.test-helpers";

/** readAppData / writeAppData だけを in-memory で実装した最小プロバイダ */
function makeProvider(): StorageProvider {
  const store = new Map<string, unknown>();
  return {
    readAppData: async (k: string) => (store.has(k) ? store.get(k) : null),
    writeAppData: async (k: string, v: unknown) => {
      store.set(k, v);
    },
  } as unknown as StorageProvider;
}

/** 1 段落だけのノート doc を作る */
function makeDoc(text: string): GraphiumDocument {
  return {
    version: 5,
    title: "予算申請書",
    pages: [
      {
        id: "p1",
        title: "予算申請書",
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text }] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  };
}

describe("snapshot-store", () => {
  it("版を残すと v1 から採番され、全文が読み戻せる", async () => {
    const provider = makeProvider();
    const res = await takeSnapshot(provider, "note-1", makeDoc("初期案"));
    expect(res.status).toBe("created");
    expect(res.meta.version).toBe(1);

    const metas = await listSnapshots(provider, "note-1");
    expect(metas).toHaveLength(1);

    const doc = await loadSnapshot(provider, res.meta.id);
    expect(doc?.pages[0].blocks[0].content[0].text).toBe("初期案");
  });

  it("内容を変えて残すと version が増える", async () => {
    const provider = makeProvider();
    await takeSnapshot(provider, "note-1", makeDoc("初期案"));
    const res2 = await takeSnapshot(provider, "note-1", makeDoc("予算増額版"));
    expect(res2.status).toBe("created");
    expect(res2.meta.version).toBe(2);
    expect(await listSnapshots(provider, "note-1")).toHaveLength(2);
  });

  it("一覧を読めなかったときは版を残さず、過去の版を一覧から消さない", async () => {
    const provider = makeProvider();
    await takeSnapshot(provider, "note-1", makeDoc("初期案"));
    await takeSnapshot(provider, "note-1", makeDoc("増額版"));
    const read = provider.readAppData!;
    // 通信の失敗。ふつうの読み込みは「無い」と同じ null を返す
    const failing = {
      ...provider,
      readAppData: async () => null,
      readAppDataStrict: async () => {
        throw new Error("appdata read failed: 503");
      },
    } as unknown as StorageProvider;
    await expect(takeSnapshot(failing, "note-1", makeDoc("三つ目"))).rejects.toThrow("503");
    expect((await listSnapshots({ ...provider, readAppData: read } as StorageProvider, "note-1")).map((m) => m.version)).toEqual([1, 2]);
  });

  it("直近と同一内容なら新しい版を作らない（unchanged）", async () => {
    const provider = makeProvider();
    const doc = makeDoc("同じ本文");
    await takeSnapshot(provider, "note-1", doc);
    const again = await takeSnapshot(provider, "note-1", doc);
    expect(again.status).toBe("unchanged");
    expect(again.meta.version).toBe(1);
    expect(await listSnapshots(provider, "note-1")).toHaveLength(1);
  });

  it("force指定なら第1ページが同一でも切替直前の全文を新しい版として残す", async () => {
    const provider = makeProvider();
    const first = { ...makeDoc("同じ本文"), title: "初期タイトル" };
    const latest = { ...makeDoc("同じ本文"), title: "切替直前タイトル" };
    await takeSnapshot(provider, "knowledge-schema", first);

    const forced = await takeSnapshot(
      provider,
      "knowledge-schema",
      latest,
      "Knowledge Schema backup (ja)",
      undefined,
      true,
    );

    expect(forced.status).toBe("created");
    expect(forced.meta.version).toBe(2);
    expect((await loadSnapshot(provider, forced.meta.id))?.title).toBe("切替直前タイトル");
  });

  it("ノートごとに採番が独立する", async () => {
    const provider = makeProvider();
    await takeSnapshot(provider, "note-1", makeDoc("A"));
    const other = await takeSnapshot(provider, "note-2", makeDoc("B"));
    expect(other.meta.version).toBe(1);
  });

  it("ラベルを付け外しできる", async () => {
    const provider = makeProvider();
    const res = await takeSnapshot(provider, "note-1", makeDoc("初期案"));
    expect(res.meta.label).toBeUndefined();

    await renameSnapshot(provider, "note-1", res.meta.id, "予算増額版");
    expect((await listSnapshots(provider, "note-1"))[0].label).toBe("予算増額版");

    await renameSnapshot(provider, "note-1", res.meta.id, "   ");
    expect((await listSnapshots(provider, "note-1"))[0].label).toBeUndefined();
  });

  it("版を削除するとメタも全文も消える", async () => {
    const provider = makeProvider();
    const res = await takeSnapshot(provider, "note-1", makeDoc("初期案"));
    await deleteSnapshot(provider, "note-1", res.meta.id);
    expect(await listSnapshots(provider, "note-1")).toHaveLength(0);
    expect(await loadSnapshot(provider, res.meta.id)).toBeNull();
  });

  it("takeSnapshot に渡したラベルが保存される", async () => {
    const provider = makeProvider();
    const res = await takeSnapshot(provider, "note-1", makeDoc("初期案"), "たたき台");
    expect(res.meta.label).toBe("たたき台");
  });
});

describe("buildRestoredDocument", () => {
  it("内容は版から、作成日時と編集履歴チェーンは現在から引き継ぐ", () => {
    const snapshot = { ...makeDoc("初期案"), title: "旧タイトル" };
    const current: GraphiumDocument = {
      ...makeDoc("編集後の内容"),
      title: "新タイトル",
      createdAt: "2026-02-02T00:00:00Z",
      documentProvenance: { revisions: [], activities: [], agents: [{ id: "agent_human", type: "human", label: "user" }] },
    };
    const restored = buildRestoredDocument(current, snapshot);
    expect(restored.pages[0].blocks[0].content[0].text).toBe("初期案");
    expect(restored.title).toBe("旧タイトル");
    expect(restored.createdAt).toBe("2026-02-02T00:00:00Z");
    expect(restored.documentProvenance).toBe(current.documentProvenance);
    expect(new Date(restored.modifiedAt).getTime()).toBeGreaterThan(new Date(snapshot.modifiedAt).getTime());
  });

  it("スキルの版同期情報（version / defaultPromptHash）は現在を維持し、説明は版に戻す", () => {
    const snapshot: GraphiumDocument = {
      ...makeDoc("旧プロンプト"),
      source: "skill",
      skillMeta: { description: "旧説明", availableForIngest: true, createdAt: "2026-01-01T00:00:00Z", systemSkillId: "default-voice-ja", systemSkillVersion: 1, defaultPromptHash: "old-hash" },
    };
    const current: GraphiumDocument = {
      ...makeDoc("現プロンプト"),
      source: "skill",
      skillMeta: { description: "現説明", availableForIngest: false, createdAt: "2026-01-05T00:00:00Z", systemSkillId: "default-voice-ja", systemSkillVersion: 3, defaultPromptHash: "new-hash" },
    };
    const restored = buildRestoredDocument(current, snapshot);
    expect(restored.skillMeta?.description).toBe("旧説明");
    expect(restored.skillMeta?.createdAt).toBe("2026-01-05T00:00:00Z");
    expect(restored.skillMeta?.systemSkillVersion).toBe(3);
    expect(restored.skillMeta?.defaultPromptHash).toBe("new-hash");
  });

  it("Knowledge Schemaは本文と言語に対応する版同期情報もスナップショットから戻す", () => {
    const snapshot: GraphiumDocument = {
      ...makeDoc("日本語の既定本文"),
      source: "skill",
      skillMeta: {
        description: "日本語",
        availableForIngest: false,
        createdAt: "2026-01-01T00:00:00Z",
        systemSkillId: "knowledge-schema",
        language: "ja",
        systemSkillVersion: 2,
        defaultPromptHash: "ja-hash",
      },
    };
    const current: GraphiumDocument = {
      ...makeDoc("English default"),
      source: "skill",
      skillMeta: {
        description: "English",
        availableForIngest: false,
        createdAt: "2026-01-05T00:00:00Z",
        systemSkillId: "knowledge-schema",
        language: "en",
        systemSkillVersion: 3,
        defaultPromptHash: "en-hash",
      },
    };

    const restored = buildRestoredDocument(current, snapshot);

    expect(restored.skillMeta?.language).toBe("ja");
    expect(restored.skillMeta?.systemSkillVersion).toBe(2);
    expect(restored.skillMeta?.defaultPromptHash).toBe("ja-hash");
    expect(restored.skillMeta?.createdAt).toBe("2026-01-05T00:00:00Z");
  });
});

describe("buildRestoredDocument: 知らない欄と 2 ページ目以降", () => {
  const NOW = "2026-12-07T00:00:00.000Z";
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 直す前の式（参照実装）。buildRestoredDocument の従来の組み立てをそのまま写したもの */
  function reference(current: GraphiumDocument, snapshot: GraphiumDocument): GraphiumDocument {
    return {
      ...snapshot,
      createdAt: current.createdAt,
      documentProvenance: current.documentProvenance,
      sharedRef: current.sharedRef,
      sourceDate: current.sourceDate,
      sourceDateKind: current.sourceDateKind,
      modifiedAt: new Date().toISOString(),
      skillMeta: current.skillMeta && snapshot.skillMeta
        ? current.skillMeta.systemSkillId === "knowledge-schema" &&
          snapshot.skillMeta.systemSkillId === "knowledge-schema"
          ? { ...snapshot.skillMeta, createdAt: current.skillMeta.createdAt }
          : {
            ...snapshot.skillMeta,
            createdAt: current.skillMeta.createdAt,
            systemSkillVersion: current.skillMeta.systemSkillVersion,
            defaultPromptHash: current.skillMeta.defaultPromptHash,
          }
        : (snapshot.skillMeta ?? current.skillMeta),
    };
  }

  const wiki = (text: string, version: GraphiumDocument["version"] = BASE_DOCUMENT_VERSION): GraphiumDocument => ({
    ...makeDoc(text),
    version,
    source: "ai",
    wikiMeta: { kind: "atom", derivedFromNotes: [], generatedAt: "2026-01-01T00:00:00Z", generatedBy: "x" } as never,
  });
  const skill = (text: string, systemSkillId: string, version: GraphiumDocument["version"] = BASE_DOCUMENT_VERSION): GraphiumDocument => ({
    ...makeDoc(text),
    version,
    source: "skill",
    skillMeta: {
      description: text,
      availableForIngest: true,
      createdAt: "2026-01-0" + (text.length % 9) + "T00:00:00Z",
      systemSkillId,
      systemSkillVersion: text.length,
      defaultPromptHash: "h-" + text,
    },
  });

  it("知らないものが無い current では、直す前の式と同じ結果（ナレッジ・スキル・版の番号違い）", () => {
    const pairs: [GraphiumDocument, GraphiumDocument][] = [
      [wiki("今"), wiki("昔")],
      [wiki("今", 4), wiki("昔", 6)],
      [skill("今", "default-voice-ja"), skill("昔の本文", "default-voice-ja")],
      [skill("今", "knowledge-schema"), skill("昔の本文", "knowledge-schema")],
      [skill("今", "knowledge-schema"), skill("昔の本文", "default-voice-ja")],
      [skill("今", "default-voice-ja", 5), skill("昔の本文", "default-voice-ja", 6)],
      [makeDoc("今"), makeDoc("昔")],
      [{ ...makeDoc("今"), version: 6 }, makeDoc("昔")],
    ];
    for (const [current, snapshot] of pairs) {
      expect(buildRestoredDocument(current, snapshot)).toEqual(reference(current, snapshot));
    }
  });

  it("current にだけある知らない欄・2 ページ目以降が結果に残る（文書・先頭ページ・wikiMeta・skillMeta）", () => {
    for (const [current, snapshot] of [
      [wiki("今"), wiki("昔")],
      [skill("今", "default-voice-ja"), skill("昔の本文", "default-voice-ja")],
    ] as [GraphiumDocument, GraphiumDocument][]) {
      const seeded = withFutureFields(current, { newerVersion: false });
      const out = buildRestoredDocument(seeded, snapshot);
      expect(lostFutureFields(out, seeded)).toEqual([]);
      // 知っている欄は従来どおり版から
      expect(out.pages[0].blocks[0].content[0].text).toBe(snapshot.pages[0].blocks[0].content[0].text);
      expect(out.modifiedAt).toBe(NOW);
    }
  });

  it("版と current の両方にある知らない欄は current の値", () => {
    const current = { ...makeDoc("今"), futureFlag: "cur" } as unknown as GraphiumDocument;
    current.pages = [{ ...current.pages[0], futurePageField: "cur" } as never];
    const snapshot = { ...makeDoc("昔"), futureFlag: "snap", futureOnlySnap: 1 } as unknown as GraphiumDocument;
    snapshot.pages = [{ ...snapshot.pages[0], futurePageField: "snap" } as never];
    const out = buildRestoredDocument(current, snapshot) as unknown as Record<string, unknown>;
    expect(out.futureFlag).toBe("cur");
    expect(out.futureOnlySnap).toBe(1);
    expect((out.pages as Record<string, unknown>[])[0].futurePageField).toBe("cur");
  });

  it("版にだけある知らない欄・版の 2 ページ目以降は残る（直す前と同じ）", () => {
    const current = { ...makeDoc("今"), futureCurrent: 1 } as unknown as GraphiumDocument;
    const snapshot = withFutureFields(makeDoc("昔"), { newerVersion: false });
    const out = buildRestoredDocument(current, snapshot);
    expect(out.pages.map((p) => p.id)).toEqual(snapshot.pages.map((p) => p.id));
    expect((out as unknown as Record<string, unknown>).futureFlag).toBe(true);
    expect((out as unknown as Record<string, unknown>).futureCurrent).toBe(1);
  });

  it("current の 2 ページ目以降は current のものになり、先頭ページの id も current のもの", () => {
    const current = withFutureFields(makeDoc("今"), { newerVersion: false });
    const snapshot = {
      ...makeDoc("昔"),
      pages: [{ ...makeDoc("昔").pages[0], id: "snap-first" }, { ...makeDoc("昔").pages[0], id: "snap-2" }],
    } as GraphiumDocument;
    const out = buildRestoredDocument(current, snapshot);
    expect(out.pages.map((p) => p.id)).toEqual(current.pages.map((p) => p.id));
    expect(out.pages[0].blocks[0].content[0].text).toBe("昔");
  });

  it("版の番号が違い、current に知らないものがあるとき: 両方を移行して最新の番号で書く", () => {
    const heading = {
      id: "h1",
      type: "heading",
      props: { level: 2 },
      content: [{ type: "text", text: "1. 前処理", styles: {} }],
      children: [],
    };
    const snapshot = {
      ...makeDoc("昔"),
      version: 5,
      pages: [{ ...makeDoc("昔").pages[0], blocks: [heading], labels: { h1: "procedure" } }],
    } as unknown as GraphiumDocument;
    const current = withFutureFields({ ...makeDoc("今"), version: BASE_DOCUMENT_VERSION }, { newerVersion: false });
    const snapshotCopy = structuredClone(snapshot);
    const currentCopy = structuredClone(current);

    const out = buildRestoredDocument(current, snapshot);

    expect(out.version).toBe(BASE_DOCUMENT_VERSION);
    expect(out.pages[0].blocks[0].type).toBe("step");
    expect(out.pages[0].blocks[0].id).toBe("h1");
    expect(out.pages.slice(1)).toEqual(current.pages.slice(1));
    expect(lostFutureFields(out, current)).toEqual([]);
    expect(snapshot).toEqual(snapshotCopy);
    expect(current).toEqual(currentCopy);
  });
});

describe("読めない要素を含む版の一覧", () => {
  const KEY = "snapshot-index:note-x";
  const broken = [null, { snapshotId: "別の欄名" }, { id: "s1", version: "3", savedAt: 5, label: { a: 1 } }];

  async function seeded(value: unknown) {
    const provider = makeProvider();
    await provider.writeAppData!(KEY, structuredClone(value));
    return provider;
  }

  it("版を足す・名前を変える・消す操作で、ほかの要素と欄がそのまま残る", async () => {
    const provider = await seeded(broken);
    const { meta } = await takeSnapshot(provider, "note-x", makeDoc("a"));
    let raw = (await provider.readAppData!(KEY)) as any[];
    expect(raw.slice(0, 3)).toEqual(broken);
    await renameSnapshot(provider, "note-x", meta.id, "名前");
    raw = (await provider.readAppData!(KEY)) as any[];
    expect(raw.slice(0, 3)).toEqual(broken);
    expect(raw[3].label).toBe("名前");
    await deleteSnapshot(provider, "note-x", meta.id);
    expect(await provider.readAppData!(KEY)).toEqual(broken);
  });

  it("並びでない形は上書きしない", async () => {
    const provider = await seeded({ a: 1 });
    await expect(takeSnapshot(provider, "note-x", makeDoc("a"))).rejects.toThrow();
    expect(await provider.readAppData!(KEY)).toEqual({ a: 1 });
  });
});
