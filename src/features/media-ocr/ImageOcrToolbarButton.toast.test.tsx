// @vitest-environment jsdom
// 画像のボタンで読み取って、文字が無かった・失敗したときに知らせること

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, syncLocale } from "../../i18n";

const h = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("./store", () => ({ useMediaOcrStore: () => ({ getEntry: () => undefined, setEntry: vi.fn() }) }));
vi.mock("./run-ocr", () => ({ runOcrForImage: h.run }));
vi.mock("./mirror-to-media-index", () => ({ mirrorOcrToMediaIndex: vi.fn() }));

import { ImageOcrToolbarButton } from "./ImageOcrToolbarButton";
import { ManualOcrToast } from "./ManualOcrToast";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
syncLocale("ja");

function press() {
  render(
    <LocaleProvider>
      <ImageOcrToolbarButton blockId="b" imageUrl="file-media://x" />
      <ManualOcrToast />
    </LocaleProvider>,
  );
  fireEvent.click(document.querySelector("[data-test=imageOcrButton]")!);
}

describe("手動の読み取りの知らせ", () => {
  it("文字が無かった", async () => {
    h.run.mockResolvedValue({ text: "" });
    press();
    expect((await screen.findByRole("status")).textContent).toBe("画像から文字は見つかりませんでした");
  });

  it("読み取りに失敗した", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    h.run.mockRejectedValue(new Error("timeout"));
    press();
    expect((await screen.findByRole("status")).textContent).toBe("1 件は読めませんでした");
  });
});
