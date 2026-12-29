// @vitest-environment jsdom
// メインのエディタの保存に控えがつながっていること。アプリ全体を起動し、
// 開いただけでは控えが無いこと、本文を消して自動保存されると元の本文が控えに残ることを確かめる

import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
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
    matches: /min-width/.test(media),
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
import type { GraphiumDocument } from "./lib/document-types";
import { NoteApp } from "./note-app";
import { AppErrorBoundary } from "./ui/app-error-boundary";

const T = "2026-01-01T00:00:00Z";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const paragraph = (id: string, text: string) => ({
  id,
  type: "paragraph",
  props: { backgroundColor: "default", textColor: "default", textAlignment: "left" },
  content: [{ type: "text", text, styles: {} }],
  children: [],
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

it("開いただけでは控えを取らず、本文を消して保存すると元の本文が控えに残る", { timeout: 120_000 }, async () => {
  const provider = getActiveProvider();
  const doc = {
    version: 6,
    kind: "note",
    title: "ONE",
    createdAt: T,
    modifiedAt: T,
    pages: [{ id: "main", title: "ONE", blocks: [paragraph("a", "BODY-A"), paragraph("b", "BODY-B")], labels: {}, provLinks: [], knowledgeLinks: [] }],
  } as unknown as GraphiumDocument;
  const id = await provider.createFile("ONE", doc);
  history.replaceState(null, "", `/#note/${id}`);
  const view = render(
    <LocaleProvider>
      <AppErrorBoundary>
        <NoteApp />
      </AppErrorBoundary>
    </LocaleProvider>,
  );
  await vi.waitFor(() => expect(view.container.textContent).toContain("BODY-A"), { timeout: 30_000 });
  await sleep(4000);
  const index = () => provider.readAppData!(`checkpoint-index_${id}`) as Promise<{ id: string; reason?: string }[] | null>;
  expect(await index()).toBeNull();

  const dom = view.container.querySelector(".ProseMirror") as HTMLElement & { editor: any };
  dom.editor.commands.selectAll();
  dom.editor.commands.deleteSelection();
  await vi.waitFor(async () => expect(await index()).toHaveLength(1), { timeout: 20_000, interval: 200 });
  const [meta] = (await index())!;
  expect(meta.reason).toBe("before_removal");
  expect(JSON.stringify(await provider.readAppData!(`checkpoint_${meta.id}`))).toContain("BODY-B");
  view.unmount();
  await sleep(700);
});
