// @vitest-environment jsdom
// 画像を選んだだけで外部の URL へ読みに行かないこと（手元の画像はこれまでどおり読む）
import { render, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n";
import { InkRewriteToolbarButton } from "./InkRewriteToolbarButton";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function count(url: string, resolved = url) {
  const fetchMock = vi.fn(async () => new Response(new Uint8Array([1])));
  vi.stubGlobal("fetch", fetchMock);
  render(
    <LocaleProvider>
      <InkRewriteToolbarButton editor={{ resolveFileUrl: async () => resolved }} blockId="a" url={url} />
    </LocaleProvider>,
  );
  await new Promise((r) => setTimeout(r, 30));
  cleanup();
  return fetchMock.mock.calls.length;
}

describe("手書きの読み直し", () => {
  it("外部の URL は読みに行かない", async () => {
    for (const url of ["https://example.invalid/a.png?d=1", "//example.invalid/c.png", "x.png"]) {
      expect(await count(url)).toBe(0);
    }
  });

  it("手元の画像は読む", async () => {
    expect(await count("data:image/png;base64,AA==")).toBe(1);
    expect(await count("media-server://x1", "/api/storage/media/x1")).toBe(1);
  });
});
