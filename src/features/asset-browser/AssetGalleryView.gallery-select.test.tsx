// @vitest-environment jsdom
// 素材ギャラリー表示（gallery モード）の複数選択のテスト。
//
// 対象の不変条件:
// - gallery のタイルにチェックボックスがあり、押すと選択バー（n / total）が出る
// - 選択バーの「チームに共有」は gallery でも出て、選んだ id の配列で呼ばれ、選択が解ける
// - ツールバーの「すべて選択」で全件選択 → もう一度押すと解除
// - 表示モード（gallery ⇄ list）を切り替えても選択は残る
//
// 文言は LocaleProvider の既定（jsdom の navigator.language → en）で照合する。

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

// 素材ピーク（MaterialSidePeek → MediaPreview → PdfViewer）が react-pdf を引くが、
// pdfjs は import しただけで DOMMatrix を触り jsdom で落ちる。描かないスタブに差し替える
vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} as Record<string, unknown> },
  Document: () => null,
  Page: () => null,
}));
vi.mock("../../lib/pdfjs-config", () => ({}));
// BlockNote 実体は jsdom で描けないので、本文は中身を持たない箱に差し替える
vi.mock("../../base/editor", () => ({
  SandboxEditor: () => <div data-testid="fake-editor" />,
}));
// サムネイルはストレージプロバイダを引く。テストでは登録していないので、
// 「Drive 等の外部 URL」と同じ扱い（extractFileId が null）になる代役を置く
vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: () => ({
    extractFileId: () => null,
    getMediaBlobUrl: async () => "",
  }),
}));

import { LocaleProvider } from "../../i18n";
import { AssetGalleryView } from "./AssetGalleryView";
import type { MediaIndex, MediaIndexEntry } from "./media-index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom は matchMedia を持たない。useIsDesktop が落ちるので常に false（overlay）にする
if (!window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

class NoopObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= NoopObserver;
(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoopObserver;

function imageEntry(n: number, uploadedAt: string): MediaIndexEntry {
  return {
    fileId: `img-${n}`,
    name: `sample-${n}.png`,
    type: "image",
    mimeType: "image/png",
    url: `https://example.test/img-${n}.png`,
    thumbnailUrl: `https://example.test/img-${n}-thumb.png`,
    uploadedAt,
    usedIn: [],
  };
}

// 既定の並びは uploadedAt の降順なので、img-1 → img-2 → img-3 の順に出る
const MEDIA_INDEX: MediaIndex = {
  version: 7,
  updatedAt: "2026-01-04T00:00:00.000Z",
  media: [
    imageEntry(1, "2026-01-03T00:00:00.000Z"),
    imageEntry(2, "2026-01-02T00:00:00.000Z"),
    imageEntry(3, "2026-01-01T00:00:00.000Z"),
  ],
};

function renderGallery(onBulkShare?: (fileIds: string[]) => void) {
  return render(
    <LocaleProvider>
      <AssetGalleryView
        mediaIndex={MEDIA_INDEX}
        // image は既定が gallery 表示（localStorage に保存値が無い状態で開く）
        mediaType="image"
        onBack={() => {}}
        onNavigateNote={() => {}}
        onDeleteMedia={async () => {}}
        onRenameMedia={async () => {}}
        onBulkShare={onBulkShare}
      />
    </LocaleProvider>,
  );
}

function documentEntry(
  fileId: string,
  name: string,
  mimeType: string,
): MediaIndexEntry {
  return {
    fileId,
    name,
    type: "document",
    mimeType,
    url: `https://example.test/${name}`,
    thumbnailUrl: "",
    uploadedAt: "2026-01-03T00:00:00.000Z",
    usedIn: [],
  };
}

/** タイル／行のチェックボックス（包む要素）を上から順に返す */
function checkboxCells(): HTMLElement[] {
  // ギャラリーは data-tooltip、リスト行は title のまま
  const label = JSON.stringify("Drag or shift-click to select a range");
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-tooltip=${label}], [title=${label}]`));
}

/** チェックボックスを 1 つトグルする（mousedown で即トグル → mouseup で確定） */
function toggle(index: number): void {
  fireEvent.mouseDown(checkboxCells()[index], { button: 0 });
  fireEvent.mouseUp(window);
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("ギャラリー表示の複数選択", () => {
  it("タイルのチェックボックスで選択すると選択バーが出る", () => {
    renderGallery();
    // 選択前はバーが無い
    expect(screen.queryByText("1 selected")).toBeNull();

    expect(checkboxCells()).toHaveLength(3);
    toggle(0);

    expect(screen.getByText("1 selected")).toBeTruthy();
  });

  it("2 件選んで「チームに共有」を押すと選択 id で呼ばれ、選択が解ける", () => {
    const shared: string[][] = [];
    renderGallery((ids) => shared.push(ids));

    toggle(0);
    toggle(1);
    expect(screen.getByText("2 selected")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    expect(shared).toEqual([["img-1", "img-2"]]);
    // 共有はモーダルに引き継ぐので、バーごと選択が消える
    expect(screen.queryByText("2 selected")).toBeNull();
  });

  it("ツールバーの「すべて選択」で全件選択 → もう一度で解除", () => {
    renderGallery();

    fireEvent.click(document.querySelector<HTMLElement>(`[data-tooltip=${JSON.stringify("Select all")}]`)!);
    expect(screen.getByText("3 selected")).toBeTruthy();

    // 全選択中はタイトルが「選択解除」に変わる（同じチェックボックス）
    fireEvent.click(document.querySelector<HTMLElement>(`[data-tooltip=${JSON.stringify("Deselect all")}]`)!);
    expect(screen.queryByText("3 selected")).toBeNull();
  });

  it("list → gallery に切り替えても選択は残る", () => {
    renderGallery();

    // list へ切り替えて 2 件選ぶ
    fireEvent.click(document.querySelector<HTMLElement>(`[data-tooltip=${JSON.stringify("List")}]`)!);
    toggle(0);
    toggle(1);
    expect(screen.getByText("2 selected")).toBeTruthy();

    // gallery に戻しても選択はそのまま
    fireEvent.click(document.querySelector<HTMLElement>(`[data-tooltip=${JSON.stringify("Gallery")}]`)!);
    expect(screen.getByText("2 selected")).toBeTruthy();
    const boxes = checkboxCells().map(
      (cell) => (cell.querySelector("input[type=checkbox]") as HTMLInputElement).checked,
    );
    expect(boxes).toEqual([true, true, false]);
  });
});

describe("ドキュメント種別の絞り込み", () => {
  it("Word は Word 文書だけを表示し、PowerPoint と Excel を除外する", () => {
    const mediaIndex: MediaIndex = {
      version: 7,
      updatedAt: "2026-01-04T00:00:00.000Z",
      media: [
        documentEntry("word", "report.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        documentEntry("powerpoint", "slides.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
        documentEntry("excel", "data.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
      ],
    };

    render(
      <LocaleProvider>
        <AssetGalleryView
          mediaIndex={mediaIndex}
          mediaType="document"
          onBack={() => {}}
          onNavigateNote={() => {}}
          onDeleteMedia={async () => {}}
          onRenameMedia={async () => {}}
        />
      </LocaleProvider>,
    );

    expect(screen.getByRole("button", { name: "All3" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Word/ }));

    expect(screen.getByRole("button", { name: "Word1" })).toBeTruthy();
    expect(screen.getByText("report.docx")).toBeTruthy();
    expect(screen.queryByText("slides.pptx")).toBeNull();
    expect(screen.queryByText("data.xlsx")).toBeNull();
  });

  // 旧形式（.xls / .ppt）も同じ種類に入る。拡張子ごとのチップには分けない
  const OFFICE_INDEX: MediaIndex = {
    version: 7,
    updatedAt: "2026-01-04T00:00:00.000Z",
    media: [
      documentEntry("word", "report.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
      documentEntry("pptx", "slides.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
      documentEntry("ppt", "old-slides.ppt", "application/vnd.ms-powerpoint"),
      documentEntry("xlsx", "data.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
      documentEntry("xls", "old-data.xls", "application/vnd.ms-excel"),
    ],
  };

  function renderDocuments(mediaIndex: MediaIndex) {
    return render(
      <LocaleProvider>
        <AssetGalleryView
          mediaIndex={mediaIndex}
          mediaType="document"
          onBack={() => {}}
          onNavigateNote={() => {}}
          onDeleteMedia={async () => {}}
          onRenameMedia={async () => {}}
        />
      </LocaleProvider>,
    );
  }

  it("Excel は .xlsx と .xls を、PowerPoint は .pptx と .ppt を表示する", () => {
    renderDocuments(OFFICE_INDEX);

    fireEvent.click(screen.getByRole("button", { name: "Excel2" }));
    expect(screen.getByText("data.xlsx")).toBeTruthy();
    expect(screen.getByText("old-data.xls")).toBeTruthy();
    expect(screen.queryByText("report.docx")).toBeNull();
    expect(screen.queryByText("slides.pptx")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "PowerPoint2" }));
    expect(screen.getByText("slides.pptx")).toBeTruthy();
    expect(screen.getByText("old-slides.ppt")).toBeTruthy();
    expect(screen.queryByText("data.xlsx")).toBeNull();
    expect(screen.queryByText("report.docx")).toBeNull();
  });

  it("1 件も無い種類のチップは出さない", () => {
    renderDocuments(OFFICE_INDEX);

    expect(screen.getByRole("button", { name: "All5" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Word1" })).toBeTruthy();
    // PDF は 1 件も無いので、押しても空振りするチップは並べない
    expect(screen.queryByRole("button", { name: /^PDF\d+$/ })).toBeNull();
  });
});

describe("一覧から外れた素材は、選択からも外れる", () => {
  const view = (media: MediaIndexEntry[], onEditMediaContexts?: () => Promise<void>) => (
    <LocaleProvider>
      <AssetGalleryView
        mediaIndex={{ ...MEDIA_INDEX, media }}
        mediaType={media[0].type}
        onBack={() => {}}
        onNavigateNote={() => {}}
        onDeleteMedia={async () => {}}
        onRenameMedia={async () => {}}
        onEditMediaContexts={onEditMediaContexts}
      />
    </LocaleProvider>
  );

  it("絞り込んで見えなくなった素材を、選んだ件数に数えない", () => {
    const docs = [
      documentEntry("d-xlsx", "a.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
      documentEntry("d-docx", "b.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    ];
    render(view(docs));
    toggle(0);
    toggle(1);
    expect(screen.getByText("2 selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Word/ }));
    expect(screen.getByText("1 selected")).toBeTruthy();
  });

  it("別の画面から消えた素材は、選択に残らない。残った選択はそのまま", () => {
    const { rerender } = render(view(MEDIA_INDEX.media));
    toggle(0);
    toggle(1);
    rerender(view(MEDIA_INDEX.media.slice(1)));
    expect(screen.getByText("1 selected")).toBeTruthy();
  });
});
