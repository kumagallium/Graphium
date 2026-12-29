// @vitest-environment jsdom
// ファイルの行は、名前を押すと素材が引ける。実際に描いた DOM で確かめる。

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, waitFor } from "@testing-library/react";
import { fileRowEntryAt } from "../features/asset-browser/file-row-open";
import { mount, setupClipDom } from "../features/block-lifecycle/editor-clip.test-helpers";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../lib/pdfjs-config", () => ({}));
vi.mock("../lib/storage/registry", async (original) => ({
  ...(await original<object>()),
  getActiveProvider: () => ({
    extractFileId: (url: string) => url.match(/^local-media:\/\/(.+)$/)?.[1] ?? null,
    getMediaBlobUrl: async () => "blob:x",
  }),
}));

beforeAll(setupClipDom);
afterEach(cleanup);

const media = { media: [{ fileId: "F", name: "review.pdf", type: "pdf" }] } as any;
const fileBlock = (id: string, url: string) => ({ id, type: "file", props: { url, name: "review.pdf" } });

async function rowOf(url: string, editable = true) {
  const editor = await mount(true, [fileBlock("f", url)], editable);
  const dom: HTMLElement = editor.domElement;
  await waitFor(() => expect(dom.querySelector(".bn-file-name")).toBeTruthy());
  return dom;
}

function click(target: Element, init: MouseEventInit = {}) {
  let entry: unknown;
  const onClick = (e: MouseEvent) => (entry = fileRowEntryAt(e, media));
  document.addEventListener("click", onClick, true);
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init }));
  document.removeEventListener("click", onClick, true);
  return entry;
}

describe("ファイルの行を押して開く", () => {
  it("名前とアイコンは素材を返す。行の残りは返さない", async () => {
    const dom = await rowOf("local-media://F");
    expect(click(dom.querySelector(".bn-file-name")!)).toBe(media.media[0]);
    expect(click(dom.querySelector(".bn-file-icon")!)).toBe(media.media[0]);
    expect(click(dom.querySelector(".bn-file-name-with-icon")!)).toBeNull();
    expect(click(dom.querySelector(".bn-file-name")!, { shiftKey: true })).toBeNull();
  });

  it("読み取り専用でも返す", async () => {
    const dom = await rowOf("local-media://F", false);
    expect(click(dom.querySelector(".bn-file-name")!)).toBe(media.media[0]);
  });

  it.each(["https://example.com/a.pdf", "local-media://UNKNOWN"])("素材に無い %s は何もしない", async (url) => {
    const dom = await rowOf(url);
    expect(click(dom.querySelector(".bn-file-name")!)).toBeNull();
  });
});
