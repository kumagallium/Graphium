// @vitest-environment jsdom
// 控えのファイル・サーバーの応答を、形が崩れていても落ちずに読めることの試験。
// 正しい値は変えず、知らない欄と知らない列挙の文字列は残す

import { afterEach, describe, expect, it, vi } from "vitest";
import { clearGraphLayoutCache, ensureGraphLayouts, hasGraphLayout, saveGraphLayout, clearGraphLayout } from "../features/network-graph/graph-layout";
import { listSnapshots, loadSnapshot } from "../features/version-snapshots/snapshot-store";
import { loadStandaloneChat, loadStandaloneChatIndex } from "../features/standalone-chat/store";
import { loadKbCache, mergeKb } from "../features/world-grounding/kb-cache";
import { computeUsageActivity } from "../features/ai-usage/usage-activity";
import { loadRun, loadPageCopy } from "../features/knowledge-maintenance/run-store";
import { fetchInstrumentInbox } from "../features/instrument-runs/api";
import { groupRuns } from "../features/instrument-runs/series-note";
import { fetchClipInbox } from "../features/web-clip/api";
import { fetchModels } from "../features/ai-assistant/api";
import { getLLMModels, loadSettings } from "../features/settings/store";
import { loadAuthorIdentity } from "../features/identity/store";
import { getRecentNotes } from "../features/navigation/recent-notes-store";
import { ServerFilesystemProvider } from "./storage/providers/server-fs";
import { storedRecords } from "./stored-shape";
import { getActiveProvider } from "./storage/registry";

vi.mock("./storage/registry", () => ({ getActiveProvider: vi.fn() }));

const BROKEN: unknown[] = [5, "", null, { a: 1 }, [null], { toString: 1 }];

const provider = (files: Record<string, unknown>) => {
  const p = {
    readAppData: vi.fn(async (k: string) => structuredClone(files[k] ?? null)),
    writeAppData: vi.fn(async () => {}),
    listAppDataKeys: vi.fn(async () => Object.keys(files)),
  };
  vi.mocked(getActiveProvider).mockReturnValue(p as never);
  return p;
};

const respond = (body: unknown) => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })));
};

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  clearGraphLayoutCache();
});

describe("storedRecords", () => {
  it("正しい並びは同じ参照のまま", () => {
    const list = [{ id: "a", extra: 1 }];
    expect(storedRecords(list, { required: ["id"] })).toBe(list);
  });
  it("直せない要素だけ落とす", () => {
    expect(storedRecords([null, { id: "__proto__" }, { id: 5 }, { id: "a" }], { required: ["id"] })).toEqual([{ id: "a" }]);
  });
});

describe("置き場の控え", () => {
  it("グラフの配置: 崩れた分は捨てて、引く・保存が落ちない", async () => {
    for (const layouts of [...BROKEN, { global: 5 }, { global: {} }, { global: { positions: 5 } }, { global: { positions: { a: null } } }]) {
      clearGraphLayoutCache();
      const p = provider({ "graph-layouts": { version: 1, layouts } });
      await ensureGraphLayouts(p as never);
      expect(hasGraphLayout("global")).toBe(false);
      saveGraphLayout("note:x", { a: { x: 1, y: 2 } }, p as never);
      expect(hasGraphLayout("note:x")).toBe(true);
      clearGraphLayout("note:x", p as never);
    }
    const good = { version: 1, layouts: { global: { positions: { a: { x: 1, y: 2 } }, updatedAt: 3, later: 1 } } };
    clearGraphLayoutCache();
    const p = provider({ "graph-layouts": good });
    expect((await ensureGraphLayouts(p as never)).layouts).toEqual(good.layouts);
  });

  it("版の索引: 崩れた要素は落とし、欄の型違いは直す。読むだけで書かない", async () => {
    for (const raw of BROKEN) {
      const p = provider({ "snapshot-index:n": raw });
      await expect(listSnapshots(p as never, "n")).resolves.toEqual([]);
      expect(p.writeAppData).not.toHaveBeenCalled();
    }
    const good = { id: "s", noteId: "n", version: 1, savedAt: "d", contentHash: "h", origin: "later_kind", extra: 1 };
    const broken = { id: "t", version: "x", label: { a: 1 }, seal: 5 };
    const metas = await listSnapshots(provider({ "snapshot-index:n": [null, broken, good] }) as never, "n");
    expect(metas.map((m) => m.id)).toEqual(["t", "s"]);
    expect(metas[1]).toEqual(good);
    expect(metas[0]).toMatchObject({ version: 0, seal: { receipts: [] } });
    expect(metas[0]!.label).toBeUndefined();
  });

  it("版の全文: ノートの形でないものは無いと扱う", async () => {
    for (const raw of BROKEN) await expect(loadSnapshot(provider({ "snapshot:s": raw }) as never, "s")).resolves.toBeNull();
    await expect(loadSnapshot(provider({ "snapshot:s": { pages: [null] } }) as never, "s")).resolves.toMatchObject({ pages: [] });
  });

  it("会話の索引と本文", async () => {
    for (const raw of BROKEN) {
      await expect(loadStandaloneChatIndex(provider({ "standalone-chat-index": raw, "chat-index": raw }) as never)).resolves.toEqual([]);
    }
    const p = provider({});
    p.readAppData.mockResolvedValue({ version: 1, chats: [null, { id: "a", title: { a: 1 }, later: 1 }] } as never);
    const [row] = await loadStandaloneChatIndex(p as never);
    expect(row).toMatchObject({ id: "a", later: 1 });
    expect(row!.title).toBeUndefined();
    p.readAppData.mockResolvedValue({ id: 5, createdAt: { toString: 1 }, messages: 5 } as never);
    const chat = await loadStandaloneChat(p as never, "a");
    expect(chat).toMatchObject({ id: "a", messages: [] });
    expect(chat!.createdAt).toBeUndefined();
  });

  it("出典の照合の控え", async () => {
    for (const entries of [...BROKEN, [{ id: "a", keywords: [5, null] }]]) {
      provider({ "grounding-kb-cache": { version: 1, entries } });
      const kb = await loadKbCache();
      expect(() => mergeKb(null, kb)).not.toThrow();
      for (const e of kb?.entries ?? []) expect(e.keywords.every((k) => typeof k === "string")).toBe(true);
    }
    const good = { id: "a", verdict: "later", claim: "c", rationale: "r", keywords: ["k"], extra: 1 };
    provider({ "grounding-kb-cache": { version: 1, entries: [good] } });
    expect((await loadKbCache())!.entries).toEqual([good]);
  });

  it("使用の記録: 壊れた 1 件を飛ばす", () => {
    const files = [{ version: 1, writer: "app", session: "s", events: [null, 5, { t: {}, ref: 1 }] }];
    expect(computeUsageActivity(files as never, new Date()).size).toBe(0);
  });

  it("保守の記録と写し", async () => {
    const id = "maint-run-20261224T000000Z-00000000-0000-4000-8000-000000000000";
    const run = {
      formatVersion: 1, id, startedAt: "d", trigger: "later", actor: { via: "app", model: { a: 1 } }, endedAt: 5,
      operations: [{ id: "o", kind: "archive", startedAt: "d", related: [{ wikiId: "w", title: { a: 1 }, role: "archived" }], pages: [], flags: [], later: 1 }],
    };
    const loaded = await loadRun(provider({ [id]: run }) as never, id);
    
    {
      expect(loaded!.actor.model).toBeUndefined();
      expect(loaded!.endedAt).toBeUndefined();
      expect(loaded!.operations[0]).toMatchObject({ later: 1 });
      expect(loaded!.operations[0]!.related[0]!.title).toBeUndefined();
    }
    const copyKey = "maint-copy-20261224T000000Z-00000000-0000-4000-8000-000000000000-0";
    const copy = { formatVersion: 1, wikiId: "w", doc: { title: "t", pages: [null] } };
    await expect(loadPageCopy(provider({ [copyKey]: copy }) as never, copyKey)).resolves.toMatchObject({ doc: { pages: [] } });
    for (const raw of BROKEN) await expect(loadPageCopy(provider({ [copyKey]: raw }) as never, copyKey)).resolves.toBeNull();
  });
});

describe("サーバーの応答", () => {
  it("装置の受け取り待ち", async () => {
    for (const body of [...BROKEN, { runs: [null] }, { runs: [{ id: "a", series: { toString: 1 }, parameters: 5 }] }]) {
      respond(body);
      const runs = await fetchInstrumentInbox();
      expect(() => groupRuns(runs ?? [])).not.toThrow();
    }
  });

  it("クリップの受け取り待ちとモデルの一覧", async () => {
    for (const body of [...BROKEN, { clips: [null] }, { models: [null], default: 5 }]) {
      respond(body);
      await expect(fetchClipInbox()).resolves.toEqual([]);
      await expect(fetchModels()).resolves.toMatchObject({ models: [], default: "" });
    }
    const good = { models: [{ id: "m", name: "n", provider: "later", model_id: "x", api_base: null, extra: 1 }], default: "n" };
    respond(good);
    await expect(fetchModels()).resolves.toEqual(good);
  });

  it("一覧: 並びでない応答は空にせず失敗にする。壊れた要素は落とす", async () => {
    const p = new ServerFilesystemProvider();
    for (const list of [() => p.listFiles(), () => p.listMediaFiles(), () => p.listWikiFiles(), () => p.listSkillFiles()]) {
      for (const body of [5, "", null, { a: 1 }]) {
        respond(body);
        await expect(list()).rejects.toThrow("一覧の応答");
      }
      respond([null, { id: "a", name: 5 }]);
      await expect(list()).resolves.toEqual([{ id: "a", name: "" }]);
    }
  });
});

describe("端末の控え", () => {
  it("設定と登録済みモデル", () => {
    for (const raw of [...BROKEN, { disabledTools: 5, embeddingModel: 5, chatModel: { a: 1 } }]) {
      localStorage.setItem("graphium-settings", JSON.stringify(raw));
      const s = loadSettings();
      expect(Array.isArray(s.disabledTools)).toBe(true);
      expect(typeof s.embeddingModel).toBe("string");
      expect(typeof (s.chatModel ?? "")).toBe("string");
      localStorage.setItem("graphium-llm-models", JSON.stringify(raw));
      expect(Array.isArray(getLLMModels())).toBe(true);
    }
    localStorage.setItem("graphium-llm-models", JSON.stringify([null, { id: "a", name: { toString: 1 }, later: 1 }]));
    expect(getLLMModels()).toEqual([{ id: "a", name: "", provider: "", modelId: "", apiKey: "", later: 1 }]);
    localStorage.setItem("graphium-settings", JSON.stringify({ disabledTools: ["x"], displayCurrency: "later" }));
    expect(loadSettings()).toMatchObject({ disabledTools: ["x"], displayCurrency: "later" });
  });

  it("投稿者と最近のノート", () => {
    for (const raw of BROKEN) {
      localStorage.setItem("graphium-author-identity", JSON.stringify(raw));
      localStorage.setItem("graphium-recent-notes", JSON.stringify(raw));
      expect(loadAuthorIdentity()).toBeNull();
      expect(getRecentNotes()).toEqual([]);
    }
    localStorage.setItem("graphium-author-identity", JSON.stringify({ name: "a", email: "a@b", public_key: { a: 1 } }));
    expect(loadAuthorIdentity()).toEqual({ name: "a", email: "a@b" });
    localStorage.setItem("graphium-recent-notes", JSON.stringify([null, { noteId: "n", title: { toString: 1 } }]));
    expect(getRecentNotes()).toEqual([{ noteId: "n", title: "", lastAccessedAt: "" }]);
  });
});
