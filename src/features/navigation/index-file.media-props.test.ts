import { describe, expect, it, vi } from "vitest";

vi.mock("../../base/editor", () => ({ SandboxEditor: () => null }));

import { tryBuildIndexEntry } from "./index-file";

describe("ラベルの付いた画像ブロックの props が文字列でない", () => {
  it.each([{ url: 5 }, { url: { a: 1 } }, { name: { a: 1 } }])("%j でもノートを索引に残す", (props) => {
    const entry = tryBuildIndexEntry("n1", {
      version: 6,
      title: "t",
      pages: [
        {
          id: "main",
          title: "",
          blocks: [{ id: "block-1234", type: "image", props }],
          labels: {},
          provLinks: [],
          knowledgeLinks: [],
          mediaInlineLabels: { "block-1234": { label: "material", entityId: "e" } },
        },
      ],
      createdAt: "",
      modifiedAt: "",
    } as any);
    expect(entry?.inlineLabels?.[0]?.text).toBe("block-12");
  });
});

describe("ラベルの付いた画像ブロックの url が復号できない % を含む", () => {
  // 名前の無い画像（URL で貼った画像）は、url の最後の区切りを復号して名前にする。
  // "50%off.png" のような、ふつうにある名前で decodeURIComponent が投げ、ノートごと索引から落ちていた
  it.each([
    ["https://example.com/img/50%off.png", "50%off.png"],
    ["https://example.com/a%E0%A4%A", "a%E0%A4%A"],
    ["https://example.com/%E3%81%82.png?x=1", "あ.png"],
  ])("%s でもノートを索引に残す", (url, text) => {
    const entry = tryBuildIndexEntry("n1", {
      version: 6,
      title: "t",
      pages: [
        {
          id: "main",
          title: "",
          blocks: [{ id: "block-1234", type: "image", props: { url } }],
          labels: {},
          provLinks: [],
          knowledgeLinks: [],
          mediaInlineLabels: { "block-1234": { label: "material", entityId: "e" } },
        },
      ],
      createdAt: "",
      modifiedAt: "",
    } as any);
    expect(entry).not.toBeNull();
    expect(entry?.inlineLabels?.[0]?.text).toBe(text);
  });
});
