// @vitest-environment jsdom
// block-version-swap.ts（古い版を指すブロックの差し替え）のテスト

import { describe, expect, it, vi } from "vitest";
import { swapBlockToVersion, swapTargetFor } from "./block-version-swap";
import type { MediaIndexEntry } from "./media-index";

function material(fileId: string, day: number, over: Partial<MediaIndexEntry> = {}): MediaIndexEntry {
  return {
    fileId,
    name: `${fileId}.png`,
    type: "image",
    mimeType: "image/png",
    url: `local-media://${fileId}`,
    thumbnailUrl: "",
    uploadedAt: `2026-10-0${day}T00:00:00.000Z`,
    usedIn: [],
    ...over,
  };
}

const extract = (url: string) => url.match(/^local-media:\/\/(.+)$/)?.[1] ?? null;
const block = (type: string, url: string) => ({ type, props: { url } });

const media = [
  material("proofing-v1", 1),
  material("proofing-v2", 2, { revisionOf: "proofing-v1" }),
  material("recipe", 1),
];

describe("swapTargetFor", () => {
  it("古い版を指すブロックは、今の素材と新しい版を返す", () => {
    const target = swapTargetFor(block("image", "local-media://proofing-v1"), { media }, extract);
    expect(target?.current.fileId).toBe("proofing-v1");
    expect(target?.newest.fileId).toBe("proofing-v2");
  });

  it("最新・版の無い素材・素材に引けないブロック・索引なしは null", () => {
    expect(swapTargetFor(block("image", "local-media://proofing-v2"), { media }, extract)).toBeNull();
    expect(swapTargetFor(block("image", "local-media://recipe"), { media }, extract)).toBeNull();
    expect(swapTargetFor(block("image", "https://example.com/a.png"), { media }, extract)).toBeNull();
    expect(swapTargetFor(block("paragraph", "local-media://proofing-v1"), { media }, extract)).toBeNull();
    expect(swapTargetFor(block("image", "local-media://proofing-v1"), null, extract)).toBeNull();
  });

  it("新しい版の種類がブロックに入らないときは null", () => {
    expect(swapTargetFor(block("video", "local-media://proofing-v1"), { media }, extract)).toBeNull();
  });
});

describe("swapBlockToVersion", () => {
  const newest = media[1];

  it("url と name だけを書き換える", () => {
    const editor = { getBlock: () => ({}), updateBlock: vi.fn() };
    expect(swapBlockToVersion(editor, "b1", newest, (id) => `local-media://${id}`)).toBe(true);
    expect(editor.updateBlock).toHaveBeenCalledWith("b1", {
      props: { url: "local-media://proofing-v2", name: "proofing-v2.png" },
    });
  });

  it("url を作れないときは素材の url を使う", () => {
    const editor = { getBlock: () => ({}), updateBlock: vi.fn() };
    const urlFor = () => {
      throw new Error("no provider");
    };
    expect(swapBlockToVersion(editor, "b1", newest, urlFor)).toBe(true);
    expect(editor.updateBlock.mock.calls[0][1].props.url).toBe(newest.url);
  });

  it("ブロックが無い・updateBlock が投げたら false", () => {
    const missing = { getBlock: () => undefined, updateBlock: vi.fn() };
    expect(swapBlockToVersion(missing, "b1", newest, () => "x")).toBe(false);
    expect(missing.updateBlock).not.toHaveBeenCalled();
    const broken = {
      getBlock: () => ({}),
      updateBlock: () => {
        throw new Error("boom");
      },
    };
    expect(swapBlockToVersion(broken, "b1", newest, () => "x")).toBe(false);
  });
});
