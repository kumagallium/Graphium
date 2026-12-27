// @vitest-environment jsdom
// 綴じた PDF の「ページの文字」: 親が描き直しても、開いた文字は閉じない
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { BookletEntry } from "./BookletReading";

const { readMediaIndex } = vi.hoisted(() => ({ readMediaIndex: vi.fn() }));
vi.mock("../asset-browser/media-index", async (original) => ({
  ...(await original<typeof import("../asset-browser/media-index")>()),
  readMediaIndex,
}));
vi.mock("../ai-assistant/store", () => ({ useOptionalAiAvailable: () => true }));
vi.mock("../media-ocr/ai-read-entry", () => ({ queueAiReadByUser: vi.fn() }));
vi.mock("../source-trust/ai-gate", () => ({ mediaAiBlockReason: vi.fn(async () => null) }));

import { LocaleProvider } from "../../i18n";
import { BookletReading } from "./BookletReading";

const view = (entry: BookletEntry) => <LocaleProvider><BookletReading entry={entry} /></LocaleProvider>;

const opened = {
  fileId: "pdf-1", name: "note.pdf", type: "pdf", mimeType: "application/pdf", url: "u",
  uploadedAt: "2026-12-26T00:00:00Z", usedIn: [], booklet: { pages: 2 },
} as unknown as BookletEntry;

beforeEach(() => {
  // 索引には、開いたあとに増えた読みがある
  readMediaIndex.mockResolvedValue({ media: [{ ...opened, ocrText: "[p. 1]\nabc", ocrTextBy: "m" }] });
});
afterEach(cleanup);

describe("BookletReading", () => {
  it("親が古い entry のまま描き直しても、開いた文字は閉じず、消えない", async () => {
    const { rerender, container } = render(view({ ...opened }));
    await screen.findByText(/abc/);
    const before = container.querySelector("details")!;
    before.open = true;
    await act(async () => { rerender(view({ ...opened })); });
    const after = container.querySelector("details")!;
    expect(after).toBe(before);
    expect(after.open).toBe(true);
  });

  it("別の PDF に替わったら、前の PDF の文字を残さない", async () => {
    const { rerender } = render(view({ ...opened }));
    await screen.findByText(/abc/);
    await act(async () => { rerender(view({ ...opened, fileId: "pdf-2" })); });
    expect(screen.queryByText(/abc/)).toBeNull();
  });
});
