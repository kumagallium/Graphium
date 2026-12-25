// forkSharedNote のテスト。共有ノートの読み出しは Tauri invoke をモックする。
// 見るのは 2 点だけ:
//   - forkedFrom に出どころが記録される
//   - noteContexts（共有元のフォルダ）は引き継がない
//   - memoQuotes（共有元の端末のメモへの紐づけ）は引き継がない。引用ブロックの本文は残る

import { describe, it, expect, beforeEach, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import { forkSharedNote } from "./fork-note";
import { computeSharedEntryHash } from "../../lib/storage/shared/hash";
import type { SharedEntry } from "../../lib/storage/shared";
import type { GraphiumDocument } from "../../lib/document-types";

const ROOT = "/tmp/shared";
const SHARED_ID = "0195e000-0000-7000-8000-000000000001";

const sharedDoc = {
  version: 5,
  title: "焼結の手順",
  pages: [{ id: "p1", title: "焼結の手順", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
  noteContexts: ["卒論/焼結"],
  createdAt: "2026-05-04T00:00:00Z",
  modifiedAt: "2026-05-04T00:00:00Z",
} as unknown as GraphiumDocument;

/** provider.read が返す形（Rust 側の shared_read の戻り値と同じ JSON） */
async function installEntry(doc: GraphiumDocument): Promise<void> {
  const body = new TextEncoder().encode(JSON.stringify(doc));
  const base: SharedEntry = {
    id: SHARED_ID,
    type: "note",
    author: { name: "Tanaka", email: "tanaka@example.com" },
    created_at: "2026-05-01T00:00:00Z",
    updated_at: "2026-05-04T00:00:00Z",
    hash: "",
    prov: { derived_from: [] },
    extra: { title: doc.title },
  };
  const entry = { ...base, hash: await computeSharedEntryHash(base, body) };
  // provider が読む形（Rust の shared_read が返す JSON）
  const stored = JSON.stringify({ entry, body_base64: btoa(String.fromCharCode(...body)) });
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === "shared_read") return stored;
    throw new Error(`unmocked: ${cmd}`);
  });
}

beforeEach(async () => {
  await installEntry(sharedDoc);
});

describe("forkSharedNote", () => {
  it("forkedFrom に共有元が記録される", async () => {
    const r = await forkSharedNote(SHARED_ID, { root: ROOT });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.forkedFrom?.sharedId).toBe(SHARED_ID);
    expect(r.doc.forkedFrom?.authorEmail).toBe("tanaka@example.com");
  });

  it("共有元のフォルダ（noteContexts）は引き継がない", async () => {
    const r = await forkSharedNote(SHARED_ID, { root: ROOT });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.noteContexts).toBeUndefined();
  });

  it("共有元の端末のメモへの紐づけ（memoQuotes）は引き継がない。本文のブロックは残る", async () => {
    const withQuote = {
      ...sharedDoc,
      pages: [
        {
          ...sharedDoc.pages[0],
          blocks: [{ id: "q1", type: "quote", content: [{ type: "text", text: "引用", styles: {} }] }],
          memoQuotes: { q1: { captureId: "cap_1", quotedAt: "2026-05-01T00:00:00Z", quotedText: "引用" } },
        },
      ],
    } as unknown as GraphiumDocument;
    await installEntry(withQuote);
    const r = await forkSharedNote(SHARED_ID, { root: ROOT });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.pages[0].memoQuotes).toBeUndefined();
    expect(r.doc.pages[0].blocks).toHaveLength(1);
  });

  it("送り手が含めた会話（chats）は残る。役は利用者と AI だけになり、MCP の画面は外れる", async () => {
    // 設定の「共有に AI チャットと編集来歴を含める」をオンにして共有すると、本文に会話が入る
    await installEntry({
      ...sharedDoc,
      chats: [
        {
          id: "c1",
          scopeBlockId: "",
          scopeType: "page",
          messages: [
            { role: "user", content: "焼き時間の目安は？", timestamp: "t1" },
            {
              role: "assistant",
              content: "35 分です",
              timestamp: "t2",
              appPanels: [{ server: "s", tool: "t", resourceUri: "ui://s/t", input: {} }],
            },
            { role: "system", content: "名乗れない役", timestamp: "t3" },
          ],
          createdAt: "t",
          modifiedAt: "t",
        },
      ],
    } as unknown as GraphiumDocument);
    const r = await forkSharedNote(SHARED_ID, { root: ROOT });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.chats).toHaveLength(1);
    expect(r.doc.chats![0].messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "焼き時間の目安は？"],
      ["assistant", "35 分です"],
      ["assistant", "名乗れない役"],
    ]);
    expect(JSON.stringify(r.doc.chats)).not.toContain("ui://");
  });
});

describe("forkSharedNote — 他人が決めた画面", () => {
  it("入れ子も含めて mcpApp に「開くまで読み込まない」印が付く", async () => {
    const panel = { id: "m", type: "mcpApp", props: { server: "s", tool: "t" }, children: [] };
    await installEntry({
      ...sharedDoc,
      pages: [{ ...sharedDoc.pages[0], blocks: [{ id: "p", type: "paragraph", props: {}, children: [panel] }, panel] }],
    } as unknown as GraphiumDocument);
    const r = await forkSharedNote(SHARED_ID, { root: ROOT });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const blocks = r.doc.pages[0].blocks as any[];
    expect(blocks[0].children[0].props.openGate).toBe("ai");
    expect(blocks[1].props.openGate).toBe("ai");
  });
});

describe("forkSharedNote — 表の行のつながり", () => {
  const cell = (text: string, styles: Record<string, unknown> = {}) => ({
    type: "tableCell",
    content: [{ type: "text", text, styles }],
  });
  const planDoc = {
    ...sharedDoc,
    title: "食パンの計画",
    kind: "plan",
    pages: [
      {
        id: "p1",
        title: "食パンの計画",
        blocks: [
          {
            id: "tbl-1",
            type: "table",
            content: {
              type: "tableContent",
              rows: [
                { cells: [cell("工程")] },
                { cells: [cell("@こね", { textColor: "blue", tableRowIdentity: "row_a" })] },
              ],
            },
            children: [],
          },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
        tableMeta: { "tbl-1": { columns: { 工程: ["note-link"] }, noteLinks: { "@こね": "teacher-note" } } },
      },
    ],
  } as unknown as GraphiumDocument;

  it("isLocalNote を渡すと、この端末に無いノートへの行のつながりが外れる（行の id は残る）", async () => {
    await installEntry(planDoc);
    const result = await forkSharedNote(SHARED_ID, { root: ROOT, isLocalNote: () => false });
    if (!result.ok) throw new Error(result.error);
    const page = result.doc.pages[0] as any;
    expect(page.tableMeta["tbl-1"].noteLinks).toBeUndefined();
    expect(page.blocks[0].content.rows[1].cells[0].content[0]).toEqual({
      type: "text",
      text: "こね",
      styles: { tableRowIdentity: "row_a" },
    });
    // 計画の種類と、複製の元は残る（行の記録を計画に結び付けるのに使う）
    expect(result.doc.kind).toBe("plan");
    expect(result.doc.forkedFrom?.sharedId).toBe(SHARED_ID);
  });

  it("この端末にあるノートへのつながりは、自分のノートに同じつながりがあるときだけ残る", async () => {
    await installEntry(planDoc);
    const fork = async (own: GraphiumDocument[]) => {
      const result = await forkSharedNote(SHARED_ID, {
        root: ROOT,
        isLocalNote: () => true,
        localRefs: async () => ({ isLocalId: () => true, own }),
      });
      if (!result.ok) throw new Error(result.error);
      return result.doc.pages[0] as any;
    };
    const kept = await fork([planDoc]);
    expect(kept.tableMeta["tbl-1"].noteLinks).toEqual({ "@こね": "teacher-note" });
    expect(kept.blocks).toEqual(planDoc.pages[0].blocks);
    const cut = await fork([]);
    expect(cut.tableMeta["tbl-1"].noteLinks).toBeUndefined();
    expect(cut.blocks[0].content.rows[1].cells[0].content[0].text).toBe("こね");
  });
});
