// @vitest-environment jsdom
// 共有をやめた素材（手元の記録だけが残る）は未共有の見せ方にし、押しても確かめるまで書かない
import { afterEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn(async () => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("../../lib/platform", async (orig) => ({ ...(await orig<object>()), isTauri: () => true }));

// 「../sharing」の先にある pdf ビューアは jsdom に無い API を要求する
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../../lib/pdfjs-config", () => ({}));

import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { MaterialActionsMenu } from "./material-actions-menu";
import { __setSharedLibraryLoaderForTest, groupSharedEntriesByType } from "../sharing/shared-library-store";
import type { MediaIndexEntry } from "./media-index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = "/shared";
const ENTRY = {
  fileId: "f1",
  name: "参考ページ",
  type: "url",
  url: "https://example.com",
  mimeType: "text/html",
  usedIn: [],
  uploadedAt: "2026-01-01T00:00:00Z",
  sharedRef: { id: "gone", type: "reference", sharedAt: "x", hash: "h" },
} as unknown as MediaIndexEntry;

afterEach(() => {
  cleanup();
  __setSharedLibraryLoaderForTest(null, { root: null });
  localStorage.clear();
});

describe("共有をやめた素材の「…」メニュー", () => {
  it("「チームと共有」と出て、押すと共有先の小窓が開き、何も書かない", async () => {
    localStorage.setItem("graphium-shared-folders", JSON.stringify([{ id: "a", name: "研究室", root: ROOT }]));
    localStorage.setItem("graphium-author-identity", JSON.stringify({ name: "Ada", email: "a@b.co" }));
    __setSharedLibraryLoaderForTest(async () => ({ entries: groupSharedEntriesByType([]), errors: {} }), {
      roots: [ROOT],
    });
    render(
      <LocaleProvider>
        <MaterialActionsMenu entry={ENTRY} />
      </LocaleProvider>,
    );
    fireEvent.click(screen.getAllByRole("button")[0]);
    const share = await screen.findByRole("button", { name: /^(チームと共有|Share with team)$/ });
    fireEvent.click(share);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("dialog").textContent).toContain("研究室");
    expect(invokeMock.mock.calls.map((c) => (c as unknown[])[0])).not.toContain("shared_write");
  });
});
