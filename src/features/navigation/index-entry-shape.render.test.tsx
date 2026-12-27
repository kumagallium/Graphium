// @vitest-environment jsdom
// 型の合わない欄を持つノート・控えでも、左ナビとノート一覧が描けることを確かめる。

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("react-pdf/dist/Page/TextLayer.css", () => ({}));

import { cleanup, render } from "@testing-library/react";
import { FileSidebar, type FileSidebarProps } from "../../components/FileSidebar";
import { LocaleProvider } from "../../i18n";
import { migrateToLatest } from "../../lib/document-migration";
import type { GraphiumDocument } from "../../lib/document-types";
import { AppErrorBoundary } from "../../ui/app-error-boundary";
import { buildIndexEntry, type GraphiumIndex } from "./index-file";
import { shapeIndex } from "./index-entry-shape";
import { NoteListView } from "./NoteListView";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
// jsdom には matchMedia が無い。広い画面として描く
(window as any).matchMedia ??= (query: string) => ({
  matches: true,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const step = {
  id: "s1",
  type: "step",
  props: {},
  content: [{ type: "text", text: "焼成", styles: {} }],
  children: [],
};

function note(extra: Record<string, unknown>, page: Record<string, unknown> = {}): GraphiumDocument {
  return {
    version: 6,
    title: "n",
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: "2026-01-01T00:00:00.000Z",
    pages: [{ id: "main", title: "n", blocks: [step], labels: {}, provLinks: [], knowledgeLinks: [], ...page }],
    ...extra,
  } as unknown as GraphiumDocument;
}

/** 描画して、エラー画面の記録（残っていれば落ちた）を返す */
async function crashOf(index: GraphiumIndex, view: "list" | "sidebar"): Promise<string | null> {
  localStorage.clear();
  const props = {
    activeFileId: null,
    onSelect: () => {},
    onNewNote: () => {},
    onRefresh: () => {},
    onShowReleaseNotes: () => {},
    onShowSettings: () => {},
    agentConfigured: true,
    recentNotes: [],
    onShowNoteList: () => {},
    onShowAssetGallery: () => {},
    onShowLabelGallery: () => {},
    activeAssetType: null,
    activeLabel: null,
    onShowMemos: () => {},
    noteIndex: index,
  } as unknown as FileSidebarProps;
  render(
    <LocaleProvider>
      <AppErrorBoundary>
        {view === "list" ? (
          <NoteListView noteIndex={index} onOpenNote={() => {}} onBack={() => {}} />
        ) : (
          <FileSidebar {...props} />
        )}
      </AppErrorBoundary>
    </LocaleProvider>,
  );
  await new Promise((r) => setTimeout(r, 50));
  const crash = localStorage.getItem("graphium:last-render-crash");
  cleanup();
  return crash;
}

const CASES: [string, GraphiumDocument][] = [
  ["ラベルが数", note({}, { labels: { s1: 5 } })],
  ["ラベルがオブジェクト", note({}, { labels: { s1: { a: 1 } } })],
  ["mediaInlineLabels.label が数", note({}, { mediaInlineLabels: { s1: { label: 5, entityId: "e" } } })],
  ["ユーザー名がオブジェクト", note({ generatedBy: { agent: "a", sessionId: "s", user: { username: { a: 1 } } } })],
  ["題がオブジェクト", note({ title: { a: 1 } })],
];

describe("型の合わない欄があっても一覧が描ける", () => {
  it.each(CASES)("ノートから索引を作る: %s", async (_name, doc) => {
    const built = buildIndexEntry("n1", migrateToLatest(structuredClone(doc)));
    const index = { version: 1, updatedAt: built.createdAt, notes: [JSON.parse(JSON.stringify(built))] };
    expect(await crashOf(index, "list")).toBeNull();
    expect(await crashOf(index, "sidebar")).toBeNull();
  });

  it("すでに壊れた控えも、読むときに整えれば描ける", async () => {
    const good = buildIndexEntry("n1", migrateToLatest(note({})));
    const stored = {
      version: 1,
      updatedAt: good.createdAt,
      notes: [
        {
          ...good,
          title: { a: 1 },
          author: { a: 1 },
          model: 5,
          labels: [{ blockId: "s1", label: 5, preview: "p" }],
          inlineLabels: [{ blockId: "s1", label: 5, text: "t", entityId: "e" }],
        },
      ],
    };
    const index = shapeIndex(JSON.parse(JSON.stringify(stored)))!;
    expect(await crashOf(index, "list")).toBeNull();
    expect(await crashOf(index, "sidebar")).toBeNull();
  });
});
