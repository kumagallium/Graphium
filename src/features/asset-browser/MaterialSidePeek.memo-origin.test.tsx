// @vitest-environment jsdom
// メモのピークの戻り口（引用した文と、元の資料・ノート）。
//
// 対象の不変条件:
// - 差し込まれた名前引きから、元の資料と引用した文を出し、押すとその付け先を開く
// - 元が見つからないときは押せない。名前引きが無い場所・付け先の無いメモでは何も足さない

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";

// pdf.js は jsdom に無い DOMMatrix を読み込み時に使う（ここでは PDF を描かない）
vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));

import { setMemoConnectSources } from "../memo-connections/connect-sources";
import type { CaptureEntry } from "../mobile-capture";
import { MaterialSidePeek } from "./MaterialSidePeek";
import { buildMemoPeekEntry } from "./media-index";

// jsdom に無い。サイドピークが幅の判定に使う
window.matchMedia = ((query: string) => ({
  matches: true,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia;

afterEach(() => {
  cleanup();
  setMemoConnectSources(null);
});

const quote = { exact: "Steam only for the first 10 minutes." };
const base = { id: "m1", text: "Would a shorter steam give a thinner crust?", createdAt: "2026-12-24T10:20:00.000Z" };
const fromPdf: CaptureEntry = { ...base, sourceAsset: { fileId: "pdf", type: "pdf", pageNumber: 12, quote } };

function open(memo: CaptureEntry, assets: Record<string, string> | null) {
  const openOrigin = vi.fn();
  if (assets) {
    setMemoConnectSources({
      captureIndex: null,
      noteIndex: null,
      originLookup: {
        noteTitle: (id) => (id === "n1" ? "Country loaf" : undefined),
        asset: (id) => (assets[id] ? { name: assets[id], type: "pdf" } : undefined),
      },
      openOrigin,
    });
  }
  render(
    <LocaleProvider>
      <MaterialSidePeek
        inline
        entry={buildMemoPeekEntry(memo)}
        onClose={vi.fn()}
        captureIndex={{ version: 1, updatedAt: base.createdAt, captures: [memo] }}
      />
    </LocaleProvider>,
  );
  return openOrigin;
}

describe("メモのピークの戻り口", () => {
  it("引用した文と元の資料を出し、押すと引用した文の位置を渡して開く", () => {
    const openOrigin = open(fromPdf, { pdf: "Bread.pdf" });
    expect(screen.getByText(quote.exact)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Bread\.pdf.*quote/i }));
    expect(openOrigin).toHaveBeenCalledTimes(1);
    expect(openOrigin.mock.calls[0][0].open).toEqual({ asset: fromPdf.sourceAsset });
  });

  it("ノートに付けたメモは、そのノートを開く", () => {
    const openOrigin = open({ ...base, sourceNote: { fileId: "n1", title: "old" } }, {});
    fireEvent.click(screen.getByRole("button", { name: /Country loaf/ }));
    expect(openOrigin.mock.calls[0][0].open).toEqual({ noteId: "n1" });
  });

  it("元の資料が無ければ押せないが、引用した文は残る", () => {
    open(fromPdf, {});
    expect(screen.getByText(quote.exact)).toBeTruthy();
    expect(document.querySelector('[data-test="memoOrigin"] button')).toBeNull();
  });

  it.each([
    ["名前引きが無い場所", fromPdf, null],
    ["付け先の無いメモ", base, {}],
  ] as const)("%s では何も足さない", (_name, memo, assets) => {
    open(memo, assets);
    expect(screen.getAllByText(base.text).length).toBeGreaterThan(0);
    expect(document.querySelector('[data-test="memoOrigin"]')).toBeNull();
  });
});
