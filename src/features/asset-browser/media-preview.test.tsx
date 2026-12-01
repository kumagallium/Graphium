// @vitest-environment jsdom
// MediaPreview の url 分岐。控えが壊れた置き場の URL は、Web として取りに行かない（UrlReaderView を描かない）。

import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { LocaleProvider, t } from "../../i18n";
import type { MediaIndexEntry } from "./media-index";
import { buildPlaceUrl } from "../linked-files/link-url";

vi.mock("./PdfViewer", () => ({ PdfViewer: () => null }));
vi.mock("./UrlReaderView", () => ({ UrlReaderView: () => <div data-testid="url-reader" /> }));
vi.mock("../linked-files/LinkedFileView", () => ({ LinkedFileView: () => <div data-testid="linked-view" /> }));

import { MediaPreview } from "./media-preview";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => cleanup());

function entry(over: Partial<MediaIndexEntry>): MediaIndexEntry {
  return {
    fileId: "u1",
    name: "a.xlsx",
    type: "url",
    mimeType: "text/x-uri",
    url: buildPlaceUrl("p1", "a.xlsx"),
    thumbnailUrl: "",
    uploadedAt: "2026-11-18T00:00:00.000Z",
    usedIn: [],
    ...over,
  };
}
const renderIt = (e: MediaIndexEntry) =>
  render(
    <LocaleProvider>
      <MediaPreview entry={e} />
    </LocaleProvider>,
  );

describe("MediaPreview url 分岐", () => {
  it("控えが壊れた置き場の URL: UrlReaderView も LinkedFileView も描かず、読めない旨を出す", () => {
    renderIt(entry({ link: {} as never }));
    expect(screen.queryByTestId("url-reader")).toBeNull();
    expect(screen.queryByTestId("linked-view")).toBeNull();
    expect(screen.getByTestId("broken-link-notice")).toBeTruthy();
  });

  it("控えが正しければ LinkedFileView", () => {
    renderIt(
      entry({ link: { placeId: "p1", relPath: "a.xlsx", size: 1, mtimeMs: 1, recordedAt: "x" } }),
    );
    expect(screen.getByTestId("linked-view")).toBeTruthy();
  });

  it("YouTube の動画は Reader を使わず、YouTube で開くカードを出す", () => {
    const url = "https://www.youtube.com/watch?v=abcDEF_12-3";
    renderIt(
      entry({
        url,
        name: "パンの発酵",
        urlMeta: { domain: "www.youtube.com", description: "Bakery", ogImage: "https://i.ytimg.com/vi/abcDEF_12-3/hqdefault.jpg" },
      }),
    );
    expect(screen.queryByTestId("url-reader")).toBeNull();
    expect(screen.getByText("パンの発酵")).toBeTruthy();
    expect(screen.getByText("Bakery · www.youtube.com")).toBeTruthy();
    expect(document.querySelector(`a[href="${url}"]`)).toBeTruthy();
    // 描画で YouTube の画像を取りに行かない
    expect(document.querySelector('img[src*="ytimg"]')).toBeNull();
  });

  it("YouTube の動画は、押したときだけ再生枠を開き、閉じると消える", () => {
    renderIt(
      entry({
        url: "https://youtu.be/abcDEF_12-3?t=1m30s",
        name: "パンの発酵",
        urlMeta: { domain: "youtu.be", description: "Bakery", ogImage: "https://i.ytimg.com/vi/abcDEF_12-3/hqdefault.jpg" },
      }),
    );
    expect(document.querySelector("iframe")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("asset.youtube.play") }));
    const frame = document.querySelector("iframe");
    expect(frame?.getAttribute("src")).toBe(
      "https://www.youtube-nocookie.com/embed/abcDEF_12-3?autoplay=1&playsinline=1&rel=0&start=90",
    );
    expect(frame?.getAttribute("sandbox")).not.toContain("top-navigation");
    fireEvent.click(screen.getByRole("button", { name: t("asset.youtube.close") }));
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("YouTube でもチャンネルのページは UrlReaderView", () => {
    renderIt(entry({ url: "https://www.youtube.com/@channel" }));
    expect(screen.getByTestId("url-reader")).toBeTruthy();
  });

  it("Web の URL は UrlReaderView", () => {
    renderIt(entry({ url: "https://example.com/" }));
    expect(screen.getByTestId("url-reader")).toBeTruthy();
  });
});
