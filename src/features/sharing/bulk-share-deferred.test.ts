// @vitest-environment jsdom
// まとめて共有で、相手の失敗・中止のために外したつながりは、相手が共有できたら戻る。

import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
// 共有はデスクトップ専用（登録した共有フォルダの一覧はデスクトップでだけ引ける）
vi.mock("../../lib/platform", async (original) => ({
  ...(await original<typeof import("../../lib/platform")>()),
  isTauri: () => true,
}));

import { createSharedFolder, setSharedFolders } from "../../lib/storage/shared/config";
import { t } from "../../i18n";
import { bulkShare, type BulkShareDeps } from "./bulk-share";

const ROOT = "/shared";
const author = { name: "A", email: "a@b.co" };
const entries = new Map<string, string>();
let writes = 0;
let failWrite: (body: string, n: number) => boolean = () => false;

const decode = (content: string) => Buffer.from(JSON.parse(content).body_base64, "base64").toString();

beforeEach(() => {
  localStorage.clear();
  entries.clear();
  writes = 0;
  failWrite = () => false;
  setSharedFolders([createSharedFolder(ROOT)]);
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, a: any) => {
    switch (cmd) {
      case "shared_write":
        if (failWrite(decode(a.content), writes)) throw new Error("NAS down");
        writes++;
        entries.set(`${a.entryType}/${a.id}`, a.content);
        return null;
      case "shared_read": {
        const v = entries.get(`${a.entryType}/${a.id}`);
        if (!v) throw new Error("not found");
        return v;
      }
      case "shared_list":
        return [...entries].filter(([k]) => k.startsWith(`${a.entryType}/`)).map(([, v]) => v);
      case "shared_versions_list":
        return [];
      case "shared_readable_sync":
        return null;
      default:
        throw new Error(`unmocked: ${cmd}`);
    }
  });
});

const note = (title: string, links: [string, string][] = []) =>
  ({
    version: 6,
    title,
    pages: [
      {
        id: "p",
        title,
        blocks: links.map(([, linkTitle], i) => ({
          id: `b${i}`,
          type: "paragraph",
          content: [{ type: "text", text: `@${linkTitle}`, styles: { textColor: "blue" } }],
        })),
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-05-04T00:00:00Z",
    modifiedAt: "2026-05-04T00:00:00Z",
    noteLinks: links.map(([id], i) => ({ targetNoteId: id, sourceBlockId: `b${i}`, type: "reference" })),
  }) as any;

const setup = () =>
  new Map<string, any>([
    ["n1", note("Public", [["peer", "PeerTitle"]])],
    ["peer", note("PeerTitle")],
  ]);

const deps = (docs: Map<string, any>, extra: Partial<BulkShareDeps> = {}): BulkShareDeps => ({
  root: ROOT,
  author,
  unsharedSources: "strip",
  loadNote: async (id) => docs.get(id) ?? null,
  saveNote: async (id, doc) => void docs.set(id, doc),
  loadKnowledge: async () => null,
  saveKnowledge: async () => true,
  ...extra,
});

const TARGETS = [
  { id: "n1", kind: "note" as const },
  { id: "peer", kind: "note" as const },
];

const sharedBody = (docs: Map<string, any>, id: string) =>
  decode(entries.get(`notes/${docs.get(id).sharedRef.id}`)!);

describe("bulkShare — 自動で外したつながり", () => {
  it("相手の共有に失敗したら外し、次の回でつながりが戻る", async () => {
    const docs = setup();
    failWrite = (body) => body.includes('"title":"PeerTitle"');
    const first = await bulkShare(TARGETS, deps(docs));
    expect(first.failed).toBe(1);
    expect(sharedBody(docs, "n1")).not.toContain("@PeerTitle");

    failWrite = () => false;
    const second = await bulkShare(TARGETS, deps(docs));
    expect(second.failed).toBe(0);
    expect(sharedBody(docs, "n1")).toContain("@PeerTitle");
  });

  it("中止したら外し、次の回でつながりが戻る", async () => {
    const docs = setup();
    let n = 0;
    await bulkShare(TARGETS, deps(docs, { isCancelled: () => n++ > 0 }));
    expect(sharedBody(docs, "n1")).not.toContain("@PeerTitle");
    await bulkShare(TARGETS, deps(docs));
    expect(sharedBody(docs, "n1")).toContain("@PeerTitle");
  });

  it("前の回に外したつながりも、相手を共有したら戻る", async () => {
    const docs = setup();
    await bulkShare([TARGETS[0]], deps(docs));
    expect(sharedBody(docs, "n1")).not.toContain("@PeerTitle");
    await bulkShare(TARGETS, deps(docs));
    expect(sharedBody(docs, "n1")).toContain("@PeerTitle");
  });

  it("つながりを戻す書き直しに失敗したら、結果に失敗として出す", async () => {
    const docs = setup();
    failWrite = (_body, n) => n === 2;
    const summary = await bulkShare(TARGETS, deps(docs));
    const item = summary.results.find((r) => r.id === "n1")!;
    expect(item.ok).toBe(false);
    expect(item.error).toBe(t("share.bulk.restoreFailed", { error: "NAS down" }));
    expect(summary.failed).toBe(1);
  });

  it("両方とも成功すれば、つながりは残る（ふつうの使い方）", async () => {
    const docs = setup();
    const summary = await bulkShare(TARGETS, deps(docs));
    expect(summary).toMatchObject({ shared: 2, failed: 0 });
    expect(sharedBody(docs, "n1")).toContain("@PeerTitle");
  });
});
