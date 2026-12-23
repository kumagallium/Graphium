// 共有したあとに中身が変わったかの見分け方。
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { computeSharedContentHash, isChangedSinceShared } from "./shared-content";

const base = (): GraphiumDocument =>
  ({
    version: 6,
    title: "低温発酵の食パン",
    pages: [
      {
        id: "p1",
        title: "低温発酵の食パン",
        blocks: [{ id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text: "5 ℃で 12 時間", styles: {} }], children: [] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-12-01T00:00:00.000Z",
    modifiedAt: "2026-12-01T00:00:00.000Z",
  }) as unknown as GraphiumDocument;

async function shared(): Promise<GraphiumDocument> {
  const doc = base();
  return {
    ...doc,
    sharedRef: { id: "s1", type: "note", sharedAt: doc.modifiedAt, hash: "sha256:x", contentHash: await computeSharedContentHash(doc) },
  };
}

describe("isChangedSinceShared", () => {
  it("共有した直後は変わっていない", async () => {
    expect(await isChangedSinceShared(await shared())).toBe(false);
  });

  it("本文・題・フォルダが変わると、変わったと見る", async () => {
    const doc = await shared();
    const edited = structuredClone(doc);
    edited.pages[0].blocks[0].content[0].text = "5 ℃で 18 時間";
    expect(await isChangedSinceShared(edited)).toBe(true);
    expect(await isChangedSinceShared({ ...doc, title: "別の題" })).toBe(true);
    expect(await isChangedSinceShared({ ...doc, noteContexts: ["試作"] })).toBe(true);
  });

  it("更新日時・チャット・編集の履歴・表示の幅だけの違いは数えない", async () => {
    const doc = await shared();
    expect(
      await isChangedSinceShared({
        ...doc,
        modifiedAt: "2026-12-23T00:00:00.000Z",
        chats: [{ id: "c1" }] as unknown as GraphiumDocument["chats"],
        documentProvenance: { revisions: [] } as unknown as GraphiumDocument["documentProvenance"],
        fullWidth: true,
      }),
    ).toBe(false);
  });

  it("共有していない・指紋の無い古い共有は、変わったと言わない", async () => {
    const doc = await shared();
    expect(await isChangedSinceShared(base())).toBe(false);
    expect(await isChangedSinceShared({ ...doc, title: "別の題", sharedRef: { ...doc.sharedRef!, contentHash: undefined } })).toBe(false);
    expect(await isChangedSinceShared(null)).toBe(false);
  });
});
