// @vitest-environment jsdom
// forkSharedKnowledge のテスト。share → fork のラウンドトリップで
// wikiMeta の環境依存フィールドがリセットされることを確認する。

import { describe, it, expect, beforeEach, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import { shareKnowledge } from "./share-knowledge";
import { shareNote } from "./share-note";
import { forkSharedKnowledge } from "./fork-knowledge";
import type { GraphiumDocument } from "../../lib/document-types";
import type { LocalRefPolicy } from "../../blocks/foreign-refs";
import type { AuthorIdentity } from "../document-provenance/types";

const author: AuthorIdentity = { name: "Ada", email: "a@b.co" };

class FakeFs {
  entries = new Map<string, string>();
  install() {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string, args: any) => {
      switch (cmd) {
        case "shared_write":
          this.entries.set(`${args.entryType}/${args.id}`, args.content);
          return null;
        case "shared_read": {
          const v = this.entries.get(`${args.entryType}/${args.id}`);
          if (!v) throw new Error("not found");
          return v;
        }
        default:
          throw new Error(`unmocked: ${cmd}`);
      }
    });
  }
}

let fs: FakeFs;
beforeEach(() => {
  fs = new FakeFs();
  fs.install();
});

function makeWikiDoc(overrides: Partial<GraphiumDocument> = {}): GraphiumDocument {
  return {
    version: 5,
    title: "Sintering claim",
    source: "ai",
    pages: [
      {
        id: "p1",
        title: "Sintering claim",
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "hi" }] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    wikiMeta: {
      kind: "claim",
      derivedFromNotes: ["peer-note-1", "peer-note-2"],
      derivedFromChats: ["peer-chat-1"],
      derivedFromClaims: ["peer-claim-1"],
      topicIds: ["peer-topic-1", "peer-topic-2"],
      citedKnowledgeIds: ["peer-wiki-1"],
      relatedAtoms: [
        { atomId: "peer-atom-1", relationType: "similar" as never, citation: "…" },
      ],
      sectionEmbeddings: [{ sectionId: "s1", modelVersion: "m1" }],
      grounding: { validity: { verdict: "supported" } },
      backing: [
        { source: "internal-claim", citation: "based on X", internalClaimId: "peer-claim-2" },
        { source: "textbook", citation: "Kingery" },
      ],
      editedSections: ["b1"],
      theme: "ceramics",
      epistemicStatus: "interpretation" as never,
      generatedAt: "2026-05-04T00:00:00Z",
      generatedBy: { model: "test-model", version: "1" },
    },
    documentProvenance: { revisions: [], activities: [] } as never,
    createdAt: "2026-05-04T00:00:00Z",
    modifiedAt: "2026-05-04T00:00:00Z",
    ...overrides,
  } as GraphiumDocument;
}

describe("forkSharedKnowledge", () => {
  it("round-trips share → fork and resets environment-bound wikiMeta fields", async () => {
    const shared = await shareKnowledge(makeWikiDoc(), { root: "/shared", author, hideSourceIds: "keep" as const });
    expect(shared.ok).toBe(true);
    if (!shared.ok) return;

    const fork = await forkSharedKnowledge(shared.entry.id, { root: "/shared" });
    expect(fork.ok).toBe(true);
    if (!fork.ok) return;

    const doc = fork.doc;
    expect(doc.title).toBe("Sintering claim (forked)");
    expect(doc.sharedRef).toBeUndefined();
    expect(doc.documentProvenance).toBeUndefined();
    expect(doc.forkedFrom?.sharedId).toBe(shared.entry.id);
    expect(doc.forkedFrom?.authorEmail).toBe(author.email);

    // 共有元環境のローカル ID はリセット
    const meta = doc.wikiMeta!;
    expect(meta.derivedFromNotes).toEqual([]);
    expect(meta.derivedFromChats).toEqual([]);
    expect(meta.derivedFromClaims).toBeUndefined();
    expect(meta.topicIds).toBeUndefined();
    expect(meta.citedKnowledgeIds).toBeUndefined();
    expect(meta.relatedAtoms).toBeUndefined();
    expect(meta.sectionEmbeddings).toBeUndefined();
    expect(meta.grounding).toBeUndefined();
    // backing は citation 文言を残し internalClaimId だけ剥がす
    expect(meta.backing).toHaveLength(2);
    expect(meta.backing?.[0].citation).toBe("based on X");
    expect(meta.backing?.[0].internalClaimId).toBeUndefined();

    // 内容・分類フィールドは保持
    expect(meta.kind).toBe("claim");
    expect(meta.theme).toBe("ceramics");
    expect(meta.editedSections).toEqual(["b1"]);
  });

  it("送り手が含めた会話（chats）は残る。役は利用者と AI だけになり、MCP の画面は外れる", async () => {
    const chats = [
      {
        id: "c1",
        scopeBlockId: "",
        scopeType: "page",
        messages: [
          { role: "user", content: "Which furnace?", timestamp: "t1" },
          {
            role: "assistant",
            content: "The tube furnace.",
            timestamp: "t2",
            appPanels: [{ server: "s", tool: "t", resourceUri: "ui://s/t", input: {} }],
          },
          { role: "system", content: "not a role a saved chat can have", timestamp: "t3" },
        ],
        createdAt: "t",
        modifiedAt: "t",
      },
    ] as unknown as GraphiumDocument["chats"];
    const options = { root: "/shared", author, hideSourceIds: "keep" as const };

    // 既定では送り手の側で外れる
    const plain = await shareKnowledge(makeWikiDoc({ chats }), options);
    expect(plain.ok).toBe(true);
    if (!plain.ok) return;
    const withoutChats = await forkSharedKnowledge(plain.entry.id, { root: "/shared" });
    expect(withoutChats.ok && withoutChats.doc.chats).toBeUndefined();

    const shared = await shareKnowledge(makeWikiDoc({ chats }), { ...options, includePrivateHistory: true });
    expect(shared.ok).toBe(true);
    if (!shared.ok) return;
    const fork = await forkSharedKnowledge(shared.entry.id, { root: "/shared" });
    expect(fork.ok).toBe(true);
    if (!fork.ok) return;
    expect(fork.doc.chats?.[0].messages.map((m) => m.role)).toEqual(["user", "assistant", "assistant"]);
    expect(JSON.stringify(fork.doc.chats)).toContain("The tube furnace.");
    expect(JSON.stringify(fork.doc.chats)).not.toContain("ui://");
  });

  it("素材を id で指す参照は、渡した判定で残すものを決める。渡さなければすべて外す", async () => {
    const shared = await shareKnowledge(makeWikiDoc({ sourcePdfFileId: "pdf-1" }), { root: "/shared", author, hideSourceIds: "keep" as const });
    expect(shared.ok).toBe(true);
    if (!shared.ok) return;
    const kept = async (localRefs?: () => Promise<{ isLocalId: (id: string) => boolean }>) => {
      const fork = await forkSharedKnowledge(shared.entry.id, { root: "/shared", localRefs });
      if (!fork.ok) throw new Error(fork.error);
      return fork.doc.sourcePdfFileId;
    };
    expect(await kept(async () => ({ isLocalId: () => false }))).toBe("pdf-1");
    expect(await kept(async () => ({ isLocalId: () => true }))).toBeUndefined();
    expect(await kept()).toBeUndefined();
  });

  it("引用したメモの紐づけは引き継がない。外れた素材の数が分かる", async () => {
    const base = makeWikiDoc();
    const image = { id: "i1", type: "image", props: { url: "file-media://img-1" }, children: [] };
    const pages = [{ ...base.pages[0], blocks: [image], memoQuotes: { i1: { captureId: "m1", quotedAt: "t" } } }] as unknown as GraphiumDocument["pages"];
    const theirs = makeWikiDoc({ pages });
    const shared = await shareKnowledge(theirs, { root: "/shared", author, hideSourceIds: "keep" as const });
    if (!shared.ok) throw new Error(shared.error);
    // 共有する側で外れるので、紐づけの残った本文に置き直す（ほかの人・ほかの道具が書いたもの）
    const [[key, stored]] = fs.entries;
    const body = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(theirs))));
    fs.entries.set(key, JSON.stringify({ ...JSON.parse(stored), body_base64: body }));

    const forkWith = async (policy: LocalRefPolicy) => {
      const fork = await forkSharedKnowledge(shared.entry.id, { root: "/shared", localRefs: async () => policy });
      if (!fork.ok) throw new Error(fork.error);
      expect(fork.doc.pages[0].memoQuotes).toBeUndefined();
      return fork.dropped;
    };
    expect(await forkWith({ isLocalId: () => true })).toBe(1);
    expect(await forkWith({ own: [theirs] })).toBe(0);
  });

  it("rejects non-knowledge entries", async () => {
    const noteDoc: GraphiumDocument = {
      ...makeWikiDoc({ wikiMeta: undefined, source: undefined }),
      title: "A note",
    };
    const shared = await shareNote(noteDoc, { root: "/shared", author, hideSourceIds: "keep" as const });
    expect(shared.ok).toBe(true);
    if (!shared.ok) return;

    const fork = await forkSharedKnowledge(shared.entry.id, { root: "/shared" });
    expect(fork.ok).toBe(false);
    if (fork.ok) return;
    expect(fork.error).toMatch(/Cannot fork note/);
  });

  it("fails cleanly for a missing id", async () => {
    const fork = await forkSharedKnowledge("0198c0de-0000-7000-8000-000000000000", {
      root: "/shared",
    });
    expect(fork.ok).toBe(false);
  });
});
