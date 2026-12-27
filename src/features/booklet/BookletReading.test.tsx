// @vitest-environment jsdom
// 綴じた PDF の「ページの文字」: 見ているページの文字だけを出し、親が描き直しても作り直さない
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { BookletEntry } from "./BookletReading";

const h = vi.hoisted(() => ({ readMediaIndex: vi.fn(), queue: vi.fn(), file: null as unknown }));
vi.mock("../asset-browser/media-index", async (original) => ({
  ...(await original<typeof import("../asset-browser/media-index")>()),
  readMediaIndex: h.readMediaIndex,
}));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({ readAppData: async (k: string) => (k === "page-text-pdf-1" ? h.file : null) }) }));
vi.mock("../ai-assistant/store", () => ({ useOptionalAiAvailable: () => true }));
vi.mock("../ai-assistant/panel", () => ({ buildMarkdownComponents: () => ({}) }));
vi.mock("../media-ocr/ai-read-entry", () => ({ queueAiReadByUser: h.queue }));
vi.mock("../source-trust/ai-gate", () => ({ mediaAiBlockReason: vi.fn(async () => null) }));

import { LocaleProvider } from "../../i18n";
import { MEDIA_INDEX_CHANGED_EVENT } from "../asset-browser/media-index";
import { BookletPageText } from "./BookletPageText";
import { BookletReading } from "./BookletReading";

const panel = (entry: BookletEntry, page: number) => <LocaleProvider><BookletPageText entry={entry} page={page} /></LocaleProvider>;
const opened = {
  fileId: "pdf-1", name: "note.pdf", type: "pdf", mimeType: "application/pdf", url: "u",
  uploadedAt: "2026-12-26T00:00:00Z", usedIn: [], booklet: { pages: 3 },
} as unknown as BookletEntry;

beforeEach(() => {
  h.queue.mockReset();
  // 1 ページ目は別ファイルができる前に読んだ分、2 ページ目は別ファイルにある分
  h.readMediaIndex.mockResolvedValue({ media: [{ ...opened, ocrText: "[p. 1]\nabc", ocrTextBy: "m" }] });
  h.file = { version: 1, pages: { 2: { text: "def", by: "m2" } } };
});
afterEach(cleanup);

describe("ページの文字", () => {
  it("見ているページの文字だけを出し、ページが替わると替わる", async () => {
    const { rerender } = render(panel(opened, 1));
    await screen.findByText("abc");
    expect(screen.queryByText("def")).toBeNull();
    rerender(panel(opened, 2));
    expect(screen.getByText("def")).toBeTruthy();
    expect(screen.queryByText("abc")).toBeNull();
  });

  it("まだのページでは、そのページだけを送れる", async () => {
    render(panel(opened, 3));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /this page|このページを/i })); });
    expect(h.queue).toHaveBeenCalledWith([{ fileId: "pdf-1", mimeType: "application/pdf", page: 3 }]);
  });

  it("親が古い entry のまま描き直しても、文字の要素を作り直さない", async () => {
    const { rerender } = render(panel(opened, 1));
    const before = await screen.findByText("abc");
    await act(async () => { rerender(panel({ ...opened }, 1)); });
    expect(screen.getByText("abc")).toBe(before);
  });

  it("裏で増えた文字は、開いたまま出る", async () => {
    render(panel(opened, 3));
    await screen.findByRole("button", { name: /this page|このページを/i });
    h.file = { version: 1, pages: { 3: { text: "ghi", by: "m" } } };
    await act(async () => { window.dispatchEvent(new CustomEvent(MEDIA_INDEX_CHANGED_EVENT)); });
    await screen.findByText("ghi");
  });

  it("別の PDF に替わったら、前の PDF の文字を残さない", async () => {
    const { rerender } = render(panel(opened, 2));
    await screen.findByText("def");
    await act(async () => { rerender(panel({ ...opened, fileId: "pdf-2" }, 2)); });
    expect(screen.queryByText("def")).toBeNull();
  });

  it("詳細の欄は全文を出さず、並べて見る入口を出す", async () => {
    const open = vi.fn();
    render(<LocaleProvider><BookletReading entry={opened} onOpenText={open} /></LocaleProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /beside|並べて/i }));
    expect(open).toHaveBeenCalled();
    expect(screen.queryByText(/abc|def/)).toBeNull();
  });
});
