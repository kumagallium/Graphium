// @vitest-environment jsdom
// 素材のメニュー「計算をノートにする」: ノートを作れなかったとき、理由に合った案内を出す
// （「参照しない」の印を読めなかっただけなのに、Excel の側が悪いように見せない）

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// メニューの先で react-pdf を引くが、pdfjs は import しただけで jsdom で落ちる（ヘッダーの試験と同じ）
vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} as Record<string, unknown> },
  Document: () => null,
  Page: () => null,
}));
vi.mock("../../lib/pdfjs-config", () => ({}));

import { LocaleProvider, t } from "../../i18n";
import type { ExcelToCalcResult } from "../excel-calc/types";
import { MaterialActionsMenu } from "./material-actions-menu";
import type { MediaIndexEntry } from "./media-index";

afterEach(cleanup);

const EXCEL: MediaIndexEntry = {
  fileId: "x1",
  name: "density.xlsx",
  type: "document",
  mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  url: "https://example.test/x1",
  thumbnailUrl: "",
  uploadedAt: "2026-12-20T00:00:00.000Z",
  usedIn: [],
};

describe("計算をノートにする: 作れなかったときの案内", () => {
  it.each([
    ["noFormulas", "excelCalc.noFormulas"],
    ["failed", "excelCalc.failed"],
    ["trustUnreadable", "trust.loadFailed"],
  ] as const)("%s", async (reason, message) => {
    const makeNote = async (): Promise<ExcelToCalcResult> => ({ ok: false, reason });
    render(
      <LocaleProvider>
        <MaterialActionsMenu entry={EXCEL} onExcelToCalcNote={makeNote} />
      </LocaleProvider>,
    );
    fireEvent.click(screen.getByLabelText(t("common.menu")));
    fireEvent.click(screen.getByText(t("excelCalc.menu")));
    expect(await screen.findByText(t(message))).toBeTruthy();
  });
});

describe("続きのページを足す", () => {
  const pdf = (fileId: string, extra: Partial<MediaIndexEntry> = {}): MediaIndexEntry => ({
    ...EXCEL, fileId, name: "note.pdf", type: "pdf", mimeType: "application/pdf", ...extra,
  });
  const show = (entry: MediaIndexEntry) => {
    const onTake = vi.fn();
    render(<LocaleProvider><MaterialActionsMenu entry={entry} onTakeVideoPhotos={onTake} /></LocaleProvider>);
    fireEvent.click(screen.getByLabelText(t("common.menu")));
    return onTake;
  };
  it("Graphium で綴じた PDF にだけ出す", () => {
    const booklet = pdf("a", { booklet: { pages: 2 } });
    const onTake = show(booklet);
    fireEvent.click(screen.getByText(t("booklet.addPages")));
    expect(onTake).toHaveBeenCalledWith(booklet);
    cleanup();
    show(pdf("paper"));
    expect(screen.queryByText(t("booklet.addPages"))).toBeNull();
  });
});
