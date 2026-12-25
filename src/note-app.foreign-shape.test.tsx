// @vitest-environment jsdom
// ナレッジの欄の型が違っても、アプリが起動できる（起動時に全部のナレッジを読み込んで辿る）

import "fake-indexeddb/auto";
import { afterAll, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.hoisted(() => {
  const noop = () => {};
  class Observer {
    observe = noop;
    unobserve = noop;
    disconnect = noop;
  }
  // 外へは要求を出さない
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener: noop,
    removeEventListener: noop,
    addListener: noop,
    removeListener: noop,
  }));
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("IntersectionObserver", Observer);
});
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("react-pdf/dist/Page/TextLayer.css", () => ({}));
vi.mock("./lib/pdfjs-config", () => ({}));

import { LocaleProvider } from "./i18n";
import { getActiveProvider } from "./lib/storage/registry";
import { NoteApp } from "./note-app";
import { AppErrorBoundary } from "./ui/app-error-boundary";

afterAll(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("asterism.evidenceIris が配列でないナレッジがあっても起動する", { timeout: 60_000 }, async () => {
  const provider = getActiveProvider();
  for (const evidenceIris of ["abc", { "0": "x" }]) {
    await provider.createWikiFile!("型の違うナレッジ", {
      version: 6,
      title: "型の違うナレッジ",
      source: "ai",
      createdAt: "2026-01-01T00:00:00Z",
      modifiedAt: "2026-01-01T00:00:00Z",
      pages: [{ id: "main", title: "", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
      wikiMeta: { kind: "claim", derivedFromNotes: [], derivedFromChats: [], asterism: { evidenceIris } },
    } as any);
  }
  const load = vi.spyOn(provider, "loadWikiFile");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const view = render(
    <LocaleProvider>
      <AppErrorBoundary>
        <NoteApp />
      </AppErrorBoundary>
    </LocaleProvider>,
  );
  await vi.waitFor(() => expect(load.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 30_000 });
  // 読み込んだナレッジを辿る描画が終わるまで待つ
  await new Promise((resolve) => setTimeout(resolve, 3000));
  expect(view.container.querySelector("[role=alert]")).toBeNull();
  expect(errors.mock.calls.flat().map(String).join("\n")).not.toContain("AppErrorBoundary");
});
