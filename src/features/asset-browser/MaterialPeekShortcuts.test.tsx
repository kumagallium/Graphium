// @vitest-environment jsdom
// 素材ピークの印の列（MaterialPeekShortcuts）のテスト。
//
// 対象の不変条件:
// - AI が使えて中身を読む素材（PDF・文書・置き場でない URL）には「AI に質問」の印が出る。
//   会話が残っていれば件数つき（メッセージの無い会話は数えない）、無ければ薄い「AI に質問」
// - AI が使えないとき・画像や置き場の URL には AI の印を出さない（全画面にもその面が無い）
// - 画像は読み取った文字があるときだけ「画像の文字」の印が出る
// - 印を押すと、全画面を開く呼び出しに面（chat / metadata）が渡る
// - 全画面へ行けないとき（onOpenFullAt 無し）は、メモの印だけを出す
// - 何も出すものが無ければ列ごと出さない
// 文言は LocaleProvider の既定（jsdom → en）で照合する。

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";

const readAppData = vi.fn<(key: string) => Promise<unknown>>();
vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: () => ({
    readAppData: (key: string) => readAppData(key),
    loadFile: async () => null,
  }),
}));

import { LocaleProvider } from "../../i18n";
import { MaterialPeekShortcuts } from "./MaterialPeekShortcuts";
import type { MediaIndexEntry } from "./media-index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = {
  mimeType: "application/pdf",
  thumbnailUrl: "",
  uploadedAt: "2026-12-01T00:00:00.000Z",
  usedIn: [],
};
const PDF: MediaIndexEntry = { ...base, fileId: "pdf-1", name: "paper.pdf", type: "pdf", url: "file://paper.pdf" };
const IMAGE: MediaIndexEntry = {
  ...base,
  fileId: "img-1",
  name: "photo.png",
  type: "image",
  mimeType: "image/png",
  url: "file://photo.png",
};

const msg = (role: "user" | "assistant") => ({ role, content: "x", timestamp: "2026-12-01T00:00:00.000Z" });

function renderRow(props: Parameters<typeof MaterialPeekShortcuts>[0]) {
  return render(
    <LocaleProvider>
      <MaterialPeekShortcuts {...props} />
    </LocaleProvider>,
  );
}

const pill = (id: string) => document.querySelector(`[data-peek-shortcut="${id}"]`) as HTMLButtonElement | null;
const row = () => document.querySelector("[data-material-peek-shortcuts]");

beforeEach(() => {
  readAppData.mockReset();
  readAppData.mockResolvedValue(null);
});
afterEach(cleanup);

describe("MaterialPeekShortcuts", () => {
  it("会話のある PDF は件数つきの印。空の会話は数えず、押すと AI の面で全画面を開く", async () => {
    readAppData.mockImplementation(async (key) =>
      key === "asset-chats:pdf-1"
        ? [
            { id: "a", scopeBlockId: "", scopeType: "page", messages: [msg("user"), msg("assistant")] },
            { id: "b", scopeBlockId: "", scopeType: "page", messages: [msg("user")] },
            { id: "c", scopeBlockId: "", scopeType: "page", messages: [] },
          ]
        : null,
    );
    const onOpenFullAt = vi.fn();
    renderRow({ entry: PDF, onOpenFullAt, aiAvailable: true });
    await waitFor(() => expect(pill("chat")?.textContent).toContain("2"));
    fireEvent.click(pill("chat")!);
    expect(onOpenFullAt).toHaveBeenCalledWith("chat");
  });

  it("会話の無い PDF は薄い「AI に質問」", async () => {
    renderRow({ entry: PDF, onOpenFullAt: vi.fn(), aiAvailable: true });
    await waitFor(() => expect(readAppData).toHaveBeenCalled());
    expect(pill("chat")?.textContent).toBe("Ask AI");
    expect(pill("chat")?.style.opacity).toBe("0.7");
  });

  it("AI が使えないとき・画像・置き場の URL には AI の印を出さない（何も無ければ列も無い）", () => {
    renderRow({ entry: PDF, onOpenFullAt: vi.fn(), aiAvailable: false });
    expect(row()).toBeNull();
    cleanup();
    renderRow({ entry: IMAGE, onOpenFullAt: vi.fn(), aiAvailable: true });
    expect(row()).toBeNull();
    cleanup();
    renderRow({
      entry: { ...PDF, type: "url", url: "graphium-place://p/report.pdf" },
      onOpenFullAt: vi.fn(),
      aiAvailable: true,
    });
    expect(pill("chat")).toBeNull();
  });

  it("読み取った文字のある画像は「画像の文字」。押すとメタデータの面で全画面を開く", async () => {
    const onOpenFullAt = vi.fn();
    renderRow({ entry: { ...IMAGE, ocrText: "SEM 5000x" }, onOpenFullAt, aiAvailable: true });
    await waitFor(() => expect(pill("ocr")).not.toBeNull());
    expect(pill("ocr")?.textContent).toBe("Text in image");
    fireEvent.click(pill("ocr")!);
    expect(onOpenFullAt).toHaveBeenCalledWith("metadata");
  });

  it("全画面へ行けないときはメモの印だけを出す", async () => {
    renderRow({
      entry: { ...IMAGE, ocrText: "SEM 5000x" },
      aiAvailable: true,
      memo: <button data-peek-shortcut="memo">memo</button>,
    });
    expect(pill("memo")).not.toBeNull();
    // 文字の引き当て（非同期）を待っても出ない
    await new Promise((r) => setTimeout(r, 0));
    expect(pill("ocr")).toBeNull();
    expect(pill("chat")).toBeNull();
    expect(screen.getByText("memo")).toBeTruthy();
  });
});
