// 公式・共有のテンプレートを「見る」「複製する」の下回りのテスト。
// 見せる中身が、そのテンプレートから作るノートと同じ（ラベル・連動属性まで）であることと、
// 複製が自分のテンプレートとして保存され、共有の中身が記録と合わないときは聞くことを押さえる。

import { describe, it, expect, afterEach, vi } from "vitest";
import type { SharedEntry, SharedEntryType } from "../../lib/storage/shared";
import { __setConfirmResponderForTest } from "../../ui/confirm-dialog";
import { createTemplate, serializeTemplate } from "./save";
import { getAllTemplates } from "./templates";
import { loadTemplateForView, templateViewDocKey } from "./template-view";
import { duplicateTemplateToUser } from "./template-file-io";
import {
  __setUserTemplateProviderForTest,
  listUserTemplates,
  type UserTemplateProvider,
} from "./user-template-store";

// 共有の本文の読み出しだけ差し替える（共有フォルダの実体は使わない）
const sharedBody = { body: "", verified: true };
vi.mock("../sharing/shared-library-store", async (orig) => {
  const actual = await orig<typeof import("../sharing/shared-library-store")>();
  return {
    ...actual,
    readSharedEntryBody: async () => ({
      body: new TextEncoder().encode(sharedBody.body),
      verified: sharedBody.verified,
    }),
    getSharedEntryRoot: () => null,
  };
});

function fakeProvider(): UserTemplateProvider {
  const store = new Map<string, unknown>();
  return {
    readAppData: async (k) => (store.has(k) ? store.get(k)! : null),
    writeAppData: async (k, v) => {
      store.set(k, structuredClone(v));
    },
    listAppDataKeys: async (p) => [...store.keys()].filter((k) => k.startsWith(p)),
    deleteAppData: async (k) => {
      store.delete(k);
    },
  };
}

const sharedEntry = (extra: Record<string, unknown>): SharedEntry =>
  ({
    id: "s1",
    type: "template" as SharedEntryType,
    author: { name: "Bob", email: "bob@example.com" },
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    hash: "sha256:s1",
    prov: { derived_from: [] },
    version: 1,
    extra,
  }) as SharedEntry;

function sharedTemplateBody(): string {
  return serializeTemplate(
    createTemplate({
      name: "Starter log",
      pageTitle: "Starter log",
      blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "Feed", styles: {} }], children: [] }],
      labels: [["b1", "procedure"]],
      attributes: [["b1", { status: "planned" } as never]],
    }),
  );
}

afterEach(() => {
  __setUserTemplateProviderForTest(null);
  __setConfirmResponderForTest(null);
  sharedBody.verified = true;
});

describe("loadTemplateForView", () => {
  it("公式: そのテンプレートから作るノートと同じ本文とラベルを、テンプレートの名前で見せる", async () => {
    const def = getAllTemplates().find((d) => d.source === "official")!;
    const loaded = await loadTemplateForView({ kind: "official", def });
    expect(loaded).not.toBeNull();
    const page = loaded!.doc.pages[0];
    expect(page.blocks.length).toBeGreaterThan(0);
    expect(loaded!.doc.title).toBe(loaded!.title);
    expect(page.title).toBe(loaded!.title);
    loaded!.release();
  });

  it("共有: 付けられた題名で見せ、ラベルと連動属性も渡す", async () => {
    sharedBody.body = sharedTemplateBody();
    const loaded = await loadTemplateForView({ kind: "shared", entry: sharedEntry({ title: "Bob's starter" }) });
    expect(loaded!.title).toBe("Bob's starter");
    expect(loaded!.doc.pages[0].labels).toEqual({ b1: "procedure" });
    expect(loaded!.attributes).toEqual([["b1", { status: "planned" }]]);
  });

  it("共有の中身が記録と合わず、見るのを断ったら null", async () => {
    sharedBody.body = sharedTemplateBody();
    sharedBody.verified = false;
    __setConfirmResponderForTest(() => false);
    expect(await loadTemplateForView({ kind: "shared", entry: sharedEntry({}) })).toBeNull();
  });

  it("共有の中身の形が崩れていても、画面を落とさない（本文が配列でなければ読めない・組の崩れは落とす）", async () => {
    sharedBody.body = JSON.stringify({
      name: "Broken",
      pageTitle: "Broken",
      blocks: [],
      labels: [["b1", "procedure"], "x", [1, 2]],
      attributes: { not: "an array" },
      tableMeta: 5,
    });
    const loaded = await loadTemplateForView({ kind: "shared", entry: sharedEntry({}) });
    expect(loaded!.attributes).toEqual([]);
    expect(loaded!.doc.pages[0].labels).toEqual({ b1: "procedure" });
    expect(loaded!.doc.pages[0].tableMeta).toBeUndefined();

    sharedBody.body = JSON.stringify({ name: "Broken", blocks: "not blocks" });
    await expect(loadTemplateForView({ kind: "shared", entry: sharedEntry({}) })).rejects.toThrow();
  });

  it("保存キーは公式・共有で分かれ、ノートの id と重ならない", () => {
    const def = getAllTemplates().find((d) => d.source === "official")!;
    expect(templateViewDocKey({ kind: "official", def })).toBe(`template-view:official:${def.id}`);
    expect(templateViewDocKey({ kind: "shared", entry: sharedEntry({}) })).toBe("template-view:shared:s1");
  });
});

describe("duplicateTemplateToUser", () => {
  it("公式を複製すると自分のテンプレートが 1 件増え、同じ題名が続くときは重ならない名前にする", async () => {
    const provider = fakeProvider();
    __setUserTemplateProviderForTest(provider);
    const def = getAllTemplates().find((d) => d.source === "official")!;
    const uploadMedia = vi.fn(async () => "x");
    const first = await duplicateTemplateToUser({ kind: "official", def }, { uploadMedia });
    const second = await duplicateTemplateToUser({ kind: "official", def }, { uploadMedia });
    expect(first.status).toBe("duplicated");
    expect(second.status).toBe("duplicated");
    const titles = (await listUserTemplates(provider)).map((r) => r.title);
    expect(titles).toHaveLength(2);
    expect(new Set(titles).size).toBe(2);
    expect(uploadMedia).not.toHaveBeenCalled();
  });

  it("共有を複製すると、ラベルと連動属性を持ったまま自分のテンプレートになる", async () => {
    const provider = fakeProvider();
    __setUserTemplateProviderForTest(provider);
    sharedBody.body = sharedTemplateBody();
    const out = await duplicateTemplateToUser(
      { kind: "shared", entry: sharedEntry({ title: "Bob's starter", description: "Daily feeding" }) },
      { uploadMedia: async () => "x" },
    );
    expect(out.status).toBe("duplicated");
    if (out.status !== "duplicated") return;
    expect(out.record.title).toBe("Bob's starter");
    expect(out.record.description).toBe("Daily feeding");
    expect(out.record.template.labels).toEqual([["b1", "procedure"]]);
    expect(out.record.template.attributes).toEqual([["b1", { status: "planned" }]]);
  });

  it("共有の中身が記録と合わず断ったら、何も保存しない", async () => {
    const provider = fakeProvider();
    __setUserTemplateProviderForTest(provider);
    sharedBody.body = sharedTemplateBody();
    sharedBody.verified = false;
    __setConfirmResponderForTest(() => false);
    const out = await duplicateTemplateToUser({ kind: "shared", entry: sharedEntry({}) }, { uploadMedia: async () => "x" });
    expect(out.status).toBe("cancelled");
    expect(await listUserTemplates(provider)).toHaveLength(0);
  });
});
